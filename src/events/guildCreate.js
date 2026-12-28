const { loadConfig, getEnv } = require('../utils/config');

module.exports = {
    name: 'guildCreate',
    async execute(guild) {
        const config = loadConfig();
        const allowedGuildId = getEnv('GUILD_ID');
        if (allowedGuildId && guild.id !== allowedGuildId && config.bot?.leaveUnauthorizedGuilds) {
            console.warn(`[guard] Joined unauthorized server ${guild.name} (${guild.id}); leaving immediately.`);
            await guild.leave().catch(() => null);
        }
    },
};
