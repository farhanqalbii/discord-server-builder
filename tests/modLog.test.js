const { describe, it } = require('node:test');
const assert = require('node:assert');
const {
  resolveModLogChannel,
  ensureModLogHeader,
  logStaffActivity,
  DEFAULT_LOG_COLOR,
  SUCCESS_COLOR,
  WARNING_COLOR,
  DANGER_COLOR
} = require('../src/services/modLogService');
const { PermissionFlagsBits } = require('discord.js');

describe('Moderation & Staff Activity Log Service Tests', () => {
  it('1. resolveModLogChannel harus menemukan channel bernama moderation-logs atau mod-log', () => {
    const mockChannel = {
      name: 'moderation-logs',
      isTextBased: () => true
    };
    const mockGuild = {
      channels: {
        cache: new Map([['ch1', mockChannel]])
      }
    };

    const resolved = resolveModLogChannel(mockGuild);
    assert.strictEqual(resolved, mockChannel);
  });

  it('2. resolveModLogChannel harus mengembalikan null jika channel tidak ditemukan', () => {
    const mockGuild = {
      channels: {
        cache: new Map([
          ['ch1', { name: 'general', isTextBased: () => true }]
        ])
      }
    };

    assert.strictEqual(resolveModLogChannel(mockGuild), null);
    assert.strictEqual(resolveModLogChannel(null), null);
    assert.strictEqual(resolveModLogChannel({}), null);
  });

  it('3. ensureModLogHeader harus mengirim pesan header jika channel masih kosong', async () => {
    let sentPayload = null;
    const mockChannel = {
      name: 'moderation-logs',
      isTextBased: () => true,
      permissionsFor: () => ({
        has: () => true
      }),
      messages: {
        fetch: async () => new Map() // kosong (size = 0)
      },
      send: async (payload) => {
        sentPayload = payload;
        return { id: 'msg-header-1' };
      }
    };

    const mockGuild = {
      name: 'Test Server',
      members: { me: { id: 'bot-1' } },
      channels: {
        cache: new Map([['mod-log-id', mockChannel]])
      }
    };

    const result = await ensureModLogHeader(mockGuild);
    assert.strictEqual(result, true);
    assert.ok(sentPayload);
    assert.ok(sentPayload.embeds && sentPayload.embeds.length === 1);
  });

  it('4. ensureModLogHeader tidak boleh mengirim pesan jika channel sudah berisi pesan', async () => {
    let sentCount = 0;
    const mockChannel = {
      name: 'moderation-logs',
      isTextBased: () => true,
      permissionsFor: () => ({
        has: () => true
      }),
      messages: {
        fetch: async () => new Map([['msg-1', { content: 'hello' }]]) // tidak kosong
      },
      send: async () => {
        sentCount++;
      }
    };

    const mockGuild = {
      name: 'Test Server',
      members: { me: { id: 'bot-1' } },
      channels: {
        cache: new Map([['mod-log-id', mockChannel]])
      }
    };

    const result = await ensureModLogHeader(mockGuild);
    assert.strictEqual(result, false);
    assert.strictEqual(sentCount, 0);
  });

  it('5. logStaffActivity harus mengirim embed aktivitas staf ke channel moderation-logs', async () => {
    let sentPayload = null;
    const mockChannel = {
      id: 'ch-mod-log',
      name: 'moderation-logs',
      isTextBased: () => true,
      permissionsFor: () => ({
        has: () => true
      }),
      send: async (payload) => {
        sentPayload = payload;
        return { id: 'msg-log-1' };
      }
    };

    const mockGuild = {
      name: 'Test Server',
      members: { me: { id: 'bot-1' } },
      channels: {
        cache: new Map([['ch-mod-log', mockChannel]])
      }
    };

    const res = await logStaffActivity(mockGuild, {
      executor: { id: 'user-admin', tag: 'Admin#0001' },
      action: 'Pengaturan Jadwal Sholat',
      description: 'Mengaktifkan jadwal sholat untuk wilayah Jakarta.',
      category: '🕌 Prayer Reminder',
      color: SUCCESS_COLOR,
      fields: [
        { name: 'Wilayah', value: 'Kota Jakarta', inline: true }
      ]
    });

    assert.strictEqual(res.logged, true);
    assert.strictEqual(res.channelId, 'ch-mod-log');
    assert.ok(sentPayload && sentPayload.embeds && sentPayload.embeds.length === 1);
  });

  it('6. logStaffActivity harus aman jika channel tidak tersedia', async () => {
    const mockGuild = {
      name: 'Test Server',
      channels: { cache: new Map() }
    };

    const res = await logStaffActivity(mockGuild, {
      executor: { id: 'user-admin' },
      action: 'Test Action',
      description: 'Test description'
    });

    assert.strictEqual(res.logged, false);
    assert.strictEqual(res.error, 'Channel #moderation-logs tidak ditemukan');
  });
});
