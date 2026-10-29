/**
 * Discord Server Builder Bot - /nowplaying Command
 * Menampilkan detail lengkap lagu yang sedang diputar beserta progress bar real-time.
 */

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { AccessLevel, CommandCategory } = require('../utils/rbac');
const { getNowPlaying } = require('../services/musicService');

const EMBED_COLOR = 0x5865F2;

module.exports = {
  accessLevel: AccessLevel.MEMBER,
  category: CommandCategory.MUSIC,

  data: new SlashCommandBuilder()
    .setName('nowplaying')
    .setDescription('Tampilkan informasi detail lagu yang sedang diputar.'),

  async execute(interaction) {
    const np = getNowPlaying(interaction.guildId);

    if (!np || !np.song) {
      return interaction.reply({
        content: '🔇 Saat ini tidak ada lagu yang sedang diputar. Gunakan `/play` untuk memulai musik!',
        ephemeral: true
      });
    }

    const { song, isPaused, volume, progressBar, sessionOwnerId, queueLength } = np;
    const statusText = isPaused ? '⏸️ Dijeda' : '▶️ Sedang Diputar';

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle(`${statusText}: ${song.title}`)
      .setURL(song.url)
      .setDescription(`${progressBar}\n\n`)
      .addFields(
        { name: '👤 Artis / Uploader', value: song.author || 'Tidak Diketahui', inline: true },
        { name: '⏱️ Total Durasi', value: song.durationFormatted || '00:00', inline: true },
        { name: '🔊 Volume', value: `${volume}%`, inline: true },
        { name: '🎧 Diminta Oleh', value: `<@${song.requesterId}>`, inline: true },
        { name: '👑 Pemilik Sesi (DJ)', value: `<@${sessionOwnerId}>`, inline: true },
        { name: '📑 Lagu Selanjutnya', value: `${queueLength} lagu`, inline: true }
      )
      .setFooter({ text: 'Gunakan /pause untuk jeda, /skip untuk lagu berikutnya, atau /queue untuk melihat daftar.' })
      .setTimestamp();

    if (song.thumbnail) {
      embed.setThumbnail(song.thumbnail);
    }

    await interaction.reply({ embeds: [embed] });
  }
};
