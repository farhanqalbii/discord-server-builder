/**
 * Discord Server Builder Bot - /report Command
 * Sistem pelaporan anggota untuk seluruh member dengan validasi input, nomor referensi unik,
 * proteksi cooldown anti-spam, dan penerusan rahasia ke channel privat #reports.
 */

const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const { AccessLevel, CommandCategory } = require('../utils/rbac');
const { getReportConfig } = require('../services/reportConfig');
const { logStaffActivity, DANGER_COLOR } = require('../services/modLogService');
const logger = require('../utils/logger');

// Map cooldown in-memory per user ID (60 detik)
const userCooldowns = new Map();
const COOLDOWN_SECONDS = 60;

/**
 * Validasi dan sanitasi URL bukti
 * @param {string} rawUrl
 * @returns {{ isValid: boolean, error?: string }}
 */
function validateEvidenceUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return { isValid: true };
  const trimmed = rawUrl.trim();
  if (trimmed.length > 500) {
    return { isValid: false, error: 'Tautan bukti terlalu panjang (maksimal 500 karakter).' };
  }
  if (/[\r\n;&|`$<>]/.test(trimmed)) {
    return { isValid: false, error: 'Tautan bukti memuat karakter ilegal atau tidak aman.' };
  }
  try {
    const parsed = new URL(trimmed);
    if (!['http:', 'https:'].includes(parsed.protocol.toLowerCase())) {
      return { isValid: false, error: 'Tautan bukti wajib menggunakan protokol `http://` atau `https://`.' };
    }
    return { isValid: true };
  } catch {
    return { isValid: false, error: 'Format tautan bukti tidak valid. Pastikan menyertakan `http://` atau `https://`.' };
  }
}

/**
 * Mencari channel penerima laporan yang valid
 * @param {import('discord.js').Guild} guild
 * @returns {import('discord.js').TextChannel|null}
 */
function resolveReportDestination(guild) {
  if (!guild || !guild.channels || !guild.channels.cache) return null;

  // 1. Periksa konfigurasi runtime
  const config = getReportConfig(guild.id);
  if (config && config.channelId) {
    const configuredCh = guild.channels.cache.get(config.channelId);
    if (configuredCh && (typeof configuredCh.isTextBased === 'function' ? configuredCh.isTextBased() : true)) {
      return configuredCh;
    }
  }

  // 2. Fallback: Cari channel teks bernama 'reports' yang bersifat privat
  const channelList = typeof guild.channels.cache.find === 'function'
    ? guild.channels.cache
    : Array.from(guild.channels.cache.values ? guild.channels.cache.values() : guild.channels.cache);

  const fallbackCh = channelList.find ? channelList.find(c => {
    if (!c || (typeof c.isTextBased === 'function' && !c.isTextBased())) return false;
    const nameMatch = typeof c.name === 'string' && (c.name.toLowerCase() === 'reports' || c.name.toLowerCase() === 'laporan');
    if (!nameMatch) return false;

    // Periksa apakah privat terhadap @everyone jika method permissionsFor tersedia
    if (guild.roles?.everyone && typeof c.permissionsFor === 'function') {
      const perms = c.permissionsFor(guild.roles.everyone);
      if (perms && perms.has(PermissionFlagsBits.ViewChannel)) {
        return false; // Bukan channel privat
      }
    }
    return true;
  }) : null;

  return fallbackCh || null;
}

module.exports = {
  accessLevel: AccessLevel.MEMBER,
  category: CommandCategory.MODERATION,

  data: new SlashCommandBuilder()
    .setName('report')
    .setDescription('Laporkan anggota yang melanggar aturan secara privat kepada pengurus.')
    .addUserOption(option =>
      option
        .setName('reported_user')
        .setDescription('Anggota yang dilaporkan (pilih user atau ketik nama/ID)')
        .setRequired(true)
    )
    .addStringOption(option =>
      option
        .setName('category')
        .setDescription('Kategori pelanggaran yang dilaporkan')
        .setRequired(true)
        .addChoices(
          { name: '📢 Spam / Iklan Liar', value: 'Spam' },
          { name: '⚠️ Pelecehan / Hinaan', value: 'Pelecehan' },
          { name: '🚨 Penipuan / Phishing', value: 'Penipuan' },
          { name: '📜 Pelanggaran Aturan Server', value: 'Pelanggaran Aturan' },
          { name: '❓ Lainnya', value: 'Lainnya' }
        )
    )
    .addStringOption(option =>
      option
        .setName('description')
        .setDescription('Kronologi atau penjelasan rinci mengenai kejadian')
        .setRequired(true)
    )
    .addStringOption(option =>
      option
        .setName('evidence_url')
        .setDescription('Tautan bukti screenshot/video opsional (HTTP/HTTPS)')
        .setRequired(false)
    ),

  async execute(interaction) {
    const { guild, user } = interaction;
    if (!guild) {
      return interaction.reply({
        content: '❌ Perintah `/report` hanya dapat digunakan di dalam server Discord.',
        ephemeral: true
      });
    }

    const targetUser = interaction.options.getUser('reported_user');
    const category = interaction.options.getString('category');
    const description = (interaction.options.getString('description') || '').trim();
    const evidenceUrl = interaction.options.getString('evidence_url')?.trim() || null;

    // 1. Validasi Identitas Pengguna
    if (!targetUser) {
      return interaction.reply({
        content: '❌ Pengguna yang dilaporkan tidak dapat diidentifikasi.',
        ephemeral: true
      });
    }

    if (targetUser.id === user.id) {
      return interaction.reply({
        content: '❌ Kamu tidak dapat melaporkan diri kamu sendiri.',
        ephemeral: true
      });
    }

    if (interaction.client.user && targetUser.id === interaction.client.user.id) {
      return interaction.reply({
        content: '❌ Bot ini tidak dapat dilaporkan menggunakan formulir laporan anggota.',
        ephemeral: true
      });
    }

    // 2. Validasi Deskripsi
    if (description.length < 10) {
      return interaction.reply({
        content: '❌ Penjelasan laporan terlalu singkat. Harap jelaskan kronologi kejadian minimal 10 karakter.',
        ephemeral: true
      });
    }

    if (description.length > 1000) {
      return interaction.reply({
        content: '❌ Penjelasan laporan melebihi batas maksimal 1000 karakter.',
        ephemeral: true
      });
    }

    // 3. Validasi Tautan Bukti (Evidence URL)
    if (evidenceUrl) {
      const urlCheck = validateEvidenceUrl(evidenceUrl);
      if (!urlCheck.isValid) {
        return interaction.reply({
          content: `❌ ${urlCheck.error}`,
          ephemeral: true
        });
      }
    }

    // 4. Pemeriksaan Cooldown Anti-Spam
    const now = Date.now();
    const lastReportTime = userCooldowns.get(user.id);
    if (lastReportTime && (now - lastReportTime) < COOLDOWN_SECONDS * 1000) {
      const remainingSeconds = Math.ceil(((lastReportTime + COOLDOWN_SECONDS * 1000) - now) / 1000);
      return interaction.reply({
        content: `⏳ Harap tunggu **${remainingSeconds} detik** sebelum mengirimkan laporan berikutnya.`,
        ephemeral: true
      });
    }

    // 5. Resolusi Channel Tujuan Laporan (#reports)
    const reportChannel = resolveReportDestination(guild);
    if (!reportChannel) {
      return interaction.reply({
        content:
          '❌ **Laporan Tidak Dapat Terkirim**\n' +
          'Channel penampung laporan privat (`#reports`) belum dikonfigurasi di server ini atau telah terhapus.\n' +
          'Silakan hubungi Administrator server untuk menjalankan perintah `/report-setup` terlebih dahulu.',
        ephemeral: true
      });
    }

    // 6. Pemeriksaan Permission Bot di Channel Laporan
    const me = guild.members?.me;
    if (me && typeof reportChannel.permissionsFor === 'function') {
      const perms = reportChannel.permissionsFor(me);
      if (!perms.has(PermissionFlagsBits.ViewChannel) || !perms.has(PermissionFlagsBits.SendMessages) || !perms.has(PermissionFlagsBits.EmbedLinks)) {
        return interaction.reply({
          content:
            '❌ **Laporan Gagal Diproses**\n' +
            `Bot tidak memiliki izin yang cukup (Kirim Pesan / Embed Links) di channel <#${reportChannel.id}>.\n` +
            'Harap laporkan kendala teknis ini kepada Administrator server.',
          ephemeral: true
        });
      }
    }

    // 7. Generate Nomor Referensi Unik
    const refCode = Math.random().toString(36).substring(2, 6).toUpperCase();
    const refId = `REP-${Date.now().toString(36).toUpperCase()}-${refCode}`;

    // 8. Buat Embed Laporan untuk Pengurus
    const reportEmbed = new EmbedBuilder()
      .setColor(DANGER_COLOR)
      .setTitle(`🚨 Laporan Baru Masuk [${refId}]`)
      .setDescription(
        'Sebuah laporan baru telah dikirimkan oleh anggota komunitas dan memerlukan tindak lanjut dari tim staf/pengurus.'
      )
      .addFields(
        { name: '🔖 Nomor Referensi', value: `\`${refId}\``, inline: true },
        { name: '📁 Kategori', value: `**${category}**`, inline: true },
        { name: '📊 Status Awal', value: '`⏳ Menunggu peninjauan`', inline: true },
        {
          name: '👤 Pelapor',
          value: `<@${user.id}> (${user.tag || user.username} • \`${user.id}\`)`,
          inline: false
        },
        {
          name: '🎯 Anggota yang Dilaporkan',
          value: `<@${targetUser.id}> (${targetUser.tag || targetUser.username} • \`${targetUser.id}\`)`,
          inline: false
        },
        { name: '📝 Kronologi / Penjelasan', value: description, inline: false },
        {
          name: '🔗 Tautan Bukti',
          value: evidenceUrl ? `[Buka Tautan Bukti](${evidenceUrl})` : '*Tidak dilampirkan*',
          inline: false
        }
      )
      .setFooter({ text: 'Sistem Pelaporan Komunitas • Discord Server Builder' })
      .setTimestamp();

    // 9. Kirim ke Channel Laporan
    try {
      await reportChannel.send({ embeds: [reportEmbed] });

      // Perbarui waktu cooldown user
      userCooldowns.set(user.id, now);

      // Catat ke #moderation-logs
      await logStaffActivity(guild, {
        executor: user,
        action: 'Laporan Anggota Diterima',
        description: `Laporan masuk nomor \`${refId}\` terhadap <@${targetUser.id}> untuk kategori **${category}**.`,
        category: '🛡️ Moderasi & Laporan',
        color: DANGER_COLOR,
        fields: [
          { name: 'Nomor Referensi', value: refId, inline: true },
          { name: 'Pelapor', value: `<@${user.id}>`, inline: true },
          { name: 'Channel Laporan', value: `<#${reportChannel.id}>`, inline: true }
        ]
      });

      // 10. Konfirmasi Ephemeral kepada Pelapor
      const confirmEmbed = new EmbedBuilder()
        .setColor(0x57F287) // Hijau Sukses
        .setTitle('✅ Laporan Berhasil Dikirimkan')
        .setDescription(
          `Terima kasih telah membantu menjaga keamanan dan ketertiban server.\n` +
          `Laporan Anda telah diteruskan secara rahasia ke channel pengurus untuk ditinjau.\n\n` +
          `• **Nomor Referensi:** \`${refId}\`\n` +
          `• **Kategori:** ${category}\n` +
          `• **Target:** ${targetUser.tag || targetUser.username}\n\n` +
          '*Gunakan nomor referensi di atas apabila Anda ingin menanyakan status laporan kepada staf.*'
        )
        .setFooter({ text: 'Kerahasiaan identitas Anda terjaga • Discord Server Builder' })
        .setTimestamp();

      return interaction.reply({
        embeds: [confirmEmbed],
        ephemeral: true
      });
    } catch (sendErr) {
      logger.error(`Gagal mengirim laporan ke channel #${reportChannel.name}:`, sendErr);
      return interaction.reply({
        content:
          '❌ **Gagal Mengirimkan Laporan**\n' +
          'Terjadi gangguan saat mengirimkan laporan ke channel pengurus. Laporan Anda belum berhasil diterima.\n' +
          `Error: \`${sendErr.message || 'Unknown error'}\``,
        ephemeral: true
      });
    }
  },

  // Export pembantu untuk keperluan unit testing
  _userCooldowns: userCooldowns,
  _resolveReportDestination: resolveReportDestination,
  _validateEvidenceUrl: validateEvidenceUrl
};
