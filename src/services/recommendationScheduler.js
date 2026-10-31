/**
 * Discord Server Builder Bot - Autonomous Recommendation Scheduler
 * Menjalankan siklus pemeriksaan berkala, evaluasi kelayakan, dan pengiriman rekomendasi otomatis
 * ke channel #recommendations tanpa kuota harian dengan perlindungan rate limit Discord.
 */

const { PermissionFlagsBits, ChannelType } = require('discord.js');
const {
  getGuildRecommendationConfig,
  getAllActiveRecommendationConfigs,
  getGuildRecommendationState,
  saveGuildRecommendationState,
  recordPostedItem
} = require('./recommendationConfig');
const {
  fetchTrendingMovies,
  fetchDiscoverMovies,
  fetchTrendingTV,
  fetchDiscoverTV,
  fetchDiscoverDrakor,
  getApiStatus
} = require('./tmdbService');
const {
  RecommendationCategory,
  evaluateAndSelectCandidates,
  buildRecommendationEmbed
} = require('./recommendationService');
const logger = require('../utils/logger');

// Interval default pemeriksaan per guild jika tidak ditentukan (4 jam)
const DEFAULT_POLLING_INTERVAL_HOURS = 4;
// Heartbeat default untuk memeriksa guild yang jatuh tempo: 1 menit
const DEFAULT_HEARTBEAT_INTERVAL_MS = 60 * 1000;
// Kompatibilitas mundur untuk konstanta interval lama
const DEFAULT_SCHEDULER_INTERVAL_MS = DEFAULT_HEARTBEAT_INTERVAL_MS;
// Jeda awal setelah startup bot sebelum heartbeat pertama berjalan: 10 detik
const DEFAULT_STARTUP_DELAY_MS = 10 * 1000;
// Jeda antar pesan rekomendasi untuk mematuhi rate limit Discord (1.8 detik)
const DISCORD_DISPATCH_DELAY_MS = 1800;
// Batas maksimal retry jika terkena Discord HTTP 429 Rate Limit
const MAX_DISCORD_RETRIES = 3;
// Backoff minimum jika percobaan scan sebelumnya gagal: 10 menit
const ERROR_BACKOFF_MS = 10 * 60 * 1000;

let schedulerInterval = null;
let startupTimeout = null;
let schedulerGeneration = 0; // Generation token untuk melacak dan membatalkan pekerjaan asinkron usang
let isCycleRunning = false;
const activeGuildScans = new Set();

/**
 * Mengambil token generasi scheduler saat ini
 * @returns {number}
 */
function getSchedulerGeneration() {
  return schedulerGeneration;
}

/**
 * Memeriksa apakah token generasi tertentu masih aktif
 * @param {number} gen
 * @returns {boolean}
 */
function isGenerationActive(gen) {
  return typeof gen === 'number' && gen === schedulerGeneration;
}

/**
 * Helper delay asinkron
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Mengekstrak durasi retry_after (dalam milidetik) dari berbagai format error Discord.js
 * @param {any} err
 * @param {number} [defaultMs=3000]
 * @returns {number}
 */
function extractRetryAfterMs(err, defaultMs = 3000) {
  if (!err) return defaultMs;

  // 1. discord.js RateLimitError: error.retryAfter (dalam milidetik)
  if (typeof err.retryAfter === 'number' && Number.isFinite(err.retryAfter) && err.retryAfter > 0) {
    return Math.ceil(err.retryAfter);
  }

  // 2. REST rawError / data: retry_after (dalam detik float atau integer)
  const rawSeconds = err.rawError?.retry_after ?? err.data?.retry_after ?? err.retry_after;
  if (typeof rawSeconds === 'number' && Number.isFinite(rawSeconds) && rawSeconds > 0) {
    return Math.ceil(rawSeconds * 1000);
  }

  // 3. Response headers jika objek error menyertakan header response
  if (err.response?.headers?.get) {
    const headerVal = err.response.headers.get('retry-after');
    if (headerVal) {
      const parsed = parseFloat(headerVal);
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.ceil(parsed * 1000);
      }
    }
  }

  return defaultMs;
}

/**
 * Memeriksa apakah error yang terjadi merupakan Discord HTTP 429 Rate Limit
 * @param {any} err
 * @returns {boolean}
 */
function isRateLimitError(err) {
  if (!err) return false;
  return err.status === 429 ||
    err.code === 429 ||
    err.name === 'RateLimitError' ||
    typeof err.retryAfter === 'number' ||
    Boolean(err.rawError?.retry_after) ||
    Boolean(err.data?.retry_after);
}

/**
 * Memeriksa apakah suatu guild sudah saatnya (jatuh tempo) untuk dipindai
 * Mendukung semantik error backoff (10 menit) dan jadwal recovery hasil parsial.
 * @param {object} config - Objek konfigurasi guild
 * @param {object} state - Objek state riwayat guild
 * @param {number} [now=Date.now()] - Waktu saat ini (epoch ms)
 * @returns {boolean}
 */
function isGuildDueForScan(config, state, now = Date.now()) {
  if (!config || config.enabled !== true) {
    return false;
  }

  // 1. Jika nextScanAt sudah ditentukan dan tercatat di state
  if (state && state.nextScanAt) {
    const nextScanTime = new Date(state.nextScanAt).getTime();
    if (!isNaN(nextScanTime)) {
      // Jika nextScanAt masih di masa depan, JANGAN lakukan pemindaian (belum waktunya)
      if (now < nextScanTime) {
        return false;
      }
      // Jika waktu nextScanAt telah tercapai (baik dari jadwal normal, backoff 10 menit, atau recovery partial)
      return true;
    }
  }

  // 2. Jika percobaan terakhir berstatus failed atau partial tetapi nextScanAt belum ada/rusak
  if (state && state.lastAttemptAt && (state.lastAttemptStatus === 'failed' || state.lastAttemptStatus === 'partial')) {
    const lastAttemptTime = new Date(state.lastAttemptAt).getTime();
    if (!isNaN(lastAttemptTime)) {
      if (now - lastAttemptTime < ERROR_BACKOFF_MS) {
        return false;
      }
      return true; // 10 menit error backoff telah selesai
    }
  }

  // 3. Jika belum pernah discan sama sekali
  if (!state || !state.lastScanAt) {
    return true;
  }

  const intervalHours = typeof config.pollingIntervalHours === 'number' && config.pollingIntervalHours > 0
    ? config.pollingIntervalHours
    : DEFAULT_POLLING_INTERVAL_HOURS;
  const intervalMs = intervalHours * 60 * 60 * 1000;

  const lastScanTime = new Date(state.lastScanAt).getTime();
  if (isNaN(lastScanTime)) {
    return true;
  }

  // 4. Jadwal normal berbasis lastScanAt yang sukses
  return now >= (lastScanTime + intervalMs);
}

/**
 * Menghitung waktu pemindaian berikutnya dalam format ISO string
 * @param {string|null} lastScanAt
 * @param {number} [intervalHours=4]
 * @param {number} [now=Date.now()]
 * @returns {string}
 */
function calculateNextScanAt(lastScanAt, intervalHours = DEFAULT_POLLING_INTERVAL_HOURS, now = Date.now()) {
  const hours = typeof intervalHours === 'number' && intervalHours > 0 ? intervalHours : DEFAULT_POLLING_INTERVAL_HOURS;
  const intervalMs = hours * 60 * 60 * 1000;
  if (!lastScanAt) {
    return new Date(now).toISOString();
  }
  const lastTime = new Date(lastScanAt).getTime();
  if (isNaN(lastTime)) {
    return new Date(now).toISOString();
  }
  return new Date(lastTime + intervalMs).toISOString();
}

/**
 * Mencari dan memvalidasi channel #recommendations di server Discord
 * @param {import('discord.js').Guild} guild
 * @param {string|null} [configuredChannelId]
 * @returns {import('discord.js').TextChannel|null}
 */
function resolveRecommendationsChannel(guild, configuredChannelId = null) {
  if (!guild || !guild.channels || !guild.channels.cache) return null;

  // 1. Prioritaskan channel ID dari konfigurasi jika valid
  if (configuredChannelId) {
    const channel = guild.channels.cache.get(configuredChannelId);
    if (channel && channel.isTextBased()) {
      return channel;
    }
  }

  // 2. Pencarian aman berdasarkan nama channel
  const channelList = typeof guild.channels.cache.values === 'function'
    ? Array.from(guild.channels.cache.values())
    : (Array.isArray(guild.channels.cache) ? guild.channels.cache : []);

  const candidates = channelList.filter(ch => {
    if (!ch || typeof ch.isTextBased !== 'function' || !ch.isTextBased()) return false;
    if (ch.type === ChannelType.GuildVoice) return false;
    const name = (ch.name || '').toLowerCase();
    return name.includes('recommendation') || name.includes('rekomendasi');
  });

  if (candidates.length === 1) {
    return candidates[0];
  }

  // Jika terdapat lebih dari 1 kandidat dengan nama mirip, jangan memilih sembarangan
  if (candidates.length > 1) {
    logger.warn(`[RECOMMENDATION] Ditemukan ${candidates.length} channel kandidat rekomendasi di "${guild.name}". Administrator perlu mengonfigurasi channel secara eksplisit melalui /recommendation-setup configure.`);
  }

  return null;
}

/**
 * Memvalidasi apakah bot memiliki izin yang cukup di channel target
 * @param {import('discord.js').GuildChannel} channel
 * @param {import('discord.js').Guild} guild
 * @returns {{ valid: boolean, reason?: string }}
 */
function validateChannelPermissions(channel, guild) {
  if (!channel || !guild) {
    return { valid: false, reason: 'Channel atau guild tidak ditemukan' };
  }

  const me = guild.members.me;
  if (!me) {
    return { valid: false, reason: 'Bot member tidak ditemukan di guild cache' };
  }

  const perms = channel.permissionsFor(me);
  if (!perms) {
    return { valid: false, reason: 'Tidak dapat membaca permission channel' };
  }

  if (!perms.has(PermissionFlagsBits.ViewChannel)) {
    return { valid: false, reason: 'Bot tidak memiliki izin ViewChannel di channel rekomendasi' };
  }

  if (!perms.has(PermissionFlagsBits.SendMessages)) {
    return { valid: false, reason: 'Bot tidak memiliki izin SendMessages di channel rekomendasi' };
  }

  if (!perms.has(PermissionFlagsBits.EmbedLinks)) {
    return { valid: false, reason: 'Bot tidak memiliki izin EmbedLinks di channel rekomendasi' };
  }

  return { valid: true };
}

/**
 * Mengambil dan mengevaluasi kandidat Film dari TMDB
 * @param {string} guildId
 * @param {number} threshold
 * @param {object} [options]
 * @returns {Promise<Array<object>>}
 */
async function collectFilmCandidates(guildId, threshold, options = {}) {
  const maxPages = options.maxPages !== undefined ? options.maxPages : 2;
  const allFilms = [];
  const errors = [];

  try {
    const trending = await fetchTrendingMovies({ timeWindow: 'week', maxPages });
    allFilms.push(...trending);
  } catch (err) {
    errors.push(err.message);
    logger.warn(`[RECOMMENDATION] Gagal fetch trending movies: ${err.message}`);
  }

  try {
    const discover = await fetchDiscoverMovies({ sortBy: 'popularity.desc', minVoteCount: 30, maxPages });
    allFilms.push(...discover);
  } catch (err) {
    errors.push(err.message);
    logger.warn(`[RECOMMENDATION] Gagal fetch discover movies: ${err.message}`);
  }

  if (allFilms.length === 0 && errors.length > 0) {
    throw new Error(`Gagal mengambil data film (${errors[0]})`);
  }

  // Deduplikasi awal berdasarkan TMDB ID
  const uniqueFilmsMap = new Map();
  for (const f of allFilms) {
    if (f && f.id && !uniqueFilmsMap.has(f.id)) {
      uniqueFilmsMap.set(f.id, f);
    }
  }

  return evaluateAndSelectCandidates(
    Array.from(uniqueFilmsMap.values()),
    'movie',
    RecommendationCategory.FILM,
    guildId,
    threshold
  );
}

/**
 * Mengambil dan mengevaluasi kandidat Series Internasional dari TMDB
 * (Drakor otomatis disaring keluar)
 * @param {string} guildId
 * @param {number} threshold
 * @param {object} [options]
 * @returns {Promise<Array<object>>}
 */
async function collectSeriesCandidates(guildId, threshold, options = {}) {
  const maxPages = options.maxPages !== undefined ? options.maxPages : 2;
  const allSeries = [];
  const errors = [];

  try {
    const trending = await fetchTrendingTV({ timeWindow: 'week', maxPages });
    allSeries.push(...trending);
  } catch (err) {
    errors.push(err.message);
    logger.warn(`[RECOMMENDATION] Gagal fetch trending TV: ${err.message}`);
  }

  try {
    const discover = await fetchDiscoverTV({ sortBy: 'popularity.desc', minVoteCount: 20, maxPages });
    allSeries.push(...discover);
  } catch (err) {
    errors.push(err.message);
    logger.warn(`[RECOMMENDATION] Gagal fetch discover TV: ${err.message}`);
  }

  if (allSeries.length === 0 && errors.length > 0) {
    throw new Error(`Gagal mengambil data serial (${errors[0]})`);
  }

  const uniqueSeriesMap = new Map();
  for (const s of allSeries) {
    if (s && s.id && !uniqueSeriesMap.has(s.id)) {
      uniqueSeriesMap.set(s.id, s);
    }
  }

  return evaluateAndSelectCandidates(
    Array.from(uniqueSeriesMap.values()),
    'tv',
    RecommendationCategory.SERIES,
    guildId,
    threshold
  );
}

/**
 * Mengambil dan mengevaluasi kandidat Drama Korea (Drakor) dari TMDB
 * @param {string} guildId
 * @param {number} threshold
 * @param {object} [options]
 * @returns {Promise<Array<object>>}
 */
async function collectDrakorCandidates(guildId, threshold, options = {}) {
  const maxPages = options.maxPages !== undefined ? options.maxPages : 2;
  let rawDrakor = [];
  try {
    rawDrakor = await fetchDiscoverDrakor({ sortBy: 'popularity.desc', minVoteCount: 15, maxPages });
  } catch (err) {
    logger.warn(`[RECOMMENDATION] Gagal fetch discover Drakor: ${err.message}`);
    throw err;
  }

  return evaluateAndSelectCandidates(
    rawDrakor,
    'tv',
    RecommendationCategory.DRAKOR,
    guildId,
    threshold
  );
}

/**
 * Menjalankan siklus pemindaian dan pengiriman rekomendasi untuk satu guild tertentu
 * TIDAK ADA KUOTA HARIAN: Seluruh kandidat yang memenuhi kualifikasi dikirim secara tertib
 * Mendukung pembatalan in-flight dan semantik error backoff yang konsisten.
 * @param {import('discord.js').Client} client
 * @param {string} guildId
 * @param {object} [options]
 * @returns {Promise<{ sent: number, totalQualified: number, cancelled?: boolean, errors: Array<string> }>}
 */
async function checkRecommendationsForGuild(client, guildId, options = {}) {
  const generation = options.generation !== undefined ? options.generation : schedulerGeneration;
  if (!isGenerationActive(generation)) {
    return { sent: 0, totalQualified: 0, cancelled: true, errors: ['Operasi dibatalkan: Scheduler generation telah berhenti.'] };
  }

  const config = getGuildRecommendationConfig(guildId);
  if (!config || config.enabled !== true) {
    return { sent: 0, totalQualified: 0, errors: ['Fitur rekomendasi dinonaktifkan untuk server ini.'] };
  }

  const apiStatus = getApiStatus();
  if (!apiStatus.configured) {
    logger.warn(`[RECOMMENDATION] TMDB API belum dikonfigurasi. Menunda pemeriksaan berikutnya untuk guild ${guildId} selama 10 menit.`);
    const state = getGuildRecommendationState(guildId);
    const nowIso = new Date().toISOString();
    state.lastAttemptAt = nowIso;
    state.lastAttemptStatus = 'failed';
    state.nextScanAt = new Date(Date.now() + ERROR_BACKOFF_MS).toISOString();
    saveGuildRecommendationState(guildId, state);
    return { sent: 0, totalQualified: 0, errors: ['TMDB API belum dikonfigurasi.'] };
  }

  const guild = client.guilds.cache.get(guildId);
  if (!guild) {
    return { sent: 0, totalQualified: 0, errors: ['Guild tidak ditemukan di cache bot.'] };
  }

  // Pencegahan pemindaian ganda bersamaan untuk guild yang sama (Guild Lock)
  if (activeGuildScans.has(guildId)) {
    logger.debug(`[RECOMMENDATION] Pemindaian untuk guild "${guild.name}" sedang berjalan. Permintaan diabaikan.`);
    return { sent: 0, totalQualified: 0, errors: ['Pemindaian guild sedang berlangsung.'] };
  }

  activeGuildScans.add(guildId);

  try {
    if (!isGenerationActive(generation)) {
      return { sent: 0, totalQualified: 0, cancelled: true, errors: ['Operasi dibatalkan sebelum inisialisasi channel.'] };
    }

    // 1. Resolusi channel #recommendations
    const channel = resolveRecommendationsChannel(guild, config.channelId);
    if (!channel) {
      logger.warn(`[RECOMMENDATION] Channel rekomendasi tidak ditemukan atau belum dikonfigurasi di "${guild.name}". Menunda pemeriksaan berikutnya selama 10 menit.`);
      const state = getGuildRecommendationState(guildId);
      const nowIso = new Date().toISOString();
      state.lastAttemptAt = nowIso;
      state.lastAttemptStatus = 'failed';
      state.nextScanAt = new Date(Date.now() + ERROR_BACKOFF_MS).toISOString();
      saveGuildRecommendationState(guildId, state);
      return { sent: 0, totalQualified: 0, errors: ['Channel #recommendations tidak ditemukan.'] };
    }

    // 2. Validasi izin bot di channel
    const permCheck = validateChannelPermissions(channel, guild);
    if (!permCheck.valid) {
      logger.warn(`[RECOMMENDATION] Izin bot tidak cukup di channel #${channel.name} (${guild.name}): ${permCheck.reason}. Menunda pemeriksaan berikutnya selama 10 menit.`);
      const state = getGuildRecommendationState(guildId);
      const nowIso = new Date().toISOString();
      state.lastAttemptAt = nowIso;
      state.lastAttemptStatus = 'failed';
      state.nextScanAt = new Date(Date.now() + ERROR_BACKOFF_MS).toISOString();
      saveGuildRecommendationState(guildId, state);
      return { sent: 0, totalQualified: 0, errors: [permCheck.reason] };
    }

    if (!isGenerationActive(generation)) {
      return { sent: 0, totalQualified: 0, cancelled: true, errors: ['Operasi dibatalkan sebelum pengambilan kandidat.'] };
    }

    const threshold = typeof config.scoringThreshold === 'number' ? config.scoringThreshold : 60;
    const errors = [];

    // 3. Pengambilan dan evaluasi per kategori secara terisolasi (Error satu kategori tidak menghentikan yang lain)
    const qualifiedCandidates = [];

    if (!config.categories || config.categories.includes(RecommendationCategory.FILM)) {
      if (!isGenerationActive(generation)) {
        return { sent: 0, totalQualified: 0, cancelled: true, errors: ['Operasi dibatalkan saat memproses film.'] };
      }
      try {
        const films = await collectFilmCandidates(guildId, threshold, { ...options, generation });
        qualifiedCandidates.push(...films);
      } catch (err) {
        errors.push(`Film: ${err.message}`);
      }
    }

    if (!config.categories || config.categories.includes(RecommendationCategory.SERIES)) {
      if (!isGenerationActive(generation)) {
        return { sent: 0, totalQualified: 0, cancelled: true, errors: ['Operasi dibatalkan saat memproses serial.'] };
      }
      try {
        const series = await collectSeriesCandidates(guildId, threshold, { ...options, generation });
        qualifiedCandidates.push(...series);
      } catch (err) {
        errors.push(`Series: ${err.message}`);
      }
    }

    if (!config.categories || config.categories.includes(RecommendationCategory.DRAKOR)) {
      if (!isGenerationActive(generation)) {
        return { sent: 0, totalQualified: 0, cancelled: true, errors: ['Operasi dibatalkan saat memproses drakor.'] };
      }
      try {
        const drakor = await collectDrakorCandidates(guildId, threshold, { ...options, generation });
        qualifiedCandidates.push(...drakor);
      } catch (err) {
        errors.push(`Drakor: ${err.message}`);
      }
    }

    if (!isGenerationActive(generation)) {
      return { sent: 0, totalQualified: 0, cancelled: true, errors: ['Operasi dibatalkan sebelum pengiriman antrean.'] };
    }

    const totalConfiguredCategories = (config.categories && config.categories.length > 0)
      ? config.categories.length
      : 3;

    const totalQualified = qualifiedCandidates.length;
    if (totalQualified === 0) {
      logger.info(`[RECOMMENDATION] Pemindaian untuk "${guild.name}" selesai: Tidak ada rekomendasi baru yang memenuhi kualifikasi saat ini.`);
      const state = getGuildRecommendationState(guildId);
      const nowIso = new Date().toISOString();
      state.lastAttemptAt = nowIso;

      if (errors.length > 0) {
        // Jika ada error pada seluruh kategori yang dikonfigurasi
        if (errors.length >= totalConfiguredCategories) {
          state.lastAttemptStatus = 'failed';
        } else {
          state.lastAttemptStatus = 'partial';
        }
        state.nextScanAt = new Date(Date.now() + ERROR_BACKOFF_MS).toISOString();
        // lastScanAt TIDAK diubah
      } else {
        // Seluruh kategori berhasil diproses tanpa error sama sekali
        state.lastScanAt = nowIso;
        state.lastAttemptStatus = 'success';
        state.nextScanAt = calculateNextScanAt(nowIso, config.pollingIntervalHours);
      }

      saveGuildRecommendationState(guildId, state);
      return { sent: 0, totalQualified: 0, errors };
    }

    logger.info(`[RECOMMENDATION] Ditemukan ${totalQualified} rekomendasi yang memenuhi kualifikasi untuk "${guild.name}". Mengirimkan seluruh rekomendasi ke #${channel.name}...`);

    // 4. Pengiriman Seluruh Rekomendasi Secara Tertib (NO DAILY QUOTA)
    // Menerapkan retry terkontrol pada Discord rate limit dan pembatalan in-flight yang aman
    let sentCount = 0;
    const maxRetries = options.maxRetries !== undefined ? options.maxRetries : MAX_DISCORD_RETRIES;

    for (let i = 0; i < qualifiedCandidates.length; i++) {
      // Periksa token generasi sebelum memulai pengiriman kandidat baru
      if (!isGenerationActive(generation)) {
        logger.info(`[RECOMMENDATION] Pengiriman antrean dihentikan pada kandidat ke-${i + 1} (Generation ${generation} tidak aktif).`);
        break;
      }

      const candidate = qualifiedCandidates[i];
      const embed = buildRecommendationEmbed(candidate);

      let sentMessage = null;
      let attempt = 0;

      while (attempt <= maxRetries) {
        if (!isGenerationActive(generation)) {
          break;
        }

        try {
          sentMessage = await channel.send({ embeds: [embed] });
          break; // Berhasil terkirim
        } catch (sendErr) {
          attempt++;
          if (isRateLimitError(sendErr) && attempt <= maxRetries) {
            const retryAfterMs = extractRetryAfterMs(sendErr, 3000);
            logger.warn(`[RECOMMENDATION] Discord HTTP 429 Rate Limit pada "${candidate.title}" (Percobaan ${attempt}/${maxRetries}). Menunggu ${retryAfterMs}ms...`);
            await sleep(retryAfterMs);
            // Periksa token generasi setelah bangun dari jeda rate limit
            if (!isGenerationActive(generation)) {
              break;
            }
            continue;
          }

          logger.error(`[RECOMMENDATION] Gagal mengirim "${candidate.title}" ke #${channel.name}: ${sendErr.message}`);
          errors.push(`Gagal kirim "${candidate.title}": ${sendErr.message}`);
          break;
        }
      }

      // PENTING: Jika pengiriman sudah berhasil ke Discord, TETAP catat Message ID
      // agar pesan yang sudah terlanjur diterima tidak terkirim ganda!
      if (sentMessage && sentMessage.id) {
        sentCount++;
        recordPostedItem(guildId, candidate, sentMessage.id);
        logger.success(`[RECOMMENDATION] [${i + 1}/${totalQualified}] Terkirim: "${candidate.title}" (${candidate.category.toUpperCase()}) ke #${channel.name}`);
      } else if (!isGenerationActive(generation)) {
        break;
      } else {
        // Jika gagal terkirim, JANGAN catat ke state agar kandidat bisa dievaluasi kembali pada siklus berikutnya
        logger.warn(`[RECOMMENDATION] "${candidate.title}" tidak dicatat sebagai posted karena pengiriman belum berhasil. Akan dievaluasi kembali pada siklus berikutnya.`);
      }

      // Periksa kembali sebelum jeda dispatch
      if (!isGenerationActive(generation)) {
        break;
      }

      // Jeda antar pengiriman pesan untuk menghindari spamming socket dan mematuhi rate limit Discord
      if (i < qualifiedCandidates.length - 1) {
        await sleep(options.dispatchDelayMs !== undefined ? options.dispatchDelayMs : DISCORD_DISPATCH_DELAY_MS);
        if (!isGenerationActive(generation)) {
          break;
        }
      }
    }

    // Jika pemindaian dibatalkan di tengah jalan, jangan ubah status menjadi failed
    if (!isGenerationActive(generation)) {
      logger.info(`[RECOMMENDATION] Pemindaian untuk "${guild.name}" dihentikan karena scheduler generation berubah.`);
      return { sent: sentCount, totalQualified, cancelled: true, errors };
    }

    // Perbarui status pemindaian guild secara persisten
    const state = getGuildRecommendationState(guildId);
    const nowIso = new Date().toISOString();
    state.lastAttemptAt = nowIso;

    if (errors.length > 0) {
      if (sentCount > 0 || (totalQualified > 0 && errors.length < totalConfiguredCategories)) {
        // Hasil parsial
        state.lastAttemptStatus = 'partial';
        state.nextScanAt = new Date(Date.now() + ERROR_BACKOFF_MS).toISOString();
      } else {
        // Gagal total
        state.lastAttemptStatus = 'failed';
        state.nextScanAt = new Date(Date.now() + ERROR_BACKOFF_MS).toISOString();
      }
      // lastScanAt TIDAK diubah
    } else {
      // Sukses penuh
      state.lastScanAt = nowIso;
      state.lastAttemptStatus = 'success';
      state.nextScanAt = calculateNextScanAt(nowIso, config.pollingIntervalHours);
    }

    saveGuildRecommendationState(guildId, state);
    return { sent: sentCount, totalQualified, errors };
  } catch (guildErr) {
    if (!isGenerationActive(generation)) {
      return { sent: 0, totalQualified: 0, cancelled: true, errors: [guildErr.message] };
    }
    logger.error(`[RECOMMENDATION] Kendala tak terduga pada pemindaian guild ${guildId}: ${guildErr.message}`);
    const state = getGuildRecommendationState(guildId);
    const nowIso = new Date().toISOString();
    state.lastAttemptAt = nowIso;
    state.lastAttemptStatus = 'failed';
    state.nextScanAt = new Date(Date.now() + ERROR_BACKOFF_MS).toISOString();
    saveGuildRecommendationState(guildId, state);
    return { sent: 0, totalQualified: 0, errors: [guildErr.message] };
  } finally {
    activeGuildScans.delete(guildId);
  }
}

/**
 * Menjalankan siklus pemindaian untuk seluruh server yang aktif dan sudah saatnya diperiksa
 * Memastikan independensi interval per guild (Guild A: 2h, Guild B: 4h, Guild C: 8h)
 * @param {import('discord.js').Client} client
 * @param {object} [options]
 */
async function runRecommendationCycle(client, options = {}) {
  const generation = options.generation !== undefined ? options.generation : schedulerGeneration;
  if (!isGenerationActive(generation)) return;
  if (isCycleRunning) return;
  isCycleRunning = true;

  try {
    const activeConfigs = getAllActiveRecommendationConfigs();
    if (activeConfigs.length === 0) return;

    const now = options.now || Date.now();

    for (const config of activeConfigs) {
      if (!isGenerationActive(generation)) break;

      const state = getGuildRecommendationState(config.guildId);

      // Cek apakah waktu jatuh tempo untuk guild ini sudah tiba
      if (!options.force && !isGuildDueForScan(config, state, now)) {
        continue; // Lewati guild yang belum waktunya dipindai (tanpa request TMDB)
      }

      try {
        await checkRecommendationsForGuild(client, config.guildId, { ...options, generation });
      } catch (err) {
        logger.error(`[RECOMMENDATION] Error pemindaian guild ${config.guildId}: ${err.message}`);
      }
    }
  } catch (err) {
    logger.error(`[RECOMMENDATION] Error pada runRecommendationCycle: ${err.message}`);
  } finally {
    isCycleRunning = false;
  }
}

/**
 * Memulai Autonomous Recommendation Scheduler
 * Mendukung interval heartbeat global dan pelacakan interval independen per guild.
 * @param {import('discord.js').Client} client
 * @param {number|object} [optionsOrHeartbeat] - Interval heartbeat (ms) atau objek konfigurasi
 */
function startRecommendationScheduler(client, optionsOrHeartbeat = {}) {
  // Parsing parameter fleksibel: angka (heartbeatMs) atau object opsi
  const options = typeof optionsOrHeartbeat === 'number'
    ? { heartbeatMs: optionsOrHeartbeat }
    : (optionsOrHeartbeat || {});

  const heartbeatMs = options.heartbeatMs || DEFAULT_HEARTBEAT_INTERVAL_MS;
  const startupDelayMs = options.startupDelayMs !== undefined
    ? options.startupDelayMs
    : DEFAULT_STARTUP_DELAY_MS;

  // Bersihkan seluruh timer yang sedang berjalan & naikkan generasi
  stopRecommendationScheduler();

  schedulerGeneration++;
  const currentGen = schedulerGeneration;

  logger.info(`[RECOMMENDATION] Memulai Autonomous Recommendation Scheduler (Heartbeat: ${Math.round(heartbeatMs / 1000)}s, Gen: ${currentGen})...`);

  // 1. Startup Delay Timeout: eksekusi pemindaian awal dengan pengecekan token generasi
  if (startupDelayMs > 0) {
    startupTimeout = setTimeout(() => {
      // Batalkan jika scheduler telah dihentikan atau di-restart
      if (currentGen !== schedulerGeneration) return;
      startupTimeout = null;
      runRecommendationCycle(client, { ...options, generation: currentGen }).catch(err => {
        logger.error(`[RECOMMENDATION] Error pada inisialisasi awal scheduler: ${err.message}`);
      });
    }, startupDelayMs);
  } else {
    // Jika startupDelayMs di-set 0 (misalnya pada pengujian terkontrol)
    runRecommendationCycle(client, { ...options, generation: currentGen }).catch(err => {
      logger.error(`[RECOMMENDATION] Error pada inisialisasi awal scheduler: ${err.message}`);
    });
  }

  // 2. Global Heartbeat Interval: memeriksa guild yang jatuh tempo secara independen
  schedulerInterval = setInterval(() => {
    // Batalkan jika scheduler telah dihentikan atau di-restart
    if (currentGen !== schedulerGeneration) return;
    runRecommendationCycle(client, { ...options, generation: currentGen }).catch(err => {
      logger.error(`[RECOMMENDATION] Error pada heartbeat scheduler: ${err.message}`);
    });
  }, heartbeatMs);

  return schedulerInterval;
}

/**
 * Menghentikan scheduler dan membersihkan seluruh timer aktif (interval & startup timeout)
 * Menggunakan token generasi untuk mencegah callback lama mengeksekusi pemindaian.
 */
function stopRecommendationScheduler() {
  schedulerGeneration++; // Invalidate seluruh callback asinkron usang

  if (startupTimeout) {
    clearTimeout(startupTimeout);
    startupTimeout = null;
  }

  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
  }

  logger.info('[RECOMMENDATION] Autonomous Recommendation Scheduler dihentikan.');
}

module.exports = {
  DEFAULT_SCHEDULER_INTERVAL_MS,
  DEFAULT_HEARTBEAT_INTERVAL_MS,
  DEFAULT_POLLING_INTERVAL_HOURS,
  DEFAULT_STARTUP_DELAY_MS,
  DISCORD_DISPATCH_DELAY_MS,
  MAX_DISCORD_RETRIES,
  ERROR_BACKOFF_MS,
  getSchedulerGeneration,
  isGenerationActive,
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
  stopRecommendationScheduler
};
