import PrimaryButton from '@/Components/PrimaryButton';
import SecondaryButton from '@/Components/SecondaryButton';
import { useLaravelReactI18n } from 'laravel-react-i18n';
import { useEffect, useRef, useState } from 'react';
import { findReplay, playlist, segment } from '../Digest/livecenter.js';
import { loadGoogle, signIn } from './google.js';
import { copyToYoutube } from './upload.js';

const TRIAL_S = 600;
const hms = (s) => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const storeKey = (room, live) => `maodao.youtube.${room.id}.${live.file}`;

/**
 * "Copy to YouTube": the recording goes from TikTok LIVE Center to the streamer's channel through this tab
 * (Youtube/upload.js). The tab has to stay open and the computer awake until the end.
 */
export default function YoutubeCopy({ room, live, clientId, start, title, description, onBusy }) {
    const { t } = useLaravelReactI18n();
    const [name, setName] = useState(title);
    const [privacy, setPrivacy] = useState('private');
    const [trial, setTrial] = useState(false);
    const [state, setState] = useState({ stage: 'idle' });
    const [video, setVideo] = useState(() => localStorage.getItem(storeKey(room, live)));
    const [ready, setReady] = useState(false);
    const [signingIn, setSigningIn] = useState(null);   // the token ran out: waits for the click
    const token = useRef(null), abort = useRef(null);
    const busy = ['signin', 'finding', 'copying'].includes(state.stage);

    useEffect(() => {
        loadGoogle().then(() => setReady(true), (e) => setState({ stage: 'error', message: e.message }));
        return () => abort.current?.abort();
    }, []);
    // closing the tab loses the upload: the browser asks first; the screen lock is held while it is visible
    useEffect(() => {
        onBusy?.(busy);
        if (!busy) return undefined;
        const stay = (e) => { e.preventDefault(); e.returnValue = ''; };
        let lock = null;
        const hold = () => document.visibilityState === 'visible' && navigator.wakeLock?.request('screen').then((l) => { lock = l; }, () => {});
        hold();
        window.addEventListener('beforeunload', stay);
        document.addEventListener('visibilitychange', hold);
        return () => {
            window.removeEventListener('beforeunload', stay);
            document.removeEventListener('visibilitychange', hold);
            lock?.release();
        };
    }, [busy]);

    const run = async () => {
        const ac = new AbortController();
        abort.current = ac;
        try {
            setState({ stage: 'signin' });
            token.current = await signIn(clientId);          // first: Google's window needs the click
            setState({ stage: 'finding' });
            const replay = await findReplay(live.tiktokRoom || '', start);
            if (!replay?.m3u8) throw new Error(t('guessword.digest_lc_notfound'));
            let { segments } = await playlist(replay);
            if (trial) {
                let s = 0;
                segments = segments.filter((x) => (s += x.dur) <= TRIAL_S);
            }
            const total = segments.reduce((a, x) => a + x.dur, 0);
            const began = performance.now();
            setState({ stage: 'copying', total, seconds: 0, bytes: 0 });
            const id = await copyToYoutube({
                segments,
                read: segment,
                signal: ac.signal,
                meta: {
                    snippet: { title: name.trim().slice(0, 100) || title, description, categoryId: '20' },
                    status: { privacyStatus: privacy, selfDeclaredMadeForKids: false },
                },
                token: () => token.current,
                renew: () => new Promise((resolve, reject) => {
                    ac.signal.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')), { once: true });
                    setSigningIn(() => async () => {
                        try { token.current = await signIn(clientId); setSigningIn(null); resolve(); } catch { /* the button stays */ }
                    });
                }),
                onProgress: (p) => setState({ stage: 'copying', total, seconds: p.seconds, bytes: p.bytes, rate: p.bytes / Math.max(1, (performance.now() - began) / 1000) }),
            });
            const url = `https://youtu.be/${id}`;
            if (!trial) localStorage.setItem(storeKey(room, live), url);
            setVideo(url);
            setState({ stage: 'done', url });
        } catch (e) {
            setState(e.name === 'AbortError' ? { stage: 'idle' } : { stage: 'error', message: t('guessword.youtube_failed', { error: e.message }) });
        } finally {
            setSigningIn(null);
        }
    };

    // time left: by the share of the recording's seconds done
    const left = state.seconds > 30 && state.rate ? ((state.bytes / state.seconds) * (state.total - state.seconds)) / state.rate : null;

    return (
        <div className="mt-3 space-y-3 rounded-xl border border-warm-200 bg-warm-50 p-4">
            <p className="text-sm text-ink-600">{t('guessword.youtube_intro')}</p>
            {video && (
                <p className="text-sm text-ink-700">
                    {t('guessword.youtube_already')}{' '}
                    <a href={video} target="_blank" rel="noreferrer" className="font-semibold text-primary-700 hover:underline">{video}</a>
                </p>
            )}
            <label className="block text-sm font-semibold text-ink-800">
                {t('guessword.youtube_name')}
                <input type="text" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} disabled={busy}
                       className="mt-1 block w-full rounded-lg border-warm-300 bg-surface text-sm text-ink-900" />
            </label>
            <div className="flex flex-wrap items-center gap-4">
                <label className="text-sm text-ink-700">
                    {t('guessword.youtube_privacy')}{' '}
                    <select value={privacy} onChange={(e) => setPrivacy(e.target.value)} disabled={busy}
                            className="rounded-lg border-warm-300 bg-surface py-1 text-sm text-ink-900">
                        {['private', 'unlisted', 'public'].map((p) => <option key={p} value={p}>{t('guessword.youtube_privacy_' + p)}</option>)}
                    </select>
                </label>
                <label className="flex items-center gap-2 text-sm text-ink-700">
                    <input type="checkbox" checked={trial} onChange={(e) => setTrial(e.target.checked)} disabled={busy} className="rounded border-warm-300" />
                    {t('guessword.youtube_trial')}
                </label>
            </div>
            {!busy && <PrimaryButton type="button" onClick={run} disabled={!ready}>{t('guessword.youtube_start')}</PrimaryButton>}
            {state.stage === 'signin' && <p className="text-sm text-ink-500">{t('guessword.youtube_signin')}</p>}
            {state.stage === 'finding' && <p className="text-sm text-ink-500">{t('guessword.digest_lc_finding')}</p>}
            {state.stage === 'copying' && (
                <div>
                    <p className="text-sm text-ink-600">
                        {t('guessword.youtube_progress', { done: hms(state.seconds), total: hms(state.total), mb: Math.round(state.bytes / 1e6) })}
                        {state.rate > 0 && ` · ${((state.rate * 8) / 1e6).toFixed(1)} Mbit/s`}
                        {left !== null && ` · ${t('guessword.youtube_left', { time: hms(left) })}`}
                    </p>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-warm-200">
                        <div className="h-full bg-primary-500 transition-all" style={{ width: `${(100 * state.seconds) / state.total}%` }} />
                    </div>
                </div>
            )}
            {signingIn && (
                <div className="rounded-lg bg-warning-50 px-3 py-2 text-sm text-warning-800">
                    {t('guessword.youtube_expired')}
                    <SecondaryButton className="ml-3" onClick={signingIn}>{t('guessword.youtube_continue')}</SecondaryButton>
                </div>
            )}
            {busy && <SecondaryButton onClick={() => abort.current?.abort()}>{t('guessword.digest_cancel')}</SecondaryButton>}
            {state.stage === 'done' && (
                <p className="text-sm font-semibold text-success-700">
                    {t('guessword.youtube_done')}{' '}
                    <a href={state.url} target="_blank" rel="noreferrer" className="underline">{state.url}</a>
                </p>
            )}
            {state.stage === 'error' && <p className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger-700">{state.message}</p>}
        </div>
    );
}
