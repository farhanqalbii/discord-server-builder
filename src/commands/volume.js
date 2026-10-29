/**
 * Discord Server Builder Bot - /volume Command
 * Mengatur tingkat volume pemutaran musik (1 - 100%).
 */

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { AccessLevel, CommandCategory } = require('../utils/rbac');
const { setTrackVolume } = require('../services/musicService');

const EMBED_COLOR = 0x5865F2;

module.exports = {
  accessLevel: AccessLevel.MEMBER,
  category: CommandCategory.MUSIC,

  data: new SlashCommandBuilder()
    .setName('volume')
    .setDescription('Atur tingkat volume pemutaran musik (1 - 100%).')
    .addIntegerOption(option =>
      option
        .setName('tingkat')
        .setDescription('Persentase volume dari 1 hingga 100.')
        .setMinValue(1)
        .setMaxValue(100)
        .setRequired(true)
    ),

  async execute(interaction) {
    const volume = interaction.options.getInteger('tingkat');
    const result = setTrackVolume(interaction.guildId, interaction.member, volume);

    if (!result.success) {
      return interaction.reply({
        content: result.message || 'Gagal mengubah volume musik.',
        ephemeral: true
      });
    }

    let volumeIcon = '🔊';
    if (result.volume <= 30) volumeIcon = '🔈';
    else if (result.volume <= 70) volumeIcon = '🔉';

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle(`${volumeIcon} Volume Diatur`)
      .setDescription(`Tingkat volume pemutaran musik berhasil diubah ke **${result.volume}%**.`)
      .setFooter({ text: `Diubah oleh ${interaction.user.tag}` })
      .setTimestamp();

    await interaction.reply({ embeds: [embed] });
  }
};
