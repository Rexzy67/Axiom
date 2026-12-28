const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const { loadConfig } = require('../utils/config');
const { findConfiguredChannel } = require('../utils/resolver');
const { isAdmin, isOwner } = require('../utils/permissions');
const verification = require('../features/verification');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('verify')
        .setDescription('Manage the 3-step verification system')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addSubcommand((sub) =>
            sub
                .setName('setup')
                .setDescription('Post the verification panel embed in the verification channel')
                .addChannelOption((opt) =>
                    opt.setName('channel').setDescription('Channel to post the panel (defaults to config verify channel)')
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('allow')
                .setDescription('Manually verify a user pending account-age approval (owner only)')
                .addStringOption((opt) => opt.setName('uid').setDescription('Discord User ID').setRequired(true))
        )
        .addSubcommand((sub) =>
            sub
                .setName('deny')
                .setDescription('Deny a pending manual verification request (owner only)')
                .addStringOption((opt) => opt.setName('uid').setDescription('Discord User ID').setRequired(true))
                .addStringOption((opt) => opt.setName('reason').setDescription('Reason for denial'))
        )
        .addSubcommand((sub) =>
            sub.setName('pending').setDescription('List users waiting for manual verification approval')
        ),

    async execute(interaction) {
        const config = loadConfig();
        const sub = interaction.options.getSubcommand();

        if (sub === 'setup') {
            if (!isAdmin(interaction.member, config)) {
                return interaction.reply({ content: '❌ Admin permissions required.', flags: MessageFlags.Ephemeral });
            }
            const channel =
                interaction.options.getChannel('channel') ||
                findConfiguredChannel(interaction.guild, config, 'verify');
            if (!channel || !channel.isTextBased()) {
                return interaction.reply({
                    content: `❌ Could not find verify channel (\`${config.channels?.verify}\`). Specify it explicitly with the \`channel\` option.`,
                    flags: MessageFlags.Ephemeral,
                });
            }
            await channel.send(verification.buildPanelMessage());
            return interaction.reply({
                content: `✅ Verification panel posted in ${channel}!`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (sub === 'pending') {
            if (!isAdmin(interaction.member, config)) {
                return interaction.reply({ content: '❌ Admin permissions required.', flags: MessageFlags.Ephemeral });
            }
            const pending = Object.values(verification.getPendingList());
            if (pending.length === 0) {
                return interaction.reply({ content: '✅ No users are waiting for manual verification.', flags: MessageFlags.Ephemeral });
            }
            const embed = new EmbedBuilder()
                .setTitle(`⏳ Pending Manual Verifications (${pending.length})`)
                .setColor(0xf59e0b)
                .setDescription(
                    pending
                        .slice(0, 20)
                        .map((p) => `• **${p.tag}** (\`${p.userId}\`) — Age: **${p.ageDays}d** — Use \`/allow uid:${p.userId}\``)
                        .join('\n')
                );
            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }

        if (!isOwner(interaction.guild, interaction.user.id)) {
            return interaction.reply({
                content: '❌ Only the **server owner** can manually approve or deny verifications.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const uid = interaction.options.getString('uid', true).replace(/[<@!>]/g, '').trim();
        if (sub === 'allow') {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const res = await verification.grantVerification(interaction.guild, uid, interaction.user.tag);
            if (!res.ok) return interaction.editReply({ content: `❌ ${res.reason}` });
            return interaction.editReply({ content: `✅ **${res.member.user.tag}** (\`${uid}\`) has been manually verified and DM'd!` });
        }

        if (sub === 'deny') {
            const reason = interaction.options.getString('reason') || 'Did not meet verification requirements.';
            await verification.denyPendingVerification(interaction.guild, uid, interaction.user.tag, reason);
            return interaction.reply({ content: `❌ Verification request for \`${uid}\` denied.`, flags: MessageFlags.Ephemeral });
        }
    },
};
