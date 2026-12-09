import Avatar from '@/Components/Avatar';
import { Link, usePage } from '@inertiajs/react';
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

function WordRow({ row, mineSet, vocab }) {
    const own = mineSet.has(row.w);

    return (
        <li className={`flex items-center gap-2 rounded-xl border px-2 py-1.5 sm:gap-3 sm:px-3 ${own ? 'border-primary-500 bg-primary-50' : 'border-warm-200 bg-surface'}`}>
            <div className="relative flex min-w-0 flex-1 items-center overflow-hidden rounded-lg bg-warm-100">
                <i
                    className={`absolute inset-y-0 left-0 opacity-70 ${rankColor(row.r)}`}
                    style={{ width: `${Math.round(closeness(row.r, vocab) * 100)}%` }}
                    aria-hidden="true"
                />
                <span className="relative w-14 shrink-0 px-2 py-1 text-right font-heading text-sm font-extrabold tabular-nums text-ink-900 sm:w-16">
                    {fmt(row.r)}
                </span>
                <span className="relative min-w-0 truncate py-1 pr-2 font-heading text-sm font-bold uppercase tracking-wide text-ink-900 sm:text-base">
                    {row.w}
                </span>
            </div>
            <div className="flex w-24 shrink-0 items-center gap-1.5 sm:w-36">
                <Avatar name={row.n} src={row.a || null} size="sm" />
                <span className="min-w-0 truncate text-xs text-ink-600 sm:text-sm">{row.n}</span>
                {row.c > 1 && <span className="shrink-0 text-xs font-semibold text-ink-400">+{row.c - 1}</span>}
            </div>
        </li>
    );
}

function Leaders({ rows }) {
    const { t } = useLaravelReactI18n();
    if (!rows.length) return <p className="p-6 text-center text-ink-500">{t('guessword.play_no_wins')}</p>;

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
        <section className="rounded-2xl border-2 border-primary-400 bg-surface p-4 text-center shadow-soft sm:p-6">
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-ink-500">{t('guessword.play_round_word')}</p>
            <p className="mt-1 break-all font-heading text-3xl font-extrabold uppercase tracking-wide text-primary-700 sm:text-5xl">{state.secret}</p>
            <p className="mt-2 text-ink-700">
                {state.winner ? t('guessword.play_guessed_by', { name: state.winner.name }) : t('guessword.play_nobody')}
            </p>
            {state.podium?.length > 0 && (
                <p className="mt-2 flex flex-wrap justify-center gap-x-4 text-sm text-ink-600">
                    {state.podium.slice(0, 3).map((p, i) => (
                        <span key={`${p.name}-${i}`}>{MEDALS[i]} {p.name}</span>
                    ))}
                </p>
            )}
            <p className="mt-3 text-sm font-semibold text-secondary-700">{t('guessword.play_next_soon')}</p>
        </section>
    );
}

export default function PlayBoard() {
    const { t } = useLaravelReactI18n();
    const authUser = usePage().props.auth.user;
    const { status, me, state, mine, place, feedback, clock, send } = useGuessGame();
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
                    <b className="uppercase">{feedback.word}</b> <span className={`rounded px-1.5 py-0.5 text-white ${rankColor(feedback.rank)}`}>#{fmt(feedback.rank)}</span>
                    {feedback.again && <span className="ml-2 text-ink-400">{t('guessword.play_already')}</span>}
                </span>
            );
    }

    if (['unavailable', 'auth', 'no_room'].includes(status)) {
        const key = status === 'unavailable' ? 'guessword.play_unavailable' : `guessword.reject_${status}`;

        return <p className="rounded-xl border border-warm-200 bg-surface p-6 text-center text-ink-500">{t(key)}</p>;
    }

    return (
        <div className="space-y-4">
            <header className="flex items-center justify-between gap-2 rounded-2xl border border-warm-200 bg-surface px-3 py-2 shadow-soft sm:px-5">
                <span className="rounded-full bg-primary-100 px-3 py-1 font-heading text-xs font-bold tracking-wide text-primary-700 sm:text-sm">
                    {state?.paused ? t('guessword.play_paused') : t('guessword.play_round', { n: state?.roundId ?? '–' })}
                </span>
                <span className="font-heading text-2xl font-extrabold tabular-nums sm:text-3xl" aria-live="off">
                    <Timer state={state} clock={clock} />
                </span>
                <span className="text-xs font-semibold text-ink-500 sm:text-sm">
                    {t('guessword.play_online', { n: state?.online ?? 0 })}
                </span>
            </header>

            {!online && (
                <p className="rounded-lg bg-warning-50 px-3 py-2 text-center text-sm text-warning-800">
                    {t(status === 'offline' ? 'guessword.play_offline' : 'guessword.play_connecting')}
                </p>
            )}

            <RoundEnd state={state} />

            {hint && (
                <p className="rounded-xl border border-warning-300 bg-warning-50 px-3 py-2 text-sm text-ink-800">
                    💡 <b>{t('guessword.play_hint')}:</b> {t(`guessword.hint_${hint.type}`)} <b className="uppercase">{String(hint.word ?? '')}</b>
                </p>
            )}

            <div className="grid gap-4 lg:grid-cols-5">
                <div className="space-y-3 lg:order-2 lg:col-span-2">
                    <form onSubmit={submit} className="flex gap-2" autoComplete="off">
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
                        <button
                            type="submit"
                            disabled={!online}
                            className="shrink-0 rounded-xl bg-primary-600 px-5 py-3 font-semibold text-white shadow-soft transition hover:bg-primary-700 disabled:opacity-50"
                        >
                            {t('guessword.play_send')}
                        </button>
                    </form>
                    <p className="min-h-6 text-center font-semibold" aria-live="polite">{line}</p>

                    <section className="rounded-2xl border border-warm-200 bg-surface p-3 shadow-soft sm:p-4">
                        <div className="flex items-baseline justify-between text-xs font-semibold uppercase tracking-wide text-ink-500">
                            <span>{t('guessword.play_my_words')}</span>
                            <span>{t('guessword.play_place')} <b className="font-heading text-base text-warning-600">{place || '–'}</b></span>
                        </div>
                        {mine.length === 0 ? (
                            <p className="mt-2 text-sm text-ink-400">{t('guessword.play_mine_empty')}</p>
                        ) : (
                            <ul className="mt-2 flex flex-wrap gap-1.5">
                                {mine.map((m) => (
                                    <li key={m[0]} className={`rounded-lg px-2 py-1 font-heading text-xs font-bold uppercase text-white ${rankColor(m[1])}`}>
                                        {m[0]} <small className="font-extrabold">#{fmt(m[1])}</small>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>

                    <p className="text-center text-xs text-ink-400">{t('guessword.play_lang_note')}</p>
                    <p className="text-center text-xs text-ink-500">
                        {authUser ? (
                            t('guessword.play_you_as', { name: me?.name ?? authUser.name })
                        ) : (
                            <>
                                {t('guessword.play_guest_note')}{' '}
                                <Link href={route('login')} className="font-semibold text-primary-700 hover:underline">{t('guessword.play_login')}</Link>
                            </>
                        )}
                    </p>
                </div>

                <section className="lg:order-1 lg:col-span-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                        <div className="flex gap-1 rounded-lg bg-warm-100 p-1 text-sm font-semibold">
                            {[['words', 'play_best_words'], ['leaders', 'play_leaders']].map(([k, label]) => (
                                <button
                                    key={k}
                                    type="button"
                                    onClick={() => setTab(k)}
                                    className={`rounded-md px-3 py-1.5 transition ${tab === k ? 'bg-surface text-primary-700 shadow-soft' : 'text-ink-500 hover:text-ink-800'}`}
                                >
                                    {t(`guessword.${label}`)}
                                </button>
                            ))}
                        </div>
                        <span className="text-xs text-ink-400">{t('guessword.play_words_total', { n: fmt(state?.guesses ?? 0) })}</span>
                    </div>

                    {tab === 'leaders' ? (
                        <Leaders rows={state?.leaders ?? []} />
                    ) : !state || state.top.length === 0 ? (
                        <p className="rounded-xl border border-warm-200 bg-surface p-6 text-center text-ink-500">
                            {t(state?.phase === 'playing' ? 'guessword.play_no_words' : 'guessword.play_waiting')}
                        </p>
                    ) : (
                        <ul className="space-y-1.5">
                            {state.top.map((row) => (
                                <WordRow key={`${state.roundId}:${row.w}`} row={row} mineSet={mineSet} vocab={state.vocab} />
                            ))}
                        </ul>
                    )}
                </section>
            </div>
        </div>
    );
}
