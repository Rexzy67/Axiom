const { EmbedBuilder } = require('discord.js');
const { loadConfig } = require('../utils/config');
const { readStore, updateStore } = require('../utils/store');
const { findConfiguredChannel, normalizeName } = require('../utils/resolver');
const { isStaff } = require('../utils/permissions');

const CASES_STORE = 'cases';
const DEFAULT_CASES = { nextId: 1, cases: [], warnings: {} };

const AUTOMOD_STORE = 'automod';
const DEFAULT_AUTOMOD = { extraBannedWords: [], removedBannedWords: [], enabled: null };

// Spam tracker: userId -> array of timestamps
const messageBuckets = new Map();

const INVITE_RE = /(?:https?:\/\/)?(?:www\.)?(?:discord\.(?:gg|io|me|li)|discordapp\.com\/invite|discord\.com\/invite)\/[a-zA-Z0-9-]+/i;
const URL_RE = /https?:\/\/([^\s/]+)/gi;

function getAutomodState() {
    const config = loadConfig();
    const state = readStore(AUTOMOD_STORE, DEFAULT_AUTOMOD);
    const baseWords = (config.automod?.bannedWords || []).map((w) => w.toLowerCase());
    const removed = new Set((state.removedBannedWords || []).map((w) => w.toLowerCase()));
    const extra = (state.extraBannedWords || []).map((w) => w.toLowerCase());
    const words = [...new Set([...baseWords.filter((w) => !removed.has(w)), ...extra])];
    return {
        enabled: state.enabled !== null ? state.enabled : Boolean(config.automod?.enabled),
        words,
    };
}

function setAutomodEnabled(enabled) {
    updateStore(AUTOMOD_STORE, DEFAULT_AUTOMOD, (s) => {
        s.enabled = Boolean(enabled);
    });
}

function addBannedWord(word) {
    const lower = String(word || '').trim().toLowerCase();
    if (!lower) return;
    updateStore(AUTOMOD_STORE, DEFAULT_AUTOMOD, (s) => {
        s.removedBannedWords = (s.removedBannedWords || []).filter((w) => w.toLowerCase() !== lower);
        if (!(s.extraBannedWords || []).some((w) => w.toLowerCase() === lower)) {
            s.extraBannedWords = [...(s.extraBannedWords || []), lower];
        }
    });
}

function removeBannedWord(word) {
    const lower = String(word || '').trim().toLowerCase();
    if (!lower) return;
    updateStore(AUTOMOD_STORE, DEFAULT_AUTOMOD, (s) => {
        s.extraBannedWords = (s.extraBannedWords || []).filter((w) => w.toLowerCase() !== lower);
        if (!(s.removedBannedWords || []).some((w) => w.toLowerCase() === lower)) {
            s.removedBannedWords = [...(s.removedBannedWords || []), lower];
        }
    });
}

function createCase({ action, targetId, targetTag, moderatorId, moderatorTag, reason, extra = {} }) {
    let created = null;
    updateStore(CASES_STORE, DEFAULT_CASES, (data) => {
        const id = data.nextId++;
        created = {
            id,
            action,
            targetId,
            targetTag,
            moderatorId,
            moderatorTag,
            reason: reason || 'No reason provided.',
            createdAt: new Date().toISOString(),
            ...extra,
        };
        data.cases.push(created);
        if (action === 'warn' || action === 'automod_warn') {
            if (!data.warnings[targetId]) data.warnings[targetId] = [];
            data.warnings[targetId].push({
                caseId: id,
                reason: created.reason,
                moderatorTag,
                createdAt: created.createdAt,
            });
        }
    });
    return created;
}

function getWarnings(userId) {
    const data = readStore(CASES_STORE, DEFAULT_CASES);
    return data.warnings[userId] || [];
}

function clearWarnings(userId) {
    let cleared = 0;
    updateStore(CASES_STORE, DEFAULT_CASES, (data) => {
        cleared = (data.warnings[userId] || []).length;
        data.warnings[userId] = [];
    });
    return cleared;
}

function getCase(caseId) {
    const data = readStore(CASES_STORE, DEFAULT_CASES);
    return data.cases.find((c) => c.id === Number(caseId)) || null;
}

async function logModAction(guild, entry) {
    const config = loadConfig();
    const modlogChannel = findConfiguredChannel(guild, config, 'modlogs');
    if (!modlogChannel || !modlogChannel.isTextBased()) return;

    const colorMap = {
        warn: 0xf59e0b,
        automod_warn: 0xf59e0b,
        timeout: 0xf97316,
        untimeout: 0x22c55e,
        kick: 0xef4444,
        ban: 0xdc2626,
        unban: 0x22c55e,
        purge: 0x38bdf8,
        slowmode: 0x8b5cf6,
    };

    const embed = new EmbedBuilder()
        .setTitle(`Case #${entry.id} • ${entry.action.toUpperCase()}`)
        .setColor(colorMap[entry.action] || 0x5865f2)
        .addFields(
            { name: 'User', value: `${entry.targetTag} (\`${entry.targetId}\`)`, inline: true },
            { name: 'Moderator', value: `${entry.moderatorTag}`, inline: true },
            { name: 'Reason', value: entry.reason || 'No reason provided.' }
        )
        .setTimestamp();

    if (entry.duration) {
        embed.addFields({ name: 'Duration', value: entry.duration, inline: true });
    }
    if (entry.channelName) {
        embed.addFields({ name: 'Channel', value: entry.channelName, inline: true });
    }

    await modlogChannel.send({ embeds: [embed] }).catch(() => null);
}

function checkViolation(message, config) {
    const { enabled, words } = getAutomodState();
    if (!enabled) return null;

    const channelNorm = normalizeName(message.channel?.name || '');
    const exemptChannels = (config.automod?.exemptChannels || []).map(normalizeName);
    if (exemptChannels.some((e) => e && (channelNorm === e || channelNorm.startsWith(e)))) {
        return null;
    }

    const content = message.content || '';
    const lower = content.toLowerCase();

    // 1. Invite links
    if (config.automod?.blockInvites && INVITE_RE.test(content)) {
        return { rule: 'Discord Invite Link', reason: 'Posting unauthorized Discord invite links is not allowed.' };
    }

    // 2. Banned words / phrases
    for (const word of words) {
        if (!word) continue;
        if (word.includes('/') || word.includes('.')) {
            if (lower.includes(word)) {
                return { rule: 'Blocked Phrase', reason: 'Message contained a prohibited phrase/link.' };
            }
        } else {
            const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const regex = new RegExp(`\\b${escaped}\\b`, 'i');
            if (regex.test(content)) {
                return { rule: 'Prohibited Language', reason: 'Message contained inappropriate language.' };
            }
        }
    }

    // 3. External links (optional whitelist mode)
    if (config.automod?.blockExternalLinks) {
        const allowed = (config.automod?.allowedLinkDomains || []).map((d) => d.toLowerCase());
        let match;
        URL_RE.lastIndex = 0;
        while ((match = URL_RE.exec(content)) !== null) {
            const host = match[1].toLowerCase().replace(/^www\./, '');
            const ok = allowed.some((d) => host === d || host.endsWith(`.${d}`));
            if (!ok) {
                return { rule: 'Unapproved Link', reason: `External link domain \`${host}\` is not allowed.` };
            }
        }
    }

    // 4. Mass mentions
    const maxMentions = config.automod?.maxMentions ?? 5;
    const mentionCount = message.mentions.users.size + message.mentions.roles.size;
    if (mentionCount >= maxMentions) {
        return { rule: 'Mass Mentions', reason: `Too many mentions in one message (${mentionCount}).` };
    }

    // 5. Anti-spam flood
    const maxMsgs = config.automod?.spamMaxMessages ?? 6;
    const windowMs = (config.automod?.spamWindowSeconds ?? 5) * 1000;
    const now = Date.now();
    const bucket = (messageBuckets.get(message.author.id) || []).filter((t) => now - t < windowMs);
    bucket.push(now);
    messageBuckets.set(message.author.id, bucket);
    if (bucket.length >= maxMsgs) {
        messageBuckets.set(message.author.id, []);
        return { rule: 'Spam / Message Flood', reason: 'Sending messages too quickly.' };
    }

    return null;
}

async function handleMessage(message) {
    if (!message.guild || message.author.bot) return false;
    const config = loadConfig();
    if (isStaff(message.member, config)) return false;

    const violation = checkViolation(message, config);
    if (!violation) return false;

    await message.delete().catch(() => null);

    const caseEntry = createCase({
        action: 'automod_warn',
        targetId: message.author.id,
        targetTag: message.author.tag,
        moderatorId: message.client.user.id,
        moderatorTag: `${message.client.user.tag} (AutoMod)`,
        reason: `[${violation.rule}] ${violation.reason}`,
        extra: { channelName: `#${message.channel.name}` },
    });

    await logModAction(message.guild, caseEntry);

    const warnNotice = await message.channel
        .send({
            content: `⚠️ ${message.author}, your message was removed (**${violation.rule}**).`,
        })
        .catch(() => null);
    if (warnNotice) {
        setTimeout(() => warnNotice.delete().catch(() => null), 6000);
    }

    // Check escalation threshold
    const warnings = getWarnings(message.author.id);
    const threshold = config.automod?.warnThresholdForTimeout ?? 3;
    const timeoutMins = config.automod?.timeoutMinutes ?? 10;
    if (threshold > 0 && warnings.length > 0 && warnings.length % threshold === 0 && message.member.moderatable) {
        await message.member.timeout(timeoutMins * 60 * 1000, `AutoMod escalation (${warnings.length} warnings)`).catch(() => null);
        const timeoutCase = createCase({
            action: 'timeout',
            targetId: message.author.id,
            targetTag: message.author.tag,
            moderatorId: message.client.user.id,
            moderatorTag: `${message.client.user.tag} (AutoMod)`,
            reason: `Reached ${warnings.length} warnings (auto-timeout)`,
            extra: { duration: `${timeoutMins}m`, channelName: `#${message.channel.name}` },
        });
        await logModAction(message.guild, timeoutCase);
    }

    return true;
}

module.exports = {
    getAutomodState,
    setAutomodEnabled,
    addBannedWord,
    removeBannedWord,
    createCase,
    getWarnings,
    clearWarnings,
    getCase,
    logModAction,
    handleMessage,
};
