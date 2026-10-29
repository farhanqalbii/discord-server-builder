/**
 * Discord Server Builder Bot - /stats-setup Command
 * Membuat kategori dan channel voice statistik server secara aman dan non-destruktif.
 */

const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { setupStatsChannels } = require('../services/statsService');
const { validateUserPermission, validateBotPermissions } = require('../utils/validation');
const logger = require('../utils/logger');

const EMBED_COLOR = 0x5865F2;
const SUCCESS_COLOR = 0x2ECC71;
const ERROR_COLOR = 0xE74C3C;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('stats-setup')
    .setDescription('Siapkan kategori dan channel voice statistik dinamis (Total, Manusia, Bot, Voice).'),

  async execute(interaction) {
    const { guild, member } = interaction;

    // 1. Validasi hak akses Admin/Owner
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

    // 2. Validasi permission bot
    const botCheck = validateBotPermissions(guild);
    if (!botCheck.hasAll) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Permission Bot Kurang')
            .setDescription('Bot membutuhkan permission berikut:\n' + botCheck.missing.map(m => `• ${m}`).join('\n'))
        ],
        ephemeral: true
      });
    }

    await interaction.deferReply();

    try {
      const result = await setupStatsChannels(guild);

      const embed = new EmbedBuilder()
        .setColor(SUCCESS_COLOR)
        .setTitle('📊 Channel Statistik Berhasil Disiapkan!')
        .setDescription(
          `Kategori dan channel voice statistik untuk **${guild.name}** telah berhasil dikonfigurasi.\n\n` +
          `**Daftar Channel Statistik:**\n` +
          Object.entries(result.channels).map(([key, ch]) => `• 🔊 \`${ch.name}\` (ID: \`${ch.id}\`)`).join('\n') +
          `\n\n**Ringkasan Tindakan:**\n` +
          `• Channel dibuat baru: **${result.createdCount}**\n` +
          `• Channel ditemukan & digunakan kembali: **${result.reusedCount}**\n\n` +
          `ℹ️ **Informasi Keamanan & Privasi:**\n` +
          `• Channel statistik berupa Voice Channel yang terkunci (\`Connect: Dilarang\`) agar tidak bisa disusupi obrolan suara.\n` +
          `• Nama channel akan diperbarui secara otomatis ketika ada anggota yang bergabung, keluar, atau masuk ke voice channel.\n` +
          `• Sesuai batasan Discord API, pembaruan nama channel menerapkan sistem debounce untuk meredam rate limit.`
        )
        .setFooter({ text: 'Gunakan /stats-refresh kapan saja untuk pembaruan instan' })
        .setTimestamp();

      // Catat ke #moderation-logs
      try {
        const { logStaffActivity, LogColors } = require('../services/modLogService');
        await logStaffActivity(guild, {
          executor: interaction.user,
          category: '📊 Statistik Server',
          action: 'Konfigurasi Channel Statistik',
          description: `Kategori dan channel counter statistik dinamis berhasil disiapkan untuk server ini.`,
          color: LogColors.SUCCESS,
          fields: [
            { name: '🆕 Channel Baru Dibuat', value: `${result.createdCount} channel`, inline: true },
            { name: '♻️ Channel Digunakan Kembali', value: `${result.reusedCount} channel`, inline: true }
          ]
        });
      } catch (logErr) {
        logger.debug(`[ModLog] Gagal mencatat stats setup: ${logErr.message}`);
      }

      await interaction.editReply({ embeds: [embed] });
    } catch (err) {
      logger.error('Gagal menyiapkan channel stats:', err);
      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Gagal Menyiapkan Statistik')
            .setDescription(`Terjadi kesalahan saat menyiapkan channel statistik: \`${err.message}\``)
        ]
      });
    }
  }
};
