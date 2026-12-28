const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const { loadConfig } = require('../utils/config');
const { readStore, updateStore } = require('../utils/store');
const { findConfiguredChannel } = require('../utils/resolver');

const STORE_NAME = 'giveaways';
const DEFAULT_STORE = { giveaways: {} };

// Active setTimeout handles: messageId -> Timeout
const timers = new Map();

function buildGiveawayEmbed(g, ended = false, winners = []) {
    const endUnix = Math.floor(new Date(g.endsAt).getTime() / 1000);
    const embed = new EmbedBuilder()
        .setTitle(`🎉 ${g.prize}`)
        .setColor(ended ? 0x6b7280 : 0xf59e0b);

    const lines = [];
    if (g.description) lines.push(g.description, '');
    if (ended) {
        lines.push(`**Ended:** <t:${endUnix}:R> (<t:${endUnix}:f>)`);
        lines.push(
            winners.length > 0
                ? `**Winner(s):** ${winners.map((id) => `<@${id}>`).join(', ')}`
                : '**Winner(s):** Not enough valid entrants.'
        );
    } else {
        lines.push(`**Ends:** <t:${endUnix}:R> (<t:${endUnix}:f>)`);
        lines.push(`**Winners:** ${g.winnerCount}`);
        lines.push(`**Entrants:** ${g.entrants.length}`);
        if (g.requiredRoleId) {
            lines.push(`**Required Role:** <@&${g.requiredRoleId}>`);
        }
    }
    lines.push(`**Hosted by:** <@${g.hostId}>`);
    embed.setDescription(lines.join('\n'));
    embed.setFooter({ text: ended ? 'Giveaway Ended' : 'Click the button below to join!' });
    embed.setTimestamp(new Date(g.endsAt));
    return embed;
}

function buildGiveawayRow(messageId, disabled = false) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`giveaway:join:${messageId}`)
            .setLabel('Join / Leave Giveaway')
            .setEmoji('🎉')
            .setStyle(ButtonStyle.Primary)
            .setDisabled(disabled)
    );
}

function pickWinners(entrants, count) {
    const pool = [...new Set(entrants)];
    const winners = [];
    const limit = Math.min(count, pool.length);
    for (let i = 0; i < limit; i++) {
        const idx = Math.floor(Math.random() * pool.length);
        winners.push(pool.splice(idx, 1)[0]);
    }
    return winners;
}

async function endGiveaway(client, messageId) {
    if (timers.has(messageId)) {
        clearTimeout(timers.get(messageId));
        timers.delete(messageId);
    }

    const store = readStore(STORE_NAME, DEFAULT_STORE);
    const g = store.giveaways[messageId];
    if (!g || g.ended) return { ok: false, reason: 'Giveaway not found or already ended.' };

    const winners = pickWinners(g.entrants, g.winnerCount);
    updateStore(STORE_NAME, DEFAULT_STORE, (data) => {
        if (data.giveaways[messageId]) {
            data.giveaways[messageId].ended = true;
            data.giveaways[messageId].winners = winners;
        }
    });

    const channel = await client.channels.fetch(g.channelId).catch(() => null);
    if (channel && channel.isTextBased()) {
        const msg = await channel.messages.fetch(messageId).catch(() => null);
        if (msg) {
            await msg
                .edit({
                    embeds: [buildGiveawayEmbed({ ...g, ended: true }, true, winners)],
                    components: [buildGiveawayRow(messageId, true)],
                })
                .catch(() => null);
        }

        if (winners.length > 0) {
            await channel
                .send({
                    content: `🎊 Congratulations ${winners.map((id) => `<@${id}>`).join(', ')}! You won **${g.prize}**!`,
                    reply: msg ? { messageReference: msg.id } : undefined,
                })
                .catch(() => null);
        } else {
            await channel
                .send({
                    content: `😢 The giveaway for **${g.prize}** ended with no valid entrants.`,
                    reply: msg ? { messageReference: msg.id } : undefined,
                })
                .catch(() => null);
        }
    }

    return { ok: true, winners, prize: g.prize };
}

function scheduleGiveaway(client, g) {
    if (g.ended) return;
    const remaining = new Date(g.endsAt).getTime() - Date.now();
    // Node setTimeout max is ~24.8 days; re-check if longer
    const MAX_TIMEOUT = 2_000_000_000;
    const delay = Math.max(0, Math.min(remaining, MAX_TIMEOUT));

    if (timers.has(g.messageId)) {
        clearTimeout(timers.get(g.messageId));
    }

    const handle = setTimeout(() => {
        if (remaining > MAX_TIMEOUT) {
            scheduleGiveaway(client, g);
        } else {
            endGiveaway(client, g.messageId);
        }
    }, delay);

    timers.set(g.messageId, handle);
}

async function startGiveaway({ client, guild, channel, prize, durationMs, winnerCount, hostId, requiredRole = null, description = '' }) {
    const config = loadConfig();
    const targetChannel = channel || findConfiguredChannel(guild, config, 'giveaways');
    if (!targetChannel || !targetChannel.isTextBased()) {
        return { ok: false, reason: 'Could not find a giveaways channel.' };
    }

    const endsAt = new Date(Date.now() + durationMs).toISOString();
    const draft = {
        messageId: 'pending',
        channelId: targetChannel.id,
        guildId: guild.id,
        prize,
        description,
        winnerCount: Math.max(1, Number(winnerCount) || 1),
        hostId,
        requiredRoleId: requiredRole?.id || null,
        entrants: [],
        winners: [],
        ended: false,
        endsAt,
        createdAt: new Date().toISOString(),
    };

    const msg = await targetChannel.send({
        embeds: [buildGiveawayEmbed(draft, false)],
        components: [buildGiveawayRow('pending', false)],
    });

    draft.messageId = msg.id;
    await msg.edit({
        embeds: [buildGiveawayEmbed(draft, false)],
        components: [buildGiveawayRow(msg.id, false)],
    });

    updateStore(STORE_NAME, DEFAULT_STORE, (data) => {
        data.giveaways[msg.id] = draft;
    });

    scheduleGiveaway(client, draft);
    return { ok: true, giveaway: draft, message: msg, channel: targetChannel };
}

async function rerollGiveaway(client, messageId) {
    const store = readStore(STORE_NAME, DEFAULT_STORE);
    const g = store.giveaways[messageId];
    if (!g) return { ok: false, reason: 'Giveaway not found.' };
    if (!g.ended) return { ok: false, reason: 'That giveaway has not ended yet.' };

    const winners = pickWinners(g.entrants, g.winnerCount);
    updateStore(STORE_NAME, DEFAULT_STORE, (data) => {
        if (data.giveaways[messageId]) {
            data.giveaways[messageId].winners = winners;
        }
    });

    const channel = await client.channels.fetch(g.channelId).catch(() => null);
    if (channel && channel.isTextBased() && winners.length > 0) {
        await channel
            .send({
                content: `🔁 **Reroll!** New winner(s) for **${g.prize}**: ${winners.map((id) => `<@${id}>`).join(', ')}!`,
            })
            .catch(() => null);
    }

    return { ok: true, winners, prize: g.prize };
}

function getActiveGiveaways() {
    const store = readStore(STORE_NAME, DEFAULT_STORE);
    return Object.values(store.giveaways || {}).filter((g) => !g.ended);
}

function restoreGiveaways(client) {
    const active = getActiveGiveaways();
    for (const g of active) {
        scheduleGiveaway(client, g);
    }
    if (active.length > 0) {
        console.log(`[giveaways] Restored ${active.length} active giveaway(s).`);
    }
}

async function handleButton(interaction) {
    if (!interaction.customId.startsWith('giveaway:join:')) return;
    const messageId = interaction.customId.split(':')[2];
    const store = readStore(STORE_NAME, DEFAULT_STORE);
    const g = store.giveaways[messageId];

    if (!g || g.ended) {
        return interaction.reply({ content: 'This giveaway has already ended.', flags: MessageFlags.Ephemeral });
    }

    if (g.requiredRoleId && !interaction.member.roles.cache.has(g.requiredRoleId)) {
        return interaction.reply({
            content: `❌ You need the <@&${g.requiredRoleId}> role to enter this giveaway.`,
            flags: MessageFlags.Ephemeral,
        });
    }

    let joined = false;
    let updated = null;
    updateStore(STORE_NAME, DEFAULT_STORE, (data) => {
        const entry = data.giveaways[messageId];
        if (!entry) return;
        const idx = entry.entrants.indexOf(interaction.user.id);
        if (idx >= 0) {
            entry.entrants.splice(idx, 1);
            joined = false;
        } else {
            entry.entrants.push(interaction.user.id);
            joined = true;
        }
        updated = entry;
    });

    if (updated) {
        await interaction.message
            .edit({
                embeds: [buildGiveawayEmbed(updated, false)],
                components: [buildGiveawayRow(messageId, false)],
            })
            .catch(() => null);
    }

    return interaction.reply({
        content: joined
            ? `🎉 You entered **${g.prize}**! Good luck!`
            : `👋 You left the giveaway for **${g.prize}**.`,
        flags: MessageFlags.Ephemeral,
    });
}

module.exports = {
    startGiveaway,
    endGiveaway,
    rerollGiveaway,
    getActiveGiveaways,
    restoreGiveaways,
    handleButton,
};
