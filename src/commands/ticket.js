const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { loadConfig } = require('../utils/config');
const { findConfiguredChannel } = require('../utils/resolver');
const { isAdmin, isStaff } = require('../utils/permissions');
const tickets = require('../features/tickets');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ticket')
        .setDescription('Manage the support ticket system')
        .addSubcommand((sub) =>
            sub
                .setName('setup')
                .setDescription('Post the ticket panel embed')
                .addChannelOption((o) => o.setName('channel').setDescription('Channel to post the panel in'))
        )
        .addSubcommand((sub) =>
            sub
                .setName('add')
                .setDescription('Add a user to the current ticket')
                .addUserOption((o) => o.setName('user').setDescription('User to add').setRequired(true))
        )
        .addSubcommand((sub) =>
            sub
                .setName('remove')
                .setDescription('Remove a user from the current ticket')
                .addUserOption((o) => o.setName('user').setDescription('User to remove').setRequired(true))
        )
        .addSubcommand((sub) => sub.setName('close').setDescription('Close the current ticket and save a transcript')),

    async execute(interaction) {
        const config = loadConfig();
        const sub = interaction.options.getSubcommand();

        if (sub === 'setup') {
            if (!isAdmin(interaction.member, config)) {
                return interaction.reply({ content: '❌ Admin permissions required.', flags: MessageFlags.Ephemeral });
            }
            const channel =
                interaction.options.getChannel('channel') ||
                findConfiguredChannel(interaction.guild, config, 'ticketPanel') ||
                interaction.channel;
            await channel.send(tickets.buildPanelMessage());
            return interaction.reply({ content: `✅ Ticket panel posted in ${channel}!`, flags: MessageFlags.Ephemeral });
        }

        if (sub === 'add') {
            if (!isStaff(interaction.member, config)) {
                return interaction.reply({ content: '❌ Staff permissions required.', flags: MessageFlags.Ephemeral });
            }
            const user = interaction.options.getUser('user', true);
            await interaction.channel.permissionOverwrites.edit(user.id, {
                ViewChannel: true,
                SendMessages: true,
                ReadMessageHistory: true,
            });
            return interaction.reply({ content: `✅ Added ${user} to this ticket.` });
        }

        if (sub === 'remove') {
            if (!isStaff(interaction.member, config)) {
                return interaction.reply({ content: '❌ Staff permissions required.', flags: MessageFlags.Ephemeral });
            }
            const user = interaction.options.getUser('user', true);
            await interaction.channel.permissionOverwrites.delete(user.id);
            return interaction.reply({ content: `✅ Removed ${user} from this ticket.` });
        }

        if (sub === 'close') {
            await interaction.reply({ content: 'Saving transcript and closing ticket...', flags: MessageFlags.Ephemeral });
            const res = await tickets.closeTicket(interaction.channel, interaction.user);
            if (!res.ok) {
                return interaction.editReply({ content: `❌ ${res.reason}` });
            }
        }
    },
};
