const { getEnv } = require('../utils/config');
const submissions = require('../features/submissions');

module.exports = {
    name: 'threadCreate',
    async execute(thread, newlyCreated) {
        if (!newlyCreated) return;
        const allowedGuildId = getEnv('GUILD_ID');
        if (allowedGuildId && thread.guildId !== allowedGuildId) return;

        await submissions.handleThreadCreate(thread);
    },
};
