import { useLaravelReactI18n } from 'laravel-react-i18n';
import { useState } from 'react';
import AnagramMonitor from './AnagramMonitor';
import QuizMonitor, { QUIZ_TOPICS, topicLabel } from './QuizMonitor';
import GameMonitor from './GameMonitor';
import GiftCatalog from './GiftCatalog';
import ListenMonitor from './ListenMonitor';
import ScreenTab, { ScreenQuick } from './ScreenTab';
import { GiftsTab, ToastsTab } from './ToastsAndGifts';

// the panel's modes (engine game names) and the sections of each mode
export const MODES = ['battle', 'guess', 'anagram', 'quiz', 'streamer', 'listen'];
const SECTIONS = {
    battle: ['gifts', 'toasts', 'likes', 'catalog'],
    guess: ['game', 'frame', 'screen', 'gifts', 'toasts', 'likes', 'catalog'],
    anagram: ['game', 'frame', 'screen', 'gifts', 'toasts', 'likes', 'catalog'],
    quiz: ['game', 'frame', 'screen', 'gifts', 'toasts', 'likes', 'catalog'],
    streamer: ['frame', 'gifts', 'toasts', 'likes', 'catalog'],
    listen: [],                              // no settings of its own: the monitor is the whole mode (ListenMonitor)
};
const LIVE_SECTIONS = ['screen'];            // applied at once, no Apply button
const FLOW = ['guess', 'anagram', 'quiz'];   // modes with rounds: their settings turn over to the "game flow" monitor
const TAB_KEY = { game: 'guessword.tab_game', frame: 'guessword.tab_frame', screen: 'guessword.tab_screen', gifts: 'guessword.tab_gifts',
                  toasts: 'guessword.tab_toasts', likes: 'guessword.tab_likes', catalog: 'guessword.tab_catalog' };
// like thresholds the streamer picks from (every N likes of one viewer), the same for every show; 0 = off.
// Any other whole number in LIKES_MIN..LIKES_MAX can be typed in (the engine's LIKE_STEPS / LIKES_RANGE).
const LIKE_STEPS = [100, 200, 300, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 250000, 500000, 1000000];
// the extra reward of a like show, given with its animation (the engine's settings.REWARDS)
const REWARDS = ['none', 'hint', 'round', 'stream'];
const LIKES_MIN = 10;
const LIKES_MAX = 10000000;
const kilo = (n) => (n >= 1000000 ? n / 1000000 + 'M' : n >= 1000 ? n / 1000 + 'K' : String(n));

export function Seg({ value, options, onChange, label = String }) {
    return (
        <span className="inline-flex max-w-full flex-wrap gap-0.5 rounded-lg bg-warm-100 p-0.5">
            {options.map((o) => (
                <button
                    key={o}
                    type="button"
                    onClick={() => onChange(o)}
                    className={
                        'rounded-md px-2.5 py-1 text-sm font-semibold transition ' +
                        (o === value ? 'bg-surface text-ink-900 shadow-sm' : 'text-ink-500 hover:text-ink-800')
                    }
                >
                    {label(o)}
                </button>
            ))}
        </span>
    );
}

export function Switch({ on, onChange, title }) {
    return (
        <button
            type="button"
            title={title}
            onClick={() => onChange(!on)}
            className={'relative h-6 w-10 flex-none rounded-full transition ' + (on ? 'bg-primary-500' : 'bg-warm-300')}
        >
            <span className={'absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ' + (on ? 'left-[18px]' : 'left-0.5')} />
        </button>
    );
}

function Field({ label, children }) {
    return (
        <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-800">
            {label}
            <span>{children}</span>
        </label>
    );
}

/** One row "thing — on/off — every N likes": off = 0, on brings back the last threshold (or the first step). */
function LikesRow({ title, sub, value, onChange, reward, onReward }) {
    const { t } = useLaravelReactI18n();
    const [last, setLast] = useState(value || LIKE_STEPS[0]);
    // a value outside the list (typed in, or saved before the list changed) shows as the custom one
    const [custom, setCustom] = useState(!!value && !LIKE_STEPS.includes(value));
    const [text, setText] = useState(value ? String(value) : '');
    const on = !!value;
    const pick = (v) => { setLast(v); onChange(v); };
    const typed = (str) => {
        setText(str);
        const n = Number(str);
        if (Number.isInteger(n) && n >= LIKES_MIN && n <= LIKES_MAX) pick(n);
    };
    const bad = custom && on && Number(text) !== value;
    return (
        <tr className="border-t border-warm-100 first:border-t-0">
            <td className="w-[40%] py-2.5 pr-3">
                <div className="text-sm font-medium text-ink-900">{title}</div>
                <div className="text-xs text-ink-500">{sub}</div>
            </td>
            <td className="py-2.5 pr-3">
                <Switch on={on} onChange={(v) => onChange(v ? last : 0)} />
            </td>
            <td className={'py-2.5 ' + (on ? '' : 'pointer-events-none opacity-40')}>
                <span className="flex flex-wrap items-center gap-2">
                    <select
                        className="h-9 rounded-lg border-warm-300 bg-surface py-0 text-sm font-semibold text-ink-900"
                        value={custom ? 'custom' : (value || last)}
                        disabled={!on}
                        onChange={(e) => {
                            if (e.target.value === 'custom') {
                                setCustom(true);
                                setText(String(value || last));
                            } else {
                                setCustom(false);
                                pick(Number(e.target.value));
                            }
                        }}
                    >
                        {LIKE_STEPS.map((n) => <option key={n} value={n}>{kilo(n)}</option>)}
                        <option value="custom">{t('guessword.likes_custom')}</option>
                    </select>
                    {custom && (
                        <input
                            type="number"
                            min={LIKES_MIN}
                            max={LIKES_MAX}
                            step="1"
                            className={'h-9 w-32 rounded-lg bg-surface py-0 text-sm text-ink-900 ' + (bad ? 'border-red-400' : 'border-warm-300')}
                            value={text}
                            disabled={!on}
                            onChange={(e) => typed(e.target.value)}
                            title={t('guessword.likes_custom_hint', { min: LIKES_MIN, max: kilo(LIKES_MAX) })}
                        />
                    )}
                </span>
            </td>
            <td className={'py-2.5 pl-3 ' + (on ? '' : 'pointer-events-none opacity-40')}>
                <select
                    className="h-9 rounded-lg border-warm-300 bg-surface py-0 text-sm text-ink-900"
                    value={reward || 'none'}
                    disabled={!on}
                    onChange={(e) => onReward(e.target.value)}
                >
                    {REWARDS.map((r) => <option key={r} value={r}>{t('guessword.reward_' + r)}</option>)}
                </select>
            </td>
        </tr>
    );
}

/** The quiz's game settings: the question's time, questions per round, the answer on screen, the break, topics, level */
function QuizSettings({ s, sec }) {
    const { t } = useLaravelReactI18n();
    const q = s.draft.quiz || {};
    const set = (k) => (v) => s.set('quiz', k, v);
    const topics = (q.topics || '').split(',').filter(Boolean);
    const toggle = (k) => {
        const next = topics.includes(k) ? topics.filter((x) => x !== k) : [...topics, k];
        if (next.length) s.set('quiz', 'topics', QUIZ_TOPICS.filter((x) => next.includes(x)).join(','));
    };
    const len = (q.qcount || 5) * ((q.qtime || 30) + (q.answer_sec || 6) + 2) + 5;
    return (
        <>
            <div className="border-b border-warm-100 py-3">
                <h3 className="mb-3 font-heading text-base font-bold text-ink-900">{t('guessword.group_rounds')}</h3>
                <div className="grid gap-4 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                        <Field label={t('guessword.qz_opt_qtime')}>
                            <Seg value={q.qtime} options={s.choices('quiz', 'qtime')} label={sec} onChange={set('qtime')} />
                        </Field>
                        <p className="mt-1 text-xs text-ink-500">{t('guessword.qz_round_len', { t: Math.floor(len / 60) + ':' + String(len % 60).padStart(2, '0') })}</p>
                    </div>
                    <Field label={t('guessword.qz_opt_qcount')}>
                        <Seg value={q.qcount} options={s.choices('quiz', 'qcount')} onChange={set('qcount')} />
                    </Field>
                    <Field label={t('guessword.qz_opt_answer')}>
                        <Seg value={q.answer_sec} options={s.choices('quiz', 'answer_sec')} label={sec} onChange={set('answer_sec')} />
                    </Field>
                    <Field label={t('guessword.opt_pause')}>
                        <Seg value={q.pause} options={s.choices('quiz', 'pause')}
                             label={(n) => (n >= 60 ? t('guessword.min', { n: n / 60 }) : n ? sec(n) : '0')} onChange={set('pause')} />
                    </Field>
                    <Field label={t('guessword.qz_opt_level')}>
                        <Seg value={q.level} options={s.choices('quiz', 'level')} label={(v) => t('guessword.qz_level_' + v)} onChange={set('level')} />
                    </Field>
                    <Field label={t('guessword.qz_opt_order')}>
                        <Seg value={q.order} options={s.choices('quiz', 'order')} label={(v) => t('guessword.qz_order_' + v)} onChange={set('order')} />
                    </Field>
                    <div>
                        <Field label={t('guessword.qz_opt_hints')}>
                            <Seg value={q.hints} options={s.choices('quiz', 'hints')} label={(v) => (v ? t('guessword.qz_hints_n', { n: v }) : t('guessword.qz_hints_0'))} onChange={set('hints')} />
                        </Field>
                        <p className="mt-1 text-xs text-ink-500">{t('guessword.qz_hints_help')}</p>
                    </div>
                    {q.hints > 0 && (
                        <div>
                            <Field label={t('guessword.qz_opt_tags')}>
                                <Seg value={q.tags} options={s.choices('quiz', 'tags')} label={(v) => t('guessword.qz_tags_' + v)} onChange={set('tags')} />
                            </Field>
                            <p className="mt-1 text-xs text-ink-500">{t('guessword.qz_tags_help')}</p>
                        </div>
                    )}
                    <div className="flex flex-col gap-1.5 text-sm font-medium text-ink-800 sm:col-span-2">
                        {t('guessword.qz_opt_topics')}
                        <span className="flex flex-wrap gap-1.5">
                            {QUIZ_TOPICS.map((k) => (
                                <label key={k} className={'flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm font-semibold ' +
                                    (topics.includes(k) ? 'border-primary-400 bg-primary-50 text-ink-900' : 'border-warm-300 bg-surface text-ink-500')}>
                                    <input type="checkbox" className="rounded border-warm-300 text-primary-500" checked={topics.includes(k)} onChange={() => toggle(k)} />
                                    {topicLabel(t, k)}
                                </label>
                            ))}
                        </span>
                        <span className="text-xs font-normal text-ink-500">{t('guessword.qz_topics_help')}</span>
                    </div>
                </div>
                <p className="mt-3 text-xs text-ink-500">{t('guessword.qz_rules')}</p>
            </div>
            <div className="py-3">
                <h3 className="mb-3 font-heading text-base font-bold text-ink-900">{t('guessword.group_players')}</h3>
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label={t('guessword.opt_follow')}>
                        <Seg value={q.follow} options={s.choices('quiz', 'follow')} label={(n) => t('guessword.opt_follow_' + n)} onChange={set('follow')} />
                    </Field>
                    {q.follow === 2 && (
                        <Field label={t('guessword.opt_fan_min')}>
                            <Seg value={q.fan_min} options={s.choices('quiz', 'fan_min')} label={(n) => t('guessword.opt_fan_min_v', { n })} onChange={set('fan_min')} />
                        </Field>
                    )}
                </div>
            </div>
        </>
    );
}

export default function SettingsPanel({ s, mode, setMode, footer, bonusesUrl }) {
    const { t } = useLaravelReactI18n();
    const [tab, setTab] = useState({ battle: 'gifts', guess: 'game', anagram: 'game', quiz: 'game', streamer: 'frame', listen: '' });
    const section = tab[mode];
    // the panel turns over: the settings, or the monitor of the guess game (remembered on this device)
    const [view, setViewState] = useState(() => { try { return localStorage.getItem('gw-panel-view') || 'settings'; } catch { return 'settings'; } });
    const setView = (v) => { setViewState(v); try { localStorage.setItem('gw-panel-view', v); } catch { /* private mode */ } };
    const monitor = view === 'monitor' && FLOW.includes(mode);
    const listen = mode === 'listen';           // Listen mode: only the monitor of what the engine heard
    const g = s.draft.guess || {};
    const an = s.draft.anagram || {};
    const fr = s.draft[mode] || {};            // the frame of guess / anagram
    const gl = s.draft.global || {};
    const sec = (n) => t('guessword.sec', { n });

    const frameSeg = (game) => (
        <Field label={t('guessword.opt_frame')}>
            <Seg value={s.draft[game]?.frame} options={s.choices(game, 'frame')} label={(v) => '9:' + v}
                 onChange={(v) => s.set(game, 'frame', v)} />
        </Field>
    );

    return (
        <div className="rounded-2xl border-2 border-warm-200 bg-surface shadow-soft">
            <div className="sticky top-14 z-10 rounded-t-2xl border-b border-warm-200 bg-surface">
                <div className="flex flex-wrap items-center gap-2 px-3 pb-2 pt-3">
                    <div className="flex gap-1 rounded-xl bg-warm-100 p-1">
                        {MODES.map((m) => (
                            <button
                                key={m}
                                type="button"
                                onClick={() => setMode(m)}
                                className={
                                    'h-9 whitespace-nowrap rounded-lg px-3.5 text-sm font-semibold transition ' +
                                    (m === mode ? 'bg-surface text-ink-900 shadow-sm' : 'text-ink-500 hover:text-ink-800')
                                }
                            >
                                {t('guessword.mode_' + m)}
                            </button>
                        ))}
                    </div>
                    {FLOW.includes(mode) && (
                        <button type="button" onClick={() => setView(monitor ? 'settings' : 'monitor')}
                                className="ml-auto flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-warm-300 bg-surface px-3 text-sm font-semibold text-ink-800 hover:bg-warm-50">
                            <span className={monitor ? 'text-ink-500' : 'text-ink-900'}>⚙ {t('guessword.view_settings')}</span>
                            <span className="text-primary-500">⇄</span>
                            <span className={monitor ? 'text-ink-900' : 'text-ink-500'}>📊 {t('guessword.view_monitor')}</span>
                        </button>
                    )}
                </div>
                {!monitor && !listen && <div className="flex items-center gap-1 overflow-x-auto px-3">
                    {SECTIONS[mode].map((k) => (
                        <button
                            key={k}
                            type="button"
                            onClick={() => setTab({ ...tab, [mode]: k })}
                            className={
                                'h-10 whitespace-nowrap border-b-2 px-3 text-sm font-semibold ' +
                                (k === section ? 'border-primary-500 text-ink-900' : 'border-transparent text-ink-500 hover:text-ink-800')
                            }
                        >
                            {t(TAB_KEY[k])}
                        </button>
                    ))}
                    <span className="flex-1" />
                    {LIVE_SECTIONS.includes(section)
                        ? <span className="whitespace-nowrap text-xs font-semibold text-success-600">{t('guessword.scr_live')}</span>
                        : <span className="whitespace-nowrap text-xs text-ink-500">
                              {s.changes ? t('guessword.changes', { n: s.changes }) : t('guessword.no_changes')}
                          </span>}
                </div>}
            </div>

            {listen && !s.failed && s.info && <ListenMonitor s={s} />}
            {listen && s.failed && <p className="px-5 py-4 text-sm text-danger-700">{t('guessword.settings_offline')}</p>}
            {monitor && !s.failed && s.info && <ScreenQuick s={s} game={mode} />}
            {monitor && mode === 'guess' && <GameMonitor s={s} bonusesUrl={bonusesUrl} />}
            {monitor && mode === 'anagram' && <AnagramMonitor s={s} />}
            {monitor && mode === 'quiz' && <QuizMonitor s={s} bonusesUrl={bonusesUrl} />}

            <div className={'px-5 py-2' + (monitor || listen ? ' hidden' : '')}>
                {s.failed && <p className="py-4 text-sm text-danger-700">{t('guessword.settings_offline')}</p>}

                {!s.failed && s.info && mode === 'guess' && section === 'game' && (
                    <>
                        <div className="border-b border-warm-100 py-3">
                            <h3 className="mb-3 font-heading text-base font-bold text-ink-900">{t('guessword.group_rounds')}</h3>
                            <div className="grid gap-4 sm:grid-cols-2">
                                <Field label={t('guessword.opt_round_min')}>
                                    <Seg value={g.round_min} options={s.choices('guess', 'round_min')} label={(n) => t('guessword.min', { n })}
                                         onChange={(v) => s.set('guess', 'round_min', v)} />
                                </Field>
                                <Field label={t('guessword.opt_pause')}>
                                    <Seg value={g.pause} options={s.choices('guess', 'pause')}
                                         label={(n) => (n >= 60 ? t('guessword.min', { n: n / 60 }) : n ? sec(n) : '0')}
                                         onChange={(v) => s.set('guess', 'pause', v)} />
                                </Field>
                                <Field label={t('guessword.opt_level')}>
                                    <Seg value={g.level} options={s.choices('guess', 'level')} label={(n) => t('guessword.opt_level_' + n)}
                                         onChange={(v) => s.set('guess', 'level', v)} />
                                </Field>
                                <Field label={t('guessword.opt_row_anim')}>
                                    <Seg value={g.row_anim} options={s.choices('guess', 'row_anim')} label={sec}
                                         onChange={(v) => s.set('guess', 'row_anim', v)} />
                                </Field>
                                <Field label={t('guessword.opt_hint_cd')}>
                                    <Seg value={g.hint_cd} options={s.choices('guess', 'hint_cd')} label={sec}
                                         onChange={(v) => s.set('guess', 'hint_cd', v)} />
                                </Field>
                            </div>
                        </div>
                        <div className="py-3">
                            <h3 className="mb-3 font-heading text-base font-bold text-ink-900">{t('guessword.group_players')}</h3>
                            <div className="grid gap-4 sm:grid-cols-2">
                                <Field label={t('guessword.opt_follow')}>
                                    <Seg value={g.follow} options={s.choices('guess', 'follow')} label={(n) => t('guessword.opt_follow_' + n)}
                                         onChange={(v) => s.set('guess', 'follow', v)} />
                                </Field>
                                <Field label={t('guessword.opt_grace')}>
                                    <Seg value={g.grace} options={s.choices('guess', 'grace')} label={sec}
                                         onChange={(v) => s.set('guess', 'grace', v)} />
                                </Field>
                                {g.follow === 2 && (
                                    <Field label={t('guessword.opt_fan_min')}>
                                        <Seg value={g.fan_min} options={s.choices('guess', 'fan_min')} label={(n) => t('guessword.opt_fan_min_v', { n })}
                                             onChange={(v) => s.set('guess', 'fan_min', v)} />
                                    </Field>
                                )}
                                <Field label={t('guessword.opt_battle_mode')}>
                                    <Seg value={g.battle_mode} options={s.choices('guess', 'battle_mode')} label={(n) => t('guessword.opt_battle_mode_' + n)}
                                         onChange={(v) => s.set('guess', 'battle_mode', v)} />
                                </Field>
                            </div>
                        </div>
                    </>
                )}

                {!s.failed && s.info && mode === 'anagram' && section === 'game' && (
                    <>
                        <div className="border-b border-warm-100 py-3">
                            <h3 className="mb-3 font-heading text-base font-bold text-ink-900">{t('guessword.group_rounds')}</h3>
                            <div className="grid gap-4 sm:grid-cols-2">
                                <Field label={t('guessword.opt_round_min')}>
                                    <Seg value={an.round_min} options={s.choices('anagram', 'round_min')} label={(n) => t('guessword.min', { n })}
                                         onChange={(v) => s.set('anagram', 'round_min', v)} />
                                </Field>
                                <Field label={t('guessword.opt_pause')}>
                                    <Seg value={an.pause} options={s.choices('anagram', 'pause')}
                                         label={(n) => (n >= 60 ? t('guessword.min', { n: n / 60 }) : n ? sec(n) : '0')}
                                         onChange={(v) => s.set('anagram', 'pause', v)} />
                                </Field>
                                <Field label={t('guessword.opt_mult')}>
                                    <Seg value={an.mult} options={s.choices('anagram', 'mult')} label={(n) => t('guessword.opt_mult_' + n)}
                                         onChange={(v) => s.set('anagram', 'mult', v)} />
                                </Field>
                            </div>
                            <p className="mt-3 text-xs text-ink-500">{t('guessword.anagram_rules')}</p>
                        </div>
                        <div className="py-3">
                            <h3 className="mb-3 font-heading text-base font-bold text-ink-900">{t('guessword.group_players')}</h3>
                            <div className="grid gap-4 sm:grid-cols-2">
                                <Field label={t('guessword.opt_follow')}>
                                    <Seg value={an.follow} options={s.choices('anagram', 'follow')} label={(n) => t('guessword.opt_follow_' + n)}
                                         onChange={(v) => s.set('anagram', 'follow', v)} />
                                </Field>
                                {an.follow === 2 && (
                                    <Field label={t('guessword.opt_fan_min')}>
                                        <Seg value={an.fan_min} options={s.choices('anagram', 'fan_min')} label={(n) => t('guessword.opt_fan_min_v', { n })}
                                             onChange={(v) => s.set('anagram', 'fan_min', v)} />
                                    </Field>
                                )}
                            </div>
                        </div>
                    </>
                )}

                {!s.failed && s.info && mode === 'quiz' && section === 'game' && <QuizSettings s={s} sec={sec} />}

                {!s.failed && s.info && FLOW.includes(mode) && section === 'frame' && (
                    <div className="grid gap-4 py-3 sm:grid-cols-2">
                        {frameSeg(mode)}
                        <Field label={t('guessword.opt_chat_zone')}>
                            <Seg value={fr.chat_zone} options={s.choices(mode, 'chat_zone')}
                                 label={(n) => (n ? n + '%' : t('guessword.opt_chat_zone_off'))}
                                 onChange={(v) => s.set(mode, 'chat_zone', v)} />
                        </Field>
                        <Field label={t('guessword.opt_chroma')}>
                            <span className="flex items-center gap-3">
                                <Switch on={!!fr.chroma} onChange={(v) => s.set(mode, 'chroma', v ? 1 : 0)} />
                                <select
                                    className={'h-9 rounded-lg border-warm-300 bg-surface py-0 text-sm text-ink-900 ' + (fr.chroma ? '' : 'opacity-40')}
                                    value={fr.chroma_top}
                                    disabled={!fr.chroma}
                                    onChange={(e) => s.set(mode, 'chroma_top', Number(e.target.value))}
                                >
                                    {s.choices(mode, 'chroma_top').map((n) => (
                                        <option key={n} value={n}>{t('guessword.opt_chroma_top', { n })}</option>
                                    ))}
                                </select>
                            </span>
                        </Field>
                    </div>
                )}

                {!s.failed && s.info && FLOW.includes(mode) && section === 'screen' && <ScreenTab s={s} game={mode} />}

                {!s.failed && s.info && mode === 'streamer' && section === 'frame' &&<div className="py-3">{frameSeg('streamer')}</div>}

                {!s.failed && s.info && section === 'toasts' && <ToastsTab s={s} mode={mode} />}
                {!s.failed && s.info && section === 'gifts' && <GiftsTab s={s} mode={mode} />}
                {!s.failed && s.info && section === 'catalog' && <GiftCatalog catalog={s.info.gifts?.catalog || []} />}

                {!s.failed && s.info && section === 'likes' && (
                    <>
                        <table className="w-full border-collapse">
                            <thead>
                                <tr className="text-left text-[11px] font-semibold uppercase tracking-wide text-ink-500">
                                    <th className="py-2">{t('guessword.col_anim')}</th>
                                    <th className="py-2">{t('guessword.col_on')}</th>
                                    <th className="py-2">{t('guessword.col_likes')}</th>
                                    <th className="py-2 pl-3">{t('guessword.col_reward')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                <LikesRow title={t('guessword.balloon')} sub={t('guessword.balloon_d')}
                                          value={gl.balloon_likes} onChange={(v) => s.set('global', 'balloon_likes', v)}
                                          reward={gl.balloon_reward} onReward={(v) => s.set('global', 'balloon_reward', v)} />
                                <LikesRow title={t('guessword.plane')} sub={t('guessword.plane_d')}
                                          value={gl.plane_auto} onChange={(v) => s.set('global', 'plane_auto', v)}
                                          reward={gl.plane_reward} onReward={(v) => s.set('global', 'plane_reward', v)} />
                                <LikesRow title={t('guessword.bomber')} sub={t('guessword.plane_d')}
                                          value={gl.bomber} onChange={(v) => s.set('global', 'bomber', v)}
                                          reward={gl.bomber_reward} onReward={(v) => s.set('global', 'bomber_reward', v)} />
                                <LikesRow title={t('guessword.snowball')} sub={t('guessword.plane_d')}
                                          value={gl.snowball} onChange={(v) => s.set('global', 'snowball', v)}
                                          reward={gl.snowball_reward} onReward={(v) => s.set('global', 'snowball_reward', v)} />
                                <LikesRow title={t('guessword.cake')} sub={t('guessword.plane_d')}
                                          value={gl.cake} onChange={(v) => s.set('global', 'cake', v)}
                                          reward={gl.cake_reward} onReward={(v) => s.set('global', 'cake_reward', v)} />
                            </tbody>
                        </table>
                    </>
                )}
            </div>

            {!monitor && !listen && footer}
        </div>
    );
}
