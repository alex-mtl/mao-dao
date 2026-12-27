import PrimaryButton from '@/Components/PrimaryButton';
import SecondaryButton from '@/Components/SecondaryButton';
import { useLaravelReactI18n } from 'laravel-react-i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { extension } from '../Digest/livecenter.js';
import { alignRecording, candidates, defaultPicks, plan as makePlan, stripAnnouncer } from './plan.js';

const ms = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const speechUrl = (room, live, round) => (room.foreign
    ? route('guessword.rooms.archive.speech', [room.id, live, round])
    : route('guessword.archive.speech', [live, round]));

/**
 * "Make a clip" for one hard round: the form (the host's remarks to keep, the hook) and the build, all in this
 * browser from the streamer's LIVE Center recording (Clip/build.js). Nothing is uploaded.
 */
export default function ClipForm({ room, live, round, onClose }) {
    const { t, currentLocale } = useLaravelReactI18n();
    const [data, setData] = useState(null);                 // {round, words} | 'none'
    const [picked, setPicked] = useState([]);
    const [hook, setHook] = useState('');
    const [withCover, setWithCover] = useState(true);
    // the picture of LIVE Center runs ~2.3 s behind the recording the words were timed on (measured 15.11.2026 on round 51); kept per browser
    const [sync, setSync] = useState(() => { try { const v = Number(localStorage.getItem('clipSync3')); return localStorage.getItem('clipSync3') !== null && Number.isFinite(v) ? v : 0; } catch { return 0; } });
    const changeSync = (v) => { setSync(v); try { localStorage.setItem('clipSync3', String(v)); } catch { /* storage is optional */ } };
    const [state, setState] = useState({ stage: 'form' });
    const [file, setFile] = useState(null);                 // a local MP4 of the recording, chosen by the user (when LIVE Center cannot give it)
    const abortRef = useRef(null), canvasRef = useRef(null);
    const ext = extension();

    useEffect(() => {
        let gone = false;
        fetch(speechUrl(room, live.file, round.round), { headers: { Accept: 'application/json' } })
            .then((r) => (r.ok ? r.json() : 'none'))
            .then((d) => { if (!gone) setData(d); })
            .catch(() => { if (!gone) setData('none'); });
        return () => { gone = true; };
    }, [room, live.file, round.round]);

    // the LIVE Center recording of this LIVE: undefined = being looked for, null = not to be had. Needed before the list of
    // remarks: the words' times are right only after they are set on the recording's clock
    const [rec, setRec] = useState(undefined);
    useEffect(() => {
        let gone = false;
        if (!ext || !live.tiktokRoom) { setRec(null); return undefined; }
        setRec(undefined);
        (async () => {
            const lc = await import('../Digest/livecenter.js');
            const replay = await lc.findReplay(live.tiktokRoom, live.epoch);
            return replay?.m3u8 ? { hls: await lc.playlist(replay) } : null;
        })().catch(() => null).then((r) => { if (!gone) setRec(r); });
        return () => { gone = true; };
    }, [!!ext, live.tiktokRoom, live.epoch]);   // eslint-disable-line react-hooks/exhaustive-deps

    const aligned = useMemo(() => (data && data !== 'none' && rec && data.shift != null ? alignRecording(rec.hls, data.words, data.shift, live.epoch) : null), [data, rec, live.epoch]);
    const t0 = data?.round?.offset, t1 = data?.round ? data.round.offset + data.round.duration : 0;
    const minutes = Math.round((round.duration || 0) / 60);
    // the host only: the announcer's lines are cut out
    const words = useMemo(() => (data && data !== 'none' && rec !== undefined ? stripAnnouncer(aligned ? aligned.words : data.words) : []), [data, rec, aligned]);
    const cands = useMemo(() => (words.length ? candidates(words, t0, t1) : []), [words]);   // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        if (cands.length) setPicked(defaultPicks(cands, t0, t1));
        setHook(t('guessword.clip_hook_default', { n: minutes }));
    }, [cands]);   // eslint-disable-line react-hooks/exhaustive-deps

    const chosen = cands.filter((c) => picked.includes(c.id));
    // the length before the stall is known: the rewind is always 8 s, so the estimate holds
    const estimate = data && data !== 'none' ? makePlan({ t0, t1, stall: t0 + (t1 - t0) * 0.55, picks: chosen }).total : 0;
    const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

    const busy = ['finding', 'stall', 'building', 'mux', 'cover'].includes(state.stage);
    useEffect(() => {
        if (!busy) return undefined;
        const stay = (e) => { e.preventDefault(); e.returnValue = ''; };
        window.addEventListener('beforeunload', stay);
        return () => window.removeEventListener('beforeunload', stay);
    }, [busy]);

    const why = (w) => t({ webcodecs: 'guessword.digest_no_webcodecs', decode: 'guessword.digest_no_decode', encode: 'guessword.digest_no_encode', format: 'guessword.digest_bad_format' }[w]);

    // the recording from a file: checked for the browser's codecs and for its length against the LIVE's
    const pickFile = async (e) => {
        const f = e.target.files[0];
        if (!f) { setFile(null); return; }
        const build = await import('../Digest/build.js');
        const w = await build.unsupported(f);
        if (w) { setFile(null); e.target.value = ''; setState({ stage: 'error', message: why(w) }); return; }
        const info = await build.probe(f);
        if (live.duration && Math.abs(info.duration - live.duration) > Math.max(300, live.duration * 0.05)
            && !window.confirm(t('guessword.clip_file_mismatch', { file: ms(info.duration), live: ms(live.duration) }))) { setFile(null); e.target.value = ''; return; }
        setFile(f);
        setState({ stage: 'form' });
    };

    const base = `clip-${(live.date || live.file.slice(0, 10))}-round${round.round}`;

    // the earliest ticked phrase: the trial piece is cut from it alone (no time-lapse, no stall search, no cover, no avatar)
    const trialPick = chosen.length ? [...chosen].sort((a, b) => a.from - b.from)[0] : null;

    const generate = async (trial = false) => {
        const ac = new AbortController();
        abortRef.current = ac;
        const t00 = performance.now();
        if (state.url) { URL.revokeObjectURL(state.url); if (state.coverUrl) URL.revokeObjectURL(state.coverUrl); }
        try {
            // the chosen file wins; else LIVE Center (extension + the LIVE's TikTok id); when it cannot give the recording, ask for the file
            let src = null, hls = null, liveStart = 0, drift = 0;
            if (file) {
                src = { file };
            } else if (!rec) {
                setState({ stage: 'needfile', message: (ext && live.tiktokRoom ? t('guessword.digest_lc_notfound') + ' ' : '') + t('guessword.clip_need_file') }); return;
            } else {
                setState({ stage: 'finding' });
                hls = rec.hls;
                // the picture is placed by the playlist's own clock (aligned.liveStart, the words are already on it); the log's
                // epoch only when no shift is known
                liveStart = (aligned ? aligned.liveStart : live.epoch) - (Number(sync) || 0);
                drift = aligned ? Math.round((live.epoch - aligned.liveStart) * 10) / 10 : 0;
                const bad = await (await import('../Digest/build.js')).unsupportedHls(hls);
                if (bad) { setState({ stage: 'error', message: why(bad) }); return; }
                src = { hls, liveStart };
            }
            const { buildClip, detectStall } = await import('./build.js');

            let stall = t0 + (t1 - t0) * 0.55, avatar = null;
            if (!trial) {
                setState({ stage: 'stall', n: 0, total: 1 });
                try {
                    const d = await detectStall(src, t0, t1, (n, total) => setState({ stage: 'stall', n, total }), ac.signal);
                    if (d.stall !== null) stall = d.stall;
                } catch (e) { if (e.name === 'AbortError') throw e; /* the middle of the round stays */ }

                // the winner's avatar (the plate shows who guessed); initials are not drawn, no picture = no avatar
                const key = data.round.winnerUid || data.round.winnerId;
                if (key) {
                    try { const r = await fetch(route('guessword.avatar', key)); if (r.ok) avatar = await createImageBitmap(await r.blob()); } catch { /* none */ }
                }
            }
            // the trial piece: one dense segment of the ticked phrase, drawn exactly as in the full clip (same picture sync, same subtitles)
            const pl = trial
                ? { segs: [{ kind: 'dense', from: trialPick.from, to: trialPick.to, out0: 0, dur: trialPick.to - trialPick.from }], total: trialPick.to - trialPick.from }
                : makePlan({ t0, t1, stall, picks: chosen });
            const labels = {
                cta1: t('guessword.clip_cta1'), cta2: t('guessword.clip_cta2'), guessedBy: t('guessword.clip_guessed_by'),
            };
            const { blob } = await buildClip({
                src, plan: pl, words, hook, labels, signal: ac.signal, canvas: canvasRef.current,
                round: { word: data.round.word || '', winner: data.round.winner, avatar },
                onProgress: (p) => setState({ stage: p.stage === 'mux' ? 'mux' : 'building', frame: p.frame, frames: p.frames }),
            });
            const url = URL.createObjectURL(blob);
            let coverUrl = null, noCover = false;
            if (withCover && !trial) {
                setState({ stage: 'cover' });
                const { buildCover } = await import('./cover.js');
                const date = (live.date || live.file.slice(0, 10)).split('-').reverse().join('.');
                const cv = await buildCover({
                    src, t0, t1, date, username: room.tiktok,
                    labels: { game: t('guessword.clip_cover_game'), title1: t('guessword.clip_cover_title1'), title2: t('guessword.clip_cover_title2'), caption: t('guessword.clip_cover_caption', { n: minutes }) },
                });
                if (cv) coverUrl = URL.createObjectURL(await cv.convertToBlob({ type: 'image/png' }));
                else noCover = true;
            }
            setState({ stage: 'done', url, coverUrl, seconds: Math.round((performance.now() - t00) / 1000), length: Math.round(pl.total), drift, trial, noCover });
            // saved at once, like the digest: the video lives only in this tab's memory until then (a trial piece is only watched)
            if (!trial) for (const [href, download] of [[url, `${base}.mp4`], [coverUrl, `${base}-cover.png`]]) {
                if (!href) continue;
                const link = Object.assign(document.createElement('a'), { href, download });
                document.body.appendChild(link);
                link.click();
                link.remove();
            }
        } catch (e) {
            setState(e.name === 'AbortError' ? { stage: 'form' } : { stage: 'error', message: t('guessword.digest_failed', { error: e.message }) });
        }
    };

    return (
        <div className="mt-2 rounded-xl border border-primary-200 bg-surface p-4">
            <div className="flex items-start justify-between gap-3">
                <p className="font-heading text-base font-bold text-ink-900">{t('guessword.clip_title', { n: round.round, word: round.word || '?' })}</p>
                <button type="button" onClick={onClose} className="text-sm font-semibold text-ink-500 hover:underline" disabled={busy}>{t('guessword.digest_close')}</button>
            </div>
            {(data === null || (data !== 'none' && rec === undefined)) && <p className="mt-2 text-sm text-ink-500">{t('guessword.clip_loading')}</p>}
            {data === 'none' && <p className="mt-2 text-sm text-danger-700">{t('guessword.clip_no_speech')}</p>}
            {data && data !== 'none' && rec !== undefined && (
                <div className="mt-3 flex flex-wrap items-start gap-4">
                    <div className="min-w-0 flex-1 space-y-3">
                        <p className="text-sm text-ink-600">{t('guessword.clip_intro')}</p>
                        {!ext && !file && live.tiktokRoom && <p className="rounded-lg bg-warning-50 px-3 py-2 text-xs text-warning-800">{t('guessword.digest_install')}</p>}
                        <label className="block text-sm font-semibold text-ink-800">
                            {t(live.tiktokRoom ? 'guessword.clip_source_optional' : 'guessword.clip_source_file')}
                            <input type="file" accept="video/mp4,.mp4" onChange={pickFile} disabled={busy}
                                   className="mt-1 block w-full text-sm font-normal text-ink-700 file:mr-3 file:rounded-lg file:border-0 file:bg-primary-600 file:px-3 file:py-2 file:font-semibold file:text-white" />
                        </label>
                        <label className="block text-sm font-semibold text-ink-800">
                            {t('guessword.clip_hook')}
                            <input type="text" value={hook} maxLength={60} onChange={(e) => setHook(e.target.value)} disabled={busy}
                                   className="mt-1 block w-full rounded-lg border border-warm-300 px-3 py-2 text-sm font-normal" />
                        </label>
                        <div>
                            <p className="text-sm font-semibold text-ink-800">{t('guessword.clip_phrases')}</p>
                            <p className="text-xs text-ink-500">{t('guessword.clip_phrases_hint')}</p>
                            {cands.length === 0 && <p className="mt-1 text-sm text-ink-500">{t('guessword.clip_phrases_none')}</p>}
                            <ul className="mt-2 max-h-80 space-y-1 overflow-y-auto pr-1">
                                {cands.map((c) => (
                                    <li key={c.id}>
                                        <label className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1 text-sm hover:bg-warm-100">
                                            <input type="checkbox" checked={picked.includes(c.id)} onChange={() => toggle(c.id)} disabled={busy} className="mt-1 rounded border-warm-300" />
                                            <span className="min-w-0">
                                                <span className="mr-2 whitespace-nowrap text-xs text-ink-400">
                                                    {c.zone === 'after' ? `+${ms(c.from - t1)}` : ms(c.from - t0)} · {(c.to - c.from).toFixed(0)} {t('guessword.clip_s')} · {t('guessword.clip_zone_' + c.zone)}
                                                </span>
                                                <span className="text-ink-800">{c.text}</span>
                                            </span>
                                        </label>
                                    </li>
                                ))}
                            </ul>
                        </div>
                        {!file && <label className="block text-sm font-semibold text-ink-800">
                            {t('guessword.clip_sync')}
                            <input type="number" step="0.1" min="-15" max="15" value={sync} onChange={(e) => changeSync(e.target.value)} disabled={busy}
                                   className="mt-1 block w-28 rounded-lg border border-warm-300 px-3 py-2 text-sm font-normal" />
                            <span className="block text-xs font-normal text-ink-500">{t('guessword.clip_sync_hint')}</span>
                        </label>}
                        <label className="flex items-center gap-2 text-sm text-ink-700">
                            <input type="checkbox" checked={withCover} onChange={(e) => setWithCover(e.target.checked)} disabled={busy} className="rounded border-warm-300" />
                            {t('guessword.clip_cover')}
                        </label>
                        <p className={`text-sm ${estimate < 30 || estimate > 60 ? 'text-warning-800' : 'text-ink-600'}`}>
                            {t('guessword.clip_length', { s: Math.round(estimate) })}{(estimate < 30 || estimate > 60) && ` · ${t('guessword.clip_length_warn')}`}
                        </p>
                        {!busy && state.stage !== 'done' && (
                            <div className="flex flex-wrap items-center gap-2">
                                <PrimaryButton type="button" onClick={() => generate(false)}>{t('guessword.clip_generate')}</PrimaryButton>
                                <SecondaryButton disabled={!trialPick} onClick={() => generate(true)}>{t('guessword.clip_trial')}</SecondaryButton>
                            </div>
                        )}
                        {!busy && state.stage !== 'done' && <p className="text-xs text-ink-500">{t('guessword.clip_trial_hint')}</p>}
                        {busy && (
                            <div>
                                <p className="text-sm text-ink-600">
                                    {state.stage === 'finding' && t('guessword.digest_lc_finding')}
                                    {state.stage === 'stall' && t('guessword.clip_step_stall', { n: state.n, total: state.total })}
                                    {state.stage === 'building' && t('guessword.digest_progress', { n: state.frame, total: state.frames })}
                                    {state.stage === 'mux' && t('guessword.digest_mux')}
                                    {state.stage === 'cover' && t('guessword.clip_step_cover')}
                                </p>
                                <div className="mt-1 h-2 overflow-hidden rounded-full bg-warm-200">
                                    <div className="h-full bg-primary-500 transition-all"
                                         style={{ width: `${state.stage === 'building' && state.frames ? (100 * state.frame) / state.frames : state.stage === 'stall' ? (100 * state.n) / state.total : 5}%` }} />
                                </div>
                                <SecondaryButton className="mt-2" onClick={() => abortRef.current?.abort()}>{t('guessword.digest_cancel')}</SecondaryButton>
                            </div>
                        )}
                        {state.stage === 'done' && (
                            <div className="space-y-2">
                                <p className="text-sm font-semibold text-success-700">{t(state.trial ? 'guessword.clip_trial_done' : 'guessword.clip_done', { s: state.length, took: state.seconds })}</p>
                                {!state.trial && <p className="text-xs text-ink-500">{t('guessword.digest_saved')}</p>}
                                {!file && Math.abs(state.drift) >= 1 && <p className="text-xs text-ink-500">{t('guessword.clip_sync_note', { s: state.drift })}</p>}
                                {state.noCover && <p className="text-xs text-warning-800">{t('guessword.clip_no_cover')}</p>}
                                <video src={state.url} controls className="w-40 rounded-lg bg-ink-900" />
                                <div className="flex flex-wrap gap-2">
                                    {!state.trial && <a href={state.url} download={`${base}.mp4`} className="inline-flex rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700">{t('guessword.digest_download')}</a>}
                                    {state.coverUrl && <a href={state.coverUrl} download={`${base}-cover.png`} className="inline-flex rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700">{t('guessword.digest_cover_download')}</a>}
                                    <SecondaryButton onClick={() => setState({ stage: 'form' })}>{t('guessword.clip_again')}</SecondaryButton>
                                </div>
                            </div>
                        )}
                        {state.stage === 'needfile' && <p className="rounded-lg bg-warning-50 px-3 py-2 text-sm text-warning-800">{state.message}</p>}
                        {state.stage === 'error' && <p className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger-700">{state.message}</p>}
                    </div>
                    <canvas ref={canvasRef} width={1080} height={1920}
                            className={(busy && state.stage === 'building' ? '' : 'hidden ') + 'w-28 shrink-0 rounded-lg bg-ink-900 sm:w-36'} />
                </div>
            )}
        </div>
    );
}
