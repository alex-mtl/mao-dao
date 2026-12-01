import Avatar from '@/Components/Avatar';
import PlatformLayout from '@/Layouts/PlatformLayout';
import { Head, Link, router } from '@inertiajs/react';
import { useLaravelReactI18n } from 'laravel-react-i18n';

/** A member's public card: where the player circles in game lists lead. */
export default function Show({ profile, relation }) {
    const { t } = useLaravelReactI18n();

    return (
        <PlatformLayout>
            <Head title={profile.name} />

            <div className="mx-auto max-w-md px-4 py-8">
                <div className="flex flex-col items-center gap-3 rounded-2xl border border-warm-200 bg-surface p-6 text-center shadow-soft">
                    <Avatar name={profile.name} src={profile.avatarUrl} size="xl" />
                    <h1 className="font-heading text-2xl font-bold text-ink-900">{profile.name}</h1>
                    <p className="text-sm text-ink-500">
                        {t('profile.public_games')}: <span className="font-semibold text-ink-900">{profile.mafiaGames}</span>
                    </p>

                    {relation === 'none' && (
                        <button
                            type="button"
                            onClick={() => router.post(route('friends.store'), { recipient_id: profile.id }, { preserveScroll: true })}
                            className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white shadow-soft hover:bg-primary-700"
                        >
                            {t('profile.public_add')}
                        </button>
                    )}
                    {relation === 'sent' && <p className="text-sm text-ink-500">{t('profile.public_sent')}</p>}
                    {relation === 'friends' && <p className="text-sm font-semibold text-accent-700">{t('profile.public_friends')}</p>}
                    {relation === 'incoming' && (
                        <Link href={route('friends.index')} className="text-sm font-medium text-primary-600 hover:underline">
                            {t('profile.public_incoming')}
                        </Link>
                    )}
                    {relation === 'self' && (
                        <Link href={route('profile.edit')} className="text-sm font-medium text-primary-600 hover:underline">
                            {t('profile.public_edit')}
                        </Link>
                    )}
                </div>
            </div>
        </PlatformLayout>
    );
}
