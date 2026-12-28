const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { isOwner } = require('../utils/permissions');
const verification = require('../features/verification');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('allow')
        .setDescription('Manually verify a user by ID and DM them (server owner only)')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addStringOption((opt) =>
            opt.setName('uid').setDescription('Discord User ID to verify').setRequired(true)
        ),

    async execute(interaction) {
        if (!isOwner(interaction.guild, interaction.user.id)) {
            return interaction.reply({
                content: '❌ Only the **server owner** can run `/allow`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const uid = interaction.options.getString('uid', true).replace(/[<@!>]/g, '').trim();
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const res = await verification.grantVerification(interaction.guild, uid, interaction.user.tag);
        if (!res.ok) {
            return interaction.editReply({ content: `❌ ${res.reason}` });
        }

        return interaction.editReply({
            content: `✅ **${res.member.user.tag}** (\`${uid}\`) is now verified and has been notified via DM!`,
        });
    },
};
