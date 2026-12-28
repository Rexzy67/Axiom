const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder, MessageFlags } = require('discord.js');
const { loadConfig, parseColor } = require('../utils/config');
const { isStaff } = require('../utils/permissions');
const stickies = require('../features/stickies');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('sticky')
        .setDescription('Manage sticky messages')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .addSubcommand((sub) =>
            sub
                .setName('set')
                .setDescription('Set or update the sticky message in this channel')
                .addStringOption((opt) =>
                    opt.setName('content').setDescription('Sticky message text').setRequired(true)
                )
                .addStringOption((opt) => opt.setName('title').setDescription('Optional embed title'))
                .addBooleanOption((opt) => opt.setName('embed').setDescription('Send as embed (default true)'))
                .addStringOption((opt) => opt.setName('color').setDescription('Hex color, e.g. #5865F2'))
                .addChannelOption((opt) => opt.setName('channel').setDescription('Target channel (defaults to current)'))
        )
        .addSubcommand((sub) =>
            sub
                .setName('remove')
                .setDescription('Remove the sticky message from a channel')
                .addChannelOption((opt) => opt.setName('channel').setDescription('Target channel (defaults to current)'))
        )
        .addSubcommand((sub) => sub.setName('list').setDescription('List all active sticky messages')),

    async execute(interaction) {
        if (!isStaff(interaction.member, loadConfig())) {
            return interaction.reply({ content: '❌ Staff permissions required.', flags: MessageFlags.Ephemeral });
        }

        const sub = interaction.options.getSubcommand();
        if (sub === 'set') {
            const channel = interaction.options.getChannel('channel') || interaction.channel;
            const content = interaction.options.getString('content', true);
            const title = interaction.options.getString('title') || '';
            const useEmbed = interaction.options.getBoolean('embed') ?? true;
            const color = parseColor(interaction.options.getString('color'), 0x5865f2);
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            await stickies.setSticky(channel, { content, title, useEmbed, color });
            return interaction.editReply({ content: `📌 Sticky message set in ${channel}!` });
        }

        if (sub === 'remove') {
            const channel = interaction.options.getChannel('channel') || interaction.channel;
            const removed = await stickies.removeSticky(channel);
            return interaction.reply({
                content: removed
                    ? `✅ Removed sticky message from ${channel}.`
                    : `ℹ️ No sticky message found in ${channel}.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        const all = Object.values(stickies.listStickies());
        if (all.length === 0) {
            return interaction.reply({ content: 'ℹ️ No active sticky messages.', flags: MessageFlags.Ephemeral });
        }
        const embed = new EmbedBuilder()
            .setTitle(`📌 Active Stickies (${all.length})`)
            .setColor(0x5865f2)
            .setDescription(
                all
                    .map((s) => `• <#${s.channelId}> — ${s.title ? `**${s.title}**: ` : ''}${s.content.slice(0, 80)}`)
                    .join('\n')
            );
        return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    },
};
