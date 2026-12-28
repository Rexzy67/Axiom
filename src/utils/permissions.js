const { PermissionFlagsBits } = require('discord.js');
const { memberHasAnyRole } = require('./resolver');

function isOwner(guild, userId) {
    return Boolean(guild && userId && guild.ownerId === userId);
}

function isAdmin(member, config) {
    if (!member) return false;
    if (isOwner(member.guild, member.id)) return true;
    if (member.permissions.has(PermissionFlagsBits.Administrator)) return true;
    return memberHasAnyRole(member, config?.roles?.admin || []);
}

function isStaff(member, config) {
    if (!member) return false;
    if (isAdmin(member, config)) return true;
    if (
        member.permissions.has(PermissionFlagsBits.ModerateMembers) ||
        member.permissions.has(PermissionFlagsBits.ManageMessages) ||
        member.permissions.has(PermissionFlagsBits.KickMembers) ||
        member.permissions.has(PermissionFlagsBits.BanMembers)
    ) {
        return true;
    }
    return memberHasAnyRole(member, config?.roles?.staff || []);
}

function isReviewer(member, config) {
    if (!member) return false;
    if (isAdmin(member, config)) return true;
    return memberHasAnyRole(member, config?.roles?.reviewers || config?.roles?.staff || []);
}

module.exports = {
    isOwner,
    isAdmin,
    isStaff,
    isReviewer,
};
