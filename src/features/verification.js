const crypto = require('crypto');
const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    MessageFlags,
} = require('discord.js');
const { loadConfig } = require('../utils/config');
const { readStore, updateStore } = require('../utils/store');
const { findConfiguredChannel, findRole } = require('../utils/resolver');

// In-memory captcha challenges: userId -> { code, expiresAt }
const activeCaptchas = new Map();

const STORE_NAME = 'verification';
const DEFAULT_STORE = { pending: {} };

function generateCode(length = 6) {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = crypto.randomBytes(length);
    let out = '';
    for (let i = 0; i < length; i++) {
        out += alphabet[bytes[i] % alphabet.length];
    }
    return out;
}

function buildPanelMessage() {
    const config = loadConfig();
    const minDays = config.verification?.minAccountAgeDays ?? 14;
    const embed = new EmbedBuilder()
        .setTitle('✅ TaCL Server Verification')
        .setColor(0x22c55e)
        .setDescription(
            [
                'Welcome to **The Awesome Challenge List**!',
                'Click **Start Verification** below to complete our quick 3-step verification:',
                '',
                '**1.** Complete a simple captcha challenge',
                '**2.** Accept the server rules',
                `**3.** Automatic account age check (minimum **${minDays} days**; newer accounts are sent to the server owner for manual approval)`,
            ].join('\n')
        )
        .setFooter({ text: 'TaCL Verification System' });

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('verify:start')
            .setLabel('Start Verification')
            .setEmoji('✅')
            .setStyle(ButtonStyle.Success)
    );

    return { embeds: [embed], components: [row] };
}

async function grantVerification(guild, userId, approvedBy = null) {
    const config = loadConfig();
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member) {
        return { ok: false, reason: 'Member is no longer in the server.' };
    }

    const verifiedRole = findRole(guild, config.roles?.verified);
    const unverifiedRole = findRole(guild, config.roles?.unverified);

    if (verifiedRole) {
        await member.roles.add(verifiedRole).catch((err) => {
            console.error('[verify] Failed to add verified role:', err.message);
        });
    }
    if (unverifiedRole && member.roles.cache.has(unverifiedRole.id)) {
        await member.roles.remove(unverifiedRole).catch((err) => {
            console.error('[verify] Failed to remove unverified role:', err.message);
        });
    }

    updateStore(STORE_NAME, DEFAULT_STORE, (data) => {
        delete data.pending[userId];
    });

    // DM user
    await member.user
        .send({
            embeds: [
                new EmbedBuilder()
                    .setTitle('✅ You have been verified!')
                    .setColor(0x22c55e)
                    .setDescription(
                        approvedBy
                            ? `Welcome to **${guild.name}**! Your account was manually approved by **${approvedBy}**. You now have access to the server.`
                            : `Welcome to **${guild.name}**! You passed verification and now have access to the server.`
                    )
                    .setTimestamp(),
            ],
        })
        .catch(() => null);

    // Log
    const logChannel = findConfiguredChannel(guild, config, 'logs');
    if (logChannel && logChannel.isTextBased()) {
        const logEmbed = new EmbedBuilder()
            .setTitle('✅ Member Verified')
            .setColor(0x22c55e)
            .addFields(
                { name: 'User', value: `${member.user.tag} (\`${member.id}\`)`, inline: true },
                { name: 'Method', value: approvedBy ? `Manual (${approvedBy})` : 'Automatic (3-step)', inline: true }
            )
            .setTimestamp();
        await logChannel.send({ embeds: [logEmbed] }).catch(() => null);
    }

    return { ok: true, member };
}

async function denyPendingVerification(guild, userId, deniedBy, reason = 'Did not meet verification requirements.') {
    updateStore(STORE_NAME, DEFAULT_STORE, (data) => {
        delete data.pending[userId];
    });

    const member = await guild.members.fetch(userId).catch(() => null);
    if (member) {
        await member.user
            .send({
                embeds: [
                    new EmbedBuilder()
                        .setTitle('❌ Verification Request Denied')
                        .setColor(0xef4444)
                        .setDescription(`Your manual verification request for **${guild.name}** was denied.`)
                        .addFields({ name: 'Reason', value: reason })
                        .setTimestamp(),
                ],
            })
            .catch(() => null);
    }

    const config = loadConfig();
    const logChannel = findConfiguredChannel(guild, config, 'logs');
    if (logChannel && logChannel.isTextBased()) {
        await logChannel
            .send({
                embeds: [
                    new EmbedBuilder()
                        .setTitle('❌ Manual Verification Denied')
                        .setColor(0xef4444)
                        .addFields(
                            { name: 'User ID', value: `\`${userId}\``, inline: true },
                            { name: 'Denied By', value: deniedBy, inline: true },
                            { name: 'Reason', value: reason }
                        )
                        .setTimestamp(),
                ],
            })
            .catch(() => null);
    }

    return { ok: true };
}

function getPendingList() {
    const store = readStore(STORE_NAME, DEFAULT_STORE);
    return store.pending || {};
}

async function handleButton(interaction) {
    const config = loadConfig();
    const { customId, user, guild } = interaction;

    if (customId === 'verify:start') {
        const verifiedRole = findRole(guild, config.roles?.verified);
        if (verifiedRole && interaction.member.roles.cache.has(verifiedRole.id)) {
            return interaction.reply({
                content: '✅ You are already verified!',
                flags: MessageFlags.Ephemeral,
            });
        }

        const code = generateCode(config.verification?.captchaLength || 6);
        const timeoutMs = (config.verification?.captchaTimeoutSeconds || 300) * 1000;
        activeCaptchas.set(user.id, { code, expiresAt: Date.now() + timeoutMs });

        const spacedCode = code.split('').join(' ');
        const embed = new EmbedBuilder()
            .setTitle('Step 1 of 3 — Captcha Verification')
            .setColor(0x5865f2)
            .setDescription(
                [
                    'Type the code below (ignoring spaces) after clicking **Enter Code**:',
                    '',
                    `\`\`\`\n${spacedCode}\n\`\`\``,
                ].join('\n')
            )
            .setFooter({ text: 'This code expires in 5 minutes.' });

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('verify:captcha_open')
                .setLabel('Enter Code')
                .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
                .setCustomId('verify:start')
                .setLabel('New Code')
                .setStyle(ButtonStyle.Secondary)
        );

        return interaction.reply({ embeds: [embed], components: [row], flags: MessageFlags.Ephemeral });
    }

    if (customId === 'verify:captcha_open') {
        const entry = activeCaptchas.get(user.id);
        if (!entry || Date.now() > entry.expiresAt) {
            activeCaptchas.delete(user.id);
            return interaction.reply({
                content: '⏰ Your captcha expired. Click **Start Verification** to get a new code.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const modal = new ModalBuilder()
            .setCustomId('verify:captcha_modal')
            .setTitle('Step 1: Enter Captcha Code');

        const input = new TextInputBuilder()
            .setCustomId('captcha_input')
            .setLabel('Enter the code shown (not case-sensitive)')
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setMaxLength(16);

        modal.addComponents(new ActionRowBuilder().addComponents(input));
        return interaction.showModal(modal);
    }

    if (customId === 'verify:accept_rules') {
        // Step 3: Account age check
        const minDays = config.verification?.minAccountAgeDays ?? 14;
        const accountAgeMs = Date.now() - user.createdTimestamp;
        const accountAgeDays = accountAgeMs / (1000 * 60 * 60 * 24);

        if (accountAgeDays >= minDays) {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const res = await grantVerification(guild, user.id, null);
            if (!res.ok) {
                return interaction.editReply({ content: `❌ Could not verify: ${res.reason}` });
            }
            return interaction.editReply({
                content: '🎉 **Step 3 Passed!** You are now verified and have full access to the server.',
            });
        }

        // Account too new — queue for server owner manual approval
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        updateStore(STORE_NAME, DEFAULT_STORE, (data) => {
            data.pending[user.id] = {
                userId: user.id,
                tag: user.tag,
                createdAt: user.createdAt.toISOString(),
                ageDays: Number(accountAgeDays.toFixed(1)),
                requestedAt: new Date().toISOString(),
            };
        });

        const alertEmbed = new EmbedBuilder()
            .setTitle('⚠️ Manual Verification Required')
            .setColor(0xf59e0b)
            .setDescription(
                `${user} (\`${user.id}\`) completed Steps 1 & 2, but their account does not meet the minimum age requirement (**${minDays} days**).`
            )
            .addFields(
                { name: 'User', value: `${user.tag} (\`${user.id}\`)`, inline: true },
                { name: 'Account Age', value: `${accountAgeDays.toFixed(1)} days`, inline: true },
                { name: 'Account Created', value: `<t:${Math.floor(user.createdTimestamp / 1000)}:F>`, inline: false },
                { name: 'Manual Command', value: `\`/allow uid:${user.id}\` (or click a button below)`, inline: false }
            )
            .setThumbnail(user.displayAvatarURL())
            .setTimestamp();

        const alertRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(`verify:owner_approve:${user.id}`)
                .setLabel('Approve User')
                .setEmoji('✅')
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId(`verify:owner_deny:${user.id}`)
                .setLabel('Deny User')
                .setEmoji('❌')
                .setStyle(ButtonStyle.Danger)
        );

        // Notify server owner via DM
        const owner = await guild.fetchOwner().catch(() => null);
        if (owner) {
            await owner.send({ embeds: [alertEmbed], components: [alertRow] }).catch(() => null);
        }

        // Also log in logs channel
        const logChannel = findConfiguredChannel(guild, config, 'logs');
        if (logChannel && logChannel.isTextBased()) {
            await logChannel.send({
                content: owner ? `<@${owner.id}>` : undefined,
                embeds: [alertEmbed],
                components: [alertRow],
            }).catch(() => null);
        }

        return interaction.editReply({
            embeds: [
                new EmbedBuilder()
                    .setTitle('⏳ Step 3 — Manual Verification Requested')
                    .setColor(0xf59e0b)
                    .setDescription(
                        `Your account is **${accountAgeDays.toFixed(1)} days** old, which is below our **${minDays}-day** automatic verification limit.\n\nThe server owner has been notified and will review your account manually. You'll receive a **DM** once approved!`
                    ),
            ],
        });
    }

    if (customId.startsWith('verify:owner_approve:') || customId.startsWith('verify:owner_deny:')) {
        const isApprove = customId.startsWith('verify:owner_approve:');
        const targetId = customId.split(':')[2];
        const targetGuild = guild || interaction.client.guilds.cache.first();

        if (!targetGuild) {
            return interaction.reply({ content: '❌ Could not find server.', flags: MessageFlags.Ephemeral });
        }

        if (user.id !== targetGuild.ownerId) {
            return interaction.reply({
                content: '❌ Only the **server owner** can manually approve or deny verification requests.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (isApprove) {
            const res = await grantVerification(targetGuild, targetId, user.tag);
            if (!res.ok) {
                return interaction.reply({ content: `❌ ${res.reason}`, flags: MessageFlags.Ephemeral });
            }
            const disabledRow = ActionRowBuilder.from(interaction.message.components[0]);
            disabledRow.components.forEach((b) => b.setDisabled(true));
            await interaction.update({
                content: `✅ Approved by **${user.tag}** (<t:${Math.floor(Date.now() / 1000)}:R>)`,
                components: [disabledRow],
            });
            return;
        }

        await denyPendingVerification(targetGuild, targetId, user.tag);
        const disabledRow = ActionRowBuilder.from(interaction.message.components[0]);
        disabledRow.components.forEach((b) => b.setDisabled(true));
        await interaction.update({
            content: `❌ Denied by **${user.tag}** (<t:${Math.floor(Date.now() / 1000)}:R>)`,
            components: [disabledRow],
        });
    }
}

async function handleModal(interaction) {
    if (interaction.customId !== 'verify:captcha_modal') return;
    const config = loadConfig();
    const entry = activeCaptchas.get(interaction.user.id);
    if (!entry || Date.now() > entry.expiresAt) {
        activeCaptchas.delete(interaction.user.id);
        return interaction.reply({
            content: '⏰ Your captcha expired. Click **Start Verification** to try again.',
            flags: MessageFlags.Ephemeral,
        });
    }

    const answer = interaction.fields.getTextInputValue('captcha_input').replace(/\s+/g, '').toUpperCase();
    if (answer !== entry.code) {
        return interaction.reply({
            content: '❌ Incorrect captcha code. Please try again or request a new code.',
            flags: MessageFlags.Ephemeral,
        });
    }

    activeCaptchas.delete(interaction.user.id);

    const rulesChannel = findConfiguredChannel(interaction.guild, config, 'rules');
    const rulesLink = rulesChannel ? `Read the full rules in ${rulesChannel}.` : 'Please make sure to read our rules channel.';
    const rulesSummary = config.verification?.rulesSummary || 'Follow all server rules and guidelines.';

    const embed = new EmbedBuilder()
        .setTitle('Step 2 of 3 — Rule Acceptance')
        .setColor(0x38bdf8)
        .setDescription(
            [
                '✅ Captcha passed!',
                '',
                rulesSummary,
                rulesLink,
                '',
                'Click **I Accept the Rules** to continue to Step 3 (account age check).',
            ].join('\n')
        );

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('verify:accept_rules')
            .setLabel('I Accept the Rules')
            .setEmoji('📖')
            .setStyle(ButtonStyle.Success)
    );

    return interaction.reply({ embeds: [embed], components: [row], flags: MessageFlags.Ephemeral });
}

module.exports = {
    buildPanelMessage,
    grantVerification,
    denyPendingVerification,
    getPendingList,
    handleButton,
    handleModal,
};
