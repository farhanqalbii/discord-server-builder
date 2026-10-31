/**
 * Discord Server Builder Bot - The Movie Database (TMDB) API Service
 * Mengambil metadata film, serial televisi internasional, dan drama Korea dari TMDB API v3.
 * Mengikuti pedoman atribusi resmi TMDB dan mengamankan kredensial API.
 */

const logger = require('../utils/logger');

const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_BASE_URL = 'https://image.tmdb.org/t/p';
const TMDB_ATTRIBUTION = 'This product uses the TMDB API but is not endorsed or certified by TMDB.';
const DEFAULT_TIMEOUT_MS = 10000;

// Pemetaan Genre Film (Movie) dalam Bahasa Indonesia
const MOVIE_GENRES = {
  28: 'Aksi',
  12: 'Petualangan',
  16: 'Animasi',
  35: 'Komedi',
  80: 'Kriminal',
  99: 'Dokumenter',
  18: 'Drama',
  10751: 'Keluarga',
  14: 'Fantasi',
  36: 'Sejarah',
  27: 'Horor',
  10402: 'Musik',
  9648: 'Misteri',
  10749: 'Romansa',
  878: 'Fiksi Ilmiah',
  10770: 'Film TV',
  53: 'Thriller',
  10752: 'Perang',
  37: 'Western'
};

// Pemetaan Genre Serial TV dalam Bahasa Indonesia
const TV_GENRES = {
  10759: 'Aksi & Petualangan',
  16: 'Animasi',
  35: 'Komedi',
  80: 'Kriminal',
  99: 'Dokumenter',
  18: 'Drama',
  10751: 'Keluarga',
  10762: 'Anak-anak',
  9648: 'Misteri',
  10763: 'Berita',
  10764: 'Acara Realitas',
  10765: 'Fiksi Ilmiah & Fantasi',
  10766: 'Sinetron',
  10767: 'Wicara',
  10768: 'Perang & Politik',
  37: 'Western'
};

/**
 * Mendapatkan status konfigurasi kredensial TMDB API
 * @returns {{ configured: boolean, authType: 'bearer' | 'api_key' | 'none' }}
 */
function getApiStatus() {
  const token = process.env.TMDB_API_READ_ACCESS_TOKEN;
  const apiKey = process.env.TMDB_API_KEY;

  if (token && typeof token === 'string' && token.trim() !== '') {
    return { configured: true, authType: 'bearer' };
  }
  if (apiKey && typeof apiKey === 'string' && apiKey.trim() !== '') {
    return { configured: true, authType: 'api_key' };
  }
  return { configured: false, authType: 'none' };
}

/**
 * Membangun URL lengkap TMDB dengan query parameters
 * @param {string} endpoint - Path endpoint (misal: '/trending/movie/week')
 * @param {Record<string, string|number>} [params]
 * @returns {string}
 */
function buildUrl(endpoint, params = {}) {
  const url = new URL(`${TMDB_BASE_URL}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`);

  // Set default language ke id-ID (fallback dihandle oleh TMDB jika field kosong)
  if (!params.language) {
    url.searchParams.set('language', 'id-ID');
  }

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  }

  // Jika auth menggunakan API Key melalui query parameter
  const auth = getApiStatus();
  if (auth.authType === 'api_key') {
    url.searchParams.set('api_key', process.env.TMDB_API_KEY.trim());
  }

  return url.toString();
}

/**
 * Request HTTP dengan batas waktu (timeout) dan penanganan otentikasi aman
 * @param {string} endpoint
 * @param {object} [params]
 * @param {number} [timeoutMs]
 * @returns {Promise<any>}
 */
async function tmdbFetch(endpoint, params = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const auth = getApiStatus();
  if (!auth.configured) {
    throw new Error('Kredensial TMDB API belum dikonfigurasi. Atur TMDB_API_READ_ACCESS_TOKEN di file .env.');
  }

  const url = buildUrl(endpoint, params);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers = {
    'Accept': 'application/json',
    'User-Agent': 'AmbatumbasDiscordBot/1.0'
  };

  if (auth.authType === 'bearer') {
    headers['Authorization'] = `Bearer ${process.env.TMDB_API_READ_ACCESS_TOKEN.trim()}`;
  }

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal
    });

    clearTimeout(timer);

    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        throw new Error(`Otentikasi TMDB API gagal (HTTP ${res.status}): Kredensial tidak valid atau tidak memiliki izin.`);
      }
      if (res.status === 404) {
        throw new Error(`Data TMDB tidak ditemukan (HTTP 404): ${endpoint}`);
      }
      if (res.status === 429) {
        const retryAfter = res.headers.get('retry-after') || '2';
        throw new Error(`TMDB rate limit tercapai (HTTP 429). Coba lagi setelah ${retryAfter} detik.`);
      }
      if (res.status >= 500) {
        throw new Error(`Server TMDB sedang mengalami kendala internal (HTTP ${res.status}).`);
      }
      throw new Error(`Permintaan ke TMDB gagal dengan status HTTP ${res.status}.`);
    }

    const data = await res.json();
    return data;
  } catch (err) {
    clearTimeout(timer);
    if (err.name === 'AbortError') {
      throw new Error(`Permintaan ke TMDB timeout setelah ${timeoutMs}ms.`);
    }
    throw err;
  }
}

/**
 * Helper untuk mengambil beberapa halaman data dari TMDB API secara terstruktur
 * Menggabungkan hasil (results) dan mendeduplikasi ID.
 * @param {Function} fetchSinglePageFn - Fungsi pengambil halaman tunggal
 * @param {object} baseOptions - Opsi dasar
 * @param {number} [maxPages=2] - Batas maksimal halaman yang diambil (1-5)
 * @returns {Promise<Array<object>>}
 */
async function fetchMultiPage(fetchSinglePageFn, baseOptions = {}, maxPages = 2) {
  const allResults = [];
  const seenIds = new Set();
  const pagesToFetch = Math.max(1, Math.min(5, maxPages));

  for (let p = 1; p <= pagesToFetch; p++) {
    try {
      const pageResults = await fetchSinglePageFn({ ...baseOptions, page: p, maxPages: 1 });
      if (!Array.isArray(pageResults) || pageResults.length === 0) {
        break;
      }
      for (const item of pageResults) {
        if (item && item.id && !seenIds.has(item.id)) {
          seenIds.add(item.id);
          allResults.push(item);
        }
      }
      if (pageResults.length < 20) {
        break;
      }
    } catch (err) {
      logger.warn(`[TMDB] Gagal mengambil halaman ${p}: ${err.message}`);
      if (p === 1) throw err;
      break;
    }
  }

  return allResults;
}

/**
 * Mengambil daftar film yang sedang trending
 * @param {object} [options]
 * @param {'day'|'week'} [options.timeWindow='week']
 * @param {number} [options.page=1]
 * @param {number} [options.maxPages]
 * @returns {Promise<Array<object>>}
 */
async function fetchTrendingMovies(options = {}) {
  if (options.maxPages && options.maxPages > 1) {
    return fetchMultiPage(fetchTrendingMovies, options, options.maxPages);
  }
  const timeWindow = options.timeWindow || 'week';
  const data = await tmdbFetch(`/trending/movie/${timeWindow}`, { page: options.page || 1 });
  return Array.isArray(data?.results) ? data.results : [];
}

/**
 * Mengambil daftar film populer
 * @param {object} [options]
 * @returns {Promise<Array<object>>}
 */
async function fetchPopularMovies(options = {}) {
  if (options.maxPages && options.maxPages > 1) {
    return fetchMultiPage(fetchPopularMovies, options, options.maxPages);
  }
  const data = await tmdbFetch('/movie/popular', { page: options.page || 1 });
  return Array.isArray(data?.results) ? data.results : [];
}

/**
 * Mengambil daftar film via discover (disaring dengan vote minimal untuk kualitas data)
 * @param {object} [options]
 * @returns {Promise<Array<object>>}
 */
async function fetchDiscoverMovies(options = {}) {
  if (options.maxPages && options.maxPages > 1) {
    return fetchMultiPage(fetchDiscoverMovies, options, options.maxPages);
  }
  const data = await tmdbFetch('/discover/movie', {
    sort_by: options.sortBy || 'popularity.desc',
    'vote_count.gte': options.minVoteCount || 30,
    page: options.page || 1
  });
  return Array.isArray(data?.results) ? data.results : [];
}

/**
 * Mengambil daftar film yang sedang tayang di bioskop
 * @param {object} [options]
 * @returns {Promise<Array<object>>}
 */
async function fetchNowPlayingMovies(options = {}) {
  if (options.maxPages && options.maxPages > 1) {
    return fetchMultiPage(fetchNowPlayingMovies, options, options.maxPages);
  }
  const data = await tmdbFetch('/movie/now_playing', { page: options.page || 1 });
  return Array.isArray(data?.results) ? data.results : [];
}

/**
 * Mengambil daftar serial TV yang sedang trending
 * @param {object} [options]
 * @param {'day'|'week'} [options.timeWindow='week']
 * @returns {Promise<Array<object>>}
 */
async function fetchTrendingTV(options = {}) {
  if (options.maxPages && options.maxPages > 1) {
    return fetchMultiPage(fetchTrendingTV, options, options.maxPages);
  }
  const timeWindow = options.timeWindow || 'week';
  const data = await tmdbFetch(`/trending/tv/${timeWindow}`, { page: options.page || 1 });
  return Array.isArray(data?.results) ? data.results : [];
}

/**
 * Mengambil daftar serial TV populer
 * @param {object} [options]
 * @returns {Promise<Array<object>>}
 */
async function fetchPopularTV(options = {}) {
  if (options.maxPages && options.maxPages > 1) {
    return fetchMultiPage(fetchPopularTV, options, options.maxPages);
  }
  const data = await tmdbFetch('/tv/popular', { page: options.page || 1 });
  return Array.isArray(data?.results) ? data.results : [];
}

/**
 * Mengambil daftar serial TV internasional via discover
 * @param {object} [options]
 * @returns {Promise<Array<object>>}
 */
async function fetchDiscoverTV(options = {}) {
  if (options.maxPages && options.maxPages > 1) {
    return fetchMultiPage(fetchDiscoverTV, options, options.maxPages);
  }
  const data = await tmdbFetch('/discover/tv', {
    sort_by: options.sortBy || 'popularity.desc',
    'vote_count.gte': options.minVoteCount || 20,
    page: options.page || 1
  });
  return Array.isArray(data?.results) ? data.results : [];
}

/**
 * Mengambil daftar Drama Korea (Drakor) melalui discover TV
 * dengan filter bahasa asli Korea (ko) dan negara asal Korea Selatan (KR) serta genre Drama (18)
 * @param {object} [options]
 * @returns {Promise<Array<object>>}
 */
async function fetchDiscoverDrakor(options = {}) {
  if (options.maxPages && options.maxPages > 1) {
    return fetchMultiPage(fetchDiscoverDrakor, options, options.maxPages);
  }
  const data = await tmdbFetch('/discover/tv', {
    with_original_language: 'ko',
    with_origin_country: 'KR',
    with_genres: options.withGenres !== undefined ? options.withGenres : '18',
    sort_by: options.sortBy || 'popularity.desc',
    'vote_count.gte': options.minVoteCount || 10,
    page: options.page || 1
  });
  return Array.isArray(data?.results) ? data.results : [];
}

/**
 * Menerjemahkan ID genre TMDB menjadi label teks bahasa Indonesia
 * @param {Array<number>} genreIds
 * @param {'movie'|'tv'} mediaType
 * @returns {Array<string>}
 */
function resolveGenreNames(genreIds, mediaType = 'movie') {
  if (!Array.isArray(genreIds) || genreIds.length === 0) return ['Umum'];
  const map = mediaType === 'tv' ? TV_GENRES : MOVIE_GENRES;
  const names = genreIds
    .map(id => map[id])
    .filter(Boolean);
  return names.length > 0 ? names : ['Umum'];
}

/**
 * Mengembalikan URL poster resmi TMDB yang valid
 * @param {string|null} posterPath
 * @param {string} [size='w500']
 * @returns {string|null}
 */
function getPosterUrl(posterPath, size = 'w500') {
  if (!posterPath || typeof posterPath !== 'string') return null;
  const cleanPath = posterPath.startsWith('/') ? posterPath : `/${posterPath}`;
  return `${TMDB_IMAGE_BASE_URL}/${size}${cleanPath}`;
}

/**
 * Mengembalikan URL web resmi TMDB untuk suatu film atau serial
 * @param {'movie'|'tv'} mediaType
 * @param {number|string} tmdbId
 * @returns {string}
 */
function getTmdbWebUrl(mediaType, tmdbId) {
  const type = mediaType === 'tv' ? 'tv' : 'movie';
  return `https://www.themoviedb.org/${type}/${tmdbId}`;
}

module.exports = {
  TMDB_BASE_URL,
  TMDB_ATTRIBUTION,
  MOVIE_GENRES,
  TV_GENRES,
  getApiStatus,
  buildUrl,
  tmdbFetch,
  fetchMultiPage,
  fetchTrendingMovies,
  fetchPopularMovies,
  fetchDiscoverMovies,
  fetchNowPlayingMovies,
  fetchTrendingTV,
  fetchPopularTV,
  fetchDiscoverTV,
  fetchDiscoverDrakor,
  resolveGenreNames,
  getPosterUrl,
  getTmdbWebUrl
};
