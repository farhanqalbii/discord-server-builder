/**
 * Discord Server Builder Bot - Unit Tests: Prayer Slash Commands
 * Menguji /prayer-setup, /prayer-status, /prayer-refresh, /prayer-disable,
 * serta autocomplete, hak akses administrator, dan alur konfirmasi pergantian daerah.
 */

const { describe, it, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType, PermissionFlagsBits } = require('discord.js');

const prayerSetupCmd = require('../src/commands/prayer-setup');
const prayerStatusCmd = require('../src/commands/prayer-status');
const prayerRefreshCmd = require('../src/commands/prayer-refresh');
const prayerDisableCmd = require('../src/commands/prayer-disable');

const {
  getGuildPrayerConfig,
  saveGuildPrayerConfig,
  deleteGuildPrayerConfig
} = require('../src/services/prayerConfig');

describe('Prayer Slash Commands & Interactions Tests', () => {
  const testGuildId = 'test-guild-prayer-cmd-1';

  beforeEach(() => {
    deleteGuildPrayerConfig(testGuildId);
  });

  after(() => {
    deleteGuildPrayerConfig(testGuildId);
  });

  describe('1. Registrasi Command & Hak Akses Administrator', () => {
    it('Command administratif prayer harus dibatasi untuk Administrator, sedangkan prayer-status untuk member', () => {
      assert.equal(prayerSetupCmd.data.name, 'prayer-setup');
      assert.equal(prayerSetupCmd.data.default_member_permissions, PermissionFlagsBits.Administrator.toString());

      assert.equal(prayerRefreshCmd.data.name, 'prayer-refresh');
      assert.equal(prayerRefreshCmd.data.default_member_permissions, PermissionFlagsBits.Administrator.toString());

      assert.equal(prayerDisableCmd.data.name, 'prayer-disable');
      assert.equal(prayerDisableCmd.data.default_member_permissions, PermissionFlagsBits.Administrator.toString());

      // prayer-status terbuka untuk semua member
      assert.equal(prayerStatusCmd.data.name, 'prayer-status');
      assert.equal(prayerStatusCmd.data.default_member_permissions, undefined);
    });

    it('Command /prayer-setup menolak pengguna tanpa izin Administrator', async () => {
      let replyCalled = false;
      let replyPayload = null;

      const mockInteraction = {
        guild: { id: testGuildId, name: 'Perm Test', ownerId: 'owner-id' },
        member: {
          id: 'user-regular',
          permissions: { has: () => false }
        },
        reply: async (payload) => {
          replyCalled = true;
          replyPayload = payload;
        }
      };

      await prayerSetupCmd.execute(mockInteraction);

      assert.equal(replyCalled, true);
      assert.equal(replyPayload.ephemeral, true);
      assert.ok(replyPayload.embeds[0].data.title.includes('Akses Ditolak'));
    });
  });

  describe('2. Autocomplete Daerah di /prayer-setup', () => {
    it('Autocomplete harus merespon daftar daerah saat mengetik kata kunci', async () => {
      let respondedChoices = null;

      const mockInteraction = {
        options: {
          getFocused: () => 'bandung'
        },
        respond: async (choices) => {
          respondedChoices = choices;
        }
      };

      await prayerSetupCmd.autocomplete(mockInteraction);

      assert.ok(Array.isArray(respondedChoices));
      assert.ok(respondedChoices.length > 0);
      assert.ok(respondedChoices.some(c => c.name.toLowerCase().includes('bandung')));
    });

    it('Autocomplete harus mengembalikan daftar rekomendasi saat input masih kosong', async () => {
      let respondedChoices = null;

      const mockInteraction = {
        options: {
          getFocused: () => ''
        },
        respond: async (choices) => {
          respondedChoices = choices;
        }
      };

      await prayerSetupCmd.autocomplete(mockInteraction);

      assert.ok(Array.isArray(respondedChoices));
      assert.ok(respondedChoices.length > 0 && respondedChoices.length <= 25);
    });
  });

  describe('3. Alur Eksekusi /prayer-setup (Setup Pertama & Pergantian Daerah)', () => {
    it('Setup pertama kali: menampilkan pratinjau dan menyimpan konfigurasi saat dikonfirmasi', async () => {
      let finalEmbed = null;

      const mockChannel = {
        id: 'ch-prayer-first',
        name: '🕌・jadwal-sholat',
        type: ChannelType.GuildText,
        messages: { fetch: async () => { throw new Error('404'); } },
        send: async () => ({ id: 'new-msg-prayer-1' })
      };

      const mockGuild = {
        id: testGuildId,
        name: 'Setup Guild',
        ownerId: 'admin-id',
        channels: {
          cache: new Map([['ch-prayer-first', mockChannel]]),
          fetch: async () => mockChannel
        }
      };

      let editCount = 0;
      const mockInteraction = {
        user: { id: 'admin-id', tag: 'admin#0001' },
        guild: mockGuild,
        member: { id: 'admin-id', permissions: { has: () => true } },
        options: {
          getString: (name) => (name === 'daerah' ? 'kota-bandung' : null),
          getChannel: () => mockChannel,
          getBoolean: () => true
        },
        deferReply: async () => {},
        editReply: async (payload) => {
          editCount++;
          if (editCount === 1) {
            // Verifikasi embed pratinjau awal
            assert.ok(payload.embeds[0].data.title.includes('Setup Fitur Pengingat Sholat'));
            return {
              awaitMessageComponent: async () => ({
                customId: 'confirm_prayer_setup',
                update: async () => {}
              })
            };
          } else {
            finalEmbed = payload.embeds[0];
          }
        }
      };

      await prayerSetupCmd.execute(mockInteraction);

      assert.ok(finalEmbed);
      assert.ok(finalEmbed.data.title.includes('Berhasil Diaktifkan'));

      // Verifikasi konfigurasi tersimpan di file persisten
      const savedConfig = getGuildPrayerConfig(testGuildId);
      assert.ok(savedConfig);
      assert.equal(savedConfig.regionId, 'kota-bandung');
      assert.equal(savedConfig.regionName, 'Kota Bandung');
      assert.equal(savedConfig.channelId, 'ch-prayer-first');
    });

    it('Mengganti daerah: menampilkan perbandingan daerah lama vs daerah baru & timezone', async () => {
      // Simpan konfigurasi awal: Kota Bandung (WIB)
      saveGuildPrayerConfig(testGuildId, {
        enabled: true,
        regionId: 'kota-bandung',
        regionName: 'Kota Bandung',
        province: 'Jawa Barat',
        timezone: 'Asia/Jakarta',
        tzAbbr: 'WIB',
        channelId: 'ch-prayer-change',
        scheduleMessageId: 'msg-bandung-1'
      });

      let editMessageCalled = false;
      let finalEmbed = null;

      const mockMessage = {
        id: 'msg-bandung-1',
        edit: async () => { editMessageCalled = true; }
      };

      const mockChannel = {
        id: 'ch-prayer-change',
        name: '🕌・jadwal-sholat',
        type: ChannelType.GuildText,
        messages: {
          fetch: async (id) => (id === 'msg-bandung-1' ? mockMessage : null)
        }
      };

      const mockGuild = {
        id: testGuildId,
        name: 'Change Region Guild',
        ownerId: 'admin-id',
        channels: {
          cache: new Map([['ch-prayer-change', mockChannel]]),
          fetch: async () => mockChannel
        }
      };

      let editCount = 0;
      const mockInteraction = {
        user: { id: 'admin-id', tag: 'admin#0001' },
        guild: mockGuild,
        member: { id: 'admin-id', permissions: { has: () => true } },
        options: {
          // Ganti ke Kota Makassar (WITA)
          getString: (name) => (name === 'daerah' ? 'kota-makassar' : null),
          getChannel: () => null,
          getBoolean: () => true
        },
        deferReply: async () => {},
        editReply: async (payload) => {
          editCount++;
          if (editCount === 1) {
            // Verifikasi tampilan perbandingan daerah lama vs baru
            const preview = payload.embeds[0].data.description;
            assert.ok(preview.includes('Kota Bandung'));
            assert.ok(preview.includes('Kota Makassar'));
            assert.ok(preview.includes('WITA'));

            return {
              awaitMessageComponent: async () => ({
                customId: 'confirm_prayer_setup',
                update: async () => {}
              })
            };
          } else {
            finalEmbed = payload.embeds[0];
          }
        }
      };

      await prayerSetupCmd.execute(mockInteraction);

      assert.ok(finalEmbed);
      assert.ok(finalEmbed.data.title.includes('Kota/Kabupaten Berhasil Diganti'));
      assert.equal(editMessageCalled, true, 'Pesan embed jadwal harus diedit ke jadwal Makassar');

      // Konfigurasi persisten harus diperbarui ke Makassar
      const updated = getGuildPrayerConfig(testGuildId);
      assert.equal(updated.regionId, 'kota-makassar');
      assert.equal(updated.regionName, 'Kota Makassar');
      assert.equal(updated.tzAbbr, 'WITA');
    });

    it('Membatalkan setup / pergantian daerah: tidak mengubah konfigurasi yang ada', async () => {
      saveGuildPrayerConfig(testGuildId, {
        regionId: 'kota-bandung',
        regionName: 'Kota Bandung'
      });

      let cancelUpdateEmbed = null;

      const mockGuild = {
        id: testGuildId,
        name: 'Cancel Guild',
        ownerId: 'admin-id',
        channels: { cache: new Map() }
      };

      const mockInteraction = {
        user: { id: 'admin-id', tag: 'admin#0001' },
        guild: mockGuild,
        member: { id: 'admin-id', permissions: { has: () => true } },
        options: {
          getString: () => 'kota-surabaya',
          getChannel: () => null,
          getBoolean: () => true
        },
        deferReply: async () => {},
        editReply: async () => ({
          awaitMessageComponent: async () => ({
            customId: 'cancel_prayer_setup',
            update: async (btnPayload) => {
              cancelUpdateEmbed = btnPayload.embeds[0];
            }
          })
        })
      };

      await prayerSetupCmd.execute(mockInteraction);

      assert.ok(cancelUpdateEmbed);
      assert.ok(cancelUpdateEmbed.data.title.includes('Dibatalkan'));

      // Konfigurasi tetap Kota Bandung
      const config = getGuildPrayerConfig(testGuildId);
      assert.equal(config.regionId, 'kota-bandung');
    });
  });

  describe('4. /prayer-status, /prayer-refresh, dan /prayer-disable', () => {
    it('/prayer-status menampilkan status read-only lengkap', async () => {
      saveGuildPrayerConfig(testGuildId, {
        enabled: true,
        regionId: 'kota-bandung',
        regionName: 'Kota Bandung',
        province: 'Jawa Barat',
        timezone: 'Asia/Jakarta',
        tzAbbr: 'WIB',
        channelId: 'ch-status-123'
      });

      let statusEmbed = null;

      const mockChannel = { id: 'ch-status-123', name: '🕌・jadwal-sholat', type: ChannelType.GuildText };
      const mockGuild = {
        id: testGuildId,
        name: 'Status Guild',
        ownerId: 'admin-id',
        channels: { cache: new Map([['ch-status-123', mockChannel]]) }
      };

      const mockInteraction = {
        guild: mockGuild,
        member: { id: 'admin-id', permissions: { has: () => true } },
        deferReply: async () => {},
        editReply: async (payload) => {
          statusEmbed = payload.embeds[0];
        }
      };

      await prayerStatusCmd.execute(mockInteraction);

      assert.ok(statusEmbed);
      assert.ok(statusEmbed.data.description.includes('Kota Bandung'));
      assert.ok(statusEmbed.data.description.includes('WIB'));
      assert.ok(statusEmbed.data.description.includes('AKTIF'));
    });

    it('/prayer-refresh memperbarui pesan embed jadwal', async () => {
      let editCalled = false;
      const mockMsg = { edit: async () => { editCalled = true; } };
      const mockCh = {
        id: 'ch-ref-1',
        name: '🕌・jadwal-sholat',
        type: ChannelType.GuildText,
        messages: { fetch: async () => mockMsg }
      };

      saveGuildPrayerConfig(testGuildId, {
        enabled: true,
        regionId: 'kota-bandung',
        channelId: 'ch-ref-1',
        scheduleMessageId: 'msg-ref-1'
      });

      const mockGuild = {
        id: testGuildId,
        name: 'Refresh Guild',
        ownerId: 'admin-id',
        channels: {
          cache: new Map([['ch-ref-1', mockCh]]),
          fetch: async () => mockCh
        }
      };

      let refreshEmbed = null;
      const mockInteraction = {
        user: { tag: 'admin#0001' },
        guild: mockGuild,
        member: { id: 'admin-id', permissions: { has: () => true } },
        deferReply: async () => {},
        editReply: async (payload) => {
          refreshEmbed = payload.embeds[0];
        }
      };

      await prayerRefreshCmd.execute(mockInteraction);

      assert.ok(refreshEmbed);
      assert.ok(refreshEmbed.data.title.includes('Berhasil Diperbarui'));
      assert.equal(editCalled, true);
    });

    it('/prayer-disable menonaktifkan pengingat dengan konfirmasi tanpa menghapus channel', async () => {
      saveGuildPrayerConfig(testGuildId, {
        enabled: true,
        regionId: 'kota-bandung',
        channelId: 'ch-disable-test'
      });

      let updatePayload = null;

      const mockGuild = {
        id: testGuildId,
        name: 'Disable Guild',
        ownerId: 'admin-id'
      };

      const mockInteraction = {
        user: { id: 'admin-id' },
        guild: mockGuild,
        member: { id: 'admin-id', permissions: { has: () => true } },
        reply: async () => ({
          awaitMessageComponent: async () => ({
            customId: 'confirm_disable_prayer',
            update: async (payload) => {
              updatePayload = payload;
            }
          })
        })
      };

      await prayerDisableCmd.execute(mockInteraction);

      assert.ok(updatePayload);
      assert.ok(updatePayload.embeds[0].data.title.includes('Dinonaktifkan'));

      // Konfigurasi tersimpan harus enabled === false, tetapi channelId & regionId tetap ada!
      const config = getGuildPrayerConfig(testGuildId);
      assert.equal(config.enabled, false);
      assert.equal(config.regionId, 'kota-bandung');
      assert.equal(config.channelId, 'ch-disable-test');
    });
  });
});
