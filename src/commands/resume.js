/**
 * Discord Server Builder Bot - /resume Command
 * Melanjutkan kembali lagu yang sedang dijeda.
 */

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { AccessLevel, CommandCategory } = require('../utils/rbac');
const { resumeTrack } = require('../services/musicService');

const EMBED_COLOR = 0x57F287;

module.exports = {
  accessLevel: AccessLevel.MEMBER,
  category: CommandCategory.MUSIC,

  data: new SlashCommandBuilder()
    .setName('resume')
    .setDescription('Lanjutkan kembali lagu yang sedang dijeda.'),

  async execute(interaction) {
    const result = resumeTrack(interaction.guildId, interaction.member);

    if (!result.success) {
      return interaction.reply({
        content: result.message || 'Gagal melanjutkan pemutaran musik.',
        ephemeral: true
      });
    }

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle('▶️ Pemutaran Dilanjutkan')
      .setDescription('Musik kembali diputar. Nikmati lagu favoritmu!')
      .setFooter({ text: `Aksi oleh ${interaction.user.tag}` })
      .setTimestamp();

    await interaction.reply({ embeds: [embed] });
  }
};
