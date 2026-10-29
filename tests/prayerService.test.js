/**
 * Discord Server Builder Bot - Unit Tests: Prayer Service
 * Menguji pembuatan channel, resolusi channel, pembuatan embed jadwal,
 * pembaruan pesan tanpa duplikasi, dan pengiriman pesan pengingat.
 */

const { describe, it, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const {
  PRAYER_CHANNEL_NAME,
  resolvePrayerChannel,
  createPrayerChannel,
  buildDailyScheduleEmbed,
  publishOrUpdateScheduleMessage,
  sendPrayerReminder,
  getLocalDateParts
} = require('../src/services/prayerService');
const {
  saveGuildPrayerConfig,
  deleteGuildPrayerConfig,
  isPrayerSentToday
} = require('../src/services/prayerConfig');

describe('Prayer Service & Channel Management Tests', () => {
  const testGuildId = 'test-guild-prayer-service-1';

  beforeEach(() => {
    deleteGuildPrayerConfig(testGuildId);
  });

  after(() => {
    deleteGuildPrayerConfig(testGuildId);
  });

  describe('1. Resolusi dan Pembuatan Channel 🕌・jadwal-sholat', () => {
    it('resolvePrayerChannel harus mendeteksi channel yang sudah ada secara exact maupun normalized', () => {
      const mockChannel = {
        id: 'ch-prayer-existing-1',
        name: '🕌・jadwal-sholat',
        type: ChannelType.GuildText
      };

      const mockGuild = {
        channels: {
          cache: new Map([['ch-prayer-existing-1', mockChannel]])
        }
      };

      const found = resolvePrayerChannel(mockGuild);
      assert.ok(found);
      assert.equal(found.id, 'ch-prayer-existing-1');
    });

    it('createPrayerChannel harus membuat channel dengan permission yang tepat (@everyone read-only, bot write)', async () => {
      let createdChannelDef = null;

      const mockGuild = {
        id: testGuildId,
        name: 'Test Guild',
        roles: {
          everyone: { id: 'role-everyone-id' }
        },
        members: {
          me: { id: 'bot-member-id' }
        },
        channels: {
          cache: new Map(),
          create: async (def) => {
            createdChannelDef = def;
            const ch = { id: 'new-ch-id', ...def };
            mockGuild.channels.cache.set(ch.id, ch);
            return ch;
          }
        }
      };

      const channel = await createPrayerChannel(mockGuild);
      assert.ok(channel);
      assert.equal(channel.name, PRAYER_CHANNEL_NAME);
      assert.equal(channel.type, ChannelType.GuildText);

      // Verifikasi permission overwrites
      assert.ok(createdChannelDef.permissionOverwrites);
      const everyoneOverwrite = createdChannelDef.permissionOverwrites.find(o => o.id === 'role-everyone-id');
      assert.ok(everyoneOverwrite, 'Harus memiliki overwrite untuk @everyone');
      assert.ok(everyoneOverwrite.allow.includes(PermissionFlagsBits.ViewChannel));
      assert.ok(everyoneOverwrite.deny.includes(PermissionFlagsBits.SendMessages));

      const botOverwrite = createdChannelDef.permissionOverwrites.find(o => o.id === 'bot-member-id');
      assert.ok(botOverwrite, 'Harus memiliki overwrite untuk bot');
      assert.ok(botOverwrite.allow.includes(PermissionFlagsBits.SendMessages));
    });

    it('createPrayerChannel tidak membuat channel duplikat jika channel sudah ada', async () => {
      let createCallCount = 0;
      const existingChannel = {
        id: 'ch-existing',
        name: PRAYER_CHANNEL_NAME,
        type: ChannelType.GuildText
      };

      const mockGuild = {
        id: testGuildId,
        channels: {
          cache: new Map([['ch-existing', existingChannel]]),
          create: async () => {
            createCallCount++;
          }
        }
      };

      const ch = await createPrayerChannel(mockGuild);
      assert.equal(ch.id, 'ch-existing');
      assert.equal(createCallCount, 0, 'Tidak boleh memanggil create jika channel sudah ada');
    });
  });

  describe('2. Pembuatan dan Pembaruan Embed Jadwal Harian (No Duplicates)', () => {
    it('buildDailyScheduleEmbed memuat seluruh data wajib (nama daerah, provinsi, timezone, 5 sholat, sumber)', () => {
      const mockSchedule = {
        regionName: 'Kota Bandung',
        province: 'Jawa Barat',
        timezone: 'Asia/Jakarta',
        tzAbbr: 'WIB',
        utcOffset: 7,
        subuh: '04:07',
        dzuhur: '11:37',
        ashar: '14:49',
        maghrib: '17:51',
        isya: '18:57',
        imsak: '03:57',
        authority: 'Kemenag RI'
      };

      const localParts = { timeStr: '12:00', isoDate: '2026-10-28' };
      const embed = buildDailyScheduleEmbed(mockSchedule, localParts);

      const title = embed.data.title;
      const desc = embed.data.description;

      assert.ok(title.includes('Kota Bandung'));
      assert.ok(desc.includes('Jawa Barat'));
      assert.ok(desc.includes('WIB'));
      assert.ok(embed.data.footer.text.includes('Kemenag RI'));

      const fieldNames = embed.data.fields.map(f => f.name);
      assert.ok(fieldNames.some(f => f.includes('Subuh')));
      assert.ok(fieldNames.some(f => f.includes('Dzuhur')));
      assert.ok(fieldNames.some(f => f.includes('Ashar')));
      assert.ok(fieldNames.some(f => f.includes('Maghrib')));
      assert.ok(fieldNames.some(f => f.includes('Isya')));
    });

    it('publishOrUpdateScheduleMessage harus MENG-EDIT pesan lama jika scheduleMessageId ada (tidak duplikat)', async () => {
      let editCalled = false;
      let sendCalled = false;

      const mockMessage = {
        id: 'msg-existing-1',
        edit: async () => { editCalled = true; }
      };

      const mockChannel = {
        id: 'ch-prayer-1',
        name: '🕌・jadwal-sholat',
        type: ChannelType.GuildText,
        messages: {
          fetch: async (id) => {
            if (id === 'msg-existing-1') return mockMessage;
            throw new Error('Message not found');
          }
        },
        send: async () => {
          sendCalled = true;
          return { id: 'new-msg' };
        }
      };

      const mockGuild = {
        id: testGuildId,
        channels: {
          cache: new Map([['ch-prayer-1', mockChannel]]),
          fetch: async () => mockChannel
        }
      };

      const config = {
        guildId: testGuildId,
        regionId: 'kota-bandung',
        channelId: 'ch-prayer-1',
        scheduleMessageId: 'msg-existing-1',
        timezone: 'Asia/Jakarta'
      };

      const res = await publishOrUpdateScheduleMessage(mockGuild, config);
      assert.equal(res.success, true);
      assert.equal(res.updated, true, 'Pesan harus diperbarui via edit');
      assert.equal(editCalled, true, 'Method edit() harus dipanggil');
      assert.equal(sendCalled, false, 'Method send() TIDAK BOLEH dipanggil jika pesan lama ada');
    });

    it('publishOrUpdateScheduleMessage mengirim pesan baru jika pesan lama sudah terhapus', async () => {
      let sendCalled = false;

      const mockChannel = {
        id: 'ch-prayer-2',
        name: '🕌・jadwal-sholat',
        type: ChannelType.GuildText,
        messages: {
          fetch: async () => {
            throw new Error('Unknown Message (404)');
          }
        },
        send: async () => {
          sendCalled = true;
          return { id: 'new-msg-created-1' };
        }
      };

      const mockGuild = {
        id: testGuildId,
        channels: {
          cache: new Map([['ch-prayer-2', mockChannel]]),
          fetch: async () => mockChannel
        }
      };

      const config = {
        guildId: testGuildId,
        regionId: 'kota-bandung',
        channelId: 'ch-prayer-2',
        scheduleMessageId: 'msg-deleted-id',
        timezone: 'Asia/Jakarta'
      };

      const res = await publishOrUpdateScheduleMessage(mockGuild, config);
      assert.equal(res.success, true);
      assert.equal(res.updated, false, 'Harus membuat pesan baru karena pesan lama 404');
      assert.equal(sendCalled, true);
      assert.equal(res.messageId, 'new-msg-created-1');
    });
  });

  describe('3. Pengiriman Pengingat Sholat (sendPrayerReminder)', () => {
    it('sendPrayerReminder mengirim pesan pengingat dan mencatatnya ke konfigurasi persisten', async () => {
      let sentPayload = null;

      const mockChannel = {
        id: 'ch-prayer-3',
        name: '🕌・jadwal-sholat',
        type: ChannelType.GuildText,
        send: async (payload) => {
          sentPayload = payload;
          return { id: 'reminder-msg-1' };
        }
      };

      const mockGuild = {
        id: testGuildId,
        channels: {
          cache: new Map([['ch-prayer-3', mockChannel]]),
          fetch: async () => mockChannel
        }
      };

      const config = {
        guildId: testGuildId,
        regionId: 'kota-bandung',
        regionName: 'Kota Bandung',
        channelId: 'ch-prayer-3',
        enabled: true,
        tzAbbr: 'WIB'
      };

      const today = '2026-10-28';
      const result = await sendPrayerReminder(mockGuild, config, 'dzuhur', '11:45', today);

      assert.equal(result, true);
      assert.ok(sentPayload);
      assert.ok(sentPayload.embeds[0].data.title.includes('Dzuhur'));

      // Pastikan status pengiriman tercatat
      assert.equal(isPrayerSentToday(testGuildId, today, 'dzuhur'), true);
    });

    it('sendPrayerReminder menolak mengirim jika sholat yang sama sudah pernah dikirim pada tanggal yang sama', async () => {
      let sendCount = 0;

      const mockChannel = {
        id: 'ch-prayer-4',
        name: '🕌・jadwal-sholat',
        type: ChannelType.GuildText,
        send: async () => {
          sendCount++;
          return { id: 'rem-1' };
        }
      };

      const mockGuild = {
        id: testGuildId,
        channels: {
          cache: new Map([['ch-prayer-4', mockChannel]]),
          fetch: async () => mockChannel
        }
      };

      const config = {
        guildId: testGuildId,
        regionId: 'kota-bandung',
        channelId: 'ch-prayer-4',
        enabled: true
      };

      const today = '2026-10-28';
      // Pengiriman pertama
      await sendPrayerReminder(mockGuild, config, 'ashar', '14:50', today);
      assert.equal(sendCount, 1);

      // Percobaan pengiriman kedua di hari yang sama
      const secondAttempt = await sendPrayerReminder(mockGuild, config, 'ashar', '14:50', today);
      assert.equal(secondAttempt, false, 'Pengiriman kedua harus ditolak');
      assert.equal(sendCount, 1, 'Pesan tidak boleh dikirim dua kali');
    });

    it('sendPrayerReminder tidak mengirim jika konfigurasi enabled === false', async () => {
      const mockGuild = { id: testGuildId };
      const config = {
        guildId: testGuildId,
        regionId: 'kota-bandung',
        channelId: 'ch-prayer-disabled',
        enabled: false
      };

      const res = await sendPrayerReminder(mockGuild, config, 'subuh', '04:15', '2026-10-28');
      assert.equal(res, false);
    });
  });
});
