/**
 * Discord Server Builder Bot - /queue Command
 * Menampilkan daftar antrean lagu yang sedang diputar di server.
 */

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { AccessLevel, CommandCategory } = require('../utils/rbac');
const { getQueue, formatDuration } = require('../services/musicService');

const EMBED_COLOR = 0x5865F2;
const ITEMS_PER_PAGE = 10;

module.exports = {
  accessLevel: AccessLevel.MEMBER,
  category: CommandCategory.MUSIC,

  data: new SlashCommandBuilder()
    .setName('queue')
    .setDescription('Lihat daftar antrean lagu saat ini.')
    .addIntegerOption(option =>
      option
        .setName('halaman')
        .setDescription('Nomor halaman antrean yang ingin dilihat.')
        .setMinValue(1)
        .setRequired(false)
    ),

  async execute(interaction) {
    const queueData = getQueue(interaction.guildId);

    if (!queueData || (!queueData.currentSong && queueData.queue.length === 0)) {
      return interaction.reply({
        content: '🎵 Antrean musik sedang kosong. Gunakan `/play` untuk memutar lagu baru!',
        ephemeral: true
      });
    }

    const { currentSong, queue, sessionOwnerId, volume, isPaused } = queueData;
    const totalPages = Math.max(1, Math.ceil(queue.length / ITEMS_PER_PAGE));
    const requestedPage = interaction.options.getInteger('halaman') || 1;
    const page = Math.min(totalPages, Math.max(1, requestedPage));

    const startIndex = (page - 1) * ITEMS_PER_PAGE;
    const pageSongs = queue.slice(startIndex, startIndex + ITEMS_PER_PAGE);

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle('🎶 Daftar Antrean Musik Server')
      .setFooter({
        text: `Halaman ${page}/${totalPages} • Volume: ${volume}% • Sesi DJ: <@${sessionOwnerId}>`
      })
      .setTimestamp();

    let description = '';

    if (currentSong) {
      const statusIcon = isPaused ? '⏸️ [Dijeda]' : '▶️';
      description += `### ${statusIcon} Sekarang Diputar:\n` +
        `**[${currentSong.title}](${currentSong.url})**\n` +
        `⏱️ \`${currentSong.durationFormatted}\` • Diminta oleh <@${currentSong.requesterId}>\n\n` +
        '---\n\n';
    }

    if (queue.length === 0) {
      description += '*Tidak ada lagu lanjutan dalam antrean. Gunakan `/play` untuk menambahkan lagu.*';
    } else {
      description += '### 📑 Antrean Berikutnya:\n';
      description += pageSongs.map((track, idx) => {
        const itemNumber = startIndex + idx + 1;
        return `**${itemNumber}.** [${track.title}](${track.url}) ` +
          `(\`${track.durationFormatted}\`) • <@${track.requesterId}>`;
      }).join('\n');

      const totalDuration = queue.reduce((acc, curr) => acc + (curr.duration || 0), 0);
      description += `\n\n📊 **Total ${queue.length} lagu** dalam antrean (± ${formatDuration(totalDuration)})`;
    }

    embed.setDescription(description);

    await interaction.reply({ embeds: [embed] });
  }
};
