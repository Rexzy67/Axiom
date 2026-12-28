const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { loadConfig } = require('../utils/config');
const { isReviewer } = require('../utils/permissions');
const { processForumThread } = require('../features/submissions');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('submission')
        .setDescription('Submission review helper commands')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .addSubcommand((sub) =>
            sub
                .setName('rescan')
                .setDescription('Manually send a forum submission thread to the review channel')
                .addStringOption((o) =>
                    o.setName('thread_id').setDescription('Forum thread ID (defaults to current thread)')
                )
        ),

    async execute(interaction) {
        if (!isReviewer(interaction.member, loadConfig())) {
            return interaction.reply({ content: '❌ Reviewer / staff permissions required.', flags: MessageFlags.Ephemeral });
        }
        const threadId = interaction.options.getString('thread_id') || interaction.channel.id;
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const thread = await interaction.guild.channels.fetch(threadId).catch(() => null);
        if (!thread || !thread.isThread()) {
            return interaction.editReply({ content: '❌ Could not find that forum thread.' });
        }

        const res = await processForumThread(thread, true);
        if (!res.ok) {
            return interaction.editReply({ content: `❌ ${res.reason}` });
        }
        return interaction.editReply({
            content: `✅ Sent **${thread.name}** to review ([Jump to review card](${res.reviewMsg.url})).`,
        });
    },
};
