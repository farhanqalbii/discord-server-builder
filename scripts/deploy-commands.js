/**
 * Discord Server Builder Bot - Deploy Slash Commands
 * Mendaftarkan slash commands ke Discord REST API.
 */

require('dotenv').config();
const { REST, Routes } = require('discord.js');
const fs = require('fs');
const path = require('path');
const logger = require('../src/utils/logger');
const { validateEnv } = require('../src/utils/validation');

async function deployCommands() {
  logger.info('=== REGISTRASI SLASH COMMAND DISCORD ===');

  // Validasi konfigurasi .env
  const envValidation = validateEnv();
  if (!envValidation.valid) {
    logger.error('Konfigurasi .env belum lengkap atau belum valid:');
    envValidation.errors.forEach(err => logger.error(`• ${err}`));
    logger.warn('Harap buka file .env dan isi token serta ID yang sesuai.');
    process.exit(1);
  }

  const token = process.env.DISCORD_TOKEN;
  const clientId = process.env.CLIENT_ID;
  const guildId = process.env.GUILD_ID;

  // Baca semua command file dari src/commands/
  const commands = [];
  const commandsPath = path.join(__dirname, '..', 'src', 'commands');
  const commandFiles = fs.readdirSync(commandsPath).filter(file => file.endsWith('.js'));

  for (const file of commandFiles) {
    const filePath = path.join(commandsPath, file);
    const command = require(filePath);
    if ('data' in command && 'execute' in command) {
      commands.push(command.data.toJSON());
      logger.info(`Memuat perintah: /${command.data.name}`);
    } else {
      logger.warn(`File ${file} tidak memiliki properti "data" atau "execute" yang valid.`);
    }
  }

  const rest = new REST({ version: '10' }).setToken(token);

  try {
    logger.info(`Memulai pendaftaran ${commands.length} slash commands ke Discord...`);

    if (guildId && guildId.trim() !== '') {
      // Registrasi khusus Guild (Instan untuk testing development!)
      logger.info(`Mendaftarkan commands ke server pengujian (GUILD_ID: ${guildId})...`);
      const data = await rest.put(
        Routes.applicationGuildCommands(clientId, guildId),
        { body: commands }
      );
      logger.success(`Berhasil mendaftarkan ${data.length} slash commands ke server (GUILD_ID: ${guildId})!`);
      logger.info('Command akan langsung muncul di server Discord tersebut.');
    } else {
      // Registrasi Global (Muncul di semua server, memakan waktu propagasi hingga 1 jam)
      logger.info('GUILD_ID tidak ditemukan. Mendaftarkan commands secara GLOBAL...');
      const data = await rest.put(
        Routes.applicationCommands(clientId),
        { body: commands }
      );
      logger.success(`Berhasil mendaftarkan ${data.length} slash commands secara global!`);
      logger.info('Catatan: Slash command global memerlukan waktu propagasi hingga 1 jam untuk muncul di seluruh server.');
    }

    logger.success('Registrasi slash command selesai dengan sukses.');
  } catch (error) {
    logger.error('Gagal mendaftarkan slash command ke Discord API:', error);
    if (error.code === 50001) {
      logger.warn('Error 50001: Bot tidak memiliki akses ke Guild tersebut atau belum diundang.');
    } else if (error.status === 401) {
      logger.warn('Error 401: Token bot tidak valid (Unauthorized). Periksa kembali DISCORD_TOKEN di .env.');
    }
    process.exit(1);
  }
}

deployCommands();
