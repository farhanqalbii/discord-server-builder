/**
 * Discord Server Builder Bot - /channel-cleanup Command
 * Perintah interaktif untuk menghapus channel yang telah dikeluarkan dari template Friends & Hangout:
 * 1. 📅・events (ACTIVITIES)
 * 2. Late Night Talk (VOICE LOUNGE)
 *
 * Menampilkan preview lengkap (nama, tipe, kategori, ID channel),
 * peringatan hilangnya pesan permanen, dan mewajibkan konfirmasi tombol eksplisit.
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
const { validateUserPermission } = require('../utils/validation');
const {
  auditRemovedTemplateChannels,
  deleteRemovedTemplateChannels,
  buildCleanupPreviewEmbed
} = require('../services/channelCleanupService');
const logger = require('../utils/logger');

const SUCCESS_COLOR = 0x2ECC71;
const ERROR_COLOR = 0xE74C3C;
const WARNING_COLOR = 0xF39C12;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('channel-cleanup')
    .setDescription('Hapus channel template Friends & Hangout yang sudah tidak dipakai secara aman.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  async execute(interaction) {
    const { guild, member } = interaction;

    // 1. Validasi hak akses Administrator / Server Owner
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

    // 2. Tanggapi secara ephemeral
    await interaction.deferReply({ ephemeral: true });

    try {
      logger.info(`[COMMAND] /channel-cleanup dimulai oleh ${interaction.user.tag} di guild "${guild.name}" (ID: ${guild.id})`);

      // 3. Jalankan audit kondisi channel terkini (mengambil data fresh dari Discord API)
      const audit = await auditRemovedTemplateChannels(guild);
      const previewEmbed = buildCleanupPreviewEmbed(audit);

      // Jika tidak dapat dihapus (ada ambiguitas, tidak ada channel, atau bot kurang izin)
      if (!audit.canDelete) {
        return interaction.editReply({
          embeds: [previewEmbed],
          components: []
        });
      }

      // Simpan snapshot target hasil preview untuk validasi ulang identitas saat konfirmasi
      const previewTargetsSnapshot = audit.targetsFound.map(t => ({
        id: t.id,
        name: t.name,
        type: t.type,
        typeLabel: t.typeLabel,
        categoryId: t.categoryId,
        categoryName: t.categoryName,
        key: t.key
      }));

      // 4. Bangun tombol konfirmasi eksplisit
      const confirmButton = new ButtonBuilder()
        .setCustomId('confirm_channel_cleanup')
        .setLabel('🗑️ Konfirmasi Hapus Permanen')
        .setStyle(ButtonStyle.Danger);

      const cancelButton = new ButtonBuilder()
        .setCustomId('cancel_channel_cleanup')
        .setLabel('❌ Batalkan')
        .setStyle(ButtonStyle.Secondary);

      const actionRow = new ActionRowBuilder().addComponents(confirmButton, cancelButton);

      const message = await interaction.editReply({
        embeds: [previewEmbed],
        components: [actionRow]
      });

      // 5. Tunggu interaksi tombol dari admin
      let buttonInteraction;
      try {
        buttonInteraction = await message.awaitMessageComponent({
          componentType: ComponentType.Button,
          filter: i => i.user.id === interaction.user.id,
          time: 60000 // 60 detik batas waktu konfirmasi
        });
      } catch (err) {
        // Timeout
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(WARNING_COLOR)
              .setTitle('⏱️ Waktu Konfirmasi Habis')
              .setDescription('Penghapusan dibatalkan karena tidak ada konfirmasi dalam 60 detik. Channel tidak mengalami perubahan.')
          ],
          components: []
        });
      }

      // 6. Tangani tombol Batal
      if (buttonInteraction.customId === 'cancel_channel_cleanup') {
        return buttonInteraction.update({
          embeds: [
            new EmbedBuilder()
              .setColor(SUCCESS_COLOR)
              .setTitle('✅ Penghapusan Dibatalkan')
              .setDescription('Operasi pembersihan channel dibatalkan oleh administrator. Tidak ada channel yang dihapus.')
          ],
          components: []
        });
      }

      // 7. Tangani tombol Konfirmasi
      if (buttonInteraction.customId === 'confirm_channel_cleanup') {
        await buttonInteraction.update({
          embeds: [
            new EmbedBuilder()
              .setColor(WARNING_COLOR)
              .setTitle('⏳ Sedang Menghapus Channel...')
              .setDescription('Mohon tunggu, bot sedang memvalidasi ulang dan menghapus channel target secara aman...')
          ],
          components: []
        });

        // Eksekusi penghapusan dengan validasi ulang identitas
        const result = await deleteRemovedTemplateChannels(guild, {
          confirmed: true,
          expectedTargets: previewTargetsSnapshot,
          reason: `Pembersihan channel template Friends & Hangout oleh ${interaction.user.tag}`
        });

        const deletedListText = result.deletedChannels.length > 0
          ? result.deletedChannels.map(c => `• 🗑️ **${c.name}** (\`${c.typeLabel}\`) di kategori **${c.categoryName}** (ID: \`${c.id}\`)`).join('\n')
          : '*Tidak ada channel yang dihapus.*';

        let cancelledText = '';
        if (result.cancelledChannels && result.cancelledChannels.length > 0) {
          cancelledText = '\n\n⚠️ **Channel Dibatalkan dari Penghapusan (Validasi Mismatch):**\n' +
            result.cancelledChannels.map(c => `• **${c.name}** (\`${c.id}\`): ${c.reason}`).join('\n');
        }

        const isFullyCancelled = result.deletedCount === 0 && result.cancelledChannels?.length > 0;

        const resultEmbed = new EmbedBuilder()
          .setColor(isFullyCancelled ? WARNING_COLOR : SUCCESS_COLOR)
          .setTitle(isFullyCancelled ? '⚠️ Penghapusan Dibatalkan Sebagian / Seluruhnya' : '✅ Pembersihan Channel Berhasil Selesai')
          .setDescription(
            `Sebanyak **${result.deletedCount}** channel resmi telah dihapus dari server:\n\n` +
            `${deletedListText}` +
            `${cancelledText}\n\n` +
            '🛡️ **Status Sumber Daya Lain:**\n' +
            '• Kategori **ACTIVITIES** dan **VOICE LOUNGE** tetap utuh.\n' +
            '• Seluruh channel komunitas lainnya tidak terpengaruh.\n' +
            '• Seluruh role dan permission server tetap terjaga.'
          )
          .setFooter({ text: 'Discord Server Builder • Pembersihan Selesai' })
          .setTimestamp();

        // Catat ke #moderation-logs
        try {
          const { logStaffActivity, LogColors } = require('../services/modLogService');
          await logStaffActivity(guild, {
            executor: interaction.user,
            category: '🏗️ Server Builder',
            action: 'Pembersihan Channel Template',
            description: `Sebanyak ${result.deletedCount} channel yang dikeluarkan dari template resmi Friends & Hangout telah dihapus.`,
            color: LogColors.WARNING,
            fields: [
              { name: '🗑️ Jumlah Dihapus', value: `${result.deletedCount} channel`, inline: true }
            ]
          });
        } catch (logErr) {
          logger.debug(`[ModLog] Gagal mencatat channel cleanup: ${logErr.message}`);
        }

        return interaction.editReply({
          embeds: [resultEmbed],
          components: []
        });
      }
    } catch (err) {
      logger.error('[COMMAND] Terjadi kesalahan pada /channel-cleanup:', err);
      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Gagal Melakukan Pembersihan Channel')
            .setDescription(`Terjadi kesalahan sistem saat memproses pembersihan:\n\`\`\`${err.message}\`\`\``)
        ],
        components: []
      });
    }
  }
};
