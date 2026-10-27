/**
 * Discord Server Builder Bot - /ping Command
 * Memeriksa status aktif bot dan latensi WebSocket Discord.
 */

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');

const EMBED_COLOR = 0x5865F2;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Periksa latensi bot dan koneksi WebSocket Discord.'),

  async execute(interaction) {
    const sent = await interaction.reply({
      content: '🏓 Mengukur latensi...',
      fetchReply: true
    });

    const roundtrip = sent.createdTimestamp - interaction.createdTimestamp;
    const wsPing = interaction.client.ws.ping;

    // Evaluasi status koneksi
    let statusText = '🟢 Sangat Baik';
    if (roundtrip > 250 || wsPing > 200) {
      statusText = '🟡 Sedang';
    }
    if (roundtrip > 500 || wsPing > 400) {
      statusText = '🔴 Tinggi';
    }

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle('🏓 Pong! Status Koneksi Bot')
      .addFields(
        { name: '⚡ Latensi Bot (Roundtrip)', value: `\`${roundtrip}ms\``, inline: true },
        { name: '🌐 WebSocket Ping', value: `\`${wsPing}ms\``, inline: true },
        { name: '📊 Status Sinyal', value: statusText, inline: true }
      )
      .setFooter({ text: 'Discord Server Builder Bot' })
      .setTimestamp();

    await interaction.editReply({
      content: null,
      embeds: [embed]
    });
  }
};
