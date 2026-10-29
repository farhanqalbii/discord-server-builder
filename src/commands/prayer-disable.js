/**
 * Discord Server Builder Bot - /prayer-disable Command
 * Menonaktifkan pengiriman pengingat waktu sholat otomatis dengan konfirmasi administrator,
 * tanpa menghapus channel atau konfigurasi wilayah.
 */

const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  PermissionFlagsBits
} = require('discord.js');
const { getGuildPrayerConfig, saveGuildPrayerConfig } = require('../services/prayerConfig');
const { validateUserPermission } = require('../utils/validation');

const WARNING_COLOR = 0xF39C12;
const SUCCESS_COLOR = 0x2ECC71;
const ERROR_COLOR = 0xE74C3C;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('prayer-disable')
    .setDescription('Nonaktifkan pengiriman pengingat waktu sholat otomatis (tanpa menghapus channel).')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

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

    const config = getGuildPrayerConfig(guild.id);
    if (!config || config.enabled === false) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(WARNING_COLOR)
            .setTitle('ℹ️ Status Pengingat Sholat')
            .setDescription('Pengingat sholat di server ini sudah dalam keadaan nonaktif atau belum dikonfigurasi.')
        ],
        ephemeral: true
      });
    }

    // 2. Tampilkan prompt konfirmasi dengan tombol
    const confirmBtn = new ButtonBuilder()
      .setCustomId('confirm_disable_prayer')
      .setLabel('🔴 Nonaktifkan Pengingat')
      .setStyle(ButtonStyle.Danger);

    const cancelBtn = new ButtonBuilder()
      .setCustomId('cancel_disable_prayer')
      .setLabel('Batal')
      .setStyle(ButtonStyle.Secondary);

    const row = new ActionRowBuilder().addComponents(confirmBtn, cancelBtn);

    const promptEmbed = new EmbedBuilder()
      .setColor(WARNING_COLOR)
      .setTitle('⚠️ Konfirmasi Nonaktifkan Pengingat Sholat')
      .setDescription(
        'Apakah kamu yakin ingin menonaktifkan pengiriman pesan pengingat waktu sholat otomatis di server ini?\n\n' +
        '**Catatan Keamanan:**\n' +
        '• Bot **TIDAK AKAN** menghapus channel `#🕌・jadwal-sholat` maupun pesan jadwal yang sudah ada.\n' +
        `• Konfigurasi wilayah (**${config.regionName || '-'}**) tetap disimpan secara persisten.\n` +
        '• Bot hanya akan berhenti mengirimkan notifikasi pesan saat waktu sholat tiba.\n' +
        '• Kamu dapat mengaktifkannya kembali kapan saja menggunakan `/prayer-setup`.'
      );

    const response = await interaction.reply({
      embeds: [promptEmbed],
      components: [row],
      ephemeral: true
    });

    try {
      const btnInteraction = await response.awaitMessageComponent({
        componentType: ComponentType.Button,
        filter: i => i.user.id === interaction.user.id,
        time: 60000
      });

      if (btnInteraction.customId === 'cancel_disable_prayer') {
        return btnInteraction.update({
          embeds: [
            new EmbedBuilder()
              .setColor(WARNING_COLOR)
              .setTitle('🚫 Dibatalkan')
              .setDescription('Pengingat sholat tetap aktif. Tidak ada perubahan yang dilakukan.')
          ],
          components: []
        });
      }

      if (btnInteraction.customId === 'confirm_disable_prayer') {
        saveGuildPrayerConfig(guild.id, { enabled: false });

        // Catat ke #moderation-logs
        try {
          const { logStaffActivity, LogColors } = require('../services/modLogService');
          await logStaffActivity(guild, {
            executor: interaction.user,
            category: '🕌 Prayer Reminder',
            action: 'Nonaktifkan Pengingat Sholat',
            description: 'Pengiriman pesan pengingat waktu sholat otomatis telah dinonaktifkan oleh administrator.',
            color: LogColors.WARNING,
            fields: [
              { name: '📍 Wilayah', value: config.regionName || '-', inline: true },
              { name: '📢 Status Pengingat', value: '🔴 Dinonaktifkan', inline: true }
            ]
          });
        } catch (logErr) {
          logger.debug(`[ModLog] Gagal mencatat disable sholat: ${logErr.message}`);
        }

        return btnInteraction.update({
          embeds: [
            new EmbedBuilder()
              .setColor(SUCCESS_COLOR)
              .setTitle('🛑 Pengingat Sholat Dinonaktifkan')
              .setDescription(
                'Pengiriman otomatis pengingat waktu sholat telah dinonaktifkan.\n\n' +
                'Channel dan pesan jadwal yang ada tetap dipertahankan. Jalankan `/prayer-setup` kapan saja untuk mengaktifkannya kembali.'
              )
          ],
          components: []
        });
      }
    } catch (e) {
      // Timeout 60 detik
    }
  }
};
