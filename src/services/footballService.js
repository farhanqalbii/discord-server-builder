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
  getPersistentSharedCache,
  savePersistentSharedCache,
  registerWatchlistFixture
} = require('./footballConfig');

const REQUEST_TIMEOUT_MS = 10000;

// TTL Cache Konfigurasi
const FIXTURES_NORMAL_TTL_MS = 120 * 60 * 1000;  // 2 jam (jadwal biasa)
const FIXTURES_MATCHDAY_TTL_MS = 30 * 60 * 1000; // 30 menit (jika ada laga dalam 24 jam)
const MATCH_DETAILS_TTL_MS = 60 * 60 * 1000;     // 1 jam (detail laga tuntas)
const STANDINGS_TTL_MS = 180 * 60 * 1000;        // 3 jam (klasemen liga)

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
    apiFootballId: 2378,
    theSportsDbId: 135764,
    color: 0x005BAC, // Biru Persib
    logoUrl: 'https://media.api-sports.io/football/teams/2378.png',
    venue: 'Stadion Gelora Bandung Lautan Api',
    defaultLeagueName: 'BRI Liga 1 Indonesia'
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
    defaultLeagueName: 'Premier League'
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
 * Mendapatkan status konfigurasi API Football dan kuota terkini
 * Menyajikan status yang jujur tanpa mengklaim TheSportsDB aktif jika belum terimplementasi.
 * @returns {object}
 */
function getFootballApiStatus() {
  const apiKey = process.env.FOOTBALL_API_KEY || process.env.API_FOOTBALL_KEY || process.env.RAPIDAPI_KEY;
  const theSportsDbKey = process.env.THESPORTSDB_API_KEY;
  const rateLimit = getRateLimitInfo();

  if (apiKey) {
    const masked = apiKey.length > 8 ? `${apiKey.slice(0, 4)}...${apiKey.slice(-4)}` : '****';
    return {
      configured: true,
      provider: 'API-Football (API-Sports/RapidAPI)',
      keyMasked: masked,
      status: 'Aktif',
      requestsRemaining: rateLimit.requestsRemaining,
      requestsLimit: rateLimit.requestsLimit,
      quotaMode: rateLimit.mode,
      isRateLimited: rateLimit.isRateLimited
    };
  }

  if (theSportsDbKey) {
    const masked = theSportsDbKey.length > 6 ? `${theSportsDbKey.slice(0, 3)}...${theSportsDbKey.slice(-3)}` : '***';
    return {
      configured: false,
      provider: 'TheSportsDB (Belum Diimplementasikan / In Development)',
      keyMasked: masked,
      status: 'Not Implemented',
      requestsRemaining: null,
      requestsLimit: null,
      quotaMode: 'none',
      isRateLimited: false
    };
  }

  return {
    configured: false,
    provider: 'Belum Dikonfigurasi (Data API Tidak Tersedia)',
    keyMasked: null,
    status: 'Unconfigured',
    requestsRemaining: null,
    requestsLimit: null,
    quotaMode: 'none',
    isRateLimited: false
  };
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
    if (!isNaN(parsed)) result.requestsLimit = parsed;
  }
  if (remainingRaw !== null && remainingRaw !== undefined) {
    const parsed = parseInt(remainingRaw, 10);
    if (!isNaN(parsed)) result.requestsRemaining = parsed;
  }
  if (retryAfterRaw !== null && retryAfterRaw !== undefined) {
    const parsed = parseInt(retryAfterRaw, 10);
    if (!isNaN(parsed)) result.retryAfter = parsed;
  }

  return result;
}

/**
 * Fetch HTTP dengan batas waktu (timeout), budget check, dan pembacaan rate-limit headers
 * @param {string} url
 * @param {object} headers
 * @param {number} [timeoutMs]
 * @param {boolean} [isPriority=false]
 * @returns {Promise<any>}
 */
async function fetchJsonWithTimeout(url, headers = {}, timeoutMs = REQUEST_TIMEOUT_MS, isPriority = false) {
  // 1. Periksa ketersediaan budget kuota 24 jam aplikasi
  const budget = isApiBudgetAvailable(isPriority);
  if (!budget.allowed) {
    const budgetErr = new Error(`API Request dibatalkan: ${budget.reason}`);
    budgetErr.code = 'BUDGET_EXHAUSTED';
    budgetErr.mode = budget.mode;
    logRateLimited('budget_exhausted', 'warn', `[FootballAPI] ${budgetErr.message}`);
    throw budgetErr;
  }

  // 2. Catat request outbound secara atomik sebelum pengiriman
  recordOutboundApiRequest();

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
      const retrySec = rlInfo.retryAfter || 60;
      updateRateLimitInfo({
        isRateLimited: true,
        retryAfter: retrySec,
        resetAt: Date.now() + (retrySec * 1000)
      });
      logRateLimited(
        'http_429',
        'error',
        `[FootballAPI] HTTP 429 (Rate Limit Exceeded). Backoff selama ${retrySec} detik.`
      );
      const rateLimitErr = new Error(`HTTP 429: Kuota rate limit provider habis. Backoff ${retrySec}s.`);
      rateLimitErr.status = 429;
      rateLimitErr.retryAfter = retrySec;
      throw rateLimitErr;
    }

    if (!res.ok) {
      const err = new Error(`HTTP Error ${res.status} (${res.statusText}) dari ${url}`);
      err.status = res.status;
      throw err;
    }

    return await res.json();
  } catch (err) {
    clearTimeout(timer);
    if (err.name === 'AbortError') {
      const timeoutErr = new Error(`Request timeout setelah ${timeoutMs}ms: ${url}`);
      timeoutErr.code = 'ETIMEDOUT';
      throw timeoutErr;
    }
    throw err;
  }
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
        awayTeam: { name: 'Persija Jakarta', logo: 'https://media.api-sports.io/football/teams/2380.png' },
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
      season: league.season || 2026,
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
  return result;
}

/**
 * Mengambil jadwal pertandingan klub (Persib / Man City) dengan isolasi mock, cache TTL, dan single-flight request
 * @param {'persib' | 'mancity'} clubKey
 * @param {object} [options]
 * @param {boolean} [options.allowMock=false] - Hanya true untuk /football-setup test atau unit test
 * @param {boolean} [options.forceRefresh=false]
 * @returns {Promise<Array<object>>} Mengembalikan Array beranotasi { success, data, source, isMock, error }
 */
async function fetchClubFixtures(clubKey, options = {}) {
  const club = clubKey.toLowerCase() === 'persib' ? CLUBS.PERSIB : CLUBS.MANCITY;
  const cacheKey = `fixtures:${club.key}`;

  // 1. Jalur Mock Khusus Test / Simulasi
  if (options.allowMock) {
    const mockData = getMockFixtures(club.key);
    return createFixturesResult(mockData, {
      success: true,
      source: 'mock',
      isMock: true
    });
  }

  // 2. Cek In-Flight Single-Flight Promise (Deduplikasi Request Bersamaan)
  if (inFlightRequests.has(cacheKey) && !options.forceRefresh) {
    return inFlightRequests.get(cacheKey);
  }

  // 3. Cek In-Memory Cache
  if (!options.forceRefresh && memoryCache.has(cacheKey)) {
    const cached = memoryCache.get(cacheKey);
    if (cached.expiresAt > Date.now()) {
      return createFixturesResult(cached.data, {
        success: true,
        source: 'cache',
        isMock: false,
        fetchedAt: cached.fetchedAt,
        expiresAt: cached.expiresAt
      });
    }
  }

  // 4. Cek Persistent Shared Cache dari Disk
  if (!options.forceRefresh) {
    const persistent = getPersistentSharedCache(cacheKey);
    if (persistent && persistent.expiresAt > Date.now() && !persistent.isMock) {
      memoryCache.set(cacheKey, persistent);
      return createFixturesResult(persistent.data, {
        success: true,
        source: 'persistent-cache',
        isMock: false,
        fetchedAt: persistent.fetchedAt,
        expiresAt: persistent.expiresAt
      });
    }
  }

  // 5. Jalankan Eksekusi HTTP Terisolasi dengan Single-Flight Promise
  const executeFetch = async () => {
    const apiKey = process.env.FOOTBALL_API_KEY || process.env.API_FOOTBALL_KEY || process.env.RAPIDAPI_KEY;

    if (!apiKey) {
      logRateLimited(
        'no_api_key',
        'warn',
        `[FootballService] API Key tidak dikonfigurasi. Jadwal untuk ${club.name} UNAVAILABLE (Mock tidak bocor ke produksi).`
      );
      return createFixturesResult([], {
        success: false,
        source: 'none',
        isMock: false,
        error: 'API Key tidak dikonfigurasi',
        unavailableReason: 'NO_API_KEY'
      });
    }

    try {
      const isRapidApi = Boolean(process.env.RAPIDAPI_KEY);
      const host = isRapidApi ? 'api-football-v1.p.rapidapi.com' : 'v3.football.api-sports.io';
      const baseUrl = isRapidApi ? 'https://api-football-v1.p.rapidapi.com/v3' : 'https://v3.football.api-sports.io';

      const headers = isRapidApi
        ? { 'x-rapidapi-key': apiKey, 'x-rapidapi-host': host }
        : { 'x-apisports-key': apiKey };

      const url = `${baseUrl}/fixtures?team=${club.apiFootballId}&next=10`;
      const data = await fetchJsonWithTimeout(url, headers, REQUEST_TIMEOUT_MS, false);

      if (data && Array.isArray(data.response)) {
        const normalized = data.response.map(item => normalizeApiFootballFixture(item, club.key)).filter(Boolean);

        // Hitung TTL adaptif: 30 menit jika ada laga dalam 24 jam, 120 menit jika normal
        const now = Date.now();
        const hasUpcomingWithin24h = normalized.some(fx => {
          if (!fx.kickOffUtc) return false;
          const diff = new Date(fx.kickOffUtc).getTime() - now;
          return diff > 0 && diff <= 24 * 60 * 60 * 1000;
        });

        const ttl = hasUpcomingWithin24h ? FIXTURES_MATCHDAY_TTL_MS : FIXTURES_NORMAL_TTL_MS;
        const entry = {
          data: normalized,
          source: 'api-football',
          isMock: false,
          fetchedAt: new Date().toISOString(),
          expiresAt: now + ttl
        };

        memoryCache.set(cacheKey, entry);
        savePersistentSharedCache(cacheKey, entry);

        // Daftarkan seluruh fixture valid ke persistent Active Match Watchlist
        for (const fx of normalized) {
          registerWatchlistFixture(fx, options);
        }

        return createFixturesResult(normalized, {
          success: true,
          source: 'api-football',
          isMock: false,
          fetchedAt: entry.fetchedAt,
          expiresAt: entry.expiresAt
        });
      }

      return createFixturesResult([], {
        success: true,
        source: 'api-football',
        isMock: false,
        error: null
      });
    } catch (err) {
      logRateLimited(
        `fetch_fail_${club.key}`,
        'warn',
        `[FootballService] Gagal fetch API-Football untuk ${club.name}: ${err.message}. Status: UNAVAILABLE.`
      );
      return createFixturesResult([], {
        success: false,
        source: 'none',
        isMock: false,
        error: err.message,
        unavailableReason: err.code === 'BUDGET_EXHAUSTED' ? 'BUDGET_EXHAUSTED' : (err.status === 429 ? 'RATE_LIMITED' : 'FETCH_FAILED')
      });
    } finally {
      inFlightRequests.delete(cacheKey);
    }
  };

  const promise = executeFetch();
  inFlightRequests.set(cacheKey, promise);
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
        isMock: true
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

  const apiKey = process.env.FOOTBALL_API_KEY || process.env.API_FOOTBALL_KEY || process.env.RAPIDAPI_KEY;
  if (!apiKey) {
    return null; // Tidak fallback ke mock di jalur produksi
  }

  const executeFetch = async () => {
    try {
      const isRapidApi = Boolean(process.env.RAPIDAPI_KEY);
      const host = isRapidApi ? 'api-football-v1.p.rapidapi.com' : 'v3.football.api-sports.io';
      const baseUrl = isRapidApi ? 'https://api-football-v1.p.rapidapi.com/v3' : 'https://v3.football.api-sports.io';

      const headers = isRapidApi
        ? { 'x-rapidapi-key': apiKey, 'x-rapidapi-host': host }
        : { 'x-apisports-key': apiKey };

      const url = `${baseUrl}/fixtures?id=${encodeURIComponent(fixtureId)}`;
      // Watchlist detail status check is priority
      const data = await fetchJsonWithTimeout(url, headers, REQUEST_TIMEOUT_MS, true);

      if (data && Array.isArray(data.response) && data.response.length > 0) {
        const item = data.response[0];
        const detectedClubKey = clubKey ||
          (item.teams?.home?.id === CLUBS.PERSIB.apiFootballId || item.teams?.away?.id === CLUBS.PERSIB.apiFootballId ? 'persib' : 'mancity');

        const normalized = normalizeApiFootballFixture(item, detectedClubKey);
        if (normalized) {
          // Hitung TTL adaptif berdasarkan status laga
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
      logRateLimited(
        `fixture_by_id_fail_${fixtureId}`,
        'warn',
        `[FootballService] Gagal fetch fixture ID ${fixtureId}: ${err.message}`
      );
      return null;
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
 * @param {number} [season=2026]
 * @param {object} [options]
 * @returns {Promise<object|null>}
 */
async function fetchStandings(competitionId, clubKey, season = 2026, options = {}) {
  const club = CLUBS[clubKey?.toUpperCase()] || CLUBS.PERSIB;
  const cacheKey = `standings:${competitionId}:${season}`;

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
        season,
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
      season,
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

  const apiKey = process.env.FOOTBALL_API_KEY || process.env.API_FOOTBALL_KEY || process.env.RAPIDAPI_KEY;
  if (!apiKey || !competitionId) {
    return null; // Jangan bocorkan mock di produksi
  }

  try {
    const isRapidApi = Boolean(process.env.RAPIDAPI_KEY);
    const host = isRapidApi ? 'api-football-v1.p.rapidapi.com' : 'v3.football.api-sports.io';
    const baseUrl = isRapidApi ? 'https://api-football-v1.p.rapidapi.com/v3' : 'https://v3.football.api-sports.io';

    const headers = isRapidApi
      ? { 'x-rapidapi-key': apiKey, 'x-rapidapi-host': host }
      : { 'x-apisports-key': apiKey };

    const url = `${baseUrl}/standings?league=${encodeURIComponent(competitionId)}&season=${season}`;
    const data = await fetchJsonWithTimeout(url, headers, REQUEST_TIMEOUT_MS, false);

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
        season,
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
  } catch (err) {
    logRateLimited(
      `standings_fail_${competitionId}`,
      'warn',
      `[FootballService] Gagal fetch standings untuk kompetisi ${competitionId}: ${err.message}`
    );
  }

  // Jika gagal, kembalikan null dengan aman
  return null;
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
  MATCH_DETAILS_TTL_MS,
  STANDINGS_TTL_MS,
  getWibDateParts,
  normalizeMatchStatus,
  getFootballApiStatus,
  extractRateLimitHeaders,
  getClubPerspectiveResult,
  fetchClubFixtures,
  fetchFixtureById,
  fetchMatchDetails,
  fetchStandings,
  getMockFixtures,
  normalizeApiFootballFixture,
  clearFootballCache,
  getFootballCacheStatus
};
