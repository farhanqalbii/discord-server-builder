/**
 * Discord Server Builder Bot - /stop Command
 * Menghentikan pemutaran musik dan membersihkan seluruh antrean lagu.
 */

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { AccessLevel, CommandCategory } = require('../utils/rbac');
const { stopPlayback } = require('../services/musicService');

const EMBED_COLOR = 0xED4245;

module.exports = {
  accessLevel: AccessLevel.MEMBER,
  category: CommandCategory.MUSIC,

  data: new SlashCommandBuilder()
    .setName('stop')
    .setDescription('Hentikan pemutaran musik dan bersihkan seluruh antrean.'),

  async execute(interaction) {
    const result = stopPlayback(interaction.guildId, interaction.member);

    if (!result.success) {
      return interaction.reply({
        content: result.message || 'Gagal menghentikan pemutaran musik.',
        ephemeral: true
      });
    }

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle('⏹️ Pemutaran Dihentikan')
      .setDescription('Pemutaran musik telah dihentikan dan seluruh antrean lagu telah dibersihkan. Bot akan otomatis keluar jika tidak ada lagu baru dalam 3 menit.')
      .setFooter({ text: `Dihentikan oleh ${interaction.user.tag}` })
      .setTimestamp();

    await interaction.reply({ embeds: [embed] });
  }
};
