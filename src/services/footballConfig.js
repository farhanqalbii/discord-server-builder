/**
 * Discord Server Builder Bot - Football Info Configuration & Persistent Storage
 * Mengelola konfigurasi guild, riwayat notifikasi, global rate limit, rolling 24h request budget,
 * shared persistent cache, match fingerprinting berbasis WIB, dan persistent Active Match Watchlist
 * di data/football-config.json dan data/football-state.json.
 */

const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger');

const DATA_DIR = path.join(process.cwd(), 'data');
const CONFIG_FILE = path.join(DATA_DIR, 'football-config.json');
const STATE_FILE = path.join(DATA_DIR, 'football-state.json');

// Kuota rolling 24 jam aplikasi
const MAX_ROLLING_REQUESTS = 80;
const RESERVED_PRIORITY_REQUESTS = 20;
const ROLLING_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 jam
const CACHE_VERSION = 'v2';

const DEFAULT_CONFIG = {
  enabled: false,
  channelId: null,
  persibEnabled: true,
  mancityEnabled: true,
  reminderHourWib: 7, // Pengingat pukul 07.00 WIB
  provider: 'auto',   // 'auto' | 'api-football' | 'thesportsdb' | 'mock'
  updatedAt: null
};

const DEFAULT_STATE = {
  remindersSent: {},     // fixtureId or fingerprint -> { sentAt, clubKey, kickOffWib, dateWib }
  reportsSent: {},       // fixtureId or fingerprint -> { sentAt, clubKey, score, result }
  cancellationsSent: {}, // fixtureId or fingerprint -> { sentAt, reason }
  lastSyncAt: null,
  fixturesCache: []
};

const DEFAULT_GLOBAL_STATE = {
  requestLog: [], // Array timestamp (epoch ms) request keluar 24 jam terakhir
  rateLimit: {
    provider: 'API-Football',
    requestsLimit: null,
    requestsRemaining: null,
    lastReadAt: null,
    retryAfter: 0,
    resetAt: null,
    isRateLimited: false,
    mode: 'normal' // 'normal' | 'conserve' | 'critical' | 'paused'
  },
  connectionHealth: {
    status: 'unverified', // 'unverified' | 'connected' | 'unauthorized' | 'rate_limited' | 'unavailable' | 'ambiguous' | 'invalid_provider' | 'no_credentials'
    lastCheckedAt: null,
    lastSuccessfulSyncAt: null,
    lastError: null,
    provider: null
  },
  sharedCache: {}, // key -> { data, source, isMock, fetchedAt, expiresAt, cacheVersion }
  fingerprints: {}, // fingerprint -> fixtureId
  watchlist: {}     // fixtureId -> WatchlistEntry
};

/**
 * Memastikan direktori data/ tersedia
 */
function ensureDataDirExists() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

/**
 * Membaca seluruh konfigurasi football dari disk
 * @returns {Record<string, object>}
 */
function loadAllFootballConfigs() {
  ensureDataDirExists();
  if (!fs.existsSync(CONFIG_FILE)) {
    return {};
  }
  try {
    const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
    if (!raw || raw.trim() === '') return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch (err) {
    logger.error('Gagal membaca data/football-config.json:', err.message);
    return {};
  }
}

/**
 * Menyimpan seluruh konfigurasi football ke disk
 * @param {Record<string, object>} configs
 */
function saveAllFootballConfigs(configs) {
  ensureDataDirExists();
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(configs, null, 2), 'utf8');
  } catch (err) {
    logger.error('Gagal menulis data/football-config.json:', err.message);
  }
}

/**
 * Mengambil konfigurasi football untuk satu guild tertentu
 * @param {string} guildId
 * @returns {object}
 */
function getGuildFootballConfig(guildId) {
  if (!guildId) return { ...DEFAULT_CONFIG };
  const configs = loadAllFootballConfigs();
  const existing = configs[guildId] || {};
  return {
    ...DEFAULT_CONFIG,
    ...existing,
    guildId
  };
}

/**
 * Menyimpan pembaruan konfigurasi football untuk satu guild
 * @param {string} guildId
 * @param {object} newConfig
 * @returns {object}
 */
function saveGuildFootballConfig(guildId, newConfig = {}) {
  if (!guildId) throw new Error('guildId wajib diisi untuk menyimpan konfigurasi football.');
  const configs = loadAllFootballConfigs();
  const existing = configs[guildId] || {};

  configs[guildId] = {
    ...DEFAULT_CONFIG,
    ...existing,
    ...newConfig,
    guildId,
    updatedAt: new Date().toISOString()
  };

  saveAllFootballConfigs(configs);
  return configs[guildId];
}

/**
 * Mengambil daftar seluruh guild yang mengaktifkan fitur football info
 * @returns {Array<object>}
 */
function getAllActiveFootballConfigs() {
  const configs = loadAllFootballConfigs();
  return Object.values(configs).filter(cfg => cfg && cfg.enabled === true && cfg.channelId);
}

/**
 * Membaca seluruh state tracking pertandingan dari disk
 * @returns {Record<string, object>}
 */
function loadAllFootballStates() {
  ensureDataDirExists();
  if (!fs.existsSync(STATE_FILE)) {
    return {};
  }
  try {
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    if (!raw || raw.trim() === '') return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch (err) {
    logger.error('Gagal membaca data/football-state.json:', err.message);
    return {};
  }
}

/**
 * Menyimpan seluruh state tracking pertandingan ke disk
 * @param {Record<string, object>} states
 */
function saveAllFootballStates(states) {
  ensureDataDirExists();
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(states, null, 2), 'utf8');
  } catch (err) {
    logger.error('Gagal menulis data/football-state.json:', err.message);
  }
}

/**
 * Mengambil global state (shared cache, request log, rate limits, watchlist)
 * @returns {object}
 */
function getGlobalFootballState() {
  const states = loadAllFootballStates();
  const existingGlobal = states._global || {};
  return {
    ...DEFAULT_GLOBAL_STATE,
    ...existingGlobal,
    rateLimit: {
      ...DEFAULT_GLOBAL_STATE.rateLimit,
      ...(existingGlobal.rateLimit || {})
    },
    sharedCache: { ...(existingGlobal.sharedCache || {}) },
    fingerprints: { ...(existingGlobal.fingerprints || {}) },
    watchlist: { ...(existingGlobal.watchlist || {}) },
    requestLog: Array.isArray(existingGlobal.requestLog) ? [...existingGlobal.requestLog] : []
  };
}

/**
 * Menyimpan pembaruan global state ke disk
 * @param {object} newGlobalState
 */
function saveGlobalFootballState(newGlobalState = {}) {
  const states = loadAllFootballStates();
  const currentGlobal = getGlobalFootballState();
  states._global = {
    ...currentGlobal,
    ...newGlobalState,
    rateLimit: {
      ...currentGlobal.rateLimit,
      ...(newGlobalState.rateLimit || {})
    },
    sharedCache: {
      ...currentGlobal.sharedCache,
      ...(newGlobalState.sharedCache || {})
    },
    fingerprints: {
      ...currentGlobal.fingerprints,
      ...(newGlobalState.fingerprints || {})
    },
    watchlist: {
      ...currentGlobal.watchlist,
      ...(newGlobalState.watchlist || {})
    }
  };
  saveAllFootballStates(states);
}

/**
 * Membersihkan request log lama (> 24 jam) dan mencatat request baru
 */
function recordOutboundApiRequest() {
  const global = getGlobalFootballState();
  const now = Date.now();
  const cutoff = now - ROLLING_WINDOW_MS;
  const filtered = global.requestLog.filter(ts => ts > cutoff);
  filtered.push(now);
  saveGlobalFootballState({ requestLog: filtered });
}

/**
 * Mengambil total request dalam 24 jam terakhir
 * @returns {number}
 */
function getRollingRequestCount() {
  const global = getGlobalFootballState();
  const cutoff = Date.now() - ROLLING_WINDOW_MS;
  return global.requestLog.filter(ts => ts > cutoff).length;
}

/**
 * Memeriksa apakah budget request API masih mencukupi
 * @param {boolean} [isPriority=false] - Apakah request bersifat kritis (match report / match detail)
 * @returns {{ allowed: boolean, reason: string|null, currentCount: number, limit: number, mode: string }}
 */
function isApiBudgetAvailable(isPriority = false) {
  const global = getGlobalFootballState();
  const now = Date.now();
  const count = getRollingRequestCount();
  const rl = global.rateLimit;

  // 1. Cek jika sedang berstatus HTTP 429 atau backoff aktif
  if (rl.isRateLimited && rl.resetAt && now < rl.resetAt) {
    const waitSec = Math.ceil((rl.resetAt - now) / 1000);
    return {
      allowed: false,
      reason: `Rate limit aktif (Backoff hingga ${waitSec} detik ke depan)`,
      currentCount: count,
      limit: MAX_ROLLING_REQUESTS,
      mode: 'paused'
    };
  }

  // 2. Cek sisa kuota dari response header provider
  if (typeof rl.requestsRemaining === 'number') {
    if (rl.requestsRemaining <= 3 && !isPriority) {
      return {
        allowed: false,
        reason: `Kuota provider tersisa sangat sedikit (${rl.requestsRemaining}). Request non-prioritas ditunda.`,
        currentCount: count,
        limit: MAX_ROLLING_REQUESTS,
        mode: 'paused'
      };
    }
  }

  // 3. Cek batas rolling 24 jam aplikasi
  const limitForRequest = isPriority
    ? MAX_ROLLING_REQUESTS
    : (MAX_ROLLING_REQUESTS - RESERVED_PRIORITY_REQUESTS);

  if (count >= limitForRequest) {
    return {
      allowed: false,
      reason: isPriority
        ? `Budget 24 jam habis (${count}/${MAX_ROLLING_REQUESTS} request).`
        : `Budget reguler tercapai (${count}/${limitForRequest}). Menyisakan ${RESERVED_PRIORITY_REQUESTS} request untuk match report penting.`,
      currentCount: count,
      limit: limitForRequest,
      mode: isPriority ? 'paused' : 'critical'
    };
  }

  const mode = count > 50 ? 'conserve' : 'normal';
  return {
    allowed: true,
    reason: null,
    currentCount: count,
    limit: MAX_ROLLING_REQUESTS,
    mode
  };
}

/**
 * Memperbarui status rate limit dari response headers provider
 * @param {object} info
 */
function updateRateLimitInfo(info = {}) {
  const global = getGlobalFootballState();
  const current = global.rateLimit;
  const merged = {
    ...current,
    ...info,
    lastReadAt: new Date().toISOString()
  };

  if (merged.requestsRemaining <= 3) {
    merged.mode = 'paused';
  } else if (merged.requestsRemaining <= 9) {
    merged.mode = 'critical';
  } else if (merged.requestsRemaining <= 20) {
    merged.mode = 'conserve';
  } else {
    merged.mode = 'normal';
  }

  saveGlobalFootballState({ rateLimit: merged });
}

/**
 * Mengambil status rate limit provider terkini
 * @returns {object}
 */
function getRateLimitInfo() {
  const global = getGlobalFootballState();
  return global.rateLimit;
}

/**
 * Mengambil status kesehatan koneksi provider terkini
 * @returns {object}
 */
function getConnectionHealth() {
  const global = getGlobalFootballState();
  return global.connectionHealth || {
    status: 'unverified',
    lastCheckedAt: null,
    lastSuccessfulSyncAt: null,
    lastError: null,
    provider: null
  };
}

/**
 * Memperbarui status kesehatan koneksi provider
 * @param {object} updates
 * @returns {object}
 */
function updateConnectionHealth(updates = {}) {
  const global = getGlobalFootballState();
  const current = global.connectionHealth || {
    status: 'unverified',
    lastCheckedAt: null,
    lastSuccessfulSyncAt: null,
    lastError: null,
    provider: null
  };
  global.connectionHealth = {
    ...current,
    ...updates,
    lastCheckedAt: new Date().toISOString()
  };
  saveGlobalFootballState({ connectionHealth: global.connectionHealth });
  return global.connectionHealth;
}

/**
 * Mengambil entry shared cache persisten
 * Mengharuskan kecocokan CACHE_VERSION untuk mengabaikan cache lama/rusak tanpa menghapus state lain.
 * @param {string} key
 * @returns {object|null}
 */
function getPersistentSharedCache(key) {
  const global = getGlobalFootballState();
  const entry = global.sharedCache[key];
  if (!entry) return null;
  // Periksa versi cache untuk membuang cache lama yang tidak kompatibel
  if (entry.cacheVersion !== CACHE_VERSION) {
    return null;
  }
  // Cek masa berlaku
  if (entry.expiresAt && Date.now() > entry.expiresAt) {
    return null; // Expired
  }
  return entry;
}

/**
 * Menyimpan entry shared cache persisten dengan namespace CACHE_VERSION
 * @param {string} key
 * @param {object} entry - { data, source, isMock, fetchedAt, expiresAt }
 */
function savePersistentSharedCache(key, entry) {
  const global = getGlobalFootballState();
  const entryWithVersion = {
    ...entry,
    cacheVersion: CACHE_VERSION
  };
  global.sharedCache[key] = entryWithVersion;
  saveGlobalFootballState({ sharedCache: global.sharedCache });
}

/**
 * Mengonversi tanggal/waktu input ke format YYYY-MM-DD zona Asia/Jakarta (WIB) secara presisi
 * @param {string|Date} dateInput
 * @returns {string|null} Format YYYY-MM-DD atau null jika invalid
 */
function getWibDateString(dateInput) {
  if (!dateInput) return null;
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return null;

  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  return formatter.format(d);
}

/**
 * Membangun fingerprint komposit pertandingan untuk deteksi duplikasi lintas provider
 * SELALU menggunakan tanggal kalender zona Asia/Jakarta (WIB), tidak pernah menggunakan raw UTC substring.
 * @param {object} fixture
 * @returns {string|null}
 */
function buildMatchFingerprint(fixture) {
  if (!fixture || typeof fixture !== 'object') return null;
  const club = String(fixture.clubKey || '').toLowerCase().trim();
  const home = String(fixture.homeTeam?.name || '').toLowerCase().trim();
  const away = String(fixture.awayTeam?.name || '').toLowerCase().trim();
  const cleanHome = home.replace(/[^a-z0-9]/g, '');
  const cleanAway = away.replace(/[^a-z0-9]/g, '');

  const isHomeClub = fixture.homeTeam?.clubKey === club ||
    cleanHome.includes(club) ||
    (club === 'mancity' && (cleanHome.includes('manchestercity') || cleanHome.includes('mancity') || cleanHome === 'city' || cleanHome === 'mcfc')) ||
    (club === 'persib' && cleanHome.includes('persib'));

  const opponent = isHomeClub ? away : home;
  const cleanOpp = opponent.replace(/[^a-z0-9]/g, '');

  // Prioritas 1: Gunakan dateWib jika berformat YYYY-MM-DD
  let dateStr = null;
  if (typeof fixture.dateWib === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fixture.dateWib.trim())) {
    dateStr = fixture.dateWib.trim();
  } else if (fixture.kickOffUtc) {
    // Prioritas 2: Konversi kickOffUtc secara presisi ke zona Asia/Jakarta
    dateStr = getWibDateString(fixture.kickOffUtc);
  }

  // Jika tanggal tidak valid, jangan buat fingerprint palsu
  if (!dateStr || dateStr === 'nodate') return null;
  return `${club}:${cleanOpp || 'unknown'}:${dateStr}`;
}

// =====================================================================
// ACTIVE MATCH WATCHLIST — SISTEM PELACAKAN SIKLUS PERTANDINGAN MENUJU FT
// =====================================================================

/**
 * Menentukan status transisi siklus pertandingan (state) berdasarkan status provider dan kick-off
 * @param {object} fixture
 * @returns {'SCHEDULED' | 'PRE_MATCH' | 'LIVE' | 'HALF_TIME' | 'EXTRA_TIME' | 'FINAL_PENDING_REPORT' | 'REPORT_SENT' | 'POSTPONED' | 'CANCELLED' | 'ABANDONED' | 'UNKNOWN'}
 */
function determineWatchlistState(fixture) {
  if (!fixture || !fixture.status) return 'UNKNOWN';
  const code = String(fixture.status.code || '').toUpperCase();

  if (fixture.status.isFinished) return 'FINAL_PENDING_REPORT';
  if (code === 'HT') return 'HALF_TIME';
  if (code === 'ET') return 'EXTRA_TIME';
  if (fixture.status.isLive) return 'LIVE';
  if (fixture.status.isPostponed) return 'POSTPONED';
  if (fixture.status.isCancelled) return 'CANCELLED';
  if (code === 'ABD') return 'ABANDONED';

  // Periksa kedekatan waktu kick-off jika masih belum dimulai
  if (fixture.kickOffUtc) {
    const kickTime = new Date(fixture.kickOffUtc).getTime();
    const diffMs = kickTime - Date.now();
    if (diffMs <= 2 * 60 * 60 * 1000 && diffMs > 0) {
      return 'PRE_MATCH';
    }
  }

  return 'SCHEDULED';
}

/**
 * Mengambil seluruh entri Active Match Watchlist
 * @returns {Record<string, object>}
 */
function getWatchlist() {
  const global = getGlobalFootballState();
  return global.watchlist || {};
}

/**
 * Mengambil satu entri spesifik dari Watchlist berdasarkan fixture ID
 * @param {string|number} fixtureId
 * @returns {object|null}
 */
function getWatchlistEntry(fixtureId) {
  if (!fixtureId) return null;
  const global = getGlobalFootballState();
  return global.watchlist[String(fixtureId)] || null;
}

/**
 * Mendaftarkan atau memperbarui fixture ke dalam persistent Active Match Watchlist
 * Production Guard: Menolak fixture mock agar tidak mencemari watchlist produksi.
 * @param {object} fixture
 * @param {object} [options]
 * @returns {object|null} Entry yang tersimpan
 */
function registerWatchlistFixture(fixture, options = {}) {
  if (!fixture || !fixture.id) return null;

  // Production Guard: Jangan daftarkan data mock ke watchlist produksi
  if ((fixture.isMock === true || fixture.source === 'mock') && !options.allowMock) {
    logger.warn(`[FootballWatchlist] Pendaftaran fixture mock ${fixture.id} ditolak oleh guard.`);
    return null;
  }

  const global = getGlobalFootballState();
  const idStr = String(fixture.id);
  const existing = global.watchlist[idStr] || {};

  const state = existing.state === 'REPORT_SENT'
    ? 'REPORT_SENT'
    : determineWatchlistState(fixture);

  const entry = {
    fixtureId: idStr,
    providerId: String(fixture.id),
    clubKey: fixture.clubKey,
    competition: {
      id: fixture.competition?.id || null,
      name: fixture.competition?.name || null,
      type: fixture.competition?.type || 'league',
      season: fixture.competition?.season || 2026,
      stage: fixture.competition?.stage || null
    },
    homeTeam: {
      id: fixture.homeTeam?.id || null,
      name: fixture.homeTeam?.name || 'Tuan Rumah',
      clubKey: fixture.homeTeam?.clubKey || null
    },
    awayTeam: {
      id: fixture.awayTeam?.id || null,
      name: fixture.awayTeam?.name || 'Tim Tamu',
      clubKey: fixture.awayTeam?.clubKey || null
    },
    kickOffUtc: fixture.kickOffUtc || existing.kickOffUtc || null,
    kickOffWib: fixture.timeWib || existing.kickOffWib || null,
    dateWib: fixture.dateWib || (fixture.kickOffUtc ? getWibDateString(fixture.kickOffUtc) : null) || existing.dateWib || null,
    status: fixture.status || existing.status || { code: 'NS', label: 'Belum Dimulai' },
    score: fixture.score || existing.score || { home: null, away: null },
    events: Array.isArray(fixture.events) ? fixture.events : (existing.events || []),
    statistics: fixture.statistics || existing.statistics || null,
    venue: fixture.venue || existing.venue || null,
    lastCheckedAt: new Date().toISOString(),
    nextPollAt: existing.nextPollAt || null,
    state,
    remindersSentForGuilds: { ...(existing.remindersSentForGuilds || {}) },
    reportsSentForGuilds: { ...(existing.reportsSentForGuilds || {}) },
    isMock: Boolean(fixture.isMock)
  };

  global.watchlist[idStr] = entry;
  saveGlobalFootballState({ watchlist: global.watchlist });
  return entry;
}

/**
 * Memperbarui entri fixture pada Active Match Watchlist
 * @param {string|number} fixtureId
 * @param {object} updates
 * @returns {object|null}
 */
function updateWatchlistEntry(fixtureId, updates = {}) {
  if (!fixtureId) return null;
  const global = getGlobalFootballState();
  const idStr = String(fixtureId);
  const existing = global.watchlist[idStr];
  if (!existing) return null;

  global.watchlist[idStr] = {
    ...existing,
    ...updates,
    fixtureId: idStr,
    lastCheckedAt: new Date().toISOString()
  };

  saveGlobalFootballState({ watchlist: global.watchlist });
  return global.watchlist[idStr];
}

/**
 * Menghapus entri dari Active Match Watchlist
 * @param {string|number} fixtureId
 */
function removeWatchlistEntry(fixtureId) {
  if (!fixtureId) return;
  const global = getGlobalFootballState();
  const idStr = String(fixtureId);
  if (global.watchlist[idStr]) {
    delete global.watchlist[idStr];
    saveGlobalFootballState({ watchlist: global.watchlist });
  }
}

/**
 * Membersihkan watchlist dari pertandingan yang telah tuntas dan laporan terkirim > 48 jam
 * @param {number} [retentionMs=48 * 3600 * 1000]
 */
function pruneWatchlist(retentionMs = 48 * 60 * 60 * 1000) {
  const global = getGlobalFootballState();
  const now = Date.now();
  let changed = false;

  for (const [id, entry] of Object.entries(global.watchlist)) {
    if (entry.state === 'REPORT_SENT' || entry.state === 'CANCELLED') {
      const checkTime = new Date(entry.lastCheckedAt || 0).getTime();
      if (now - checkTime > retentionMs) {
        delete global.watchlist[id];
        changed = true;
      }
    }
  }

  if (changed) {
    saveGlobalFootballState({ watchlist: global.watchlist });
  }
}

/**
 * Mengambil state tracking pertandingan untuk satu guild
 * @param {string} guildId
 * @returns {object}
 */
function getGuildFootballState(guildId) {
  if (!guildId) return { ...DEFAULT_STATE };
  const states = loadAllFootballStates();
  const existing = states[guildId] || {};
  return {
    ...DEFAULT_STATE,
    ...existing,
    remindersSent: { ...(existing.remindersSent || {}) },
    reportsSent: { ...(existing.reportsSent || {}) },
    cancellationsSent: { ...(existing.cancellationsSent || {}) },
    fixturesCache: Array.isArray(existing.fixturesCache) ? [...existing.fixturesCache] : []
  };
}

/**
 * Menyimpan pembaruan state tracking untuk satu guild
 * Mendukung override penuh jika property eksplisit didefinisikan (cth. remindersSent: {})
 * @param {string} guildId
 * @param {object} newState
 * @returns {object}
 */
function saveGuildFootballState(guildId, newState = {}) {
  if (!guildId) throw new Error('guildId wajib diisi untuk menyimpan state football.');
  const states = loadAllFootballStates();
  const existing = states[guildId] || {};

  states[guildId] = {
    ...DEFAULT_STATE,
    ...existing,
    ...newState,
    remindersSent: newState.remindersSent !== undefined
      ? { ...newState.remindersSent }
      : { ...(existing.remindersSent || {}) },
    reportsSent: newState.reportsSent !== undefined
      ? { ...newState.reportsSent }
      : { ...(existing.reportsSent || {}) },
    cancellationsSent: newState.cancellationsSent !== undefined
      ? { ...newState.cancellationsSent }
      : { ...(existing.cancellationsSent || {}) }
  };

  saveAllFootballStates(states);
  return states[guildId];
}

/**
 * Memeriksa apakah pengingat untuk fixture tertentu sudah pernah dikirim
 * Mendukung pencarian via raw fixtureId maupun match fingerprint
 * @param {string} guildId
 * @param {string|number} fixtureId
 * @param {string} [fingerprint]
 * @returns {boolean}
 */
function isReminderSent(guildId, fixtureId, fingerprint = null) {
  if (!guildId) return false;
  const state = getGuildFootballState(guildId);
  const byId = fixtureId && Boolean(state.remindersSent && state.remindersSent[String(fixtureId)]);
  if (byId) return true;
  if (fingerprint && state.remindersSent && state.remindersSent[fingerprint]) return true;
  return false;
}

/**
 * Mencatat bahwa pengingat fixture sudah terkirim secara persisten
 * @param {string} guildId
 * @param {string|number} fixtureId
 * @param {object} meta
 */
function recordReminderSent(guildId, fixtureId, meta = {}) {
  if (!guildId || !fixtureId) return;
  const state = getGuildFootballState(guildId);
  const record = {
    sentAt: new Date().toISOString(),
    ...meta
  };
  state.remindersSent[String(fixtureId)] = record;
  if (meta.fingerprint) {
    state.remindersSent[meta.fingerprint] = record;
  }
  saveGuildFootballState(guildId, state);
}

/**
 * Memeriksa apakah laporan hasil pertandingan untuk fixture tertentu sudah pernah dikirim
 * @param {string} guildId
 * @param {string|number} fixtureId
 * @param {string} [fingerprint]
 * @returns {boolean}
 */
function isReportSent(guildId, fixtureId, fingerprint = null) {
  if (!guildId) return false;
  const state = getGuildFootballState(guildId);
  const byId = fixtureId && Boolean(state.reportsSent && state.reportsSent[String(fixtureId)]);
  if (byId) return true;
  if (fingerprint && state.reportsSent && state.reportsSent[fingerprint]) return true;
  return false;
}

/**
 * Mencatat bahwa laporan hasil pertandingan sudah terkirim secara persisten
 * @param {string} guildId
 * @param {string|number} fixtureId
 * @param {object} meta
 */
function recordReportSent(guildId, fixtureId, meta = {}) {
  if (!guildId || !fixtureId) return;
  const state = getGuildFootballState(guildId);
  const record = {
    sentAt: new Date().toISOString(),
    ...meta
  };
  state.reportsSent[String(fixtureId)] = record;
  if (meta.fingerprint) {
    state.reportsSent[meta.fingerprint] = record;
  }
  saveGuildFootballState(guildId, state);
}

/**
 * Memeriksa apakah pemberitahuan pembatalan/penundaan sudah pernah dikirim
 * @param {string} guildId
 * @param {string|number} fixtureId
 * @param {string} [fingerprint]
 * @returns {boolean}
 */
function isCancellationSent(guildId, fixtureId, fingerprint = null) {
  if (!guildId) return false;
  const state = getGuildFootballState(guildId);
  const byId = fixtureId && Boolean(state.cancellationsSent && state.cancellationsSent[String(fixtureId)]);
  if (byId) return true;
  if (fingerprint && state.cancellationsSent && state.cancellationsSent[fingerprint]) return true;
  return false;
}

/**
 * Mencatat bahwa pemberitahuan pembatalan sudah terkirim secara persisten
 * @param {string} guildId
 * @param {string|number} fixtureId
 * @param {object} meta
 */
function recordCancellationSent(guildId, fixtureId, meta = {}) {
  if (!guildId || !fixtureId) return;
  const state = getGuildFootballState(guildId);
  const record = {
    sentAt: new Date().toISOString(),
    ...meta
  };
  state.cancellationsSent[String(fixtureId)] = record;
  if (meta.fingerprint) {
    state.cancellationsSent[meta.fingerprint] = record;
  }
  saveGuildFootballState(guildId, state);
}

module.exports = {
  DEFAULT_CONFIG,
  DEFAULT_STATE,
  DEFAULT_GLOBAL_STATE,
  CACHE_VERSION,
  MAX_ROLLING_REQUESTS,
  RESERVED_PRIORITY_REQUESTS,
  ROLLING_WINDOW_MS,
  getGuildFootballConfig,
  saveGuildFootballConfig,
  getAllActiveFootballConfigs,
  getGuildFootballState,
  saveGuildFootballState,
  getGlobalFootballState,
  saveGlobalFootballState,
  recordOutboundApiRequest,
  getRollingRequestCount,
  isApiBudgetAvailable,
  updateRateLimitInfo,
  getRateLimitInfo,
  getConnectionHealth,
  updateConnectionHealth,
  getPersistentSharedCache,
  savePersistentSharedCache,
  getWibDateString,
  buildMatchFingerprint,
  determineWatchlistState,
  getWatchlist,
  getWatchlistEntry,
  registerWatchlistFixture,
  updateWatchlistEntry,
  removeWatchlistEntry,
  pruneWatchlist,
  isReminderSent,
  recordReminderSent,
  isReportSent,
  recordReportSent,
  isCancellationSent,
  recordCancellationSent
};
