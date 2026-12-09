/** Rank -> theme-token classes (the engine's TEMPERATURE_BOUNDS: perfect, burning, very hot, hot, warm, cold). */
const BOUNDS = [
    [1, 'bg-accent-600'],
    [10, 'bg-danger-500'],
    [50, 'bg-secondary-500'],
    [200, 'bg-warning-500'],
    [1000, 'bg-success-500'],
    [5000, 'bg-info-500'],
];

export function rankColor(rank) {
    return (BOUNDS.find(([max]) => rank <= max) ?? [0, 'bg-warm-400'])[1];
}

/** 0..1: how close a place is, on a log scale of the dictionary's size. */
export function closeness(rank, vocab) {
    return Math.max(0.03, 1 - Math.log(Math.max(1, rank)) / Math.log(vocab || 50000));
}

export const fmt = (n) => Number(n).toLocaleString();
