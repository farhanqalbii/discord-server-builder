/**
 * Discord Server Builder Bot - Autonomous Recommendation Configuration & State Storage
 * Menyimpan konfigurasi fitur rekomendasi otomatis per Guild dan riwayat posting (deduplikasi)
 * secara persisten di data/recommendation-config.json dan data/recommendation-state.json.
 */

const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger');

const CONFIG_DIR = path.join(process.cwd(), 'data');
const CONFIG_FILE = path.join(CONFIG_DIR, 'recommendation-config.json');
const STATE_FILE = path.join(CONFIG_DIR, 'recommendation-state.json');

// Default konfigurasi
const DEFAULT_CONFIG = {
  enabled: false,
  channelId: null,
  pollingIntervalHours: 4,
  scoringThreshold: 60,
  categories: ['film', 'series', 'drakor'],
  updatedAt: null
};

/**
 * Memastikan direktori data/ tersedia
 */
function ensureDirExists() {
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
  }
}

/**
 * Membaca seluruh konfigurasi rekomendasi dari disk
 * @returns {Record<string, object>}
 */
function loadAllRecommendationConfigs() {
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
    logger.error('Gagal membaca data/recommendation-config.json:', err.message);
    return {};
  }
}

/**
 * Menyimpan seluruh konfigurasi rekomendasi ke disk
 * @param {Record<string, object>} configs
 */
function saveAllRecommendationConfigs(configs) {
  ensureDirExists();
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(configs, null, 2), 'utf8');
  } catch (err) {
    logger.error('Gagal menulis data/recommendation-config.json:', err.message);
  }
}

/**
 * Mengambil konfigurasi rekomendasi untuk guild tertentu
 * @param {string} guildId
 * @returns {object}
 */
function getGuildRecommendationConfig(guildId) {
  if (!guildId) return { ...DEFAULT_CONFIG };
  const configs = loadAllRecommendationConfigs();
  const existing = configs[guildId] || {};

  return {
    ...DEFAULT_CONFIG,
    ...existing,
    guildId
  };
}

/**
 * Menyimpan konfigurasi rekomendasi untuk guild tertentu
 * @param {string} guildId
 * @param {object} newConfig
 * @returns {object}
 */
function saveGuildRecommendationConfig(guildId, newConfig) {
  if (!guildId) throw new Error('guildId diperlukan untuk menyimpan konfigurasi rekomendasi.');
  const configs = loadAllRecommendationConfigs();
  const existing = configs[guildId] || {};

  configs[guildId] = {
    ...DEFAULT_CONFIG,
    ...existing,
    ...newConfig,
    guildId,
    updatedAt: new Date().toISOString()
  };

  saveAllRecommendationConfigs(configs);
  return configs[guildId];
}

/**
 * Mendapatkan seluruh guild yang mengaktifkan fitur rekomendasi
 * @returns {Array<object>}
 */
function getAllActiveRecommendationConfigs() {
  const configs = loadAllRecommendationConfigs();
  return Object.values(configs).filter(cfg => cfg && cfg.enabled === true);
}

/**
 * Membaca seluruh state riwayat rekomendasi dari disk
 * @returns {Record<string, object>}
 */
function loadAllRecommendationStates() {
  ensureDirExists();
  if (!fs.existsSync(STATE_FILE)) {
    return {};
  }

  try {
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    if (!raw || raw.trim() === '') return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch (err) {
    logger.error('Gagal membaca data/recommendation-state.json:', err.message);
    return {};
  }
}

/**
 * Menyimpan seluruh state riwayat rekomendasi ke disk
 * @param {Record<string, object>} states
 */
function saveAllRecommendationStates(states) {
  ensureDirExists();
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(states, null, 2), 'utf8');
  } catch (err) {
    logger.error('Gagal menulis data/recommendation-state.json:', err.message);
  }
}

/**
 * Mengambil state riwayat rekomendasi untuk guild tertentu
 * @param {string} guildId
 * @returns {{ postedItems: Record<string, object>, lastScanAt: string|null, lastAttemptAt: string|null, lastAttemptStatus: string|null, nextScanAt: string|null, totalPosted: number }}
 */
function getGuildRecommendationState(guildId) {
  if (!guildId) return { postedItems: {}, lastScanAt: null, lastAttemptAt: null, lastAttemptStatus: null, nextScanAt: null, totalPosted: 0 };
  const states = loadAllRecommendationStates();
  const existing = states[guildId] || {};

  return {
    postedItems: existing.postedItems || {},
    lastScanAt: existing.lastScanAt || null,
    lastAttemptAt: existing.lastAttemptAt || null,
    lastAttemptStatus: existing.lastAttemptStatus || null,
    nextScanAt: existing.nextScanAt || null,
    totalPosted: typeof existing.totalPosted === 'number' ? existing.totalPosted : Object.keys(existing.postedItems || {}).length
  };
}

/**
 * Menyimpan state riwayat rekomendasi untuk guild tertentu
 * @param {string} guildId
 * @param {object} newState
 */
function saveGuildRecommendationState(guildId, newState) {
  if (!guildId) return;
  const states = loadAllRecommendationStates();
  states[guildId] = {
    ...states[guildId],
    ...newState,
    guildId,
    updatedAt: new Date().toISOString()
  };
  saveAllRecommendationStates(states);
}

/**
 * Menghasilkan kunci unik identitas media untuk deduplikasi
 * @param {string} mediaType - 'movie' | 'tv'
 * @param {number|string} tmdbId
 * @param {string} category - 'film' | 'series' | 'drakor'
 * @returns {string}
 */
function getItemKey(mediaType, tmdbId, category) {
  return `${mediaType}_${tmdbId}_${category}`.toLowerCase();
}

/**
 * Memeriksa apakah media sudah pernah direkomendasikan pada guild ini
 * Mempertimbangkan perubahan signifikan (misal: penambahan season baru)
 * @param {string} guildId
 * @param {string} mediaType
 * @param {number|string} tmdbId
 * @param {string} category
 * @param {object} [currentFingerprint]
 * @returns {boolean} true jika SUDAH diposting dan tidak ada perubahan signifikan
 */
function isItemAlreadyPosted(guildId, mediaType, tmdbId, category, currentFingerprint = {}) {
  const state = getGuildRecommendationState(guildId);
  const key = getItemKey(mediaType, tmdbId, category);
  const existing = state.postedItems[key];

  if (!existing) {
    return false; // Belum pernah diposting
  }

  // Jika ada perubahan signifikan (misal jumlah season bertambah pada serial), izinkan diposting ulang
  if (currentFingerprint && existing.fingerprint) {
    const prevSeasons = existing.fingerprint.seasonCount || 0;
    const currSeasons = currentFingerprint.seasonCount || 0;
    if (currSeasons > prevSeasons && prevSeasons > 0) {
      logger.info(`[RECOMMENDATION] Judul "${existing.title}" terdeteksi memiliki season baru (${prevSeasons} -> ${currSeasons}). Layak dievaluasi kembali.`);
      return false;
    }
  }

  return true; // Sudah pernah diposting tanpa perubahan signifikan
}

/**
 * Mencatat item yang berhasil diposting ke channel Discord
 * @param {string} guildId
 * @param {object} item - Objek kandidat rekomendasi
 * @param {string|null} messageId - ID pesan Discord
 */
function recordPostedItem(guildId, item, messageId = null) {
  if (!guildId || !item) return;
  const state = getGuildRecommendationState(guildId);
  const key = getItemKey(item.mediaType, item.tmdbId, item.category);

  const existing = state.postedItems[key];
  const now = new Date().toISOString();

  state.postedItems[key] = {
    id: key,
    tmdbId: item.tmdbId,
    mediaType: item.mediaType,
    category: item.category,
    title: item.title,
    firstSeenAt: existing?.firstSeenAt || now,
    lastPostedAt: now,
    messageId: messageId || existing?.messageId || null,
    score: item.score || 0,
    fingerprint: {
      seasonCount: item.seasonCount || 0,
      status: item.status || 'unknown',
      releaseYear: item.releaseYear || null
    }
  };

  state.totalPosted = Object.keys(state.postedItems).length;
  // Catatan: lastScanAt dikelola secara terpusat oleh recommendationScheduler saat pemindaian berhasil (status success).
  // Jangan mengubah lastScanAt di sini agar status partial/gagal tidak menimpa lastScanAt.

  saveGuildRecommendationState(guildId, state);
}

module.exports = {
  CONFIG_FILE,
  STATE_FILE,
  DEFAULT_CONFIG,
  getItemKey,
  getGuildRecommendationConfig,
  saveGuildRecommendationConfig,
  getAllActiveRecommendationConfigs,
  getGuildRecommendationState,
  saveGuildRecommendationState,
  isItemAlreadyPosted,
  recordPostedItem
};
