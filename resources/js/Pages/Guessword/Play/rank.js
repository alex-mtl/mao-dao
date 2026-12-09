/** Rank -> theme-token classes (the engine's TEMPERATURE_BOUNDS: perfect, burning, very hot, hot, warm, cold). */
const BOUNDS = [
    [1, 'bg-accent-600 text-white'],
    [10, 'bg-danger-500 text-white'],
    [50, 'bg-secondary-500 text-white'],
    [200, 'bg-warning-500 text-ink-900'],
    [1000, 'bg-success-500 text-white'],
    [5000, 'bg-info-500 text-white'],
];

export function rankColor(rank) {
    return (BOUNDS.find(([max]) => rank <= max) ?? [0, 'bg-warm-300 text-ink-900'])[1];
}

/** 0..1: how close a place is, on a log scale of the dictionary's size. */
export function closeness(rank, vocab) {
    return Math.max(0.03, 1 - Math.log(Math.max(1, rank)) / Math.log(vocab || 50000));
}

export const fmt = (n) => Number(n).toLocaleString();
