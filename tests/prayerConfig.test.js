/**
 * Discord Server Builder Bot - Unit Tests: Prayer Configuration Storage
 * Menguji persistensi data/prayer-config.json, lockfile, dan pencatatan riwayat pengingat sholat.
 */

const { describe, it, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const {
  CONFIG_FILE,
  getGuildPrayerConfig,
  saveGuildPrayerConfig,
  deleteGuildPrayerConfig,
  getAllActivePrayerConfigs,
  recordPrayerSent,
  isPrayerSentToday,
  markPastPrayersAsHandled
} = require('../src/services/prayerConfig');

describe('Prayer Config Persistent Storage Tests', () => {
  const testGuildId = 'test-guild-prayer-config-1';

  beforeEach(() => {
    deleteGuildPrayerConfig(testGuildId);
  });

  after(() => {
    deleteGuildPrayerConfig(testGuildId);
  });

  it('Harus menyimpan dan membaca konfigurasi prayer per guild secara persisten', () => {
    const saved = saveGuildPrayerConfig(testGuildId, {
      enabled: true,
      regionId: 'kota-bandung',
      regionName: 'Kota Bandung',
      province: 'Jawa Barat',
      timezone: 'Asia/Jakarta',
      tzAbbr: 'WIB',
      channelId: 'ch-prayer-123'
    });

    assert.equal(saved.regionId, 'kota-bandung');
    assert.equal(saved.enabled, true);

    const loaded = getGuildPrayerConfig(testGuildId);
    assert.ok(loaded);
    assert.equal(loaded.regionId, 'kota-bandung');
    assert.equal(loaded.regionName, 'Kota Bandung');
    assert.equal(loaded.channelId, 'ch-prayer-123');
    assert.ok(loaded.updatedAt);
  });

  it('Memperbarui konfigurasi tidak boleh menghapus field yang sudah ada sebelumnya', () => {
    saveGuildPrayerConfig(testGuildId, {
      enabled: true,
      regionId: 'kota-bandung',
      regionName: 'Kota Bandung',
      channelId: 'ch-prayer-123',
      customNotes: 'Jangan hapus field ini'
    });

    // Perbarui hanya nama daerah dan regionId
    saveGuildPrayerConfig(testGuildId, {
      regionId: 'kota-surabaya',
      regionName: 'Kota Surabaya'
    });

    const loaded = getGuildPrayerConfig(testGuildId);
    assert.equal(loaded.regionId, 'kota-surabaya');
    assert.equal(loaded.regionName, 'Kota Surabaya');
    assert.equal(loaded.channelId, 'ch-prayer-123', 'channelId harus tetap bertahan');
    assert.equal(loaded.customNotes, 'Jangan hapus field ini', 'Field kustom lain harus tetap utuh');
  });

  it('Harus mencatat riwayat pengingat sholat yang sudah terkirim (isPrayerSentToday & recordPrayerSent)', () => {
    const today = '2026-10-28';
    assert.equal(isPrayerSentToday(testGuildId, today, 'subuh'), false);

    recordPrayerSent(testGuildId, today, 'subuh', { time: '04:15' });

    assert.equal(isPrayerSentToday(testGuildId, today, 'subuh'), true);
    assert.equal(isPrayerSentToday(testGuildId, today, 'dzuhur'), false);

    // Tanggal yang berbeda harus false
    assert.equal(isPrayerSentToday(testGuildId, '2026-10-29', 'subuh'), false);
  });

  it('markPastPrayersAsHandled harus menandai waktu yang sudah lewat agar tidak terkirim duplikat', () => {
    const today = '2026-10-28';
    const prayerTimes = {
      subuh: '04:15',
      dzuhur: '11:45',
      ashar: '14:55',
      maghrib: '17:50',
      isya: '19:00'
    };

    // Waktu saat ini pukul 13:00 (Subuh dan Dzuhur sudah lewat)
    markPastPrayersAsHandled(testGuildId, today, prayerTimes, '13:00');

    assert.equal(isPrayerSentToday(testGuildId, today, 'subuh'), true, 'Subuh harus ditandai sudah lewat');
    assert.equal(isPrayerSentToday(testGuildId, today, 'dzuhur'), true, 'Dzuhur harus ditandai sudah lewat');
    assert.equal(isPrayerSentToday(testGuildId, today, 'ashar'), false, 'Ashar di masa depan belum boleh ditandai');
    assert.equal(isPrayerSentToday(testGuildId, today, 'maghrib'), false, 'Maghrib di masa depan belum boleh ditandai');
  });

  it('getAllActivePrayerConfigs hanya mengembalikan konfigurasi yang aktif dan memiliki channelId & regionId', () => {
    const guildActive = 'test-guild-active-prayer';
    const guildDisabled = 'test-guild-disabled-prayer';

    saveGuildPrayerConfig(guildActive, {
      enabled: true,
      regionId: 'kota-bandung',
      channelId: 'ch-active'
    });

    saveGuildPrayerConfig(guildDisabled, {
      enabled: false,
      regionId: 'kota-surabaya',
      channelId: 'ch-disabled'
    });

    const activeList = getAllActivePrayerConfigs();
    const activeIds = activeList.map(c => c.guildId);

    assert.ok(activeIds.includes(guildActive));
    assert.ok(!activeIds.includes(guildDisabled));

    deleteGuildPrayerConfig(guildActive);
    deleteGuildPrayerConfig(guildDisabled);
  });
});
