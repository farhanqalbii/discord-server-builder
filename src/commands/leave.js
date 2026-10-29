/**
 * Discord Server Builder Bot - /leave Command
 * Mengeluarkan bot dari voice channel dan mereset sesi pemutaran musik.
 */

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { AccessLevel, CommandCategory } = require('../utils/rbac');
const { leaveVoice } = require('../services/musicService');

const EMBED_COLOR = 0x5865F2;

module.exports = {
  accessLevel: AccessLevel.MEMBER,
  category: CommandCategory.MUSIC,

  data: new SlashCommandBuilder()
    .setName('leave')
    .setDescription('Keluarkan bot dari voice channel dan bersihkan sesi musik.'),

  async execute(interaction) {
    const result = leaveVoice(interaction.guildId, interaction.member);

    if (!result.success) {
      return interaction.reply({
        content: result.message || 'Gagal mengeluarkan bot dari voice channel.',
        ephemeral: true
      });
    }

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle('👋 Sampai Jumpa!')
      .setDescription('Bot telah meninggalkan voice channel dan seluruh resource audio telah dibersihkan.')
      .setFooter({ text: `Perintah oleh ${interaction.user.tag}` })
      .setTimestamp();

    await interaction.reply({ embeds: [embed] });
  }
};
