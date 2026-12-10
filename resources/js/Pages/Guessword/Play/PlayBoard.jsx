import Avatar from '@/Components/Avatar';
import { Link } from '@inertiajs/react';
import { useLaravelReactI18n } from 'laravel-react-i18n';
import { useEffect, useRef, useState } from 'react';
import useGuessGame from './useGuessGame';
import { closeness, fmt, rankColor } from './rank';

const MEDALS = ['🥇', '🥈', '🥉'];

function Timer({ state, clock }) {
    const [, tick] = useState(0);
    useEffect(() => {
        const id = setInterval(() => tick((n) => n + 1), 250);
        return () => clearInterval(id);
    }, []);
    if (!state) return <span>–:––</span>;
    const now = Date.now() / 1000 + clock;
    const target = state.phase === 'playing' && state.endsAt ? state.endsAt : state.phaseUntil || now;
    const left = Math.max(0, Math.round(target - now));
    const low = state.phase === 'playing' && left <= 30;

    return (
        <span className={low ? 'text-danger-600' : 'text-ink-900'}>
            {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
        </span>
    );
}

function WordRow({ word, rank, who, avatar, count, own, vocab }) {
    return (
        <li className={`flex items-center gap-2 rounded-xl border px-1.5 py-1 ${own ? 'border-primary-500 bg-primary-50' : 'border-warm-200 bg-surface'}`}>
            <div className="relative flex min-w-0 flex-1 items-center overflow-hidden rounded-lg bg-warm-100">
                <i className={`absolute inset-y-0 left-0 opacity-60 ${rankColor(rank)}`} style={{ width: `${Math.round(closeness(rank, vocab) * 100)}%` }} aria-hidden="true" />
                <span className="relative shrink-0 whitespace-nowrap px-2 py-1.5 text-right font-heading text-sm font-extrabold tabular-nums text-ink-900" style={{ minWidth: '3.6rem' }}>
                    {fmt(rank)}
                </span>
                <span className="relative min-w-0 truncate py-1.5 pr-2 font-heading text-sm font-bold uppercase tracking-wide text-ink-900 sm:text-base">{word}</span>
            </div>
            {who != null && (
                <div className="flex w-24 shrink-0 items-center gap-1.5 sm:w-36">
                    <Avatar name={who} src={avatar || null} size="sm" />
                    <span className="min-w-0 truncate text-xs text-ink-600 sm:text-sm">{who}</span>
                    {count > 1 && <span className="shrink-0 text-xs font-semibold text-ink-400">+{count - 1}</span>}
                </div>
            )}
        </li>
    );
}

function Empty({ children }) {
    return <p className="rounded-xl border border-warm-200 bg-surface p-6 text-center text-ink-500">{children}</p>;
}

function Leaders({ rows }) {
    const { t } = useLaravelReactI18n();
    if (!rows.length) return <Empty>{t('guessword.play_no_wins')}</Empty>;

    return (
        <ol className="space-y-1.5">
            {rows.map((r, i) => (
                <li key={`${r.name}-${i}`} className="flex items-center gap-3 rounded-xl border border-warm-200 bg-surface px-3 py-2">
                    <span className="w-7 shrink-0 text-center font-heading font-extrabold text-warning-600">{MEDALS[i] ?? i + 1}</span>
                    <Avatar name={r.name} src={r.avatar || null} size="sm" />
                    <span className="min-w-0 flex-1 truncate font-semibold text-ink-800">{r.name}</span>
                    {r.podiums > 0 && <span className="text-xs text-ink-400">{t('guessword.play_podium')} {r.podiums}</span>}
                    <span className="shrink-0 font-heading font-bold text-accent-700">🏆 {r.wins}</span>
                </li>
            ))}
        </ol>
    );
}

function RoundEnd({ state }) {
    const { t } = useLaravelReactI18n();
    if (!state?.secret) return null;

    return (
        <section className="mb-2 rounded-xl border-2 border-primary-400 bg-surface px-3 py-2 text-center">
            <p className="text-[0.65rem] font-semibold uppercase tracking-[0.25em] text-ink-500">{t('guessword.play_round_word')}</p>
            <p className="break-all font-heading text-2xl font-extrabold uppercase tracking-wide text-primary-700">{state.secret}</p>
            <p className="text-sm text-ink-700">
                {state.winner ? t('guessword.play_guessed_by', { name: state.winner.name }) : t('guessword.play_nobody')}
                {state.podium?.length > 0 && <span className="ml-2 text-ink-500">{state.podium.slice(0, 3).map((p, i) => `${MEDALS[i]} ${p.name}`).join('  ')}</span>}
            </p>
            <p className="text-xs font-semibold text-secondary-700">{t('guessword.play_next_soon')}</p>
        </section>
    );
}

/**
 * The game screen, laid out like the Telegram Mini App: a thin top row (round, timer, players), tabs, the table of
 * words filling the screen and the input pinned to the bottom. Everything else (the room's name and settings, the
 * invite link, who you play as) hides behind the menu passed as `leading` / `trailing`.
 */
export default function PlayBoard({ code, leading = null, trailing = null }) {
    const { t } = useLaravelReactI18n();
    const { status, state, mine, place, feedback, clock, send } = useGuessGame(code);
    const [tab, setTab] = useState('words');
    const [word, setWord] = useState('');
    const input = useRef(null);

    const mineSet = new Set(mine.map((m) => m[0]));
    const online = status === 'online';
    const hint = state?.phase === 'playing' ? (state.hints || []).slice(-1)[0] : null;

    const submit = (e) => {
        e.preventDefault();
        const w = word.trim();
        if (!w) return;
        if (send(w)) setWord('');
        input.current?.focus();
    };

    let line = null;
    if (feedback?.kind === 'reject') {
        line = <span className="text-danger-600">{t(`guessword.reject_${feedback.reason}`)}</span>;
    } else if (feedback?.kind === 'guess') {
        line = feedback.rank === 1
            ? <span className="text-accent-700">🎉 {t('guessword.play_found', { word: feedback.word })}</span>
            : (
                <span className="text-ink-800">
                    <b className="uppercase">{feedback.word}</b>{' '}
                    <span className={`rounded px-1.5 py-0.5 ${rankColor(feedback.rank)}`}>#{fmt(feedback.rank)}</span>
                    {feedback.again && <span className="ml-2 text-ink-400">{t('guessword.play_already')}</span>}
                </span>
            );
    }

    if (status === 'closed') {
        return (
            <div className="space-y-3 p-4 text-center">
                <Empty>{t('guessword.reject_closed')}</Empty>
                <Link href={route('guessword.index')} className="font-semibold text-primary-700 hover:underline">{t('guessword.lobby_back')}</Link>
            </div>
        );
    }

    if (['unavailable', 'auth', 'no_room'].includes(status)) {
        return <div className="p-4"><Empty>{t(status === 'unavailable' ? 'guessword.play_unavailable' : `guessword.reject_${status}`)}</Empty></div>;
    }

    const tabs = [
        ['words', t('guessword.play_best_words')],
        ['mine', `${t('guessword.play_my_words')}${mine.length ? ` · ${mine.length}` : ''}${place ? ` · #${place}` : ''}`],
        ['leaders', t('guessword.play_leaders')],
    ];

    return (
        <div className="mx-auto flex h-full w-full max-w-3xl flex-col px-2 pt-2 sm:px-4">
            <header className="flex items-center gap-2 rounded-xl border border-warm-200 bg-surface px-2 py-1.5 shadow-soft">
                {leading}
                <span className="rounded-full bg-primary-100 px-2.5 py-1 font-heading text-xs font-bold tracking-wide text-primary-700">
                    {state?.paused ? t('guessword.play_paused') : t('guessword.play_round', { n: state?.roundId ?? '–' })}
                </span>
                <span className="flex-1 text-center font-heading text-2xl font-extrabold tabular-nums"><Timer state={state} clock={clock} /></span>
                <span className="text-xs font-semibold text-ink-500">👥 {state?.online ?? 0}</span>
                {trailing}
            </header>

            {!online && (
                <p className="mt-2 rounded-lg bg-warning-50 px-3 py-1.5 text-center text-sm text-warning-800">
                    {t(status === 'offline' ? 'guessword.play_offline' : 'guessword.play_connecting')}
                </p>
            )}

            <div className="mt-2 flex gap-1 rounded-lg bg-warm-100 p-1 text-sm font-semibold">
                {tabs.map(([k, label]) => (
                    <button
                        key={k}
                        type="button"
                        onClick={() => setTab(k)}
                        className={`min-w-0 flex-1 truncate rounded-md px-2 py-1.5 transition ${tab === k ? 'bg-surface text-primary-700 shadow-soft' : 'text-ink-500 hover:text-ink-800'}`}
                    >
                        {label}
                    </button>
                ))}
            </div>

            <div className="mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain pb-1">
                <RoundEnd state={state} />
                {hint && (
                    <p className="mb-2 rounded-xl border border-warning-300 bg-warning-50 px-3 py-1.5 text-sm text-ink-800">
                        💡 <b>{t('guessword.play_hint')}:</b> {t(`guessword.hint_${hint.type}`)} <b className="uppercase">{String(hint.word ?? '')}</b>
                    </p>
                )}

                {tab === 'leaders' ? (
                    <Leaders rows={state?.leaders ?? []} />
                ) : tab === 'mine' ? (
                    mine.length === 0 ? <Empty>{t('guessword.play_mine_empty')}</Empty> : (
                        <ul className="space-y-1.5">
                            {mine.map((m) => <WordRow key={m[0]} word={m[0]} rank={m[1]} own vocab={state?.vocab} />)}
                        </ul>
                    )
                ) : !state || state.top.length === 0 ? (
                    <Empty>{t(state?.phase === 'playing' ? 'guessword.play_no_words' : 'guessword.play_waiting')}</Empty>
                ) : (
                    <ul className="space-y-1.5">
                        {state.top.map((r) => (
                            <WordRow key={`${state.roundId}:${r.w}`} word={r.w} rank={r.r} who={r.n} avatar={r.a} count={r.c} own={mineSet.has(r.w)} vocab={state.vocab} />
                        ))}
                    </ul>
                )}
            </div>

            <p className="min-h-6 shrink-0 text-center text-sm font-semibold" aria-live="polite">{line}</p>
            <form onSubmit={submit} className="flex shrink-0 gap-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]" autoComplete="off">
                <input
                    ref={input}
                    value={word}
                    onChange={(e) => setWord(e.target.value)}
                    maxLength={30}
                    enterKeyHint="send"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    disabled={!online}
                    placeholder={t('guessword.play_placeholder')}
                    aria-label={t('guessword.play_placeholder')}
                    className="min-w-0 flex-1 rounded-xl border-2 border-warm-300 bg-surface px-4 py-3 text-base font-semibold uppercase text-ink-900 placeholder:font-normal placeholder:normal-case placeholder:text-ink-400 focus:border-primary-500 focus:ring-primary-500"
                />
                <button type="submit" disabled={!online} className="shrink-0 rounded-xl bg-primary-600 px-5 py-3 font-semibold text-white shadow-soft transition hover:bg-primary-700 disabled:opacity-50">
                    {t('guessword.play_send')}
                </button>
            </form>
        </div>
    );
}
