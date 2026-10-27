/**
 * Discord Server Builder Bot - Validation Utilities
 * Validasi environment, permission pengguna, permission bot, dan kapasitas server.
 */

const { PermissionFlagsBits } = require('discord.js');

// Batas maksimum Discord API untuk satu Guild
const DISCORD_LIMITS = {
  MAX_CHANNELS: 500, // Termasuk categories, text channels, voice channels
  MAX_ROLES: 250
};

// Permission penting yang dibutuhkan bot untuk membangun server
const REQUIRED_BOT_PERMISSIONS = [
  { flag: PermissionFlagsBits.ViewChannel, name: 'ViewChannel (Lihat Channel)' },
  { flag: PermissionFlagsBits.SendMessages, name: 'SendMessages (Kirim Pesan)' },
  { flag: PermissionFlagsBits.EmbedLinks, name: 'EmbedLinks (Sematkan Link/Embed)' },
  { flag: PermissionFlagsBits.ManageChannels, name: 'ManageChannels (Kelola Channel)' },
  { flag: PermissionFlagsBits.ManageRoles, name: 'ManageRoles (Kelola Role)' }
];

/**
 * Validasi variabel lingkungan (.env)
 * @returns {{ valid: boolean, errors: string[] }}
 */
function validateEnv() {
  const errors = [];
  const token = process.env.DISCORD_TOKEN;
  const clientId = process.env.CLIENT_ID;
  const guildId = process.env.GUILD_ID;

  if (!token || token.trim() === '' || token.includes('isi_token_bot_di_sini')) {
    errors.push('DISCORD_TOKEN belum diisi dengan benar di file .env.');
  }

  if (!clientId || clientId.trim() === '' || clientId.includes('isi_application_id_di_sini')) {
    errors.push('CLIENT_ID (Application ID) belum diisi dengan benar di file .env.');
  }

  // Guild ID bersifat opsional untuk global commands tapi sangat disarankan untuk dev
  if (guildId && guildId.includes('isi_id_server_di_sini')) {
    errors.push('GUILD_ID di file .env masih berupa nilai contoh.');
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

/**
 * Validasi apakah pengguna adalah Administrator atau Owner server
 * @param {import('discord.js').GuildMember} member 
 * @param {import('discord.js').Guild} guild 
 * @returns {{ isAllowed: boolean, reason?: string }}
 */
function validateUserPermission(member, guild) {
  if (!member || !guild) {
    return { isAllowed: false, reason: 'Informasi member atau server tidak ditemukan.' };
  }

  const isOwner = guild.ownerId === member.id;
  const hasAdmin = member.permissions.has(PermissionFlagsBits.Administrator);

  if (!isOwner && !hasAdmin) {
    return {
      isAllowed: false,
      reason: 'Kamu harus memiliki hak akses **Administrator** atau merupakan **Pemilik Server (Owner)** untuk menjalankan perintah ini.'
    };
  }

  return { isAllowed: true };
}

/**
 * Validasi permission bot di server
 * @param {import('discord.js').Guild} guild 
 * @returns {{ hasAll: boolean, missing: string[] }}
 */
function validateBotPermissions(guild) {
  const botMember = guild.members.me;
  if (!botMember) {
    return { hasAll: false, missing: ['Bot member tidak ditemukan di server ini.'] };
  }

  // Jika bot punya Administrator, sudah mencakup semua permission
  if (botMember.permissions.has(PermissionFlagsBits.Administrator)) {
    return { hasAll: true, missing: [] };
  }

  const missing = [];
  for (const perm of REQUIRED_BOT_PERMISSIONS) {
    if (!botMember.permissions.has(perm.flag)) {
      missing.push(perm.name);
    }
  }

  return {
    hasAll: missing.length === 0,
    missing
  };
}

/**
 * Validasi kapasitas server Discord (batas 500 channel & 250 role)
 * @param {import('discord.js').Guild} guild 
 * @param {{ channelsCount: number, rolesCount: number }} requiredCounts 
 * @returns {{ canFit: boolean, details: { currentChannels: number, currentRoles: number, maxChannels: number, maxRoles: number }, reason?: string }}
 */
function checkServerCapacity(guild, requiredCounts = { channelsCount: 0, rolesCount: 0 }) {
  const currentChannels = guild.channels.cache.size;
  const currentRoles = guild.roles.cache.size;

  const willExceedChannels = (currentChannels + requiredCounts.channelsCount) > DISCORD_LIMITS.MAX_CHANNELS;
  const willExceedRoles = (currentRoles + requiredCounts.rolesCount) > DISCORD_LIMITS.MAX_ROLES;

  if (willExceedChannels || willExceedRoles) {
    const reasons = [];
    if (willExceedChannels) {
      reasons.push(`Jumlah channel akan melebihi batas Discord (${currentChannels} + ${requiredCounts.channelsCount} > ${DISCORD_LIMITS.MAX_CHANNELS})`);
    }
    if (willExceedRoles) {
      reasons.push(`Jumlah role akan melebihi batas Discord (${currentRoles} + ${requiredCounts.rolesCount} > ${DISCORD_LIMITS.MAX_ROLES})`);
    }
    return {
      canFit: false,
      reason: reasons.join('. '),
      details: {
        currentChannels,
        currentRoles,
        maxChannels: DISCORD_LIMITS.MAX_CHANNELS,
        maxRoles: DISCORD_LIMITS.MAX_ROLES
      }
    };
  }

  return {
    canFit: true,
    details: {
      currentChannels,
      currentRoles,
      maxChannels: DISCORD_LIMITS.MAX_CHANNELS,
      maxRoles: DISCORD_LIMITS.MAX_ROLES
    }
  };
}

/**
 * Validasi hierarki role bot terhadap role yang ingin diatur
 * @param {import('discord.js').Guild} guild 
 * @returns {{ botHighestPosition: number }}
 */
function getBotHierarchy(guild) {
  const botMember = guild.members.me;
  return {
    botHighestPosition: botMember ? botMember.roles.highest.position : 0
  };
}

module.exports = {
  DISCORD_LIMITS,
  REQUIRED_BOT_PERMISSIONS,
  validateEnv,
  validateUserPermission,
  validateBotPermissions,
  checkServerCapacity,
  getBotHierarchy
};
