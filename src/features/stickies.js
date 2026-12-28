const { EmbedBuilder } = require('discord.js');
const { loadConfig } = require('../utils/config');
const { readStore, updateStore } = require('../utils/store');

const STORE_NAME = 'stickies';
const DEFAULT_STORE = { channels: {} };

// channelId -> Timeout
const debounceTimers = new Map();
const reposting = new Set();

function buildStickyPayload(entry) {
    if (entry.useEmbed) {
        const embed = new EmbedBuilder()
            .setColor(entry.color || 0x5865f2)
            .setDescription(entry.content);
        if (entry.title) embed.setTitle(entry.title);
        embed.setFooter({ text: '📌 Sticky Message' });
        return { embeds: [embed] };
    }
    return { content: `📌 **Sticky Message**\n${entry.content}` };
}

function getSticky(channelId) {
    const store = readStore(STORE_NAME, DEFAULT_STORE);
    return store.channels[channelId] || null;
}

function listStickies() {
    const store = readStore(STORE_NAME, DEFAULT_STORE);
    return store.channels || {};
}

async function setSticky(channel, { content, title = '', useEmbed = true, color = 0x5865f2 }) {
    const existing = getSticky(channel.id);
    if (existing?.lastMessageId) {
        const oldMsg = await channel.messages.fetch(existing.lastMessageId).catch(() => null);
        if (oldMsg) await oldMsg.delete().catch(() => null);
    }

    const entry = {
        channelId: channel.id,
        content,
        title,
        useEmbed,
        color,
        lastMessageId: null,
        updatedAt: new Date().toISOString(),
    };

    const sent = await channel.send(buildStickyPayload(entry));
    entry.lastMessageId = sent.id;

    updateStore(STORE_NAME, DEFAULT_STORE, (data) => {
        data.channels[channel.id] = entry;
    });

    return entry;
}

async function removeSticky(channel) {
    const existing = getSticky(channel.id);
    if (!existing) return false;

    if (debounceTimers.has(channel.id)) {
        clearTimeout(debounceTimers.get(channel.id));
        debounceTimers.delete(channel.id);
    }

    if (existing.lastMessageId) {
        const oldMsg = await channel.messages.fetch(existing.lastMessageId).catch(() => null);
        if (oldMsg) await oldMsg.delete().catch(() => null);
    }

    updateStore(STORE_NAME, DEFAULT_STORE, (data) => {
        delete data.channels[channel.id];
    });

    return true;
}

async function repostSticky(channel) {
    if (reposting.has(channel.id)) return;
    const entry = getSticky(channel.id);
    if (!entry) return;

    reposting.add(channel.id);
    try {
        if (entry.lastMessageId) {
            const oldMsg = await channel.messages.fetch(entry.lastMessageId).catch(() => null);
            if (oldMsg) await oldMsg.delete().catch(() => null);
        }
        const sent = await channel.send(buildStickyPayload(entry));
        updateStore(STORE_NAME, DEFAULT_STORE, (data) => {
            if (data.channels[channel.id]) {
                data.channels[channel.id].lastMessageId = sent.id;
            }
        });
    } catch (err) {
        console.error(`[sticky] Failed to repost in #${channel.name}:`, err.message);
    } finally {
        reposting.delete(channel.id);
    }
}

function handleMessage(message) {
    if (!message.guild || message.author.bot) return;
    const entry = getSticky(message.channel.id);
    if (!entry) return;

    const config = loadConfig();
    const delayMs = (config.stickies?.debounceSeconds ?? 4) * 1000;

    if (debounceTimers.has(message.channel.id)) {
        clearTimeout(debounceTimers.get(message.channel.id));
    }

    const timer = setTimeout(() => {
        debounceTimers.delete(message.channel.id);
        repostSticky(message.channel);
    }, delayMs);
    debounceTimers.set(message.channel.id, timer);
}

module.exports = {
    getSticky,
    listStickies,
    setSticky,
    removeSticky,
    handleMessage,
};
