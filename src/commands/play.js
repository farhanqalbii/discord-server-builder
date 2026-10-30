/**
 * Discord Server Builder Bot - /play Command
 * Memutar musik di voice channel dari judul lagu atau URL resmi YouTube.
 */

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { AccessLevel, CommandCategory } = require('../utils/rbac');
const { enqueueTrack } = require('../services/musicService');

const EMBED_COLOR = 0x5865F2;

module.exports = {
  accessLevel: AccessLevel.MEMBER,
  category: CommandCategory.MUSIC,

  data: new SlashCommandBuilder()
    .setName('play')
    .setDescription('Putar musik di voice channel dari judul lagu atau tautan resmi.')
    .addStringOption(option =>
      option
        .setName('lagu')
        .setDescription('Judul lagu atau URL video YouTube yang ingin diputar.')
        .setRequired(true)
    ),

  async execute(interaction) {
    const query = interaction.options.getString('lagu');

    // Validasi voice channel user
    const voiceChannel = interaction.member?.voice?.channel;
    if (!voiceChannel) {
      return interaction.reply({
        content: '❌ Kamu harus bergabung ke voice channel terlebih dahulu untuk memutar musik!',
        ephemeral: true
      });
    }

    await interaction.deferReply();

    try {
      const result = await enqueueTrack(interaction.member, interaction.channel, query);
      const { track, position, isPlayingNow } = result;

      const embedDescription = track.playlistNote
        ? `[${track.title}](${track.url})\n\nℹ️ *${track.playlistNote}*`
        : `[${track.title}](${track.url})`;

      const embed = new EmbedBuilder()
        .setColor(EMBED_COLOR)
        .setTitle(isPlayingNow ? '▶️ Sekarang Diputar' : '📥 Ditambahkan ke Antrean')
        .setDescription(embedDescription)
        .addFields(
          { name: '👤 Artis / Uploader', value: track.author || 'Tidak Diketahui', inline: true },
          { name: '⏱️ Durasi', value: track.durationFormatted || '00:00', inline: true },
          {
            name: isPlayingNow ? '🔊 Status' : '🔢 Posisi Antrean',
            value: isPlayingNow ? `Diputar di <#${voiceChannel.id}>` : `#${position}`,
            inline: true
          },
          { name: '🎧 Diminta Oleh', value: `<@${track.requesterId}>`, inline: true }
        )
        .setFooter({ text: 'Gunakan /queue untuk melihat daftar lagu atau /pause untuk jeda.' })
        .setTimestamp();

      if (track.thumbnail) {
        embed.setThumbnail(track.thumbnail);
      }

      await interaction.editReply({ embeds: [embed] });
    } catch (err) {
      await interaction.editReply({
        content: `❌ **Gagal memutar lagu:** ${err.message || 'Terjadi kesalahan saat memproses permintaan audio.'}`
      });
    }
  }
};
