/**
 * Normalizes Discord channel/role names so emoji prefixes, vertical bars,
 * and casing do not break lookups from config.json.
 * Example: "🆕 | reorders-and-approved-levels" -> "reorders-and-approved-levels"
 */
function normalizeName(input) {
    if (!input || typeof input !== 'string') return '';
    return input
        .normalize('NFKD')
        // Remove emojis / pictographs / variation selectors / box drawing chars
        .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]/gu, '')
        .replace(/[│|¦┃•·]+/g, ' ')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
}

/**
 * Find a guild channel by config value (ID, exact normalized name, or prefix/substring match).
 */
function findChannel(guild, nameOrId, typeFilter = null) {
    if (!guild || !nameOrId) return null;

    // 1. Direct ID match
    if (/^\d{17,20}$/.test(String(nameOrId))) {
        return guild.channels.cache.get(String(nameOrId)) || null;
    }

    const target = normalizeName(nameOrId);
    if (!target) return null;

    const candidates = [...guild.channels.cache.values()].filter((ch) => {
        if (typeFilter === null) return true;
        if (Array.isArray(typeFilter)) return typeFilter.includes(ch.type);
        return ch.type === typeFilter;
    });

    // 2. Exact normalized match
    const exact = candidates.find((ch) => normalizeName(ch.name) === target);
    if (exact) return exact;

    // 3. Prefix match (helpful for truncated names like "reorders-and-approved")
    const prefix = candidates.find((ch) => normalizeName(ch.name).startsWith(target));
    if (prefix) return prefix;

    // 4. Contains match
    return candidates.find((ch) => normalizeName(ch.name).includes(target)) || null;
}

/**
 * Find a guild channel using a key inside config.channels.
 */
function findConfiguredChannel(guild, config, channelKey, typeFilter = null) {
    const value = config?.channels?.[channelKey];
    return findChannel(guild, value, typeFilter);
}

/**
 * Find a guild role by ID or normalized name.
 */
function findRole(guild, nameOrId) {
    if (!guild || !nameOrId) return null;
    if (/^\d{17,20}$/.test(String(nameOrId))) {
        return guild.roles.cache.get(String(nameOrId)) || null;
    }
    const target = normalizeName(nameOrId);
    if (!target) return null;
    return (
        guild.roles.cache.find((r) => normalizeName(r.name) === target) ||
        guild.roles.cache.find((r) => normalizeName(r.name).includes(target)) ||
        null
    );
}

/**
 * Check if a guild member has any role matching a list of configured role names/IDs.
 */
function memberHasAnyRole(member, roleNamesOrIds) {
    if (!member || !Array.isArray(roleNamesOrIds) || roleNamesOrIds.length === 0) return false;
    const normalizedTargets = roleNamesOrIds.map((r) => ({
        raw: String(r),
        norm: normalizeName(String(r)),
    }));
    return member.roles.cache.some((role) => {
        const rNorm = normalizeName(role.name);
        return normalizedTargets.some(
            (t) => role.id === t.raw || (t.norm && (rNorm === t.norm || rNorm.includes(t.norm)))
        );
    });
}

module.exports = {
    normalizeName,
    findChannel,
    findConfiguredChannel,
    findRole,
    memberHasAnyRole,
};
