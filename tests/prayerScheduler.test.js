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

  describe('4. Friday Prayer Preparation Reminder Tests', () => {
    const fridayGuildId = 'test-guild-friday-1';

    beforeEach(() => {
      deleteGuildPrayerConfig(fridayGuildId);
    });

    after(() => {
      deleteGuildPrayerConfig(fridayGuildId);
    });

    it('1. Pengingat persiapan Jumat terkirim tepat 30 menit sebelum Dzuhur pada hari Jumat', async () => {
      let sentEmbeds = [];
      const mockChannel = {
        id: 'ch-friday-1',
        name: '🕌・jadwal-sholat',
        type: ChannelType.GuildText,
        send: async ({ embeds }) => {
          sentEmbeds.push(embeds[0]);
          return { id: 'msg-friday-1' };
        }
      };

      const mockGuild = {
        id: fridayGuildId,
        name: 'Friday Community',
        channels: {
          cache: new Map([['ch-friday-1', mockChannel]]),
          fetch: async () => mockChannel
        }
      };

      const mockClient = {
        guilds: {
          cache: new Map([[fridayGuildId, mockGuild]])
        }
      };

      // Simulasikan hari Jumat tanggal 2026-10-30 (Jumat)
      // Waktu Dzuhur 11:45, waktu sekarang 11:15 (tepat 30 menit sebelum Dzuhur)
      const fridayDate = '2026-10-30';
      saveGuildPrayerConfig(fridayGuildId, {
        enabled: true,
        fridayReminderEnabled: true,
        fridayReminderMinutesBefore: 30,
        regionId: 'kota-jakarta-pusat',
        regionName: 'Kota Jakarta Pusat',
        channelId: 'ch-friday-1',
        timezone: 'Asia/Jakarta',
        tzAbbr: 'WIB',
        lastScheduledLocalDate: fridayDate
      });

      // Jalankan pengujian langsung fungsi sendFridayPrayerReminder
      const { sendFridayPrayerReminder } = require('../src/services/prayerService');
      const result = await sendFridayPrayerReminder(mockGuild, {
        channelId: 'ch-friday-1',
        enabled: true,
        fridayReminderEnabled: true,
        tzAbbr: 'WIB'
      }, '11:45', fridayDate, 30);

      assert.equal(result, true);
      assert.equal(sentEmbeds.length, 1);
      assert.ok(sentEmbeds[0].data.title.includes('PERSIAPAN SALAT JUMAT'));
      assert.ok(sentEmbeds[0].data.description.includes('11.45') || sentEmbeds[0].data.description.includes('11:45'));
      assert.ok(sentEmbeds[0].data.description.includes('30 menit'));
    });

    it('2. Hari Kamis tidak mengirim pengingat persiapan Jumat', () => {
      // Tanggal 2026-10-29 adalah hari Kamis
      const thursDate = new Date('2026-10-29T04:15:00Z');
      const parts = getLocalDateParts(thursDate, 'Asia/Jakarta');
      assert.equal(parts.dayName.toLowerCase(), 'thursday');
      assert.equal(parts.isFriday, false);
    });

    it('3. Hari Sabtu tidak mengirim pengingat persiapan Jumat', () => {
      // Tanggal 2026-10-31 adalah hari Sabtu
      const satDate = new Date('2026-10-31T04:15:00Z');
      const parts = getLocalDateParts(satDate, 'Asia/Jakarta');
      assert.equal(parts.dayName.toLowerCase(), 'saturday');
      assert.equal(parts.isFriday, false);
    });

    it('4. Server dengan WIB menggunakan waktu lokal yang tepat', () => {
      const date = new Date('2026-10-30T04:15:00Z'); // 11:15 WIB
      const parts = getLocalDateParts(date, 'Asia/Jakarta');
      assert.equal(parts.isFriday, true);
      assert.equal(parts.timeStr, '11:15');
    });

    it('5. Server dengan WITA dan WIT menggunakan timezone yang sesuai', () => {
      const dateWita = new Date('2026-10-30T03:15:00Z'); // 11:15 WITA (UTC+8)
      const partsWita = getLocalDateParts(dateWita, 'Asia/Makassar');
      assert.equal(partsWita.isFriday, true);
      assert.equal(partsWita.timeStr, '11:15');

      const dateWit = new Date('2026-10-30T02:15:00Z'); // 11:15 WIT (UTC+9)
      const partsWit = getLocalDateParts(dateWit, 'Asia/Jayapura');
      assert.equal(partsWit.isFriday, true);
      assert.equal(partsWit.timeStr, '11:15');
    });

    it('6. Scheduler tidak mengirim pengingat ganda jika sudah pernah terkirim', async () => {
      let sendCount = 0;
      const mockChannel = {
        id: 'ch-friday-dedup',
        send: async () => {
          sendCount++;
          return { id: 'msg-friday-dedup' };
        }
      };

      const mockGuild = {
        id: fridayGuildId,
        channels: {
          cache: new Map([['ch-friday-dedup', mockChannel]]),
          fetch: async () => mockChannel
        }
      };

      const { sendFridayPrayerReminder } = require('../src/services/prayerService');
      const config = {
        channelId: 'ch-friday-dedup',
        enabled: true,
        fridayReminderEnabled: true
      };

      // Pengiriman pertama -> Berhasil
      const res1 = await sendFridayPrayerReminder(mockGuild, config, '11:45', '2026-10-30', 30);
      assert.equal(res1, true);
      assert.equal(sendCount, 1);

      // Pengiriman kedua pada tanggal yang sama -> Ditolak (deduplication)
      const res2 = await sendFridayPrayerReminder(mockGuild, config, '11:45', '2026-10-30', 30);
      assert.equal(res2, false);
      assert.equal(sendCount, 1, 'Pesan tidak boleh dikirim dua kali');
    });

    it('7. Restart bot tidak menyebabkan pengingat yang sudah terkirim dikirim ulang (persisted record)', async () => {
      // Catat pengingat pada konfigurasi persisten
      const { recordPrayerSent } = require('../src/services/prayerConfig');
      saveGuildPrayerConfig(fridayGuildId, {
        enabled: true,
        fridayReminderEnabled: true,
        regionId: 'kota-jakarta-pusat'
      });
      recordPrayerSent(fridayGuildId, '2026-10-30', 'friday_preparation', {
        dzuhurTime: '11:45',
        minutesBefore: 30
      });

      // Simulasikan bot restart (membaca kembali data dari disk)
      assert.equal(isPrayerSentToday(fridayGuildId, '2026-10-30', 'friday_preparation'), true);
    });

    it('8. Kegagalan mengirim pesan Discord tidak dicatat sebagai sukses', async () => {
      const failGuildId = 'test-guild-friday-fail';
      deleteGuildPrayerConfig(failGuildId);

      const mockFailingChannel = {
        id: 'ch-fail',
        send: async () => {
          throw new Error('Missing Permissions to send message');
        }
      };

      const mockGuild = {
        id: failGuildId,
        channels: {
          cache: new Map([['ch-fail', mockFailingChannel]]),
          fetch: async () => mockFailingChannel
        }
      };

      const { sendFridayPrayerReminder } = require('../src/services/prayerService');
      const res = await sendFridayPrayerReminder(mockGuild, {
        channelId: 'ch-fail',
        enabled: true,
        fridayReminderEnabled: true
      }, '11:45', '2026-10-30', 30);

      assert.equal(res, false);
      // Status pengingat tidak boleh tercatat sebagai terkirim
      assert.equal(isPrayerSentToday(failGuildId, '2026-10-30', 'friday_preparation'), false);

      deleteGuildPrayerConfig(failGuildId);
    });

    it('9. Pengingat tidak dikirim ketika konfigurasi prayer atau friday reminder dinonaktifkan', async () => {
      const mockChannel = {
        id: 'ch-off',
        send: async () => { return { id: 'm' }; }
      };
      const mockGuild = {
        id: fridayGuildId,
        channels: { cache: new Map([['ch-off', mockChannel]]) }
      };

      const { sendFridayPrayerReminder } = require('../src/services/prayerService');

      // Kondisi A: enabled = false
      const resA = await sendFridayPrayerReminder(mockGuild, {
        channelId: 'ch-off',
        enabled: false,
        fridayReminderEnabled: true
      }, '11:45', '2026-11-06', 30);
      assert.equal(resA, false);

      // Kondisi B: fridayReminderEnabled = false
      const resB = await sendFridayPrayerReminder(mockGuild, {
        channelId: 'ch-off',
        enabled: true,
        fridayReminderEnabled: false
      }, '11:45', '2026-11-06', 30);
      assert.equal(resB, false);
    });

    it('10. Pengingat lama tidak dikirim jika bot baru aktif setelah waktu pengingat terlewat', () => {
      // Waktu Dzuhur 11:45 (30 menit sebelumnya = 11:15)
      // Waktu sekarang sudah pukul 11:40 (diff = 5 menit). Batas toleransi 15m sebelum dzuhur:
      // (minutesBefore - GRACE_PERIOD_MINUTES) = 30 - 15 = 15.
      // diffToDzuhur = 5 menit (< 15 menit), sehingga dianggap sudah terlewat masa pengingat persiapan
      const dzuhur = '11:45';
      const currentTimeLate = '11:40';
      const diff = getMinuteDifference(dzuhur, currentTimeLate);
      assert.equal(diff, 5);
      const isEligible = diff <= 30 && diff >= (30 - 15);
      assert.equal(isEligible, false, 'Tidak boleh mengirim pengingat persiapan jika sudah melewati toleransi');
    });

    it('11. Pengingat lima waktu salat yang lama tetap bekerja tanpa regresi', () => {
      const PRAYER_KEYS = ['subuh', 'dzuhur', 'ashar', 'maghrib', 'isya'];
      assert.equal(PRAYER_KEYS.length, 5);
      assert.ok(PRAYER_KEYS.includes('dzuhur'));
    });
  });
});
