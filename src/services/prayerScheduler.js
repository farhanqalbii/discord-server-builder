/**
 * Discord Server Builder Bot - Prayer Scheduler
 * Mengelola interval pemeriksaan waktu sholat berkala yang ringan, aman, dan persisten.
 * Mendukung timezone lokal per server (WIB, WITA, WIT), penanganan pergantian hari,
 * serta pencegahan pengiriman pengingat duplikat atau pengingat basi setelah restart.
 */

const { getAllActivePrayerConfigs, getGuildPrayerConfig, saveGuildPrayerConfig } = require('./prayerConfig');
const { getPrayerTimesForDate, getRegionById } = require('./prayerApiService');
const {
  getLocalDateParts,
  publishOrUpdateScheduleMessage,
  sendPrayerReminder,
  sendFridayPrayerReminder
} = require('./prayerService');
const logger = require('../utils/logger');

// Interval pemeriksaan berkala (30 detik agar akurat menangkap pergantian menit)
const SCHEDULER_INTERVAL_MS = 30 * 1000;

// Batas toleransi keterlambatan (15 menit) untuk menghindari spam pengingat lama saat bot baru menyala
const GRACE_PERIOD_MINUTES = 15;

const PRAYER_KEYS = ['subuh', 'dzuhur', 'ashar', 'maghrib', 'isya'];

let schedulerInterval = null;
let isChecking = false;

/**
 * Menghitung selisih menit antara waktu target dan waktu saat ini (target - current)
 * @param {string} targetTime - 'HH:MM'
 * @param {string} currentTime - 'HH:MM'
 * @returns {number} Selisih menit (positif jika target di masa depan, negatif jika sudah lewat)
 */
function getMinuteDifference(targetTime, currentTime) {
  const [tH, tM] = targetTime.split(':').map(Number);
  const [cH, cM] = currentTime.split(':').map(Number);
  return (tH * 60 + tM) - (cH * 60 + cM);
}

/**
 * Memeriksa waktu sholat dan pembaruan jadwal untuk satu guild tertentu
 * @param {import('discord.js').Client} client 
 * @param {string} guildId 
 * @returns {Promise<void>}
 */
async function checkPrayerTimesForGuild(client, guildId) {
  const config = getGuildPrayerConfig(guildId);
  if (!config || config.enabled === false || !config.regionId || !config.channelId) {
    return;
  }

  const guild = client.guilds.cache.get(guildId);
  if (!guild) return;

  const timezone = config.timezone || 'Asia/Jakarta';
  const localParts = getLocalDateParts(new Date(), timezone);
  const todayDate = localParts.isoDate;
  const currentTime = localParts.timeStr;

  // 1. Periksa pergantian hari lokal: jika tanggal baru, perbarui embed jadwal
  if (config.lastScheduledLocalDate !== todayDate) {
    try {
      await publishOrUpdateScheduleMessage(guild, config);
    } catch (err) {
      logger.debug(`[SCHEDULER] Gagal auto-update embed jadwal harian untuk ${guild.name}: ${err.message}`);
    }
  }

  // 2. Ambil jadwal sholat hari ini
  let prayerTimes;
  try {
    prayerTimes = await getPrayerTimesForDate(config.regionId, todayDate);
  } catch (err) {
    logger.debug(`[SCHEDULER] Gagal mengambil jadwal sholat untuk ${guild.name}: ${err.message}`);
    return;
  }

  // 3. Evaluasi pengingat khusus persiapan salat Jumat (30 menit sebelum waktu Dzuhur pada hari Jumat)
  const isFridayToday = Boolean(localParts.isFriday);
  const isFridayReminderEnabled = config.fridayReminderEnabled !== false;
  const minutesBefore = typeof config.fridayReminderMinutesBefore === 'number'
    ? config.fridayReminderMinutesBefore
    : 30;

  if (isFridayToday && isFridayReminderEnabled && prayerTimes.dzuhur) {
    // Selisih menit antara waktu Dzuhur dan waktu saat ini (dzuhur - current)
    // Pengingat dikirim saat selisih waktu menuju Dzuhur <= minutesBefore (misal: <= 30 menit)
    // dan belum melewati waktu Dzuhur itu sendiri (diffToDzuhur > 0)
    // serta dalam batas toleransi (diffToDzuhur >= minutesBefore - GRACE_PERIOD_MINUTES)
    const diffToDzuhur = getMinuteDifference(prayerTimes.dzuhur, currentTime);

    if (diffToDzuhur <= minutesBefore && diffToDzuhur >= (minutesBefore - GRACE_PERIOD_MINUTES)) {
      try {
        await sendFridayPrayerReminder(guild, config, prayerTimes.dzuhur, todayDate, minutesBefore);
      } catch (err) {
        logger.error(`[SCHEDULER] Gagal mengirim pengingat persiapan Jumat untuk ${guild.name}:`, err.message);
      }
    }
  }

  // 4. Evaluasi kelima waktu sholat reguler
  for (const key of PRAYER_KEYS) {
    const pTime = prayerTimes[key];
    if (!pTime) continue;

    // Hitung selisih: berapa menit waktu sholat ini dari waktu sekarang
    // Jika diff <= 0, artinya waktu sholat sudah masuk atau baru saja lewat
    const diff = getMinuteDifference(pTime, currentTime);

    // Waktu sholat sudah tiba (diff <= 0) dan belum lewat batas toleransi (diff >= -GRACE_PERIOD_MINUTES)
    if (diff <= 0 && diff >= -GRACE_PERIOD_MINUTES) {
      try {
        await sendPrayerReminder(guild, config, key, pTime, todayDate);
      } catch (err) {
        logger.error(`[SCHEDULER] Gagal mengirim reminder ${key} untuk ${guild.name}:`, err.message);
      }
    }
  }
}

/**
 * Menjalankan siklus pemeriksaan untuk seluruh guild yang mengaktifkan fitur prayer
 * @param {import('discord.js').Client} client 
 */
async function runSchedulerCycle(client) {
  if (isChecking) return;
  isChecking = true;

  try {
    const activeConfigs = getAllActivePrayerConfigs();
    for (const config of activeConfigs) {
      try {
        await checkPrayerTimesForGuild(client, config.guildId);
      } catch (err) {
        logger.debug(`[SCHEDULER] Error memeriksa guild ${config.guildId}: ${err.message}`);
      }
    }
  } catch (err) {
    logger.error('[SCHEDULER] Error pada runSchedulerCycle:', err);
  } finally {
    isChecking = false;
  }
}

/**
 * Memulai scheduler pengingat sholat (hanya satu interval yang aktif)
 * @param {import('discord.js').Client} client 
 * @param {number} [intervalMs]
 */
function startPrayerScheduler(client, intervalMs = SCHEDULER_INTERVAL_MS) {
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
  }

  logger.info('[SCHEDULER] Memulai Prayer Reminder Scheduler (interval: ' + (intervalMs / 1000) + 's)...');

  // Jalankan siklus pertama segera saat bot startup
  setTimeout(() => {
    runSchedulerCycle(client).catch(err => {
      logger.error('[SCHEDULER] Error pada inisialisasi awal:', err);
    });
  }, 2000);

  // Interval berulang
  schedulerInterval = setInterval(() => {
    runSchedulerCycle(client).catch(err => {
      logger.error('[SCHEDULER] Error pada interval:', err);
    });
  }, intervalMs);

  return schedulerInterval;
}

/**
 * Menghentikan scheduler
 */
function stopPrayerScheduler() {
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
    logger.info('[SCHEDULER] Prayer Reminder Scheduler dihentikan.');
  }
}

/**
 * Memeriksa apakah scheduler sedang aktif berjalan
 * @returns {boolean}
 */
function isSchedulerRunning() {
  return Boolean(schedulerInterval);
}

module.exports = {
  SCHEDULER_INTERVAL_MS,
  GRACE_PERIOD_MINUTES,
  getMinuteDifference,
  checkPrayerTimesForGuild,
  runSchedulerCycle,
  startPrayerScheduler,
  stopPrayerScheduler,
  isSchedulerRunning
};
