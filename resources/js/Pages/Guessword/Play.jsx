import PlatformLayout from '@/Layouts/PlatformLayout';
import { Head, Link, router } from '@inertiajs/react';
import { useLaravelReactI18n } from 'laravel-react-i18n';
import { useState } from 'react';
import PlayBoard from './Play/PlayBoard';

/**
 * One Guess the Word game made on the site: the board (PlayBoard) under the game's name, with the invite link
 * (a closed game is reachable only by it) and, for its owner, the open / closed switch and deleting the game.
 */
export default function Play({ game }) {
    const { t } = useLaravelReactI18n();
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

    return (
        <PlatformLayout>
            <Head title={game.name} />

            <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                        <Link href={route('guessword.index')} className="text-sm font-semibold text-primary-700 hover:underline">
                            ← {t('guessword.lobby_back')}
                        </Link>
                        <h1 className="mt-1 truncate font-heading text-2xl font-bold text-ink-900">{game.name}</h1>
                        <p className="mt-0.5 text-xs text-ink-500">
                            {game.owner && <>{t('guessword.lobby_by', { name: game.owner })} · </>}
                            {t(`guessword.lobby_${game.visibility}`)} · {t(`guessword.lang_${game.lang}`)} · {t('guessword.lobby_round_min', { n: game.roundMin })}
                        </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                        <button type="button" onClick={copy} className="rounded-lg border-2 border-primary-600 px-3 py-2 text-sm font-semibold text-primary-700 transition hover:bg-primary-50">
                            {copied ? t('guessword.lobby_copied') : t('guessword.lobby_invite')}
                        </button>
                        {game.isOwner && (
                            <button
                                type="button"
                                onClick={() => setVisibility(game.visibility === 'open' ? 'closed' : 'open')}
                                className="rounded-lg border border-warm-300 bg-surface px-3 py-2 text-sm font-semibold text-ink-700 transition hover:bg-warm-50"
                            >
                                {t(game.visibility === 'open' ? 'guessword.lobby_make_closed' : 'guessword.lobby_make_open')}
                            </button>
                        )}
                        {game.canDelete && (
                            <button type="button" onClick={remove} className="rounded-lg border border-danger-300 px-3 py-2 text-sm font-semibold text-danger-700 transition hover:bg-danger-50">
                                {t('guessword.lobby_delete')}
                            </button>
                        )}
                    </div>
                </div>

                <div className="mt-5">
                    <PlayBoard code={game.code} />
                </div>
            </div>
        </PlatformLayout>
    );
}
