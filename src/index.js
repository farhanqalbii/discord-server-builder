/**
 * Discord Server Builder Bot - Main Entry Point
 * Inisialisasi client Discord, pendaftaran command collection, event listener, dan login bot.
 */

require('dotenv').config();
const { Client, Collection, GatewayIntentBits } = require('discord.js');
const fs = require('fs');
const path = require('path');
const logger = require('./utils/logger');
const { validateEnv } = require('./utils/validation');

// 1. Validasi variabel lingkungan (.env) sebelum memulai
logger.info('=== MEMULAI DISCORD SERVER BUILDER BOT ===');

const envCheck = validateEnv();
if (!envCheck.valid) {
  logger.error('Konfigurasi .env belum lengkap atau belum diisi:');
  envCheck.errors.forEach(err => logger.error(`• ${err}`));
  logger.warn('Petunjuk: Salin file .env.example menjadi .env, lalu isi DISCORD_TOKEN, CLIENT_ID, dan GUILD_ID.');
  logger.warn('Bot tidak dapat dijalankan tanpa token.');
  process.exit(1);
}

// 2. Inisialisasi Client Discord dengan intents yang dibutuhkan
// GatewayIntentBits.Guilds: Manajemen struktur server
// GatewayIntentBits.GuildMembers: Menghitung jumlah manusia dan bot secara akurat (Privileged Intent)
// GatewayIntentBits.GuildVoiceStates: Melacak aktivitas anggota di voice room
// GatewayIntentBits.GuildMessages & MessageContent: Memantau dan membaca konten pesan untuk deteksi link berbahaya (Privileged Intent)
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

// 3. Muat seluruh commands ke dalam client.commands Collection
client.commands = new Collection();
const commandsPath = path.join(__dirname, 'commands');
const commandFiles = fs.readdirSync(commandsPath).filter(file => file.endsWith('.js'));

for (const file of commandFiles) {
  const filePath = path.join(commandsPath, file);
  try {
    const command = require(filePath);
    if ('data' in command && 'execute' in command) {
      client.commands.set(command.data.name, command);
      logger.debug(`Perintah dimuat: /${command.data.name}`);
    } else {
      logger.warn(`File ${file} tidak memiliki properti "data" atau "execute".`);
    }
  } catch (err) {
    logger.error(`Gagal memuat perintah ${file}:`, err);
  }
}
logger.info(`Total ${client.commands.size} perintah slash berhasil dimuat.`);

// 4. Muat seluruh events dari folder events/
const eventsPath = path.join(__dirname, 'events');
const eventFiles = fs.readdirSync(eventsPath).filter(file => file.endsWith('.js'));

for (const file of eventFiles) {
  const filePath = path.join(eventsPath, file);
  try {
    const event = require(filePath);
    if (event.once) {
      client.once(event.name, (...args) => event.execute(...args));
    } else {
      client.on(event.name, (...args) => event.execute(...args));
    }
    logger.debug(`Event dimuat: ${event.name}`);
  } catch (err) {
    logger.error(`Gagal memuat event ${file}:`, err);
  }
}

// 5. Penanganan error global & graceful shutdown
process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled Rejection terdeteksi:', reason);
});

process.on('uncaughtException', (error) => {
  logger.error('Uncaught Exception terdeteksi:', error);
});

async function handleShutdown(signal) {
  logger.info(`Menerima sinyal ${signal}. Menghentikan bot secara aman...`);
  try {
    client.destroy();
    logger.success('Koneksi Discord client ditutup dengan aman.');
  } catch (e) {
    // Abaikan jika sudah tertutup
  }
  process.exit(0);
}

process.on('SIGINT', () => handleShutdown('SIGINT'));
process.on('SIGTERM', () => handleShutdown('SIGTERM'));

// 6. Login ke Discord menggunakan token dari .env
logger.info('Menghubungkan ke Discord Gateway...');
client.login(process.env.DISCORD_TOKEN).catch(err => {
  logger.error('Gagal login ke Discord:', err.message);
  if (err.message.includes('TOKEN_INVALID') || err.message.includes('An invalid token was provided')) {
    logger.error('Token bot yang disediakan di file .env tidak valid.');
    logger.warn('Pastikan kamu menyalin DISCORD_TOKEN dengan benar dari Discord Developer Portal -> Bot -> Reset Token.');
  } else if (err.message.includes('DISALLOWED_INTENTS') || err.message.includes('Privileged intent') || err.code === 'DisallowedIntents') {
    logger.error('Privileged Gateway Intent belum diaktifkan pada akun bot!');
    logger.warn('PANDUAN AKTIVASI INTENT:');
    logger.warn('1. Buka https://discord.com/developers/applications');
    logger.warn('2. Pilih aplikasi bot kamu -> Klik menu "Bot" di bilah kiri.');
    logger.warn('3. Gulir ke bawah ke bagian "Privileged Gateway Intents".');
    logger.warn('4. Aktifkan toggle "SERVER MEMBERS INTENT".');
    logger.warn('5. Klik tombol "Save Changes" di bawah.');
  }
  process.exit(1);
});
