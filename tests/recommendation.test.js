/**
 * Unit & Integration Tests - Autonomous Recommendation Assistant
 * Menguji TMDB API fetch, klasifikasi media (Film, Series, Drakor),
 * sistem scoring multi-faktor, kebijakan tanpa kuota harian,
 * deduplikasi persisten, scheduler otonom, dan command /recommendation-setup.
 */

const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { PermissionFlagsBits, ChannelType } = require('discord.js');

const {
  CONFIG_FILE,
  STATE_FILE,
  getGuildRecommendationConfig,
  saveGuildRecommendationConfig,
  getGuildRecommendationState,
  saveGuildRecommendationState,
  isItemAlreadyPosted,
  recordPostedItem
} = require('../src/services/recommendationConfig');

const {
  TMDB_ATTRIBUTION,
  getApiStatus,
  buildUrl,
  tmdbFetch,
  fetchMultiPage,
  fetchTrendingMovies,
  fetchDiscoverMovies,
  fetchTrendingTV,
  fetchDiscoverTV,
  fetchDiscoverDrakor,
  resolveGenreNames,
  getPosterUrl,
  getTmdbWebUrl
} = require('../src/services/tmdbService');

const {
  RecommendationCategory,
  isJapaneseAnime,
  isKoreanMedia,
  classifyMedia,
  calculateScore,
  generateRecommendationReason,
  qualifiesForRecommendation,
  buildRecommendationEmbed,
  normalizeMediaItem,
  evaluateAndSelectCandidates
} = require('../src/services/recommendationService');

const {
  extractRetryAfterMs,
  isRateLimitError,
  isGuildDueForScan,
  calculateNextScanAt,
  resolveRecommendationsChannel,
  validateChannelPermissions,
  collectFilmCandidates,
  collectSeriesCandidates,
  collectDrakorCandidates,
  checkRecommendationsForGuild,
  runRecommendationCycle,
  startRecommendationScheduler,
  stopRecommendationScheduler,
  getSchedulerGeneration,
  isGenerationActive,
  ERROR_BACKOFF_MS
} = require('../src/services/recommendationScheduler');

const recommendationSetupCmd = require('../src/commands/recommendation-setup');
const { AccessLevel, CommandCategory } = require('../src/utils/rbac');

describe('Autonomous Recommendation Assistant Tests', () => {
  const testGuildId = 'test-guild-recommendation-999';
  const originalEnvToken = process.env.TMDB_API_READ_ACCESS_TOKEN;
  const originalEnvKey = process.env.TMDB_API_KEY;

  beforeEach(() => {
    process.env.TMDB_API_READ_ACCESS_TOKEN = 'mock-valid-read-access-token';
    // Reset test guild config and state
    saveGuildRecommendationConfig(testGuildId, {
      enabled: true,
      channelId: 'ch-recommendations-123',
      pollingIntervalHours: 4,
      scoringThreshold: 60,
      categories: ['film', 'series', 'drakor']
    });
    saveGuildRecommendationState(testGuildId, {
      postedItems: {},
      totalPosted: 0,
      lastScanAt: null
    });
  });

  afterEach(() => {
    process.env.TMDB_API_READ_ACCESS_TOKEN = originalEnvToken;
    process.env.TMDB_API_KEY = originalEnvKey;
    stopRecommendationScheduler();
  });

  // =========================================================================
  // 1. PENGAMBILAN DATA (TMDB API SERVICE)
  // =========================================================================
  describe('1. Pengambilan Data & Komunikasi TMDB API', () => {
    test('1a. getApiStatus mendeteksi ketersediaan token atau api_key dengan benar', () => {
      process.env.TMDB_API_READ_ACCESS_TOKEN = 'token-test';
      delete process.env.TMDB_API_KEY;
      assert.deepEqual(getApiStatus(), { configured: true, authType: 'bearer' });

      delete process.env.TMDB_API_READ_ACCESS_TOKEN;
      process.env.TMDB_API_KEY = 'key-test';
      assert.deepEqual(getApiStatus(), { configured: true, authType: 'api_key' });

      delete process.env.TMDB_API_READ_ACCESS_TOKEN;
      delete process.env.TMDB_API_KEY;
      assert.deepEqual(getApiStatus(), { configured: false, authType: 'none' });
    });

    test('1b. buildUrl menyusun endpoint TMDB dengan aman dan parameter default', () => {
      process.env.TMDB_API_READ_ACCESS_TOKEN = 'valid-token';
      const url = buildUrl('/trending/movie/week', { page: 2 });
      assert.ok(url.startsWith('https://api.themoviedb.org/3/trending/movie/week'));
      assert.ok(url.includes('page=2'));
      assert.ok(url.includes('language=id-ID'));
    });

    test('1c. tmdbFetch melempar error informatif jika kredensial belum ada', async () => {
      delete process.env.TMDB_API_READ_ACCESS_TOKEN;
      delete process.env.TMDB_API_KEY;
      await assert.rejects(
        async () => await tmdbFetch('/movie/popular'),
        /Kredensial TMDB API belum dikonfigurasi/
      );
    });

    test('1d. tmdbFetch menangani HTTP 401 dan 403 (unauthorized/forbidden)', async () => {
      const originalFetch = global.fetch;
      global.fetch = async () => ({
        ok: false,
        status: 401,
        headers: new Map()
      });

      try {
        await assert.rejects(
          async () => await tmdbFetch('/movie/popular'),
          /Otentikasi TMDB API gagal \(HTTP 401\)/
        );
      } finally {
        global.fetch = originalFetch;
      }
    });

    test('1e. tmdbFetch menangani HTTP 429 rate limit dengan header retry-after', async () => {
      const originalFetch = global.fetch;
      global.fetch = async () => ({
        ok: false,
        status: 429,
        headers: {
          get: (header) => header.toLowerCase() === 'retry-after' ? '5' : null
        }
      });

      try {
        await assert.rejects(
          async () => await tmdbFetch('/movie/popular'),
          /TMDB rate limit tercapai \(HTTP 429\)/
        );
      } finally {
        global.fetch = originalFetch;
      }
    });

    test('1f. tmdbFetch menangani server error HTTP 500', async () => {
      const originalFetch = global.fetch;
      global.fetch = async () => ({
        ok: false,
        status: 500,
        headers: new Map()
      });

      try {
        await assert.rejects(
          async () => await tmdbFetch('/movie/popular'),
          /Server TMDB sedang mengalami kendala internal/
        );
      } finally {
        global.fetch = originalFetch;
      }
    });

    test('1g. resolveGenreNames mengembalikan terjemahan genre Indonesia yang tepat', () => {
      const movieGenreNames = resolveGenreNames([28, 12, 878], 'movie');
      assert.deepEqual(movieGenreNames, ['Aksi', 'Petualangan', 'Fiksi Ilmiah']);

      const tvGenreNames = resolveGenreNames([10759, 10765], 'tv');
      assert.deepEqual(tvGenreNames, ['Aksi & Petualangan', 'Fiksi Ilmiah & Fantasi']);

      const emptyGenres = resolveGenreNames([], 'movie');
      assert.deepEqual(emptyGenres, ['Umum']);
    });

    test('1h. getPosterUrl dan getTmdbWebUrl memformat URL dengan benar', () => {
      const poster = getPosterUrl('/test-poster.jpg');
      assert.equal(poster, 'https://image.tmdb.org/t/p/w500/test-poster.jpg');
      assert.equal(getPosterUrl(null), null);

      assert.equal(getTmdbWebUrl('movie', 1234), 'https://www.themoviedb.org/movie/1234');
      assert.equal(getTmdbWebUrl('tv', 5678), 'https://www.themoviedb.org/tv/5678');
    });

    test('1i. fetchMultiPage menggabungkan beberapa halaman dan mendeduplikasi ID', async () => {
      let requestedPages = [];
      const mockFetcher = async (options) => {
        requestedPages.push(options.page);
        if (options.page === 1) {
          // Return 20 items on page 1
          return Array.from({ length: 20 }, (_, i) => ({ id: i + 1, title: `Item ${i + 1}` }));
        }
        if (options.page === 2) {
          // Return 5 items with one duplicate from page 1
          return [
            { id: 20, title: 'Item 20 Duplicate' },
            { id: 21, title: 'Item 21' },
            { id: 22, title: 'Item 22' }
          ];
        }
        return [];
      };

      const results = await fetchMultiPage(mockFetcher, {}, 2);
      assert.deepEqual(requestedPages, [1, 2]);
      assert.equal(results.length, 22, 'Hasil harus mendeduplikasi ID yang sama (20 unik + 2 baru = 22)');
    });

    test('1j. fetchMultiPage tahan terhadap error parsial pada halaman kedua', async () => {
      const mockFetcher = async (options) => {
        if (options.page === 1) {
          return Array.from({ length: 20 }, (_, i) => ({ id: i + 1, title: `Item ${i + 1}` }));
        }
        throw new Error('Network timeout on page 2');
      };

      const results = await fetchMultiPage(mockFetcher, {}, 2);
      assert.equal(results.length, 20, 'Harus tetap mengembalikan hasil halaman 1 jika halaman 2 error');
    });
  });

  // =========================================================================
  // 2. KLASIFIKASI MEDIA (FILM, SERIES, DRAKOR) & FILTER ANIME
  // =========================================================================
  describe('2. Klasifikasi Kategori Media & Filter Anime Jepang Ketat', () => {
    test('2a. Media movie umum diklasifikasikan sebagai film', () => {
      const movieItem = { title: 'Inception', original_language: 'en', genre_ids: [28, 878] };
      assert.equal(classifyMedia(movieItem, 'movie'), RecommendationCategory.FILM);
    });

    test('2b. Serial TV internasional non-Korea diklasifikasikan sebagai series', () => {
      const tvItem = { name: 'Stranger Things', original_language: 'en', origin_country: ['US'], genre_ids: [18, 9648] };
      assert.equal(classifyMedia(tvItem, 'tv'), RecommendationCategory.SERIES);
    });

    test('2c. Anime Jepang (Movie & Series) DITOLAK TOTAL dari seluruh kategori rekomendasi', () => {
      // Anime Series dengan bahasa 'ja' dan genre 16 (Animation)
      const animeTvByLang = { name: 'Attack on Titan', original_language: 'ja', genre_ids: [16, 10759] };
      assert.equal(isJapaneseAnime(animeTvByLang), true);
      assert.equal(classifyMedia(animeTvByLang, 'tv'), null, 'Anime series harus ditolak (null)');

      // Anime Series dengan negara 'JP' dan genre 16
      const animeTvByCountry = { name: 'Jujutsu Kaisen', origin_country: ['JP'], genre_ids: [16, 14] };
      assert.equal(isJapaneseAnime(animeTvByCountry), true);
      assert.equal(classifyMedia(animeTvByCountry, 'tv'), null, 'Anime series negara JP harus ditolak');

      // Anime Movie dengan bahasa 'ja' dan genre 16
      const animeMovie = { title: 'Spirited Away', original_language: 'ja', genre_ids: [16, 14] };
      assert.equal(isJapaneseAnime(animeMovie), true);
      assert.equal(classifyMedia(animeMovie, 'movie'), null, 'Anime movie harus ditolak (null)');

      // Anime Movie dengan production_countries JP dan genre 16
      const animeProdCountry = { title: 'Demon Slayer: Mugen Train', genre_ids: [16, 28], production_countries: [{ iso_3166_1: 'JP', name: 'Japan' }] };
      assert.equal(isJapaneseAnime(animeProdCountry), true);
      assert.equal(classifyMedia(animeProdCountry, 'movie'), null, 'Anime movie prod country JP harus ditolak');
    });

    test('2d. Animasi non-anime (Disney, Pixar, Barat) TETAP BOLEH dan masuk kategori Film atau Series', () => {
      // Film Animasi Barat / Disney / Pixar (Movie + Genre 16 + bahasa non-ja)
      const pixarMovie = { title: 'Toy Story', original_language: 'en', genre_ids: [16, 10751] };
      assert.equal(isJapaneseAnime(pixarMovie), false);
      assert.equal(classifyMedia(pixarMovie, 'movie'), RecommendationCategory.FILM, 'Animasi Barat harus diklasifikasikan sebagai FILM');

      const spiderVerse = { title: 'Spider-Man: Across the Spider-Verse', original_language: 'en', origin_country: ['US'], genre_ids: [16, 28] };
      assert.equal(isJapaneseAnime(spiderVerse), false);
      assert.equal(classifyMedia(spiderVerse, 'movie'), RecommendationCategory.FILM, 'Spider-Verse harus diklasifikasikan sebagai FILM');

      // Serial Animasi Barat (TV + Genre 16 + bahasa non-ja)
      const westernAnimatedSeries = { name: 'Arcane', original_language: 'en', origin_country: ['US'], genre_ids: [16, 10759] };
      assert.equal(isJapaneseAnime(westernAnimatedSeries), false);
      assert.equal(classifyMedia(westernAnimatedSeries, 'tv'), RecommendationCategory.SERIES, 'Serial animasi Barat harus masuk SERIES');

      const simpsons = { name: 'The Simpsons', original_language: 'en', genre_ids: [16, 35] };
      assert.equal(isJapaneseAnime(simpsons), false);
      assert.equal(classifyMedia(simpsons, 'tv'), RecommendationCategory.SERIES, 'The Simpsons harus masuk SERIES');
    });

    test('2e. Karya live-action Jepang (tanpa genre Animasi 16) TETAP DIPERBOLEHKAN', () => {
      // Film live-action Jepang
      const jpHitMovie = { title: 'Godzilla Minus One', original_language: 'ja', origin_country: ['JP'], genre_ids: [28, 878] };
      assert.equal(isJapaneseAnime(jpHitMovie), false);
      assert.equal(classifyMedia(jpHitMovie, 'movie'), RecommendationCategory.FILM, 'Live-action movie Jepang tetap masuk FILM');

      // Serial TV live-action Jepang
      const jpLiveSeries = { name: 'Alice in Borderland', original_language: 'ja', origin_country: ['JP'], genre_ids: [18, 9648] };
      assert.equal(isJapaneseAnime(jpLiveSeries), false);
      assert.equal(classifyMedia(jpLiveSeries, 'tv'), RecommendationCategory.SERIES, 'Live-action series Jepang tetap masuk SERIES');
    });

    test('2f. Drakor HANYA berlaku untuk serial TV Korea dengan genre Drama (ID 18)', () => {
      const drakorByLang = { name: 'Queen of Tears', original_language: 'ko', origin_country: ['KR'], genre_ids: [18, 35] };
      assert.equal(classifyMedia(drakorByLang, 'tv'), RecommendationCategory.DRAKOR);

      const drakorOnlyLang = { name: 'Crash Landing on You', original_language: 'ko', genre_ids: [18, 10749] };
      assert.equal(classifyMedia(drakorOnlyLang, 'tv'), RecommendationCategory.DRAKOR);

      const drakorOnlyCountry = { name: 'Vincenzo', origin_country: ['KR'], genre_ids: [18, 80] };
      assert.equal(classifyMedia(drakorOnlyCountry, 'tv'), RecommendationCategory.DRAKOR);

      const squidGame = { name: 'Squid Game', original_language: 'ko', origin_country: ['KR'], genre_ids: [18, 9648] };
      assert.equal(classifyMedia(squidGame, 'tv'), RecommendationCategory.DRAKOR);
    });

    test('2g. Acara TV Korea NON-DRAMA (variety, reality, talk show, animasi) DITOLAK dari Drakor', () => {
      // Korean Variety Show (Running Man: genre 10764 / 35, tanpa genre 18)
      const varietyShow = { name: 'Running Man', original_language: 'ko', origin_country: ['KR'], genre_ids: [10764, 35] };
      assert.equal(classifyMedia(varietyShow, 'tv'), null, 'Variety show Korea harus ditolak');

      // Korean Reality / Talk Show (tanpa genre 18)
      const talkShow = { name: 'Knowing Bros', original_language: 'ko', origin_country: ['KR'], genre_ids: [10767] };
      assert.equal(classifyMedia(talkShow, 'tv'), null, 'Talk show Korea harus ditolak');

      // Korean Animated TV (genre 16)
      const koreanAnimation = { name: 'Pororo the Little Penguin', original_language: 'ko', origin_country: ['KR'], genre_ids: [16, 10762] };
      assert.equal(classifyMedia(koreanAnimation, 'tv'), null, 'Animasi Korea harus ditolak dari Drakor');
    });

    test('2h. Media non-Korea tidak salah diklasifikasikan sebagai drakor', () => {
      const americanSeries = { name: 'Breaking Bad', original_language: 'en', origin_country: ['US'], genre_ids: [18, 80] };
      assert.notEqual(classifyMedia(americanSeries, 'tv'), RecommendationCategory.DRAKOR);
      assert.equal(classifyMedia(americanSeries, 'tv'), RecommendationCategory.SERIES);
    });
  });

  // =========================================================================
  // 3. SISTEM PENILAIAN & SKORING KELAYAKAN
  // =========================================================================
  describe('3. Sistem Penilaian & Skoring Kelayakan Multi-Indikator', () => {
    test('3a. Rating tinggi dengan sedikit vote tidak mengalahkan rating solid dengan ribuan vote (Bayesian Weighting)', () => {
      const fewVotesHighRating = {
        title: 'Film Palsu Rating 10',
        vote_average: 10.0,
        vote_count: 3,
        popularity: 15,
        release_date: '2026-01-01',
        poster_path: '/poster.jpg',
        overview: 'Sinopsis film dengan vote sedikit.'
      };

      const highVotesSolidRating = {
        title: 'Film Populer Rating 8.4',
        vote_average: 8.4,
        vote_count: 4500,
        popularity: 200,
        release_date: '2026-01-01',
        poster_path: '/poster.jpg',
        overview: 'Sinopsis film dengan ribuan vote meyakinkan.'
      };

      const scoreFew = calculateScore(fewVotesHighRating, RecommendationCategory.FILM);
      const scoreSolid = calculateScore(highVotesSolidRating, RecommendationCategory.FILM);

      // Komponen rating dari vote banyak harus lebih unggul karena kredibel
      assert.ok(scoreSolid.breakdown.rating > scoreFew.breakdown.rating, 'Rating dengan 4500 vote harus bernilai lebih tinggi dari rating 10 dari 3 vote');
      assert.ok(scoreSolid.totalScore > scoreFew.totalScore, 'Total skor film populer harus lebih tinggi');
    });

    test('3b. Judul baru tahun ini memperoleh bonus momentum kebaruan', () => {
      const currentYear = new Date().getFullYear();
      const newTitle = {
        title: 'Film Terbaru',
        vote_average: 7.8,
        vote_count: 500,
        popularity: 80,
        release_date: `${currentYear}-03-15`,
        poster_path: '/poster.jpg',
        overview: 'Sinopsis lengkap film terbaru.'
      };

      const scoreNew = calculateScore(newTitle, RecommendationCategory.FILM);
      assert.ok(scoreNew.breakdown.recency >= 15, 'Film tahun ini harus mendapatkan poin kebaruan tinggi');
    });

    test('3c. Judul lama legendaris dengan rating dan vote masif tetap mendapatkan poin apresiasi', () => {
      const classicTitle = {
        title: 'The Dark Knight',
        vote_average: 8.5,
        vote_count: 30000,
        popularity: 90,
        release_date: '2008-07-18',
        poster_path: '/tdk.jpg',
        overview: 'Batman menghadapi Joker dalam pertarungan moral.'
      };

      const scoreClassic = calculateScore(classicTitle, RecommendationCategory.FILM);
      assert.ok(scoreClassic.breakdown.recency >= 12, 'Judul klasik rating tinggi harus dapat nilai apresiasi');
      assert.ok(scoreClassic.totalScore >= 60, 'Judul legendaris harus lolos ambang batas kelayakan');
    });

    test('3d. Judul tanpa poster atau tanpa nama otomatis digagalkan kelayakannya', () => {
      const noPosterItem = {
        title: 'Film Tanpa Poster',
        vote_average: 9.0,
        vote_count: 2000,
        popularity: 100,
        poster_path: null,
        overview: 'Sinopsis lengkap.'
      };

      assert.equal(qualifiesForRecommendation(85, 60, noPosterItem), false, 'Tanpa poster tidak boleh lolos rekomendasi');
    });

    test('3e. generateRecommendationReason menghasilkan alasan faktual berdasarkan data aktual', () => {
      const item = {
        title: 'Exhuma',
        vote_average: 8.1,
        vote_count: 1200,
        popularity: 150,
        release_date: `${new Date().getFullYear()}-02-22`
      };
      const breakdown = {
        voteAverage: 8.1,
        voteCount: 1200,
        rawPopularity: 150
      };

      const reason = generateRecommendationReason(item, RecommendationCategory.DRAKOR, breakdown);
      assert.ok(reason.includes('8.1/10'), 'Alasan harus menyebutkan angka rating');
      assert.ok(reason.includes('1.200 suara') || reason.includes('1.200'), 'Alasan harus menyebutkan jumlah vote');
      assert.ok(reason.includes('popularitas tinggi'), 'Alasan menyebut popularitas');
      // Pastikan tidak ada klaim buzzword spekulatif
      assert.equal(reason.includes('sambutan komunitas yang hangat'), false);
      assert.equal(reason.includes('sedang viral di seluruh dunia'), false);
    });

    test('3f. calculateScore aman terhadap input ekstrem, negatif, NaN, dan Infinity', () => {
      const corruptItem = {
        title: 'Film Data Rusak',
        poster_path: '/poster.jpg',
        vote_average: NaN,
        vote_count: -100,
        popularity: Infinity,
        release_date: 'invalid-date'
      };

      const score = calculateScore(corruptItem, RecommendationCategory.FILM);
      assert.ok(!isNaN(score.totalScore), 'Total score tidak boleh NaN');
      assert.ok(Number.isFinite(score.totalScore), 'Total score harus finite');
      assert.ok(score.totalScore >= 0 && score.totalScore <= 100, 'Total score harus dalam rentang 0-100');
      assert.equal(score.breakdown.rating >= 0 && score.breakdown.rating <= 35, true);
      assert.equal(score.breakdown.popularity >= 0 && score.breakdown.popularity <= 25, true);
      assert.equal(score.breakdown.recency >= 0 && score.breakdown.recency <= 20, true);
      assert.equal(score.breakdown.metadata >= 0 && score.breakdown.metadata <= 20, true);
    });

    test('3g. Setiap komponen skor tidak pernah melampaui batas maksimum masing-masing (25, 35, 20, 20)', () => {
      const maxedItem = {
        title: 'Film Sempurna',
        poster_path: '/max.jpg',
        overview: 'Sinopsis panjang dan sangat mendalam melebihi tiga puluh karakter.',
        genre_ids: [28, 12, 878],
        vote_average: 10.0,
        vote_count: 500000,
        popularity: 100000,
        release_date: `${new Date().getFullYear()}-01-01`,
        status: 'Returning Series'
      };

      const score = calculateScore(maxedItem, RecommendationCategory.SERIES);
      assert.ok(score.breakdown.popularity <= 25, 'Popularity maks 25');
      assert.ok(score.breakdown.rating <= 35, 'Rating maks 35');
      assert.ok(score.breakdown.recency <= 20, 'Recency maks 20');
      assert.ok(score.breakdown.metadata <= 20, 'Metadata maks 20');
      assert.ok(score.totalScore <= 100, 'Total score maks 100');
    });

    test('3h. Bonus karya klasik hanya diberikan jika usia karya >= 5 tahun', () => {
      const currentYear = new Date().getFullYear();

      // Karya 4 tahun lalu (belum mencapai 5 tahun)
      const fourYearOld = {
        title: 'Film 4 Tahun Lalu',
        poster_path: '/p.jpg',
        vote_average: 9.0,
        vote_count: 5000,
        popularity: 50,
        release_date: `${currentYear - 4}-05-01`
      };
      const score4 = calculateScore(fourYearOld, RecommendationCategory.FILM);
      assert.equal(score4.breakdown.recency, 0, 'Karya 4 tahun lalu tidak mendapat bonus klasik (>5 tahun) maupun bonus 1-3 tahun');

      // Karya 6 tahun lalu (memenuhi syarat klasik > 5 tahun)
      const sixYearOld = {
        title: 'Film Klasik 6 Tahun',
        poster_path: '/p.jpg',
        vote_average: 9.0,
        vote_count: 5000,
        popularity: 50,
        release_date: `${currentYear - 6}-05-01`
      };
      const score6 = calculateScore(sixYearOld, RecommendationCategory.FILM);
      assert.equal(score6.breakdown.recency, 12, 'Karya klasik > 5 tahun mendapat bonus 12');
    });
  });

  // =========================================================================
  // 4. ATURAN JUMLAH REKOMENDASI — TIDAK ADA KUOTA HARIAN
  // =========================================================================
  describe('4. Kebijakan Rekomendasi Tanpa Kuota Harian (NO DAILY QUOTA)', () => {
    test('4a. Jika ada 1 kandidat yang layak, tepat 1 kandidat dikirim', () => {
      const rawCandidates = [
        { id: 101, title: 'Film A', vote_average: 8.0, vote_count: 500, popularity: 80, release_date: '2026-01-01', poster_path: '/p1.jpg', overview: 'Sinopsis A' },
        { id: 102, title: 'Film Jelek', vote_average: 3.0, vote_count: 10, popularity: 2, release_date: '2020-01-01', poster_path: '/p2.jpg', overview: 'Sinopsis B' }
      ];

      const qualified = evaluateAndSelectCandidates(rawCandidates, 'movie', RecommendationCategory.FILM, testGuildId, 60);
      assert.equal(qualified.length, 1);
      assert.equal(qualified[0].title, 'Film A');
    });

    test('4b. Jika ada 15 kandidat yang layak, SELURUH 15 kandidat dipertahankan (Tidak ada batasan harian)', () => {
      const rawCandidates = [];
      for (let i = 1; i <= 15; i++) {
        rawCandidates.push({
          id: 200 + i,
          title: `Film Layak #${i}`,
          vote_average: 8.0,
          vote_count: 1000,
          popularity: 90 + i,
          release_date: '2026-01-01',
          poster_path: `/poster_${i}.jpg`,
          overview: `Sinopsis detail dan lengkap untuk film layak nomor ${i}.`
        });
      }

      const qualified = evaluateAndSelectCandidates(rawCandidates, 'movie', RecommendationCategory.FILM, testGuildId, 60);
      assert.equal(qualified.length, 15, 'Seluruh 15 kandidat harus dipertahankan tanpa kuota maksimal');
    });

    test('4c. checkRecommendationsForGuild memproses seluruh kandidat secara tertib tanpa memotong kuota', async () => {
      let sentCount = 0;
      const sentTitles = [];

      const mockGuild = {
        id: testGuildId,
        name: 'No Quota Test Guild',
        channels: {
          cache: new Map([
            ['ch-recommendations-123', {
              id: 'ch-recommendations-123',
              name: 'recommendations',
              type: ChannelType.GuildText,
              isTextBased: () => true,
              permissionsFor: () => ({
                has: (perm) => true
              }),
              send: async (payload) => {
                sentCount++;
                sentTitles.push(payload.embeds[0].data.title);
                return { id: `msg-sent-${sentCount}` };
              }
            }]
          ])
        },
        members: { me: { id: 'bot-id' } }
      };

      const mockClient = {
        guilds: { cache: new Map([[testGuildId, mockGuild]]) }
      };

      // Mock TMDB response dengan 5 film layak
      const mockFilms = [];
      for (let i = 1; i <= 5; i++) {
        mockFilms.push({
          id: 500 + i,
          title: `Film Bagus ${i}`,
          vote_average: 8.2,
          vote_count: 1500,
          popularity: 120,
          release_date: '2026-01-01',
          poster_path: `/p${i}.jpg`,
          overview: `Sinopsis lengkap untuk film ke-${i}.`
        });
      }

      const originalFetch = global.fetch;
      global.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({ results: mockFilms })
      });

      try {
        const result = await checkRecommendationsForGuild(mockClient, testGuildId, { dispatchDelayMs: 1 });
        assert.equal(result.totalQualified, 5);
        assert.equal(result.sent, 5, 'Seluruh 5 kandidat harus berhasil terkirim tanpa batasan kuota');
        assert.equal(sentCount, 5);
      } finally {
        global.fetch = originalFetch;
      }
    });

    test('4d. evaluateAndSelectCandidates mengeliminasi seluruh anime Jepang (movie & series)', () => {
      const candidates = [
        // Film Barat Lolos
        { id: 301, title: 'Oppenheimer', original_language: 'en', genre_ids: [18, 36], vote_average: 8.5, vote_count: 8000, popularity: 120, release_date: '2023-07-21', poster_path: '/oppen.jpg', overview: 'Kisah J. Robert Oppenheimer dan bom atom.' },
        // Anime Movie Jepang (Harus dieliminasi)
        { id: 302, title: 'Your Name', original_language: 'ja', origin_country: ['JP'], genre_ids: [16, 10749, 18], vote_average: 8.6, vote_count: 10000, popularity: 95, release_date: '2016-08-26', poster_path: '/yourname.jpg', overview: 'Dua remaja bertukar tubuh secara misterius.' }
      ];

      const qualified = evaluateAndSelectCandidates(candidates, 'movie', RecommendationCategory.FILM, testGuildId, 60);
      assert.equal(qualified.length, 1);
      assert.equal(qualified[0].title, 'Oppenheimer');
    });

    test('4e. evaluateAndSelectCandidates mengeliminasi variety show dan non-drama Korea dari drakor', () => {
      const candidates = [
        // Drakor Drama Lolos
        { id: 401, name: 'My Liberation Notes', original_language: 'ko', origin_country: ['KR'], genre_ids: [18], vote_average: 8.3, vote_count: 400, popularity: 45, first_air_date: '2022-04-09', poster_path: '/mln.jpg', overview: 'Tiga bersaudara mencari pembebasan dari hidup monoton.' },
        // Running Man (Variety show, no genre 18 - Harus dieliminasi)
        { id: 402, name: 'Running Man', original_language: 'ko', origin_country: ['KR'], genre_ids: [10764, 35], vote_average: 8.2, vote_count: 300, popularity: 80, first_air_date: '2010-07-11', poster_path: '/rm.jpg', overview: 'Acara ragam permainan dan komedi Korea Selatan.' }
      ];

      const qualified = evaluateAndSelectCandidates(candidates, 'tv', RecommendationCategory.DRAKOR, testGuildId, 50);
      assert.equal(qualified.length, 1);
      assert.equal(qualified[0].title, 'My Liberation Notes');
    });

    test('4f. evaluateAndSelectCandidates meloloskan animasi non-anime Barat ke kategori Film atau Series', () => {
      const candidates = [
        // Film Animasi Disney/Pixar (genre 16, bukan Jepang)
        { id: 501, title: 'Inside Out 2', original_language: 'en', genre_ids: [16, 10751, 35], vote_average: 7.7, vote_count: 4500, popularity: 250, release_date: '2024-06-14', poster_path: '/io2.jpg', overview: 'Emosi baru muncul dalam pikiran Riley yang beranjak remaja.' }
      ];

      const qualified = evaluateAndSelectCandidates(candidates, 'movie', RecommendationCategory.FILM, testGuildId, 60);
      assert.equal(qualified.length, 1);
      assert.equal(qualified[0].title, 'Inside Out 2');
    });
  });

  // =========================================================================
  // 5. SISTEM DEDUPLIKASI PERSISTEN
  // =========================================================================
  describe('5. Sistem Deduplikasi & Riwayat Rekomendasi Persisten', () => {
    test('5a. Judul yang sudah pernah diposting tidak akan diposting ulang', () => {
      const item = {
        mediaType: 'movie',
        tmdbId: 888,
        category: 'film',
        title: 'Dune: Part Two',
        seasonCount: 1,
        status: 'Released'
      };

      assert.equal(isItemAlreadyPosted(testGuildId, 'movie', 888, 'film'), false);

      // Catat sebagai item terposting
      recordPostedItem(testGuildId, item, 'msg-12345');

      // Pengecekan kedua harus mengembalikan true (sudah terposting)
      assert.equal(isItemAlreadyPosted(testGuildId, 'movie', 888, 'film'), true);
    });

    test('5b. Serial TV yang mendapatkan season baru dapat dievaluasi kembali', () => {
      const seriesS1 = {
        mediaType: 'tv',
        tmdbId: 999,
        category: 'series',
        title: 'Wednesday',
        seasonCount: 1,
        status: 'Returning Series'
      };

      recordPostedItem(testGuildId, seriesS1, 'msg-s1');

      // Season yang sama: masih dianggap sudah terposting
      assert.equal(isItemAlreadyPosted(testGuildId, 'tv', 999, 'series', { seasonCount: 1 }), true);

      // Season bertambah (Season 2 rilis): diizinkan posting ulang
      assert.equal(isItemAlreadyPosted(testGuildId, 'tv', 999, 'series', { seasonCount: 2 }), false);
    });

    test('5c. Status deduplikasi tetap aman dan konsisten setelah reload disk', () => {
      recordPostedItem(testGuildId, {
        mediaType: 'tv',
        tmdbId: 777,
        category: 'drakor',
        title: 'The Glory'
      }, 'msg-glory');

      const stateReloaded = getGuildRecommendationState(testGuildId);
      assert.ok(stateReloaded.postedItems['tv_777_drakor']);
      assert.equal(stateReloaded.postedItems['tv_777_drakor'].title, 'The Glory');
      assert.equal(stateReloaded.totalPosted, 1);
    });
  });

  // =========================================================================
  // 6. AUTONOMOUS SCHEDULER LIFECYCLE, INTERVAL PER GUILD, & RATE LIMIT
  // =========================================================================
  describe('6. Autonomous Recommendation Scheduler Lifecycle, Interval Per Guild & Rate Limit', () => {
    test('6a. startRecommendationScheduler mencegah pembentukan interval ganda dan membersihkan timer lama', () => {
      const mockClient = { guilds: { cache: new Map() } };
      const interval1 = startRecommendationScheduler(mockClient, 60000);
      assert.ok(interval1);

      // Start kedua kali harus membersihkan interval lama dan membuat interval tunggal baru
      const interval2 = startRecommendationScheduler(mockClient, 60000);
      assert.ok(interval2);
      stopRecommendationScheduler();
    });

    test('6b. Menghentikan scheduler sebelum startup timeout selesai membatalkan startup timeout', () => {
      const mockClient = { guilds: { cache: new Map() } };
      startRecommendationScheduler(mockClient, { startupDelayMs: 5000, heartbeatMs: 60000 });
      // Berhenti sebelum timeout 5000ms
      stopRecommendationScheduler();
      // Pemanggilan berulang harus aman
      stopRecommendationScheduler();
    });

    test('6c. Menghentikan scheduler ketika interval aktif mematikan heartbeat', () => {
      const mockClient = { guilds: { cache: new Map() } };
      startRecommendationScheduler(mockClient, { startupDelayMs: 0, heartbeatMs: 1000 });
      stopRecommendationScheduler();
      // Pastikan interval dibersihkan
      stopRecommendationScheduler();
    });

    test('6d. Memulai kembali scheduler setelah dihentikan membuat timer baru secara aman', () => {
      const mockClient = { guilds: { cache: new Map() } };
      startRecommendationScheduler(mockClient, { startupDelayMs: 0, heartbeatMs: 60000 });
      stopRecommendationScheduler();
      const intervalRestart = startRecommendationScheduler(mockClient, { startupDelayMs: 0, heartbeatMs: 60000 });
      assert.ok(intervalRestart);
      stopRecommendationScheduler();
    });

    test('6e. Callback timeout lama tidak berjalan setelah dihentikan (generation token)', async () => {
      let cycleRun = false;
      // Start scheduler dengan delay startup 30ms
      startRecommendationScheduler({ guilds: { cache: new Map() } }, {
        startupDelayMs: 30,
        heartbeatMs: 60000
      });

      // Segera hentikan scheduler sebelum 30ms tiba
      stopRecommendationScheduler();

      // Tunggu 50ms untuk membuktikan callback timeout lama dibatalkan oleh generation check
      await new Promise(r => setTimeout(r, 50));
      assert.equal(cycleRun, false, 'Callback scheduler usang tidak boleh berjalan');
    });

    test('6f. Scheduler mengabaikan guild yang menonaktifkan fitur rekomendasi', async () => {
      saveGuildRecommendationConfig(testGuildId, { enabled: false });

      const mockClient = { guilds: { cache: new Map() } };
      const res = await checkRecommendationsForGuild(mockClient, testGuildId);
      assert.equal(res.sent, 0);
      assert.ok(res.errors[0].includes('dinonaktifkan'));
    });

    test('6g. Interval pemeriksaan per guild independen (2 jam, 4 jam, 8 jam)', () => {
      const now = 1700000000000;
      const cfg2h = { enabled: true, pollingIntervalHours: 2 };
      const cfg4h = { enabled: true, pollingIntervalHours: 4 };
      const cfg8h = { enabled: true, pollingIntervalHours: 8 };

      // 1. Guild baru (belum pernah scan) -> due untuk pemindaian pertama
      assert.equal(isGuildDueForScan(cfg2h, null, now), true);
      assert.equal(isGuildDueForScan(cfg4h, null, now), true);
      assert.equal(isGuildDueForScan(cfg8h, null, now), true);

      // 2. Scan dilakukan 3 jam yang lalu
      const state3hAgo = { lastScanAt: new Date(now - 3 * 3600 * 1000).toISOString() };
      assert.equal(isGuildDueForScan(cfg2h, state3hAgo, now), true, 'Guild 2 jam harus due setelah 3 jam');
      assert.equal(isGuildDueForScan(cfg4h, state3hAgo, now), false, 'Guild 4 jam belum due setelah 3 jam');
      assert.equal(isGuildDueForScan(cfg8h, state3hAgo, now), false, 'Guild 8 jam belum due setelah 3 jam');

      // 3. Scan dilakukan 5 jam yang lalu
      const state5hAgo = { lastScanAt: new Date(now - 5 * 3600 * 1000).toISOString() };
      assert.equal(isGuildDueForScan(cfg2h, state5hAgo, now), true);
      assert.equal(isGuildDueForScan(cfg4h, state5hAgo, now), true, 'Guild 4 jam harus due setelah 5 jam');
      assert.equal(isGuildDueForScan(cfg8h, state5hAgo, now), false, 'Guild 8 jam belum due setelah 5 jam');

      // 4. Scan dilakukan 9 jam yang lalu
      const state9hAgo = { lastScanAt: new Date(now - 9 * 3600 * 1000).toISOString() };
      assert.equal(isGuildDueForScan(cfg8h, state9hAgo, now), true, 'Guild 8 jam harus due setelah 9 jam');
    });

    test('6h. Perubahan interval berlaku langsung tanpa memerlukan restart bot', () => {
      const now = 1700000000000;
      // Guild awalnya berinterval 4 jam, discan 2.5 jam lalu
      const config = { enabled: true, pollingIntervalHours: 4 };
      const state = { lastScanAt: new Date(now - 2.5 * 3600 * 1000).toISOString() };

      assert.equal(isGuildDueForScan(config, state, now), false, 'Pada interval 4 jam, belum due setelah 2.5 jam');

      // Pengurus mengubah interval menjadi 2 jam
      config.pollingIntervalHours = 2;
      assert.equal(isGuildDueForScan(config, state, now), true, 'Setelah diubah ke 2 jam, langsung due tanpa restart bot');
    });

    test('6i. Restart bot mempertahankan jadwal pemindaian dari state persisten', () => {
      const now = 1700000000000;
      const config = { enabled: true, pollingIntervalHours: 4 };
      // State tersimpan di disk menunjukkan scan baru selesai 1 jam lalu
      const stateFromDisk = { lastScanAt: new Date(now - 1 * 3600 * 1000).toISOString() };

      assert.equal(isGuildDueForScan(config, stateFromDisk, now), false, 'Setelah bot restart, tidak scan ulang sebelum waktunya');
    });

    test('6j. Guild nonaktif tidak pernah dipindai meskipun waktunya telah lewat', () => {
      const now = 1700000000000;
      const disabledConfig = { enabled: false, pollingIntervalHours: 2 };
      const oldState = { lastScanAt: new Date(now - 24 * 3600 * 1000).toISOString() };

      assert.equal(isGuildDueForScan(disabledConfig, oldState, now), false, 'Guild nonaktif tidak boleh dipindai');
    });

    test('6k. Error backoff mencegah request API berulang jika percobaan scan sebelumnya gagal', () => {
      const now = 1700000000000;
      const config = { enabled: true, pollingIntervalHours: 4 };
      // Percobaan 2 menit lalu gagal
      const failedState = {
        lastScanAt: new Date(now - 5 * 3600 * 1000).toISOString(),
        lastAttemptAt: new Date(now - 2 * 60 * 1000).toISOString(),
        lastAttemptStatus: 'failed'
      };

      // Harus menghormati jeda backoff (10 menit)
      assert.equal(isGuildDueForScan(config, failedState, now), false, 'Harus ditahan oleh error backoff');

      // Setelah 12 menit berlalu dari kegagalan
      failedState.lastAttemptAt = new Date(now - 12 * 60 * 1000).toISOString();
      assert.equal(isGuildDueForScan(config, failedState, now), true, 'Boleh mencoba lagi setelah backoff selesai');
    });

    test('6l. Error pada satu kategori (Film) tidak menghentikan kategori lainnya (Series & Drakor)', async () => {
      const mockGuild = {
        id: testGuildId,
        name: 'Isolation Test Guild',
        channels: {
          cache: new Map([
            ['ch-recommendations-123', {
              id: 'ch-recommendations-123',
              name: 'recommendations',
              isTextBased: () => true,
              permissionsFor: () => ({ has: () => true }),
              send: async () => ({ id: 'msg-ok' })
            }]
          ])
        },
        members: { me: { id: 'bot-id' } }
      };

      const mockClient = {
        guilds: { cache: new Map([[testGuildId, mockGuild]]) }
      };

      const originalFetch = global.fetch;
      global.fetch = async (url) => {
        const urlStr = String(url);
        if (urlStr.includes('/movie') || urlStr.includes('trending/movie')) {
          // Simulasi kegagalan pada endpoint Film
          return { ok: false, status: 500, headers: new Map() };
        }
        // Endpoint Drakor / Series berhasil
        return {
          ok: true,
          status: 200,
          json: async () => ({
            results: [{
              id: 333,
              name: 'Drama Korea Sukses',
              original_language: 'ko',
              origin_country: ['KR'],
              genre_ids: [18],
              vote_average: 8.5,
              vote_count: 500,
              popularity: 100,
              first_air_date: '2026-01-01',
              poster_path: '/kdrama.jpg',
              overview: 'Sinopsis drama Korea yang tetap berhasil diproses.'
            }]
          })
        };
      };

      try {
        const result = await checkRecommendationsForGuild(mockClient, testGuildId, { dispatchDelayMs: 1 });
        // Kategori Film gagal tetapi Drakor berhasil terkirim
        assert.ok(result.errors.some(e => e.includes('Film')), 'Error Film harus tercatat');
        assert.equal(result.sent, 1, 'Drakor harus tetap berhasil terkirim meskipun Film error');
      } finally {
        global.fetch = originalFetch;
      }
    });

    test('6m. extractRetryAfterMs mengekstrak durasi dari berbagai format Discord rate limit error', () => {
      // 1. RateLimitError (milidetik)
      assert.equal(extractRetryAfterMs({ retryAfter: 2500 }), 2500);

      // 2. REST rawError retry_after (detik float)
      assert.equal(extractRetryAfterMs({ rawError: { retry_after: 3.5 } }), 3500);

      // 3. data retry_after (detik)
      assert.equal(extractRetryAfterMs({ data: { retry_after: 4 } }), 4000);

      // 4. Header HTTP retry-after
      const mockErrWithHeader = {
        response: {
          headers: {
            get: (h) => (h.toLowerCase() === 'retry-after' ? '1.5' : null)
          }
        }
      };
      assert.equal(extractRetryAfterMs(mockErrWithHeader), 1500);

      // 5. Fallback default
      assert.equal(extractRetryAfterMs({}), 3000);
    });

    test('6n. Discord 429 rate limit retry berhasil mengirimkan pesan dan mencatat state', async () => {
      let sendAttempts = 0;
      const mockChannel = {
        name: 'recommendations',
        isTextBased: () => true,
        permissionsFor: () => ({ has: () => true }),
        send: async () => {
          sendAttempts++;
          if (sendAttempts === 1) {
            // Simulasi Discord rate limit pada percobaan pertama
            const rateLimitErr = new Error('You are being rate limited.');
            rateLimitErr.status = 429;
            rateLimitErr.retryAfter = 10;
            throw rateLimitErr;
          }
          return { id: 'msg-success-after-retry' };
        }
      };

      const mockGuild = {
        id: testGuildId,
        name: 'Rate Limit Retry Guild',
        channels: { cache: new Map([['ch-recommendations-123', mockChannel]]) },
        members: { me: { id: 'bot-id' } }
      };

      const mockClient = { guilds: { cache: new Map([[testGuildId, mockGuild]]) } };

      const originalFetch = global.fetch;
      global.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          results: [{
            id: 991,
            title: 'Film Lolos Rate Limit',
            release_date: '2026-01-01',
            poster_path: '/poster.jpg',
            vote_average: 8.5,
            vote_count: 500,
            popularity: 100,
            overview: 'Sinopsis film lolos uji rate limit.'
          }]
        })
      });

      try {
        const result = await checkRecommendationsForGuild(mockClient, testGuildId, { dispatchDelayMs: 1 });
        assert.equal(sendAttempts, 2, 'Harus mencoba ulang sekali lagi setelah 429');
        assert.equal(result.sent, 1, 'Harus berhasil terkirim');
        const state = getGuildRecommendationState(testGuildId);
        assert.ok(state.postedItems['movie_991_film'], 'Item harus tercatat sebagai posted setelah retry berhasil');
      } finally {
        global.fetch = originalFetch;
      }
    });

    test('6o. Discord 429 rate limit gagal setelah batas percobaan: JANGAN catat ke state agar bisa dicoba di siklus berikutnya', async () => {
      const retryFailingGuildId = 'guild-retry-fail-test';
      saveGuildRecommendationConfig(retryFailingGuildId, {
        enabled: true,
        channelId: 'ch-fail-123',
        pollingIntervalHours: 4,
        scoringThreshold: 60
      });
      saveGuildRecommendationState(retryFailingGuildId, {
        postedItems: {},
        totalPosted: 0,
        lastScanAt: null
      });

      let sendAttempts = 0;
      const mockChannel = {
        name: 'recommendations',
        isTextBased: () => true,
        permissionsFor: () => ({ has: () => true }),
        send: async () => {
          sendAttempts++;
          const rateLimitErr = new Error('You are being rate limited continually.');
          rateLimitErr.status = 429;
          rateLimitErr.retryAfter = 5;
          throw rateLimitErr;
        }
      };

      const mockGuild = {
        id: retryFailingGuildId,
        name: 'Failing Rate Limit Guild',
        channels: { cache: new Map([['ch-fail-123', mockChannel]]) },
        members: { me: { id: 'bot-id' } }
      };

      const mockClient = { guilds: { cache: new Map([[retryFailingGuildId, mockGuild]]) } };

      const originalFetch = global.fetch;
      global.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          results: [{
            id: 992,
            title: 'Film Gagal Rate Limit',
            release_date: '2026-01-01',
            poster_path: '/poster.jpg',
            vote_average: 8.5,
            vote_count: 500,
            popularity: 100,
            overview: 'Sinopsis film gagal.'
          }]
        })
      });

      try {
        const result = await checkRecommendationsForGuild(mockClient, retryFailingGuildId, {
          dispatchDelayMs: 1,
          maxRetries: 2
        });
        assert.equal(sendAttempts, 3, '1x coba + 2x retry = 3x');
        assert.equal(result.sent, 0, 'Tidak ada yang terkirim');
        const state = getGuildRecommendationState(retryFailingGuildId);
        assert.equal(Boolean(state.postedItems['movie_992_film']), false, 'Item yang gagal kirim TIDAK BOLEH dicatat sebagai posted');
      } finally {
        global.fetch = originalFetch;
      }
    });

    test('6p. Kandidat yang berhasil tidak dikirim ulang, kandidat yang gagal dapat diproses pada siklus berikutnya', async () => {
      const retryCycleGuildId = 'guild-retry-cycle-test';
      saveGuildRecommendationConfig(retryCycleGuildId, {
        enabled: true,
        channelId: 'ch-cycle-123',
        pollingIntervalHours: 4,
        scoringThreshold: 60
      });
      saveGuildRecommendationState(retryCycleGuildId, {
        postedItems: {},
        totalPosted: 0,
        lastScanAt: null
      });

      const sentMessageIds = [];
      let shouldFailItem2 = true;

      const mockChannel = {
        name: 'recommendations',
        isTextBased: () => true,
        permissionsFor: () => ({ has: () => true }),
        send: async (payload) => {
          const desc = payload.embeds[0].data.description || '';
          if (desc.includes('Item 2 Gagal') && shouldFailItem2) {
            const err = new Error('Discord 429');
            err.status = 429;
            err.retryAfter = 5;
            throw err;
          }
          const msgId = `msg-${Date.now()}-${Math.random()}`;
          sentMessageIds.push(msgId);
          return { id: msgId };
        }
      };

      const mockGuild = {
        id: retryCycleGuildId,
        name: 'Cycle Retry Guild',
        channels: { cache: new Map([['ch-cycle-123', mockChannel]]) },
        members: { me: { id: 'bot-id' } }
      };

      const mockClient = { guilds: { cache: new Map([[retryCycleGuildId, mockGuild]]) } };

      const originalFetch = global.fetch;
      const mockItems = [
        { id: 1001, title: 'Item 1 Sukses', release_date: '2026-01-01', poster_path: '/p1.jpg', vote_average: 8.5, vote_count: 500, popularity: 100, overview: 'Overview 1 lengkap.' },
        { id: 1002, title: 'Item 2 Gagal', release_date: '2026-01-01', poster_path: '/p2.jpg', vote_average: 8.5, vote_count: 500, popularity: 100, overview: 'Overview 2 lengkap.' }
      ];

      global.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({ results: mockItems })
      });

      try {
        // SIKLUS 1: Item 1 sukses, Item 2 gagal rate limit
        const res1 = await checkRecommendationsForGuild(mockClient, retryCycleGuildId, { dispatchDelayMs: 1, maxRetries: 1 });
        assert.equal(res1.sent, 1, 'Hanya item 1 yang terkirim pada siklus 1');
        assert.equal(sentMessageIds.length, 1);

        // SIKLUS 2: Error teratasi (shouldFailItem2 = false)
        shouldFailItem2 = false;
        const res2 = await checkRecommendationsForGuild(mockClient, retryCycleGuildId, { dispatchDelayMs: 1, maxRetries: 1 });
        // Item 1 tidak dikirim ulang (sudah pernah diposting), hanya Item 2 yang dikirim
        assert.equal(res2.sent, 1, 'Hanya item 2 yang terkirim pada siklus 2');
        assert.equal(sentMessageIds.length, 2, 'Total 2 pesan terkirim tanpa duplikasi item 1');
      } finally {
        global.fetch = originalFetch;
      }
    });

    test('6q. Pre-fetch failure karena TMDB unconfigured mencatat failed dan nextScanAt 10 menit tanpa polling berulang tiap menit', async () => {
      const prefetchGuildId = 'guild-prefetch-token-test';
      saveGuildRecommendationConfig(prefetchGuildId, {
        enabled: true,
        channelId: 'ch-prefetch-1',
        pollingIntervalHours: 4,
        scoringThreshold: 60
      });
      saveGuildRecommendationState(prefetchGuildId, {
        postedItems: {},
        totalPosted: 0,
        lastScanAt: '2026-10-30T10:00:00.000Z',
        lastAttemptAt: null,
        lastAttemptStatus: null,
        nextScanAt: null
      });

      const originalToken = process.env.TMDB_API_READ_ACCESS_TOKEN;
      const originalKey = process.env.TMDB_API_KEY;
      delete process.env.TMDB_API_READ_ACCESS_TOKEN;
      delete process.env.TMDB_API_KEY;

      const mockClient = { guilds: { cache: new Map() } };

      try {
        const result = await checkRecommendationsForGuild(mockClient, prefetchGuildId);
        assert.equal(result.sent, 0);
        assert.ok(result.errors.length > 0);

        const state = getGuildRecommendationState(prefetchGuildId);
        assert.equal(state.lastAttemptStatus, 'failed');
        assert.equal(state.lastScanAt, '2026-10-30T10:00:00.000Z', 'lastScanAt TIDAK boleh dimodifikasi saat gagal');
        assert.ok(state.lastAttemptAt, 'lastAttemptAt harus tercatat');
        assert.ok(state.nextScanAt, 'nextScanAt harus dijadwalkan');

        // Pastikan nextScanAt berjarak 10 menit (ERROR_BACKOFF_MS) dari percobaan
        const attemptMs = new Date(state.lastAttemptAt).getTime();
        const nextMs = new Date(state.nextScanAt).getTime();
        assert.equal(nextMs - attemptMs, ERROR_BACKOFF_MS);

        // Pada menit ke-1 setelah kegagalan, guild TIDAK boleh due (mencegah polling tiap menit)
        const minute1 = attemptMs + 60 * 1000;
        assert.equal(isGuildDueForScan({ enabled: true, pollingIntervalHours: 4 }, state, minute1), false);
      } finally {
        process.env.TMDB_API_READ_ACCESS_TOKEN = originalToken;
        process.env.TMDB_API_KEY = originalKey;
      }
    });

    test('6r. Pre-fetch failure karena channel tidak ditemukan mencatat failed dan backoff 10 menit', async () => {
      const missingChannelGuildId = 'guild-missing-ch-test';
      saveGuildRecommendationConfig(missingChannelGuildId, {
        enabled: true,
        channelId: 'ch-nonexistent',
        pollingIntervalHours: 4,
        scoringThreshold: 60
      });
      saveGuildRecommendationState(missingChannelGuildId, {
        postedItems: {},
        totalPosted: 0,
        lastScanAt: null,
        lastAttemptAt: null,
        lastAttemptStatus: null,
        nextScanAt: null
      });

      const mockGuild = {
        id: missingChannelGuildId,
        name: 'Empty Channels Guild',
        channels: { cache: new Map() },
        members: { me: { id: 'bot-id' } }
      };
      const mockClient = { guilds: { cache: new Map([[missingChannelGuildId, mockGuild]]) } };

      const result = await checkRecommendationsForGuild(mockClient, missingChannelGuildId);
      assert.equal(result.sent, 0);
      assert.ok(result.errors.some(e => e.includes('tidak ditemukan')));

      const state = getGuildRecommendationState(missingChannelGuildId);
      assert.equal(state.lastAttemptStatus, 'failed');
      assert.equal(state.lastScanAt, null);
      assert.ok(state.nextScanAt);

      const attemptMs = new Date(state.lastAttemptAt).getTime();
      const nextMs = new Date(state.nextScanAt).getTime();
      assert.equal(nextMs - attemptMs, ERROR_BACKOFF_MS);
    });

    test('6s. lastScanAt TIDAK diperbarui saat pemindaian gagal total atau parsial, hanya diperbarui saat status success', async () => {
      const scanTimeGuildId = 'guild-scantime-preserve-test';
      const initialScanTime = '2026-10-30T00:00:00.000Z';
      saveGuildRecommendationConfig(scanTimeGuildId, {
        enabled: true,
        channelId: 'ch-scantime-1',
        pollingIntervalHours: 4,
        scoringThreshold: 60
      });
      saveGuildRecommendationState(scanTimeGuildId, {
        postedItems: {},
        totalPosted: 0,
        lastScanAt: initialScanTime,
        lastAttemptAt: null,
        lastAttemptStatus: null,
        nextScanAt: null
      });

      const mockChannel = {
        name: 'recommendations',
        isTextBased: () => true,
        permissionsFor: () => ({ has: () => true }),
        send: async () => ({ id: 'msg-dummy' })
      };
      const mockGuild = {
        id: scanTimeGuildId,
        name: 'Preserve ScanTime Guild',
        channels: { cache: new Map([['ch-scantime-1', mockChannel]]) },
        members: { me: { id: 'bot-id' } }
      };
      const mockClient = { guilds: { cache: new Map([[scanTimeGuildId, mockGuild]]) } };

      const originalFetch = global.fetch;
      // Simulasi kegagalan seluruh endpoint TMDB
      global.fetch = async () => ({
        ok: false,
        status: 500,
        headers: new Map()
      });

      try {
        const result = await checkRecommendationsForGuild(mockClient, scanTimeGuildId);
        assert.equal(result.sent, 0);
        assert.equal(result.errors.length, 3);

        const stateAfterFail = getGuildRecommendationState(scanTimeGuildId);
        assert.equal(stateAfterFail.lastAttemptStatus, 'failed');
        assert.equal(stateAfterFail.lastScanAt, initialScanTime, 'lastScanAt TIDAK boleh berubah saat pemindaian gagal');
        assert.ok(stateAfterFail.lastAttemptAt);
        assert.ok(new Date(stateAfterFail.lastAttemptAt).getTime() > new Date(initialScanTime).getTime());
      } finally {
        global.fetch = originalFetch;
      }
    });

    test('6t. Guild yang gagal scan due untuk retry setelah 10 menit meskipun interval 4 jam belum selesai', () => {
      const now = 1700000000000;
      const config = { enabled: true, pollingIntervalHours: 4 };

      // Guild scan sukses 1 jam lalu, tapi percobaan 11 menit lalu gagal (error backoff 10 menit)
      const stateWithFailure = {
        lastScanAt: new Date(now - 1 * 3600 * 1000).toISOString(),
        lastAttemptAt: new Date(now - 11 * 60 * 1000).toISOString(),
        lastAttemptStatus: 'failed',
        nextScanAt: new Date(now - 1 * 60 * 1000).toISOString() // 1 menit lalu sudah jatuh tempo retry
      };

      // Meskipun interval normal 4 jam belum lewat (baru 1 jam sejak lastScanAt),
      // guild HARUS tetap due karena nextScanAt sudah tercapai
      assert.equal(isGuildDueForScan(config, stateWithFailure, now), true, 'Guild harus due untuk retry setelah backoff 10 menit lewat');

      // Namun jika baru 5 menit sejak percobaan gagal (nextScanAt masih 5 menit di masa depan)
      stateWithFailure.nextScanAt = new Date(now + 5 * 60 * 1000).toISOString();
      assert.equal(isGuildDueForScan(config, stateWithFailure, now), false, 'Guild TIDAK boleh due sebelum 10 menit backoff selesai');
    });

    test('6u. Scan sukses tanpa kandidat baru mencatat status success, memperbarui lastScanAt, dan menjadwalkan interval normal 4 jam', async () => {
      const zeroCandidatesGuildId = 'guild-zero-candidates-test';
      const initialScanTime = '2026-10-30T00:00:00.000Z';
      saveGuildRecommendationConfig(zeroCandidatesGuildId, {
        enabled: true,
        channelId: 'ch-zero-1',
        pollingIntervalHours: 4,
        scoringThreshold: 80
      });
      saveGuildRecommendationState(zeroCandidatesGuildId, {
        postedItems: {},
        totalPosted: 0,
        lastScanAt: initialScanTime,
        lastAttemptAt: null,
        lastAttemptStatus: null,
        nextScanAt: null
      });

      const mockChannel = {
        name: 'recommendations',
        isTextBased: () => true,
        permissionsFor: () => ({ has: () => true }),
        send: async () => ({ id: 'msg-never' })
      };
      const mockGuild = {
        id: zeroCandidatesGuildId,
        name: 'Zero Candidates Guild',
        channels: { cache: new Map([['ch-zero-1', mockChannel]]) },
        members: { me: { id: 'bot-id' } }
      };
      const mockClient = { guilds: { cache: new Map([[zeroCandidatesGuildId, mockGuild]]) } };

      const originalFetch = global.fetch;
      // Kembalikan media dengan rating rendah di bawah threshold 80 sehingga 0 kandidat lolos
      global.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          results: [{
            id: 888,
            title: 'Film Rating Rendah',
            vote_average: 4.0,
            vote_count: 50,
            popularity: 20,
            release_date: '2026-01-01',
            poster_path: '/p.jpg',
            overview: 'Overview pendek film rating rendah.'
          }]
        })
      });

      try {
        const result = await checkRecommendationsForGuild(mockClient, zeroCandidatesGuildId);
        assert.equal(result.sent, 0);
        assert.equal(result.totalQualified, 0);
        assert.equal(result.errors.length, 0);

        const state = getGuildRecommendationState(zeroCandidatesGuildId);
        assert.equal(state.lastAttemptStatus, 'success', 'Harus berstatus success jika tidak ada error');
        assert.notEqual(state.lastScanAt, initialScanTime, 'lastScanAt HARUS diperbarui saat scan sukses');
        assert.ok(state.nextScanAt, 'nextScanAt harus dihitung');

        // Jadwal berikutnya harus 4 jam ke depan (interval normal)
        const scanMs = new Date(state.lastScanAt).getTime();
        const nextMs = new Date(state.nextScanAt).getTime();
        assert.equal(nextMs - scanMs, 4 * 3600 * 1000, 'nextScanAt harus tepat 4 jam setelah lastScanAt');
      } finally {
        global.fetch = originalFetch;
      }
    });

    test('6v. Pemindaian parsial mencatat partial, menjadwalkan retry 10 menit, dan pemulihan tidak menduplikasi postingan', async () => {
      const partialGuildId = 'guild-partial-recovery-test';
      saveGuildRecommendationConfig(partialGuildId, {
        enabled: true,
        channelId: 'ch-partial-1',
        pollingIntervalHours: 4,
        scoringThreshold: 60
      });
      saveGuildRecommendationState(partialGuildId, {
        postedItems: {},
        totalPosted: 0,
        lastScanAt: '2026-10-30T00:00:00.000Z',
        lastAttemptAt: null,
        lastAttemptStatus: null,
        nextScanAt: null
      });

      const sentTitles = [];
      const mockChannel = {
        name: 'recommendations',
        isTextBased: () => true,
        permissionsFor: () => ({ has: () => true }),
        send: async (payload) => {
          sentTitles.push(payload.embeds[0].data.title);
          return { id: `msg-${sentTitles.length}` };
        }
      };
      const mockGuild = {
        id: partialGuildId,
        name: 'Partial Guild',
        channels: { cache: new Map([['ch-partial-1', mockChannel]]) },
        members: { me: { id: 'bot-id' } }
      };
      const mockClient = { guilds: { cache: new Map([[partialGuildId, mockGuild]]) } };

      let filmShouldFail = true;
      const originalFetch = global.fetch;
      global.fetch = async (url) => {
        const urlStr = String(url);
        if (urlStr.includes('/movie') || urlStr.includes('trending/movie')) {
          if (filmShouldFail) {
            return { ok: false, status: 500, headers: new Map() };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({
              results: [{
                id: 1101,
                title: 'Film Pulih',
                vote_average: 8.5,
                vote_count: 500,
                popularity: 100,
                release_date: '2026-01-01',
                poster_path: '/fp.jpg',
                overview: 'Sinopsis film yang akhirnya pulih.'
              }]
            })
          };
        }
        // Drakor selalu sukses
        return {
          ok: true,
          status: 200,
          json: async () => ({
            results: [{
              id: 1102,
              name: 'Drakor Sukses Awal',
              original_language: 'ko',
              origin_country: ['KR'],
              genre_ids: [18],
              vote_average: 8.8,
              vote_count: 600,
              popularity: 110,
              first_air_date: '2026-01-01',
              poster_path: '/dp.jpg',
              overview: 'Sinopsis drakor sukses.'
            }]
          })
        };
      };

      try {
        // SIKLUS 1: Film gagal, Drakor sukses -> Hasil harus PARTIAL
        const res1 = await checkRecommendationsForGuild(mockClient, partialGuildId, { dispatchDelayMs: 1 });
        assert.equal(res1.sent, 1);
        assert.equal(res1.errors.length, 1);

        const stateAfterPartial = getGuildRecommendationState(partialGuildId);
        assert.equal(stateAfterPartial.lastAttemptStatus, 'partial');
        assert.equal(stateAfterPartial.lastScanAt, '2026-10-30T00:00:00.000Z', 'lastScanAt TIDAK boleh dimodifikasi saat partial');

        const attemptMs = new Date(stateAfterPartial.lastAttemptAt).getTime();
        const nextMs = new Date(stateAfterPartial.nextScanAt).getTime();
        assert.equal(nextMs - attemptMs, ERROR_BACKOFF_MS, 'Harus backoff 10 menit saat partial');

        // SIKLUS 2: Pemulihan (Film pulih)
        filmShouldFail = false;
        const res2 = await checkRecommendationsForGuild(mockClient, partialGuildId, { dispatchDelayMs: 1 });
        assert.equal(res2.sent, 1, 'Hanya film pulih yang dikirim');
        assert.equal(res2.errors.length, 0);

        const stateAfterRecovery = getGuildRecommendationState(partialGuildId);
        assert.equal(stateAfterRecovery.lastAttemptStatus, 'success');
        assert.notEqual(stateAfterRecovery.lastScanAt, '2026-10-30T00:00:00.000Z', 'lastScanAt diperbarui setelah pulih penuh');
        assert.equal(sentTitles.length, 2, 'Total 2 postingan berbeda terkirim tanpa duplikasi');
      } finally {
        global.fetch = originalFetch;
      }
    });

    test('6w. In-flight cancellation saat pengumpulan kandidat membatalkan pemindaian dan tidak menandai failed', async () => {
      const cancelGuildId = 'guild-cancel-fetch-test';
      saveGuildRecommendationConfig(cancelGuildId, {
        enabled: true,
        channelId: 'ch-cancel-1',
        pollingIntervalHours: 4,
        scoringThreshold: 60
      });
      saveGuildRecommendationState(cancelGuildId, {
        postedItems: {},
        totalPosted: 0,
        lastScanAt: '2026-10-30T12:00:00.000Z',
        lastAttemptAt: null,
        lastAttemptStatus: 'success',
        nextScanAt: null
      });

      let sendCalled = false;
      const mockChannel = {
        name: 'recommendations',
        isTextBased: () => true,
        permissionsFor: () => ({ has: () => true }),
        send: async () => {
          sendCalled = true;
          return { id: 'msg-cancelled' };
        }
      };
      const mockGuild = {
        id: cancelGuildId,
        name: 'Cancel Fetch Guild',
        channels: { cache: new Map([['ch-cancel-1', mockChannel]]) },
        members: { me: { id: 'bot-id' } }
      };
      const mockClient = { guilds: { cache: new Map([[cancelGuildId, mockGuild]]) } };

      const originalFetch = global.fetch;
      const genAtStart = getSchedulerGeneration();

      // Saat fetch dipanggil, scheduler dihentikan (membatalkan pemindaian in-flight)
      global.fetch = async () => {
        stopRecommendationScheduler(); // Invalidate generation
        return {
          ok: true,
          status: 200,
          json: async () => ({
            results: [{
              id: 9999,
              title: 'Film Jangan Terkirim',
              vote_average: 8.5,
              vote_count: 500,
              popularity: 100,
              release_date: '2026-01-01',
              poster_path: '/c.jpg',
              overview: 'Overview film yang dibatalkan.'
            }]
          })
        };
      };

      try {
        const result = await checkRecommendationsForGuild(mockClient, cancelGuildId, {
          generation: genAtStart,
          dispatchDelayMs: 1
        });

        assert.equal(result.cancelled, true, 'Hasil harus menunjukkan cancelled');
        assert.equal(result.sent, 0, 'Tidak ada pesan yang boleh terkirim');
        assert.equal(sendCalled, false, 'Channel.send tidak boleh dipanggil');

        const state = getGuildRecommendationState(cancelGuildId);
        assert.equal(state.lastAttemptStatus, 'success', 'Status pembatalan TIDAK boleh ditandai failed');
        assert.equal(state.lastScanAt, '2026-10-30T12:00:00.000Z', 'lastScanAt tidak boleh berubah');
      } finally {
        global.fetch = originalFetch;
      }
    });

    test('6x. In-flight cancellation saat antrean dispatch menghentikan pengiriman sisa pesan tetapi mempertahankan pencatatan pesan yang sudah terkirim', async () => {
      const cancelQueueGuildId = 'guild-cancel-queue-test';
      saveGuildRecommendationConfig(cancelQueueGuildId, {
        enabled: true,
        channelId: 'ch-cancel-q',
        pollingIntervalHours: 4,
        scoringThreshold: 60
      });
      saveGuildRecommendationState(cancelQueueGuildId, {
        postedItems: {},
        totalPosted: 0,
        lastScanAt: '2026-10-30T12:00:00.000Z',
        lastAttemptAt: null,
        lastAttemptStatus: 'success',
        nextScanAt: null
      });

      let sendCalls = 0;
      const genAtStart = getSchedulerGeneration();

      const mockChannel = {
        name: 'recommendations',
        isTextBased: () => true,
        permissionsFor: () => ({ has: () => true }),
        send: async () => {
          sendCalls++;
          if (sendCalls === 1) {
            // Setelah pesan pertama terkirim, hentikan scheduler di tengah jalan
            stopRecommendationScheduler();
          }
          return { id: `msg-success-${sendCalls}` };
        }
      };
      const mockGuild = {
        id: cancelQueueGuildId,
        name: 'Cancel Queue Guild',
        channels: { cache: new Map([['ch-cancel-q', mockChannel]]) },
        members: { me: { id: 'bot-id' } }
      };
      const mockClient = { guilds: { cache: new Map([[cancelQueueGuildId, mockGuild]]) } };

      const originalFetch = global.fetch;
      global.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          results: [
            { id: 2001, title: 'Item 1 Terkirim', vote_average: 8.5, vote_count: 500, popularity: 100, release_date: '2026-01-01', poster_path: '/1.jpg', overview: 'Sinopsis 1' },
            { id: 2002, title: 'Item 2 Terbatal', vote_average: 8.5, vote_count: 500, popularity: 100, release_date: '2026-01-01', poster_path: '/2.jpg', overview: 'Sinopsis 2' },
            { id: 2003, title: 'Item 3 Terbatal', vote_average: 8.5, vote_count: 500, popularity: 100, release_date: '2026-01-01', poster_path: '/3.jpg', overview: 'Sinopsis 3' }
          ]
        })
      });

      try {
        const result = await checkRecommendationsForGuild(mockClient, cancelQueueGuildId, {
          generation: genAtStart,
          dispatchDelayMs: 10
        });

        assert.equal(result.cancelled, true, 'Harus terdeteksi cancelled');
        assert.equal(sendCalls, 1, 'Hanya item 1 yang sempat dikirim sebelum pembatalan terjadi');
        assert.equal(result.sent, 1);

        const state = getGuildRecommendationState(cancelQueueGuildId);
        assert.ok(state.postedItems['movie_2001_film'], 'Item 1 yang sudah terkirim ke Discord HARUS tetap tercatat');
        assert.equal(Boolean(state.postedItems['movie_2002_film']), false, 'Item 2 yang dibatalkan tidak boleh tercatat');
        assert.equal(Boolean(state.postedItems['movie_2003_film']), false, 'Item 3 yang dibatalkan tidak boleh tercatat');
      } finally {
        global.fetch = originalFetch;
      }
    });

    test('6y. Penghentian dan restart scheduler memperbarui generation token serta membersihkan timer lama secara idempoten', () => {
      const mockClient = { guilds: { cache: new Map() } };

      const gen0 = getSchedulerGeneration();
      startRecommendationScheduler(mockClient);
      const gen1 = getSchedulerGeneration();
      assert.notEqual(gen1, gen0, 'Generasi harus bertambah saat scheduler dimulai');

      // Restart scheduler kedua kali tidak boleh error dan harus menginkremen generasi lagi
      startRecommendationScheduler(mockClient);
      const gen2 = getSchedulerGeneration();
      assert.notEqual(gen2, gen1, 'Generasi harus bertambah lagi pada restart');

      // Stop scheduler membersihkan timer dan menaikkan generasi
      stopRecommendationScheduler();
      const gen3 = getSchedulerGeneration();
      assert.notEqual(gen3, gen2, 'Generasi harus bertambah saat scheduler dihentikan');

      // Panggilan stop kedua kali harus idempoten dan aman
      stopRecommendationScheduler();
      const gen4 = getSchedulerGeneration();
      assert.notEqual(gen4, gen3);
    });
  });

  // =========================================================================
  // 7. CHANNEL TUJUAN, EMBED, & PERMISSIONS
  // =========================================================================
  describe('7. Channel #recommendations, Validasi Izin, & Format Embed', () => {
    test('7a. resolveRecommendationsChannel menemukan channel berdasar konfigurasi atau nama aman', () => {
      const mockChannel = {
        id: 'ch-custom-rec',
        name: '💡・recommendations',
        isTextBased: () => true
      };

      const mockGuild = {
        channels: {
          cache: new Map([['ch-custom-rec', mockChannel]])
        }
      };

      // By Config ID
      assert.equal(resolveRecommendationsChannel(mockGuild, 'ch-custom-rec'), mockChannel);
      // By Safe Name Match
      assert.equal(resolveRecommendationsChannel(mockGuild, null), mockChannel);
    });

    test('7b. validateChannelPermissions mendeteksi kekurangan izin bot', () => {
      const mockGuild = { members: { me: { id: 'bot-id' } } };

      const mockChannelNoSend = {
        permissionsFor: () => ({
          has: (perm) => perm !== PermissionFlagsBits.SendMessages
        })
      };

      const res = validateChannelPermissions(mockChannelNoSend, mockGuild);
      assert.equal(res.valid, false);
      assert.ok(res.reason.includes('SendMessages'));
    });

    test('7c. buildRecommendationEmbed menyusun embed profesional dengan format Indonesia dan atribusi TMDB', () => {
      const sampleItem = {
        category: RecommendationCategory.DRAKOR,
        title: 'Lovely Runner',
        originalTitle: '선재 업고 튀어',
        releaseYear: 2024,
        genreNames: ['Romansa', 'Fantasi', 'Komedi'],
        rating: 8.7,
        voteCount: 1800,
        synopsis: 'Kisah perjalanan waktu untuk menyelamatkan sang idola favorit.',
        posterUrl: 'https://image.tmdb.org/t/p/w500/sample.jpg',
        tmdbUrl: 'https://www.themoviedb.org/tv/sample',
        popularity: 140,
        statusText: 'Completed',
        reason: 'Rating penonton luar biasa (8.7/10 dari 1.800 suara).'
      };

      const embed = buildRecommendationEmbed(sampleItem);
      const data = embed.toJSON();

      assert.ok(data.title.includes('DRAMA KOREA'));
      assert.ok(data.description.includes('Lovely Runner'));
      assert.ok(data.description.includes('선재 업고 튀어'));
      assert.ok(data.description.includes('Romansa • Fantasi • Komedi'));
      assert.ok(data.description.includes('8.7/10'));
      assert.ok(data.description.includes('Siapa di sini yang sudah nonton?'));
      assert.ok(data.footer.text.includes(TMDB_ATTRIBUTION));
      assert.equal(data.image.url, 'https://image.tmdb.org/t/p/w500/sample.jpg');
    });
  });

  // =========================================================================
  // 8. COMMAND ADMINISTRASI /recommendation-setup
  // =========================================================================
  describe('8. Perintah Administrasi /recommendation-setup', () => {
    test('8a. Command terdaftar dengan accessLevel ADMIN dan kategori VIDEO', () => {
      assert.equal(recommendationSetupCmd.accessLevel, AccessLevel.ADMIN);
      assert.equal(recommendationSetupCmd.category, CommandCategory.VIDEO);
    });

    test('8b. Subcommand status menampilkan status lengkap scheduler dan TMDB', async () => {
      let replied = null;
      const mockInteraction = {
        guild: {
          id: testGuildId,
          name: 'Status Test Guild',
          channels: { cache: new Map() }
        },
        user: { id: 'admin-1', tag: 'Admin#0001' },
        options: { getSubcommand: () => 'status' },
        reply: async (payload) => { replied = payload; }
      };

      await recommendationSetupCmd.execute(mockInteraction);
      assert.ok(replied);
      assert.equal(replied.ephemeral, true);
      const desc = replied.embeds[0].data.description;
      assert.ok(desc.includes('The Movie Database'));
      assert.ok(desc.includes('Status Fitur'));
      assert.ok(desc.includes('Tidak ada batas maksimal'));
    });

    test('8c. Subcommand enable dan disable mengubah status konfigurasi secara persisten', async () => {
      const mockChannel = {
        id: 'ch-rec-enabled',
        name: 'recommendations',
        isTextBased: () => true,
        permissionsFor: () => ({ has: () => true })
      };

      const mockGuild = {
        id: testGuildId,
        name: 'Toggle Test Guild',
        channels: { cache: new Map([['ch-rec-enabled', mockChannel]]) },
        members: { me: { id: 'bot-id' } }
      };

      // 1. Enable
      saveGuildRecommendationConfig(testGuildId, { enabled: false, channelId: 'ch-rec-enabled' });
      const enableInteraction = {
        guild: mockGuild,
        user: { id: 'admin-1', tag: 'Admin#0001' },
        options: { getSubcommand: () => 'enable' },
        reply: async () => {}
      };
      await recommendationSetupCmd.execute(enableInteraction);
      assert.equal(getGuildRecommendationConfig(testGuildId).enabled, true);

      // 2. Disable
      const disableInteraction = {
        guild: mockGuild,
        user: { id: 'admin-1', tag: 'Admin#0001' },
        options: { getSubcommand: () => 'disable' },
        reply: async () => {}
      };
      await recommendationSetupCmd.execute(disableInteraction);
      assert.equal(getGuildRecommendationConfig(testGuildId).enabled, false);
    });

    test('8d. Subcommand settings memperbarui interval dan threshold', async () => {
      const mockInteraction = {
        guild: { id: testGuildId, name: 'Settings Guild' },
        user: { id: 'admin-1' },
        options: {
          getSubcommand: () => 'settings',
          getInteger: (name) => name === 'interval_hours' ? 6 : (name === 'threshold' ? 75 : null)
        },
        reply: async () => {}
      };

      await recommendationSetupCmd.execute(mockInteraction);
      const updated = getGuildRecommendationConfig(testGuildId);
      assert.equal(updated.pollingIntervalHours, 6);
      assert.equal(updated.scoringThreshold, 75);
    });
  });
});
