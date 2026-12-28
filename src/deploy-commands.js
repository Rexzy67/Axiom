const fs = require('fs');
const path = require('path');
const { REST, Routes } = require('discord.js');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

function loadCommandJson() {
    const commandsDir = path.join(__dirname, 'commands');
    const files = fs.readdirSync(commandsDir).filter((f) => f.endsWith('.js'));
    const commands = [];
    for (const file of files) {
        const loaded = require(path.join(commandsDir, file));
        const items = Array.isArray(loaded) ? loaded : [loaded];
        for (const cmd of items) {
            if (cmd?.data && cmd?.execute) {
                commands.push(cmd.data.toJSON());
            }
        }
    }
    return commands;
}

async function deployCommands() {
    const token = process.env.DISCORD_TOKEN?.trim();
    const clientId = process.env.CLIENT_ID?.trim();
    const guildId = process.env.GUILD_ID?.trim();

    if (!token || !clientId || !guildId) {
        throw new Error('Missing DISCORD_TOKEN, CLIENT_ID, or GUILD_ID in .env');
    }

    const commands = loadCommandJson();
    const rest = new REST({ version: '10' }).setToken(token);
    console.log(`[deploy] Registering ${commands.length} slash command(s) for guild ${guildId}...`);
    await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: commands });
    console.log(`[deploy] Registered ${commands.length} guild slash command(s) successfully.`);
}

if (require.main === module) {
    deployCommands().catch((err) => {
        console.error('[deploy] Failed:', err);
        process.exit(1);
    });
}

module.exports = { deployCommands };
