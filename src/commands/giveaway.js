const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder, MessageFlags } = require('discord.js');
const { loadConfig } = require('../utils/config');
const { isStaff } = require('../utils/permissions');
const { parseDuration } = require('../utils/time');
const giveaways = require('../features/giveaways');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('giveaway')
        .setDescription('Host and manage server giveaways')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addSubcommand((sub) =>
            sub
                .setName('start')
                .setDescription('Start a new giveaway')
                .addStringOption((o) => o.setName('prize').setDescription('What are you giving away?').setRequired(true))
                .addStringOption((o) => o.setName('duration').setDescription('Duration (e.g. 30m, 12h, 2d)').setRequired(true))
                .addIntegerOption((o) => o.setName('winners').setDescription('Number of winners').setMinValue(1).setMaxValue(20))
                .addRoleOption((o) => o.setName('required_role').setDescription('Optional role required to enter'))
                .addStringOption((o) => o.setName('description').setDescription('Optional extra description'))
                .addChannelOption((o) => o.setName('channel').setDescription('Target channel (defaults to giveaways-and-events)'))
        )
        .addSubcommand((sub) =>
            sub
                .setName('end')
                .setDescription('End an active giveaway early')
                .addStringOption((o) => o.setName('message_id').setDescription('Giveaway message ID').setRequired(true))
        )
        .addSubcommand((sub) =>
            sub
                .setName('reroll')
                .setDescription('Reroll winners for an ended giveaway')
                .addStringOption((o) => o.setName('message_id').setDescription('Giveaway message ID').setRequired(true))
        )
        .addSubcommand((sub) => sub.setName('list').setDescription('List all active giveaways')),

    async execute(interaction) {
        if (!isStaff(interaction.member, loadConfig())) {
            return interaction.reply({ content: '❌ Staff permissions required.', flags: MessageFlags.Ephemeral });
        }

        const sub = interaction.options.getSubcommand();
        if (sub === 'start') {
            const prize = interaction.options.getString('prize', true);
            const durationStr = interaction.options.getString('duration', true);
            const durationMs = parseDuration(durationStr);
            if (!durationMs) {
                return interaction.reply({
                    content: '❌ Invalid duration. Examples: `30m`, `12h`, `2d`, `1d 6h`.',
                    flags: MessageFlags.Ephemeral,
                });
            }
            const winnerCount = interaction.options.getInteger('winners') ?? 1;
            const requiredRole = interaction.options.getRole('required_role');
            const description = interaction.options.getString('description') || '';
            const channel = interaction.options.getChannel('channel');

            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const res = await giveaways.startGiveaway({
                client: interaction.client,
                guild: interaction.guild,
                channel,
                prize,
                durationMs,
                winnerCount,
                hostId: interaction.user.id,
                requiredRole,
                description,
            });
            if (!res.ok) return interaction.editReply({ content: `❌ ${res.reason}` });
            return interaction.editReply({
                content: `🎉 Giveaway for **${prize}** started in ${res.channel}! (Message ID: \`${res.message.id}\`)`,
            });
        }

        if (sub === 'end') {
            const id = interaction.options.getString('message_id', true).trim();
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const res = await giveaways.endGiveaway(interaction.client, id);
            if (!res.ok) return interaction.editReply({ content: `❌ ${res.reason}` });
            return interaction.editReply({ content: `✅ Ended giveaway **${res.prize}**.` });
        }

        if (sub === 'reroll') {
            const id = interaction.options.getString('message_id', true).trim();
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const res = await giveaways.rerollGiveaway(interaction.client, id);
            if (!res.ok) return interaction.editReply({ content: `❌ ${res.reason}` });
            return interaction.editReply({
                content:
                    res.winners.length > 0
                        ? `🔁 Rerolled **${res.prize}**: ${res.winners.map((w) => `<@${w}>`).join(', ')}`
                        : 'ℹ️ No valid entrants to reroll.',
            });
        }

        const active = giveaways.getActiveGiveaways();
        if (active.length === 0) {
            return interaction.reply({ content: 'ℹ️ No active giveaways.', flags: MessageFlags.Ephemeral });
        }
        const embed = new EmbedBuilder()
            .setTitle(`🎉 Active Giveaways (${active.length})`)
            .setColor(0xf59e0b)
            .setDescription(
                active
                    .map(
                        (g) =>
                            `• **${g.prize}** — ${g.entrants.length} entrant(s) — ends <t:${Math.floor(new Date(g.endsAt).getTime() / 1000)}:R> (\`${g.messageId}\`)`
                    )
                    .join('\n')
            );
        return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    },
};
