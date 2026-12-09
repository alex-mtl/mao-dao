import PlatformLayout from '@/Layouts/PlatformLayout';
import { Head, Link, router, usePage } from '@inertiajs/react';
import { useLaravelReactI18n } from 'laravel-react-i18n';
import { useState } from 'react';
import { ArrowLeftIcon, EllipsisVerticalIcon } from '@heroicons/react/24/outline';
import PlayBoard from './Play/PlayBoard';

/** Everything about the game except playing it: name, settings, invite link, owner's controls, who you play as. */
function InfoMenu({ game }) {
    const { t } = useLaravelReactI18n();
    const authUser = usePage().props.auth.user;
    const [open, setOpen] = useState(false);
    const [copied, setCopied] = useState(false);

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(game.url);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            window.prompt(t('guessword.lobby_invite'), game.url);
        }
    };
    const setVisibility = (visibility) => router.patch(route('guessword.play.update', game.code), { visibility }, { preserveScroll: true });
    const remove = () => {
        if (window.confirm(t('guessword.lobby_delete_confirm'))) router.delete(route('guessword.play.destroy', game.code));
    };
    const btn = 'w-full rounded-lg border px-3 py-2 text-sm font-semibold transition';

    return (
        <div className="relative">
            <button type="button" onClick={() => setOpen((v) => !v)} aria-label={t('guessword.play_menu')} aria-expanded={open}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-500 hover:bg-warm-100 hover:text-ink-800">
                <EllipsisVerticalIcon className="h-5 w-5" aria-hidden="true" />
            </button>
            {open && (
                <>
                    <button type="button" className="fixed inset-0 z-30 cursor-default" aria-hidden="true" tabIndex={-1} onClick={() => setOpen(false)} />
                    <div className="absolute right-0 top-full z-40 mt-2 w-72 max-w-[85vw] space-y-2 rounded-2xl border border-warm-200 bg-surface p-3 shadow-elevated">
                        <div>
                            <p className="font-heading text-lg font-bold text-ink-900">{game.name}</p>
                            <p className="text-xs text-ink-500">
                                {game.owner && <>{t('guessword.lobby_by', { name: game.owner })} · </>}
                                {t(`guessword.lobby_${game.visibility}`)} · {t(`guessword.lang_${game.lang}`)} · {t(`guessword.level_${game.level}`)} · {t('guessword.lobby_round_min', { n: game.roundMin })}
                            </p>
                        </div>
                        <button type="button" onClick={copy} className={`${btn} border-primary-600 text-primary-700 hover:bg-primary-50`}>
                            {copied ? t('guessword.lobby_copied') : t('guessword.lobby_invite')}
                        </button>
                        {game.isOwner && (
                            <button type="button" onClick={() => setVisibility(game.visibility === 'open' ? 'closed' : 'open')} className={`${btn} border-warm-300 text-ink-700 hover:bg-warm-50`}>
                                {t(game.visibility === 'open' ? 'guessword.lobby_make_closed' : 'guessword.lobby_make_open')}
                            </button>
                        )}
                        {game.canDelete && (
                            <button type="button" onClick={remove} className={`${btn} border-danger-300 text-danger-700 hover:bg-danger-50`}>{t('guessword.lobby_delete')}</button>
                        )}
                        <p className="text-center text-xs text-ink-500">
                            {authUser ? t('guessword.play_you_as', { name: authUser.name }) : (
                                <>{t('guessword.play_guest_note')}{' '}<Link href={route('login')} className="font-semibold text-primary-700 hover:underline">{t('guessword.play_login')}</Link></>
                            )}
                        </p>
                    </div>
                </>
            )}
        </div>
    );
}

/**
 * One Guess the Word game made on the site. A game screen: it fills the viewport under the thin header (no
 * footer, no banner — useIsGameScreen), the table of words and the input are all there is; the game's name and
 * settings are one tap away in the menu (CLAUDE.md, "Game screens").
 */
export default function Play({ game }) {
    const { t } = useLaravelReactI18n();

    return (
        <PlatformLayout>
            <Head title={game.name} />
            <div className="h-[calc(100dvh-3.5rem)]">
                <PlayBoard
                    code={game.code}
                    leading={(
                        <Link href={route('guessword.index')} aria-label={t('guessword.lobby_back')} className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-500 hover:bg-warm-100 hover:text-ink-800">
                            <ArrowLeftIcon className="h-5 w-5" aria-hidden="true" />
                        </Link>
                    )}
                    trailing={<InfoMenu game={game} />}
                />
            </div>
        </PlatformLayout>
    );
}
