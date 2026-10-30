/**
 * Discord Server Builder Bot - Moderation & Staff Activity Log Service
 * Mencatat seluruh tindakan moderasi dan aktivitas administratif staf secara otomatis ke #moderation-logs.
 */

const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const logger = require('../utils/logger');

const DEFAULT_LOG_COLOR = 0x5865F2; // Blurple
const SUCCESS_COLOR = 0x57F287;     // Hijau
const WARNING_COLOR = 0xFEE75C;     // Kuning
const DANGER_COLOR = 0xED4245;      // Merah

/**
 * Mencari channel moderation-logs di cache guild
 * @param {import('discord.js').Guild} guild 
 * @returns {import('discord.js').TextChannel|null}
 */
function resolveModLogChannel(guild) {
  if (!guild || !guild.channels || !guild.channels.cache) return null;

  const channelList = typeof guild.channels.cache.find === 'function'
    ? guild.channels.cache
    : Array.from(guild.channels.cache.values ? guild.channels.cache.values() : guild.channels.cache);

  const matcher = c =>
    c &&
    (typeof c.isTextBased === 'function' ? c.isTextBased() : true) &&
    typeof c.name === 'string' &&
    (
      c.name.toLowerCase() === 'moderation-logs' ||
      c.name.toLowerCase().includes('moderation-log') ||
      c.name.toLowerCase().includes('mod-log')
    );

  return (typeof channelList.find === 'function' ? channelList.find(matcher) : null) || null;
}

/**
 * Memastikan channel #moderation-logs memiliki pesan header pengantar jika masih kosong
 * @param {import('discord.js').Guild} guild 
 * @returns {Promise<boolean>}
 */
async function ensureModLogHeader(guild) {
  const channel = resolveModLogChannel(guild);
  if (!channel) return false;

  try {
    // Periksa apakah bot memiliki izin membaca riwayat dan mengirim pesan
    const me = guild.members.me;
    if (me) {
      const perms = channel.permissionsFor(me);
      if (!perms.has(PermissionFlagsBits.SendMessages) || !perms.has(PermissionFlagsBits.ReadMessageHistory)) {
        return false;
      }
    }

    // Periksa pesan sebelumnya (jika channel benar-benar kosong)
    const existingMessages = await channel.messages.fetch({ limit: 1 }).catch(() => null);
    if (!existingMessages || existingMessages.size === 0) {
      const headerEmbed = new EmbedBuilder()
        .setColor(DEFAULT_LOG_COLOR)
        .setTitle('🛡️ Pusat Log Moderasi & Rekam Jejak Aktivitas Staf')
        .setDescription(
          'Channel privat ini aktif dan digunakan untuk mencatat seluruh aktivitas staf dan tindakan moderasi secara otomatis.\n\n' +
          '**Aktivitas yang dicatat meliputi:**\n' +
          '• 🕌 **Prayer Reminder**: Pengaturan jadwal sholat, pergantian kota/daerah, dan status pengingat otomatis.\n' +
          '• 👢 **Moderasi**: Tindakan kick, sanksi, dan penegakan aturan terhadap anggota.\n' +
          '• 🎭 **Role Gate & Onboarding**: Penguncian kategori, pembaruan panel aturan, dan role gender.\n' +
          '• 📊 **Statistik Server**: Konfigurasi dan pembaruan channel counter dinamis.\n' +
          '• 🏗️ **Server Builder**: Rekonsiliasi template server dan pembersihan channel.\n' +
          '• 💾 **Backup & Restore**: Pembuatan snapshot cadangan dan pemulihan struktur server.\n\n' +
          'ℹ️ *Setiap tindakan oleh Administrator atau Moderator akan otomatis tercatat di bawah ini beserta pelaksana dan detail perubahannya.*'
        )
        .setFooter({ text: 'Sistem Pencatatan Log Otomatis • Discord Server Builder' })
        .setTimestamp();

      await channel.send({ embeds: [headerEmbed] });
      logger.info(`[ModLog] Header panduan berhasil dipasang di channel #${channel.name} (${guild.name})`);
      return true;
    }
  } catch (err) {
    logger.debug(`[ModLog] Tidak dapat mengirim header di #${channel.name}: ${err.message}`);
  }

  return false;
}

/**
 * Mencatat rekam jejak aktivitas staf/admin ke channel #moderation-logs
 * @param {import('discord.js').Guild} guild 
 * @param {object} options 
 * @param {import('discord.js').GuildMember|import('discord.js').User} options.executor User/Member yang menjalankan aksi
 * @param {string} options.action Nama aksi (misal: "Pengaturan Jadwal Sholat")
 * @param {string} options.description Deskripsi ringkas aktivitas
 * @param {string} [options.category="🛡️ Aktivitas Staf"] Kategori aksi
 * @param {number} [options.color] Warna embed
 * @param {Array<{name: string, value: string, inline?: boolean}>} [options.fields=[]] Data field tambahan
 * @returns {Promise<{ logged: boolean, channelId?: string, error?: string }>}
 */
async function logStaffActivity(guild, {
  executor,
  action,
  description,
  category = '🛡️ Aktivitas Staf',
  color = DEFAULT_LOG_COLOR,
  fields = []
}) {
  if (!guild) return { logged: false, error: 'Guild tidak valid' };

  const channel = resolveModLogChannel(guild);
  if (!channel) {
    logger.debug(`[ModLog] Channel #moderation-logs tidak ditemukan di guild "${guild.name}"`);
    return { logged: false, error: 'Channel #moderation-logs tidak ditemukan' };
  }

  try {
    // Pasang header jika channel masih kosong
    await ensureModLogHeader(guild);

    const executorUser = executor?.user || executor;
    const executorTag = executorUser?.tag || executorUser?.username || 'Sistem / Staf';
    const executorId = executorUser?.id || 'N/A';
    const avatarUrl = typeof executorUser?.displayAvatarURL === 'function'
      ? executorUser.displayAvatarURL({ dynamic: true })
      : null;

    const logEmbed = new EmbedBuilder()
      .setColor(color)
      .setTitle(`${category}: ${action}`)
      .setDescription(description || 'Aktivitas staf berhasil dieksekusi.')
      .setThumbnail(avatarUrl)
      .addFields(
        {
          name: '🛡️ Pelaksana / Staf',
          value: executorId !== 'N/A' ? `<@${executorId}> (\`${executorTag}\`)` : `\`${executorTag}\``,
          inline: true
        },
        ...fields
      )
      .setFooter({ text: `ID Staf: ${executorId} • Waktu Tindakan` })
      .setTimestamp();

    await channel.send({ embeds: [logEmbed] });
    logger.info(`[ModLog] Aktivitas "${action}" oleh ${executorTag} berhasil dicatat di #${channel.name}`);
    return { logged: true, channelId: channel.id };
  } catch (err) {
    logger.warn(`[ModLog] Gagal mengirim log aktivitas ke #${channel.name}: ${err.message}`);
    return { logged: false, error: err.message };
  }
}

module.exports = {
  resolveModLogChannel,
  ensureModLogHeader,
  logStaffActivity,
  DEFAULT_LOG_COLOR,
  SUCCESS_COLOR,
  WARNING_COLOR,
  DANGER_COLOR,
  LogColors: {
    DEFAULT: DEFAULT_LOG_COLOR,
    SUCCESS: SUCCESS_COLOR,
    WARNING: WARNING_COLOR,
    DANGER: DANGER_COLOR
  }
};
