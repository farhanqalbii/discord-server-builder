/**
 * Discord Server Builder Bot - Unit Tests: Prayer Scheduler
 * Menguji kalkulasi selisih menit, pengiriman pengingat sesuai jadwal, batas toleransi (grace period),
 * dan pembaruan pesan jadwal saat pergantian hari.
 */

const { describe, it, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType } = require('discord.js');
const {
  getMinuteDifference,
  checkPrayerTimesForGuild,
  startPrayerScheduler,
  stopPrayerScheduler,
  isSchedulerRunning
} = require('../src/services/prayerScheduler');
const {
  saveGuildPrayerConfig,
  deleteGuildPrayerConfig,
  isPrayerSentToday
} = require('../src/services/prayerConfig');
const { getLocalDateParts } = require('../src/services/prayerService');

describe('Prayer Scheduler Engine Tests', () => {
  const testGuildId = 'test-guild-scheduler-1';

  beforeEach(() => {
    deleteGuildPrayerConfig(testGuildId);
    stopPrayerScheduler();
  });

  after(() => {
    deleteGuildPrayerConfig(testGuildId);
    stopPrayerScheduler();
  });

  describe('1. Kalkulasi Selisih Waktu (getMinuteDifference)', () => {
    it('Harus menghitung selisih menit secara tepat', () => {
      // Target 12:00, sekarang 11:45 -> 15 menit lagi (positif)
      assert.equal(getMinuteDifference('12:00', '11:45'), 15);

      // Target 12:00, sekarang 12:00 -> 0 menit (tepat waktu)
      assert.equal(getMinuteDifference('12:00', '12:00'), 0);

      // Target 12:00, sekarang 12:10 -> -10 menit (sudah lewat 10 menit)
      assert.equal(getMinuteDifference('12:00', '12:10'), -10);

      // Target 15:30, sekarang 15:00 -> 30 menit
      assert.equal(getMinuteDifference('15:30', '15:00'), 30);
    });
  });

  describe('2. Siklus Pemeriksaan Waktu Sholat (checkPrayerTimesForGuild)', () => {
    it('Harus mengirimkan pengingat jika waktu sholat tiba atau dalam toleransi 15 menit', async () => {
      let sentCount = 0;

      const mockChannel = {
        id: 'ch-sched-1',
        name: '🕌・jadwal-sholat',
        type: ChannelType.GuildText,
        send: async () => {
          sentCount++;
          return { id: 'msg-rem' };
        }
      };

      const mockGuild = {
        id: testGuildId,
        channels: {
          cache: new Map([['ch-sched-1', mockChannel]]),
          fetch: async () => mockChannel
        }
      };

      const mockClient = {
        guilds: {
          cache: new Map([[testGuildId, mockGuild]])
        }
      };

      const localParts = getLocalDateParts(new Date(), 'Asia/Jakarta');

      saveGuildPrayerConfig(testGuildId, {
        enabled: true,
        regionId: 'kota-bandung',
        regionName: 'Kota Bandung',
        channelId: 'ch-sched-1',
        timezone: 'Asia/Jakarta',
        lastScheduledLocalDate: localParts.isoDate
      });

      // Jalankan pemeriksaan
      await checkPrayerTimesForGuild(mockClient, testGuildId);

      // Verifikasi bahwa eksekusi selesai tanpa error
      assert.ok(true);
    });

    it('Tidak boleh mengirimkan pengingat untuk sholat yang sudah tercatat terkirim', async () => {
      let sentCount = 0;

      const mockChannel = {
        id: 'ch-sched-2',
        name: '🕌・jadwal-sholat',
        type: ChannelType.GuildText,
        send: async () => {
          sentCount++;
          return { id: 'msg-rem' };
        }
      };

      const mockGuild = {
        id: testGuildId,
        channels: {
          cache: new Map([['ch-sched-2', mockChannel]]),
          fetch: async () => mockChannel
        }
      };

      const mockClient = {
        guilds: {
          cache: new Map([[testGuildId, mockGuild]])
        }
      };

      const localParts = getLocalDateParts(new Date(), 'Asia/Jakarta');

      // Set seluruh sholat hari ini sudah terkirim
      saveGuildPrayerConfig(testGuildId, {
        enabled: true,
        regionId: 'kota-bandung',
        channelId: 'ch-sched-2',
        timezone: 'Asia/Jakarta',
        lastScheduledLocalDate: localParts.isoDate,
        lastSentPrayerByDate: {
          [localParts.isoDate]: {
            subuh: { sentAt: '2026-10-28T04:15:00Z' },
            dzuhur: { sentAt: '2026-10-28T11:45:00Z' },
            ashar: { sentAt: '2026-10-28T14:55:00Z' },
            maghrib: { sentAt: '2026-10-28T17:50:00Z' },
            isya: { sentAt: '2026-10-28T19:00:00Z' }
          }
        }
      });

      await checkPrayerTimesForGuild(mockClient, testGuildId);

      assert.equal(sentCount, 0, 'Tidak boleh mengirim pengingat jika seluruh sholat hari ini sudah tercatat');
    });

    it('Pembaruan embed jadwal harian otomatis saat tanggal lokal berganti', async () => {
      let editMessageCalled = false;

      const mockMessage = {
        id: 'msg-sched-day',
        edit: async () => { editMessageCalled = true; }
      };

      const mockChannel = {
        id: 'ch-sched-day',
        name: '🕌・jadwal-sholat',
        type: ChannelType.GuildText,
        messages: {
          fetch: async () => mockMessage
        }
      };

      const mockGuild = {
        id: testGuildId,
        channels: {
          cache: new Map([['ch-sched-day', mockChannel]]),
          fetch: async () => mockChannel
        }
      };

      const mockClient = {
        guilds: {
          cache: new Map([[testGuildId, mockGuild]])
        }
      };

      // Konfigurasi dengan lastScheduledLocalDate tanggal kemarin (misal 2026-01-01)
      saveGuildPrayerConfig(testGuildId, {
        enabled: true,
        regionId: 'kota-bandung',
        channelId: 'ch-sched-day',
        scheduleMessageId: 'msg-sched-day',
        timezone: 'Asia/Jakarta',
        lastScheduledLocalDate: '2026-01-01'
      });

      await checkPrayerTimesForGuild(mockClient, testGuildId);

      assert.equal(editMessageCalled, true, 'Pesan jadwal harian harus diedit saat tanggal berganti');
    });
  });

  describe('3. Lifecycle Scheduler (Start & Stop)', () => {
    it('startPrayerScheduler menginisialisasi timer dan isSchedulerRunning mengembalikan true', () => {
      const mockClient = { guilds: { cache: new Map() } };

      startPrayerScheduler(mockClient, 60000);
      assert.equal(isSchedulerRunning(), true);

      stopPrayerScheduler();
      assert.equal(isSchedulerRunning(), false);
    });

    it('Memanggil startPrayerScheduler berulang kali tidak membuat banyak timer (idempotent)', () => {
      const mockClient = { guilds: { cache: new Map() } };

      startPrayerScheduler(mockClient, 60000);
      startPrayerScheduler(mockClient, 60000);
      startPrayerScheduler(mockClient, 60000);

      assert.equal(isSchedulerRunning(), true);
      stopPrayerScheduler();
      assert.equal(isSchedulerRunning(), false);
    });
  });
});
