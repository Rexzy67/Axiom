const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const { loadConfig } = require('../utils/config');
const { isStaff, isAdmin } = require('../utils/permissions');
const { parseDuration } = require('../utils/time');
const automod = require('../features/automod');

function denyStaff(interaction) {
    return interaction.reply({ content: '❌ Staff permissions required.', flags: MessageFlags.Ephemeral });
}

const warnCmd = {
    data: new SlashCommandBuilder()
        .setName('warn')
        .setDescription('Warn a member')
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
        .addUserOption((o) => o.setName('user').setDescription('Member to warn').setRequired(true))
        .addStringOption((o) => o.setName('reason').setDescription('Reason for warning').setRequired(true)),
    async execute(interaction) {
        if (!isStaff(interaction.member, loadConfig())) return denyStaff(interaction);
        const user = interaction.options.getUser('user', true);
        const reason = interaction.options.getString('reason', true);
        const entry = automod.createCase({
            action: 'warn',
            targetId: user.id,
            targetTag: user.tag,
            moderatorId: interaction.user.id,
            moderatorTag: interaction.user.tag,
            reason,
        });
        await automod.logModAction(interaction.guild, entry);
        await user
            .send(`⚠️ You were warned in **${interaction.guild.name}**.\n**Reason:** ${reason}`)
            .catch(() => null);
        return interaction.reply({
            content: `⚠️ Warned **${user.tag}** (Case #${entry.id}). Reason: ${reason}`,
        });
    },
};

const warningsCmd = {
    data: new SlashCommandBuilder()
        .setName('warnings')
        .setDescription('View warnings for a member')
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
        .addUserOption((o) => o.setName('user').setDescription('Member to inspect').setRequired(true)),
    async execute(interaction) {
        if (!isStaff(interaction.member, loadConfig())) return denyStaff(interaction);
        const user = interaction.options.getUser('user', true);
        const list = automod.getWarnings(user.id);
        if (list.length === 0) {
            return interaction.reply({ content: `✅ **${user.tag}** has no warnings.`, flags: MessageFlags.Ephemeral });
        }
        const embed = new EmbedBuilder()
            .setTitle(`⚠️ Warnings for ${user.tag} (${list.length})`)
            .setColor(0xf59e0b)
            .setDescription(
                list
                    .slice(-15)
                    .map((w) => `• **Case #${w.caseId}** (${w.moderatorTag}): ${w.reason}`)
                    .join('\n')
            );
        return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    },
};

const clearWarningsCmd = {
    data: new SlashCommandBuilder()
        .setName('clearwarnings')
        .setDescription('Clear all warnings for a member')
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
        .addUserOption((o) => o.setName('user').setDescription('Member to clear').setRequired(true)),
    async execute(interaction) {
        if (!isStaff(interaction.member, loadConfig())) return denyStaff(interaction);
        const user = interaction.options.getUser('user', true);
        const count = automod.clearWarnings(user.id);
        return interaction.reply({ content: `🧹 Cleared **${count}** warning(s) for **${user.tag}**.`, flags: MessageFlags.Ephemeral });
    },
};

const timeoutCmd = {
    data: new SlashCommandBuilder()
        .setName('timeout')
        .setDescription('Timeout a member')
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
        .addUserOption((o) => o.setName('user').setDescription('Member to timeout').setRequired(true))
        .addStringOption((o) => o.setName('duration').setDescription('Duration (e.g. 10m, 2h, 1d)').setRequired(true))
        .addStringOption((o) => o.setName('reason').setDescription('Reason')),
    async execute(interaction) {
        if (!isStaff(interaction.member, loadConfig())) return denyStaff(interaction);
        const user = interaction.options.getUser('user', true);
        const durationStr = interaction.options.getString('duration', true);
        const reason = interaction.options.getString('reason') || 'No reason provided.';
        const ms = parseDuration(durationStr);
        if (!ms || ms > 28 * 24 * 60 * 60 * 1000) {
            return interaction.reply({ content: '❌ Invalid duration (max 28d). Example: `10m`, `1h`, `2d`.', flags: MessageFlags.Ephemeral });
        }
        const member = await interaction.guild.members.fetch(user.id).catch(() => null);
        if (!member || !member.moderatable) {
            return interaction.reply({ content: '❌ I cannot timeout that member.', flags: MessageFlags.Ephemeral });
        }
        await member.timeout(ms, reason);
        const entry = automod.createCase({
            action: 'timeout',
            targetId: user.id,
            targetTag: user.tag,
            moderatorId: interaction.user.id,
            moderatorTag: interaction.user.tag,
            reason,
            extra: { duration: durationStr },
        });
        await automod.logModAction(interaction.guild, entry);
        return interaction.reply({ content: `🔇 Timed out **${user.tag}** for **${durationStr}** (Case #${entry.id}).` });
    },
};

const untimeoutCmd = {
    data: new SlashCommandBuilder()
        .setName('untimeout')
        .setDescription('Remove timeout from a member')
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
        .addUserOption((o) => o.setName('user').setDescription('Member').setRequired(true))
        .addStringOption((o) => o.setName('reason').setDescription('Reason')),
    async execute(interaction) {
        if (!isStaff(interaction.member, loadConfig())) return denyStaff(interaction);
        const user = interaction.options.getUser('user', true);
        const reason = interaction.options.getString('reason') || 'No reason provided.';
        const member = await interaction.guild.members.fetch(user.id).catch(() => null);
        if (!member || !member.moderatable) {
            return interaction.reply({ content: '❌ I cannot modify that member.', flags: MessageFlags.Ephemeral });
        }
        await member.timeout(null, reason);
        const entry = automod.createCase({
            action: 'untimeout',
            targetId: user.id,
            targetTag: user.tag,
            moderatorId: interaction.user.id,
            moderatorTag: interaction.user.tag,
            reason,
        });
        await automod.logModAction(interaction.guild, entry);
        return interaction.reply({ content: `🔊 Removed timeout for **${user.tag}** (Case #${entry.id}).` });
    },
};

const kickCmd = {
    data: new SlashCommandBuilder()
        .setName('kick')
        .setDescription('Kick a member from the server')
        .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
        .addUserOption((o) => o.setName('user').setDescription('Member to kick').setRequired(true))
        .addStringOption((o) => o.setName('reason').setDescription('Reason')),
    async execute(interaction) {
        if (!isStaff(interaction.member, loadConfig())) return denyStaff(interaction);
        const user = interaction.options.getUser('user', true);
        const reason = interaction.options.getString('reason') || 'No reason provided.';
        const member = await interaction.guild.members.fetch(user.id).catch(() => null);
        if (!member || !member.kickable) {
            return interaction.reply({ content: '❌ I cannot kick that member.', flags: MessageFlags.Ephemeral });
        }
        await user.send(`👢 You were kicked from **${interaction.guild.name}**.\n**Reason:** ${reason}`).catch(() => null);
        await member.kick(reason);
        const entry = automod.createCase({
            action: 'kick',
            targetId: user.id,
            targetTag: user.tag,
            moderatorId: interaction.user.id,
            moderatorTag: interaction.user.tag,
            reason,
        });
        await automod.logModAction(interaction.guild, entry);
        return interaction.reply({ content: `👢 Kicked **${user.tag}** (Case #${entry.id}).` });
    },
};

const banCmd = {
    data: new SlashCommandBuilder()
        .setName('ban')
        .setDescription('Ban a member from the server')
        .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
        .addUserOption((o) => o.setName('user').setDescription('Member to ban').setRequired(true))
        .addStringOption((o) => o.setName('reason').setDescription('Reason'))
        .addIntegerOption((o) =>
            o.setName('delete_days').setDescription('Days of messages to delete (0-7)').setMinValue(0).setMaxValue(7)
        ),
    async execute(interaction) {
        if (!isStaff(interaction.member, loadConfig())) return denyStaff(interaction);
        const user = interaction.options.getUser('user', true);
        const reason = interaction.options.getString('reason') || 'No reason provided.';
        const deleteDays = interaction.options.getInteger('delete_days') ?? 0;
        const member = await interaction.guild.members.fetch(user.id).catch(() => null);
        if (member && !member.bannable) {
            return interaction.reply({ content: '❌ I cannot ban that member.', flags: MessageFlags.Ephemeral });
        }
        await user.send(`🔨 You were banned from **${interaction.guild.name}**.\n**Reason:** ${reason}`).catch(() => null);
        await interaction.guild.members.ban(user.id, {
            reason,
            deleteMessageSeconds: deleteDays * 86400,
        });
        const entry = automod.createCase({
            action: 'ban',
            targetId: user.id,
            targetTag: user.tag,
            moderatorId: interaction.user.id,
            moderatorTag: interaction.user.tag,
            reason,
        });
        await automod.logModAction(interaction.guild, entry);
        return interaction.reply({ content: `🔨 Banned **${user.tag}** (Case #${entry.id}).` });
    },
};

const unbanCmd = {
    data: new SlashCommandBuilder()
        .setName('unban')
        .setDescription('Unban a user by ID')
        .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
        .addStringOption((o) => o.setName('uid').setDescription('Discord User ID').setRequired(true))
        .addStringOption((o) => o.setName('reason').setDescription('Reason')),
    async execute(interaction) {
        if (!isStaff(interaction.member, loadConfig())) return denyStaff(interaction);
        const uid = interaction.options.getString('uid', true).trim();
        const reason = interaction.options.getString('reason') || 'No reason provided.';
        await interaction.guild.members.unban(uid, reason).catch((err) => {
            throw new Error(`Could not unban \`${uid}\`: ${err.message}`);
        });
        const entry = automod.createCase({
            action: 'unban',
            targetId: uid,
            targetTag: uid,
            moderatorId: interaction.user.id,
            moderatorTag: interaction.user.tag,
            reason,
        });
        await automod.logModAction(interaction.guild, entry);
        return interaction.reply({ content: `✅ Unbanned \`${uid}\` (Case #${entry.id}).` });
    },
};

const purgeCmd = {
    data: new SlashCommandBuilder()
        .setName('purge')
        .setDescription('Bulk delete recent messages in this channel')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .addIntegerOption((o) =>
            o.setName('amount').setDescription('Number of messages to delete (1-100)').setMinValue(1).setMaxValue(100).setRequired(true)
        ),
    async execute(interaction) {
        if (!isStaff(interaction.member, loadConfig())) return denyStaff(interaction);
        const amount = interaction.options.getInteger('amount', true);
        const deleted = await interaction.channel.bulkDelete(amount, true);
        const entry = automod.createCase({
            action: 'purge',
            targetId: interaction.channel.id,
            targetTag: `#${interaction.channel.name}`,
            moderatorId: interaction.user.id,
            moderatorTag: interaction.user.tag,
            reason: `Deleted ${deleted.size} message(s)`,
            extra: { channelName: `#${interaction.channel.name}` },
        });
        await automod.logModAction(interaction.guild, entry);
        return interaction.reply({ content: `🧹 Deleted **${deleted.size}** message(s).`, flags: MessageFlags.Ephemeral });
    },
};

const slowmodeCmd = {
    data: new SlashCommandBuilder()
        .setName('slowmode')
        .setDescription('Set slowmode for the current channel')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
        .addIntegerOption((o) =>
            o.setName('seconds').setDescription('Seconds between messages (0 to disable)').setMinValue(0).setMaxValue(21600).setRequired(true)
        ),
    async execute(interaction) {
        if (!isStaff(interaction.member, loadConfig())) return denyStaff(interaction);
        const seconds = interaction.options.getInteger('seconds', true);
        await interaction.channel.setRateLimitPerUser(seconds);
        return interaction.reply({
            content: seconds === 0 ? '✅ Slowmode disabled.' : `🐢 Slowmode set to **${seconds}s**.`,
        });
    },
};

const caseCmd = {
    data: new SlashCommandBuilder()
        .setName('case')
        .setDescription('Look up a moderation case by ID')
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
        .addIntegerOption((o) => o.setName('id').setDescription('Case ID').setRequired(true)),
    async execute(interaction) {
        if (!isStaff(interaction.member, loadConfig())) return denyStaff(interaction);
        const id = interaction.options.getInteger('id', true);
        const entry = automod.getCase(id);
        if (!entry) return interaction.reply({ content: `❌ Case #${id} not found.`, flags: MessageFlags.Ephemeral });
        const embed = new EmbedBuilder()
            .setTitle(`Case #${entry.id} • ${entry.action.toUpperCase()}`)
            .setColor(0x5865f2)
            .addFields(
                { name: 'Target', value: `${entry.targetTag} (\`${entry.targetId}\`)`, inline: true },
                { name: 'Moderator', value: entry.moderatorTag, inline: true },
                { name: 'Reason', value: entry.reason }
            )
            .setTimestamp(new Date(entry.createdAt));
        return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    },
};

const automodCmd = {
    data: new SlashCommandBuilder()
        .setName('automod')
        .setDescription('Manage AutoMod settings and blocked words')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addSubcommand((s) => s.setName('status').setDescription('Show current AutoMod status'))
        .addSubcommand((s) =>
            s
                .setName('toggle')
                .setDescription('Enable or disable AutoMod')
                .addBooleanOption((o) => o.setName('enabled').setDescription('Enabled?').setRequired(true))
        )
        .addSubcommand((s) =>
            s
                .setName('addword')
                .setDescription('Add a word or phrase to the blocklist')
                .addStringOption((o) => o.setName('word').setDescription('Word or phrase').setRequired(true))
        )
        .addSubcommand((s) =>
            s
                .setName('removeword')
                .setDescription('Remove a word or phrase from the blocklist')
                .addStringOption((o) => o.setName('word').setDescription('Word or phrase').setRequired(true))
        ),
    async execute(interaction) {
        if (!isAdmin(interaction.member, loadConfig())) {
            return interaction.reply({ content: '❌ Admin permissions required.', flags: MessageFlags.Ephemeral });
        }
        const sub = interaction.options.getSubcommand();
        if (sub === 'toggle') {
            const enabled = interaction.options.getBoolean('enabled', true);
            automod.setAutomodEnabled(enabled);
            return interaction.reply({
                content: `✅ AutoMod is now **${enabled ? 'ENABLED' : 'DISABLED'}**.`,
                flags: MessageFlags.Ephemeral,
            });
        }
        if (sub === 'addword') {
            const word = interaction.options.getString('word', true);
            automod.addBannedWord(word);
            return interaction.reply({ content: `✅ Added \`${word}\` to the AutoMod blocklist.`, flags: MessageFlags.Ephemeral });
        }
        if (sub === 'removeword') {
            const word = interaction.options.getString('word', true);
            automod.removeBannedWord(word);
            return interaction.reply({ content: `✅ Removed \`${word}\` from the AutoMod blocklist.`, flags: MessageFlags.Ephemeral });
        }
        const state = automod.getAutomodState();
        return interaction.reply({
            content: `🛡️ AutoMod: **${state.enabled ? 'ENABLED' : 'DISABLED'}**\nBlocked entries: **${state.words.length}**`,
            flags: MessageFlags.Ephemeral,
        });
    },
};

module.exports = [
    warnCmd,
    warningsCmd,
    clearWarningsCmd,
    timeoutCmd,
    untimeoutCmd,
    kickCmd,
    banCmd,
    unbanCmd,
    purgeCmd,
    slowmodeCmd,
    caseCmd,
    automodCmd,
];
