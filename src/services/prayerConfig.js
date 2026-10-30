/**
 * Discord Server Builder Bot - Prayer Configuration Storage
 * Menyimpan konfigurasi jadwal sholat dan pengingat per Guild secara persisten di data/prayer-config.json.
 * Menggunakan mekanisme file lock untuk mencegah race condition pada pembacaan/penulisan paralel.
 */

const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger');

const CONFIG_DIR = path.join(process.cwd(), 'data');
const CONFIG_FILE = path.join(CONFIG_DIR, 'prayer-config.json');
const LOCK_FILE = path.join(CONFIG_DIR, 'prayer-config.lock');

/**
 * Memastikan direktori data/ tersedia
 */
function ensureDirExists() {
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
  }
}

/**
 * Mengakuisisi lockfile secara atomik
 */
function acquireLock(timeoutMs = 3000) {
  ensureDirExists();
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const fd = fs.openSync(LOCK_FILE, 'wx');
      fs.closeSync(fd);
      return true;
    } catch (e) {
      try {
        const stats = fs.statSync(LOCK_FILE);
        if (Date.now() - stats.mtimeMs > 5000) {
          fs.unlinkSync(LOCK_FILE);
          continue;
        }
      } catch {}
      const waitTill = Date.now() + 10;
      while (Date.now() < waitTill) {}
    }
  }
  return false;
}

/**
 * Melepaskan lockfile
 */
function releaseLock() {
  try {
    if (fs.existsSync(LOCK_FILE)) {
      fs.unlinkSync(LOCK_FILE);
    }
  } catch {}
}

/**
 * Membaca seluruh konfigurasi prayer dari disk
 * @returns {Record<string, object>}
 */
function loadAllPrayerConfigs() {
  ensureDirExists();
  if (!fs.existsSync(CONFIG_FILE)) {
    return {};
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
      if (!raw || raw.trim() === '') return {};
      return JSON.parse(raw);
    } catch (err) {
      if (attempt === 4) {
        logger.error('Gagal membaca data/prayer-config.json:', err.message);
        return {};
      }
      const waitTill = Date.now() + 15;
      while (Date.now() < waitTill) {}
    }
  }
  return {};
}

/**
 * Menyimpan seluruh konfigurasi prayer ke disk
 * @param {Record<string, object>} configs 
 */
function saveAllPrayerConfigs(configs) {
  ensureDirExists();
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(configs, null, 2), 'utf8');
  } catch (err) {
    logger.error('Gagal menulis data/prayer-config.json:', err.message);
  }
}

/**
 * Mengambil konfigurasi pengingat sholat untuk guild tertentu
 * @param {string} guildId 
 * @returns {object|null}
 */
function getGuildPrayerConfig(guildId) {
  if (!guildId) return null;
  acquireLock();
  try {
    const configs = loadAllPrayerConfigs();
    return configs[guildId] || null;
  } finally {
    releaseLock();
  }
}

/**
 * Menyimpan atau memperbarui konfigurasi pengingat sholat untuk guild tertentu
 * @param {string} guildId 
 * @param {object} newConfig 
 * @returns {object}
 */
function saveGuildPrayerConfig(guildId, newConfig) {
  if (!guildId) throw new Error('guildId diperlukan untuk menyimpan konfigurasi prayer.');
  acquireLock();
  try {
    const configs = loadAllPrayerConfigs();
    const existing = configs[guildId] || {};

    configs[guildId] = {
      ...existing,
      ...newConfig,
      guildId,
      updatedAt: new Date().toISOString()
    };

    saveAllPrayerConfigs(configs);
    return configs[guildId];
  } finally {
    releaseLock();
  }
}

/**
 * Menghapus konfigurasi pengingat sholat untuk guild tertentu
 * @param {string} guildId 
 * @returns {boolean}
 */
function deleteGuildPrayerConfig(guildId) {
  if (!guildId) return false;
  acquireLock();
  try {
    const configs = loadAllPrayerConfigs();
    if (configs[guildId]) {
      delete configs[guildId];
      saveAllPrayerConfigs(configs);
      return true;
    }
    return false;
  } finally {
    releaseLock();
  }
}

/**
 * Mengambil daftar seluruh konfigurasi prayer yang aktif
 * @returns {Array<object>}
 */
function getAllActivePrayerConfigs() {
  acquireLock();
  try {
    const configs = loadAllPrayerConfigs();
    return Object.values(configs).filter(
      cfg => cfg && cfg.enabled !== false && cfg.regionId && cfg.channelId
    );
  } finally {
    releaseLock();
  }
}

/**
 * Mencatat bahwa waktu sholat tertentu telah dikirim pada tanggal lokal tertentu
 * @param {string} guildId 
 * @param {string} localDate - Format YYYY-MM-DD
 * @param {string} prayerKey - 'subuh' | 'dzuhur' | 'ashar' | 'maghrib' | 'isya'
 * @param {object} [metadata]
 */
function recordPrayerSent(guildId, localDate, prayerKey, metadata = {}) {
  if (!guildId || !localDate || !prayerKey) return null;
  acquireLock();
  try {
    const configs = loadAllPrayerConfigs();
    const existing = configs[guildId] || {};
    const sentHistory = existing.lastSentPrayerByDate || {};

    // Bersihkan tanggal yang sudah lebih dari 7 hari lalu agar file tetap ringan
    const cleanedHistory = {};
    const dates = Object.keys(sentHistory).sort();
    const recentDates = dates.slice(-7);
    for (const d of recentDates) {
      cleanedHistory[d] = sentHistory[d];
    }

    if (!cleanedHistory[localDate]) {
      cleanedHistory[localDate] = {};
    }

    cleanedHistory[localDate][prayerKey] = {
      sentAt: new Date().toISOString(),
      ...metadata
    };

    configs[guildId] = {
      ...existing,
      lastSentPrayerByDate: cleanedHistory,
      updatedAt: new Date().toISOString()
    };

    saveAllPrayerConfigs(configs);
    return configs[guildId];
  } finally {
    releaseLock();
  }
}

/**
 * Memeriksa apakah waktu sholat tertentu sudah pernah dikirim pada tanggal lokal tertentu
 * @param {string} guildId 
 * @param {string} localDate - Format YYYY-MM-DD
 * @param {string} prayerKey - 'subuh' | 'dzuhur' | 'ashar' | 'maghrib' | 'isya'
 * @returns {boolean}
 */
function isPrayerSentToday(guildId, localDate, prayerKey) {
  const config = getGuildPrayerConfig(guildId);
  if (!config || !config.lastSentPrayerByDate) return false;
  const todayRecords = config.lastSentPrayerByDate[localDate];
  if (!todayRecords) return false;
  return Boolean(todayRecords[prayerKey]);
}

/**
 * Menandai waktu-waktu sholat yang telah berlalu hari ini sebagai "handled / passed"
 * Digunakan saat setup pertama kali atau saat pergantian daerah agar tidak mengirimkan pengingat lama
 * @param {string} guildId 
 * @param {string} localDate 
 * @param {Record<string, string>} prayerTimes - e.g. { subuh: '04:15', dzuhur: '11:56', ... }
 * @param {string} currentLocalTime - e.g. '13:00'
 */
function markPastPrayersAsHandled(guildId, localDate, prayerTimes, currentLocalTime) {
  if (!guildId || !localDate || !prayerTimes || !currentLocalTime) return;
  acquireLock();
  try {
    const configs = loadAllPrayerConfigs();
    const existing = configs[guildId] || {};
    const sentHistory = existing.lastSentPrayerByDate || {};

    if (!sentHistory[localDate]) {
      sentHistory[localDate] = {};
    }

    for (const [key, timeStr] of Object.entries(prayerTimes)) {
      if (['subuh', 'dzuhur', 'ashar', 'maghrib', 'isya'].includes(key)) {
        if (timeStr <= currentLocalTime) {
          sentHistory[localDate][key] = {
            sentAt: new Date().toISOString(),
            status: 'handled_past',
            time: timeStr
          };
        }
      }
    }

    // Tangani juga pengingat persiapan Jumat jika waktu 30 menit sebelum dzuhur sudah terlewati
    if (prayerTimes.dzuhur) {
      const [dH, dM] = prayerTimes.dzuhur.split(':').map(Number);
      const [cH, cM] = currentLocalTime.split(':').map(Number);
      const diffToDzuhur = (dH * 60 + dM) - (cH * 60 + cM);
      // Jika diffToDzuhur <= 30 (misal sudah 15 menit sebelum dzuhur atau sudah lewat), tandai sudah berlalu
      if (diffToDzuhur < 30) {
        sentHistory[localDate]['friday_preparation'] = {
          sentAt: new Date().toISOString(),
          status: 'handled_past',
          time: prayerTimes.dzuhur
        };
      }
    }

    configs[guildId] = {
      ...existing,
      lastSentPrayerByDate: sentHistory,
      updatedAt: new Date().toISOString()
    };

    saveAllPrayerConfigs(configs);
  } finally {
    releaseLock();
  }
}

module.exports = {
  CONFIG_FILE,
  LOCK_FILE,
  loadAllPrayerConfigs,
  saveAllPrayerConfigs,
  getGuildPrayerConfig,
  saveGuildPrayerConfig,
  deleteGuildPrayerConfig,
  getAllActivePrayerConfigs,
  recordPrayerSent,
  isPrayerSentToday,
  markPastPrayersAsHandled
};
