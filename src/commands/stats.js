/**
 * Discord Server Builder Bot - /stats Command
 * Menampilkan ringkasan angka statistik aktual server (Total, Manusia, Bot, dan Dalam Voice).
 */

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { calculateGuildStats } = require('../services/statsService');
const { getGuildStatsConfig } = require('../services/statsConfig');

const EMBED_COLOR = 0x5865F2;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('stats')
    .setDescription('Tampilkan ringkasan statistik aktual anggota dan aktivitas voice server ini.'),

  async execute(interaction) {
    const { guild } = interaction;
    await interaction.deferReply();

    const stats = await calculateGuildStats(guild);
    const config = getGuildStatsConfig(guild.id);

    const isAutoUpdateActive = config && config.enabled !== false;
    const categoryStatus = config && config.categoryId ? `Aktif (\`${config.categoryId}\`)` : 'Belum diatur';

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle(`📊 Statistik Server: ${guild.name}`)
      .setThumbnail(guild.iconURL({ dynamic: true, size: 256 }) || null)
      .setDescription(
        'Berikut adalah data statistik anggota dan aktivitas terkini di server ini:\n\n' +
        `• 👥 **Total Anggota:** **${stats.totalMembers}** member\n` +
        `• 🧑 **Anggota Manusia:** **${stats.humans}** orang\n` +
        `• 🤖 **Akun Bot:** **${stats.bots}** bot\n` +
        `• 🎙️ **Sedang di Voice:** **${stats.inVoice}** member aktif\n\n` +
        `**Status Sistem Voice Stats:**\n` +
        `• Pembaruan Otomatis: **${isAutoUpdateActive ? '🟢 Aktif' : '🔴 Nonaktif'}**\n` +
        `• Kategori Stats: ${categoryStatus}\n` +
        (stats.isAccurate ? '✅ *Data dihitung secara presisi dari Discord Member Manager.*' : '⚠️ *Sebagian data diambil dari cache. Pastikan Server Members Intent aktif di Developer Portal.*')
      )
      .setFooter({ text: 'Jalankan /stats-refresh untuk memperbarui nama channel stats sekarang' })
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  }
};
