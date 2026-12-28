const { MessageFlags } = require('discord.js');
const { getEnv } = require('../utils/config');
const verification = require('../features/verification');
const announcements = require('../features/announcements');
const giveaways = require('../features/giveaways');
const tickets = require('../features/tickets');
const submissions = require('../features/submissions');

module.exports = {
    name: 'interactionCreate',
    async execute(interaction) {
        const allowedGuildId = getEnv('GUILD_ID');

        // Allow owner DM buttons for manual verification (verify:owner_approve / verify:owner_deny)
        const isOwnerVerifyButton =
            interaction.isButton() &&
            (interaction.customId.startsWith('verify:owner_approve:') ||
                interaction.customId.startsWith('verify:owner_deny:'));

        if (allowedGuildId && interaction.guildId && interaction.guildId !== allowedGuildId) {
            return;
        }
        if (!interaction.guildId && !isOwnerVerifyButton) {
            return;
        }

        try {
            if (interaction.isChatInputCommand()) {
                const command = interaction.client.commands.get(interaction.commandName);
                if (!command) return;
                await command.execute(interaction);
                return;
            }

            if (interaction.isButton()) {
                const id = interaction.customId;
                if (id.startsWith('verify:')) return await verification.handleButton(interaction);
                if (id.startsWith('giveaway:')) return await giveaways.handleButton(interaction);
                if (id.startsWith('ticket:')) return await tickets.handleButton(interaction);
                if (id.startsWith('sub:')) return await submissions.handleButton(interaction);
                return;
            }

            if (interaction.isStringSelectMenu()) {
                if (interaction.customId === 'ticket:create') {
                    return await tickets.handleSelectMenu(interaction);
                }
                return;
            }

            if (interaction.isModalSubmit()) {
                const id = interaction.customId;
                if (id.startsWith('verify:')) return await verification.handleModal(interaction);
                if (id.startsWith('announce:')) return await announcements.handleModal(interaction);
                if (id.startsWith('sub:')) return await submissions.handleModal(interaction);
            }
        } catch (err) {
            console.error('[interactionCreate] Error:', err);
            const payload = {
                content: `❌ Something went wrong: \`${err.message || 'Unknown error'}\``,
                flags: MessageFlags.Ephemeral,
            };
            if (interaction.replied || interaction.deferred) {
                await interaction.followUp(payload).catch(() => null);
            } else {
                await interaction.reply(payload).catch(() => null);
            }
        }
    },
};
