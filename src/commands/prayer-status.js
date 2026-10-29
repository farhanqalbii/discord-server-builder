/**
 * Discord Server Builder Bot - /prayer-status Command
 * Menampilkan status konfigurasi fitur pengingat sholat di server (READ-ONLY).
 */

const {
  SlashCommandBuilder,
  EmbedBuilder,
  PermissionFlagsBits
} = require('discord.js');
const { validateUserPermission } = require('../utils/validation');
const { getGuildPrayerConfig } = require('../services/prayerConfig');
const { getPrayerTimesForDate, getNextPrayer, formatRemainingTime } = require('../services/prayerApiService');
const { getLocalDateParts, formatIndonesianDate } = require('../services/prayerService');
const { isSchedulerRunning } = require('../services/prayerScheduler');
const logger = require('../utils/logger');

const EMBED_COLOR = 0x1ABC9C;
const WARNING_COLOR = 0xF39C12;
const ERROR_COLOR = 0xE74C3C;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('prayer-status')
    .setDescription('Tampilkan status konfigurasi fitur jadwal sholat dan pengingat otomatis.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  async execute(interaction) {
    const { guild, member } = interaction;

    // 1. Validasi izin Administrator
    const userCheck = validateUserPermission(member, guild);
    if (!userCheck.isAllowed) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Akses Ditolak')
            .setDescription(userCheck.reason)
        ],
        ephemeral: true
      });
    }

    const config = getGuildPrayerConfig(guild.id);

    // 2. Jika fitur belum dikonfigurasi
    if (!config || !config.regionId) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(WARNING_COLOR)
            .setTitle('ℹ️ Fitur Pengingat Sholat Belum Dikonfigurasi')
            .setDescription(
              'Server ini belum mengonfigurasi kota/kabupaten untuk jadwal sholat.\n\n' +
              'Gunakan perintah **/prayer-setup** untuk memilih wilayah dan mengaktifkan pengingat otomatis.'
            )
        ],
        ephemeral: true
      });
    }

    await interaction.deferReply({ ephemeral: true });

    try {
      const timezone = config.timezone || 'Asia/Jakarta';
      const localParts = getLocalDateParts(new Date(), timezone);
      const dateFormatted = formatIndonesianDate(new Date(), timezone);

      // Ambil jadwal hari ini untuk menentukan waktu sholat berikutnya
      let nextPrayerText = '-';
      let scheduleStatus = '🟢 Jadwal tersedia dan valid';

      try {
        const schedule = await getPrayerTimesForDate(config.regionId, localParts.isoDate);
        const next = getNextPrayer(schedule, localParts.timeStr);
        if (next) {
          const countdown = formatRemainingTime(next.minutesRemaining);
          if (next.isTomorrow) {
            nextPrayerText = `**${next.name}** besok pukul **${next.time}** (${countdown} lagi)`;
          } else {
            nextPrayerText = `**${next.name}** pukul **${next.time}** ${config.tzAbbr || 'WIB'} (dalam **${countdown}**)`;
          }
        }
      } catch (err) {
        scheduleStatus = `⚠️ Gagal membaca jadwal hari ini: ${err.message}`;
      }

      // Periksa status channel di cache
      const channel = guild.channels.cache.get(config.channelId);
      const channelStatus = channel
        ? `🟢 <#${channel.id}> (\`${channel.name}\`)`
        : `🔴 *Channel ID ${config.channelId} tidak ditemukan di server*`;

      const schedulerStatus = isSchedulerRunning()
        ? '🟢 Berjalan normal (Pemeriksaan berkala aktif)'
        : '🟡 Standby / Belum berjalan';

      const lastFetchText = config.lastSuccessfulFetchAt
        ? `<t:${Math.floor(new Date(config.lastSuccessfulFetchAt).getTime() / 1000)}:R>`
        : '*Belum tercatat*';

      const embed = new EmbedBuilder()
        .setColor(EMBED_COLOR)
        .setTitle(`📊 Status Pengingat Sholat — ${guild.name}`)
        .setDescription(
          `Status Fitur: **${config.enabled !== false ? '🟢 AKTIF' : '🔴 NONAKTIF (Pengingat Dijeda)'}**\n\n` +
          '📍 **Informasi Wilayah:**\n' +
          `• Kota / Kabupaten: **${config.regionName || '-'}**\n` +
          `• Provinsi: **${config.province || '-'}**\n` +
          `• Region ID: \`${config.regionId}\`\n` +
          `• Zona Waktu: **${config.tzAbbr || 'WIB'}** (UTC+${config.utcOffset || 7}, \`${timezone}\`)\n\n` +
          '💬 **Channel & Pesan:**\n' +
          `• Channel Pengingat: ${channelStatus}\n` +
          `• ID Pesan Jadwal: \`${config.scheduleMessageId || 'Belum ada pesan'}\`\n\n` +
          '⏰ **Waktu Sholat Berikutnya:**\n' +
          `• ${nextPrayerText}\n` +
          `• Waktu Lokal Saat Ini: \`${localParts.timeStr} ${config.tzAbbr || 'WIB'}\` (${dateFormatted})\n\n` +
          '⚙️ **Sistem & Sumber Data:**\n' +
          `• Sumber Data: **Kemenag RI** via Sajadah Open Data\n` +
          `• Terakhir Diperbarui: ${lastFetchText}\n` +
          `• Status Scheduler: ${schedulerStatus}\n` +
          `• Validitas Jadwal: ${scheduleStatus}\n\n` +
          '*Gunakan `/prayer-setup` untuk mengubah kota atau `/prayer-refresh` untuk memperbarui pesan jadwal.*'
        )
        .setFooter({ text: 'Discord Server Builder • Read-Only Status' })
        .setTimestamp();

      return interaction.editReply({ embeds: [embed] });
    } catch (err) {
      logger.error('Error saat mengeksekusi /prayer-status:', err);
      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Gagal Memeriksa Status')
            .setDescription(`Terjadi kesalahan saat membaca status:\n\`\`\`${err.message}\`\`\``)
        ]
      });
    }
  }
};
