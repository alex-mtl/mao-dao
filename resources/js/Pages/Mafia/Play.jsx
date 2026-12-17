import { useEffect, useRef, useState } from 'react';
import { ArrowsPointingInIcon, Bars3Icon } from '@heroicons/react/24/solid';
import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import SpectatorLayout from '@/Layouts/SpectatorLayout';
import SpectatorsStrip from '@/Components/Mafia/SpectatorsStrip';
import Badge from '@/Components/Badge';
import Dropdown from '@/Components/Dropdown';
import PrimaryButton from '@/Components/PrimaryButton';
import SecondaryButton from '@/Components/SecondaryButton';
import GameSeatGrid from '@/Components/Mafia/GameSeatGrid';
import SignalModal from '@/Components/Mafia/SignalModal';
import MediaSettingsModal from '@/Components/Mafia/MediaSettingsModal';
import useMafiaChannel from '@/hooks/useMafiaChannel';
import useMafiaMedia from '@/hooks/useMafiaMedia';
import useCountdown from '@/hooks/useCountdown';
import useFullscreenGame from '@/hooks/useFullscreenGame';
import useMirroredPreview from '@/hooks/useMirroredPreview';
import useSectionRoutes from '@/hooks/useSectionRoutes';
import { Head, router, usePage } from '@inertiajs/react';
import useCheckVoice from '@/hooks/useCheckVoice';
import useToastQueue from '@/hooks/useToastQueue';
import GameToasts from '@/Components/Mafia/GameToasts';
import { useLaravelReactI18n } from 'laravel-react-i18n';

const PHASE_LABEL_KEYS = {
    sitdown: 'phase_sitdown',
    don_watch: 'phase_don_watch',
    sheriff_watch: 'phase_sheriff_watch',
    day: 'phase_day',
    night: 'phase_night',
    shooting: 'phase_shooting',
    don_check: 'phase_don_check',
    sheriff_check: 'phase_sheriff_check',
    game_over: 'phase_game_over',
};

const STAGE_LABEL_KEYS = {
    speaking: 'stage_speaking',
    voting: 'stage_voting',
    defense_speech: 'stage_defense_speech',
    lock_vote: 'stage_lock_vote',
    last_speech: 'stage_last_speech',
    morning_speech: 'stage_morning_speech',
};

// A "dummy" seat (an unfilled slot that still got dealt into the game —
// see plan §7) has no account, so `name` is null. Every place a player's
// name is shown falls back to their seat number instead of rendering
// blank.
const withLabel = (p) => (p ? { ...p, name: p.name ?? `#${p.slot}` } : p);

/**
 * The game screen. Players get the full set of controls; a *spectator*
 * (`spectator`, anyone with the link — signed in or not) gets the same
 * table read-only: no role, no action buttons, no camera or microphone, and
 * only what the server's public snapshot lets them see and hear.
 */
export default function Play({ code, snapshot, spectator = false }) {
    const { t } = useLaravelReactI18n();
    const authUser = usePage().props.auth.user;
    const Layout = authUser ? AuthenticatedLayout : SpectatorLayout;
    const [state, , dismissSignal] = useMafiaChannel(code, snapshot, snapshot.you.id, { spectator });
    const [busy, setBusy] = useState(false);
    const [signalTarget, setSignalTarget] = useState(null);
    const [justSentSignal, setJustSentSignal] = useState(false);
    const [isFullscreen, toggleFullscreen] = useFullscreenGame();
    const [mirrored, toggleMirrored] = useMirroredPreview();
    const [mediaSettingsOpen, setMediaSettingsOpen] = useState(false);
    const [remoteVolumes, setRemoteVolumes] = useState({});
    const { quizRoute, mafiaRoute } = useSectionRoutes();
    const media = useMafiaMedia(code, { spectator });

    // The red "shout-out" glow ends by itself when its window passes; a light
    // clock (only running while some seat is glowing) re-renders to switch
    // it off, since no server event fires at that moment.
    const [nowMs, setNowMs] = useState(() => Date.now());
    const anyShoutOpen = state.seats.some((s) => s.shoutEndsAt && new Date(s.shoutEndsAt).getTime() > nowMs);
    useEffect(() => {
        if (!anyShoutOpen) {
            return undefined;
        }
        const timer = setInterval(() => setNowMs(Date.now()), 400);

        return () => clearInterval(timer);
    }, [anyShoutOpen]);
    // A fresh shout-out arriving after a quiet period must not be judged
    // against a stale clock.
    useEffect(() => {
        setNowMs(Date.now());
    }, [state.seats]);

    const { toasts, push: pushToast, dismiss: dismissToast } = useToastQueue();

    // Check results: seat badge (already drawn on the seat) + spoken + toast.
    useCheckVoice(state.donCheckHistory, state.sheriffCheckHistory, pushToast);

    // The foul sound (ttl10's warn.mp3, same volume): anyone's warning
    // going up is heard by the whole table.
    const foulCount = state.seats.reduce((sum, s) => sum + (s.warnings ?? 0), 0);
    const foulCountRef = useRef(foulCount);
    useEffect(() => {
        if (foulCount > foulCountRef.current) {
            const audio = new Audio('/sfx/mafia/warn.mp3');
            audio.volume = 0.05;
            audio.play().catch(() => {});
        }
        foulCountRef.current = foulCount;
    }, [foulCount]);

    // "You were eliminated" — once, at the moment it happens.
    const wasAliveRef = useRef(state.you.isAlive);
    useEffect(() => {
        if (wasAliveRef.current && !state.you.isAlive && state.status !== 'game_over') {
            pushToast({ kind: 'info', text: t('mafia.you_are_dead_notice'), ttl: 9000 });
        }
        wasAliveRef.current = state.you.isAlive;
    }, [state.you.isAlive]);

    // Media errors (camera denied, SFU unreachable, ...).
    useEffect(() => {
        if (media.error) {
            pushToast({ kind: 'error', text: t(`mafia.media_error_${media.error}`), ttl: 10000 });
        }
    }, [media.error]);

    const remainingMs = useCountdown(state.deadlineAt);
    const remainingSeconds = Math.ceil(remainingMs / 1000);

    // The day's speaking-order turn gets ttl10's own circular per-seat
    // countdown (§16) instead of the plain text pill every other phase
    // uses — `speechDurationMs` is the server-provided total for the
    // *whole* turn (see MafiaController::roomSnapshot()), so the ring can
    // show what fraction of it is left; `remainingSeconds` above is
    // already the same server-authoritative deadline every other phase's
    // countdown already relies on, just rendered differently here. A last
    // word (after being voted out or killed) and a tie-break defense
    // speech are the same "one seat has the floor" shape, so they get the
    // same ring — the server already folds all three into
    // `currentSpeakerSlot`/`speechDurationMs` (MafiaController::roomSnapshot()).
    const isSpeakingTurn = ['speaking', 'last_speech', 'morning_speech', 'defense_speech'].includes(state.stage)
        && Boolean(state.currentSpeakerSlot);
    const speechTotalSeconds = state.speechDurationMs ? Math.round(state.speechDurationMs / 1000) : remainingSeconds;

    // Reported directly: every living player's camera should already be
    // on during the day phase, and a page reload shouldn't require
    // clicking "Enable Camera" again. Both requirements collapse into one
    // rule — auto-connect whenever this condition is newly true — since a
    // reload re-mounts this effect and immediately re-evaluates it against
    // whatever `state.status` the fresh page load already has. Guarded by
    // `media.error` so a permission denial doesn't retry (and re-prompt)
    // on every subsequent status change; the player can still retry
    // manually via the existing button.
    //
    // Once the game ends, EVERY player — including the eliminated ones,
    // who were never covered by the `isAlive` day-phase rule above — gets
    // forced onto camera too, matching MafiaRoom::canPlayerView()'s
    // game_over rule that lets the whole table see each other again so
    // the group can keep talking after the result is announced.
    useEffect(() => {
        const shouldAutoConnect = spectator || (state.status === 'day' && state.you.isAlive) || state.status === 'game_over';
        if (shouldAutoConnect && !media.enabled && !media.connecting && !media.error) {
            media.connect();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state.status, state.you.isAlive]);

    const act = (routeName, data = {}) => {
        setBusy(true);
        // `preserveState` keeps this component mounted across the visit
        // (matching Race Mode's identical Play.jsx) — without it, local
        // state like `justSentSignal` below was silently wiped by every
        // action's own page visit, discovered directly: the sent-signal
        // pulse never rendered because the round trip reset it before the
        // next paint.
        router.post(route(routeName, code), data, { onFinish: () => setBusy(false), preserveScroll: true, preserveState: true });
    };

    const sendSignal = (data) => {
        setSignalTarget(null);
        setJustSentSignal(true);
        setTimeout(() => setJustSentSignal(false), 5000);
        act('mafia.signal', data);
    };

    const [applyingMediaSettings, setApplyingMediaSettings] = useState(false);
    const applyMediaSettings = async (devices) => {
        setApplyingMediaSettings(true);
        try {
            await media.switchDevices(devices);
            setMediaSettingsOpen(false);
        } finally {
            setApplyingMediaSettings(false);
        }
    };

    // Whatever role THIS viewer is currently allowed to see for each seat —
    // own role always, teammates' roles while mafia/don, everyone's role
    // once the game is over (each source is already gated server-side, see
    // MafiaController::roomSnapshot() — this just picks whichever single
    // one applies per seat for VideoSeat to render).
    const mafiaTeammateRoleBySlot = Object.fromEntries(state.mafiaTeammates.map((m) => [m.slot, m.role]));
    const seatsWithRoles = state.seats.map((seat) => ({
        ...seat,
        visibleRole: seat.isYou ? state.you.role : (seat.role ?? mafiaTeammateRoleBySlot[seat.slot] ?? null),
    }));

    // Nominate/vote/shoot/check are mutually exclusive by phase (plan
    // §2.5) — a seat gets at most one of these as its "primary action",
    // whole-seat tappable rather than a separate pick-list. Target
    // eligibility mirrors exactly what the removed PlayerPickList sections
    // used to gate on (`alivePlayers` = alive, not self; voting candidates
    // = whatever `state.votingCandidates` already lists) — no new
    // gameplay rule here, only where the control lives.
    const seatAction = (seat) => {
        const isEligibleTarget = seat.status === 'alive' && !seat.isYou;
        let action = null;

        if (state.canNominate && isEligibleTarget) {
            action = {
                type: 'nominate',
                onClick: () => act('mafia.nominate', { target_player_id: seat.id }),
                isCurrentPick: seat.id === state.you.currentNomineeId,
            };
        } else if (state.canVote && seat.slot === state.votingCandidateSlot) {
            action = { type: 'vote', onClick: () => act('mafia.vote', { candidate_player_id: seat.id }), disabled: state.hasActedThisStage };
        } else if (state.canShoot && isEligibleTarget) {
            action = { type: 'shoot', onClick: () => act('mafia.shoot', { target_player_id: seat.id }), disabled: state.hasActedThisStage };
        } else if (state.canDonCheck && isEligibleTarget) {
            action = { type: 'check', onClick: () => act('mafia.don-check', { target_player_id: seat.id }), disabled: state.hasActedThisStage };
        } else if (state.canSheriffCheck && isEligibleTarget) {
            action = { type: 'check', onClick: () => act('mafia.sheriff-check', { target_player_id: seat.id }), disabled: state.hasActedThisStage };
        }

        return action ? { ...action, disabled: busy || Boolean(action.disabled) } : null;
    };
    // Signal is available whenever `MafiaController::signal()` would accept
    // it (alive, target alive, not self — every status this page can even
    // render already satisfies the "not lobby/game_over/cancelled" part),
    // and — unlike the mutually-exclusive actions above — can coexist with
    // a seat's own `action` (e.g. nominate and signal are both live during
    // the speaking stage), which is why it's a separate small icon rather
    // than folded into `action` (plan §2.3).
    // Past check results (plan §2.4's optional row, Phase 7 polish) —
    // `donCheckHistory`/`sheriffCheckHistory` are already scoped
    // server-side to only ever be non-empty for the actual don/sheriff, so
    // no extra visibility logic is needed here beyond picking whichever
    // (at most one) history applies to a given seat.
    const donCheckBySlot = Object.fromEntries(state.donCheckHistory.map((c) => [c.slot, c.isSheriff]));
    const sheriffCheckBySlot = Object.fromEntries(state.sheriffCheckHistory.map((c) => [c.slot, c.isBlackTeam]));
    const checkBadgeForSlot = (slot) => {
        if (slot in donCheckBySlot) {
            return { type: 'don-check', positive: donCheckBySlot[slot] };
        }
        if (slot in sheriffCheckBySlot) {
            return { type: 'sheriff-check', positive: sheriffCheckBySlot[slot] };
        }
        return null;
    };

    const isGameOver = state.status === 'game_over';

    // Device controls (settings/mic/cam/mirror on your own seat, a
    // volume slider on everyone else's) — ttl10's own self mic/cam toggle
    // is lobby/post-game-only (during actual play, mic/cam is meant to
    // follow the game phase automatically, a separate mechanic this app
    // doesn't build yet), but device-source settings, the mirror
    // preference, and other players' volume are plain local display
    // choices with no such restriction, so they're available any time the
    // relevant stream exists.
    const mediaControlsForSeat = (seat) => {
        if (seat.isYou) {
            // Always present once seated: while there is no live connection
            // (denied, no device, reconnecting) the icons show as off and
            // pressing mic/cam/settings retries it — same as the lobby. It
            // also hosts the shout-out button, which must not depend on the
            // camera working.
            const live = media.enabled;
            const retry = () => {
                if (!media.connecting) {
                    media.connect();
                }
            };

            return {
                type: 'self',
                canToggleMicCam: isGameOver,
                micEnabled: live && media.micEnabled,
                camEnabled: live && media.camEnabled,
                mirrored,
                onToggleMic: live ? media.toggleMic : retry,
                onToggleCam: live ? media.toggleCam : retry,
                onToggleMirror: toggleMirrored,
                onOpenSettings: live ? () => setMediaSettingsOpen(true) : retry,
            };
        }

        return media.remoteStreams[seat.id]
            ? {
                type: 'volume',
                volume: remoteVolumes[seat.id] ?? 1,
                onVolumeChange: (value) => setRemoteVolumes((prev) => ({ ...prev, [seat.id]: value })),
            }
            : null;
    };

    const seatsWithOverlays = seatsWithRoles.map((seat) => ({
        ...seat,
        action: seatAction(seat),
        onTheBlock: seat.slot === state.votingCandidateSlot,
        handUp: state.handsUp.includes(seat.slot),
        voteCount: state.voteCounts[seat.slot] ?? null,
        canSignal: state.you.isAlive && seat.status === 'alive' && !seat.isYou,
        onSignalClick: () => setSignalTarget({ id: seat.id, name: withLabel(seat).name }),
        pulse: seat.isYou ? (justSentSignal ? 'sent' : (state.receivedSignals.length > 0 ? 'received' : null)) : null,
        checkBadge: checkBadgeForSlot(seat.slot),
        mediaControls: mediaControlsForSeat(seat),
        isShouting: Boolean(seat.shoutEndsAt) && new Date(seat.shoutEndsAt).getTime() > nowMs,
        shoutOut: seat.isYou && state.you.isAlive && state.status === 'day'
            ? { canShout: state.canShoutOut && !busy, onClick: () => act('mafia.shout-out') }
            : null,
        speechTimer: isSpeakingTurn && seat.slot === state.currentSpeakerSlot
            ? { remainingSeconds, totalSeconds: speechTotalSeconds }
            : null,
    }));

    return (
        <Layout hideChrome={isFullscreen} onEnterFullscreen={!isFullscreen ? toggleFullscreen : null}>
            <Head title={t('mafia.play_title')} />

            {/* The grid is the dominant element on this screen — full
                viewport width, and as much height as the (possibly
                hidden) site chrome leaves behind — rather than sharing
                the same narrow, padded column as the rest of the page's
                content below it. Reported directly: seats were far
                smaller than they should be, with unused space to their
                left/right/below, and fullscreen mode barely helped since
                only the header disappeared while the grid itself stayed
                the same (small) size.

                The "enter fullscreen" trigger now lives in the header
                itself (AuthenticatedLayout's `onEnterFullscreen`), not
                floating on the grid — the header should fully appear/
                disappear on click, not stay sticky with the grid
                scrolling underneath it. Once hidden, the way back
                (hamburger menu + exit-fullscreen) is anchored inside the
                info panel below, not floating over the video grid. */}
            <div className="relative w-full" style={{ height: isFullscreen ? '100vh' : 'calc(100vh - 3.5rem)' }}>
                <GameToasts
                    toasts={[
                        ...state.receivedSignals.map((sig) => ({
                            id: `signal-${sig.id}`,
                            kind: 'signal',
                            text: t('mafia.signal_received', {
                                slot: sig.fromSlot,
                                details: [sig.number, sig.color ? t(`mafia.signal_color_${sig.color}`) : null].filter(Boolean).join(' '),
                            }),
                            onDismiss: () => dismissSignal(sig.id),
                        })),
                        ...toasts,
                    ]}
                />

                <GameSeatGrid
                    seats={seatsWithOverlays}
                    currentSpeakerSlot={state.currentSpeakerSlot}
                    localStream={media.localStream}
                    remoteStreams={media.remoteStreams}
                    cameraOffIds={media.cameraOffIds}
                    localCameraOn={media.camEnabled}
                    showDeadVideos={isGameOver}
                    infoPanel={
                        <div
                            className="relative flex h-full w-full flex-col items-center gap-1 overflow-y-auto rounded-lg border border-warm-200 bg-surface p-2 text-center [&>*:first-child]:mt-auto [&>*:last-child]:mb-auto"
                            role="status"
                            aria-live="polite"
                        >
                            {isFullscreen && (
                                <div className="absolute left-1 top-1 flex items-center gap-[var(--info-menu-pad)]">
                                    {authUser && (
                                    <Dropdown>
                                        <Dropdown.Trigger>
                                            <button
                                                type="button"
                                                aria-label={t('nav.open_menu')}
                                                className="flex items-center justify-center rounded-lg p-[var(--info-menu-pad)] text-ink-500 transition hover:bg-warm-100 hover:text-ink-800"
                                            >
                                                <Bars3Icon className="h-[var(--info-menu-icon)] w-[var(--info-menu-icon)]" aria-hidden="true" />
                                            </button>
                                        </Dropdown.Trigger>
                                        <Dropdown.Content align="left">
                                            {/* Every link opens in a new tab — this menu only
                                                ever exists while a game is actively being
                                                played (fullscreen is Play.jsx-only), so
                                                navigating away in the SAME tab would silently
                                                pull the player out of their game. */}
                                            <Dropdown.Link href={quizRoute('dashboard')} target="_blank" rel="noopener noreferrer">
                                                {t('nav.dashboard')}
                                            </Dropdown.Link>
                                            <Dropdown.Link href={quizRoute('profile.edit')} target="_blank" rel="noopener noreferrer">
                                                {t('nav.profile')}
                                            </Dropdown.Link>
                                            <Dropdown.Link href={mafiaRoute('mafia.index')} target="_blank" rel="noopener noreferrer">
                                                {t('nav.mafia')}
                                            </Dropdown.Link>
                                        </Dropdown.Content>
                                    </Dropdown>
                                    )}

                                    <button
                                        type="button"
                                        onClick={toggleFullscreen}
                                        aria-label={t('mafia.fullscreen_exit_button')}
                                        className="flex items-center justify-center rounded-lg p-[var(--info-menu-pad)] text-ink-500 transition hover:bg-warm-100 hover:text-ink-800"
                                    >
                                        <ArrowsPointingInIcon className="h-[var(--info-menu-icon)] w-[var(--info-menu-icon)]" aria-hidden="true" />
                                    </button>
                                </div>
                            )}

                            {spectator && (
                                <p className="text-[length:var(--info-label)] font-semibold uppercase tracking-wide text-ink-500">
                                    {t('mafia.spectating_badge')}
                                </p>
                            )}

                            {isGameOver ? (
                                // Reported directly: the game-over result used to
                                // navigate the player away to an entirely separate,
                                // grid-less page — the whole point of forcing every
                                // camera on and revealing every role (see the
                                // useEffect above and MafiaController::roomSnapshot())
                                // is so the table can keep talking face-to-face once
                                // the result lands, which only works if everyone
                                // STAYS on this same grid. The announcement itself
                                // renders right here in the info panel instead:
                                // winning team's name in caps, bold, and colored —
                                // mafia black, town/citizens red — per direct request.
                                <>
                                    <h1 className="font-heading text-[length:var(--info-heading)] font-bold leading-tight text-ink-900">
                                        {t('mafia.game_over_heading')}
                                    </h1>
                                    <p
                                        className={`text-[length:var(--info-heading)] font-extrabold uppercase leading-tight ${
                                            state.winnerTeam === 'black' ? 'text-ink-950' : 'text-danger-600'
                                        }`}
                                    >
                                        {t(state.winnerTeam === 'black' ? 'mafia.game_over_black' : 'mafia.game_over_red')}
                                    </p>
                                    {!spectator && (
                                        // Needed once the game ends: this is the one place a
                                        // connection can fail (or be switched off) with no other
                                        // way back, since a seat's own controls only render once
                                        // the camera is already on.
                                        <button
                                            type="button"
                                            onClick={media.enabled ? media.disconnect : media.connect}
                                            disabled={media.connecting}
                                            className="mt-1 rounded-full border border-warm-300 bg-surface px-[var(--seat-name-pad-x)] py-[var(--seat-name-pad-y)] text-[length:var(--info-sub)] font-semibold text-ink-700 transition hover:bg-warm-50 disabled:opacity-50"
                                        >
                                            {media.enabled ? t('mafia.camera_disable_button') : t('mafia.camera_enable_button')}
                                        </button>
                                    )}
                                </>
                            ) : (
                                <>
                                    {state.day > 0 && (
                                        <p className="text-[length:var(--info-label)] font-semibold uppercase tracking-wide text-ink-500">
                                            {t('mafia.day_label', { day: state.day })}
                                        </p>
                                    )}
                                    <h1 className="font-heading text-[length:var(--info-heading)] font-bold leading-tight text-ink-900">
                                        {t(`mafia.${PHASE_LABEL_KEYS[state.status]}`)}
                                    </h1>
                                    {state.stage && STAGE_LABEL_KEYS[state.stage] && (
                                        <p className="text-[length:var(--info-sub)] text-ink-400">{t(`mafia.${STAGE_LABEL_KEYS[state.stage]}`)}</p>
                                    )}
                                    {/* Currently-accused seats, as bare numbers in a
                                        circle — reported directly: the old text line
                                        ("Currently accused: <names>") lived below the
                                        fold under the grid, redundant with the ring
                                        already drawn around a nominated seat itself.
                                        Moved into the info panel, right under the
                                        stage label, with no text at all — just the
                                        slot numbers, since the seat ring is already
                                        what tells you *why* they're listed here. */}
                                    {state.nominees.length > 0 && state.stage === 'speaking' && (
                                        <div className="flex flex-wrap items-center justify-center gap-1">
                                            {state.nominees.map((n) => (
                                                <span
                                                    key={n.id}
                                                    className="flex h-[var(--info-nominee-badge)] w-[var(--info-nominee-badge)] shrink-0 items-center justify-center rounded-full bg-warning-500 text-[length:var(--seat-badge-text)] font-bold leading-none text-white"
                                                >
                                                    {n.slot}
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                    {/* The speaking-order turn's countdown is shown
                                        on the speaker's own seat instead (the
                                        circular ring, §16) — matching ttl10's own
                                        scope exactly (its plain-text countdown is
                                        only ever used for phases that don't have a
                                        single active seat, e.g. voting/night). */}
                                    {state.deadlineAt && !isSpeakingTurn && (
                                        <span
                                            className={`rounded-full px-[var(--seat-name-pad-x)] py-[var(--seat-name-pad-y)] text-[length:var(--info-sub)] font-medium ${
                                                remainingSeconds <= 3 ? 'bg-danger-100 text-danger-700' : 'bg-primary-100 text-primary-700'
                                            }`}
                                            aria-label={t('mafia.seconds_remaining', { seconds: Math.max(0, remainingSeconds) })}
                                        >
                                            {Math.max(0, remainingSeconds)}s
                                        </span>
                                    )}

                                    {/* Reported directly: this needs to live where
                                        it's actually visible (the always-on-screen
                                        info panel), not below the fold under the
                                        grid — a full-height grid section pushes
                                        everything else offscreen until scrolled. */}
                                    {state.canPass && (
                                        <button
                                            type="button"
                                            onClick={() => act('mafia.pass')}
                                            disabled={busy}
                                            className="mt-1 rounded-full border-2 border-primary-300 bg-primary-600 px-[var(--info-pass-pad-x)] py-[var(--info-pass-pad-y)] text-[length:var(--info-pass-text)] font-bold leading-none text-white shadow-elevated transition hover:bg-primary-700 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-300/60 disabled:cursor-not-allowed disabled:opacity-50"
                                        >
                                            {t('mafia.pass_button')}
                                        </button>
                                    )}

                                    {/* Everything the player has to read or act on lives
                                        here, in the middle of the table, nothing is left
                                        under the grid where it would scroll off screen. */}
                                    {state.spotlightPlayer && (
                                        <p className="text-[length:var(--info-sub)] font-medium text-ink-700">
                                            {t(`mafia.spotlight_${state.stage}`, { name: withLabel(state.spotlightPlayer).name })}
                                        </p>
                                    )}

                                    {state.canNominate && (
                                        <p className="text-[length:var(--info-label)] text-ink-500">{t('mafia.nominate_seat_hint')}</p>
                                    )}

                                    {state.votingCandidateSlot && (
                                        <span className="flex h-[var(--info-nominee-badge)] w-[var(--info-nominee-badge)] shrink-0 items-center justify-center rounded-full bg-warning-500 text-[length:var(--seat-badge-text)] font-bold leading-none text-white">
                                            {state.votingCandidateSlot}
                                        </span>
                                    )}

                                    {state.canLockVote && (
                                        <>
                                            <p className="text-[length:var(--info-label)] text-ink-600">
                                                {t('mafia.lock_vote_candidates_heading', {
                                                    names: state.lockVoteCandidates.map((n) => withLabel(n).name).join(', '),
                                                })}
                                            </p>
                                            <button
                                                type="button"
                                                onClick={() => act('mafia.lock-vote')}
                                                disabled={busy || state.hasActedThisStage}
                                                className="rounded-full border-2 border-primary-300 bg-primary-600 px-[var(--info-pass-pad-x)] py-[var(--info-pass-pad-y)] text-[length:var(--info-pass-text)] font-bold leading-none text-white shadow-elevated transition hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50"
                                            >
                                                {t('mafia.lock_vote_button')}
                                            </button>
                                        </>
                                    )}

                                    {state.canShoot && (
                                        <>
                                            <p className="text-[length:var(--info-label)] text-ink-600">
                                                {t('mafia.shoot_heading')} {'\u2014'} {t('mafia.shoot_seat_hint')}
                                            </p>
                                            <button
                                                type="button"
                                                onClick={() => act('mafia.shoot', {})}
                                                disabled={busy}
                                                className="rounded-full border border-warm-300 bg-surface px-[var(--seat-name-pad-x)] py-[var(--seat-name-pad-y)] text-[length:var(--info-sub)] font-semibold text-ink-700 transition hover:bg-warm-50 disabled:opacity-50"
                                            >
                                                {t('mafia.shoot_abstain_button')}
                                            </button>
                                        </>
                                    )}

                                    {(state.canDonCheck || state.canSheriffCheck) && (
                                        <p className="text-[length:var(--info-label)] text-ink-600">
                                            {t(state.canDonCheck ? 'mafia.don_check_heading' : 'mafia.sheriff_check_heading')} {'\u2014'} {t('mafia.check_seat_hint')}
                                        </p>
                                    )}

                                    {state.disconnectedPlayers.map((p) => (
                                        <div key={p.id} className="flex flex-col items-center gap-1 rounded-lg border border-warning-300 bg-warning-50 px-2 py-1">
                                            <p className="text-[length:var(--info-label)] font-medium text-ink-800">
                                                {t('mafia.disconnect_notice', { name: withLabel(p).name })}
                                            </p>
                                            <div className="flex gap-1">
                                                <button
                                                    type="button"
                                                    onClick={() => act('mafia.disconnect-vote', { target_player_id: p.id, choice: 'eliminate' })}
                                                    disabled={busy}
                                                    className={`rounded-full border border-warm-300 bg-surface px-[var(--seat-name-pad-x)] py-[var(--seat-name-pad-y)] text-[length:var(--info-label)] font-semibold text-ink-700 ${p.myVote === 'eliminate' ? 'ring-2 ring-danger-500' : ''}`}
                                                >
                                                    {t('mafia.disconnect_eliminate_button')}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => act('mafia.disconnect-vote', { target_player_id: p.id, choice: 'continue' })}
                                                    disabled={busy}
                                                    className={`rounded-full border border-warm-300 bg-surface px-[var(--seat-name-pad-x)] py-[var(--seat-name-pad-y)] text-[length:var(--info-label)] font-semibold text-ink-700 ${p.myVote === 'continue' ? 'ring-2 ring-success-500' : ''}`}
                                                >
                                                    {t('mafia.disconnect_continue_button')}
                                                </button>
                                            </div>
                                        </div>
                                    ))}
                                </>
                            )}
                            <SpectatorsStrip spectators={state.spectators} />
                        </div>
                    }
                    className="p-1"
                />
            </div>

            {/* Covert-signal modal — opened via a seat's own small trigger
                icon (VideoSeat.jsx) rather than a standalone section with
                a target dropdown (plan §2.3). Only rendered while a target
                is set (not kept mounted with a toggled `show`) — see
                SignalModal's own docblock for why: Headless UI 2.2.10 gets
                stuck open otherwise. */}
            {signalTarget && (
                <SignalModal
                    target={signalTarget}
                    onSend={sendSignal}
                    onClose={() => setSignalTarget(null)}
                    disabled={busy}
                />
            )}

            {/* Device-source picker — opened from the local player's own
                seat (VideoSeat.jsx's settings icon). Same mount/unmount
                pattern as SignalModal, for the same Headless UI reason. */}
            {mediaSettingsOpen && (
                <MediaSettingsModal
                    onApply={applyMediaSettings}
                    onClose={() => setMediaSettingsOpen(false)}
                    applying={applyingMediaSettings}
                />
            )}
        </Layout>
    );
}
