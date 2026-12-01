import { initials } from '@/Components/Avatar';
import echo from '@/echo';
import { Link, router, usePage } from '@inertiajs/react';
import {
    BoltIcon,
    CheckCircleIcon,
    HandThumbDownIcon,
    LockClosedIcon,
    MinusCircleIcon,
    SignalSlashIcon,
    UserIcon,
    XCircleIcon,
} from '@heroicons/react/20/solid';
import { useLaravelReactI18n } from 'laravel-react-i18n';
import { useEffect } from 'react';

/** Badge on a player's circle; `gone` also dims the photo. */
const STATUSES = {
    ready: { icon: CheckCircleIcon, color: 'text-success-600' },
    not_ready: { icon: MinusCircleIcon, color: 'text-ink-400' },
    alive: { icon: UserIcon, color: 'text-success-600' },
    killed: { icon: XCircleIcon, color: 'text-danger-600', gone: true },
    voted_out: { icon: HandThumbDownIcon, color: 'text-warning-600', gone: true },
    locked: { icon: LockClosedIcon, color: 'text-danger-600', gone: true },
    disqualified: { icon: BoltIcon, color: 'text-danger-600', gone: true },
    disconnect_eliminated: { icon: SignalSlashIcon, color: 'text-danger-600', gone: true },
    offline: { icon: SignalSlashIcon, color: 'text-ink-400', gone: true },
};

const NIGHT = ['night', 'shooting', 'don_check', 'sheriff_check'];

/**
 * Keeps the list current: the server says "something changed" on a public
 * channel and the page re-reads just the rooms. The slow timer covers what
 * nobody announces (a player going silent) and a lost socket.
 */
function useLiveRooms() {
    useEffect(() => {
        let pending = null;
        const refresh = () => {
            if (pending === null && document.visibilityState === 'visible') {
                pending = setTimeout(() => {
                    pending = null;
                    router.reload({ only: ['rooms'] });
                }, 1000);
            }
        };

        echo.channel('mafia-rooms').listen('.rooms.changed', refresh);
        const timer = setInterval(refresh, 20_000);
        document.addEventListener('visibilitychange', refresh);

        return () => {
            clearTimeout(pending);
            clearInterval(timer);
            document.removeEventListener('visibilitychange', refresh);
            echo.leave('mafia-rooms');
        };
    }, []);
}

function Seat({ player }) {
    const { t } = useLaravelReactI18n();

    if (!player) {
        return <li className="aspect-square rounded-full border border-dashed border-warm-300" aria-hidden="true" />;
    }

    const status = STATUSES[player.status] ?? STATUSES.alive;
    const Icon = status.icon;
    const label = `${player.name} — ${t(`mafia.seat_status_${player.status}`)}`;

    return (
        <li className="relative aspect-square">
            <Link href={route('users.show', player.userId)} title={label} aria-label={label} className="block h-full w-full">
                {player.avatarUrl ? (
                    <img
                        src={player.avatarUrl}
                        alt=""
                        loading="lazy"
                        className={`h-full w-full rounded-full object-cover ${status.gone ? 'opacity-40 grayscale' : ''}`}
                    />
                ) : (
                    <span
                        className={`flex h-full w-full items-center justify-center rounded-full bg-primary-100 text-[11px] font-semibold text-primary-700 ${
                            status.gone ? 'opacity-40 grayscale' : ''
                        }`}
                    >
                        {initials(player.name)}
                    </span>
                )}
                <Icon className={`absolute -bottom-0.5 -left-0.5 h-3.5 w-3.5 rounded-full bg-surface ${status.color}`} aria-hidden="true" />
            </Link>
        </li>
    );
}

/**
 * The open games as rows of one table: name and stage, the ten seats, the way
 * in. On a narrow screen the seats drop to a second line, so that ten games
 * still fit on a phone.
 */
export default function RoomList({ rooms }) {
    const { t } = useLaravelReactI18n();
    const authUser = usePage().props.auth.user;
    useLiveRooms();

    const stage = (room) => {
        if (room.status === 'lobby') {
            return t('mafia.list_lobby', { count: room.playersCount, max: room.seats });
        }
        if (room.phase === 'day' && room.day > 0) {
            return t('mafia.list_day', { day: room.day });
        }
        if (NIGHT.includes(room.phase) && room.day > 0) {
            return t('mafia.list_night', { day: room.day });
        }

        return t('mafia.list_starting');
    };

    if (rooms.length === 0) {
        return (
            <p className="mt-3 rounded-xl border border-warm-200 bg-surface p-6 text-center text-ink-500">
                {t('platform.no_open_rooms')}
            </p>
        );
    }

    return (
        <div className="mt-1 overflow-hidden rounded-xl sm:mt-3 border border-warm-200 bg-surface shadow-soft">
            <div className="hidden gap-3 border-b border-warm-200 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-ink-400 sm:flex">
                <span className="w-52 shrink-0">{t('mafia.list_game')}</span>
                <span className="flex-1">{t('mafia.list_players')}</span>
                <span className="w-28 shrink-0" />
            </div>
            <ul className="divide-y divide-warm-200">
                {rooms.map((room) => (
                    <li
                        key={room.id}
                        className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 px-2 py-1 sm:flex-nowrap sm:gap-x-3 sm:px-3 sm:py-1.5 ${
                            room.hasFriends ? 'bg-accent-50' : ''
                        }`}
                        title={room.hasFriends ? t('platform.friends_playing') : undefined}
                    >
                        <div className="order-1 flex min-w-0 flex-1 items-baseline gap-2 sm:block sm:w-52 sm:flex-none">
                            <p className="truncate text-sm font-semibold leading-tight text-ink-900">
                                {room.name || t('mafia.default_room_name', { name: room.host })}
                            </p>
                            <p className="shrink-0 text-xs leading-tight text-ink-500 sm:truncate">{stage(room)}</p>
                        </div>
                        <ul className="order-3 grid w-full max-w-[19rem] grid-cols-10 gap-0.5 sm:order-2 sm:w-auto sm:max-w-md sm:flex-1 sm:gap-1">
                            {room.slots.map((player, index) => (
                                <Seat key={index} player={player} />
                            ))}
                        </ul>
                        <Link
                            href={room.url}
                            className="order-2 shrink-0 rounded-md bg-primary-600 px-2 py-0.5 text-center text-[11px] sm:rounded-lg sm:py-1 sm:text-xs font-semibold text-white shadow-soft transition hover:bg-primary-700 sm:order-3 sm:ml-auto sm:w-28"
                        >
                            {t(room.canJoin && authUser ? 'platform.join_room' : 'platform.watch_room')}
                        </Link>
                    </li>
                ))}
            </ul>
        </div>
    );
}
