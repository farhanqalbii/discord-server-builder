/**
 * Discord Server Builder Bot - Staff Bot-Commands Configuration Storage
 * Menyimpan konfigurasi channel khusus pengurus (#bot-commands) dan role pengurus per Guild
 * secara persisten di data/staff-command-config.json.
 */

const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger');

const CONFIG_DIR = path.join(process.cwd(), 'data');
const CONFIG_FILE = path.join(CONFIG_DIR, 'staff-command-config.json');

/**
 * Memastikan direktori data/ tersedia
 */
function ensureDirExists() {
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
  }
}

/**
 * Membaca seluruh konfigurasi staff-command dari disk
 * @returns {Record<string, { channelId: string, staffRoleId?: string|null, updatedAt: string }>}
 */
function loadAllStaffCommandConfigs() {
  ensureDirExists();
  if (!fs.existsSync(CONFIG_FILE)) {
    return {};
  }

  try {
    const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
    if (!raw || raw.trim() === '') return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch (err) {
    logger.error('Gagal membaca data/staff-command-config.json:', err.message);
    return {};
  }
}

/**
 * Menyimpan seluruh konfigurasi staff-command ke disk
 * @param {Record<string, object>} configs
 */
function saveAllStaffCommandConfigs(configs) {
  ensureDirExists();
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(configs, null, 2), 'utf8');
  } catch (err) {
    logger.error('Gagal menulis data/staff-command-config.json:', err.message);
  }
}

/**
 * Mengambil konfigurasi channel bot-commands untuk guild tertentu
 * @param {string} guildId
 * @returns {{ channelId: string, staffRoleId?: string|null, updatedAt?: string }|null}
 */
function getStaffCommandConfig(guildId) {
  if (!guildId) return null;
  const configs = loadAllStaffCommandConfigs();
  return configs[guildId] || null;
}

/**
 * Menyimpan atau memperbarui konfigurasi channel bot-commands untuk guild tertentu
 * @param {string} guildId
 * @param {{ channelId: string, staffRoleId?: string|null }} config
 * @returns {{ channelId: string, staffRoleId: string|null, updatedAt: string }}
 */
function setStaffCommandConfig(guildId, { channelId, staffRoleId = null }) {
  if (!guildId || !channelId) {
    throw new Error('guildId dan channelId wajib diisi.');
  }

  const configs = loadAllStaffCommandConfigs();
  configs[guildId] = {
    channelId,
    staffRoleId: staffRoleId || null,
    updatedAt: new Date().toISOString()
  };

  saveAllStaffCommandConfigs(configs);
  logger.info(`[StaffCommandConfig] Channel bot-commands untuk guild ${guildId} disetel ke ${channelId}`);
  return configs[guildId];
}

/**
 * Menghapus konfigurasi channel bot-commands untuk guild tertentu
 * @param {string} guildId
 * @returns {boolean}
 */
function clearStaffCommandConfig(guildId) {
  if (!guildId) return false;
  const configs = loadAllStaffCommandConfigs();
  if (configs[guildId]) {
    delete configs[guildId];
    saveAllStaffCommandConfigs(configs);
    logger.info(`[StaffCommandConfig] Konfigurasi bot-commands untuk guild ${guildId} dihapus`);
    return true;
  }
  return false;
}

module.exports = {
  getStaffCommandConfig,
  setStaffCommandConfig,
  clearStaffCommandConfig,
  loadAllStaffCommandConfigs,
  saveAllStaffCommandConfigs
};
