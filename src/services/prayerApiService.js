/**
 * Discord Server Builder Bot - Prayer API Service
 * Mengambil, memvalidasi, dan meng-cache data jadwal sholat Indonesia dari Sajadah Open Data API.
 * Sumber: Kemenag RI via Sajadah (https://sajadah.org/open-data)
 */

const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger');
const { normalizeName } = require('../builders/matchingUtils');

const CACHE_DIR = path.join(process.cwd(), 'data', 'prayer-cache');
const REGIONS_CACHE_FILE = path.join(CACHE_DIR, 'regions.json');

const API_BASE_URL = 'https://sajadah.org/api/v1';
const REQUEST_TIMEOUT_MS = 10000;

// Pemetaan provinsi Indonesia ke IANA Timezone, Singkatan, dan UTC Offset
const PROVINCE_TIMEZONE_MAP = {
  // WIB (UTC+7)
  'aceh': { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
  'sumatera utara': { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
  'sumatera barat': { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
  'riau': { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
  'kepulauan riau': { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
  'jambi': { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
  'sumatera selatan': { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
  'kepulauan bangka belitung': { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
  'bengkulu': { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
  'lampung': { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
  'dki jakarta': { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
  'banten': { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
  'jawa barat': { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
  'jawa tengah': { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
  'di yogyakarta': { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
  'd.i. yogyakarta': { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
  'jawa timur': { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
  'kalimantan barat': { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
  'kalimantan tengah': { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },

  // WITA (UTC+8)
  'kalimantan selatan': { tz: 'Asia/Makassar', tzAbbr: 'WITA', utcOffset: 8 },
  'kalimantan timur': { tz: 'Asia/Makassar', tzAbbr: 'WITA', utcOffset: 8 },
  'kalimantan utara': { tz: 'Asia/Makassar', tzAbbr: 'WITA', utcOffset: 8 },
  'bali': { tz: 'Asia/Makassar', tzAbbr: 'WITA', utcOffset: 8 },
  'nusa tenggara barat': { tz: 'Asia/Makassar', tzAbbr: 'WITA', utcOffset: 8 },
  'nusa tenggara timur': { tz: 'Asia/Makassar', tzAbbr: 'WITA', utcOffset: 8 },
  'sulawesi barat': { tz: 'Asia/Makassar', tzAbbr: 'WITA', utcOffset: 8 },
  'sulawesi selatan': { tz: 'Asia/Makassar', tzAbbr: 'WITA', utcOffset: 8 },
  'sulawesi tenggara': { tz: 'Asia/Makassar', tzAbbr: 'WITA', utcOffset: 8 },
  'sulawesi tengah': { tz: 'Asia/Makassar', tzAbbr: 'WITA', utcOffset: 8 },
  'gorontalo': { tz: 'Asia/Makassar', tzAbbr: 'WITA', utcOffset: 8 },
  'sulawesi utara': { tz: 'Asia/Makassar', tzAbbr: 'WITA', utcOffset: 8 },

  // WIT (UTC+9)
  'maluku': { tz: 'Asia/Jayapura', tzAbbr: 'WIT', utcOffset: 9 },
  'maluku utara': { tz: 'Asia/Jayapura', tzAbbr: 'WIT', utcOffset: 9 },
  'papua': { tz: 'Asia/Jayapura', tzAbbr: 'WIT', utcOffset: 9 },
  'papua barat': { tz: 'Asia/Jayapura', tzAbbr: 'WIT', utcOffset: 9 },
  'papua selatan': { tz: 'Asia/Jayapura', tzAbbr: 'WIT', utcOffset: 9 },
  'papua tengah': { tz: 'Asia/Jayapura', tzAbbr: 'WIT', utcOffset: 9 },
  'papua pegunungan': { tz: 'Asia/Jayapura', tzAbbr: 'WIT', utcOffset: 9 },
  'papua barat daya': { tz: 'Asia/Jayapura', tzAbbr: 'WIT', utcOffset: 9 }
};

// In-memory cache
let inMemoryRegions = null;
const inMemoryYearlySchedules = new Map();

/**
 * Memastikan folder data/prayer-cache tersedia
 */
function ensureCacheDirExists() {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

/**
 * Menentukan timezone cadangan berdasarkan nama provinsi
 * @param {string} province 
 * @returns {{ tz: string, tzAbbr: string, utcOffset: number }}
 */
function getFallbackTimezone(province) {
  if (!province) {
    return { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 };
  }
  const clean = province.toLowerCase().trim();
  const matched = PROVINCE_TIMEZONE_MAP[clean];
  if (matched) return matched;

  // Partial match
  for (const [key, val] of Object.entries(PROVINCE_TIMEZONE_MAP)) {
    if (clean.includes(key) || key.includes(clean)) {
      return val;
    }
  }

  return { tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 };
}

/**
 * Fetch HTTP dengan batas waktu (timeout)
 * @param {string} url 
 * @param {number} [timeoutMs] 
 * @returns {Promise<Response>}
 */
async function fetchWithTimeout(url, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'DiscordServerBuilderBot/1.0 (+https://github.com)'
      }
    });
    clearTimeout(timer);
    return res;
  } catch (err) {
    clearTimeout(timer);
    if (err.name === 'AbortError') {
      throw new Error(`Permintaan ke API timeout setelah ${timeoutMs}ms: ${url}`);
    }
    throw err;
  }
}

/**
 * Mengambil daftar seluruh kota/kabupaten di Indonesia dari Sajadah API
 * Disimpan di disk cache dan memori agar pencarian autocomplete instan
 * @param {object} [options]
 * @param {boolean} [options.forceRefresh]
 * @returns {Promise<Array<object>>}
 */
async function fetchIndonesianRegions(options = {}) {
  ensureCacheDirExists();

  if (inMemoryRegions && !options.forceRefresh) {
    return inMemoryRegions;
  }

  // 1. Coba baca dari disk cache jika ada dan belum kadaluarsa
  if (fs.existsSync(REGIONS_CACHE_FILE) && !options.forceRefresh) {
    try {
      const stats = fs.statSync(REGIONS_CACHE_FILE);
      // Cache valid selama 7 hari
      if (Date.now() - stats.mtimeMs < 7 * 24 * 60 * 60 * 1000) {
        const raw = fs.readFileSync(REGIONS_CACHE_FILE, 'utf8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          inMemoryRegions = parsed;
          return inMemoryRegions;
        }
      }
    } catch (e) {
      logger.debug('Gagal membaca regions disk cache, melanjutkan ke remote API fetch:', e.message);
    }
  }

  // 2. Ambil dari remote API
  try {
    const url = `${API_BASE_URL}/regions.json`;
    const res = await fetchWithTimeout(url);
    if (!res.ok) {
      throw new Error(`HTTP error ${res.status}: Gagal memuat daftar wilayah dari Sajadah API`);
    }

    const data = await res.json();
    const rawList = Array.isArray(data) ? data : (data.regions || []);

    // Filter khusus Indonesia
    const idRegions = rawList.filter(r => r.country === 'ID' || r.authority === 'kemenag');

    // Normalisasi setiap wilayah
    const normalized = idRegions.map(r => {
      const fbTz = getFallbackTimezone(r.province);
      return {
        id: r.id,
        slug: r.slug || r.id,
        name: r.name,
        shortName: r.shortName || r.name,
        kind: r.kind || (r.name.toLowerCase().startsWith('kota') ? 'kota' : 'kabupaten'),
        province: r.province || 'Indonesia',
        country: 'ID',
        authority: 'kemenag',
        tz: r.tz || fbTz.tz,
        tzAbbr: r.tzAbbr || fbTz.tzAbbr,
        utcOffset: typeof r.utcOffset === 'number' ? r.utcOffset : fbTz.utcOffset,
        years: Array.isArray(r.years) ? r.years : [new Date().getFullYear()]
      };
    });

    if (normalized.length > 0) {
      inMemoryRegions = normalized;
      fs.writeFileSync(REGIONS_CACHE_FILE, JSON.stringify(normalized, null, 2), 'utf8');
      return inMemoryRegions;
    }
  } catch (err) {
    logger.warn('Gagal fetch regions dari remote API:', err.message);

    // Fallback: jika disk cache ada (meski sudah lama), tetap gunakan
    if (fs.existsSync(REGIONS_CACHE_FILE)) {
      try {
        const raw = fs.readFileSync(REGIONS_CACHE_FILE, 'utf8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          inMemoryRegions = parsed;
          return inMemoryRegions;
        }
      } catch {}
    }

    // Jika sama sekali belum ada cache, gunakan fallback daftar kota besar
    inMemoryRegions = getEssentialFallbackRegions();
    return inMemoryRegions;
  }

  return inMemoryRegions || [];
}

/**
 * Mencari kota/kabupaten berdasarkan query pengguna untuk autocomplete
 * @param {string} query 
 * @param {number} [limit=25] - Batas maksimal Discord autocomplete adalah 25
 * @returns {Promise<Array<{ name: string, value: string }>>}
 */
async function searchRegions(query = '', limit = 25) {
  const regions = await fetchIndonesianRegions();
  const qClean = (query || '').toLowerCase().trim();
  const qNorm = normalizeName(qClean);

  if (!qClean) {
    // Tampilkan kota-kota besar utama jika belum ada ketikan
    const popularIds = [
      'kota-jakarta', 'kota-bandung', 'kota-surabaya', 'kota-semarang',
      'kota-yogyakarta', 'kota-medan', 'kota-makassar', 'kota-denpasar',
      'kota-palembang', 'kota-banjarmasin', 'kota-padang', 'kota-malang'
    ];
    const popular = regions.filter(r => popularIds.includes(r.id));
    const rest = regions.filter(r => !popularIds.includes(r.id));
    const combined = [...popular, ...rest].slice(0, limit);

    return combined.map(r => ({
      name: `${r.name} (${r.province}) • ${r.tzAbbr}`,
      value: r.id
    }));
  }

  // Scoring kecocokan:
  // 1. Exact match nama atau shortName
  // 2. StartsWith pada nama / shortName
  // 3. Includes pada nama / shortName
  // 4. Includes pada provinsi
  const results = [];
  for (const r of regions) {
    const rNameLower = r.name.toLowerCase();
    const rShortLower = (r.shortName || '').toLowerCase();
    const rProvLower = (r.province || '').toLowerCase();
    const rNorm = normalizeName(r.name);

    let score = 0;
    if (rShortLower === qClean || rNameLower === qClean || rNorm === qNorm) {
      score = 100;
    } else if (rShortLower.startsWith(qClean) || rNameLower.startsWith(qClean)) {
      score = 80;
    } else if (rShortLower.includes(qClean) || rNameLower.includes(qClean)) {
      score = 60;
    } else if (rProvLower.startsWith(qClean)) {
      score = 40;
    } else if (rProvLower.includes(qClean)) {
      score = 30;
    } else if (rNorm.includes(qNorm)) {
      score = 20;
    }

    if (score > 0) {
      results.push({ region: r, score });
    }
  }

  results.sort((a, b) => b.score - a.score);
  const top = results.slice(0, limit);

  return top.map(({ region: r }) => {
    // Discord choice name maksimal 100 karakter
    const label = `${r.name} (${r.province}) • ${r.tzAbbr}`;
    return {
      name: label.length > 100 ? label.slice(0, 97) + '...' : label,
      value: r.id
    };
  });
}

/**
 * Mengambil metadata wilayah tertentu berdasarkan regionId
 * @param {string} regionId 
 * @returns {Promise<object|null>}
 */
async function getRegionById(regionId) {
  if (!regionId) return null;
  const regions = await fetchIndonesianRegions();
  return regions.find(r => r.id === regionId || r.slug === regionId) || null;
}

/**
 * Mengambil jadwal sholat 1 tahun penuh dari Sajadah API untuk wilayah dan tahun tertentu.
 * Divalidasi format jam dan tanggalnya, lalu disimpan ke cache file per wilayah-tahun.
 * @param {string} regionId 
 * @param {number} year 
 * @param {object} [options]
 * @param {boolean} [options.forceRefresh]
 * @returns {Promise<object>}
 */
async function fetchYearlyPrayerTimes(regionId, year, options = {}) {
  if (!regionId || !year) {
    throw new Error('regionId dan year wajib disediakan untuk mengambil jadwal sholat.');
  }

  ensureCacheDirExists();
  const cacheKey = `${regionId}-${year}`;

  if (inMemoryYearlySchedules.has(cacheKey) && !options.forceRefresh) {
    return inMemoryYearlySchedules.get(cacheKey);
  }

  const cacheFile = path.join(CACHE_DIR, `${cacheKey}.json`);

  // 1. Cek disk cache
  if (fs.existsSync(cacheFile) && !options.forceRefresh) {
    try {
      const raw = fs.readFileSync(cacheFile, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && parsed.daysMap && Object.keys(parsed.daysMap).length >= 350) {
        inMemoryYearlySchedules.set(cacheKey, parsed);
        return parsed;
      }
    } catch (e) {
      logger.debug(`Cache jadwal ${cacheKey} tidak valid, mencoba fetch ulang:`, e.message);
    }
  }

  // 2. Fetch dari Sajadah API: https://sajadah.org/api/v1/times/id/{regionId}/{year}.json
  const url = `${API_BASE_URL}/times/id/${encodeURIComponent(regionId)}/${year}.json`;
  let data;
  try {
    const res = await fetchWithTimeout(url);
    if (!res.ok) {
      if (res.status === 404) {
        throw new Error(`Data jadwal untuk region "${regionId}" tahun ${year} tidak ditemukan di server Sajadah API (404 Not Found).`);
      }
      throw new Error(`Gagal mengambil jadwal sholat (HTTP ${res.status}) dari ${url}`);
    }
    data = await res.json();
  } catch (err) {
    // Jika fetch gagal tetapi file cache lama tersedia di disk, pertahankan cache lama!
    if (fs.existsSync(cacheFile)) {
      try {
        const raw = fs.readFileSync(cacheFile, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && parsed.daysMap) {
          logger.warn(`API gagal (${err.message}). Menggunakan jadwal tersimpan terakhir dari cache.`);
          parsed.isFromStaleCache = true;
          parsed.fetchError = err.message;
          inMemoryYearlySchedules.set(cacheKey, parsed);
          return parsed;
        }
      } catch {}
    }
    throw err;
  }

  // 3. Validasi struktur respon JSON
  if (!data || !Array.isArray(data.fields) || !Array.isArray(data.days) || data.days.length === 0) {
    throw new Error('Format data jadwal sholat dari API tidak sesuai (missing fields atau days array).');
  }

  const dateIdx = data.fields.indexOf('date');
  const fajrIdx = data.fields.indexOf('fajr');
  const dhuhrIdx = data.fields.indexOf('dhuhr');
  const asrIdx = data.fields.indexOf('asr');
  const maghribIdx = data.fields.indexOf('maghrib');
  const ishaIdx = data.fields.indexOf('isha');
  const imsakIdx = data.fields.indexOf('imsak');
  const sunriseIdx = data.fields.indexOf('sunrise');
  const dhuhaIdx = data.fields.indexOf('dhuha');

  if (dateIdx === -1 || fajrIdx === -1 || dhuhrIdx === -1 || asrIdx === -1 || maghribIdx === -1 || ishaIdx === -1) {
    throw new Error('Kolom wajib jadwal sholat (date, fajr, dhuhr, asr, maghrib, isha) tidak lengkap pada respons API.');
  }

  const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)$/;
  const daysMap = {};

  for (const row of data.days) {
    if (!Array.isArray(row)) continue;
    const dateStr = row[dateIdx];
    if (!dateStr || typeof dateStr !== 'string') continue;

    const subuh = row[fajrIdx];
    const dzuhur = row[dhuhrIdx];
    const ashar = row[asrIdx];
    const maghrib = row[maghribIdx];
    const isya = row[ishaIdx];

    // Validasi format jam HH:MM
    if (!timeRegex.test(subuh) || !timeRegex.test(dzuhur) || !timeRegex.test(ashar) || !timeRegex.test(maghrib) || !timeRegex.test(isya)) {
      continue;
    }

    daysMap[dateStr] = {
      date: dateStr,
      subuh,
      dzuhur,
      ashar,
      maghrib,
      isya,
      imsak: (imsakIdx !== -1 && timeRegex.test(row[imsakIdx])) ? row[imsakIdx] : null,
      terbit: (sunriseIdx !== -1 && timeRegex.test(row[sunriseIdx])) ? row[sunriseIdx] : null,
      dhuha: (dhuhaIdx !== -1 && timeRegex.test(row[dhuhaIdx])) ? row[dhuhaIdx] : null
    };
  }

  const validDaysCount = Object.keys(daysMap).length;
  if (validDaysCount < 350) {
    throw new Error(`Data jadwal tidak lengkap: hanya ditemukan ${validDaysCount} hari valid dalam tahun ${year}.`);
  }

  const result = {
    regionId,
    year,
    authority: data.authority?.shortName || 'Kemenag RI',
    sourceUrl: data.source?.url || 'https://bimasislam.kemenag.go.id/jadwalshalat',
    fetchedAt: new Date().toISOString(),
    daysCount: validDaysCount,
    daysMap
  };

  // Simpan ke disk cache & memory cache
  try {
    fs.writeFileSync(cacheFile, JSON.stringify(result, null, 2), 'utf8');
  } catch (err) {
    logger.warn('Gagal menyimpan file cache jadwal:', err.message);
  }

  inMemoryYearlySchedules.set(cacheKey, result);
  return result;
}

/**
 * Mengambil jadwal sholat untuk tanggal lokal tertentu (YYYY-MM-DD)
 * @param {string} regionId 
 * @param {string} localIsoDate - Format YYYY-MM-DD
 * @param {object} [options]
 * @returns {Promise<object>}
 */
async function getPrayerTimesForDate(regionId, localIsoDate, options = {}) {
  const region = await getRegionById(regionId);
  if (!region) {
    throw new Error(`Wilayah dengan region ID "${regionId}" tidak ditemukan.`);
  }

  const year = parseInt(localIsoDate.split('-')[0], 10);
  const yearlyData = await fetchYearlyPrayerTimes(regionId, year, options);

  const times = yearlyData.daysMap[localIsoDate];
  if (!times) {
    throw new Error(`Jadwal sholat untuk tanggal ${localIsoDate} di wilayah ${region.name} tidak tersedia.`);
  }

  return {
    ...times,
    regionId: region.id,
    regionName: region.name,
    province: region.province,
    timezone: region.tz,
    tzAbbr: region.tzAbbr,
    utcOffset: region.utcOffset,
    authority: yearlyData.authority,
    sourceUrl: yearlyData.sourceUrl,
    fetchedAt: yearlyData.fetchedAt,
    isFromStaleCache: Boolean(yearlyData.isFromStaleCache)
  };
}

/**
 * Menghitung waktu sholat berikutnya berdasarkan jam saat ini
 * @param {object} times - Objek jadwal hari ini { subuh, dzuhur, ashar, maghrib, isya }
 * @param {string} currentLocalTime - Format HH:MM (e.g. '13:45')
 * @returns {{ name: string, key: string, time: string, isTomorrow: boolean, minutesRemaining: number }}
 */
function getNextPrayer(times, currentLocalTime) {
  if (!times || !currentLocalTime) return null;

  const prayers = [
    { name: 'Subuh', key: 'subuh', time: times.subuh },
    { name: 'Dzuhur', key: 'dzuhur', time: times.dzuhur },
    { name: 'Ashar', key: 'ashar', time: times.ashar },
    { name: 'Maghrib', key: 'maghrib', time: times.maghrib },
    { name: 'Isya', key: 'isya', time: times.isya }
  ];

  const [curH, curM] = currentLocalTime.split(':').map(Number);
  const currentMinutes = curH * 60 + curM;

  for (const prayer of prayers) {
    if (!prayer.time) continue;
    const [pH, pM] = prayer.time.split(':').map(Number);
    const prayerMinutes = pH * 60 + pM;

    if (prayerMinutes > currentMinutes) {
      return {
        name: prayer.name,
        key: prayer.key,
        time: prayer.time,
        isTomorrow: false,
        minutesRemaining: prayerMinutes - currentMinutes
      };
    }
  }

  // Jika seluruh waktu sholat hari ini sudah lewat, maka berikutnya adalah Subuh besok
  const [subuhH, subuhM] = (times.subuh || '04:30').split(':').map(Number);
  const tomorrowSubuhMinutes = 24 * 60 + (subuhH * 60 + subuhM);

  return {
    name: 'Subuh',
    key: 'subuh',
    time: times.subuh,
    isTomorrow: true,
    minutesRemaining: tomorrowSubuhMinutes - currentMinutes
  };
}

/**
 * Format selisih menit menjadi string ramah manusia (e.g. "1 jam 25 menit")
 * @param {number} minutes 
 * @returns {string}
 */
function formatRemainingTime(minutes) {
  if (minutes == null || minutes < 0) return '-';
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours > 0 && mins > 0) {
    return `${hours} jam ${mins} menit`;
  }
  if (hours > 0) {
    return `${hours} jam`;
  }
  return `${mins} menit`;
}

/**
 * Fallback data wilayah dasar jika API dan disk cache sama sekali belum tersedia
 */
function getEssentialFallbackRegions() {
  return [
    { id: 'kota-jakarta', slug: 'kota-jakarta', name: 'Kota Jakarta', shortName: 'Jakarta', province: 'DKI Jakarta', tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
    { id: 'kota-bandung', slug: 'kota-bandung', name: 'Kota Bandung', shortName: 'Bandung', province: 'Jawa Barat', tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
    { id: 'kota-surabaya', slug: 'kota-surabaya', name: 'Kota Surabaya', shortName: 'Surabaya', province: 'Jawa Timur', tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
    { id: 'kota-semarang', slug: 'kota-semarang', name: 'Kota Semarang', shortName: 'Semarang', province: 'Jawa Tengah', tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
    { id: 'kota-yogyakarta', slug: 'kota-yogyakarta', name: 'Kota Yogyakarta', shortName: 'Yogyakarta', province: 'D.I. Yogyakarta', tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
    { id: 'kota-medan', slug: 'kota-medan', name: 'Kota Medan', shortName: 'Medan', province: 'Sumatera Utara', tz: 'Asia/Jakarta', tzAbbr: 'WIB', utcOffset: 7 },
    { id: 'kota-makassar', slug: 'kota-makassar', name: 'Kota Makassar', shortName: 'Makassar', province: 'Sulawesi Selatan', tz: 'Asia/Makassar', tzAbbr: 'WITA', utcOffset: 8 },
    { id: 'kota-denpasar', slug: 'kota-denpasar', name: 'Kota Denpasar', shortName: 'Denpasar', province: 'Bali', tz: 'Asia/Makassar', tzAbbr: 'WITA', utcOffset: 8 },
    { id: 'kota-banjarmasin', slug: 'kota-banjarmasin', name: 'Kota Banjarmasin', shortName: 'Banjarmasin', province: 'Kalimantan Selatan', tz: 'Asia/Makassar', tzAbbr: 'WITA', utcOffset: 8 },
    { id: 'kota-jayapura', slug: 'kota-jayapura', name: 'Kota Jayapura', shortName: 'Jayapura', province: 'Papua', tz: 'Asia/Jayapura', tzAbbr: 'WIT', utcOffset: 9 }
  ];
}

module.exports = {
  CACHE_DIR,
  REGIONS_CACHE_FILE,
  PROVINCE_TIMEZONE_MAP,
  getFallbackTimezone,
  fetchIndonesianRegions,
  searchRegions,
  getRegionById,
  fetchYearlyPrayerTimes,
  getPrayerTimesForDate,
  getNextPrayer,
  formatRemainingTime,
  getEssentialFallbackRegions
};
