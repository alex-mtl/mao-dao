import PlatformLayout from '@/Layouts/PlatformLayout';
import { Head, Link, useForm } from '@inertiajs/react';
import { useLaravelReactI18n } from 'laravel-react-i18n';
import { useEffect, useState } from 'react';

function GameRow({ g, mine }) {
    const { t } = useLaravelReactI18n();

    return (
        <li className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-warm-200 bg-surface px-4 py-3 shadow-soft">
            <div className="min-w-0">
                <p className="truncate font-heading text-lg font-bold text-ink-900">{g.name}</p>
                <p className="mt-0.5 text-xs text-ink-500">
                    {mine ? t(`guessword.lobby_${g.visibility}`) : g.owner && t('guessword.lobby_by', { name: g.owner })} · {t(`guessword.lang_${g.lang}`)} · {t('guessword.lobby_round_min', { n: g.roundMin })}
                </p>
            </div>
            <div className="flex shrink-0 items-center gap-3">
                <span className={`text-sm font-semibold ${g.online > 0 ? 'text-accent-700' : 'text-ink-400'}`}>
                    {t('guessword.lobby_online', { n: g.online })}
                </span>
                <Link href={g.url} className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white shadow-soft transition hover:bg-primary-700">
                    {t('guessword.lobby_join')}
                </Link>
            </div>
        </li>
    );
}

function CreateForm({ options, onClose }) {
    const { t } = useLaravelReactI18n();
    const form = useForm({ name: '', visibility: 'open', lang: 'ru', level: 2, round_min: 10 });
    const levels = options.levels.filter((l) => l !== 3 || form.data.lang === 'ru');
    const field = 'mt-1 w-full rounded-lg border-warm-300 bg-surface text-ink-900 focus:border-primary-500 focus:ring-primary-500';

    return (
        <form
            onSubmit={(e) => { e.preventDefault(); form.post(route('guessword.play.store')); }}
            className="mt-4 grid gap-4 rounded-2xl border-2 border-primary-300 bg-surface p-4 shadow-soft sm:grid-cols-2"
        >
            <label className="block text-sm font-semibold text-ink-700 sm:col-span-2">
                {t('guessword.lobby_name')}
                <input value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} maxLength={60} placeholder={t('guessword.lobby_name_placeholder')} className={field} />
                {form.errors.name && <span className="mt-1 block text-sm font-normal text-danger-600">{form.errors.name}</span>}
            </label>

            <fieldset className="sm:col-span-2">
                <legend className="text-sm font-semibold text-ink-700">{t('guessword.lobby_access')}</legend>
                <div className="mt-1 grid gap-2 sm:grid-cols-2">
                    {['open', 'closed'].map((v) => (
                        <label key={v} className={`flex cursor-pointer gap-2 rounded-lg border-2 p-3 text-sm ${form.data.visibility === v ? 'border-primary-500 bg-primary-50' : 'border-warm-200'}`}>
                            <input type="radio" name="visibility" checked={form.data.visibility === v} onChange={() => form.setData('visibility', v)} className="mt-0.5 text-primary-600 focus:ring-primary-500" />
                            <span><b className="text-ink-900">{t(`guessword.lobby_${v}`)}</b><br /><span className="text-ink-500">{t(`guessword.lobby_${v}_hint`)}</span></span>
                        </label>
                    ))}
                </div>
            </fieldset>

            <label className="block text-sm font-semibold text-ink-700">
                {t('guessword.lobby_lang')}
                <select value={form.data.lang} onChange={(e) => form.setData((d) => ({ ...d, lang: e.target.value, level: e.target.value !== 'ru' && d.level === 3 ? 2 : d.level }))} className={field}>
                    {options.langs.map((l) => <option key={l} value={l}>{t(`guessword.lang_${l}`)}</option>)}
                </select>
            </label>
            <label className="block text-sm font-semibold text-ink-700">
                {t('guessword.lobby_level')}
                <select value={form.data.level} onChange={(e) => form.setData('level', Number(e.target.value))} className={field}>
                    {levels.map((l) => <option key={l} value={l}>{t(`guessword.level_${l}`)}</option>)}
                </select>
            </label>
            <label className="block text-sm font-semibold text-ink-700">
                {t('guessword.lobby_round')}
                <select value={form.data.round_min} onChange={(e) => form.setData('round_min', Number(e.target.value))} className={field}>
                    {options.roundMinutes.map((m) => <option key={m} value={m}>{t('guessword.lobby_round_min', { n: m })}</option>)}
                </select>
            </label>

            <div className="flex items-end justify-end gap-2 sm:col-span-2">
                <button type="button" onClick={onClose} className="rounded-lg border border-warm-300 px-4 py-2 text-sm font-semibold text-ink-700 hover:bg-warm-50">{t('guessword.lobby_cancel')}</button>
                <button type="submit" disabled={form.processing} className="rounded-lg bg-primary-600 px-5 py-2 text-sm font-semibold text-white shadow-soft hover:bg-primary-700 disabled:opacity-50">{t('guessword.lobby_create_go')}</button>
            </div>
        </form>
    );
}

/**
 * The home of the Guess the Word section: the open games made on the site (live player counts), a form to make
 * one (members) and the games of the member. Public: anyone may join an open game or open an invite link.
 * The TikTok LIVE streamers' page stays where it was, one link away.
 */
export default function Lobby({ games, engineOnline, mine, canCreate, maxPerUser, options, canStart }) {
    const { t } = useLaravelReactI18n();
    const [list, setList] = useState({ games, engineOnline });
    const [creating, setCreating] = useState(false);

    useEffect(() => {
        const load = () => fetch(route('guessword.lobby.games'), { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
            .then((r) => (r.ok ? r.json() : null)).then((d) => d && setList(d)).catch(() => {});
        const id = setInterval(() => { if (!document.hidden) load(); }, 8000);
        return () => clearInterval(id);
    }, []);

    return (
        <PlatformLayout>
            <Head title={t('guessword.title')} />

            <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 lg:px-8">
                <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                        <h1 className="font-heading text-2xl font-bold text-ink-900">{t('guessword.title')}</h1>
                        <p className="mt-1 text-sm text-ink-500">{t('guessword.lobby_subtitle')}</p>
                    </div>
                    {canCreate ? (
                        <button type="button" onClick={() => setCreating((v) => !v)} className="shrink-0 rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white shadow-soft transition hover:bg-primary-700">
                            {t('guessword.lobby_create')}
                        </button>
                    ) : (
                        <Link href={route('login')} className="shrink-0 rounded-lg border-2 border-primary-600 px-4 py-2 text-sm font-semibold text-primary-700 transition hover:bg-primary-50">
                            {t('guessword.lobby_login_to_create')}
                        </Link>
                    )}
                </div>

                {creating && canCreate && (mine.length >= maxPerUser
                    ? <p className="mt-4 rounded-lg bg-warning-50 p-3 text-sm text-warning-800">{t('guessword.lobby_limit', { n: maxPerUser })}</p>
                    : <CreateForm options={options} onClose={() => setCreating(false)} />)}

                {mine.length > 0 && (
                    <section className="mt-8" aria-labelledby="gw-mine">
                        <h2 id="gw-mine" className="font-heading text-lg font-bold text-ink-900">{t('guessword.lobby_mine')}</h2>
                        <ul className="mt-3 space-y-3">{mine.map((g) => <GameRow key={g.code} g={g} mine />)}</ul>
                    </section>
                )}

                <section className="mt-8" aria-labelledby="gw-open">
                    <h2 id="gw-open" className="font-heading text-lg font-bold text-ink-900">{t('guessword.lobby_open_games')}</h2>
                    {!list.engineOnline && (
                        <p className="mt-3 rounded-lg bg-warning-50 p-3 text-sm text-warning-800">{t('guessword.engine_offline')}</p>
                    )}
                    {list.games.length === 0 ? (
                        <p className="mt-3 rounded-xl border border-warm-200 bg-surface p-6 text-center text-ink-500">{t('guessword.lobby_none')}</p>
                    ) : (
                        <ul className="mt-3 space-y-3">{list.games.map((g) => <GameRow key={g.code} g={g} />)}</ul>
                    )}
                </section>

                <p className="mt-10 text-center text-sm text-ink-500">
                    {t('guessword.lobby_tiktok_hint')}{' '}
                    <Link href={route('guessword.tiktok')} className="font-semibold text-primary-700 hover:underline">
                        {canStart ? t('guessword.start_game') : t('guessword.running_heading')}
                    </Link>
                </p>
            </div>
        </PlatformLayout>
    );
}
