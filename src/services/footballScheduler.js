/**
 * Discord Server Builder Bot - Football Reminder & Match Report Scheduler
 * Mengelola pemantauan berkala jadwal pertandingan Persib Bandung dan Manchester City,
 * pengiriman pengingat pagi (07.00 WIB) sesuai aturan klub, deteksi pertandingan selesai,
 * serta pengiriman laporan hasil dan update klasemen ke channel #football-info.
 *
 * Peningkatan Keamanan & Efisiensi:
 * - Active Match Watchlist: Memantau lifecycle pertandingan dari scheduled, kickoff, live, hingga FT.
 * - Production Guard: Memblokir kebocoran data mock ke Discord server nyata.
 * - Shared Caching Lintas Guild: Mengambil jadwal 1x untuk semua server.
 * - Standings Failure Isolation: Kegagalan klasemen tidak menggagalkan laporan skor akhir.
 * - Match Fingerprinting Berbasis WIB: Mencegah duplikasi lintas provider dengan zona waktu Asia/Jakarta.
 */

const { ChannelType, PermissionFlagsBits } = require('discord.js');
const {
  getGuildFootballConfig,
  saveGuildFootballConfig,
  getAllActiveFootballConfigs,
  getGuildFootballState,
  saveGuildFootballState,
  isReminderSent,
  recordReminderSent,
  isReportSent,
  recordReportSent,
  isCancellationSent,
  recordCancellationSent,
  buildMatchFingerprint,
  getWatchlist,
  getWatchlistEntry,
  registerWatchlistFixture,
  updateWatchlistEntry,
  pruneWatchlist
} = require('./footballConfig');
const footballService = require('./footballService');
const { CLUBS, getWibDateParts } = footballService;
const {
  buildMatchReminderEmbed,
  buildMatchReportEmbed,
  buildMatchPostponedEmbed
} = require('./footballFormatter');
const logger = require('../utils/logger');

// Heartbeat interval pemeriksaan: 60 detik (1 menit)
const SCHEDULER_HEARTBEAT_MS = 60 * 1000;
// Jeda awal setelah bot ready: 5 detik
const STARTUP_DELAY_MS = 5 * 1000;
// Batas maksimal jam catch-up jika bot baru menyala setelah pukul 07.00 WIB (maksimal jam 22.00 WIB)
const MAX_CATCHUP_HOUR_WIB = 22;

let schedulerInterval = null;
let startupTimeout = null;
let isCycleRunning = false;

/**
 * Helper delay asinkron
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Menghitung tanggal kalender besok dalam format YYYY-MM-DD zona WIB
 * @param {string} todayDateWib - Format YYYY-MM-DD
 * @returns {string} Format YYYY-MM-DD
 */
function getTomorrowDateWib(todayDateWib) {
  const [y, m, d] = todayDateWib.split('-').map(Number);
  const nextDay = new Date(Date.UTC(y, m - 1, d + 1));
  const ny = nextDay.getUTCFullYear();
  const nm = String(nextDay.getUTCMonth() + 1).padStart(2, '0');
  const nd = String(nextDay.getUTCDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

/**
 * Production Guard: Memvalidasi apakah fixture aman dan valid untuk dikirim ke Discord
 * Mencegah kebocoran data mock / fiktif ke channel produksi.
 * @param {object} fx
 * @param {object} [options]
 * @returns {boolean}
 */
function isFixtureValidForProduction(fx, options = {}) {
  if (options.allowMock || options.isTest) return true;
  if (!fx || typeof fx !== 'object') return false;

  // 1. Tolak data dengan flag mock eksplisit
  if (fx.isMock === true || fx.source === 'mock') {
    logger.warn(`[FootballGuard] Fixture ${fx.id || 'unknown'} ditolak: Berasal dari mock/test dataset.`);
    return false;
  }

  // 2. Tolak fixture ID internal mock fallback
  const idStr = String(fx.id || '');
  if (idStr.startsWith('persib-fx-') || idStr.startsWith('mancity-fx-') || idStr.startsWith('mock-')) {
    logger.warn(`[FootballGuard] Fixture ${idStr} ditolak: Menggunakan format ID mock internal.`);
    return false;
  }

  // 3. Verifikasi integritas kolom utama
  if (!fx.id || !fx.clubKey || !fx.homeTeam?.name || !fx.awayTeam?.name || !fx.status) {
    logger.warn(`[FootballGuard] Fixture ${idStr} ditolak: Struktur data tidak lengkap.`);
    return false;
  }

  return true;
}

/**
 * Menghitung waktu polling berikutnya berdasarkan status pertandingan dan sisa budget API
 * @param {object} fixture
 * @returns {number|null} Epoch ms atau null jika selesai
 */
function calculateNextPollAt(fixture) {
  if (!fixture || !fixture.status) return null;
  if (fixture.status.isFinished) return null; // Laga tuntas, stop polling

  const now = Date.now();
  const apiStatus = footballService.getFootballApiStatus();
  const isBudgetLow = apiStatus.quotaMode === 'conserve' || apiStatus.quotaMode === 'critical';

  // Jika pertandingan sedang live, HT, atau ET
  if (fixture.status.isLive || fixture.status.code === 'HT' || fixture.status.code === 'ET') {
    const intervalMs = isBudgetLow ? 15 * 60 * 1000 : 5 * 60 * 1000;
    return now + intervalMs;
  }

  // Jika waktu kick-off diketahui
  if (fixture.kickOffUtc) {
    const kickTime = new Date(fixture.kickOffUtc).getTime();
    if (typeof kickTime === 'number' && Number.isFinite(kickTime)) {
      const diff = kickTime - now;

      if (diff <= 30 * 60 * 1000 && diff > 0) {
        // 30 menit sebelum kickoff
        return now + (10 * 60 * 1000);
      }
      if (diff <= 2 * 60 * 60 * 1000 && diff > 0) {
        // 2 jam sebelum kickoff
        return now + (20 * 60 * 1000);
      }
      if (diff > 2 * 60 * 60 * 1000) {
        // Masih jauh (> 2 jam): jadwalkan pemeriksaan 30 menit sebelum kickoff
        return Math.max(now + 60 * 60 * 1000, kickTime - 30 * 60 * 1000);
      }
      // Kick-off sudah lewat tapi status belum LIVE: poll tiap 5-10 menit
      return now + (isBudgetLow ? 10 * 60 * 1000 : 5 * 60 * 1000);
    }
  }

  return now + 60 * 60 * 1000;
}

/**
 * Memeriksa dan memproses pengingat serta laporan pertandingan untuk satu server (guild)
 * Menggunakan gabungan upcoming fixtures dan Active Match Watchlist
 * @param {import('discord.js').Client} client
 * @param {string} guildId
 * @param {object} [options]
 * @returns {Promise<{ remindersSent: number, reportsSent: number }>}
 */
async function checkFootballForGuild(client, guildId, options = {}) {
  const config = getGuildFootballConfig(guildId);
  if (!config || config.enabled === false || !config.channelId) {
    return { remindersSent: 0, reportsSent: 0 };
  }

  const guild = client.guilds?.cache?.get(guildId);
  if (!guild) return { remindersSent: 0, reportsSent: 0 };

  const channel = guild.channels?.cache?.get(config.channelId);
  if (!channel || !channel.isTextBased()) {
    logger.debug(`[FootballScheduler] Channel #${config.channelId} di server ${guild.name} tidak valid atau bukan text channel.`);
    return { remindersSent: 0, reportsSent: 0 };
  }

  // Periksa izin kirim pesan bot di channel
  const me = guild.members?.me;
  if (me && channel.permissionsFor) {
    const perms = channel.permissionsFor(me);
    if (!perms.has(PermissionFlagsBits.SendMessages) || !perms.has(PermissionFlagsBits.EmbedLinks)) {
      logger.warn(`[FootballScheduler] Bot kekurangan izin kirim pesan/embed di #${channel.name} (${guild.name}).`);
      return { remindersSent: 0, reportsSent: 0 };
    }
  }

  const nowWib = getWibDateParts(new Date());
  const todayWib = nowWib.isoDate;
  const tomorrowWib = getTomorrowDateWib(todayWib);
  const currentHourWib = parseInt(nowWib.timeWib.split(':')[0], 10);
  const reminderHour = typeof config.reminderHourWib === 'number' ? config.reminderHourWib : 7;

  let remindersCount = 0;
  let reportsCount = 0;

  // 1. Ambil jadwal terbaru untuk klub yang diaktifkan (memanfaatkan preloadedMap atau service cache)
  const enabledClubs = [];
  if (config.persibEnabled !== false) enabledClubs.push('persib');
  if (config.mancityEnabled !== false) enabledClubs.push('mancity');

  const allFixtures = [];
  const existingState = getGuildFootballState(guildId) || {};
  let existingFixtures = Array.isArray(existingState.fixturesCache)
    ? existingState.fixturesCache.filter(f => enabledClubs.includes(f.clubKey))
    : [];
  let anyFetchSucceeded = false;

  for (const cKey of enabledClubs) {
    try {
      let fixtures = null;
      if (options.preloadedMap && options.preloadedMap.has(cKey)) {
        fixtures = options.preloadedMap.get(cKey);
      } else {
        fixtures = await footballService.fetchClubFixtures(cKey, options);
      }

      if (Array.isArray(fixtures)) {
        if (fixtures.success !== false) {
          anyFetchSucceeded = true;
          // Hapus fixture lama klub ini dan ganti dengan hasil terbaru
          existingFixtures = existingFixtures.filter(f => f.clubKey !== cKey);
          existingFixtures.push(...fixtures);
        } else {
          // Fetch gagal atau budget exhausted: JANGAN menimpa existingFixtures untuk klub ini!
          logger.debug(`[FootballScheduler] Fetch fixtures untuk ${cKey} di ${guild.name} tidak sukses (${fixtures.unavailableReason || 'UNKNOWN'}). Mempertahankan data last-known-good fixtures sebelumnya.`);
        }
      }
    } catch (err) {
      logger.warn(`[FootballScheduler] Gagal mengambil fixtures untuk ${cKey} di ${guild.name}: ${err.message}`);
    }
  }

  // Saring fixtures melalui Production Guard dan daftarkan ke Watchlist (hanya klub aktif)
  const safeFixtures = existingFixtures.filter(fx => enabledClubs.includes(fx.clubKey) && isFixtureValidForProduction(fx, options));
  for (const fx of safeFixtures) {
    registerWatchlistFixture(fx, options);
  }

  // Simpan cache fixtures ke state guild:
  // Hanya perbarui lastSyncAt jika setidaknya ada fetch yang sukses
  const stateUpdate = {
    fixturesCache: safeFixtures,
    lastAttemptAt: new Date().toISOString()
  };
  if (anyFetchSucceeded) {
    stateUpdate.lastSyncAt = new Date().toISOString();
  }
  saveGuildFootballState(guildId, stateUpdate);

  // 2. Evaluasi Pengingat Pertandingan (Match Reminder)
  // Syarat: Waktu saat ini >= 07.00 WIB dan masih dalam batas hari yang sama (<= 22.00 WIB)
  const isReminderWindow = currentHourWib >= reminderHour && currentHourWib <= MAX_CATCHUP_HOUR_WIB;
  const pendingReminders = [];

  if (isReminderWindow) {
    for (const fx of safeFixtures) {
      const fingerprint = buildMatchFingerprint(fx);
      if (isReminderSent(guildId, fx.id, fingerprint)) continue;
      if (fx.status.isFinished || fx.status.isCancelled || fx.status.isPostponed || fx.status.isLive) continue;

      const fxWib = getWibDateParts(fx.kickOffUtc);

      // Aturan Persib: Pengingat dikirim pada HARI PERTANDINGAN (pukul 07.00 WIB)
      if (fx.clubKey === 'persib' && fxWib.isoDate === todayWib) {
        pendingReminders.push(fx);
      }

      // Aturan Manchester City: Pengingat dikirim SATU HARI KALENDER SEBELUMNYA (D-1 pukul 07.00 WIB)
      if (fx.clubKey === 'mancity' && fxWib.isoDate === tomorrowWib) {
        pendingReminders.push(fx);
      }
    }
  }

  // Kirim Pengingat: Jika ada kedua klub pada pagi yang sama, gabungkan dalam 1 pesan
  if (pendingReminders.length > 0) {
    const persibReminders = pendingReminders.filter(f => f.clubKey === 'persib');
    const mancityReminders = pendingReminders.filter(f => f.clubKey === 'mancity');

    if (persibReminders.length > 0 && mancityReminders.length > 0) {
      try {
        const pFx = persibReminders[0];
        const mFx = mancityReminders[0];
        const combinedEmbed = buildMatchReminderEmbed([pFx, mFx], options);
        await channel.send({ embeds: [combinedEmbed] });

        recordReminderSent(guildId, pFx.id, {
          clubKey: 'persib',
          kickOffWib: pFx.timeWib,
          dateWib: pFx.dateWib,
          fingerprint: buildMatchFingerprint(pFx)
        });
        recordReminderSent(guildId, mFx.id, {
          clubKey: 'mancity',
          kickOffWib: mFx.timeWib,
          dateWib: mFx.dateWib,
          fingerprint: buildMatchFingerprint(mFx)
        });

        remindersCount += 2;
        logger.success(`[FootballScheduler] Pengingat gabungan Persib & Man City terkirim ke #${channel.name} (${guild.name})`);
      } catch (err) {
        logger.error(`[FootballScheduler] Gagal mengirim pengingat gabungan: ${err.message}`);
      }
    } else {
      for (const fx of pendingReminders) {
        try {
          const embed = buildMatchReminderEmbed([fx], options);
          await channel.send({ embeds: [embed] });
          recordReminderSent(guildId, fx.id, {
            clubKey: fx.clubKey,
            kickOffWib: fx.timeWib,
            dateWib: fx.dateWib,
            fingerprint: buildMatchFingerprint(fx)
          });
          remindersCount++;
          logger.success(`[FootballScheduler] Pengingat ${fx.clubKey} (${fx.homeTeam.name} vs ${fx.awayTeam.name}) terkirim ke #${channel.name}`);
          await sleep(1000);
        } catch (err) {
          logger.error(`[FootballScheduler] Gagal mengirim pengingat ${fx.id}: ${err.message}`);
        }
      }
    }
  }

  // 3. Evaluasi Pertandingan yang Telah Selesai (Match Report)
  // Menghubungkan safeFixtures (upcoming) DAN Active Match Watchlist (laga kickoff/live/FT)
  const candidateMatches = new Map();
  for (const fx of safeFixtures) {
    candidateMatches.set(String(fx.id), fx);
  }

  const currentWatchlist = getWatchlist();
  for (const wEntry of Object.values(currentWatchlist)) {
    if (wEntry.clubKey === 'persib' && config.persibEnabled === false) continue;
    if (wEntry.clubKey === 'mancity' && config.mancityEnabled === false) continue;

    const idStr = String(wEntry.fixtureId);
    if (!candidateMatches.has(idStr)) {
      candidateMatches.set(idStr, {
        id: idStr,
        clubKey: wEntry.clubKey,
        competition: wEntry.competition,
        homeTeam: wEntry.homeTeam,
        awayTeam: wEntry.awayTeam,
        kickOffUtc: wEntry.kickOffUtc,
        timeWib: wEntry.kickOffWib,
        dateWib: wEntry.dateWib,
        formattedDateId: wEntry.kickOffUtc ? getWibDateParts(wEntry.kickOffUtc).formattedDateId : 'Hari Pertandingan',
        venue: wEntry.venue,
        status: wEntry.status,
        score: wEntry.score,
        events: wEntry.events,
        statistics: wEntry.statistics,
        source: wEntry.isMock ? 'mock' : 'api-football',
        isMock: Boolean(wEntry.isMock),
        verified: !wEntry.isMock
      });
    } else {
      const existing = candidateMatches.get(idStr);
      if (wEntry.status?.isFinished) {
        existing.status = wEntry.status;
        existing.score = wEntry.score;
        existing.events = wEntry.events;
        existing.statistics = wEntry.statistics;
      }
    }
  }

  const candidatesList = Array.from(candidateMatches.values()).filter(fx => enabledClubs.includes(fx.clubKey) && isFixtureValidForProduction(fx, options));

  for (const fx of candidatesList) {
    const fingerprint = buildMatchFingerprint(fx);
    if (isReportSent(guildId, fx.id, fingerprint)) continue;

    // Hanya kirim laporan jika status benar-benar final (FT, AET, PEN)
    if (fx.status && fx.status.isFinished) {
      // Verifikasi keabsahan skor
      if (!fx.score || fx.score.home === null || fx.score.away === null) {
        logger.warn(`[FootballScheduler] Pertandingan ${fx.id} selesai tetapi skor belum tersedia. Laporan ditunda.`);
        continue;
      }

      try {
        // Ambil data detail jika tersedia (tanpa memicu mock palsu)
        const details = (await footballService.fetchMatchDetails(fx.id, fx.clubKey, options)) || fx;

        // Ambil data klasemen jika kompetisi bertipe liga/grup dengan error handling terisolasi
        let standingsData = null;
        if (fx.competition?.type === 'league') {
          try {
            standingsData = await footballService.fetchStandings(fx.competition.id, fx.clubKey, fx.competition.season, options);
          } catch (standingsErr) {
            logger.warn(`[FootballScheduler] Gagal mengambil klasemen liga: ${standingsErr.message}. Laporan skor tetap dikirim.`);
          }
        }

        const reportEmbed = buildMatchReportEmbed(details, fx.clubKey, standingsData, options);
        await channel.send({ embeds: [reportEmbed] });

        recordReportSent(guildId, fx.id, {
          clubKey: fx.clubKey,
          score: `${details.score.home ?? 0} - ${details.score.away ?? 0}`,
          competition: fx.competition?.name || 'Kompetisi',
          fingerprint
        });
        reportsCount++;
        logger.success(`[FootballScheduler] Laporan hasil pertandingan ${fx.clubKey} (${fx.homeTeam.name} vs ${fx.awayTeam.name}) terkirim.`);

        // Tandai status pengiriman laporan pada entri watchlist
        const wEntry = getWatchlistEntry(fx.id);
        if (wEntry) {
          const updatedGuildReports = { ...(wEntry.reportsSentForGuilds || {}) };
          updatedGuildReports[guildId] = new Date().toISOString();
          updateWatchlistEntry(fx.id, {
            reportsSentForGuilds: updatedGuildReports,
            state: 'FINAL_PENDING_REPORT'
          });
        }

        await sleep(1500);
      } catch (err) {
        logger.error(`[FootballScheduler] Gagal mengirim laporan hasil pertandingan ${fx.id}: ${err.message}`);
      }
    }

    // 4. Deteksi Pertandingan yang Ditunda / Dibatalkan (setelah sebelumnya diingatkan)
    if ((fx.status.isPostponed || fx.status.isCancelled) &&
        isReminderSent(guildId, fx.id, fingerprint) &&
        !isCancellationSent(guildId, fx.id, fingerprint)) {
      try {
        const postEmbed = buildMatchPostponedEmbed(fx, fx.clubKey, fx.status.label);
        await channel.send({ embeds: [postEmbed] });
        recordCancellationSent(guildId, fx.id, {
          reason: fx.status.label,
          fingerprint
        });
        logger.warn(`[FootballScheduler] Pemberitahuan ${fx.status.label} untuk fixture ${fx.id} terkirim.`);
      } catch (err) {
        logger.error(`[FootballScheduler] Gagal mengirim pemberitahuan pembatalan ${fx.id}: ${err.message}`);
      }
    }
  }

  return { remindersSent: remindersCount, reportsSent: reportsCount };
}

/**
 * Menjalankan satu siklus penuh scheduler untuk seluruh guild yang aktif
 * Menggunakan shared prefetching dan Active Match Watchlist Polling Engine
 * @param {import('discord.js').Client} client
 */
async function runSchedulerCycle(client) {
  if (isCycleRunning) return;
  isCycleRunning = true;

  try {
    const activeConfigs = getAllActiveFootballConfigs();
    if (!activeConfigs || activeConfigs.length === 0) return;

    // Bersihkan entri watchlist yang telah selesai dan dilaporkan > 48 jam
    pruneWatchlist();

    // 1. Prefetch shared fixtures sekali untuk seluruh guild aktif
    const persibNeeded = activeConfigs.some(c => c.persibEnabled !== false);
    const mancityNeeded = activeConfigs.some(c => c.mancityEnabled !== false);

    const preloadedMap = new Map();
    if (persibNeeded) {
      try {
        const pFx = await footballService.fetchClubFixtures('persib');
        preloadedMap.set('persib', pFx);
      } catch (err) {
        logger.debug(`[FootballScheduler] Prefetch Persib gagal: ${err.message}`);
      }
    }
    if (mancityNeeded) {
      try {
        const mFx = await footballService.fetchClubFixtures('mancity');
        preloadedMap.set('mancity', mFx);
      } catch (err) {
        logger.debug(`[FootballScheduler] Prefetch Man City gagal: ${err.message}`);
      }
    }

    // 2. Active Match Watchlist Engine: Polling status laga yang sedang kickoff atau mendekati kickoff
    const watchlist = getWatchlist();
    const now = Date.now();
    for (const entry of Object.values(watchlist)) {
      if (entry.state === 'REPORT_SENT') continue;

      // Jangan polling watchlist milik klub yang tidak diaktifkan oleh satu pun guild aktif,
      // tetapi tetap pertahankan entri di watchlist storage
      const isClubActiveInAnyGuild = entry.clubKey === 'persib' ? persibNeeded : (entry.clubKey === 'mancity' ? mancityNeeded : true);
      if (!isClubActiveInAnyGuild) continue;

      // Periksa apakah sudah waktunya polling fixture ID ini
      if (entry.nextPollAt && entry.nextPollAt > now) continue;

      const kickTime = entry.kickOffUtc ? new Date(entry.kickOffUtc).getTime() : 0;
      const isNearKickOff = kickTime > 0 && now >= (kickTime - 2 * 3600 * 1000);
      const shouldPoll = isNearKickOff || entry.status?.isLive || entry.state === 'LIVE' || entry.state === 'PRE_MATCH';

      if (shouldPoll) {
        try {
          const freshFx = await footballService.fetchFixtureById(entry.fixtureId, entry.clubKey);
          if (freshFx && freshFx.status && freshFx.success !== false && !freshFx.isEmpty) {
            updateWatchlistEntry(entry.fixtureId, {
              status: freshFx.status,
              score: freshFx.score,
              events: freshFx.events,
              statistics: freshFx.statistics,
              venue: freshFx.venue,
              nextPollAt: calculateNextPollAt(freshFx)
            });
          } else {
            const nextRetry = (freshFx && (freshFx.nextBudgetAvailableAt || freshFx.retryAfter)) || (now + 5 * 60 * 1000);
            updateWatchlistEntry(entry.fixtureId, {
              nextPollAt: nextRetry
            });
          }
        } catch (err) {
          logger.debug(`[FootballScheduler] Polling status watchlist fixture ${entry.fixtureId} gagal: ${err.message}`);
          updateWatchlistEntry(entry.fixtureId, {
            nextPollAt: now + 5 * 60 * 1000
          });
        }
      }
    }

    // 3. Evaluasi seluruh server Discord aktif
    for (const config of activeConfigs) {
      try {
        await checkFootballForGuild(client, config.guildId, { preloadedMap });
      } catch (err) {
        logger.debug(`[FootballScheduler] Error pada guild ${config.guildId}: ${err.message}`);
      }
    }
  } catch (err) {
    logger.error('[FootballScheduler] Error fatal pada siklus scheduler:', err.message);
  } finally {
    isCycleRunning = false;
  }
}

/**
 * Memulai Football Scheduler saat bot online
 * @param {import('discord.js').Client} client
 */
function startFootballScheduler(client) {
  stopFootballScheduler();

  logger.info('[FootballScheduler] Menginisialisasi Football Info Scheduler (Heartbeat 60 detik, Active Watchlist)...');

  startupTimeout = setTimeout(async () => {
    logger.info('[FootballScheduler] Menjalankan pemeriksaan awal Football Info setelah startup...');
    await runSchedulerCycle(client);

    schedulerInterval = setInterval(async () => {
      await runSchedulerCycle(client);
    }, SCHEDULER_HEARTBEAT_MS);
  }, STARTUP_DELAY_MS);
}

/**
 * Menghentikan Football Scheduler dan membersihkan seluruh timer aktif
 */
function stopFootballScheduler() {
  if (startupTimeout) {
    clearTimeout(startupTimeout);
    startupTimeout = null;
  }
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
  }
  isCycleRunning = false;
  logger.info('[FootballScheduler] Football Info Scheduler dihentikan.');
}

/**
 * Memeriksa apakah scheduler sedang aktif berjalan
 * @returns {boolean}
 */
function isSchedulerActive() {
  return schedulerInterval !== null || startupTimeout !== null;
}

module.exports = {
  SCHEDULER_HEARTBEAT_MS,
  checkFootballForGuild,
  runSchedulerCycle,
  startFootballScheduler,
  stopFootballScheduler,
  isSchedulerActive,
  getTomorrowDateWib,
  isFixtureValidForProduction,
  calculateNextPollAt
};
