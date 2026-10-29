/**
 * Discord Server Builder Bot - /stats-refresh Command
 * Memperbarui nama channel statistik secara manual dan menampilkan rincian hasilnya.
 */

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { updateStatsChannels, calculateGuildStats } = require('../services/statsService');
const { getGuildStatsConfig } = require('../services/statsConfig');
const { validateUserPermission } = require('../utils/validation');

const EMBED_COLOR = 0x5865F2;
const SUCCESS_COLOR = 0x2ECC71;
const WARNING_COLOR = 0xF1C40F;
const ERROR_COLOR = 0xE74C3C;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('stats-refresh')
    .setDescription('Perbarui nama channel statistik server secara manual sekarang.'),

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

    // 2. Cek apakah stats sudah diatur
    const config = getGuildStatsConfig(guild.id);
    if (!config || !config.channels) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(WARNING_COLOR)
            .setTitle('⚠️ Channel Statistik Belum Disiapkan')
            .setDescription('Server ini belum memiliki channel statistik yang terdaftar.\nJalankan `/stats-setup` atau `/setup` terlebih dahulu.')
        ],
        ephemeral: true
      });
    }

    await interaction.deferReply();

    try {
      const stats = await calculateGuildStats(guild);
      const result = await updateStatsChannels(guild, { force: true, cachedStats: stats });

      const embed = new EmbedBuilder()
        .setColor(result.errors.length === 0 ? SUCCESS_COLOR : WARNING_COLOR)
        .setTitle('🔄 Pembaruan Statistik Selesai')
        .setDescription(
          `Statistik terkini untuk **${guild.name}**:\n` +
          `• Total: **${stats.totalMembers}** | Manusia: **${stats.humans}** | Bot: **${stats.bots}** | Di Voice: **${stats.inVoice}**\n\n` +
          `**Hasil Sinkronisasi:**\n` +
          (result.updated.length > 0 ? `• **Diperbarui:**\n${result.updated.map(u => `  └─ ${u}`).join('\n')}\n` : '• Tidak ada channel yang perlu diubah (semua nama sudah sesuai).\n') +
          (result.skipped.length > 0 ? `• **Dilewati:** ${result.skipped.length} channel\n` : '') +
          (result.errors.length > 0 ? `\n⚠️ **Kendala (${result.errors.length}):**\n${result.errors.map(e => `• ${e}`).join('\n')}` : '') +
          '\n*Catatan: Discord API membatasi perubahan nama channel hingga maksimal 2 kali per 10 menit per channel.*'
        )
        .setTimestamp();

      // Catat ke #moderation-logs
      try {
        const { logStaffActivity, LogColors } = require('../services/modLogService');
        await logStaffActivity(guild, {
          executor: interaction.user,
          category: '📊 Statistik Server',
          action: 'Pembaruan Statistik Manual',
          description: `Nama channel statistik dinamis diperbarui secara manual oleh administrator.`,
          color: LogColors.DEFAULT,
          fields: [
            { name: '👥 Total Member', value: `${stats.totalMembers}`, inline: true },
            { name: '👤 Manusia', value: `${stats.humans}`, inline: true },
            { name: '🤖 Bot', value: `${stats.bots}`, inline: true }
          ]
        });
      } catch (logErr) {
        logger.debug(`[ModLog] Gagal mencatat refresh stats: ${logErr.message}`);
      }

      await interaction.editReply({ embeds: [embed] });
    } catch (err) {
      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Gagal Memperbarui Statistik')
            .setDescription(`Terjadi kesalahan: \`${err.message}\``)
        ]
      });
    }
  }
};
