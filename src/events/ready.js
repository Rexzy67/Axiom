const { ActivityType } = require('discord.js');
const { loadConfig, getEnv } = require('../utils/config');
const { restoreGiveaways } = require('../features/giveaways');
const { startRepoWatcher } = require('../features/announcements');

const ACTIVITY_TYPES = {
    Playing: ActivityType.Playing,
    Watching: ActivityType.Watching,
    Listening: ActivityType.Listening,
    Competing: ActivityType.Competing,
};

module.exports = {
    name: 'clientReady',
    once: true,
    async execute(client) {
        const config = loadConfig();
        const allowedGuildId = getEnv('GUILD_ID');

        console.log(`[bot] Logged in as ${client.user.tag}`);

        // Enforce single-server lock on startup
        if (allowedGuildId && config.bot?.leaveUnauthorizedGuilds) {
            for (const [id, guild] of client.guilds.cache) {
                if (id !== allowedGuildId) {
                    console.warn(`[guard] Leaving unauthorized server: ${guild.name} (${id})`);
                    await guild.leave().catch(() => null);
                }
            }
        }

        // Set presence
        const statusText = config.bot?.statusText || 'The Awesome Challenge List';
        const statusType = ACTIVITY_TYPES[config.bot?.statusType] ?? ActivityType.Watching;
        client.user.setActivity(statusText, { type: statusType });

        // Restore active giveaways & start GitHub watcher
        restoreGiveaways(client);
        startRepoWatcher(client);
    },
};
