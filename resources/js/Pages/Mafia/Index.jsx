import PlatformLayout from '@/Layouts/PlatformLayout';
import { CreateRoomForm, JoinByCodeForm } from '@/Components/Mafia/RoomForms';
import RoomList from '@/Components/Mafia/RoomList';
import { Head, Link, usePage } from '@inertiajs/react';
import { useLaravelReactI18n } from 'laravel-react-i18n';
import { useEffect } from 'react';

/**
 * The page scales with the screen width: every rem (text, paddings, header
 * height, widths) grows from 16px at 1333px wide to 28px, so a big monitor
 * is filled instead of showing a small column in the middle.
 */
function useScreenScale() {
    useEffect(() => {
        const root = document.documentElement;
        const previous = root.style.fontSize;
        root.style.fontSize = 'clamp(16px, 1.2vw, 28px)';

        return () => {
            root.style.fontSize = previous;
        };
    }, []);
}

/**
 * The Mafia section is public: anyone sees the games open right now and can
 * watch one. Starting or joining a game as a player needs an account.
 */
export default function Index({ rooms }) {
    const { t } = useLaravelReactI18n();
    const authUser = usePage().props.auth.user;
    useScreenScale();

    return (
        <PlatformLayout>
            <Head title={t('mafia.index_title')} />

            <div className="mx-auto max-w-5xl px-2 py-2 sm:px-6 sm:py-6 lg:px-8">
                {authUser ? (
                    <CreateRoomForm />
                ) : (
                    <div className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-warm-200 bg-surface p-2 text-center shadow-soft sm:gap-3 sm:p-3">
                        <p className="text-xs text-ink-600 sm:text-sm">{t('platform.login_to_create_room')}</p>
                        <Link
                            href={route('login')}
                            className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white shadow-soft hover:bg-primary-700"
                        >
                            {t('auth_ui.log_in')}
                        </Link>
                        <Link
                            href={route('register')}
                            className="rounded-lg border border-warm-300 bg-surface px-4 py-2 text-sm font-semibold text-ink-700 hover:bg-warm-50"
                        >
                            {t('auth_ui.register')}
                        </Link>
                    </div>
                )}

                <section aria-labelledby="open-rooms" className="mt-2 sm:mt-4">
                    <h1 id="open-rooms" className="font-heading text-base font-bold text-ink-900 sm:text-xl">
                        {t('platform.open_rooms_heading')}
                    </h1>
                    <RoomList rooms={rooms} />
                </section>

                {authUser && (
                    <div className="mt-8">
                        <JoinByCodeForm />
                    </div>
                )}
            </div>
        </PlatformLayout>
    );
}
