/**
 * Discord Server Builder Bot - /prayer-refresh Command
 * Mengambil data jadwal sholat terbaru untuk wilayah aktif dan memperbarui pesan embed yang ada di channel.
 */

const {
  SlashCommandBuilder,
  EmbedBuilder,
  PermissionFlagsBits
} = require('discord.js');
const { validateUserPermission } = require('../utils/validation');
const { getGuildPrayerConfig } = require('../services/prayerConfig');
const { publishOrUpdateScheduleMessage } = require('../services/prayerService');
const logger = require('../utils/logger');

const SUCCESS_COLOR = 0x2ECC71;
const ERROR_COLOR = 0xE74C3C;
const WARNING_COLOR = 0xF39C12;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('prayer-refresh')
    .setDescription('Perbarui pesan embed jadwal sholat di channel menggunakan data terbaru.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  async execute(interaction) {
    const { guild, member } = interaction;

    // 1. Validasi hak akses Administrator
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
    if (!config || !config.regionId || !config.channelId) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(WARNING_COLOR)
            .setTitle('⚠️ Fitur Belum Dikonfigurasi')
            .setDescription(
              'Server ini belum memiliki konfigurasi jadwal sholat aktif.\n\n' +
              'Jalankan perintah **/prayer-setup** terlebih dahulu untuk memilih wilayah.'
            )
        ],
        ephemeral: true
      });
    }

    await interaction.deferReply({ ephemeral: true });

    try {
      logger.info(`[COMMAND] /prayer-refresh dijalankan oleh ${interaction.user.tag} di guild "${guild.name}"`);

      const result = await publishOrUpdateScheduleMessage(guild, config);

      if (!result.success) {
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(ERROR_COLOR)
              .setTitle('❌ Gagal Memperbarui Jadwal')
              .setDescription(`Gagal memperbarui pesan jadwal sholat: ${result.reason || 'Terjadi kesalahan tidak diketahui.'}`)
          ]
        });
      }

      const embed = new EmbedBuilder()
        .setColor(SUCCESS_COLOR)
        .setTitle('✅ Jadwal Sholat Berhasil Diperbarui')
        .setDescription(
          `Pesan jadwal sholat di channel <#${config.channelId}> telah berhasil diperbarui dengan data resmi terbaru.\n\n` +
          `• **Wilayah:** ${config.regionName} (${config.province})\n` +
          `• **Zona Waktu:** ${config.tzAbbr || 'WIB'}\n` +
          `• **Status Pesan:** ${result.updated ? '🔄 Berhasil diedit (pesan existing diperbarui)' : '✨ Pesan baru terkirim'}\n` +
          `• **ID Pesan:** \`${result.messageId}\``
        )
        .setFooter({ text: 'Discord Server Builder • Prayer Refresh' })
        .setTimestamp();

      // Catat ke #moderation-logs
      try {
        const { logStaffActivity, LogColors } = require('../services/modLogService');
        await logStaffActivity(guild, {
          executor: interaction.user,
          category: '🕌 Prayer Reminder',
          action: 'Pembaruan Jadwal Sholat Manual',
          description: `Pesan embed jadwal sholat resmi di channel <#${config.channelId}> telah diperbarui secara manual.`,
          color: LogColors.DEFAULT,
          fields: [
            { name: '📍 Wilayah', value: `${config.regionName} (${config.province})`, inline: true },
            { name: '💬 Channel Jadwal', value: `<#${config.channelId}>`, inline: true }
          ]
        });
      } catch (logErr) {
        logger.debug(`[ModLog] Gagal mencatat refresh sholat: ${logErr.message}`);
      }

      return interaction.editReply({ embeds: [embed] });
    } catch (err) {
      logger.error('Error saat mengeksekusi /prayer-refresh:', err);
      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Terjadi Kesalahan')
            .setDescription(`Gagal memperbarui jadwal sholat:\n\`\`\`${err.message}\`\`\``)
        ]
      });
    }
  }
};
