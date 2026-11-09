/**
 * Discord Server Builder Bot - Football Data & API Service
 * Mengambil, menormalkan, dan mengelola data jadwal, hasil pertandingan, statistik,
 * dan klasemen untuk Persib Bandung dan Manchester City di seluruh kompetisi resmi.
 *
 * Fitur Utama:
 * - Total Mock Isolation: Mock hanya aktif jika options.allowMock === true (untuk test/simulasi).
 * - Shared In-Memory & Persistent Cache dengan TTL adaptif lintas semua guild.
 * - Single-Flight Request Deduplication untuk mencegah pemanggilan ganda paralel.
 * - Rate Limit Monitoring: Membaca header provider (remaining, limit, retry-after).
 * - Rolling 24-Hour Request Budget: Menjaga penggunaan di bawah batas paket gratis (~80 req/hari).
 * - Adaptive Backoff & Quota Conservation Mode.
 */

const logger = require('../utils/logger');
const {
  isApiBudgetAvailable,
  recordOutboundApiRequest,
  updateRateLimitInfo,
  getRateLimitInfo,
  getConnectionHealth,
  updateConnectionHealth,
  getPersistentSharedCache,
  savePersistentSharedCache,
  registerWatchlistFixture,
  getWibDateString,
  getRollingRequestCount,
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
  getGlobalFootballState,
  getClubSyncState,
  updateClubSyncState,
  checkAndHandleConfigChange,
  isGlobalRateLimited
} = require('./footballConfig');

const REQUEST_TIMEOUT_MS = 10000;

// TTL Cache Konfigurasi
const FIXTURES_NORMAL_TTL_MS = 120 * 60 * 1000;  // 2 jam (jadwal biasa)
const FIXTURES_MATCHDAY_TTL_MS = 30 * 60 * 1000; // 30 menit (jika ada laga dalam 24 jam)
const FIXTURES_EMPTY_TTL_MS = 15 * 60 * 1000;    // 15 menit (jika provider mengembalikan hasil kosong valid)
const MATCH_DETAILS_TTL_MS = 60 * 60 * 1000;     // 1 jam (detail laga tuntas)
const STANDINGS_TTL_MS = 180 * 60 * 1000;        // 3 jam (klasemen liga)
const HEALTH_CHECK_TTL_MS = 15 * 60 * 1000;      // 15 menit (cache pemeriksaan /status akun)

// Kebijakan Failure Backoff / Negative Cache terpisah
const FAILURE_POLICIES = {
  NETWORK_TIMEOUT: {
    initialMs: 5 * 60 * 1000, // 5 menit
    maxMs: 30 * 60 * 1000,    // 30 menit
    jitterMs: 15 * 1000       // Maksimal 15 detik jitter
  },
  HTTP_5XX: {
    initialMs: 5 * 60 * 1000,
    maxMs: 30 * 60 * 1000,
    jitterMs: 15 * 1000
  },
  RATE_LIMITED: {
    initialMs: 5 * 60 * 1000,
    maxMs: 30 * 60 * 1000,
    jitterMs: 0
  },
  UNAUTHORIZED: {
    initialMs: 15 * 60 * 1000, // 15 menit
    maxMs: 60 * 60 * 1000,
    jitterMs: 0
  },
  PLAN_RESTRICTION: {
    initialMs: 30 * 60 * 1000, // 30 menit
    maxMs: 60 * 60 * 1000,
    jitterMs: 0
  },
  INVALID_RESPONSE: {
    initialMs: 10 * 60 * 1000, // 10 menit
    maxMs: 30 * 60 * 1000,
    jitterMs: 10 * 1000
  },
  FETCH_FAILED: {
    initialMs: 5 * 60 * 1000,
    maxMs: 30 * 60 * 1000,
    jitterMs: 15 * 1000
  },
  INVALID_PARAMETERS: {
    initialMs: 60 * 60 * 1000, // 1 jam backoff (jangan spam request saat parameter atau season salah)
    maxMs: 24 * 60 * 60 * 1000,
    jitterMs: 0
  }
};

/**
 * Mengkategorikan error fetch fixture untuk penentuan cooldown
 * @param {Error|object} err
 * @returns {string}
 */
function categorizeFixtureError(err) {
  if (!err) return 'FETCH_FAILED';
  if (err.code === 'BUDGET_EXHAUSTED') return 'BUDGET_EXHAUSTED';
  if (err.code === 'UNAUTHORIZED' || err.status === 401 || err.status === 403) {
    return 'UNAUTHORIZED';
  }
  if (err.code === 'RATE_LIMITED' || err.status === 429) {
    return 'RATE_LIMITED';
  }
  if (err.code === 'PLAN_RESTRICTION') {
    return 'PLAN_RESTRICTION';
  }
  if (err.code === 'INVALID_PARAMETERS' || (typeof err.status === 'number' && err.status === 400)) {
    return 'INVALID_PARAMETERS';
  }
  if (err.code === 'ETIMEDOUT' || err.name === 'AbortError' || err.message?.includes('timeout') || err.message?.includes('ENOTFOUND') || err.message?.includes('ECONNREFUSED')) {
    return 'NETWORK_TIMEOUT';
  }
  if (err.code === 'INVALID_RESPONSE' || err.code === 'INVALID_JSON') {
    return 'INVALID_RESPONSE';
  }
  if (typeof err.status === 'number' && err.status >= 500 && err.status < 600) {
    return 'HTTP_5XX';
  }
  return 'FETCH_FAILED';
}

// Batas maksimum retry-after aman (7 hari = 604.800 detik)
const MAX_RETRY_AFTER_SEC = 7 * 24 * 60 * 60;

/**
 * Menghitung durasi failure cooldown dengan exponential backoff dan jitter
 * @param {string} category
 * @param {number} consecutiveFailures
 * @param {object} [options]
 * @returns {number} Durasi ms
 */
function calculateFailureCooldown(category, consecutiveFailures = 1, options = {}) {
  const policy = FAILURE_POLICIES[category] || FAILURE_POLICIES.FETCH_FAILED;
  if (category === 'RATE_LIMITED' && typeof options.retryAfterSec === 'number' && Number.isFinite(options.retryAfterSec) && options.retryAfterSec > 0) {
    const rawMs = options.retryAfterSec * 1000;
    if (Number.isFinite(rawMs) && rawMs <= MAX_RETRY_AFTER_SEC * 1000) {
      return rawMs;
    }
    return 60 * 1000;
  }
  const factor = Math.pow(2, Math.max(0, consecutiveFailures - 1));
  const base = Math.min(policy.initialMs * factor, policy.maxMs);
  const jitter = policy.jitterMs > 0 ? Math.floor(Math.random() * policy.jitterMs) : 0;
  return base + jitter;
}

// Rentang pencarian jadwal pertandingan (default 30 hari ke depan, bebas parameter 'next')
const DEFAULT_SEARCH_DAYS = 30;

// In-Memory Shared Cache: key -> { data, source, isMock, fetchedAt, expiresAt }
const memoryCache = new Map();

// In-Flight Request Deduplication (Single-flight Promise)
const inFlightRequests = new Map();

// Rate-limited logger untuk mencegah spam log setiap 60 detik
const lastLogTimes = new Map();
function logRateLimited(key, level, message, intervalMs = 15 * 60 * 1000) {
  const now = Date.now();
  const last = lastLogTimes.get(key) || 0;
  if (now - last >= intervalMs) {
    lastLogTimes.set(key, now);
    if (typeof logger[level] === 'function') {
      logger[level](message);
    } else {
      logger.info(message);
    }
  }
}

// Definisi Klub Utama
const CLUBS = {
  PERSIB: {
    key: 'persib',
    name: 'Persib Bandung',
    shortName: 'Persib',
    aliases: ['persib', 'persib bandung', 'maung bandung', 'pangeran biru'],
    apiFootballId: 2445,
    theSportsDbId: 139356,
    color: 0x005BAC, // Biru Persib
    logoUrl: 'https://media.api-sports.io/football/teams/2445.png',
    venue: 'Stadion Gelora Bandung Lautan Api',
    defaultLeagueName: 'BRI Liga 1 Indonesia',
    seasonCalendarType: 'cross-year'
  },
  MANCITY: {
    key: 'mancity',
    name: 'Manchester City',
    shortName: 'Man City',
    aliases: ['manchester city', 'man city', 'mcfc', 'city', 'the citizens', 'sky blues'],
    apiFootballId: 50,
    theSportsDbId: 133613,
    color: 0x6CABDD, // Sky Blue City
    logoUrl: 'https://media.api-sports.io/football/teams/50.png',
    venue: 'Etihad Stadium',
    defaultLeagueName: 'Premier League',
    seasonCalendarType: 'cross-year'
  }
};

/**
 * Format tanggal dan waktu ke zona Asia/Jakarta (WIB)
 * @param {string|Date} dateInput
 * @returns {{ isoDate: string, timeWib: string, formattedDateId: string, dayName: string }}
 */
function getWibDateParts(dateInput) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) {
    return {
      isoDate: '1970-01-01',
      timeWib: '00:00 WIB',
      formattedDateId: 'Tanggal tidak valid',
      dayName: 'Senin'
    };
  }

  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });

  const parts = formatter.format(d).split(', ');
  const [year, month, day] = parts[0].split('-');
  const [hour, minute] = parts[1].split(':');

  const INDO_DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const INDO_MONTHS = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];

  const dayIndex = new Date(Date.UTC(parseInt(year, 10), parseInt(month, 10) - 1, parseInt(day, 10))).getUTCDay();
  const dayName = INDO_DAYS[dayIndex] || 'Senin';
  const monthName = INDO_MONTHS[parseInt(month, 10) - 1] || '';

  return {
    isoDate: `${year}-${month}-${day}`,
    timeWib: `${hour}:${minute} WIB`,
    formattedDateId: `${dayName}, ${parseInt(day, 10)} ${monthName} ${year}`,
    dayName
  };
}

/**
 * Menghitung rentang tanggal pencarian jadwal dalam zona Asia/Jakarta (WIB)
 * Menggunakan from (hari ini) dan to (+daysAhead hari) untuk kompatibilitas penuh Free Tier API-Football
 * @param {string|Date|null} [startDateInput=null]
 * @param {number} [daysAhead=DEFAULT_SEARCH_DAYS]
 * @returns {{ startDate: string, endDate: string, daysAhead: number }}
 */
function getSearchDateRange(startDateInput = null, daysAhead = DEFAULT_SEARCH_DAYS) {
  const now = startDateInput ? new Date(startDateInput).getTime() : Date.now();
  const startWib = getWibDateParts(now);
  const validDays = typeof daysAhead === 'number' && daysAhead > 0 ? daysAhead : DEFAULT_SEARCH_DAYS;
  const endWib = getWibDateParts(now + validDays * 24 * 60 * 60 * 1000);
  return {
    startDate: startWib.isoDate,
    endDate: endWib.isoDate,
    daysAhead: validDays
  };
}

/**
 * Resolusi tahun awal musim (season) dari tanggal pertandingan.
 * Pada format lintas tahun (cross-year, misal Liga 1 & Premier League):
 * - Bulan Juli - Desember (bulan 7-12) adalah awal musim (tahun Y).
 * - Bulan Januari - Juni (bulan 1-6) adalah paruh kedua musim berjalan (tahun Y - 1).
 * Pada format tahun kalender tunggal (calendar):
 * - Menggunakan tahun kalender langsung (tahun Y).
 * @param {string|Date|number} dateInput
 * @param {'cross-year'|'calendar'} [calendarType='cross-year']
 * @returns {number|null}
 */
function resolveSeasonFromDate(dateInput, calendarType = 'cross-year') {
  if (!dateInput) return null;
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return null;

  const wib = getWibDateParts(d);
  const [yearStr, monthStr] = (wib.isoDate || '').split('-');
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10);
  if (!Number.isFinite(year) || !Number.isFinite(month)) return null;

  if (calendarType === 'cross-year') {
    return month >= 7 ? year : year - 1;
  }
  return year;
}

/**
 * Menentukan parameter season API-Football secara konsisten, aman, dan dapat dikonfigurasi.
 * Prioritas penentuan:
 * 1. options.season (jika diberikan secara eksplisit)
 * 2. process.env.FOOTBALL_DEFAULT_SEASON (jika diatur di environment hosting)
 * 3. clubConfig.defaultSeason (jika ada pada konfigurasi klub)
 * 4. Perhitungan tanggal dinamis berdasarkan zona WIB dan tipe musim klub
 * @param {string|Date|number} dateInput
 * @param {string} [clubKey]
 * @param {object} [options]
 * @returns {number}
 */
function resolveFootballSeason(dateInput, clubKey = null, options = {}) {
  // 1. Opsi eksplisit dari pemanggil
  if (options && options.season !== undefined && options.season !== null) {
    const parsed = Number(options.season);
    if (Number.isFinite(parsed) && parsed >= 1900 && parsed <= 2100) {
      return Math.floor(parsed);
    }
  }

  // 2. Override environment variable jika valid
  if (process.env.FOOTBALL_DEFAULT_SEASON) {
    const envSeason = Number(process.env.FOOTBALL_DEFAULT_SEASON);
    if (Number.isFinite(envSeason) && envSeason >= 1900 && envSeason <= 2100) {
      return Math.floor(envSeason);
    }
  }

  // 3. Konfigurasi default klub jika ada
  const club = clubKey ? (CLUBS[clubKey.toUpperCase()] || null) : null;
  if (club && typeof club.defaultSeason === 'number' && Number.isFinite(club.defaultSeason)) {
    return club.defaultSeason;
  }

  // 4. Kalkulasi otomatis dari tanggal (WIB)
  const calendarType = club?.seasonCalendarType || 'cross-year';
  const calculated = resolveSeasonFromDate(dateInput, calendarType);
  if (typeof calculated === 'number' && Number.isFinite(calculated)) {
    return calculated;
  }

  // Fallback dari waktu saat ini
  const currentCalculated = resolveSeasonFromDate(Date.now(), calendarType);
  return currentCalculated || new Date().getFullYear();
}

/**
 * Normalisasi status pertandingan ke kode standar
 * @param {string} rawStatus
 * @returns {{ code: string, label: string, isFinished: boolean, isLive: boolean, isUpcoming: boolean, isPostponed: boolean, isCancelled: boolean }}
 */
function normalizeMatchStatus(rawStatus = '') {
  const s = String(rawStatus || '').toUpperCase().trim();

  // Finished status
  if (['FT', 'AET', 'PEN', 'FULL TIME', 'FINISHED', 'MATCH FINISHED'].includes(s)) {
    return {
      code: s.startsWith('PEN') ? 'PEN' : (s.startsWith('AET') ? 'AET' : 'FT'),
      label: s === 'PEN' ? 'Adu Penalti (Selesai)' : (s === 'AET' ? 'Perpanjangan Waktu (Selesai)' : 'Full Time (Selesai)'),
      isFinished: true,
      isLive: false,
      isUpcoming: false,
      isPostponed: false,
      isCancelled: false
    };
  }

  // Live / In-play status
  if (['1H', '2H', 'HT', 'ET', 'P', 'LIVE', 'IN PLAY', 'HALFTIME'].includes(s)) {
    return {
      code: s === 'HT' || s === 'HALFTIME' ? 'HT' : 'LIVE',
      label: s === 'HT' || s === 'HALFTIME' ? 'Turun Minum (HT)' : 'Sedang Berlangsung',
      isFinished: false,
      isLive: true,
      isUpcoming: false,
      isPostponed: false,
      isCancelled: false
    };
  }

  // Postponed / Rescheduled
  if (['PST', 'POSTPONED', 'SUSP', 'SUSPENDED', 'INT', 'INTERRUPTED'].includes(s)) {
    return {
      code: 'PST',
      label: 'Ditunda (Postponed)',
      isFinished: false,
      isLive: false,
      isUpcoming: false,
      isPostponed: true,
      isCancelled: false
    };
  }

  // Cancelled / Abandoned
  if (['CANC', 'CANCELLED', 'ABD', 'ABANDONED', 'AWD', 'WO'].includes(s)) {
    return {
      code: 'CANC',
      label: 'Dibatalkan (Cancelled)',
      isFinished: false,
      isLive: false,
      isUpcoming: false,
      isPostponed: false,
      isCancelled: true
    };
  }

  // Upcoming / Not Started
  return {
    code: 'NS',
    label: 'Belum Dimulai',
    isFinished: false,
    isLive: false,
    isUpcoming: true,
    isPostponed: false,
    isCancelled: false
  };
}

/**
 * Menyelesaikan konfigurasi provider secara eksplisit (Direct API-Sports vs RapidAPI)
 * Bebas dari heuristik panjang token / regex guessing.
 * @returns {object}
 */
function getProviderConfig() {
  const rawProvider = (process.env.FOOTBALL_API_PROVIDER || '').toLowerCase().trim();
  const directKey = (process.env.FOOTBALL_API_KEY || process.env.API_FOOTBALL_KEY || '').trim();
  const rapidKey = (process.env.RAPIDAPI_KEY || '').trim();
  const rapidHost = (process.env.RAPIDAPI_HOST || 'api-football-v1.p.rapidapi.com').trim();

  let resolved = null;

  // A. Pilihan Eksplisit Direct API-Sports
  if (rawProvider === 'direct') {
    if (!directKey) {
      resolved = {
        configured: false,
        provider: 'direct',
        displayName: 'Direct API-Sports',
        error: 'CREDENTIAL_MISSING',
        message: 'FOOTBALL_API_KEY belum dikonfigurasi untuk Direct API-Sports'
      };
    } else {
      resolved = {
        configured: true,
        provider: 'direct',
        displayName: 'API-Football (Direct API-Sports)',
        baseUrl: 'https://v3.football.api-sports.io',
        headers: { 'x-apisports-key': directKey },
        host: 'v3.football.api-sports.io',
        keyMasked: directKey.length > 8 ? `${directKey.slice(0, 4)}...${directKey.slice(-4)}` : '****'
      };
    }
  } else if (rawProvider === 'rapidapi') {
    // B. Pilihan Eksplisit RapidAPI - JANGAN mencampur directKey ke header RapidAPI
    if (!rapidKey) {
      resolved = {
        configured: false,
        provider: 'rapidapi',
        displayName: 'RapidAPI',
        error: 'CREDENTIAL_MISSING',
        message: 'RAPIDAPI_KEY belum dikonfigurasi untuk RapidAPI'
      };
    } else {
      resolved = {
        configured: true,
        provider: 'rapidapi',
        displayName: 'API-Football (RapidAPI)',
        baseUrl: 'https://api-football-v1.p.rapidapi.com/v3',
        headers: {
          'x-rapidapi-key': rapidKey,
          'x-rapidapi-host': rapidHost
        },
        host: rapidHost,
        keyMasked: rapidKey.length > 8 ? `${rapidKey.slice(0, 4)}...${rapidKey.slice(-4)}` : '****'
      };
    }
  } else if (rawProvider && rawProvider !== 'direct' && rawProvider !== 'rapidapi') {
    // Provider eksplisit tetapi tidak valid
    resolved = {
      configured: false,
      provider: rawProvider,
      displayName: `Provider Tidak Dikenal (${rawProvider})`,
      error: 'INVALID_PROVIDER',
      message: `FOOTBALL_API_PROVIDER "${rawProvider}" tidak valid (gunakan "direct" atau "rapidapi")`
    };
  } else if (directKey && !rapidKey) {
    // C. Kompatibilitas Legacy (FOOTBALL_API_PROVIDER tidak diisi)
    resolved = {
      configured: true,
      provider: 'direct',
      displayName: 'API-Football (Direct API-Sports)',
      baseUrl: 'https://v3.football.api-sports.io',
      headers: { 'x-apisports-key': directKey },
      host: 'v3.football.api-sports.io',
      keyMasked: directKey.length > 8 ? `${directKey.slice(0, 4)}...${directKey.slice(-4)}` : '****'
    };
  } else if (rapidKey && !directKey) {
    resolved = {
      configured: true,
      provider: 'rapidapi',
      displayName: 'API-Football (RapidAPI)',
      baseUrl: 'https://api-football-v1.p.rapidapi.com/v3',
      headers: {
        'x-rapidapi-key': rapidKey,
        'x-rapidapi-host': rapidHost
      },
      host: rapidHost,
      keyMasked: rapidKey.length > 8 ? `${rapidKey.slice(0, 4)}...${rapidKey.slice(-4)}` : '****'
    };
  } else if (directKey && rapidKey) {
    resolved = {
      configured: false,
      provider: 'ambiguous',
      displayName: 'Konfigurasi Ambigu',
      error: 'AMBIGUOUS_CONFIG',
      message: 'Konfigurasi ambigu: FOOTBALL_API_KEY dan RAPIDAPI_KEY keduanya terisi tanpa FOOTBALL_API_PROVIDER'
    };
  } else {
    resolved = {
      configured: false,
      provider: 'none',
      displayName: 'Belum Dikonfigurasi',
      error: 'NO_API_KEY',
      message: 'API Key tidak dikonfigurasi'
    };
  }

  return resolved;
}

/**
 * Melakukan sinkronisasi dan deteksi perubahan konfigurasi provider hanya saat request outbound nyata
 * @param {object} providerCfg
 */
function syncProviderConfigInvalidation(providerCfg) {
  if (providerCfg && providerCfg.configured) {
    const directKey = (process.env.FOOTBALL_API_KEY || process.env.API_FOOTBALL_KEY || '').trim();
    const rapidKey = (process.env.RAPIDAPI_KEY || '').trim();
    const key = providerCfg.provider === 'direct' ? directKey : (rapidKey || directKey);
    const changed = checkAndHandleConfigChange(providerCfg.provider, key, providerCfg.baseUrl, providerCfg.host);
    if (changed) {
      memoryCache.clear();
    }
  }
}

/**
 * Mengekstrak pesan kesalahan dari properti errors API-Football secara aman
 * Menangani berbagai variasi: object, array, string, null, undefined.
 * @param {any} errors
 * @returns {string|null} Pesan error yang telah disanitasi atau null jika tidak ada error
 */
function extractApiFootballError(errors) {
  if (!errors) return null;
  if (Array.isArray(errors)) {
    return errors.length > 0 ? errors.map(String).join(', ') : null;
  }
  if (typeof errors === 'object') {
    const keys = Object.keys(errors);
    if (keys.length === 0) return null;
    return keys.map(k => `${k}: ${errors[k]}`).join(', ');
  }
  if (typeof errors === 'string' && errors.trim().length > 0) {
    return errors.trim();
  }
  return null;
}

/**
 * Mendapatkan status konfigurasi API Football, koneksi nyata, dan kuota terkini
 * Membedakan Configuration Status, Connection Status, dan Data/Sync Status.
 * @returns {object}
 */
function getFootballApiStatus() {
  const providerCfg = getProviderConfig();
  const theSportsDbKey = (process.env.THESPORTSDB_API_KEY || '').trim();
  const rateLimit = getRateLimitInfo();
  const connHealth = getConnectionHealth();
  const regularCount = getRollingRequestCount('REGULAR');
  const priorityCount = getRollingRequestCount('PRIORITY');
  const totalCount = getRollingRequestCount('TOTAL');
  const healthCheckCount = getHealthCheckCount();
  const nextRegAvail = getNextBudgetAvailableAt(false);
  const activeCooldowns = getActiveFailureCooldowns();
  const persibSync = getClubSyncState('persib');
  const citySync = getClubSyncState('mancity');

  let syncStatus = 'NEVER_SYNCED';
  let syncStatusLabel = 'Belum Pernah Tersinkronisasi (Never Synced)';

  const clubs = [persibSync, citySync];
  const hasInvalidParams = clubs.some(c => c.syncStatus === 'INVALID_PARAMETERS' || c.failureCategory === 'INVALID_PARAMETERS');
  const hasFailure = clubs.some(c => c.syncStatus === 'FAILED');
  const hasCooldown = Object.keys(activeCooldowns).length > 0 || clubs.some(c => c.syncStatus === 'IN_COOLDOWN');
  const hasProviderQuotaLow = clubs.some(c => c.syncStatus === 'PROVIDER_QUOTA_LOW');
  const hasBudgetExhausted = clubs.some(c => c.syncStatus === 'BUDGET_EXHAUSTED');
  const allSuccess = clubs.every(c => c.syncStatus === 'SUCCESS' || c.syncStatus === 'EMPTY_SUCCESS');
  const anySuccess = clubs.some(c => c.syncStatus === 'SUCCESS' || c.syncStatus === 'EMPTY_SUCCESS');

  if (hasInvalidParams) {
    syncStatus = 'INVALID_PARAMETERS';
    syncStatusLabel = `Parameter / Musim Tidak Valid (${persibSync.lastError || citySync.lastError || 'Periksa Konfigurasi Season'})`;
  } else if (hasFailure) {
    syncStatus = 'FAILED';
    syncStatusLabel = `Gagal Sinkronisasi (${persibSync.lastError || citySync.lastError || connHealth.lastError || 'Terjadi Kesalahan'})`;
  } else if (hasCooldown) {
    syncStatus = 'IN_COOLDOWN';
    syncStatusLabel = 'Dalam Failure Cooldown (Currently In Cooldown)';
  } else if (hasProviderQuotaLow) {
    syncStatus = 'PROVIDER_QUOTA_LOW';
    syncStatusLabel = 'Kuota Provider Menipis (Request Non-Prioritas Ditunda)';
  } else if (hasBudgetExhausted) {
    syncStatus = 'BUDGET_EXHAUSTED';
    syncStatusLabel = 'Budget Reguler Tercapai (60/60)';
  } else if (allSuccess) {
    syncStatus = 'SUCCESS';
    syncStatusLabel = 'Berhasil Tersinkronisasi (Successfully Synced)';
  } else if (anySuccess) {
    syncStatus = 'PARTIAL';
    syncStatusLabel = 'Sinkronisasi Sebagian (Partial Sync)';
  } else if (connHealth.lastSuccessfulSyncAt) {
    syncStatus = 'SUCCESS';
    syncStatusLabel = 'Berhasil Tersinkronisasi (Successfully Synced)';
  }

  if (providerCfg.configured) {
    let connStatusDisplay = 'Belum Diverifikasi';
    if (connHealth.status === 'connected') {
      connStatusDisplay = 'Terhubung (Connected)';
    } else if (connHealth.status === 'unauthorized') {
      connStatusDisplay = 'Unauthorized (API Key Invalid / Ditolak)';
    } else if (connHealth.status === 'rate_limited') {
      connStatusDisplay = 'Rate Limited (Kuota Habis / Backoff)';
    } else if (connHealth.status === 'unavailable') {
      connStatusDisplay = 'Tidak Tersedia (Connection Error)';
    }

    const quotaDisplay = rateLimit.lastReadAt !== null && rateLimit.requestsRemaining !== null
      ? `${rateLimit.requestsRemaining}/${rateLimit.requestsLimit || '100'} req (Mode: ${rateLimit.mode || 'normal'})`
      : 'Belum Tersinkronisasi';

    const parseTimestampMs = (val) => {
      if (!val) return null;
      const ms = typeof val === 'number' ? val : new Date(val).getTime();
      return (typeof ms === 'number' && Number.isFinite(ms)) ? ms : null;
    };

    const syncCandidates = [
      persibSync.lastSuccessfulSyncAt,
      citySync.lastSuccessfulSyncAt,
      connHealth.lastSuccessfulSyncAt
    ].filter(Boolean);

    let latestSuccessfulSyncAt = null;
    let maxSyncMs = -1;

    for (const cand of syncCandidates) {
      const ms = parseTimestampMs(cand);
      if (ms !== null && ms > maxSyncMs) {
        maxSyncMs = ms;
        latestSuccessfulSyncAt = cand;
      }
    }

    const isFutureTimestamp = (value) =>
      typeof value === 'number' &&
      Number.isFinite(value) &&
      value > Date.now();

    const isQuotaLow = typeof rateLimit.requestsRemaining === 'number' && rateLimit.requestsRemaining <= 3;

    const retryAfter = (persibSync.syncStatus === 'PROVIDER_QUOTA_LOW' && isFutureTimestamp(persibSync.retryAfter))
      ? persibSync.retryAfter
      : (citySync.syncStatus === 'PROVIDER_QUOTA_LOW' && isFutureTimestamp(citySync.retryAfter))
        ? citySync.retryAfter
        : (isQuotaLow && isFutureTimestamp(rateLimit.resetAt))
          ? rateLimit.resetAt
          : null;

    return {
      configured: true,
      provider: providerCfg.displayName,
      providerKey: providerCfg.provider,
      keyMasked: providerCfg.keyMasked,
      status: connStatusDisplay,
      connectionStatus: connHealth.status,
      requestsRemaining: rateLimit.requestsRemaining,
      requestsLimit: rateLimit.requestsLimit,
      quotaDisplay,
      quotaMode: rateLimit.mode,
      isRateLimited: rateLimit.isRateLimited,
      lastReadAt: rateLimit.lastReadAt,
      lastSuccessfulSyncAt: latestSuccessfulSyncAt,
      syncStatus,
      syncStatusLabel,
      regularBudgetCount: regularCount,
      regularBudgetLimit: 60,
      priorityBudgetCount: priorityCount,
      priorityBudgetLimit: 20,
      totalInternalBudgetCount: totalCount,
      totalInternalBudgetLimit: 80,
      healthCheckCount,
      nextRegularBudgetAvailableAt: nextRegAvail,
      activeCooldowns,
      retryAfter,
      clubSync: {
        persib: persibSync,
        mancity: citySync
      }
    };
  }

  if (providerCfg.error === 'AMBIGUOUS_CONFIG') {
    return {
      configured: false,
      provider: 'Konfigurasi Ambigu (Pilih FOOTBALL_API_PROVIDER=direct atau rapidapi)',
      providerKey: 'ambiguous',
      keyMasked: null,
      status: 'Konfigurasi Ambigu',
      connectionStatus: 'ambiguous',
      requestsRemaining: null,
      requestsLimit: null,
      quotaDisplay: 'Belum Tersinkronisasi',
      quotaMode: 'none',
      isRateLimited: false,
      lastReadAt: null,
      lastSuccessfulSyncAt: null
    };
  }

  if (providerCfg.error === 'INVALID_PROVIDER') {
    return {
      configured: false,
      provider: `Provider Tidak Valid (${providerCfg.provider})`,
      providerKey: providerCfg.provider,
      keyMasked: null,
      status: 'Konfigurasi Tidak Valid',
      connectionStatus: 'invalid_provider',
      requestsRemaining: null,
      requestsLimit: null,
      quotaDisplay: 'Belum Tersinkronisasi',
      quotaMode: 'none',
      isRateLimited: false,
      lastReadAt: null,
      lastSuccessfulSyncAt: null
    };
  }

  if (theSportsDbKey) {
    const masked = theSportsDbKey.length > 6 ? `${theSportsDbKey.slice(0, 3)}...${theSportsDbKey.slice(-3)}` : '***';
    return {
      configured: false,
      provider: 'TheSportsDB (Belum Diimplementasikan / In Development)',
      providerKey: 'thesportsdb',
      keyMasked: masked,
      status: 'Not Implemented',
      connectionStatus: 'not_implemented',
      requestsRemaining: null,
      requestsLimit: null,
      quotaDisplay: 'Belum Tersinkronisasi',
      quotaMode: 'none',
      isRateLimited: false,
      lastReadAt: null,
      lastSuccessfulSyncAt: null
    };
  }

  return {
    configured: false,
    provider: 'Belum Dikonfigurasi (Data API Tidak Tersedia)',
    providerKey: 'none',
    keyMasked: null,
    status: 'Unconfigured',
    connectionStatus: 'unconfigured',
    requestsRemaining: null,
    requestsLimit: null,
    quotaDisplay: 'Belum Tersinkronisasi',
    quotaMode: 'none',
    isRateLimited: false,
    lastReadAt: null,
    lastSuccessfulSyncAt: null
  };
}

/**
 * Membaca header Retry-After (mendukung format delta-seconds dan HTTP-date)
 * @param {string|null} headerValue
 * @returns {number|null} Nilai detik (seconds) non-negatif atau null jika tidak valid
 */
function parseRetryAfter(headerValue) {
  if (!headerValue || typeof headerValue !== 'string') return null;
  const trimmed = headerValue.trim();
  if (!trimmed) return null;

  // 1. Cek delta-seconds (misal "120")
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds)) {
    // Tolak nilai tidak masuk akal atau terlalu besar (misal 1e308, float overflow)
    if (Math.abs(seconds) > MAX_RETRY_AFTER_SEC) return null;
    if (seconds <= 0) return 1; // Fallback minimal 1 detik cegah loop retry 0
    return Math.floor(seconds);
  }

  // 2. Cek HTTP-date (misal "Wed, 21 Oct 2026 07:28:00 GMT")
  const parsedDate = Date.parse(trimmed);
  if (!isNaN(parsedDate) && Number.isFinite(parsedDate)) {
    const diffSec = Math.ceil((parsedDate - Date.now()) / 1000);
    if (Number.isFinite(diffSec)) {
      // Tolak HTTP-date di masa depan yang terlalu jauh (> 7 hari)
      if (diffSec > MAX_RETRY_AFTER_SEC) return null;
      return Math.max(1, diffSec);
    }
  }

  return null;
}

/**
 * Ekstraksi header rate limit dari response HTTP secara case-insensitive
 * @param {Headers} headers
 * @returns {object}
 */
function extractRateLimitHeaders(headers) {
  if (!headers || typeof headers.get !== 'function') return {};

  const getHeader = (name) => headers.get(name) || headers.get(name.toLowerCase()) || headers.get(name.toUpperCase());

  const limitRaw = getHeader('x-ratelimit-requests-limit') || getHeader('X-RateLimit-Limit');
  const remainingRaw = getHeader('x-ratelimit-requests-remaining') || getHeader('X-RateLimit-Remaining');
  const retryAfterRaw = getHeader('retry-after');

  const result = {};
  if (limitRaw !== null && limitRaw !== undefined) {
    const parsed = parseInt(limitRaw, 10);
    if (!isNaN(parsed) && Number.isFinite(parsed)) result.requestsLimit = parsed;
  }
  if (remainingRaw !== null && remainingRaw !== undefined) {
    const parsed = parseInt(remainingRaw, 10);
    if (!isNaN(parsed) && Number.isFinite(parsed)) result.requestsRemaining = parsed;
  }
  if (retryAfterRaw !== null && retryAfterRaw !== undefined) {
    const parsed = parseRetryAfter(String(retryAfterRaw));
    if (parsed !== null && Number.isFinite(parsed) && parsed > 0 && parsed <= MAX_RETRY_AFTER_SEC) result.retryAfter = parsed;
  }

  return result;
}

/**
 * Fetch HTTP dengan batas waktu (timeout), budget check, response error validation, dan pembacaan rate-limit headers
 * @param {string} url
 * @param {object} headers
 * @param {number} [timeoutMs]
 * @param {boolean} [isPriority=false]
 * @param {'REGULAR'|'PRIORITY'|'HEALTH_CHECK'} [requestType='REGULAR']
 * @returns {Promise<any>}
 */
async function fetchJsonWithTimeout(url, headers = {}, timeoutMs = REQUEST_TIMEOUT_MS, isPriority = false, requestType = 'REGULAR') {
  const isHealthCheck = requestType === 'HEALTH_CHECK';

  if (!isHealthCheck) {
    const resolvedType = (requestType === 'PRIORITY' || isPriority === true) ? 'PRIORITY' : 'REGULAR';
    // 1. Periksa ketersediaan budget kuota 24 jam aplikasi
    const budget = isApiBudgetAvailable(resolvedType);
    if (!budget.allowed) {
      const budgetErr = new Error(`API Request dibatalkan: ${budget.reason}`);
      budgetErr.code = 'BUDGET_EXHAUSTED';
      budgetErr.status = 429;
      budgetErr.mode = budget.mode;
      logRateLimited('budget_exhausted', 'warn', `[FootballAPI] ${budgetErr.message}`);
      throw budgetErr;
    }

    // 2. Catat request outbound secara atomik sebelum pengiriman (hanya regular & priority)
    recordOutboundApiRequest(resolvedType, { url });
  } else {
    // Jalur khusus Health Check: Terisolasi dari internal budget reguler & prioritas
    const globalState = getGlobalFootballState();
    const rl = globalState.rateLimit;
    if (rl.isRateLimited && typeof rl.resetAt === 'number' && Number.isFinite(rl.resetAt) && Date.now() < rl.resetAt) {
      const waitSec = Math.ceil((rl.resetAt - Date.now()) / 1000);
      const rlErr = new Error(`Health check ditunda: Provider rate limit aktif (Backoff ${waitSec}s)`);
      rlErr.code = 'RATE_LIMITED';
      rlErr.status = 429;
      throw rlErr;
    }

    // Catat ke log metrik health check terpisah (TIDAK menyentuh requestLog regular/priority)
    recordHealthCheckActivity();
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'DiscordFootballBot/1.0 (+https://discord.com)',
        ...headers
      }
    });
    clearTimeout(timer);

    // 3. Baca dan perbarui status rate limit dari headers provider
    const rlInfo = extractRateLimitHeaders(res.headers);
    if (Object.keys(rlInfo).length > 0) {
      updateRateLimitInfo(rlInfo);
      if (typeof rlInfo.requestsRemaining === 'number' && rlInfo.requestsRemaining <= 10) {
        logRateLimited(
          'quota_low',
          'warn',
          `[FootballAPI] Sisa kuota provider menipis: ${rlInfo.requestsRemaining}/${rlInfo.requestsLimit || '100'} request.`
        );
      }
    }

    // 4. Tangani respons HTTP 429 Too Many Requests
    if (res.status === 429) {
      const retrySec = (typeof rlInfo.retryAfter === 'number' && Number.isFinite(rlInfo.retryAfter) && rlInfo.retryAfter > 0 && rlInfo.retryAfter <= MAX_RETRY_AFTER_SEC)
        ? rlInfo.retryAfter
        : 60;
      const rawResetAt = Date.now() + (retrySec * 1000);
      const safeResetAt = (typeof rawResetAt === 'number' && Number.isFinite(rawResetAt) && rawResetAt > Date.now() && rawResetAt <= Date.now() + (MAX_RETRY_AFTER_SEC * 1000))
        ? rawResetAt
        : Date.now() + 60000;
      updateRateLimitInfo({
        isRateLimited: true,
        retryAfter: retrySec,
        resetAt: safeResetAt
      });
      updateConnectionHealth({ status: 'rate_limited', lastError: `HTTP 429 (Backoff ${retrySec}s)` });
      logRateLimited(
        'http_429',
        'error',
        `[FootballAPI] HTTP 429 (Rate Limit Exceeded). Backoff selama ${retrySec} detik.`
      );
      const rateLimitErr = new Error(`HTTP 429: Kuota rate limit provider habis. Backoff ${retrySec}s.`);
      rateLimitErr.code = 'RATE_LIMITED';
      rateLimitErr.status = 429;
      rateLimitErr.retryAfter = retrySec;
      throw rateLimitErr;
    }

    // 5. Tangani respons HTTP 401 / 403 Unauthorized
    if (res.status === 401 || res.status === 403) {
      updateConnectionHealth({ status: 'unauthorized', lastError: `HTTP ${res.status}: Autentikasi ditolak` });
      const authErr = new Error(`HTTP ${res.status}: Autentikasi API-Football ditolak oleh provider.`);
      authErr.code = 'UNAUTHORIZED';
      authErr.status = res.status;
      throw authErr;
    }

    // 6. Tangani respons HTTP 204 No Content
    if (res.status === 204) {
      return { get: 'empty', parameters: {}, errors: {}, results: 0, response: [] };
    }

    if (!res.ok) {
      updateConnectionHealth({ status: 'unavailable', lastError: `HTTP Error ${res.status}` });
      const err = new Error(`HTTP Error ${res.status} (${res.statusText})`);
      err.code = 'HTTP_ERROR';
      err.status = res.status;
      throw err;
    }

    let parsed;
    try {
      parsed = await res.json();
    } catch (parseErr) {
      updateConnectionHealth({ status: 'unavailable', lastError: 'Respons bukan JSON valid' });
      const jsonErr = new Error('Respons provider bukan format JSON yang valid');
      jsonErr.code = 'INVALID_JSON';
      jsonErr.status = 502;
      throw jsonErr;
    }

    // 7. P0: Validasi Properti errors di dalam JSON body (meskipun HTTP 200)
    if (parsed && typeof parsed === 'object') {
      const errorDetail = extractApiFootballError(parsed.errors);
      if (errorDetail) {
        const lowerErr = errorDetail.toLowerCase();
        let errCode = 'PROVIDER_ERROR';
        let healthStatus = 'unavailable';

        if (lowerErr.includes('token') || lowerErr.includes('unauthorized') || lowerErr.includes('key')) {
          errCode = 'UNAUTHORIZED';
          healthStatus = 'unauthorized';
        } else if (lowerErr.includes('requests') || lowerErr.includes('limit') || lowerErr.includes('quota')) {
          errCode = 'RATE_LIMITED';
          healthStatus = 'rate_limited';
        } else if (lowerErr.includes('plan') || lowerErr.includes('subscription')) {
          errCode = 'PLAN_RESTRICTION';
          healthStatus = 'unauthorized';
        } else if (lowerErr.includes('season') || lowerErr.includes('parameter') || lowerErr.includes('required') || lowerErr.includes('invalid') || lowerErr.includes('format')) {
          errCode = 'INVALID_PARAMETERS';
          healthStatus = 'unavailable';
        }

        updateConnectionHealth({ status: healthStatus, lastError: errorDetail });
        const providerErr = new Error(`API-Football Error: ${errorDetail}`);
        providerErr.code = errCode;
        providerErr.status = errCode === 'UNAUTHORIZED' ? 401 : (errCode === 'RATE_LIMITED' ? 429 : 400);
        providerErr.providerError = errorDetail;
        throw providerErr;
      }
    }

    // Jika response berhasil tanpa error, update status koneksi
    updateConnectionHealth({ status: 'connected', lastError: null });
    return parsed;
  } catch (err) {
    clearTimeout(timer);
    if (err.name === 'AbortError') {
      updateConnectionHealth({ status: 'unavailable', lastError: `Request timeout setelah ${timeoutMs}ms` });
      const timeoutErr = new Error(`Request timeout setelah ${timeoutMs}ms`);
      timeoutErr.code = 'ETIMEDOUT';
      timeoutErr.status = 504;
      throw timeoutErr;
    }
    throw err;
  }
}

/**
 * Health-check terbatas ke endpoint /status API-Football
 * Menggunakan jalur khusus HEALTH_CHECK:
 * - Tidak menggunakan isPriority=true
 * - Tidak memakan jatah 60 request reguler
 * - Tidak memakan jatah 20 request cadangan match report
 * - Dibatasi oleh cache 15 menit dan single-flight deduplication
 * @param {object} [options]
 * @returns {Promise<object>}
 */
async function checkProviderHealth(options = {}) {
  const providerCfg = getProviderConfig();
  if (!providerCfg.configured) {
    return {
      connected: false,
      status: providerCfg.error === 'AMBIGUOUS_CONFIG' ? 'Ambiguous' : 'Unconfigured',
      error: providerCfg.message
    };
  }

  const cacheKey = 'health_check';
  if (!options.forceRefresh && memoryCache.has(cacheKey)) {
    const cached = memoryCache.get(cacheKey);
    if (cached.expiresAt > Date.now()) {
      return cached.data;
    }
  }

  // Jika provider sedang dalam masa backoff rate limit (HTTP 429), jangan bypass meskipun forceRefresh=true
  const globalState = getGlobalFootballState();
  const rl = globalState.rateLimit;
  if (rl && rl.isRateLimited && typeof rl.resetAt === 'number' && Number.isFinite(rl.resetAt) && Date.now() < rl.resetAt) {
    const waitSec = Math.ceil((rl.resetAt - Date.now()) / 1000);
    return {
      connected: false,
      status: 'Rate Limited',
      error: `Provider rate limit aktif (Backoff ${waitSec}s)`,
      checkedAt: new Date().toISOString()
    };
  }

  // Single-flight deduplication untuk health-check simultan
  if (inFlightRequests.has(cacheKey)) {
    return inFlightRequests.get(cacheKey);
  }

  const executeHealthCheck = async () => {
    try {
      syncProviderConfigInvalidation(providerCfg);
      const url = `${providerCfg.baseUrl}/status`;
      // PENTING: requestType='HEALTH_CHECK' dan isPriority=false
      const data = await fetchJsonWithTimeout(url, providerCfg.headers, REQUEST_TIMEOUT_MS, false, 'HEALTH_CHECK');

      if (data && data.response) {
        const sub = data.response.subscription || {};
        const reqs = data.response.requests || {};
        const acc = data.response.account || {};

        if (typeof reqs.current === 'number' && typeof reqs.limit_day === 'number') {
          updateRateLimitInfo({
            requestsRemaining: Math.max(0, reqs.limit_day - reqs.current),
            requestsLimit: reqs.limit_day
          });
        }

        const result = {
          connected: true,
          status: 'Connected',
          plan: sub.plan || 'Free',
          active: Boolean(sub.active),
          requestsCurrent: reqs.current ?? 0,
          requestsLimitDay: reqs.limit_day ?? 100,
          accountName: acc.firstname ? `${acc.firstname} ${acc.lastname || ''}`.trim() : 'User',
          checkedAt: new Date().toISOString()
        };

        memoryCache.set(cacheKey, {
          data: result,
          expiresAt: Date.now() + HEALTH_CHECK_TTL_MS
        });

        updateConnectionHealth({
          status: 'connected',
          lastError: null,
          accountInfo: `${result.plan} Plan`
        });

        return result;
      }

      const emptyRes = { connected: true, status: 'Connected', checkedAt: new Date().toISOString() };
      memoryCache.set(cacheKey, {
        data: emptyRes,
        expiresAt: Date.now() + HEALTH_CHECK_TTL_MS
      });
      return emptyRes;
    } catch (err) {
      const statusMap = {
        UNAUTHORIZED: 'Unauthorized',
        RATE_LIMITED: 'Rate Limited',
        PLAN_RESTRICTION: 'Plan Restriction'
      };
      const healthStatus = statusMap[err.code] || 'Unavailable';

      const result = {
        connected: false,
        status: healthStatus,
        error: err.message,
        checkedAt: new Date().toISOString()
      };

      // Negative Cache (Failure Cache) agar health-check yang gagal tidak spam request baru
      const rawFailureTtl = (err.code === 'PLAN_RESTRICTION' || err.code === 'UNAUTHORIZED')
        ? 15 * 60 * 1000
        : (err.code === 'RATE_LIMITED' && typeof err.retryAfter === 'number' && Number.isFinite(err.retryAfter) && err.retryAfter > 0 && err.retryAfter <= MAX_RETRY_AFTER_SEC
          ? err.retryAfter * 1000
          : 3 * 60 * 1000);

      const safeFailureTtl = (typeof rawFailureTtl === 'number' && Number.isFinite(rawFailureTtl) && rawFailureTtl > 0 && rawFailureTtl <= MAX_RETRY_AFTER_SEC * 1000)
        ? rawFailureTtl
        : (3 * 60 * 1000);

      memoryCache.set(cacheKey, {
        data: result,
        expiresAt: Date.now() + safeFailureTtl
      });

      return result;
    } finally {
      inFlightRequests.delete(cacheKey);
    }
  };

  const promise = executeHealthCheck();
  inFlightRequests.set(cacheKey, promise);
  return promise;
}

/**
 * Menentukan hasil pertandingan dari sudut pandang klub target (WIN, DRAW, LOSS)
 * @param {object} fixture
 * @param {string} clubKey
 * @returns {'WIN' | 'DRAW' | 'LOSS' | 'UNKNOWN'}
 */
function getClubPerspectiveResult(fixture, clubKey) {
  if (!fixture || !fixture.score || fixture.score.home === null || fixture.score.away === null) {
    return 'UNKNOWN';
  }

  const isHome = fixture.homeTeam?.clubKey === clubKey ||
    (fixture.homeTeam?.name && CLUBS[clubKey.toUpperCase()]?.aliases.some(a => fixture.homeTeam.name.toLowerCase().includes(a)));

  let targetGoals = isHome ? fixture.score.home : fixture.score.away;
  let opponentGoals = isHome ? fixture.score.away : fixture.score.home;

  if (fixture.score.penalties && fixture.score.penalties.home !== null && fixture.score.penalties.away !== null) {
    const targetPens = isHome ? fixture.score.penalties.home : fixture.score.penalties.away;
    const oppPens = isHome ? fixture.score.penalties.away : fixture.score.penalties.home;
    if (targetPens > oppPens) return 'WIN';
    if (targetPens < oppPens) return 'LOSS';
  }

  if (targetGoals > opponentGoals) return 'WIN';
  if (targetGoals < opponentGoals) return 'LOSS';
  return 'DRAW';
}

/**
 * Helper generator fixtures mock untuk pengujian dan simulasi command /football-setup test
 * TIDAK PERNAH digunakan secara otomatis di scheduler produksi jika options.allowMock !== true.
 * @param {string} clubKey - 'persib' | 'mancity'
 * @returns {Array<object>}
 */
function getMockFixtures(clubKey) {
  const now = new Date();
  const c = clubKey.toLowerCase() === 'persib' ? CLUBS.PERSIB : CLUBS.MANCITY;

  if (c.key === 'persib') {
    return [
      {
        id: 'persib-fx-1',
        clubKey: 'persib',
        source: 'mock',
        isMock: true,
        competition: {
          id: 'liga-1',
          name: 'BRI Liga 1 Indonesia',
          type: 'league',
          season: 2026
        },
        homeTeam: { name: 'Persib Bandung', logo: c.logoUrl, clubKey: 'persib' },
        awayTeam: { name: 'Persija Jakarta', logo: 'https://media.api-sports.io/football/teams/10134.png' },
        kickOffUtc: new Date(now.getTime() + 10 * 3600 * 1000).toISOString(),
        venue: 'Stadion Gelora Bandung Lautan Api',
        status: normalizeMatchStatus('NS'),
        score: { home: null, away: null, penalties: null, aggregate: null },
        events: [],
        statistics: null
      },
      {
        id: 'persib-fx-2',
        clubKey: 'persib',
        source: 'mock',
        isMock: true,
        competition: {
          id: 'afc-two',
          name: 'AFC Champions League Two',
          type: 'international',
          season: 2026,
          stage: 'Fase Grup'
        },
        homeTeam: { name: 'Lion City Sailors', logo: 'https://media.api-sports.io/football/teams/9991.png' },
        awayTeam: { name: 'Persib Bandung', logo: c.logoUrl, clubKey: 'persib' },
        kickOffUtc: new Date(now.getTime() + 5 * 24 * 3600 * 1000).toISOString(),
        venue: 'Jalan Besar Stadium, Singapura',
        status: normalizeMatchStatus('NS'),
        score: { home: null, away: null, penalties: null, aggregate: null },
        events: [],
        statistics: null
      }
    ];
  }

  return [
    {
      id: 'mancity-fx-1',
      clubKey: 'mancity',
      source: 'mock',
      isMock: true,
      competition: {
        id: 'pl',
        name: 'Premier League',
        type: 'league',
        season: 2026
      },
      homeTeam: { name: 'Manchester City', logo: c.logoUrl, clubKey: 'mancity' },
      awayTeam: { name: 'Arsenal', logo: 'https://media.api-sports.io/football/teams/42.png' },
      kickOffUtc: new Date(now.getTime() + 30 * 3600 * 1000).toISOString(),
      venue: 'Etihad Stadium',
      status: normalizeMatchStatus('NS'),
      score: { home: null, away: null, penalties: null, aggregate: null },
      events: [],
      statistics: null
    },
    {
      id: 'mancity-fx-2',
      clubKey: 'mancity',
      source: 'mock',
      isMock: true,
      competition: {
        id: 'ucl',
        name: 'UEFA Champions League',
        type: 'international',
        season: 2026,
        stage: 'League Phase'
      },
      homeTeam: { name: 'Real Madrid', logo: 'https://media.api-sports.io/football/teams/541.png' },
      awayTeam: { name: 'Manchester City', logo: c.logoUrl, clubKey: 'mancity' },
      kickOffUtc: new Date(now.getTime() + 6 * 24 * 3600 * 1000).toISOString(),
      venue: 'Santiago Bernabeu',
      status: normalizeMatchStatus('NS'),
      score: { home: null, away: null, penalties: null, aggregate: null },
      events: [],
      statistics: null
    }
  ];
}

/**
 * Normalisasi data fixture mentah dari API-Football v3
 * @param {object} item
 * @param {string} clubKey
 * @returns {object}
 */
function normalizeApiFootballFixture(item, clubKey) {
  if (!item || !item.fixture) return null;

  const f = item.fixture;
  const league = item.league || {};
  const teams = item.teams || {};
  const goals = item.goals || {};
  const score = item.score || {};

  const wib = getWibDateParts(f.date);
  const status = normalizeMatchStatus(f.status?.short || f.status?.long);

  const competitionType = (league.name?.toLowerCase().includes('cup') || league.name?.toLowerCase().includes('piala') || league.name?.toLowerCase().includes('shield'))
    ? 'cup'
    : (league.name?.toLowerCase().includes('friendly') ? 'friendly' : 'league');

  return {
    id: String(f.id),
    clubKey,
    source: 'api-football',
    isMock: false,
    verified: true,
    competition: {
      id: String(league.id || league.name || 'comp'),
      name: league.name || 'Kompetisi',
      type: competitionType,
      season: (typeof league.season === 'number' && Number.isFinite(league.season))
        ? league.season
        : (resolveSeasonFromDate(f.date) || null),
      stage: league.round || null,
      logo: league.logo || null
    },
    homeTeam: {
      id: teams.home?.id,
      name: teams.home?.name || 'Tuan Rumah',
      logo: teams.home?.logo || null,
      clubKey: teams.home?.id === CLUBS[clubKey.toUpperCase()]?.apiFootballId ? clubKey : null
    },
    awayTeam: {
      id: teams.away?.id,
      name: teams.away?.name || 'Tim Tamu',
      logo: teams.away?.logo || null,
      clubKey: teams.away?.id === CLUBS[clubKey.toUpperCase()]?.apiFootballId ? clubKey : null
    },
    kickOffUtc: f.date,
    dateWib: wib.isoDate,
    timeWib: wib.timeWib,
    formattedDateId: wib.formattedDateId,
    venue: f.venue?.name ? `${f.venue.name}${f.venue.city ? ', ' + f.venue.city : ''}` : 'Stadion Belum Ditentukan',
    status,
    score: {
      home: goals.home,
      away: goals.away,
      extraTime: score.extratime ? { home: score.extratime.home, away: score.extratime.away } : null,
      penalties: score.penalty ? { home: score.penalty.home, away: score.penalty.away } : null,
      aggregate: score.aggregate || null
    },
    events: Array.isArray(item.events) ? item.events.map(e => ({
      time: e.time?.elapsed,
      extraTime: e.time?.extra,
      team: e.team?.name,
      player: e.player?.name,
      assist: e.assist?.name,
      type: e.type,
      detail: e.detail
    })) : [],
    statistics: item.statistics || null
  };
}

/**
 * Helper pembuat return contract terstruktur yang tetap kompatibel dengan pembacaan Array
 * @param {Array<object>} fixtures
 * @param {object} meta
 * @returns {Array<object>}
 */
function createFixturesResult(fixtures = [], meta = {}) {
  const result = [...fixtures];
  result.success = meta.success !== false;
  result.data = result;
  result.source = meta.source || (fixtures.length > 0 ? (fixtures[0]?.source || 'api-football') : 'none');
  result.isMock = Boolean(meta.isMock || (fixtures.length > 0 && fixtures[0]?.isMock));
  result.fetchedAt = meta.fetchedAt || new Date().toISOString();
  result.expiresAt = meta.expiresAt || null;
  result.error = meta.error || null;
  result.unavailableReason = meta.unavailableReason || null;
  result.failureCategory = meta.failureCategory || null;
  result.inCooldown = Boolean(meta.inCooldown);
  result.retryAfter = meta.retryAfter || null;
  result.nextBudgetAvailableAt = meta.nextBudgetAvailableAt || null;
  result.httpStatus = meta.httpStatus !== undefined ? meta.httpStatus : (result.success ? 200 : 500);
  result.resultsCount = typeof meta.resultsCount === 'number' ? meta.resultsCount : fixtures.length;
  return result;
}

/**
 * Mengambil jadwal pertandingan klub (Persib / Man City) dengan isolasi mock, cache TTL, dan single-flight request
 * Menggunakan filter rentang tanggal (from & to) serta timezone=Asia/Jakarta pada endpoint /fixtures.
 * Kompatibel 100% dengan Free Tier API-Football (bebas ketergantungan parameter 'next').
 * @param {'persib' | 'mancity'} clubKey
 * @param {object} [options]
 * @param {boolean} [options.allowMock=false] - Hanya true untuk /football-setup test atau unit test
 * @param {boolean} [options.forceRefresh=false]
 * @param {string} [options.from] - Tanggal awal YYYY-MM-DD (default hari ini WIB)
 * @param {string} [options.to] - Tanggal akhir YYYY-MM-DD (default hari ini + 30 hari WIB)
 * @param {number} [options.daysAhead=30] - Rentang hari pencarian ke depan
 * @returns {Promise<Array<object>>} Mengembalikan Array beranotasi { success, data, source, isMock, error, httpStatus, resultsCount }
 */
async function fetchClubFixtures(clubKey, options = {}) {
  const club = clubKey.toLowerCase() === 'persib' ? CLUBS.PERSIB : CLUBS.MANCITY;

  // 1. Jalur Mock Khusus Test / Simulasi
  if (options.allowMock) {
    const mockData = getMockFixtures(club.key);
    return createFixturesResult(mockData, {
      success: true,
      source: 'mock',
      isMock: true,
      httpStatus: 200,
      resultsCount: mockData.length
    });
  }

  const now = Date.now();
  const dateRange = getSearchDateRange(options.from || now, options.daysAhead || DEFAULT_SEARCH_DAYS);
  const startDate = options.from || dateRange.startDate;
  const endDate = options.to || dateRange.endDate;
  const season = resolveFootballSeason(startDate, club.key, options);

  const rangeCacheKey = `fixtures:${club.key}:${startDate}:${endDate}`;

  // 2. Cek In-Flight Single-Flight Promise (Deduplikasi Request Bersamaan untuk rentang yang SAMA)
  if (!options.forceRefresh && inFlightRequests.has(rangeCacheKey)) {
    return inFlightRequests.get(rangeCacheKey);
  }

  // 3. Cek In-Memory Cache (hanya key rentang tanggal spesifik)
  if (!options.forceRefresh && memoryCache.has(rangeCacheKey)) {
    const cached = memoryCache.get(rangeCacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return createFixturesResult(cached.data, {
        success: true,
        source: 'cache',
        isMock: false,
        fetchedAt: cached.fetchedAt,
        expiresAt: cached.expiresAt,
        httpStatus: 200,
        resultsCount: cached.data.length
      });
    }
  }

  // 4. Cek Persistent Shared Cache dari Disk (hanya key rentang tanggal spesifik)
  if (!options.forceRefresh) {
    const persistent = getPersistentSharedCache(rangeCacheKey);
    if (persistent && persistent.expiresAt > Date.now() && !persistent.isMock) {
      // Verifikasi metadata rentang jika tersedia
      const matchesRange = (!persistent.startDate || persistent.startDate === startDate) &&
                           (!persistent.endDate || persistent.endDate === endDate);
      if (matchesRange) {
        memoryCache.set(rangeCacheKey, persistent);
        return createFixturesResult(persistent.data, {
          success: true,
          source: 'persistent-cache',
          isMock: false,
          fetchedAt: persistent.fetchedAt,
          expiresAt: persistent.expiresAt,
          httpStatus: 200,
          resultsCount: persistent.data.length
        });
      }
    }
  }

  // 5. Cek Failure Cooldown (Negative Cache terpisah per klub dan rentang tanggal)
  const failureKey = `failure:fixtures:${club.key}:${startDate}:${endDate}`;
  const activeFailure = getFailureCooldown(failureKey);
  if (activeFailure && typeof activeFailure.retryAfter === 'number' && Number.isFinite(activeFailure.retryAfter) && activeFailure.retryAfter > now && !options.forceRefresh) {
    const remainingSec = Math.ceil((activeFailure.retryAfter - now) / 1000);
    logRateLimited(
      `failure_cooldown_${club.key}`,
      'warn',
      `[FootballService] Fixture ${club.name} (${startDate} s/d ${endDate}) dalam failure cooldown (${activeFailure.category}, tersisa ${remainingSec}s). HTTP fetch dilewati.`
    );
    updateClubSyncState(club.key, {
      lastAttemptAt: new Date().toISOString(),
      syncStatus: 'IN_COOLDOWN',
      syncStatusLabel: `Dalam Cooldown (${activeFailure.category})`,
      lastError: activeFailure.reason,
      failureCategory: activeFailure.category,
      retryAfter: activeFailure.retryAfter,
      dateRange: `${startDate} s/d ${endDate}`
    });
    return createFixturesResult([], {
      success: false,
      source: 'none',
      isMock: false,
      error: activeFailure.reason,
      unavailableReason: activeFailure.category,
      httpStatus: activeFailure.httpStatus || 500,
      inCooldown: true,
      retryAfter: activeFailure.retryAfter,
      resultsCount: 0
    });
  }

  // 6. Cek ketersediaan Budget Reguler dan Global Provider Rate Limit
  const budget = isApiBudgetAvailable(false);
  if (!budget.allowed) {
    if (budget.rejectionType === 'RATE_LIMITED' || isGlobalRateLimited()) {
      const rl = getRateLimitInfo();
      const rawReset = budget.retryAfter || rl.resetAt;
      const resetTime = (typeof rawReset === 'number' && Number.isFinite(rawReset) && rawReset > Date.now())
        ? rawReset
        : (Date.now() + 60000);
      const waitSec = Math.max(1, Math.ceil((resetTime - Date.now()) / 1000));
      updateClubSyncState(club.key, {
        lastAttemptAt: new Date().toISOString(),
        syncStatus: 'IN_COOLDOWN',
        syncStatusLabel: `Rate Limited Provider (HTTP 429, Backoff tersisa ${waitSec}s)`,
        lastError: budget.reason,
        failureCategory: 'RATE_LIMITED',
        retryAfter: resetTime,
        dateRange: `${startDate} s/d ${endDate}`
      });
      return createFixturesResult([], {
        success: false,
        source: 'none',
        isMock: false,
        error: budget.reason,
        unavailableReason: 'RATE_LIMITED',
        httpStatus: 429,
        inCooldown: true,
        retryAfter: resetTime,
        resultsCount: 0
      });
    }

    if (budget.rejectionType === 'PROVIDER_QUOTA_LOW') {
      const rl = getRateLimitInfo();
      const validReset = (rl.resetAt && typeof rl.resetAt === 'number' && Number.isFinite(rl.resetAt) && rl.resetAt > Date.now()) ? rl.resetAt : null;
      const remainingQuota = typeof rl.requestsRemaining === 'number' ? rl.requestsRemaining : '≤ 3';
      const label = `Kuota Provider Menipis (${remainingQuota} tersisa). Request Non-Prioritas Ditunda.`;

      const prevSync = getClubSyncState(club.key);
      const isUnchanged = prevSync &&
        prevSync.syncStatus === 'PROVIDER_QUOTA_LOW' &&
        prevSync.failureCategory === 'PROVIDER_QUOTA_LOW' &&
        prevSync.syncStatusLabel === label &&
        prevSync.retryAfter === validReset &&
        prevSync.lastError === budget.reason &&
        prevSync.dateRange === `${startDate} s/d ${endDate}`;

      if (!isUnchanged) {
        updateClubSyncState(club.key, {
          lastAttemptAt: new Date().toISOString(),
          syncStatus: 'PROVIDER_QUOTA_LOW',
          syncStatusLabel: label,
          lastError: budget.reason,
          failureCategory: 'PROVIDER_QUOTA_LOW',
          retryAfter: validReset,
          dateRange: `${startDate} s/d ${endDate}`
        });
      }

      return createFixturesResult([], {
        success: false,
        source: 'none',
        isMock: false,
        error: budget.reason,
        unavailableReason: 'PROVIDER_QUOTA_LOW',
        httpStatus: null,
        inCooldown: false,
        retryAfter: validReset,
        nextBudgetAvailableAt: null,
        resultsCount: 0
      });
    }

    const nextAvail = getNextBudgetAvailableAt(false);
    const category = budget.rejectionType === 'TOTAL_BUDGET_EXHAUSTED'
      ? 'TOTAL_BUDGET_EXHAUSTED'
      : 'BUDGET_EXHAUSTED';
    const label = budget.rejectionType === 'TOTAL_BUDGET_EXHAUSTED'
      ? `Budget Total 24 Jam Habis (${budget.currentCount}/${MAX_ROLLING_REQUESTS})`
      : 'Budget Reguler 24 Jam Tercapai (60/60)';

    updateClubSyncState(club.key, {
      lastAttemptAt: new Date().toISOString(),
      syncStatus: 'BUDGET_EXHAUSTED',
      syncStatusLabel: label,
      lastError: budget.reason,
      failureCategory: category,
      retryAfter: nextAvail,
      dateRange: `${startDate} s/d ${endDate}`
    });
    return createFixturesResult([], {
      success: false,
      source: 'none',
      isMock: false,
      error: budget.reason,
      unavailableReason: category,
      httpStatus: 429,
      nextBudgetAvailableAt: nextAvail,
      resultsCount: 0
    });
  }

  // 7. Jalankan Eksekusi HTTP Terisolasi dengan Single-Flight Promise
  const executeFetch = async () => {
    const providerCfg = getProviderConfig();

    if (!providerCfg.configured) {
      logRateLimited(
        `config_err_${club.key}`,
        'warn',
        `[FootballService] Konfigurasi provider tidak lengkap untuk ${club.name}: ${providerCfg.message}.`
      );
      return createFixturesResult([], {
        success: false,
        source: 'none',
        isMock: false,
        error: providerCfg.message,
        unavailableReason: providerCfg.error,
        httpStatus: providerCfg.error === 'NO_CREDENTIALS' ? 401 : 400,
        resultsCount: 0
      });
    }

    try {
      syncProviderConfigInvalidation(providerCfg);
      // Endpoint /fixtures menggunakan parameter team, season, from, to, dan timezone=Asia/Jakarta
      // Parameter season adalah wajib pada API-Football v3 saat memfilter berdasarkan team
      const fixturesUrl = `${providerCfg.baseUrl}/fixtures?team=${club.apiFootballId}&season=${season}&from=${encodeURIComponent(startDate)}&to=${encodeURIComponent(endDate)}&timezone=Asia/Jakarta`;

      const fixturesData = await fetchJsonWithTimeout(fixturesUrl, providerCfg.headers, REQUEST_TIMEOUT_MS, false, 'REGULAR');

      // P0: Validasi ketat format respons API
      // Respons provider HARUS memiliki properti 'response' berupa Array
      if (!fixturesData || !Array.isArray(fixturesData.response)) {
        const invalidErr = new Error('Respons provider API-Football tidak valid: properti "response" harus berupa array');
        invalidErr.code = 'INVALID_RESPONSE';
        invalidErr.status = 502;
        throw invalidErr;
      }

      const mergedMap = new Map();
      for (const item of fixturesData.response) {
        const normalized = normalizeApiFootballFixture(item, club.key);
        if (normalized) {
          mergedMap.set(String(normalized.id), normalized);
        }
      }

      const combined = Array.from(mergedMap.values());
      // Urutkan secara kronologis berdasarkan waktu kickoff
      combined.sort((a, b) => {
        const timeA = a.kickOffUtc ? new Date(a.kickOffUtc).getTime() : 0;
        const timeB = b.kickOffUtc ? new Date(b.kickOffUtc).getTime() : 0;
        return timeA - timeB;
      });

      // Sukses: Bersihkan failure cooldown untuk key ini
      deleteFailureCooldown(failureKey);
      const nowIso = new Date().toISOString();

      updateClubSyncState(club.key, {
        lastAttemptAt: nowIso,
        lastSuccessfulSyncAt: nowIso,
        syncStatus: combined.length > 0 ? 'SUCCESS' : 'EMPTY_SUCCESS',
        syncStatusLabel: combined.length > 0 ? 'Berhasil Tersinkronisasi' : 'Hasil Kosong (Berhasil)',
        lastError: null,
        failureCategory: null,
        retryAfter: null,
        season,
        dateRange: `${startDate} s/d ${endDate}`,
        fixturesCount: combined.length
      });

      updateConnectionHealth({
        status: 'connected',
        lastSuccessfulSyncAt: nowIso,
        lastError: null,
        provider: providerCfg.provider
      });

      // Kasus A: Hasil kosong yang berhasil (results: 0) -> TTL pendek (15 menit), BUKAN 120 menit!
      if (combined.length === 0) {
        const entry = {
          data: [],
          source: 'api-football',
          isMock: false,
          fetchedAt: new Date().toISOString(),
          expiresAt: now + FIXTURES_EMPTY_TTL_MS,
          startDate,
          endDate,
          season,
          clubKey: club.key
        };
        memoryCache.set(rangeCacheKey, entry);
        savePersistentSharedCache(rangeCacheKey, entry);

        return createFixturesResult([], {
          success: true,
          source: 'api-football',
          isMock: false,
          season,
          fetchedAt: entry.fetchedAt,
          expiresAt: entry.expiresAt,
          httpStatus: 200,
          resultsCount: 0
        });
      }

      // Kasus B: Fixtures berhasil ditemukan -> TTL 30m jika ada laga <= 24h, 120m jika normal
      const hasUpcomingWithin24h = combined.some(fx => {
        if (!fx.kickOffUtc) return false;
        const diff = new Date(fx.kickOffUtc).getTime() - now;
        return diff > 0 && diff <= 24 * 60 * 60 * 1000;
      });

      const ttl = hasUpcomingWithin24h ? FIXTURES_MATCHDAY_TTL_MS : FIXTURES_NORMAL_TTL_MS;
      const entry = {
        data: combined,
        source: 'api-football',
        isMock: false,
        fetchedAt: new Date().toISOString(),
        expiresAt: now + ttl,
        startDate,
        endDate,
        season,
        clubKey: club.key
      };

      memoryCache.set(rangeCacheKey, entry);
      savePersistentSharedCache(rangeCacheKey, entry);

      // Daftarkan seluruh fixture valid ke persistent Active Match Watchlist
      for (const fx of combined) {
        registerWatchlistFixture(fx, options);
      }

      return createFixturesResult(combined, {
        success: true,
        source: 'api-football',
        isMock: false,
        season,
        fetchedAt: entry.fetchedAt,
        expiresAt: entry.expiresAt,
        httpStatus: 200,
        resultsCount: combined.length
      });
    } catch (err) {
      const category = categorizeFixtureError(err);
      let retryAfter = Date.now() + (5 * 60 * 1000);
      if (category !== 'BUDGET_EXHAUSTED') {
        const prevFailure = getFailureRecord(failureKey);
        const consecutive = (prevFailure?.consecutiveFailures || 0) + 1;
        const cooldownMs = calculateFailureCooldown(category, consecutive, {
          retryAfterSec: err.retryAfter
        });
        const safeCooldownMs = (typeof cooldownMs === 'number' && Number.isFinite(cooldownMs) && cooldownMs > 0)
          ? cooldownMs
          : (5 * 60 * 1000);
        retryAfter = Date.now() + safeCooldownMs;
        setFailureCooldown(failureKey, {
          key: failureKey,
          clubKey: club.key,
          startDate,
          endDate,
          category,
          reason: err.message,
          consecutiveFailures: consecutive,
          cooldownMs: safeCooldownMs,
          failedAt: Date.now(),
          retryAfter,
          httpStatus: err.status || 500
        });

        updateClubSyncState(club.key, {
          lastAttemptAt: new Date().toISOString(),
          syncStatus: category === 'INVALID_PARAMETERS' ? 'INVALID_PARAMETERS' : 'FAILED',
          syncStatusLabel: category === 'INVALID_PARAMETERS'
            ? 'Parameter / Musim Tidak Valid'
            : `Gagal Sinkronisasi (${category})`,
          lastError: err.message,
          failureCategory: category,
          retryAfter,
          season,
          dateRange: `${startDate} s/d ${endDate}`
        });
      }

      logRateLimited(
        `fetch_fail_${club.key}`,
        'warn',
        `[FootballService] Gagal fetch API-Football untuk ${club.name}: ${err.message}. Status: UNAVAILABLE (${category}).`
      );
      // P0: Provider Error JANGAN disimpan ke persistent fixture cache!
      return createFixturesResult([], {
        success: false,
        source: 'none',
        isMock: false,
        season,
        error: err.message,
        unavailableReason: (category === 'NETWORK_TIMEOUT' || category === 'HTTP_5XX' || category === 'INVALID_RESPONSE' || category === 'FETCH_FAILED')
          ? 'FETCH_FAILED'
          : category,
        failureCategory: category,
        httpStatus: err.status || 500,
        resultsCount: 0
      });
    } finally {
      inFlightRequests.delete(rangeCacheKey);
    }
  };

  const promise = executeFetch();
  inFlightRequests.set(rangeCacheKey, promise);
  return promise;
}

/**
 * Mengambil status dan detail fixture langsung berdasarkan fixture ID
 * Digunakan oleh Active Match Watchlist untuk memantau laga kickoff hingga Full Time
 * @param {string|number} fixtureId
 * @param {string} [clubKey]
 * @param {object} [options]
 * @returns {Promise<object|null>}
 */
async function fetchFixtureById(fixtureId, clubKey = null, options = {}) {
  const cacheKey = `fixture_by_id:${fixtureId}`;
  const failureKey = `failure:fixture_detail:${fixtureId}`;

  // 1. Jalur Mock Khusus Test / Simulasi
  if (options.allowMock) {
    const cKey = clubKey || 'persib';
    const fixtures = getMockFixtures(cKey);
    const found = fixtures.find(f => String(f.id) === String(fixtureId));
    if (found) {
      return {
        ...found,
        status: normalizeMatchStatus('FT'),
        score: { home: 2, away: 1, penalties: null, aggregate: null },
        events: [
          { time: 24, player: 'Ciro Alves', assist: 'Beckham Putra', type: 'Goal', detail: 'Normal Goal' },
          { time: 68, player: 'David da Silva', assist: null, type: 'Goal', detail: 'Normal Goal' },
          { time: 82, player: 'Marko Simic', assist: 'Ryo Matsumura', type: 'Goal', detail: 'Normal Goal' }
        ],
        statistics: [
          { team: { name: found.homeTeam.name }, statistics: [{ type: 'Ball Possession', value: '54%' }, { type: 'Total Shots', value: 14 }, { type: 'Shots on Goal', value: 6 }] },
          { team: { name: found.awayTeam.name }, statistics: [{ type: 'Ball Possession', value: '46%' }, { type: 'Total Shots', value: 9 }, { type: 'Shots on Goal', value: 3 }] }
        ],
        source: 'mock',
        isMock: true,
        success: true
      };
    }
    return null;
  }

  // 2. Cek In-Flight Single-Flight Promise
  if (inFlightRequests.has(cacheKey) && !options.forceRefresh) {
    return inFlightRequests.get(cacheKey);
  }

  // 3. Cek In-Memory Cache
  if (!options.forceRefresh && memoryCache.has(cacheKey)) {
    const cached = memoryCache.get(cacheKey);
    if (cached.expiresAt > Date.now()) {
      return cached.data;
    }
  }

  // 4. Cek Global Provider Rate Limit
  if (isGlobalRateLimited() && !options.forceRefresh) {
    const rl = getRateLimitInfo();
    const rawReset = rl.resetAt;
    const safeReset = (typeof rawReset === 'number' && Number.isFinite(rawReset) && rawReset > Date.now())
      ? rawReset
      : (Date.now() + 60000);
    return {
      success: false,
      inCooldown: true,
      retryAfter: safeReset,
      unavailableReason: 'RATE_LIMITED',
      failureCategory: 'RATE_LIMITED'
    };
  }

  // 5. Cek Failure Cooldown Khusus Fixture Detail
  if (!options.forceRefresh && isFailureCooldownActive(failureKey)) {
    const cd = getFailureCooldown(failureKey);
    const rawCdReset = cd?.retryAfter;
    const safeCdReset = (typeof rawCdReset === 'number' && Number.isFinite(rawCdReset) && rawCdReset > Date.now())
      ? rawCdReset
      : (Date.now() + 60000);
    return {
      success: false,
      inCooldown: true,
      retryAfter: safeCdReset,
      unavailableReason: cd?.category || 'IN_COOLDOWN',
      failureCategory: cd?.category
    };
  }

  // 6. Cek Budget Prioritas (Priority Budget)
  const budget = isApiBudgetAvailable('PRIORITY');
  if (!budget.allowed) {
    const nextAvail = getNextBudgetAvailableAt('PRIORITY');
    return {
      success: false,
      unavailableReason: 'BUDGET_EXHAUSTED',
      failureCategory: null,
      retryAfter: nextAvail,
      nextBudgetAvailableAt: nextAvail
    };
  }

  const providerCfg = getProviderConfig();
  if (!providerCfg.configured) {
    return null; // Tidak fallback ke mock di jalur produksi
  }

  const executeFetch = async () => {
    try {
      syncProviderConfigInvalidation(providerCfg);
      const url = `${providerCfg.baseUrl}/fixtures?id=${encodeURIComponent(fixtureId)}`;
      const data = await fetchJsonWithTimeout(url, providerCfg.headers, REQUEST_TIMEOUT_MS, true, 'PRIORITY');

      if (data && data.errors && Object.keys(data.errors).length > 0) {
        const errorDetail = extractApiFootballError(data.errors);
        if (errorDetail) {
          const providerErr = new Error(`API-Football Error: ${errorDetail}`);
          if (errorDetail.toLowerCase().includes('plan')) providerErr.code = 'PLAN_RESTRICTION';
          else if (errorDetail.toLowerCase().includes('requests')) providerErr.code = 'RATE_LIMITED';
          else if (errorDetail.toLowerCase().includes('token') || errorDetail.toLowerCase().includes('key')) providerErr.code = 'UNAUTHORIZED';
          throw providerErr;
        }
      }

      if (data && Array.isArray(data.response)) {
        if (data.response.length === 0) {
          // Valid empty response
          deleteFailureCooldown(failureKey);
          const emptyResult = { success: true, isEmpty: true, data: null };
          memoryCache.set(cacheKey, {
            data: emptyResult,
            source: 'api-football',
            isMock: false,
            fetchedAt: new Date().toISOString(),
            expiresAt: Date.now() + FIXTURES_EMPTY_TTL_MS
          });
          return emptyResult;
        }

        const item = data.response[0];
        const detectedClubKey = clubKey ||
          (item.teams?.home?.id === CLUBS.PERSIB.apiFootballId || item.teams?.away?.id === CLUBS.PERSIB.apiFootballId ? 'persib' : 'mancity');

        const normalized = normalizeApiFootballFixture(item, detectedClubKey);
        if (normalized) {
          deleteFailureCooldown(failureKey);
          normalized.success = true;
          normalized.isEmpty = false;

          let ttl = 15 * 60 * 1000;
          if (normalized.status.isFinished) {
            ttl = MATCH_DETAILS_TTL_MS; // 60 menit jika selesai
          } else if (normalized.status.isLive) {
            ttl = 5 * 60 * 1000; // 5 menit jika sedang live
          }

          memoryCache.set(cacheKey, {
            data: normalized,
            source: 'api-football',
            isMock: false,
            fetchedAt: new Date().toISOString(),
            expiresAt: Date.now() + ttl
          });

          return normalized;
        }
      }
      return null;
    } catch (err) {
      const category = categorizeFixtureError(err);
      let retryAfter = Date.now() + (5 * 60 * 1000);
      let consecutive = 1;

      if (category !== 'BUDGET_EXHAUSTED') {
        const prevRecord = getFailureRecord(failureKey);
        consecutive = (prevRecord?.consecutiveFailures || 0) + 1;
        const cooldownMs = calculateFailureCooldown(category, consecutive, {
          retryAfterSec: err.retryAfter
        });
        const safeCooldownMs = (typeof cooldownMs === 'number' && Number.isFinite(cooldownMs) && cooldownMs > 0)
          ? cooldownMs
          : (5 * 60 * 1000);
        retryAfter = Date.now() + safeCooldownMs;
        setFailureCooldown(failureKey, {
          key: failureKey,
          fixtureId,
          clubKey,
          category,
          reason: err.message,
          consecutiveFailures: consecutive,
          cooldownMs: safeCooldownMs,
          failedAt: Date.now(),
          retryAfter,
          httpStatus: err.status || 500
        });
      }

      logRateLimited(
        `fixture_by_id_fail_${fixtureId}`,
        'warn',
        `[FootballService] Gagal fetch fixture ID ${fixtureId}: ${err.message}. Status: UNAVAILABLE (${category}). Cooldown aktif hingga ${new Date(retryAfter).toISOString()}.`
      );

      return {
        success: false,
        unavailableReason: category,
        failureCategory: category,
        retryAfter,
        consecutiveFailures: consecutive
      };
    } finally {
      inFlightRequests.delete(cacheKey);
    }
  };

  const promise = executeFetch();
  inFlightRequests.set(cacheKey, promise);
  return promise;
}

/**
 * Mengambil detail hasil pertandingan (skor, goal events, statistik) untuk fixture tertentu
 * @param {string|number} fixtureId
 * @param {string} clubKey
 * @param {object} [options]
 * @returns {Promise<object|null>}
 */
async function fetchMatchDetails(fixtureId, clubKey, options = {}) {
  return fetchFixtureById(fixtureId, clubKey, options);
}

/**
 * Mengambil klasemen terbaru untuk kompetisi tertentu (khusus liga atau fase grup)
 * @param {string|number} competitionId
 * @param {string} clubKey
 * @param {number|null} [season=null] - Jika null, otomatis dihitung dari musim kompetisi klub saat ini
 * @param {object} [options]
 * @returns {Promise<object|null>}
 */
async function fetchStandings(competitionId, clubKey, season = null, options = {}) {
  const club = CLUBS[clubKey?.toUpperCase()] || CLUBS.PERSIB;
  const targetSeason = (typeof season === 'number' && Number.isFinite(season))
    ? season
    : resolveFootballSeason(Date.now(), club.key, options);
  const cacheKey = `standings:${competitionId}:${targetSeason}`;

  // Jalur Mock Khusus Simulasi
  if (options.allowMock) {
    if (club.key === 'persib') {
      const mockTable = [
        { rank: 1, teamName: 'Persib Bandung', played: 24, won: 15, draw: 6, lost: 3, goalsFor: 44, goalsAgainst: 20, goalDifference: 24, points: 51, isTargetClub: true },
        { rank: 2, teamName: 'Persebaya Surabaya', played: 24, won: 14, draw: 7, lost: 3, goalsFor: 38, goalsAgainst: 18, goalDifference: 20, points: 49, isTargetClub: false },
        { rank: 3, teamName: 'Borneo FC', played: 24, won: 14, draw: 5, lost: 5, goalsFor: 40, goalsAgainst: 22, goalDifference: 18, points: 47, isTargetClub: false },
        { rank: 4, teamName: 'Persija Jakarta', played: 24, won: 12, draw: 7, lost: 5, goalsFor: 35, goalsAgainst: 22, goalDifference: 13, points: 43, isTargetClub: false },
        { rank: 5, teamName: 'Bali United', played: 24, won: 11, draw: 7, lost: 6, goalsFor: 36, goalsAgainst: 27, goalDifference: 9, points: 40, isTargetClub: false }
      ];
      return {
        competitionName: 'BRI Liga 1 Indonesia',
        season: targetSeason,
        standings: mockTable,
        targetTeamStanding: mockTable[0],
        source: 'mock',
        isMock: true
      };
    }

    const mockCityTable = [
      { rank: 1, teamName: 'Liverpool', played: 28, won: 20, draw: 6, lost: 2, goalsFor: 65, goalsAgainst: 24, goalDifference: 41, points: 66, isTargetClub: false },
      { rank: 2, teamName: 'Manchester City', played: 28, won: 19, draw: 6, lost: 3, goalsFor: 62, goalsAgainst: 28, goalDifference: 34, points: 63, isTargetClub: true },
      { rank: 3, teamName: 'Arsenal', played: 28, won: 17, draw: 8, lost: 3, goalsFor: 57, goalsAgainst: 22, goalDifference: 35, points: 59, isTargetClub: false }
    ];
    return {
      competitionName: 'Premier League',
      season: targetSeason,
      standings: mockCityTable,
      targetTeamStanding: mockCityTable[1],
      source: 'mock',
      isMock: true
    };
  }

  // Cek cache
  if (!options.forceRefresh && memoryCache.has(cacheKey)) {
    const cached = memoryCache.get(cacheKey);
    if (cached.expiresAt > Date.now()) {
      return cached.data;
    }
  }

  const providerCfg = getProviderConfig();
  if (!providerCfg.configured || !competitionId) {
    return null; // Jangan bocorkan mock di produksi
  }

  try {
    const url = `${providerCfg.baseUrl}/standings?league=${encodeURIComponent(competitionId)}&season=${targetSeason}`;
    const data = await fetchJsonWithTimeout(url, providerCfg.headers, REQUEST_TIMEOUT_MS, false, 'REGULAR');

    if (data && Array.isArray(data.response) && data.response[0]?.league?.standings) {
      const rawStandings = data.response[0].league.standings[0] || [];
      const normalized = rawStandings.map(s => ({
        rank: s.rank,
        teamName: s.team?.name,
        logo: s.team?.logo,
        played: s.all?.played,
        won: s.all?.win,
        draw: s.all?.draw,
        lost: s.all?.lose,
        goalsFor: s.all?.goals?.for,
        goalsAgainst: s.all?.goals?.against,
        goalDifference: s.goalsDiff,
        points: s.points,
        form: s.form,
        isTargetClub: club.aliases.some(a => s.team?.name?.toLowerCase().includes(a))
      }));

      const standingsResult = {
        competitionName: data.response[0].league.name || 'Klasemen Liga',
        season: targetSeason,
        standings: normalized,
        targetTeamStanding: normalized.find(t => t.isTargetClub) || null,
        source: 'api-football',
        isMock: false
      };

      memoryCache.set(cacheKey, {
        data: standingsResult,
        source: 'api-football',
        isMock: false,
        fetchedAt: new Date().toISOString(),
        expiresAt: Date.now() + STANDINGS_TTL_MS
      });

      return standingsResult;
    }

    return null;
  } catch (err) {
    logRateLimited(
      `standings_fail_${competitionId}`,
      'warn',
      `[FootballService] Gagal fetch klasemen untuk liga ${competitionId}: ${err.message}`
    );
    return null;
  }
}

/**
 * Membersihkan seluruh cache in-memory (berguna untuk testing)
 */
function clearFootballCache() {
  memoryCache.clear();
  inFlightRequests.clear();
  lastLogTimes.clear();
}

/**
 * Mendapatkan ringkasan status cache in-memory
 * @returns {object}
 */
function getFootballCacheStatus() {
  const entries = [];
  for (const [key, val] of memoryCache.entries()) {
    entries.push({
      key,
      source: val.source,
      isMock: val.isMock,
      expiresInSec: Math.max(0, Math.ceil((val.expiresAt - Date.now()) / 1000))
    });
  }
  return {
    totalEntries: memoryCache.size,
    entries
  };
}

module.exports = {
  CLUBS,
  FIXTURES_NORMAL_TTL_MS,
  FIXTURES_MATCHDAY_TTL_MS,
  FIXTURES_EMPTY_TTL_MS,
  MATCH_DETAILS_TTL_MS,
  STANDINGS_TTL_MS,
  HEALTH_CHECK_TTL_MS,
  DEFAULT_SEARCH_DAYS,
  getWibDateParts,
  getSearchDateRange,
  normalizeMatchStatus,
  getFootballApiStatus,
  getProviderConfig,
  checkProviderHealth,
  parseRetryAfter,
  extractRateLimitHeaders,
  extractApiFootballError,
  fetchJsonWithTimeout,
  createFixturesResult,
  getClubPerspectiveResult,
  fetchClubFixtures,
  fetchFixtureById,
  fetchMatchDetails,
  fetchStandings,
  getMockFixtures,
  normalizeApiFootballFixture,
  clearFootballCache,
  getFootballCacheStatus,
  FAILURE_POLICIES,
  categorizeFixtureError,
  calculateFailureCooldown,
  resolveSeasonFromDate,
  resolveFootballSeason
};
