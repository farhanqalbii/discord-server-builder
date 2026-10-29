/**
 * Discord Server Builder Bot - /skip Command
 * Melewati lagu yang sedang diputar ke lagu berikutnya dalam antrean.
 */

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { AccessLevel, CommandCategory } = require('../utils/rbac');
const { skipTrack } = require('../services/musicService');

const EMBED_COLOR = 0x5865F2;

module.exports = {
  accessLevel: AccessLevel.MEMBER,
  category: CommandCategory.MUSIC,

  data: new SlashCommandBuilder()
    .setName('skip')
    .setDescription('Lewati lagu yang sedang diputar ke lagu berikutnya.'),

  async execute(interaction) {
    const result = skipTrack(interaction.guildId, interaction.member);

    if (!result.success) {
      return interaction.reply({
        content: result.message || 'Gagal melewati lagu.',
        ephemeral: true
      });
    }

    const skipped = result.skippedSong;
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle('⏭️ Lagu Dilewati')
      .setDescription(
        skipped
          ? `Lagu **[${skipped.title}](${skipped.url})** telah dilewati.`
          : 'Lagu saat ini telah dilewati. Memutar lagu berikutnya...'
      )
      .setFooter({ text: `Dilewati oleh ${interaction.user.tag}` })
      .setTimestamp();

    await interaction.reply({ embeds: [embed] });
  }
};
