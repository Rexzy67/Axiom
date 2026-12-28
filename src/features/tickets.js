const {
    ActionRowBuilder,
    AttachmentBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChannelType,
    EmbedBuilder,
    MessageFlags,
    PermissionFlagsBits,
    StringSelectMenuBuilder,
} = require('discord.js');
const { loadConfig } = require('../utils/config');
const { readStore, updateStore } = require('../utils/store');
const { findConfiguredChannel, normalizeName } = require('../utils/resolver');
const { isStaff } = require('../utils/permissions');

const STORE_NAME = 'tickets';
const DEFAULT_STORE = { nextId: 1, open: {} };

function buildPanelMessage() {
    const config = loadConfig();
    const categories = config.tickets?.categories || [];

    const embed = new EmbedBuilder()
        .setTitle('🎫 TaCL Support Tickets')
        .setColor(0x5865f2)
        .setDescription(
            [
                'Need help from the TaCL staff team? Select a category below to open a private ticket.',
                '',
                ...categories.map((c) => `${c.emoji || '🎫'} **${c.label}** — ${c.description}`),
            ].join('\n')
        )
        .setFooter({ text: 'Please only open a ticket if you genuinely need staff assistance.' });

    const menu = new StringSelectMenuBuilder()
        .setCustomId('ticket:create')
        .setPlaceholder('Select a ticket category...')
        .addOptions(
            categories.map((c) => ({
                label: c.label,
                value: c.id,
                description: (c.description || '').slice(0, 100),
                emoji: c.emoji || undefined,
            }))
        );

    return {
        embeds: [embed],
        components: [new ActionRowBuilder().addComponents(menu)],
    };
}

function getStaffRoles(guild, config) {
    const names = (config.roles?.staff || []).map(normalizeName);
    return guild.roles.cache.filter((r) => {
        const rn = normalizeName(r.name);
        return names.some((n) => n && (rn === n || rn.includes(n)));
    });
}

async function generateTranscript(channel) {
    const messages = [];
    let lastId;
    while (messages.length < 500) {
        const batch = await channel.messages.fetch({ limit: 100, before: lastId }).catch(() => null);
        if (!batch || batch.size === 0) break;
        messages.push(...batch.values());
        lastId = batch.last().id;
        if (batch.size < 100) break;
    }
    messages.reverse();
    const lines = [
        `Transcript for #${channel.name} (${channel.id})`,
        `Exported: ${new Date().toISOString()}`,
        '------------------------------------------------------------',
    ];
    for (const m of messages) {
        const ts = m.createdAt.toISOString();
        const text = m.content || (m.embeds.length ? '[Embed]' : '[Attachment]');
        const attachments = m.attachments.size
            ? ` | Attachments: ${[...m.attachments.values()].map((a) => a.url).join(', ')}`
            : '';
        lines.push(`[${ts}] ${m.author.tag}: ${text}${attachments}`);
    }
    return Buffer.from(lines.join('\n'), 'utf8');
}

async function closeTicket(channel, closedByUser) {
    const config = loadConfig();
    const store = readStore(STORE_NAME, DEFAULT_STORE);
    const ticket = store.open[channel.id];
    if (!ticket) {
        return { ok: false, reason: 'This channel is not an active ticket.' };
    }

    const transcriptBuf = await generateTranscript(channel);
    const filename = `${channel.name}-transcript.txt`;

    const logChannel = findConfiguredChannel(channel.guild, config, 'ticketLogs');
    if (logChannel && logChannel.isTextBased()) {
        const logEmbed = new EmbedBuilder()
            .setTitle(`🎫 Ticket Closed — #${channel.name}`)
            .setColor(0xef4444)
            .addFields(
                { name: 'Ticket ID', value: `#${ticket.number}`, inline: true },
                { name: 'Category', value: ticket.categoryLabel, inline: true },
                { name: 'Opened By', value: `<@${ticket.ownerId}>`, inline: true },
                { name: 'Closed By', value: `${closedByUser.tag}`, inline: true },
                { name: 'Claimed By', value: ticket.claimedBy ? `<@${ticket.claimedBy}>` : 'Unclaimed', inline: true }
            )
            .setTimestamp();

        await logChannel
            .send({
                embeds: [logEmbed],
                files: [new AttachmentBuilder(transcriptBuf, { name: filename })],
            })
            .catch(() => null);
    }

    const owner = await channel.client.users.fetch(ticket.ownerId).catch(() => null);
    if (owner) {
        await owner
            .send({
                content: `Your ticket **#${channel.name}** in **${channel.guild.name}** was closed by **${closedByUser.tag}**. Here is your transcript:`,
                files: [new AttachmentBuilder(transcriptBuf, { name: filename })],
            })
            .catch(() => null);
    }

    updateStore(STORE_NAME, DEFAULT_STORE, (data) => {
        delete data.open[channel.id];
    });

    await channel.send('🔒 Closing this ticket in 3 seconds...');
    setTimeout(() => channel.delete(`Ticket closed by ${closedByUser.tag}`).catch(() => null), 3000);
    return { ok: true };
}

async function handleSelectMenu(interaction) {
    if (interaction.customId !== 'ticket:create') return;
    const config = loadConfig();
    const categoryId = interaction.values[0];
    const categories = config.tickets?.categories || [];
    const category = categories.find((c) => c.id === categoryId) || {
        id: categoryId,
        label: 'Support',
        emoji: '🎫',
    };

    const store = readStore(STORE_NAME, DEFAULT_STORE);
    const maxOpen = config.tickets?.maxOpenPerUser ?? 2;
    const userOpen = Object.values(store.open || {}).filter((t) => t.ownerId === interaction.user.id);
    if (userOpen.length >= maxOpen) {
        return interaction.reply({
            content: `❌ You already have **${userOpen.length}** open ticket(s) (limit: ${maxOpen}). Please close one first.`,
            flags: MessageFlags.Ephemeral,
        });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const parent = findConfiguredChannel(interaction.guild, config, 'ticketCategory', ChannelType.GuildCategory);
    const staffRoles = getStaffRoles(interaction.guild, config);

    let ticketNum = 1;
    updateStore(STORE_NAME, DEFAULT_STORE, (data) => {
        ticketNum = data.nextId++;
    });

    const safeUser = interaction.user.username.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 14) || 'user';
    const channelName = `ticket-${safeUser}-${String(ticketNum).padStart(3, '0')}`;

    const permissionOverwrites = [
        {
            id: interaction.guild.roles.everyone.id,
            deny: [PermissionFlagsBits.ViewChannel],
        },
        {
            id: interaction.user.id,
            allow: [
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
                PermissionFlagsBits.AttachFiles,
                PermissionFlagsBits.EmbedLinks,
                PermissionFlagsBits.ReadMessageHistory,
            ],
        },
        {
            id: interaction.client.user.id,
            allow: [
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
                PermissionFlagsBits.ManageChannels,
                PermissionFlagsBits.ManageMessages,
                PermissionFlagsBits.ReadMessageHistory,
            ],
        },
        ...staffRoles.map((role) => ({
            id: role.id,
            allow: [
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
                PermissionFlagsBits.AttachFiles,
                PermissionFlagsBits.ReadMessageHistory,
            ],
        })),
    ];

    const ticketChannel = await interaction.guild.channels.create({
        name: channelName,
        type: ChannelType.GuildText,
        parent: parent?.id || undefined,
        permissionOverwrites,
        topic: `Ticket #${ticketNum} | ${category.label} | Owner: ${interaction.user.tag} (${interaction.user.id})`,
    });

    updateStore(STORE_NAME, DEFAULT_STORE, (data) => {
        data.open[ticketChannel.id] = {
            channelId: ticketChannel.id,
            number: ticketNum,
            categoryId: category.id,
            categoryLabel: category.label,
            ownerId: interaction.user.id,
            claimedBy: null,
            createdAt: new Date().toISOString(),
        };
    });

    const welcomeEmbed = new EmbedBuilder()
        .setTitle(`${category.emoji || '🎫'} ${category.label} — Ticket #${ticketNum}`)
        .setColor(0x5865f2)
        .setDescription(
            [
                `Welcome ${interaction.user}! A staff member will be with you shortly.`,
                'Please describe your issue clearly and include any screenshots or links.',
            ].join('\n\n')
        )
        .setTimestamp();

    const controls = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('ticket:claim')
            .setLabel('Claim Ticket')
            .setEmoji('🙋')
            .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
            .setCustomId('ticket:close_prompt')
            .setLabel('Close Ticket')
            .setEmoji('🔒')
            .setStyle(ButtonStyle.Danger)
    );

    const staffMention = staffRoles.size > 0 ? [...staffRoles.values()].map((r) => `<@&${r.id}>`).join(' ') : '';
    await ticketChannel.send({
        content: `${interaction.user} ${staffMention}`.trim(),
        embeds: [welcomeEmbed],
        components: [controls],
    });

    return interaction.editReply({
        content: `✅ Your ticket has been created: ${ticketChannel}`,
    });
}

async function handleButton(interaction) {
    const config = loadConfig();
    const { customId, channel, member, user } = interaction;

    if (customId === 'ticket:claim') {
        if (!isStaff(member, config)) {
            return interaction.reply({ content: '❌ Only staff can claim tickets.', flags: MessageFlags.Ephemeral });
        }

        let claimed = false;
        updateStore(STORE_NAME, DEFAULT_STORE, (data) => {
            const t = data.open[channel.id];
            if (t && !t.claimedBy) {
                t.claimedBy = user.id;
                claimed = true;
            }
        });

        if (!claimed) {
            return interaction.reply({ content: 'This ticket is already claimed.', flags: MessageFlags.Ephemeral });
        }

        return interaction.reply({
            content: `🙋 This ticket has been claimed by ${user}.`,
        });
    }

    if (customId === 'ticket:close_prompt') {
        const store = readStore(STORE_NAME, DEFAULT_STORE);
        const t = store.open[channel.id];
        if (!t) {
            return interaction.reply({ content: 'This channel is not an active ticket.', flags: MessageFlags.Ephemeral });
        }
        if (t.ownerId !== user.id && !isStaff(member, config)) {
            return interaction.reply({ content: '❌ You cannot close this ticket.', flags: MessageFlags.Ephemeral });
        }

        const confirmRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('ticket:close_confirm')
                .setLabel('Confirm Close')
                .setStyle(ButtonStyle.Danger),
            new ButtonBuilder()
                .setCustomId('ticket:close_cancel')
                .setLabel('Cancel')
                .setStyle(ButtonStyle.Secondary)
        );
        return interaction.reply({
            content: 'Are you sure you want to close this ticket? A transcript will be saved.',
            components: [confirmRow],
            flags: MessageFlags.Ephemeral,
        });
    }

    if (customId === 'ticket:close_cancel') {
        return interaction.update({ content: 'Close cancelled.', components: [] });
    }

    if (customId === 'ticket:close_confirm') {
        await interaction.update({ content: 'Saving transcript and closing ticket...', components: [] });
        await closeTicket(channel, user);
    }
}

module.exports = {
    buildPanelMessage,
    closeTicket,
    handleSelectMenu,
    handleButton,
};
