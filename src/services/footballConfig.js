/**
 * Discord Server Builder Bot - Football Info Configuration & Persistent Storage
 * Mengelola konfigurasi guild, riwayat notifikasi, global rate limit, rolling 24h request budget,
 * shared persistent cache, match fingerprinting berbasis WIB, dan persistent Active Match Watchlist
 * di data/football-config.json dan data/football-state.json.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const logger = require('../utils/logger');

const DATA_DIR = path.join(process.cwd(), 'data');
const CONFIG_FILE = path.join(DATA_DIR, 'football-config.json');
const STATE_FILE = path.join(DATA_DIR, 'football-state.json');

// Kuota rolling 24 jam aplikasi
const MAX_ROLLING_REQUESTS = 80;
const MAX_REGULAR_REQUESTS = 60;
const RESERVED_PRIORITY_REQUESTS = 20;
const ROLLING_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 jam
const FAILURE_RETENTION_MS = 2 * 60 * 60 * 1000; // 2 jam retensi riwayat kegagalan untuk backoff bertingkat
const MAX_HEALTH_CHECK_LOGS = 100;
const MAX_FAILURE_COOLDOWNS = 50;
const MAX_RETRY_AFTER_SEC = 7 * 24 * 60 * 60; // Maksimum 7 hari (604.800 detik)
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
  requestLog: [], // Array entri { timestamp: number, type: 'REGULAR'|'PRIORITY', metadata?: object } atau number (legacy)
  healthCheckLog: [], // Array timestamp (epoch ms) health check /status 24 jam terakhir (terisolasi)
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
  clubSyncState: {
    persib: {
      clubKey: 'persib',
      lastAttemptAt: null,
      lastSuccessfulSyncAt: null,
      syncStatus: 'NEVER_SYNCED',
      syncStatusLabel: 'Belum Pernah Tersinkronisasi',
      lastError: null,
      failureCategory: null,
      retryAfter: null,
      dateRange: null,
      fixturesCount: 0
    },
    mancity: {
      clubKey: 'mancity',
      lastAttemptAt: null,
      lastSuccessfulSyncAt: null,
      syncStatus: 'NEVER_SYNCED',
      syncStatusLabel: 'Belum Pernah Tersinkronisasi',
      lastError: null,
      failureCategory: null,
      retryAfter: null,
      dateRange: null,
      fixturesCount: 0
    }
  },
  failureCooldowns: {}, // failureKey -> { key, clubKey, startDate, endDate, category, reason, consecutiveFailures, cooldownMs, firstFailedAt, lastFailedAt, retryAfter, httpStatus }
  lastConfigFingerprint: null,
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
    connectionHealth: {
      ...DEFAULT_GLOBAL_STATE.connectionHealth,
      ...(existingGlobal.connectionHealth || {})
    },
    clubSyncState: {
      persib: {
        ...DEFAULT_GLOBAL_STATE.clubSyncState.persib,
        ...((existingGlobal.clubSyncState && existingGlobal.clubSyncState.persib) || {})
      },
      mancity: {
        ...DEFAULT_GLOBAL_STATE.clubSyncState.mancity,
        ...((existingGlobal.clubSyncState && existingGlobal.clubSyncState.mancity) || {})
      }
    },
    sharedCache: { ...(existingGlobal.sharedCache || {}) },
    fingerprints: { ...(existingGlobal.fingerprints || {}) },
    watchlist: { ...(existingGlobal.watchlist || {}) },
    failureCooldowns: { ...(existingGlobal.failureCooldowns || {}) },
    lastConfigFingerprint: existingGlobal.lastConfigFingerprint || null,
    requestLog: Array.isArray(existingGlobal.requestLog) ? [...existingGlobal.requestLog] : [],
    healthCheckLog: Array.isArray(existingGlobal.healthCheckLog) ? [...existingGlobal.healthCheckLog] : []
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
    connectionHealth: {
      ...currentGlobal.connectionHealth,
      ...(newGlobalState.connectionHealth || {})
    },
    clubSyncState: newGlobalState.clubSyncState !== undefined
      ? {
          ...currentGlobal.clubSyncState,
          ...newGlobalState.clubSyncState
        }
      : currentGlobal.clubSyncState,
    sharedCache: newGlobalState.sharedCache !== undefined
      ? newGlobalState.sharedCache
      : currentGlobal.sharedCache,
    fingerprints: newGlobalState.fingerprints !== undefined
      ? newGlobalState.fingerprints
      : currentGlobal.fingerprints,
    watchlist: newGlobalState.watchlist !== undefined
      ? newGlobalState.watchlist
      : currentGlobal.watchlist,
    failureCooldowns: newGlobalState.failureCooldowns !== undefined
      ? newGlobalState.failureCooldowns
      : currentGlobal.failureCooldowns,
    lastConfigFingerprint: newGlobalState.lastConfigFingerprint !== undefined
      ? newGlobalState.lastConfigFingerprint
      : currentGlobal.lastConfigFingerprint,
    requestLog: newGlobalState.requestLog !== undefined
      ? newGlobalState.requestLog
      : currentGlobal.requestLog,
    healthCheckLog: newGlobalState.healthCheckLog !== undefined
      ? newGlobalState.healthCheckLog
      : currentGlobal.healthCheckLog
  };
  saveAllFootballStates(states);
}

/**
 * Normalisasi entri request log (mendukung format objek bertipe dan format legacy angka timestamp)
 * @param {number|object} entry
 * @returns {{ timestamp: number, type: 'REGULAR'|'PRIORITY', isLegacy: boolean, metadata: object } | null}
 */
function normalizeLogEntry(entry) {
  if (typeof entry === 'number' && !isNaN(entry)) {
    return { timestamp: entry, type: 'REGULAR', isLegacy: true, metadata: {} };
  }
  if (entry && typeof entry.timestamp === 'number' && !isNaN(entry.timestamp)) {
    return {
      timestamp: entry.timestamp,
      type: entry.type === 'PRIORITY' ? 'PRIORITY' : 'REGULAR',
      isLegacy: false,
      metadata: entry.metadata || {}
    };
  }
  return null;
}

/**
 * Membersihkan request log lama (> 24 jam) dan mencatat request baru bertipe REGULAR atau PRIORITY
 * @param {'REGULAR'|'PRIORITY'|boolean} [requestType='REGULAR']
 * @param {object} [metadata={}]
 */
function recordOutboundApiRequest(requestType = 'REGULAR', metadata = {}) {
  const global = getGlobalFootballState();
  const now = Date.now();
  const cutoff = now - ROLLING_WINDOW_MS;
  const filtered = (global.requestLog || []).filter(entry => {
    const norm = normalizeLogEntry(entry);
    return norm && norm.timestamp > cutoff;
  });

  const normalizedType = (requestType === true || requestType === 'PRIORITY') ? 'PRIORITY' : 'REGULAR';
  filtered.push({
    timestamp: now,
    type: normalizedType,
    metadata: {
      ...metadata,
      recordedAt: new Date().toISOString()
    }
  });

  saveGlobalFootballState({ requestLog: filtered });
}

/**
 * Mengambil total request dalam 24 jam terakhir berdasarkan tipe (REGULAR, PRIORITY, atau TOTAL)
 * @param {'REGULAR'|'PRIORITY'|'TOTAL'|boolean|null} [requestType=null]
 * @returns {number}
 */
function getRollingRequestCount(requestType = null) {
  const global = getGlobalFootballState();
  const cutoff = Date.now() - ROLLING_WINDOW_MS;
  const activeEntries = (global.requestLog || [])
    .map(normalizeLogEntry)
    .filter(norm => norm && norm.timestamp > cutoff);

  if (requestType === 'REGULAR' || requestType === false) {
    return activeEntries.filter(e => e.type === 'REGULAR').length;
  }
  if (requestType === 'PRIORITY' || requestType === true) {
    return activeEntries.filter(e => e.type === 'PRIORITY').length;
  }
  // null / 'TOTAL' / undefined: Total keseluruhan request aktif
  return activeEntries.length;
}

/**
 * Memeriksa apakah budget request API masih mencukupi
 * Mendukung pembagian kuota ketat: 60 REGULAR, 20 PRIORITY, 80 TOTAL
 * @param {'REGULAR'|'PRIORITY'|boolean} [requestType='REGULAR'] - Tipe request atau boolean isPriority
 * @returns {{ allowed: boolean, reason: string|null, currentCount: number, limit: number, regularCount: number, priorityCount: number, totalCount: number, mode: string }}
 */
function isApiBudgetAvailable(requestType = 'REGULAR') {
  const global = getGlobalFootballState();
  const now = Date.now();
  const isPriority = requestType === true || requestType === 'PRIORITY';

  const regularCount = getRollingRequestCount('REGULAR');
  const priorityCount = getRollingRequestCount('PRIORITY');
  const totalCount = getRollingRequestCount('TOTAL');
  const rl = global.rateLimit;

  // 1. Cek jika sedang berstatus HTTP 429 atau backoff aktif
  if (rl.isRateLimited && rl.resetAt) {
    if (now < rl.resetAt) {
      const waitSec = Math.ceil((rl.resetAt - now) / 1000);
      return {
        allowed: false,
        reason: `Rate limit provider aktif (Backoff hingga ${waitSec} detik ke depan)`,
        currentCount: isPriority ? priorityCount : regularCount,
        limit: isPriority ? RESERVED_PRIORITY_REQUESTS : MAX_REGULAR_REQUESTS,
        regularCount,
        priorityCount,
        totalCount,
        mode: 'paused',
        rejectionType: 'RATE_LIMITED',
        retryAfter: rl.resetAt
      };
    } else {
      // Backoff sudah kadaluarsa: pulihkan status rate limit
      rl.isRateLimited = false;
      saveGlobalFootballState({ rateLimit: rl });
    }
  }

  // 2. Cek sisa kuota dari response header provider
  if (typeof rl.requestsRemaining === 'number') {
    if (rl.requestsRemaining <= 3 && !isPriority) {
      return {
        allowed: false,
        reason: `Kuota provider tersisa sangat sedikit (${rl.requestsRemaining}). Request non-prioritas ditunda.`,
        currentCount: regularCount,
        limit: MAX_REGULAR_REQUESTS,
        regularCount,
        priorityCount,
        totalCount,
        mode: 'paused',
        rejectionType: 'PROVIDER_QUOTA_LOW'
      };
    }
  }

  // 3. Cek batas gabungan total 80 request
  if (totalCount >= MAX_ROLLING_REQUESTS) {
    return {
      allowed: false,
      reason: `Budget total 24 jam habis (${totalCount}/${MAX_ROLLING_REQUESTS} request).`,
      currentCount: totalCount,
      limit: MAX_ROLLING_REQUESTS,
      regularCount,
      priorityCount,
      totalCount,
      mode: 'paused',
      rejectionType: 'TOTAL_BUDGET_EXHAUSTED'
    };
  }

  // 4. Cek batas per jenis request
  if (!isPriority && regularCount >= MAX_REGULAR_REQUESTS) {
    return {
      allowed: false,
      reason: `Budget reguler tercapai (${regularCount}/${MAX_REGULAR_REQUESTS}). Menyisakan ${RESERVED_PRIORITY_REQUESTS} request untuk match report penting.`,
      currentCount: regularCount,
      limit: MAX_REGULAR_REQUESTS,
      regularCount,
      priorityCount,
      totalCount,
      mode: 'critical',
      rejectionType: 'REGULAR_BUDGET_EXHAUSTED'
    };
  }

  if (isPriority && priorityCount >= RESERVED_PRIORITY_REQUESTS) {
    return {
      allowed: false,
      reason: `Budget prioritas match report habis (${priorityCount}/${RESERVED_PRIORITY_REQUESTS}).`,
      currentCount: priorityCount,
      limit: RESERVED_PRIORITY_REQUESTS,
      regularCount,
      priorityCount,
      totalCount,
      mode: 'paused',
      rejectionType: 'PRIORITY_BUDGET_EXHAUSTED'
    };
  }

  const mode = totalCount > 50 ? 'conserve' : 'normal';
  return {
    allowed: true,
    reason: null,
    currentCount: isPriority ? priorityCount : regularCount,
    limit: isPriority ? RESERVED_PRIORITY_REQUESTS : MAX_REGULAR_REQUESTS,
    regularCount,
    priorityCount,
    totalCount,
    mode
  };
}

/**
 * Mencatat aktivitas health-check secara terpisah tanpa mengurangi requestLog regular/priority
 */
function recordHealthCheckActivity() {
  const global = getGlobalFootballState();
  const now = Date.now();
  const cutoff = now - ROLLING_WINDOW_MS;
  let filtered = (global.healthCheckLog || []).filter(ts => ts > cutoff);
  filtered.push(now);
  if (filtered.length > MAX_HEALTH_CHECK_LOGS) {
    filtered = filtered.slice(filtered.length - MAX_HEALTH_CHECK_LOGS);
  }
  saveGlobalFootballState({ healthCheckLog: filtered });
}

/**
 * Mengambil total health-check dalam 24 jam terakhir
 * @returns {number}
 */
function getHealthCheckCount() {
  const global = getGlobalFootballState();
  const cutoff = Date.now() - ROLLING_WINDOW_MS;
  return (global.healthCheckLog || []).filter(ts => ts > cutoff).length;
}

/**
 * Menghitung waktu (epoch ms) ketika request berikutnya dapat dilakukan
 * berdasarkan expiry timestamp tertua dalam rolling 24 jam.
 * @param {'REGULAR'|'PRIORITY'|boolean} [requestType='REGULAR']
 * @returns {number|null} Epoch ms atau null jika saat ini budget tersedia
 */
function getNextBudgetAvailableAt(requestType = 'REGULAR') {
  const global = getGlobalFootballState();
  const now = Date.now();
  const isPriority = requestType === true || requestType === 'PRIORITY';
  const cutoff = now - ROLLING_WINDOW_MS;

  const activeEntries = (global.requestLog || [])
    .map(normalizeLogEntry)
    .filter(norm => norm && norm.timestamp > cutoff);

  const regularCount = activeEntries.filter(e => e.type === 'REGULAR').length;
  const priorityCount = activeEntries.filter(e => e.type === 'PRIORITY').length;
  const totalCount = activeEntries.length;

  let regTarget = null;
  let prioTarget = null;
  let totalTarget = null;

  if (!isPriority && regularCount >= MAX_REGULAR_REQUESTS) {
    const sorted = activeEntries.filter(e => e.type === 'REGULAR').map(e => e.timestamp).sort((a, b) => a - b);
    const dropIndex = regularCount - MAX_REGULAR_REQUESTS;
    if (sorted[dropIndex]) regTarget = sorted[dropIndex] + ROLLING_WINDOW_MS;
  }

  if (isPriority && priorityCount >= RESERVED_PRIORITY_REQUESTS) {
    const sorted = activeEntries.filter(e => e.type === 'PRIORITY').map(e => e.timestamp).sort((a, b) => a - b);
    const dropIndex = priorityCount - RESERVED_PRIORITY_REQUESTS;
    if (sorted[dropIndex]) prioTarget = sorted[dropIndex] + ROLLING_WINDOW_MS;
  }

  if (totalCount >= MAX_ROLLING_REQUESTS) {
    const sorted = activeEntries.map(e => e.timestamp).sort((a, b) => a - b);
    const dropIndex = totalCount - MAX_ROLLING_REQUESTS;
    if (sorted[dropIndex]) totalTarget = sorted[dropIndex] + ROLLING_WINDOW_MS;
  }

  const targets = [];
  if (isPriority && prioTarget) targets.push(prioTarget);
  if (!isPriority && regTarget) targets.push(regTarget);
  if (totalTarget) targets.push(totalTarget);

  if (targets.length === 0) return null;
  return Math.max(...targets);
}

/**
 * Mengambil record riwayat kegagalan jika masih dalam retention window
 * @param {string} key
 * @returns {object|null}
 */
function getFailureRecord(key) {
  if (!key) return null;
  const global = getGlobalFootballState();
  const entry = global.failureCooldowns?.[key];
  if (!entry) return null;
  const now = Date.now();
  const lastFailed = entry.lastFailedAt || entry.failedAt || 0;
  if (now - lastFailed > FAILURE_RETENTION_MS) {
    return null; // Kadaluarsa di luar masa retensi
  }
  return entry;
}

/**
 * Memeriksa apakah cooldown aktif untuk key tertentu
 * @param {string} key
 * @returns {boolean}
 */
function isFailureCooldownActive(key) {
  if (!key) return false;
  const record = getFailureRecord(key);
  return Boolean(record && typeof record.retryAfter === 'number' && record.retryAfter > Date.now());
}

/**
 * Mengambil status failure cooldown untuk key tertentu
 * @param {string} key
 * @returns {object|null}
 */
function getFailureCooldown(key) {
  if (!key) return null;
  const record = getFailureRecord(key);
  if (!record) return null;
  return {
    ...record,
    inCooldown: typeof record.retryAfter === 'number' && record.retryAfter > Date.now()
  };
}

/**
 * Menyimpan failure cooldown ke persistent state dengan backoff meningkat
 * @param {string} key
 * @param {object} data
 */
function setFailureCooldown(key, data) {
  if (!key || !data) return;
  const global = getGlobalFootballState();
  const cooldowns = { ...(global.failureCooldowns || {}) };
  const now = Date.now();

  // Bersihkan record yang sudah melewati masa retensi
  for (const [k, v] of Object.entries(cooldowns)) {
    const lastTime = v?.lastFailedAt || v?.failedAt || 0;
    if (!v || (now - lastTime > FAILURE_RETENTION_MS)) {
      delete cooldowns[k];
    }
  }

  // Jaga ukuran maksimum agar tidak membesar tanpa batas
  const keys = Object.keys(cooldowns);
  if (keys.length >= MAX_FAILURE_COOLDOWNS) {
    const oldestKey = keys.sort((a, b) => (cooldowns[a]?.lastFailedAt || 0) - (cooldowns[b]?.lastFailedAt || 0))[0];
    if (oldestKey) delete cooldowns[oldestKey];
  }

  const prevRecord = getFailureRecord(key);
  const consecutiveFailures = (prevRecord?.consecutiveFailures || 0) + 1;

  const sanitizedData = { ...data };
  if (sanitizedData.retryAfter !== undefined && sanitizedData.retryAfter !== null) {
    if (typeof sanitizedData.retryAfter !== 'number' || !Number.isFinite(sanitizedData.retryAfter) || sanitizedData.retryAfter <= 0 || sanitizedData.retryAfter > now + (MAX_RETRY_AFTER_SEC * 1000)) {
      sanitizedData.retryAfter = now + (5 * 60 * 1000);
    }
  }
  if (sanitizedData.cooldownMs !== undefined && sanitizedData.cooldownMs !== null) {
    if (typeof sanitizedData.cooldownMs !== 'number' || !Number.isFinite(sanitizedData.cooldownMs) || sanitizedData.cooldownMs <= 0 || sanitizedData.cooldownMs > (MAX_RETRY_AFTER_SEC * 1000)) {
      sanitizedData.cooldownMs = 5 * 60 * 1000;
    }
  }

  cooldowns[key] = {
    ...sanitizedData,
    key,
    consecutiveFailures,
    firstFailedAt: prevRecord?.firstFailedAt || now,
    lastFailedAt: now,
    updatedAt: new Date().toISOString()
  };

  saveGlobalFootballState({ failureCooldowns: cooldowns });
}

/**
 * Menghapus failure cooldown untuk key tertentu (misal setelah fetch sukses)
 * @param {string} key
 */
function deleteFailureCooldown(key) {
  if (!key) return;
  const global = getGlobalFootballState();
  if (global.failureCooldowns && global.failureCooldowns[key]) {
    const updated = { ...global.failureCooldowns };
    delete updated[key];
    saveGlobalFootballState({ failureCooldowns: updated });
  }
}

/**
 * Menghapus seluruh atau sebagian failure cooldown (misal saat konfigurasi diubah atau untuk reset)
 * @param {Function} [predicate]
 */
function clearFailureCooldowns(predicate = null) {
  const global = getGlobalFootballState();
  if (!global.failureCooldowns) return;
  if (!predicate) {
    saveGlobalFootballState({ failureCooldowns: {} });
    return;
  }
  const filtered = {};
  for (const [k, v] of Object.entries(global.failureCooldowns)) {
    if (!predicate(k, v)) {
      filtered[k] = v;
    }
  }
  saveGlobalFootballState({ failureCooldowns: filtered });
}

/**
 * Mengambil seluruh failure cooldown yang masih aktif
 * @returns {Record<string, object>}
 */
function getActiveFailureCooldowns() {
  const global = getGlobalFootballState();
  const now = Date.now();
  const result = {};
  for (const [k, v] of Object.entries(global.failureCooldowns || {})) {
    if (v && typeof v.retryAfter === 'number' && v.retryAfter > now) {
      result[k] = v;
    }
  }
  return result;
}

/**
 * Mengambil status sinkronisasi fixture spesifik untuk klub
 * @param {'persib'|'mancity'} clubKey
 * @returns {object}
 */
function getClubSyncState(clubKey) {
  const global = getGlobalFootballState();
  const cKey = String(clubKey || '').toLowerCase();
  const defaultClubState = DEFAULT_GLOBAL_STATE.clubSyncState[cKey] || {
    clubKey: cKey,
    lastAttemptAt: null,
    lastSuccessfulSyncAt: null,
    syncStatus: 'NEVER_SYNCED',
    syncStatusLabel: 'Belum Pernah Tersinkronisasi',
    lastError: null,
    failureCategory: null,
    retryAfter: null,
    dateRange: null,
    fixturesCount: 0
  };
  return {
    ...defaultClubState,
    ...((global.clubSyncState && global.clubSyncState[cKey]) || {})
  };
}

/**
 * Memperbarui status sinkronisasi fixture spesifik untuk klub
 * @param {'persib'|'mancity'} clubKey
 * @param {object} updates
 */
function updateClubSyncState(clubKey, updates = {}) {
  const global = getGlobalFootballState();
  const cKey = String(clubKey || '').toLowerCase();
  const current = getClubSyncState(cKey);
  const updatedClub = {
    ...current,
    ...updates,
    lastAttemptAt: updates.lastAttemptAt || new Date().toISOString()
  };

  if (updatedClub.retryAfter !== undefined && updatedClub.retryAfter !== null) {
    if (typeof updatedClub.retryAfter !== 'number' || !Number.isFinite(updatedClub.retryAfter) || updatedClub.retryAfter <= 0 || updatedClub.retryAfter > Date.now() + (MAX_RETRY_AFTER_SEC * 1000)) {
      updatedClub.retryAfter = null;
    }
  }

  const syncStateMap = {
    ...(global.clubSyncState || DEFAULT_GLOBAL_STATE.clubSyncState),
    [cKey]: updatedClub
  };

  saveGlobalFootballState({ clubSyncState: syncStateMap });
  return updatedClub;
}

/**
 * Membuat fingerprint konfigurasi non-reversibel tanpa menyimpan API key asli
 * Meng-hash seluruh identitas credential lengkap (provider, apiKey, baseUrl, host)
 * @param {string} provider
 * @param {string} [apiKey='']
 * @param {string} [baseUrl='']
 * @param {string} [host='']
 * @returns {string} SHA-256 hash string (64 karakter heksadesimal)
 */
function createConfigFingerprint(provider, apiKey = '', baseUrl = '', host = '') {
  const raw = `${provider || 'unknown'}|${baseUrl || ''}|${apiKey || ''}|${host || ''}`;
  return crypto.createHash('sha256').update(raw).digest('hex');
}

/**
 * Memeriksa perubahan konfigurasi provider dan melakukan invalidasi cooldown jika diperlukan
 * Mendukung migrasi transparan dari fingerprint legacy 16-karakter ke 64-karakter penuh
 * @param {string} provider
 * @param {string} [apiKey='']
 * @param {string} [baseUrl='']
 * @param {string} [host='']
 * @returns {boolean} True jika konfigurasi berubah
 */
function checkAndHandleConfigChange(provider, apiKey = '', baseUrl = '', host = '') {
  const global = getGlobalFootballState();
  const currentFp = createConfigFingerprint(provider, apiKey, baseUrl, host);
  const lastFp = global.lastConfigFingerprint;

  // Migrasi mulus: jika fingerprint tersimpan adalah format legacy 16-karakter yang cocok dengan prefix
  if (lastFp && lastFp.length === 16 && currentFp.startsWith(lastFp)) {
    saveGlobalFootballState({ lastConfigFingerprint: currentFp });
    return false;
  }

  if (lastFp && lastFp !== currentFp) {
    logger.info(`[FootballConfig] Konfigurasi provider berubah (${lastFp} -> ${currentFp}). Membersihkan failure cooldown.`);
    clearFailureCooldowns();
    saveGlobalFootballState({ lastConfigFingerprint: currentFp });
    return true;
  }

  if (!lastFp) {
    saveGlobalFootballState({ lastConfigFingerprint: currentFp });
  }

  return false;
}

/**
 * Memperbarui status rate limit dari response headers provider
 * @param {object} info
 */
function updateRateLimitInfo(info = {}) {
  const global = getGlobalFootballState();
  const current = global.rateLimit || {};
  const merged = {
    ...current,
    ...info,
    lastReadAt: new Date().toISOString()
  };

  if (typeof info.requestsRemaining === 'number' && !isNaN(info.requestsRemaining) && info.requestsRemaining >= 0) {
    if (info.requestsRemaining <= 3) {
      merged.mode = 'paused';
    } else if (info.requestsRemaining <= 9) {
      merged.mode = 'critical';
    } else if (info.requestsRemaining <= 20) {
      merged.mode = 'conserve';
    } else {
      merged.mode = 'normal';
    }
  } else {
    // Pertahankan mode dan requestsRemaining yang sudah ada, jangan reset ke 'normal'
    merged.mode = current.mode || 'normal';
    merged.requestsRemaining = (current.requestsRemaining !== undefined) ? current.requestsRemaining : null;
  }

  if (merged.resetAt !== undefined && merged.resetAt !== null) {
    if (typeof merged.resetAt !== 'number' || !Number.isFinite(merged.resetAt) || merged.resetAt <= 0 || merged.resetAt > Date.now() + (MAX_RETRY_AFTER_SEC * 1000)) {
      merged.resetAt = null;
    }
  }
  if (merged.retryAfter !== undefined && merged.retryAfter !== null) {
    if (typeof merged.retryAfter !== 'number' || !Number.isFinite(merged.retryAfter) || merged.retryAfter <= 0 || merged.retryAfter > MAX_RETRY_AFTER_SEC) {
      merged.retryAfter = null;
    }
  }

  saveGlobalFootballState({ rateLimit: merged });
}

/**
 * Mengambil status rate limit provider terkini (murni read-only)
 * TIDAK menulis persistent state meskipun rate limit sudah kedaluwarsa
 * @returns {object}
 */
function getRateLimitInfo() {
  const global = getGlobalFootballState();
  const rl = global.rateLimit || {};
  if (rl.isRateLimited && rl.resetAt && Date.now() >= rl.resetAt) {
    return {
      ...rl,
      isRateLimited: false,
      isExpired: true
    };
  }
  return rl;
}

/**
 * Memeriksa apakah provider sedang terkena rate limit global (HTTP 429)
 * @returns {boolean} True jika rate limit aktif dan resetAt masih di masa depan
 */
function isGlobalRateLimited() {
  const global = getGlobalFootballState();
  const rl = global.rateLimit;
  if (!rl || !rl.isRateLimited) {
    return false;
  }
  const now = Date.now();
  if (rl.resetAt && now >= rl.resetAt) {
    rl.isRateLimited = false;
    saveGlobalFootballState({ rateLimit: rl });
    return false;
  }
  return true;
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
      season: (typeof fixture.competition?.season === 'number' && Number.isFinite(fixture.competition.season))
        ? fixture.competition.season
        : null,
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
  recordCancellationSent,
  recordHealthCheckActivity,
  getHealthCheckCount,
  getNextBudgetAvailableAt,
  getFailureCooldown,
  getFailureRecord,
  isFailureCooldownActive,
  setFailureCooldown,
  deleteFailureCooldown,
  clearFailureCooldowns,
  getActiveFailureCooldowns,
  getClubSyncState,
  updateClubSyncState,
  createConfigFingerprint,
  checkAndHandleConfigChange,
  isGlobalRateLimited
};
