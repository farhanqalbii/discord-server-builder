/**
 * Discord Server Builder Bot - /build-cancel Command
 * Membatalkan proses build server yang sedang aktif jika aman.
 */

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { cancelBuild, isBuildActive } = require('../builders/buildServer');
const { validateUserPermission } = require('../utils/validation');

const WARNING_COLOR = 0xF1C40F;
const ERROR_COLOR = 0xE74C3C;
const SUCCESS_COLOR = 0x2ECC71;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('build-cancel')
    .setDescription('Batalkan proses build server yang sedang berjalan.'),

  async execute(interaction) {
    const { guild, member } = interaction;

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

    if (!isBuildActive(guild.id)) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(WARNING_COLOR)
            .setTitle('ℹ️ Tidak Ada Build Aktif')
            .setDescription('Tidak ada proses build server yang sedang berjalan saat ini.')
        ],
        ephemeral: true
      });
    }

    const cancelled = cancelBuild(guild.id);
    if (cancelled) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(SUCCESS_COLOR)
            .setTitle('🛑 Pembatalan Diajukan')
            .setDescription(
              'Sinyal pembatalan berhasil dikirim. Proses build akan segera berhenti secara aman setelah item yang sedang diproses selesai.\n\n' +
              '*Channel dan role yang telah berhasil dibuat sebelum pembatalan akan tetap aman dan tidak dihapus.*'
            )
        ]
      });
    } else {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Gagal Membatalkan')
            .setDescription('Proses build kemungkinan sudah selesai atau tidak ditemukan.')
        ],
        ephemeral: true
      });
    }
  }
};
