/**
 * Discord Server Builder Bot - InteractionCreate Event
 * Menangani slash command dan interaksi Discord.
 */

const { Events, EmbedBuilder } = require('discord.js');
const logger = require('../utils/logger');

const ERROR_COLOR = 0xE74C3C;

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    // 1. Tangani tombol persisten (Role Gate & Onboarding Buttons)
    if (interaction.isButton()) {
      const { CUSTOM_IDS, handleRoleGateButton } = require('../services/roleGateService');
      if (Object.values(CUSTOM_IDS).includes(interaction.customId)) {
        try {
          await handleRoleGateButton(interaction);
        } catch (buttonErr) {
          logger.error('Error saat menangani tombol role gate:', buttonErr);
        }
        return;
      }
      // Tombol lain ditangani oleh awaitMessageComponent di command masing-masing
      return;
    }

    // 2. Tangani Autocomplete (Pencarian Dinamis untuk Opsi Slash Command)
    if (interaction.isAutocomplete()) {
      const command = interaction.client.commands.get(interaction.commandName);
      if (command && typeof command.autocomplete === 'function') {
        try {
          await command.autocomplete(interaction);
        } catch (autoErr) {
          logger.error(`Error saat autocomplete /${interaction.commandName}:`, autoErr);
        }
      }
      return;
    }

    // 3. Tangani Slash Command (Chat Input Command)
    if (!interaction.isChatInputCommand()) return;

    const command = interaction.client.commands.get(interaction.commandName);

    if (!command) {
      logger.warn(`Perintah "${interaction.commandName}" tidak ditemukan di registrasi.`);
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Perintah Tidak Ditemukan')
            .setDescription(`Perintah \`/${interaction.commandName}\` tidak dikenali oleh bot.`)
        ],
        ephemeral: true
      });
    }

    // 4. Middleware Pemeriksaan Hak Akses Terpusat (RBAC)
    const { validateCommandAccess } = require('../utils/rbac');
    const accessCheck = validateCommandAccess(interaction, command);
    if (!accessCheck.isAllowed) {
      logger.warn(`Akses ditolak: User ${interaction.user.tag} (ID: ${interaction.user.id}) mencoba menjalankan /${interaction.commandName} tanpa hak akses ${accessCheck.requiredLevel}`);
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Akses Ditolak')
            .setDescription(accessCheck.reason)
        ],
        ephemeral: true
      });
    }

    try {
      logger.info(`Menjalankan slash command /${interaction.commandName} oleh ${interaction.user.tag} di guild "${interaction.guild?.name || 'DM'}"`);
      await command.execute(interaction);
    } catch (error) {
      logger.error(`Error saat mengeksekusi /${interaction.commandName}:`, error);

      const errorEmbed = new EmbedBuilder()
        .setColor(ERROR_COLOR)
        .setTitle('❌ Terjadi Kesalahan')
        .setDescription(
          'Terjadi kesalahan saat memproses perintah ini.\n' +
          `Pesan error: \`${error.message || 'Unknown error'}\`\n\n` +
          '*Pastikan bot memiliki hak akses yang cukup dan coba kembali.*'
        );

      try {
        if (interaction.replied || interaction.deferred) {
          await interaction.followUp({ embeds: [errorEmbed], ephemeral: true });
        } else {
          await interaction.reply({ embeds: [errorEmbed], ephemeral: true });
        }
      } catch (replyError) {
        logger.error('Gagal mengirim pesan error ke interaksi:', replyError.message);
      }
    }
  }
};
