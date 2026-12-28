const { getEnv } = require('../utils/config');
const automod = require('../features/automod');
const stickies = require('../features/stickies');

module.exports = {
    name: 'messageCreate',
    async execute(message) {
        const allowedGuildId = getEnv('GUILD_ID');
        if (!message.guild || message.author.bot) return;
        if (allowedGuildId && message.guild.id !== allowedGuildId) return;

        // Run AutoMod first; if message was deleted, don't bother repositioning sticky
        const flagged = await automod.handleMessage(message);
        if (flagged) return;

        stickies.handleMessage(message);
    },
};
