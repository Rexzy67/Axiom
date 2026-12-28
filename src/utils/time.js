const UNIT_MS = {
    s: 1000,
    sec: 1000,
    secs: 1000,
    m: 60 * 1000,
    min: 60 * 1000,
    mins: 60 * 1000,
    h: 60 * 60 * 1000,
    hr: 60 * 60 * 1000,
    hrs: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
    day: 24 * 60 * 60 * 1000,
    days: 24 * 60 * 60 * 1000,
    w: 7 * 24 * 60 * 60 * 1000,
};

/**
 * Parse a human duration like "1d 12h 30m" or "45m" into milliseconds.
 */
function parseDuration(input) {
    if (!input || typeof input !== 'string') return null;
    const regex = /(\d+)\s*(days?|hrs?|mins?|secs?|[smhdw])/gi;
    let total = 0;
    let matched = false;
    let match;
    while ((match = regex.exec(input)) !== null) {
        matched = true;
        const value = Number.parseInt(match[1], 10);
        const unit = match[2].toLowerCase();
        const mult = UNIT_MS[unit];
        if (!mult || !Number.isFinite(value)) return null;
        total += value * mult;
    }
    return matched && total > 0 ? total : null;
}

function formatDuration(ms) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const parts = [];
    if (days) parts.push(`${days}d`);
    if (hours) parts.push(`${hours}h`);
    if (minutes) parts.push(`${minutes}m`);
    if (seconds || parts.length === 0) parts.push(`${seconds}s`);
    return parts.join(' ');
}

module.exports = {
    parseDuration,
    formatDuration,
};
