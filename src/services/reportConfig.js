/**
 * Discord Server Builder Bot - Report Configuration Storage
 * Menyimpan konfigurasi ID channel penampung laporan per Guild secara persisten di data/report-config.json.
 */

const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger');

const CONFIG_DIR = path.join(process.cwd(), 'data');
const CONFIG_FILE = path.join(CONFIG_DIR, 'report-config.json');

/**
 * Memastikan direktori data/ tersedia
 */
function ensureDirExists() {
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
  }
}

/**
 * Membaca seluruh konfigurasi report dari disk
 * @returns {Record<string, { channelId: string, updatedAt: string }>}
 */
function loadAllReportConfigs() {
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
    logger.error('Gagal membaca data/report-config.json:', err.message);
    return {};
  }
}

/**
 * Menyimpan seluruh konfigurasi report ke disk
 * @param {Record<string, object>} configs
 */
function saveAllReportConfigs(configs) {
  ensureDirExists();
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(configs, null, 2), 'utf8');
  } catch (err) {
    logger.error('Gagal menulis data/report-config.json:', err.message);
  }
}

/**
 * Mengambil konfigurasi channel laporan untuk guild tertentu
 * @param {string} guildId
 * @returns {{ channelId: string, updatedAt?: string }|null}
 */
function getReportConfig(guildId) {
  if (!guildId) return null;
  const configs = loadAllReportConfigs();
  return configs[guildId] || null;
}

/**
 * Menyimpan atau memperbarui konfigurasi channel laporan untuk guild tertentu
 * @param {string} guildId
 * @param {string} channelId
 * @returns {{ channelId: string, updatedAt: string }}
 */
function setReportConfig(guildId, channelId) {
  if (!guildId || !channelId) {
    throw new Error('guildId dan channelId wajib diisi.');
  }

  const configs = loadAllReportConfigs();
  configs[guildId] = {
    channelId,
    updatedAt: new Date().toISOString()
  };

  saveAllReportConfigs(configs);
  logger.info(`[ReportConfig] Channel laporan untuk guild ${guildId} disetel ke ${channelId}`);
  return configs[guildId];
}

/**
 * Menghapus konfigurasi channel laporan untuk guild tertentu
 * @param {string} guildId
 * @returns {boolean}
 */
function clearReportConfig(guildId) {
  if (!guildId) return false;
  const configs = loadAllReportConfigs();
  if (configs[guildId]) {
    delete configs[guildId];
    saveAllReportConfigs(configs);
    logger.info(`[ReportConfig] Konfigurasi laporan untuk guild ${guildId} dihapus`);
    return true;
  }
  return false;
}

module.exports = {
  getReportConfig,
  setReportConfig,
  clearReportConfig,
  loadAllReportConfigs,
  saveAllReportConfigs
};
