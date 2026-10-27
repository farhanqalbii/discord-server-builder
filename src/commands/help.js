/**
 * Discord Server Builder Bot - /help Command
 * Menampilkan panduan penggunaan bot, daftar perintah, dan prinsip keamanan.
 */

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');

const EMBED_COLOR = 0x5865F2;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('Tampilkan daftar perintah bot dan panduan cara menggunakannya.'),

  async execute(interaction) {
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle('📖 Panduan & Perintah Discord Server Builder')
      .setDescription(
        'Bot ini dirancang untuk membantu administrator membangun dan mengelola struktur server Discord secara otomatis, cepat, dan aman.\n\n' +
        '### 🛠️ Daftar Perintah (Slash Commands):\n' +
        '• `/setup`\n' +
        '  Membuka panel interaktif Server Builder untuk memilih template, melihat pratinjau, dan membangun kategori, channel, serta role secara otomatis.\n\n' +
        '• `/build-preview`\n' +
        '  Melihat pratinjau struktur template lengkap (kategori, channel, role) tanpa melakukan perubahan apa pun pada server.\n\n' +
        '• `/build-cancel`\n' +
        '  Membatalkan proses pembangunan server yang sedang berjalan secara aman.\n\n' +
        '• `/server-backup`\n' +
        '  Menyimpan snapshot struktur server (role, kategori, channel, dan permission) ke disk lokal.\n\n' +
        '• `/server-restore`\n' +
        '  Memulihkan struktur server dari snapshot backup secara non-destruktif.\n\n' +
        '• `/serverinfo`\n' +
        '  Menampilkan informasi dan statistik lengkap seputar server ini.\n\n' +
        '• `/stats`\n' +
        '  Menampilkan ringkasan angka statistik aktual server (Total, Manusia, Bot, dan Di Voice).\n\n' +
        '• `/stats-setup`\n' +
        '  Membuat kategori dan channel voice statistik dinamis di server secara aman.\n\n' +
        '• `/stats-refresh`\n' +
        '  Memperbarui nama channel statistik secara instan dan manual.\n\n' +
        '• `/stats-disable`\n' +
        '  Menonaktifkan pembaruan otomatis statistik tanpa menghapus channel.\n\n' +
        '• `/kick`\n' +
        '  Mengeluarkan anggota dari server dengan validasi hierarki role, DM notifikasi, dan pencatatan di #moderation-logs.\n\n' +
        '• `/welcome-setup`\n' +
        '  Mengatur channel welcome dan goodbye untuk pesan otomatis anggota baru dan yang keluar.\n\n' +
        '• `/welcome-test`\n' +
        '  Menguji tampilan pesan welcome dan goodbye secara aman tanpa member palsu.\n\n' +
        '• `/role-gate-setup`\n' +
        '  Mengonfigurasi sistem onboarding, mengunci kategori komunitas dari @everyone, dan memasang panel persetujuan aturan serta pilihan role.\n\n' +
        '• `/role-gate-preview`\n' +
        '  Melihat rencana penguncian kategori dan panel onboarding tanpa mengubah izin apa pun.\n\n' +
        '• `/role-gate-refresh`\n' +
        '  Menyinkronkan dan memperbarui panel onboarding yang ada tanpa membuat duplikat pesan.\n\n' +
        '• `/role-gate-status`\n' +
        '  Menampilkan status konfigurasi Role Gate, ID role, channel, dan pemeriksaan permission bot.\n\n' +
        '• `/ping`\n' +
        '  Memeriksa status koneksi bot dan latensi WebSocket Discord.\n\n' +
        '• `/help`\n' +
        '  Menampilkan panduan ini.\n\n' +
        '### 🛡️ Prinsip Keamanan & Non-Destruktif:\n' +
        '1. **Hanya Admin:** Hanya pemilik server atau anggota berizin Administrator yang dapat menjalankan `/setup`, `/server-backup`, dan `/server-restore`.\n' +
        '2. **Non-Destruktif:** Bot tidak pernah menghapus channel atau role yang sudah ada.\n' +
        '3. **Anti-Duplikasi:** Jika nama kategori, channel, atau role sudah ada, bot akan menggunakannya kembali.\n' +
        '4. **Rate Limit Safe:** Proses pembuatan dilakukan bertahap dengan jeda aman agar tidak terkena pemblokiran Discord API.'
      )
      .setFooter({ text: 'Server Builder Bot • Dibuat dengan discord.js' })
      .setTimestamp();

    await interaction.reply({ embeds: [embed] });
  }
};
