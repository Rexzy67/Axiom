const {
    ActionRowBuilder,
    EmbedBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    MessageFlags,
} = require('discord.js');
const { loadConfig, parseColor } = require('../utils/config');
const { readStore, writeStore } = require('../utils/store');
const { findConfiguredChannel, findRole } = require('../utils/resolver');
const { getLatestCommits, getCommitDetail, getRepoInfo } = require('../utils/github');

const WATCHER_STORE = 'github_watcher';
const DEFAULT_WATCHER = { lastSeenSha: null, lastCheckedAt: null };

let watcherInterval = null;

function getPresets() {
    const config = loadConfig();
    return config.announcements?.presets || {};
}

function buildAnnouncementModal(presetKey) {
    const preset = getPresets()[presetKey];
    const modal = new ModalBuilder()
        .setCustomId(`announce:modal:${presetKey}`)
        .setTitle(`New ${preset?.label || 'Announcement'}`.slice(0, 45));

    const titleInput = new TextInputBuilder()
        .setCustomId('title')
        .setLabel('Embed Title')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(256);

    const descInput = new TextInputBuilder()
        .setCustomId('description')
        .setLabel('Embed Description (supports Markdown)')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setMaxLength(4000);

    const footerInput = new TextInputBuilder()
        .setCustomId('footer')
        .setLabel('Footer (optional)')
        .setStyle(TextInputStyle.Short)
        .setRequired(false)
        .setMaxLength(256);

    const imageInput = new TextInputBuilder()
        .setCustomId('image')
        .setLabel('Image URL (optional)')
        .setStyle(TextInputStyle.Short)
        .setRequired(false)
        .setMaxLength(512);

    const pingInput = new TextInputBuilder()
        .setCustomId('ping')
        .setLabel('Ping (optional)')
        .setPlaceholder('everyone, here, role, or leave blank')
        .setStyle(TextInputStyle.Short)
        .setRequired(false)
        .setMaxLength(32);

    modal.addComponents(
        new ActionRowBuilder().addComponents(titleInput),
        new ActionRowBuilder().addComponents(descInput),
        new ActionRowBuilder().addComponents(footerInput),
        new ActionRowBuilder().addComponents(imageInput),
        new ActionRowBuilder().addComponents(pingInput)
    );

    return modal;
}

async function postPresetEmbed(guild, presetKey, { title, description, footer = '', image = '', url = '', fields = [], ping = '' }) {
    const config = loadConfig();
    const preset = getPresets()[presetKey];
    if (!preset) {
        return { ok: false, reason: `Unknown announcement preset: ${presetKey}` };
    }

    const channel = findConfiguredChannel(guild, config, preset.channelKey);
    if (!channel || !channel.isTextBased()) {
        return {
            ok: false,
            reason: `Could not find channel for **${preset.label}** (configured as \`${config.channels?.[preset.channelKey]}\`).`,
        };
    }

    const embed = new EmbedBuilder()
        .setColor(parseColor(preset.color))
        .setAuthor({ name: preset.author || `TaCL • ${preset.label}` })
        .setTitle(title)
        .setDescription(description)
        .setTimestamp();

    if (url && /^https?:\/\//i.test(url)) embed.setURL(url);
    if (footer) embed.setFooter({ text: footer });
    if (image && /^https?:\/\//i.test(image)) embed.setImage(image);
    if (Array.isArray(fields) && fields.length > 0) embed.addFields(fields);

    let content = undefined;
    let allowedMentions = { parse: [] };
    const pingLower = String(ping || '').trim().toLowerCase();
    if (pingLower === 'everyone') {
        content = '@everyone';
        allowedMentions = { parse: ['everyone'] };
    } else if (pingLower === 'here') {
        content = '@here';
        allowedMentions = { parse: ['everyone'] };
    } else if (pingLower && preset.pingRoleName) {
        const target = String(preset.pingRoleName).trim();
        let role = findRole(guild, target);
        if (!role && /^\d{17,20}$/.test(target)) {
            role = await guild.roles.fetch(target).catch(() => null);
        }
        const roleId = role?.id || (/^\d{17,20}$/.test(target) ? target : null);
        if (roleId) {
            content = `<@&${roleId}>`;
            allowedMentions = { roles: [roleId] };
        }
    }

    const sent = await channel.send({ content, embeds: [embed], allowedMentions });
    return { ok: true, channel, message: sent };
}

async function handleModal(interaction) {
    if (!interaction.customId.startsWith('announce:modal:')) return;
    const presetKey = interaction.customId.split(':')[2];
    const title = interaction.fields.getTextInputValue('title').trim();
    const description = interaction.fields.getTextInputValue('description').trim();
    const footer = interaction.fields.getTextInputValue('footer').trim();
    const image = interaction.fields.getTextInputValue('image').trim();
    const ping = interaction.fields.getTextInputValue('ping').trim();

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const res = await postPresetEmbed(interaction.guild, presetKey, {
        title,
        description,
        footer: footer || `Posted by ${interaction.user.tag}`,
        image,
        ping,
    });

    if (!res.ok) {
        return interaction.editReply({ content: `❌ ${res.reason}` });
    }

    return interaction.editReply({
        content: `✅ Announcement posted in ${res.channel}! ([Jump to message](${res.message.url}))`,
    });
}

function classifyCommit(files, message) {
    const paths = (files || []).map((f) => f.filename || '');
    const msgLower = String(message || '').toLowerCase();

    // Avoid duplicating posts created directly by the bot's own approval flow
    if (msgLower.startsWith('[tacl-bot]')) {
        return [];
    }

    const targets = new Set();
    const hasSiteChange = paths.some(
        (p) =>
            p === 'index.html' ||
            p.startsWith('css/') ||
            p.startsWith('js/') ||
            p.startsWith('assets/')
    );
    const hasListChange = paths.some((p) => p === 'data/_list.json');
    const hasLevelJsonChange = paths.some(
        (p) => p.startsWith('data/') && p.endsWith('.json') && !p.startsWith('data/_')
    );

    if (hasSiteChange) targets.add('site-changes');
    if (hasListChange) targets.add('list-updates');
    if (hasLevelJsonChange && !hasListChange) {
        // Check if patch mentions "records" -> approved-records, otherwise list-updates
        const looksLikeRecord = (files || []).some(
            (f) =>
                f.filename?.startsWith('data/') &&
                f.patch &&
                /"user"\s*:|"percent"\s*:/.test(f.patch)
        );
        if (looksLikeRecord) targets.add('approved-records');
        else targets.add('list-updates');
    }

    return [...targets];
}

async function pollGithubCommits(client) {
    const config = loadConfig();
    if (!config.github?.enableRepoWatcher) return;

    const guild = client.guilds.cache.get(process.env.GUILD_ID) || client.guilds.cache.first();
    if (!guild) return;

    try {
        const commits = await getLatestCommits(10);
        if (!Array.isArray(commits) || commits.length === 0) return;

        const state = readStore(WATCHER_STORE, DEFAULT_WATCHER);
        const newestSha = commits[0].sha;

        // First run: baseline only so we don't spam old commits
        if (!state.lastSeenSha) {
            writeStore(WATCHER_STORE, {
                lastSeenSha: newestSha,
                lastCheckedAt: new Date().toISOString(),
            });
            console.log(`[github-watcher] Initialized baseline at ${newestSha.slice(0, 7)}`);
            return;
        }

        if (state.lastSeenSha === newestSha) return;

        const unseen = [];
        for (const c of commits) {
            if (c.sha === state.lastSeenSha) break;
            unseen.push(c);
        }

        // Process oldest -> newest
        unseen.reverse();

        const { owner, repo } = getRepoInfo();
        for (const commit of unseen) {
            const detail = await getCommitDetail(commit.sha).catch(() => null);
            const message = commit.commit?.message || 'Repository updated';
            const [headline, ...rest] = message.split('\n');
            const author = commit.commit?.author?.name || commit.author?.login || 'GitHub';
            const files = detail?.files || [];
            const presets = classifyCommit(files, message);

            const fileList = files
                .slice(0, 8)
                .map((f) => `• \`${f.filename}\``)
                .join('\n');
            const moreCount = files.length > 8 ? `\n…and ${files.length - 8} more` : '';

            for (const presetKey of presets) {
                await postPresetEmbed(guild, presetKey, {
                    title: headline.slice(0, 200),
                    url: commit.html_url,
                    description: [
                        rest.join('\n').trim(),
                        fileList ? `**Changed files:**\n${fileList}${moreCount}` : '',
                    ]
                        .filter(Boolean)
                        .join('\n\n')
                        .slice(0, 3900) || `Commit pushed to \`${owner}/${repo}\`.`,
                    footer: `${author} • ${commit.sha.slice(0, 7)}`,
                }).catch((err) => {
                    console.error(`[github-watcher] Failed to post ${presetKey}:`, err.message);
                });
            }
        }

        writeStore(WATCHER_STORE, {
            lastSeenSha: newestSha,
            lastCheckedAt: new Date().toISOString(),
        });
    } catch (err) {
        console.error('[github-watcher] Poll error:', err.message);
    }
}

function startRepoWatcher(client) {
    const config = loadConfig();
    if (!config.github?.enableRepoWatcher) return;
    const minutes = Math.max(1, Number(config.github?.pollIntervalMinutes) || 5);
    if (watcherInterval) clearInterval(watcherInterval);

    // Initial baseline/check after 10 seconds
    setTimeout(() => pollGithubCommits(client), 10_000);
    watcherInterval = setInterval(() => pollGithubCommits(client), minutes * 60 * 1000);
    console.log(`[github-watcher] Watching ${config.github.owner}/${config.github.repo} every ${minutes}m`);
}

function stopRepoWatcher() {
    if (watcherInterval) {
        clearInterval(watcherInterval);
        watcherInterval = null;
    }
}

module.exports = {
    getPresets,
    buildAnnouncementModal,
    postPresetEmbed,
    handleModal,
    startRepoWatcher,
    stopRepoWatcher,
    pollGithubCommits,
};
