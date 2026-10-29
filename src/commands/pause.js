/**
 * Discord Server Builder Bot - /pause Command
 * Menjeda sementara pemutaran lagu yang sedang berjalan.
 */

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { AccessLevel, CommandCategory } = require('../utils/rbac');
const { pauseTrack } = require('../services/musicService');

const EMBED_COLOR = 0xFEE75C;

module.exports = {
  accessLevel: AccessLevel.MEMBER,
  category: CommandCategory.MUSIC,

  data: new SlashCommandBuilder()
    .setName('pause')
    .setDescription('Jeda sementara pemutaran lagu yang sedang berjalan.'),

  async execute(interaction) {
    const result = pauseTrack(interaction.guildId, interaction.member);

    if (!result.success) {
      return interaction.reply({
        content: result.message || 'Gagal menjeda pemutaran musik.',
        ephemeral: true
      });
    }

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle('⏸️ Pemutaran Dijeda')
      .setDescription('Musik telah dijeda. Gunakan `/resume` untuk melanjutkan pemutaran.')
      .setFooter({ text: `Aksi oleh ${interaction.user.tag}` })
      .setTimestamp();

    await interaction.reply({ embeds: [embed] });
  }
};
