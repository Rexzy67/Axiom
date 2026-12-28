const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { loadConfig } = require('../utils/config');
const { isStaff } = require('../utils/permissions');
const announcements = require('../features/announcements');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('announce')
        .setDescription('Create a styled announcement using the embed builder modal')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .addStringOption((opt) =>
            opt
                .setName('preset')
                .setDescription('Which announcement channel/preset to use')
                .setRequired(true)
                .addChoices(
                    { name: 'Announcements', value: 'announcements' },
                    { name: 'Sub-Announcements', value: 'sub-announcements' },
                    { name: 'Site Changes', value: 'site-changes' },
                    { name: 'List Updates / Reorders', value: 'list-updates' },
                    { name: 'Approved Records', value: 'approved-records' },
                    { name: 'Submission Changes', value: 'submission-changes' }
                )
        ),

    async execute(interaction) {
        if (!isStaff(interaction.member, loadConfig())) {
            return interaction.reply({ content: '❌ Staff permissions required.', flags: MessageFlags.Ephemeral });
        }
        const preset = interaction.options.getString('preset', true);
        return interaction.showModal(announcements.buildAnnouncementModal(preset));
    },
};
