/**
 * Discord Server Builder Bot - Stats Configuration Storage
 * Menyimpan konfigurasi dan ID channel statistik per Guild secara persisten di data/stats-config.json.
 */

const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger');

const CONFIG_DIR = path.join(process.cwd(), 'data');
const CONFIG_FILE = path.join(CONFIG_DIR, 'stats-config.json');

/**
 * Memastikan direktori data/ ada
 */
function ensureDirExists() {
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
  }
}

/**
 * Membaca seluruh konfigurasi statistik dari disk
 * @returns {Record<string, object>}
 */
function loadAllConfigs() {
  ensureDirExists();
  if (!fs.existsSync(CONFIG_FILE)) {
    return {};
  }

  try {
    const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
    if (!raw || raw.trim() === '') return {};
    return JSON.parse(raw);
  } catch (err) {
    logger.error('Gagal membaca data/stats-config.json:', err.message);
    return {};
  }
}

/**
 * Menyimpan seluruh konfigurasi statistik ke disk
 * @param {Record<string, object>} configs 
 */
function saveAllConfigs(configs) {
  ensureDirExists();
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(configs, null, 2), 'utf8');
  } catch (err) {
    logger.error('Gagal menulis data/stats-config.json:', err.message);
  }
}

/**
 * Mengambil konfigurasi statistik untuk guild tertentu
 * @param {string} guildId 
 * @returns {object|null}
 */
function getGuildStatsConfig(guildId) {
  if (!guildId) return null;
  const configs = loadAllConfigs();
  return configs[guildId] || null;
}

/**
 * Menyimpan atau memperbarui konfigurasi statistik untuk guild tertentu
 * @param {string} guildId 
 * @param {object} newConfig 
 * @returns {object}
 */
function saveGuildStatsConfig(guildId, newConfig) {
  if (!guildId) throw new Error('guildId diperlukan untuk menyimpan konfigurasi stats.');
  const configs = loadAllConfigs();
  const existing = configs[guildId] || {};

  configs[guildId] = {
    ...existing,
    ...newConfig,
    guildId,
    updatedAt: new Date().toISOString()
  };

  saveAllConfigs(configs);
  return configs[guildId];
}

/**
 * Menonaktifkan pembaruan otomatis statistik untuk suatu guild
 * @param {string} guildId 
 * @returns {boolean}
 */
function disableGuildStats(guildId) {
  const config = getGuildStatsConfig(guildId);
  if (!config) return false;
  config.enabled = false;
  saveGuildStatsConfig(guildId, config);
  return true;
}

/**
 * Mengaktifkan kembali pembaruan otomatis statistik untuk suatu guild
 * @param {string} guildId 
 * @returns {boolean}
 */
function enableGuildStats(guildId) {
  const config = getGuildStatsConfig(guildId);
  if (!config) return false;
  config.enabled = true;
  saveGuildStatsConfig(guildId, config);
  return true;
}

/**
 * Mengambil daftar seluruh konfigurasi statistik yang aktif (enabled !== false)
 * @returns {Array<object>}
 */
function getAllActiveGuildStats() {
  const configs = loadAllConfigs();
  return Object.values(configs).filter(cfg => cfg && cfg.enabled !== false);
}

module.exports = {
  CONFIG_FILE,
  loadAllConfigs,
  saveAllConfigs,
  getGuildStatsConfig,
  saveGuildStatsConfig,
  disableGuildStats,
  enableGuildStats,
  getAllActiveGuildStats
};
