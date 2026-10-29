/**
 * Discord Server Builder Bot - /stats-disable Command
 * Menonaktifkan pembaruan otomatis statistik tanpa menghapus kategori atau channel.
 */

const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType
} = require('discord.js');
const { getGuildStatsConfig, disableGuildStats } = require('../services/statsConfig');
const { validateUserPermission } = require('../utils/validation');

const WARNING_COLOR = 0xF1C40F;
const SUCCESS_COLOR = 0x2ECC71;
const ERROR_COLOR = 0xE74C3C;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('stats-disable')
    .setDescription('Nonaktifkan pembaruan otomatis channel statistik (tanpa menghapus channel).'),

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

    const config = getGuildStatsConfig(guild.id);
    if (!config || config.enabled === false) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(WARNING_COLOR)
            .setTitle('ℹ️ Status Statistik')
            .setDescription('Pembaruan statistik di server ini memang sudah dalam keadaan nonaktif atau belum disiapkan.')
        ],
        ephemeral: true
      });
    }

    // Tombol konfirmasi
    const confirmBtn = new ButtonBuilder()
      .setCustomId('confirm_disable_stats')
      .setLabel('🔴 Nonaktifkan Pembaruan')
      .setStyle(ButtonStyle.Danger);

    const cancelBtn = new ButtonBuilder()
      .setCustomId('cancel_disable_stats')
      .setLabel('Batal')
      .setStyle(ButtonStyle.Secondary);

    const row = new ActionRowBuilder().addComponents(confirmBtn, cancelBtn);

    const promptEmbed = new EmbedBuilder()
      .setColor(WARNING_COLOR)
      .setTitle('⚠️ Konfirmasi Nonaktifkan Statistik')
      .setDescription(
        'Apakah kamu yakin ingin menonaktifkan pembaruan otomatis channel statistik di server ini?\n\n' +
        '**Catatan Keamanan:**\n' +
        '• Bot **TIDAK AKAN** menghapus kategori maupun channel voice statistik yang sudah ada.\n' +
        '• Bot hanya akan berhenti memperbarui nama channel ketika ada perubahan member atau voice.\n' +
        '• Kamu dapat mengaktifkannya kembali kapan saja menggunakan `/stats-setup`.'
      );

    const response = await interaction.reply({
      embeds: [promptEmbed],
      components: [row]
    });

    try {
      const btnInteraction = await response.awaitMessageComponent({
        componentType: ComponentType.Button,
        filter: i => i.user.id === interaction.user.id,
        time: 60000
      });

      if (btnInteraction.customId === 'cancel_disable_stats') {
        return btnInteraction.update({
          embeds: [
            new EmbedBuilder()
              .setColor(WARNING_COLOR)
              .setTitle('🚫 Dibatalkan')
              .setDescription('Pembaruan statistik tetap aktif. Tidak ada perubahan yang dilakukan.')
          ],
          components: []
        });
      }

      if (btnInteraction.customId === 'confirm_disable_stats') {
        disableGuildStats(guild.id);

        // Catat ke #moderation-logs
        try {
          const { logStaffActivity, LogColors } = require('../services/modLogService');
          await logStaffActivity(guild, {
            executor: interaction.user,
            category: '📊 Statistik Server',
            action: 'Nonaktifkan Pembaruan Statistik',
            description: 'Pembaruan otomatis nama channel counter statistik dinonaktifkan oleh administrator.',
            color: LogColors.WARNING,
            fields: [
              { name: '📢 Status Pembaruan', value: '🔴 Dinonaktifkan', inline: true }
            ]
          });
        } catch (logErr) {
          logger.debug(`[ModLog] Gagal mencatat disable stats: ${logErr.message}`);
        }

        return btnInteraction.update({
          embeds: [
            new EmbedBuilder()
              .setColor(SUCCESS_COLOR)
              .setTitle('🛑 Pembaruan Statistik Dinonaktifkan')
              .setDescription(
                'Pembaruan otomatis channel statistik telah dinonaktifkan.\n\n' +
                'Channel dan kategori yang ada tetap dipertahankan. Jalankan `/stats-setup` jika ingin mengaktifkannya kembali di kemudian hari.'
              )
          ],
          components: []
        });
      }
    } catch (e) {
      // Timeout
    }
  }
};
