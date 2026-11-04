/**
 * Discord Server Builder Bot - Unit Tests: Prayer API & Data Validation
 * Menguji integrasi data jadwal sholat, pencarian kota/kabupaten, timezone, dan penanganan error.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  PROVINCE_TIMEZONE_MAP,
  getFallbackTimezone,
  searchRegions,
  getRegionById,
  getNextPrayer,
  formatRemainingTime,
  getPrayerTimesForDate,
  fetchIndonesianRegions
} = require('../src/services/prayerApiService');

describe('Prayer API & Schedule Data Tests', () => {

  describe('1. Validasi Pemetaan Timezone Indonesia (WIB, WITA, WIT)', () => {
    it('Harus memetakan provinsi Jawa Barat dan DKI Jakarta ke WIB (Asia/Jakarta, UTC+7)', () => {
      const jabar = getFallbackTimezone('Jawa Barat');
      assert.equal(jabar.tz, 'Asia/Jakarta');
      assert.equal(jabar.tzAbbr, 'WIB');
      assert.equal(jabar.utcOffset, 7);

      const dki = getFallbackTimezone('DKI Jakarta');
      assert.equal(dki.tz, 'Asia/Jakarta');
      assert.equal(dki.tzAbbr, 'WIB');
    });

    it('Harus memetakan Bali dan Sulawesi Selatan ke WITA (Asia/Makassar, UTC+8)', () => {
      const bali = getFallbackTimezone('Bali');
      assert.equal(bali.tz, 'Asia/Makassar');
      assert.equal(bali.tzAbbr, 'WITA');
      assert.equal(bali.utcOffset, 8);

      const sulsel = getFallbackTimezone('Sulawesi Selatan');
      assert.equal(sulsel.tz, 'Asia/Makassar');
      assert.equal(sulsel.tzAbbr, 'WITA');
    });

    it('Harus memetakan Papua dan Maluku ke WIT (Asia/Jayapura, UTC+9)', () => {
      const papua = getFallbackTimezone('Papua');
      assert.equal(papua.tz, 'Asia/Jayapura');
      assert.equal(papua.tzAbbr, 'WIT');
      assert.equal(papua.utcOffset, 9);

      const maluku = getFallbackTimezone('Maluku');
      assert.equal(maluku.tz, 'Asia/Jayapura');
      assert.equal(maluku.tzAbbr, 'WIT');
    });

    it('Harus memberikan fallback aman ke Asia/Jakarta jika provinsi tidak dikenal', () => {
      const unknown = getFallbackTimezone('Atlantis');
      assert.equal(unknown.tz, 'Asia/Jakarta');
      assert.equal(unknown.tzAbbr, 'WIB');
    });
  });

  describe('2. Pencarian dan Autocomplete Wilayah', () => {
    it('Harus dapat mencari kota besar Indonesia secara akurat', async () => {
      const bandungResults = await searchRegions('Bandung', 5);
      assert.ok(bandungResults.length > 0);
      assert.ok(bandungResults.some(r => r.name.includes('Bandung')));

      const surabayaResults = await searchRegions('Surabaya', 5);
      assert.ok(surabayaResults.length > 0);
      assert.ok(surabayaResults.some(r => r.name.includes('Surabaya')));
    });

    it('Hasil pencarian harus dibatasi maksimal 25 opsi (Batas Discord API)', async () => {
      const results = await searchRegions('', 25);
      assert.ok(results.length <= 25, 'Hasil autocomplete tidak boleh melebihi 25');
    });

    it('Label nama opsi autocomplete tidak boleh melebihi 100 karakter (Batas Discord API)', async () => {
      const results = await searchRegions('kabupaten', 25);
      for (const opt of results) {
        assert.ok(opt.name.length <= 100, `Nama "${opt.name}" melebihi batas 100 karakter`);
        assert.ok(opt.value, 'Value opsi wajib ada');
      }
    });

    it('Harus mengambil detail wilayah dengan getRegionById', async () => {
      const region = await getRegionById('kota-bandung');
      assert.ok(region, 'Region kota-bandung harus ditemukan');
      assert.equal(region.name, 'Kota Bandung');
      assert.equal(region.province, 'Jawa Barat');
      assert.equal(region.tzAbbr, 'WIB');
    });

    it('Harus mengembalikan null untuk region ID yang tidak valid', async () => {
      const invalid = await getRegionById('kota-yang-tidak-pernah-ada-12345');
      assert.equal(invalid, null);
    });
  });

  describe('3. Validasi Waktu Sholat dan Format Jam', () => {
    it('Harus memuat 5 waktu sholat fardhu (Subuh, Dzuhur, Ashar, Maghrib, Isya) dengan format HH:MM', async () => {
      const schedule = await getPrayerTimesForDate('kota-bandung', '2026-05-15');
      assert.ok(schedule);
      const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)$/;

      assert.match(schedule.subuh, timeRegex, 'Subuh harus format HH:MM');
      assert.match(schedule.dzuhur, timeRegex, 'Dzuhur harus format HH:MM');
      assert.match(schedule.ashar, timeRegex, 'Ashar harus format HH:MM');
      assert.match(schedule.maghrib, timeRegex, 'Maghrib harus format HH:MM');
      assert.match(schedule.isya, timeRegex, 'Isya harus format HH:MM');
    });

    it('Urutan waktu sholat dalam satu hari harus berurutan secara kronologis', async () => {
      const schedule = await getPrayerTimesForDate('kota-bandung', '2026-05-15');
      assert.ok(schedule.subuh < schedule.dzuhur, 'Subuh harus sebelum Dzuhur');
      assert.ok(schedule.dzuhur < schedule.ashar, 'Dzuhur harus sebelum Ashar');
      assert.ok(schedule.ashar < schedule.maghrib, 'Ashar harus sebelum Maghrib');
      assert.ok(schedule.maghrib < schedule.isya, 'Maghrib harus sebelum Isya');
    });

    it('Harus menolak pencarian tanggal yang tidak tersedia / di luar tahun yang di-cover', async () => {
      const originalFetch = global.fetch;
      try {
        global.fetch = async (url, options) => {
          if (typeof url === 'string' && url.includes('/1990.json')) {
            return {
              ok: false,
              status: 404,
              statusText: 'Not Found',
              json: async () => ({ error: 'Not Found' })
            };
          }
          return originalFetch(url, options);
        };

        await assert.rejects(
          async () => {
            await getPrayerTimesForDate('kota-bandung', '1990-01-01');
          },
          /tidak tersedia|tidak ditemukan/i
        );
      } finally {
        global.fetch = originalFetch;
      }
    });
  });

  describe('4. Perhitungan Waktu Sholat Berikutnya (getNextPrayer)', () => {
    const mockTimes = {
      subuh: '04:30',
      dzuhur: '12:00',
      ashar: '15:15',
      maghrib: '18:05',
      isya: '19:15'
    };

    it('Saat pagi pukul 06:00, waktu sholat berikutnya adalah Dzuhur (12:00)', () => {
      const next = getNextPrayer(mockTimes, '06:00');
      assert.ok(next);
      assert.equal(next.name, 'Dzuhur');
      assert.equal(next.time, '12:00');
      assert.equal(next.isTomorrow, false);
      assert.equal(next.minutesRemaining, 6 * 60); // 360 menit
    });

    it('Saat siang pukul 13:00, waktu sholat berikutnya adalah Ashar (15:15)', () => {
      const next = getNextPrayer(mockTimes, '13:00');
      assert.ok(next);
      assert.equal(next.name, 'Ashar');
      assert.equal(next.time, '15:15');
      assert.equal(next.isTomorrow, false);
      assert.equal(next.minutesRemaining, 2 * 60 + 15); // 135 menit
    });

    it('Saat malam pukul 21:00 (setelah Isya), waktu sholat berikutnya adalah Subuh besok', () => {
      const next = getNextPrayer(mockTimes, '21:00');
      assert.ok(next);
      assert.equal(next.name, 'Subuh');
      assert.equal(next.time, '04:30');
      assert.equal(next.isTomorrow, true);
      assert.equal(next.minutesRemaining, 3 * 60 + 4 * 60 + 30); // 450 menit (3 jam ke tengah malam + 4.5 jam ke subuh)
    });

    it('formatRemainingTime menghasilkan format ramah manusia', () => {
      assert.equal(formatRemainingTime(135), '2 jam 15 menit');
      assert.equal(formatRemainingTime(60), '1 jam');
      assert.equal(formatRemainingTime(45), '45 menit');
    });
  });
});
