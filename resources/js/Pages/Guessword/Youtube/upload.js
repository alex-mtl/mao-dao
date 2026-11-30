// A LIVE Center recording to the streamer's YouTube channel, through the streamer's browser: the HLS segments
// (MPEG-TS, joined byte by byte, nothing re-encoded) go into one YouTube resumable upload. Only a few segments
// and one chunk are in memory; nothing is written to disk and nothing passes through the platform's server.

export const CHUNK = 16 * 1024 * 1024;             // YouTube wants multiples of 256 KiB (except the last chunk)
const API = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const aborted = (signal) => { if (signal?.aborted) throw new DOMException('cancelled', 'AbortError'); };

async function retry(fn, { signal, tries = 6, wait = sleep }) {
    for (let i = 1; ; i++) {
        aborted(signal);
        try {
            return await fn();
        } catch (e) {
            if (e.name === 'AbortError' || e.fatal || i >= tries) throw e;
            await wait(Math.min(30000, 1000 * 2 ** i));
        }
    }
}

const fatal = async (res) => {
    const body = await res.json().catch(() => null);
    const e = new Error(`YouTube ${res.status}${body?.error?.message ? ': ' + body.error.message : ''}`);
    e.fatal = res.status < 500 && res.status !== 429;
    return e;
};

/**
 * segments: [{url, dur}]; read(url) -> Uint8Array; token() -> the current access token; renew() -> asks the user to
 * sign in again (the token lives 1 h, an upload may take longer). Returns the new video's id.
 */
export async function copyToYoutube({ segments, read, meta, token, renew, onProgress, signal, fetchFn = (...a) => fetch(...a), chunk = CHUNK, ahead = 4, wait = sleep }) {
    const auth = async (url, init) => {
        for (let again = false; ; again = true) {
            const res = await fetchFn(url, { ...init, signal, headers: { ...init.headers, Authorization: `Bearer ${await token()}` } });
            if (res.status !== 401 || again) return res;
            await renew();
        }
    };

    const session = await retry(async () => {
        const res = await auth(API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'video/mp2t' },
            body: JSON.stringify(meta),
        });
        if (!res.ok) throw await fatal(res);
        const url = res.headers.get('Location');
        if (!url) throw new Error('YouTube gave no upload address');
        return url;
    }, { signal, wait });

    let buf = new Uint8Array(0), sent = 0, done = 0, seconds = 0;
    const progress = () => onProgress?.({ segment: done, segments: segments.length, bytes: sent, seconds });

    // sends buf[0 .. size) at offset `sent`; the answer says how far YouTube really got
    const send = async (size, last) => {
        const end = sent + size;
        let failed = 0;
        while (sent < end) {
            const from = sent;
            const res = await retry(async () => {
                const part = buf.subarray(0, end - sent);
                const r = await auth(session, {
                    method: 'PUT',
                    headers: { 'Content-Range': `bytes ${sent}-${end - 1}/${last ? end : '*'}` },
                    body: part,
                });
                if (r.status !== 308 && !r.ok) throw await fatal(r);
                return r;
            }, { signal, wait });
            if (res.ok) return (await res.json()).id;
            const m = /bytes=0-(\d+)/.exec(res.headers.get('Range') || '');
            const got = m ? Number(m[1]) + 1 : 0;
            if (got < from || got > end) throw new Error(`YouTube lost the upload (it has ${got} bytes, sent from ${from})`);
            buf = buf.subarray(got - from);
            sent = got;
            progress();
            failed = got === from ? failed + 1 : 0;
            if (failed >= 5 || (last && got === end)) throw new Error('YouTube does not accept the data');
        }
        return null;
    };

    // a few segments are read ahead, so the upload never waits for TikTok
    const queue = [];
    let next = 0;
    const fill = () => {
        while (next < segments.length && queue.length < ahead) {
            const s = segments[next++];
            const p = retry(() => read(s.url), { signal, wait }).then((bytes) => ({ bytes, dur: s.dur }));
            p.catch(() => {});                       // reported when its turn comes
            queue.push(p);
        }
    };

    for (fill(); queue.length; fill()) {
        const { bytes, dur } = await queue.shift();
        aborted(signal);
        const joined = new Uint8Array(buf.length + bytes.length);
        joined.set(buf);
        joined.set(bytes, buf.length);
        buf = joined;
        done++;
        seconds += dur;
        // the last chunk must carry the total size, so something is always kept for it
        while (buf.length > chunk) await send(chunk, false);
        progress();
    }
    const id = await send(buf.length, true);
    if (!id) throw new Error('YouTube did not finish the upload');
    return id;
}
