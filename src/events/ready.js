/**
 * Discord Server Builder Bot - Ready Event
 * Dijalankan sekali saat bot berhasil login dan online.
 */

const { Events, ActivityType } = require('discord.js');
const { getAllActiveGuildStats } = require('../services/statsConfig');
const { updateStatsChannels } = require('../services/statsService');
const { startPrayerScheduler } = require('../services/prayerScheduler');
const { startRecommendationScheduler } = require('../services/recommendationScheduler');
const { startFootballScheduler } = require('../services/footballScheduler');
const logger = require('../utils/logger');

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    logger.success(`Bot berhasil online sebagai ${client.user.tag} (ID: ${client.user.id})`);
    logger.info(`Terhubung ke ${client.guilds.cache.size} server Discord.`);

    // Pasang status aktivitas bot
    client.user.setPresence({
      activities: [
        {
          name: 'Membangun Server | /setup',
          type: ActivityType.Custom,
          state: 'Ketik /setup untuk membangun server'
        }
      ],
      status: 'online'
    });

    // Inisialisasi dan sinkronisasi channel statistik untuk seluruh server yang aktif
    const activeConfigs = getAllActiveGuildStats();
    if (activeConfigs.length > 0) {
      logger.info(`Memeriksa dan menyinkronkan statistik untuk ${activeConfigs.length} server...`);
      for (const config of activeConfigs) {
        const guild = client.guilds.cache.get(config.guildId);
        if (guild) {
          try {
            await updateStatsChannels(guild);
          } catch (err) {
            logger.warn(`Gagal menyinkronkan stats pada startup untuk ${guild.name}: ${err.message}`);
          }
        }
      }
    }

    // Interval fallback pembaruan berkala setiap 10 menit
    const FALLBACK_INTERVAL_MS = 10 * 60 * 1000;
    setInterval(async () => {
      const activeList = getAllActiveGuildStats();
      for (const config of activeList) {
        const guild = client.guilds.cache.get(config.guildId);
        if (guild) {
          try {
            await updateStatsChannels(guild);
          } catch (err) {
            logger.debug(`Fallback sync error [${guild.name}]: ${err.message}`);
          }
        }
      }
    }, FALLBACK_INTERVAL_MS);

    // Inisialisasi Prayer Reminder Scheduler untuk seluruh server
    try {
      startPrayerScheduler(client);
    } catch (prayerErr) {
      logger.error('Gagal memulai prayer reminder scheduler:', prayerErr.message);
    }

    // Inisialisasi Autonomous Recommendation Assistant Scheduler untuk seluruh server
    try {
      startRecommendationScheduler(client);
    } catch (recErr) {
      logger.error('Gagal memulai recommendation scheduler:', recErr.message);
    }

    // Inisialisasi Football Info Scheduler (Persib & Man City) untuk seluruh server
    try {
      startFootballScheduler(client);
    } catch (footErr) {
      logger.error('Gagal memulai football info scheduler:', footErr.message);
    }

    // Inisialisasi header panduan di #moderation-logs untuk seluruh server jika channel masih kosong
    try {
      const { ensureModLogHeader } = require('../services/modLogService');
      for (const guild of client.guilds.cache.values()) {
        ensureModLogHeader(guild).catch(() => {});
      }
    } catch (modLogErr) {
      logger.debug('Gagal inisialisasi header moderation logs:', modLogErr.message);
    }
  }
};
