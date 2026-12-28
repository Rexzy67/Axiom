const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    MessageFlags,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
} = require('discord.js');
const { loadConfig } = require('../utils/config');
const { readStore, updateStore } = require('../utils/store');
const { findConfiguredChannel, normalizeName } = require('../utils/resolver');
const { isReviewer } = require('../utils/permissions');
const {
    parseRunSubmission,
    parseLevelSubmission,
    validateRunSubmission,
    validateLevelSubmission,
    parseSlug,
} = require('../utils/parsers');
const {
    findLevelInRepo,
    commitRecord,
    commitNewLevel,
    hasWriteToken,
} = require('../utils/github');
const { postPresetEmbed } = require('./announcements');

const STORE_NAME = 'submissions';
const DEFAULT_STORE = { items: {} };

function isIgnoredThread(title, config) {
    const ignored = (config.submissions?.ignoredThreadTitles || []).map((t) => t.toLowerCase());
    const tLower = String(title || '').trim().toLowerCase();
    return ignored.some((pattern) => tLower === pattern || tLower.includes(pattern));
}

function buildReviewEmbed(sub) {
    const isRun = sub.type === 'run';
    const statusColor =
        sub.status === 'accepted' ? 0x22c55e : sub.status === 'denied' ? 0xef4444 : isRun ? 0x38bdf8 : 0xa78bfa;

    const embed = new EmbedBuilder()
        .setTitle(`${isRun ? '🏁 Run' : '🏆 Level'} Submission — ${sub.parsed.levelName || sub.threadTitle}`)
        .setColor(statusColor)
        .setURL(sub.threadUrl)
        .setDescription(
            [
                `**Submission Post:** [Open Thread](${sub.threadUrl})`,
                `**Submitted by:** <@${sub.authorId}> (${sub.authorTag})`,
                sub.parsed.videoProof ? `**Video Proof:** ${sub.parsed.videoProof}` : '**Video Proof:** *Not detected*',
                sub.parsed.comments ? `**Comments:** ${sub.parsed.comments}` : null,
            ]
                .filter(Boolean)
                .join('\n')
        )
        .addFields({
            name: isRun ? 'Automated Run Checks (v1.01)' : 'Automated Level Checks (v1.1)',
            value: (sub.checks || []).join('\n').slice(0, 1024) || 'No checks available.',
        })
        .setFooter({ text: `Submission ID: ${sub.id} • Status: ${sub.status.toUpperCase()}` })
        .setTimestamp(new Date(sub.createdAt));

    if (sub.status === 'accepted') {
        embed.addFields({
            name: 'Decision',
            value: [
                `✅ **Accepted** by **${sub.reviewerTag}**`,
                sub.commitUrl ? `[View GitHub ${sub.commitMode === 'pr' ? 'PR' : 'Commit'}](${sub.commitUrl})` : null,
            ]
                .filter(Boolean)
                .join('\n'),
        });
    } else if (sub.status === 'denied') {
        embed.addFields({
            name: 'Decision',
            value: `❌ **Denied** by **${sub.reviewerTag}**\n**Reason:** ${sub.reason || 'No reason provided.'}`,
        });
    }

    return embed;
}

function buildReviewButtons(subId, disabled = false) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`sub:accept:${subId}`)
            .setLabel('Accept & Commit')
            .setEmoji('✅')
            .setStyle(ButtonStyle.Success)
            .setDisabled(disabled),
        new ButtonBuilder()
            .setCustomId(`sub:deny:${subId}`)
            .setLabel('Deny')
            .setEmoji('❌')
            .setStyle(ButtonStyle.Danger)
            .setDisabled(disabled)
    );
}

/**
 * Process a newly created forum thread (either from threadCreate or manual /submission rescan).
 */
async function processForumThread(thread, force = false) {
    const config = loadConfig();
    if (!thread.parent) return { ok: false, reason: 'No parent forum channel.' };

    const parentNorm = normalizeName(thread.parent.name);
    const runNorm = normalizeName(config.channels?.runSubmission);
    const levelNorm = normalizeName(config.channels?.levelSubmission);

    let type = null;
    if (runNorm && (parentNorm === runNorm || parentNorm.includes(runNorm))) {
        type = 'run';
    } else if (levelNorm && (parentNorm === levelNorm || parentNorm.includes(levelNorm))) {
        type = 'level';
    } else {
        return { ok: false, reason: 'Not a submission forum channel.' };
    }

    if (!force && isIgnoredThread(thread.name, config)) {
        return { ok: false, reason: 'Ignored template/guideline thread.' };
    }

    // Avoid duplicate processing
    const existingStore = readStore(STORE_NAME, DEFAULT_STORE);
    if (!force && existingStore.items[thread.id]) {
        return { ok: false, reason: 'Thread already queued for review.' };
    }

    // Starter message can take a moment to be available after threadCreate
    let starter = await thread.fetchStarterMessage().catch(() => null);
    if (!starter) {
        await new Promise((r) => setTimeout(r, 1500));
        starter = await thread.fetchStarterMessage().catch(() => null);
    }
    if (!starter) {
        return { ok: false, reason: 'Could not fetch starter message.' };
    }

    const parsed = type === 'run' ? parseRunSubmission(starter.content) : parseLevelSubmission(starter.content);

    let repoMatch = null;
    try {
        repoMatch = await findLevelInRepo({
            id: parsed.levelId,
            name: parsed.levelName,
        });
    } catch (err) {
        console.error('[submissions] Repo lookup failed:', err.message);
    }

    const checks =
        type === 'run'
            ? validateRunSubmission(parsed, repoMatch, config)
            : validateLevelSubmission(parsed, repoMatch, config);

    const reviewChannelKey = type === 'run' ? 'runReview' : 'levelReview';
    const reviewChannel = findConfiguredChannel(thread.guild, config, reviewChannelKey);
    if (!reviewChannel || !reviewChannel.isTextBased()) {
        console.warn(`[submissions] Review channel "${config.channels?.[reviewChannelKey]}" not found!`);
        return { ok: false, reason: `Review channel \`${config.channels?.[reviewChannelKey]}\` not found.` };
    }

    const sub = {
        id: thread.id,
        type,
        threadId: thread.id,
        threadTitle: thread.name,
        threadUrl: thread.url,
        authorId: starter.author.id,
        authorTag: starter.author.tag,
        authorUsername: starter.author.username,
        parsed,
        checks,
        repoSlug: repoMatch?.slug || null,
        repoRank: repoMatch?.rank || null,
        repoLevelName: repoMatch?.file?.json?.name || null,
        status: 'pending',
        reviewChannelId: reviewChannel.id,
        reviewMessageId: null,
        reviewerTag: null,
        reason: null,
        commitUrl: null,
        commitMode: null,
        createdAt: new Date().toISOString(),
    };

    const reviewMsg = await reviewChannel.send({
        embeds: [buildReviewEmbed(sub)],
        components: [buildReviewButtons(sub.id, false)],
    });
    sub.reviewMessageId = reviewMsg.id;

    updateStore(STORE_NAME, DEFAULT_STORE, (data) => {
        data.items[sub.id] = sub;
    });

    return { ok: true, sub, reviewMsg };
}

async function handleThreadCreate(thread) {
    try {
        await processForumThread(thread, false);
    } catch (err) {
        console.error('[submissions] Error handling threadCreate:', err.message);
    }
}

async function notifyThread(client, sub, text) {
    const config = loadConfig();
    const thread = await client.channels.fetch(sub.threadId).catch(() => null);
    if (!thread) return;
    if (config.submissions?.replyInThreadOnDecision) {
        await thread.send({ content: text }).catch(() => null);
    }
    if (config.submissions?.lockThreadOnDecision && typeof thread.setLocked === 'function') {
        await thread.setLocked(true).catch(() => null);
    }
}

async function updateReviewCard(client, sub) {
    const ch = await client.channels.fetch(sub.reviewChannelId).catch(() => null);
    if (!ch || !ch.isTextBased()) return;
    const msg = await ch.messages.fetch(sub.reviewMessageId).catch(() => null);
    if (!msg) return;
    await msg
        .edit({
            embeds: [buildReviewEmbed(sub)],
            components: [buildReviewButtons(sub.id, sub.status !== 'pending')],
        })
        .catch(() => null);
}

async function handleButton(interaction) {
    const config = loadConfig();
    const { customId, member } = interaction;
    if (!customId.startsWith('sub:')) return;

    if (!isReviewer(member, config)) {
        return interaction.reply({
            content: '❌ Only list reviewers / staff can accept or deny submissions.',
            flags: MessageFlags.Ephemeral,
        });
    }

    const [, action, subId] = customId.split(':');
    const store = readStore(STORE_NAME, DEFAULT_STORE);
    const sub = store.items[subId];
    if (!sub) {
        return interaction.reply({ content: '❌ Submission record not found.', flags: MessageFlags.Ephemeral });
    }
    if (sub.status !== 'pending') {
        return interaction.reply({
            content: `This submission was already **${sub.status}** by **${sub.reviewerTag}**.`,
            flags: MessageFlags.Ephemeral,
        });
    }

    if (action === 'deny') {
        const modal = new ModalBuilder()
            .setCustomId(`sub:deny_modal:${subId}`)
            .setTitle('Deny Submission');

        const reasonInput = new TextInputBuilder()
            .setCustomId('reason')
            .setLabel('Reason for denial (sent to submitter via DM)')
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true)
            .setMaxLength(1000);

        modal.addComponents(new ActionRowBuilder().addComponents(reasonInput));
        return interaction.showModal(modal);
    }

    if (action === 'accept') {
        if (!hasWriteToken()) {
            return interaction.reply({
                content: '❌ `GITHUB_TOKEN` is missing in `.env`. Add a fine-grained GitHub token with Contents Read/Write to enable auto-committing.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (sub.type === 'run') {
            const modal = new ModalBuilder()
                .setCustomId(`sub:accept_run_modal:${subId}`)
                .setTitle('Confirm Approved Run');

            modal.addComponents(
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder()
                        .setCustomId('slug')
                        .setLabel('Repo Level Slug (file in data/ without .json)')
                        .setStyle(TextInputStyle.Short)
                        .setValue(sub.repoSlug || '')
                        .setRequired(true)
                ),
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder()
                        .setCustomId('player')
                        .setLabel('Player Name (as shown on list)')
                        .setStyle(TextInputStyle.Short)
                        .setValue(sub.authorUsername || '')
                        .setRequired(true)
                ),
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder()
                        .setCustomId('percent_hz')
                        .setLabel('Percent & FPS (format: percent | hz)')
                        .setStyle(TextInputStyle.Short)
                        .setValue(`${sub.parsed.percent ?? 100} | ${sub.parsed.fps ?? 60}`)
                        .setRequired(true)
                ),
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder()
                        .setCustomId('enjoyment')
                        .setLabel('Enjoyment (1-100, optional)')
                        .setStyle(TextInputStyle.Short)
                        .setValue(sub.parsed.enjoyment?.valid ? String(sub.parsed.enjoyment.value) : '')
                        .setRequired(false)
                ),
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder()
                        .setCustomId('link')
                        .setLabel('Video Proof URL')
                        .setStyle(TextInputStyle.Short)
                        .setValue(sub.parsed.videoProof || '')
                        .setRequired(true)
                )
            );
            return interaction.showModal(modal);
        }

        // Level approval modal
        const modal = new ModalBuilder()
            .setCustomId(`sub:accept_level_modal:${subId}`)
            .setTitle('Confirm Approved Level');

        modal.addComponents(
            new ActionRowBuilder().addComponents(
                new TextInputBuilder()
                    .setCustomId('name_slug')
                    .setLabel('Level Name | File Slug (optional)')
                    .setStyle(TextInputStyle.Short)
                    .setValue(`${sub.parsed.levelName || sub.threadTitle} | ${parseSlug(sub.parsed.levelName || sub.threadTitle)}`)
                    .setRequired(true)
            ),
            new ActionRowBuilder().addComponents(
                new TextInputBuilder()
                    .setCustomId('id_rank')
                    .setLabel('Level ID | Placement Rank (1-based)')
                    .setStyle(TextInputStyle.Short)
                    .setValue(`${sub.parsed.levelId || ''} | ${sub.parsed.projectedPlacementNum || 1}`)
                    .setRequired(true)
            ),
            new ActionRowBuilder().addComponents(
                new TextInputBuilder()
                    .setCustomId('author_verifier')
                    .setLabel('Author | Verifier (comma creators after)')
                    .setStyle(TextInputStyle.Short)
                    .setValue(`${sub.authorUsername} | ${sub.authorUsername}`)
                    .setRequired(true)
            ),
            new ActionRowBuilder().addComponents(
                new TextInputBuilder()
                    .setCustomId('qualify_enjoy_pass')
                    .setLabel('Qualify% | Enjoyment | Password')
                    .setStyle(TextInputStyle.Short)
                    .setValue(`100 | ${sub.parsed.enjoyment?.valid ? sub.parsed.enjoyment.value : ''} | Uncopylocked`)
                    .setRequired(true)
            ),
            new ActionRowBuilder().addComponents(
                new TextInputBuilder()
                    .setCustomId('verification')
                    .setLabel('YouTube Verification URL')
                    .setStyle(TextInputStyle.Short)
                    .setValue(sub.parsed.videoProof || '')
                    .setRequired(true)
            )
        );
        return interaction.showModal(modal);
    }
}

async function handleModal(interaction) {
    const { customId, user, guild, client } = interaction;
    if (!customId.startsWith('sub:')) return;

    if (customId.startsWith('sub:deny_modal:')) {
        const subId = customId.split(':')[2];
        const reason = interaction.fields.getTextInputValue('reason').trim();
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        let updated = null;
        updateStore(STORE_NAME, DEFAULT_STORE, (data) => {
            const s = data.items[subId];
            if (!s) return;
            s.status = 'denied';
            s.reviewerTag = user.tag;
            s.reason = reason;
            updated = s;
        });

        if (!updated) {
            return interaction.editReply({ content: '❌ Submission not found.' });
        }

        // DM submitter
        const submitter = await client.users.fetch(updated.authorId).catch(() => null);
        if (submitter) {
            await submitter
                .send({
                    embeds: [
                        new EmbedBuilder()
                            .setTitle(`❌ Your ${updated.type === 'run' ? 'Run' : 'Level'} Submission Was Denied`)
                            .setColor(0xef4444)
                            .setDescription(`Your submission **${updated.parsed.levelName || updated.threadTitle}** in **${guild.name}** was denied.`)
                            .addFields(
                                { name: 'Reason', value: reason },
                                { name: 'Submission Thread', value: `[Open Post](${updated.threadUrl})` }
                            )
                            .setTimestamp(),
                    ],
                })
                .catch(() => null);
        }

        await updateReviewCard(client, updated);
        await notifyThread(client, updated, `❌ **Denied** by **${user.tag}**.\n**Reason:** ${reason}`);

        return interaction.editReply({ content: '✅ Submission denied and submitter has been notified via DM.' });
    }

    if (customId.startsWith('sub:accept_run_modal:')) {
        const subId = customId.split(':')[2];
        const slug = interaction.fields.getTextInputValue('slug').trim().replace(/\.json$/i, '');
        const player = interaction.fields.getTextInputValue('player').trim();
        const percentHzRaw = interaction.fields.getTextInputValue('percent_hz').trim();
        const enjoymentRaw = interaction.fields.getTextInputValue('enjoyment').trim();
        const link = interaction.fields.getTextInputValue('link').trim();

        const [percentStr, hzStr] = percentHzRaw.split('|').map((s) => s.trim());
        const percent = Number.parseFloat(percentStr);
        const hz = Number.parseFloat(hzStr);

        if (!Number.isFinite(percent) || percent <= 0 || percent > 100 || !Number.isFinite(hz) || hz <= 0) {
            return interaction.reply({
                content: '❌ Invalid `Percent | FPS` format. Example: `100 | 360`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const record = {
            user: player,
            link,
            percent: Number.isInteger(percent) ? percent : Number(percent.toFixed(1)),
            hz: Number.isInteger(hz) ? hz : Number(hz),
        };
        if (enjoymentRaw) {
            const enj = Number.parseFloat(enjoymentRaw.replace(',', '.'));
            if (Number.isFinite(enj) && enj >= 0 && enj <= 100) {
                record.enjoyment = Number(enj.toFixed(1));
            }
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const store = readStore(STORE_NAME, DEFAULT_STORE);
        const sub = store.items[subId];
        if (!sub) return interaction.editReply({ content: '❌ Submission not found.' });

        let commitResult;
        try {
            commitResult = await commitRecord({
                slug,
                record,
                commitMessage: `[tacl-bot] Add ${record.user} ${record.percent}% on ${sub.parsed.levelName || slug}`,
                prTitle: `Add record: ${record.user} ${record.percent}% on ${sub.parsed.levelName || slug}`,
                prBody: `Approved by ${user.tag}.\nSubmission thread: ${sub.threadUrl}\nProof: ${link}`,
            });
        } catch (err) {
            return interaction.editReply({ content: `❌ GitHub commit failed: \`${err.message}\`` });
        }

        let updated = null;
        updateStore(STORE_NAME, DEFAULT_STORE, (data) => {
            const s = data.items[subId];
            if (!s) return;
            s.status = 'accepted';
            s.reviewerTag = user.tag;
            s.commitUrl = commitResult.url;
            s.commitMode = commitResult.mode;
            updated = s;
        });

        // DM submitter
        const submitter = await client.users.fetch(sub.authorId).catch(() => null);
        if (submitter) {
            await submitter
                .send({
                    embeds: [
                        new EmbedBuilder()
                            .setTitle('✅ Your Run Submission Was Approved!')
                            .setColor(0x22c55e)
                            .setDescription(
                                `Congratulations! Your **${record.percent}%** record on **${sub.repoLevelName || sub.parsed.levelName || slug}** has been approved and ${commitResult.mode === 'pr' ? 'submitted as a PR to' : 'committed to'} the TaCL repository!`
                            )
                            .addFields(
                                { name: 'FPS', value: `${record.hz} FPS`, inline: true },
                                { name: 'Video', value: link, inline: true },
                                { name: 'GitHub', value: `[View ${commitResult.mode === 'pr' ? 'PR' : 'Commit'}](${commitResult.url})` }
                            )
                            .setTimestamp(),
                    ],
                })
                .catch(() => null);
        }

        // Auto-post to approved-records
        await postPresetEmbed(guild, 'approved-records', {
            title: `${record.user} — ${record.percent}% on ${sub.repoLevelName || sub.parsed.levelName || slug}`,
            url: link,
            description: `New record approved and added to the list!`,
            fields: [
                { name: 'Player', value: record.user, inline: true },
                { name: 'Progress', value: `${record.percent}%`, inline: true },
                { name: 'FPS', value: `${record.hz}`, inline: true },
                ...(record.enjoyment !== undefined
                    ? [{ name: 'Enjoyment', value: `${record.enjoyment}/100`, inline: true }]
                    : []),
                { name: 'Proof', value: `[Watch Video](${link})`, inline: true },
            ],
            footer: `Approved by ${user.tag}`,
            ping: 'role',
        }).catch((err) => console.error('[submissions] Failed to post approved-records:', err.message));

        if (updated) {
            await updateReviewCard(client, updated);
            await notifyThread(client, updated, `✅ **Accepted** by **${user.tag}** and ${commitResult.mode === 'pr' ? 'opened PR' : 'committed'}!\n${commitResult.url}`);
        }

        return interaction.editReply({
            content: `✅ Approved! ${commitResult.mode === 'pr' ? 'PR created' : 'Committed'} (${commitResult.url}), submitter DM'd, and posted in **approved-records**.`,
        });
    }

    if (customId.startsWith('sub:accept_level_modal:')) {
        const subId = customId.split(':')[2];
        const [levelName, slugRaw] = interaction.fields.getTextInputValue('name_slug').split('|').map((s) => s.trim());
        const [idStr, rankStr] = interaction.fields.getTextInputValue('id_rank').split('|').map((s) => s.trim());
        const [author, verifierRaw] = interaction.fields.getTextInputValue('author_verifier').split('|').map((s) => s.trim());
        const [qualifyStr, enjoyStr, passwordStr] = interaction.fields
            .getTextInputValue('qualify_enjoy_pass')
            .split('|')
            .map((s) => s.trim());
        const verification = interaction.fields.getTextInputValue('verification').trim();

        const levelId = Number.parseInt(idStr, 10);
        const rank = Number.parseInt(rankStr, 10) || 1;
        const slug = (slugRaw || parseSlug(levelName)).replace(/\.json$/i, '');

        if (!levelName || !Number.isFinite(levelId) || !author || !verifierRaw) {
            return interaction.reply({
                content: '❌ Please ensure Level Name, Level ID, Author, and Verifier are filled in properly.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const levelData = {
            id: levelId,
            name: levelName,
            author,
            creators: [author],
            verifier: verifierRaw,
            verification,
            percentToQualify: qualifyStr || '100',
            password: passwordStr || 'Uncopylocked',
            records: [],
        };
        if (enjoyStr) {
            const enj = Number.parseFloat(enjoyStr.replace(',', '.'));
            if (Number.isFinite(enj) && enj >= 0 && enj <= 100) {
                levelData.verifierEnjoyment = Number(enj.toFixed(1));
            }
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const store = readStore(STORE_NAME, DEFAULT_STORE);
        const sub = store.items[subId];
        if (!sub) return interaction.editReply({ content: '❌ Submission not found.' });

        let commitResult;
        try {
            commitResult = await commitNewLevel({
                slug,
                levelData,
                rank,
                commitMessage: `[tacl-bot] Place ${levelName} at #${rank}`,
                prTitle: `Add level: ${levelName} (#${rank})`,
                prBody: `Approved by ${user.tag}.\nSubmission thread: ${sub.threadUrl}\nVerification: ${verification}`,
            });
        } catch (err) {
            return interaction.editReply({ content: `❌ GitHub commit failed: \`${err.message}\`` });
        }

        let updated = null;
        updateStore(STORE_NAME, DEFAULT_STORE, (data) => {
            const s = data.items[subId];
            if (!s) return;
            s.status = 'accepted';
            s.reviewerTag = user.tag;
            s.commitUrl = commitResult.url;
            s.commitMode = commitResult.mode;
            updated = s;
        });

        // DM submitter
        const submitter = await client.users.fetch(sub.authorId).catch(() => null);
        if (submitter) {
            await submitter
                .send({
                    embeds: [
                        new EmbedBuilder()
                            .setTitle('✅ Your Level Submission Was Approved!')
                            .setColor(0x22c55e)
                            .setDescription(
                                `Congratulations! **${levelName}** has been placed at **#${commitResult.rank}** and ${commitResult.mode === 'pr' ? 'submitted as a PR to' : 'committed to'} the TaCL repository!`
                            )
                            .addFields(
                                { name: 'Level ID', value: `${levelId}`, inline: true },
                                { name: 'Placement', value: `#${commitResult.rank}`, inline: true },
                                { name: 'GitHub', value: `[View ${commitResult.mode === 'pr' ? 'PR' : 'Commit'}](${commitResult.url})` }
                            )
                            .setTimestamp(),
                    ],
                })
                .catch(() => null);
        }

        // Auto-post to reorders-and-approved
        await postPresetEmbed(guild, 'list-updates', {
            title: `🆕 New Level Placed — ${levelName} (#${commitResult.rank})`,
            url: verification,
            description: `**${levelName}** by **${author}** (verified by **${verifierRaw}**) has been placed at **#${commitResult.rank}** on the list!`,
            fields: [
                { name: 'Level ID', value: `${levelId}`, inline: true },
                { name: 'Placement', value: `#${commitResult.rank}`, inline: true },
                { name: 'Qualify %', value: `${levelData.percentToQualify}%`, inline: true },
                { name: 'Verification', value: `[Watch Video](${verification})`, inline: true },
            ],
            footer: `Approved by ${user.tag}`,
            ping: 'role',
        }).catch((err) => console.error('[submissions] Failed to post list-updates:', err.message));

        if (updated) {
            await updateReviewCard(client, updated);
            await notifyThread(client, updated, `✅ **Accepted** and placed at **#${commitResult.rank}** by **${user.tag}**!\n${commitResult.url}`);
        }

        return interaction.editReply({
            content: `✅ Level approved & placed at **#${commitResult.rank}**! ${commitResult.mode === 'pr' ? 'PR created' : 'Committed'} (${commitResult.url}), submitter DM'd, and posted in **reorders-and-approved**.`,
        });
    }
}

module.exports = {
    processForumThread,
    handleThreadCreate,
    handleButton,
    handleModal,
};
