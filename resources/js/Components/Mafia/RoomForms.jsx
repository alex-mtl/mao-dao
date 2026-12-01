import { useState } from 'react';
import { LockClosedIcon } from '@heroicons/react/20/solid';
import InputLabel from '@/Components/InputLabel';
import PrimaryButton from '@/Components/PrimaryButton';
import SecondaryButton from '@/Components/SecondaryButton';
import TextInput from '@/Components/TextInput';
import { Link, router, useForm, usePage } from '@inertiajs/react';
import { useLaravelReactI18n } from 'laravel-react-i18n';

/** Name (optional), password (optional), "create": one line where it fits. */
export function CreateRoomForm() {
    const { t } = useLaravelReactI18n();
    const authUser = usePage().props.auth.user;
    const { data, setData, post, processing, errors } = useForm({ name: '', password: '' });

    // On a phone the optional password stays folded away: the form takes one
    // line and the games list gets the screen.
    const [passwordOpen, setPasswordOpen] = useState(false);

    const createRoom = (e) => {
        e.preventDefault();
        post(route('mafia.store'));
    };

    return (
        <form onSubmit={createRoom} className="rounded-xl border border-warm-200 bg-surface p-2 shadow-soft sm:p-3">
            <div className="flex flex-wrap items-stretch gap-2">
                <TextInput
                    id="room-name"
                    className="block min-w-0 flex-[2_1_0] text-sm"
                    value={data.name}
                    onChange={(e) => setData('name', e.target.value)}
                    placeholder={t('mafia.default_room_name', { name: authUser?.name })}
                    aria-label={t('mafia.room_name_label')}
                    maxLength={60}
                />
                <TextInput
                    id="password"
                    type="password"
                    className={`min-w-0 text-sm sm:order-none sm:block sm:w-auto sm:flex-[1_1_0] ${passwordOpen ? 'order-last block w-full' : 'hidden'}`}
                    value={data.password}
                    onChange={(e) => setData('password', e.target.value)}
                    placeholder={t('mafia.room_password_short')}
                    aria-label={t('mafia.create_password_label')}
                    autoComplete="new-password"
                />
                <button
                    type="button"
                    onClick={() => setPasswordOpen((open) => !open)}
                    aria-label={t('mafia.create_password_label')}
                    aria-expanded={passwordOpen}
                    className="shrink-0 rounded-lg border border-warm-300 px-2 text-ink-500 sm:hidden"
                >
                    <LockClosedIcon className="h-4 w-4" aria-hidden="true" />
                </button>
                <PrimaryButton className="shrink-0 justify-center" disabled={processing} loading={processing}>
                    {t('mafia.create_game_button')}
                </PrimaryButton>
            </div>
            {(errors.name || errors.password) && <p className="mt-2 text-sm text-danger-600">{errors.name || errors.password}</p>}
        </form>
    );
}

/** "I have a code" and the history link. */
export function JoinByCodeForm() {
    const { t } = useLaravelReactI18n();
    const [joinCode, setJoinCode] = useState('');

    const goToCode = (e) => {
        e.preventDefault();
        if (joinCode.trim()) {
            router.get(route('mafia.show', joinCode.trim().toUpperCase()));
        }
    };

    return (
        <div className="mx-auto max-w-xl space-y-6">
            <form onSubmit={goToCode} className="rounded-2xl border border-warm-200 bg-surface p-6 shadow-elevated">
                <InputLabel htmlFor="join-code" value={t('mafia.join_by_code_heading')} />
                <div className="mt-1 flex gap-2">
                    <TextInput
                        id="join-code"
                        className="block w-full text-center uppercase tracking-widest"
                        value={joinCode}
                        onChange={(e) => setJoinCode(e.target.value)}
                        placeholder={t('mafia.join_by_code_placeholder')}
                        maxLength={6}
                    />
                    <SecondaryButton type="submit">{t('mafia.join_by_code_button')}</SecondaryButton>
                </div>
            </form>

            <div className="text-center">
                <Link href={route('mafia.history')} className="text-sm font-medium text-primary-600 hover:underline">
                    {t('mafia.view_history_link')}
                </Link>
            </div>
        </div>
    );
}

/**
 * The Mafia section's entry controls together, for the "this game doesn't
 * exist / no access" page, so a dead link still leaves the visitor one click
 * from a game of their own.
 */
export default function RoomForms() {
    return (
        <div className="mx-auto max-w-xl space-y-6">
            <CreateRoomForm />
            <JoinByCodeForm />
        </div>
    );
}
