// The resumable upload against a fake YouTube: node tests/youtube/upload.test.mjs
import assert from 'node:assert/strict';
import { copyToYoutube } from '../../resources/js/Pages/Guessword/Youtube/upload.js';

const reply = (status, headers = {}, body = null) => ({
    status, ok: status >= 200 && status < 300, headers: { get: (k) => headers[k] ?? null }, json: async () => body,
});

async function run(sizes, { partial = false, expireAt = 0, serverError = 0 } = {}) {
    const segments = sizes.map((n, i) => ({ url: String(i), dur: 4 }));
    const read = async (url) => new Uint8Array(sizes[url]).fill(Number(url) + 1);
    const got = [];
    let puts = 0, tok = 'a', renewed = 0;
    const fetchFn = async (url, init) => {
        if (init.method === 'POST') return reply(200, { Location: 'session' });
        puts++;
        if (puts === expireAt && tok === 'a') return reply(401);
        if (puts === serverError) return reply(503);
        const [, from, to, total] = /bytes (\d+)-(\d+)\/(\d+|\*)/.exec(init.headers['Content-Range']);
        assert.equal(Number(from), got.length, 'chunk starts where the server is');
        assert.equal(Number(to) - Number(from) + 1, init.body.length);
        if (total === '*') assert.equal(init.body.length % 4, 0, 'only the last chunk may be uneven');
        // `partial`: the server keeps half of the first chunk
        const take = partial && puts === 1 ? init.body.length / 2 : init.body.length;
        got.push(...init.body.subarray(0, take));
        if (total !== '*' && got.length === Number(total)) return reply(200, {}, { id: 'vid' });
        return reply(308, { Range: `bytes=0-${got.length - 1}` });
    };
    const id = await copyToYoutube({
        segments, read, meta: {}, chunk: 8, fetchFn, wait: async () => {},
        token: () => tok, renew: async () => { renewed++; tok = 'b'; },
    });
    assert.equal(id, 'vid');
    assert.deepEqual(got, sizes.flatMap((n, i) => Array(n).fill(i + 1)), 'every byte once, in order');
    return { renewed };
}

await run([5, 5, 5, 7]);
await run([8, 8]);                     // ends on a chunk border
await run([3]);
await run([30, 1, 1]);                 // a segment longer than several chunks
await run([10, 10, 10], { partial: true });
await run([10, 10, 10], { serverError: 2 });
assert.equal((await run([10, 10, 10], { expireAt: 2 })).renewed, 1);
console.log('ok');
