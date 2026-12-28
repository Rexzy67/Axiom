const fs = require('fs');
const path = require('path');
const { Client, Collection, GatewayIntentBits, Partials } = require('discord.js');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const { loadConfig, getEnv } = require('./utils/config');
const { deployCommands } = require('./deploy-commands');
const { stopRepoWatcher } = require('./features/announcements');

const token = getEnv('DISCORD_TOKEN');
if (!token) {
    console.error('[startup] DISCORD_TOKEN is missing! Copy .env.example to .env and fill in your credentials.');
    process.exit(1);
}

const config = loadConfig();

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.DirectMessages,
    ],
    partials: [Partials.Channel, Partials.Message],
});

client.commands = new Collection();

// Load commands (supports both single command objects and arrays)
const commandsDir = path.join(__dirname, 'commands');
for (const file of fs.readdirSync(commandsDir).filter((f) => f.endsWith('.js'))) {
    const loaded = require(path.join(commandsDir, file));
    const items = Array.isArray(loaded) ? loaded : [loaded];
    for (const cmd of items) {
        if (cmd?.data && cmd?.execute) {
            client.commands.set(cmd.data.name, cmd);
        }
    }
}

// Load events
const eventsDir = path.join(__dirname, 'events');
for (const file of fs.readdirSync(eventsDir).filter((f) => f.endsWith('.js'))) {
    const event = require(path.join(eventsDir, file));
    if (event.once) {
        client.once(event.name, (...args) => event.execute(...args));
    } else {
        client.on(event.name, (...args) => event.execute(...args));
    }
}

// Safety handlers so unhandled rejections don't crash the process silently
process.on('unhandledRejection', (err) => {
    console.error('[unhandledRejection]', err);
});

process.on('SIGINT', () => {
    stopRepoWatcher();
    client.destroy();
    process.exit(0);
});

async function start() {
    if (config.bot?.autoDeployCommands && getEnv('CLIENT_ID') && getEnv('GUILD_ID')) {
        try {
            await deployCommands();
        } catch (err) {
            console.error('[startup] Auto-deploy commands failed (continuing startup):', err.message);
        }
    }
    await client.login(token);
}

start().catch((err) => {
    console.error('[startup] Fatal error:', err);
    process.exit(1);
});
