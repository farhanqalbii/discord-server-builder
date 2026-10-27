/**
 * Discord Server Builder Bot - Welcome & Goodbye Configuration Storage
 * Menyimpan pengaturan channel welcome dan goodbye per Guild di data/welcome-config.json.
 */

const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger');

const CONFIG_DIR = path.join(process.cwd(), 'data');
const CONFIG_FILE = path.join(CONFIG_DIR, 'welcome-config.json');

/**
 * Memastikan direktori data/ ada
 */
function ensureDirExists() {
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
  }
}

/**
 * Membaca seluruh konfigurasi welcome dari disk
 * @returns {Record<string, object>}
 */
function loadAllWelcomeConfigs() {
  ensureDirExists();
  if (!fs.existsSync(CONFIG_FILE)) {
    return {};
  }

  try {
    const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
    if (!raw || raw.trim() === '') return {};
    return JSON.parse(raw);
  } catch (err) {
    logger.error('Gagal membaca data/welcome-config.json:', err.message);
    return {};
  }
}

/**
 * Menyimpan seluruh konfigurasi welcome ke disk
 * @param {Record<string, object>} configs 
 */
function saveAllWelcomeConfigs(configs) {
  ensureDirExists();
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(configs, null, 2), 'utf8');
  } catch (err) {
    logger.error('Gagal menulis data/welcome-config.json:', err.message);
  }
}

/**
 * Mengambil konfigurasi welcome untuk guild tertentu
 * @param {string} guildId 
 * @returns {object|null}
 */
function getWelcomeConfig(guildId) {
  if (!guildId) return null;
  const configs = loadAllWelcomeConfigs();
  return configs[guildId] || null;
}

/**
 * Menyimpan atau memperbarui konfigurasi welcome untuk guild tertentu
 * @param {string} guildId 
 * @param {object} newConfig 
 * @returns {object}
 */
function saveWelcomeConfig(guildId, newConfig) {
  if (!guildId) throw new Error('guildId diperlukan untuk menyimpan konfigurasi welcome.');
  const configs = loadAllWelcomeConfigs();
  const existing = configs[guildId] || {};

  configs[guildId] = {
    ...existing,
    ...newConfig,
    guildId,
    updatedAt: new Date().toISOString()
  };

  saveAllWelcomeConfigs(configs);
  return configs[guildId];
}

/**
 * Menghapus konfigurasi welcome untuk guild tertentu
 * @param {string} guildId 
 * @returns {boolean}
 */
function deleteWelcomeConfig(guildId) {
  if (!guildId) return false;
  const configs = loadAllWelcomeConfigs();
  if (configs[guildId]) {
    delete configs[guildId];
    saveAllWelcomeConfigs(configs);
    return true;
  }
  return false;
}

/**
 * Helper pencari channel yang kompatibel dengan Discord Collection maupun Map standar
 */
function findChannelInCache(cache, predicate) {
  if (!cache) return null;
  if (typeof cache.find === 'function') {
    return cache.find(predicate) || null;
  }
  for (const [id, c] of cache) {
    if (predicate(c)) return c;
  }
  return null;
}

/**
 * Mencari channel Welcome yang valid untuk guild (dari config atau fallback channel bernama 'welcome')
 * @param {import('discord.js').Guild} guild 
 * @returns {import('discord.js').TextChannel|null}
 */
function resolveWelcomeChannel(guild) {
  if (!guild || !guild.channels || !guild.channels.cache) return null;
  const config = getWelcomeConfig(guild.id);

  if (config && config.welcomeChannelId) {
    const ch = guild.channels.cache.get(config.welcomeChannelId);
    if (ch && ch.isTextBased()) return ch;
  }

  // Fallback: cari channel teks yang namanya memuat kata 'welcome'
  const fallback = findChannelInCache(
    guild.channels.cache,
    c => c && c.isTextBased() && c.name.toLowerCase().includes('welcome')
  );
  return fallback || null;
}

/**
 * Mencari channel Goodbye yang valid untuk guild (dari config atau fallback channel bernama 'goodbye')
 * @param {import('discord.js').Guild} guild 
 * @returns {import('discord.js').TextChannel|null}
 */
function resolveGoodbyeChannel(guild) {
  if (!guild || !guild.channels || !guild.channels.cache) return null;
  const config = getWelcomeConfig(guild.id);

  if (config && config.goodbyeChannelId) {
    const ch = guild.channels.cache.get(config.goodbyeChannelId);
    if (ch && ch.isTextBased()) return ch;
  }

  // Fallback: cari channel teks yang namanya memuat kata 'goodbye' atau 'keluar'
  const fallback = findChannelInCache(
    guild.channels.cache,
    c => c && c.isTextBased() && (c.name.toLowerCase().includes('goodbye') || c.name.toLowerCase().includes('keluar'))
  );
  return fallback || null;
}

/**
 * Mencari channel Moderation Logs yang valid untuk guild (bernama 'moderation-logs' atau 'mod-logs')
 * @param {import('discord.js').Guild} guild 
 * @returns {import('discord.js').TextChannel|null}
 */
function resolveModLogChannel(guild) {
  if (!guild || !guild.channels || !guild.channels.cache) return null;
  const ch = findChannelInCache(
    guild.channels.cache,
    c => c && c.isTextBased() && (c.name.toLowerCase().includes('moderation-logs') || c.name.toLowerCase().includes('mod-log'))
  );
  return ch || null;
}

module.exports = {
  CONFIG_FILE,
  loadAllWelcomeConfigs,
  saveAllWelcomeConfigs,
  getWelcomeConfig,
  saveWelcomeConfig,
  deleteWelcomeConfig,
  resolveWelcomeChannel,
  resolveGoodbyeChannel,
  resolveModLogChannel
};
