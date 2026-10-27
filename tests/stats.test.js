/**
 * Test Suite: Dynamic Server Stats System
 * Menguji kalkulasi akurat data member, konsistensi humans + bots = total,
 * perhitungan voice member, persistensi config, dan permission STATS_VOICE.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { PermissionFlagsBits } = require('discord.js');
const {
  STAT_DEFINITIONS,
  formatChannelName,
  calculateGuildStats
} = require('../src/services/statsService');
const {
  saveGuildStatsConfig,
  getGuildStatsConfig,
  disableGuildStats,
  enableGuildStats
} = require('../src/services/statsConfig');
const { OVERWRITE_PRESETS, buildChannelOverwrites } = require('../src/builders/permissions');
const { getTemplate } = require('../src/builders/templates');

describe('Dynamic Server Stats Engine Tests', () => {
  it('formatChannelName harus menghasilkan nama channel dengan prefiks dan angka yang tepat', () => {
    assert.equal(formatChannelName('members', 42), '👥・members-42');
    assert.equal(formatChannelName('humans', 38), '🧑・humans-38');
    assert.equal(formatChannelName('bots', 4), '🤖・bots-4');
    assert.equal(formatChannelName('inVoice', 5), '🎙️・in-voice-5');

    // Penanganan nilai 0 atau negatif/invalid
    assert.equal(formatChannelName('members', 0), '👥・members-0');
    assert.equal(formatChannelName('members', -5), '👥・members-0');
    assert.equal(formatChannelName('members', NaN), '👥・members-0');
  });

  it('calculateGuildStats harus menghasilkan data yang konsisten (humans + bots = totalMembers)', async () => {
    // Mock Guild dengan 5 member (3 manusia, 2 bot)
    const mockMembers = new Map([
      ['1', { id: '1', user: { bot: false } }],
      ['2', { id: '2', user: { bot: false } }],
      ['3', { id: '3', user: { bot: false } }],
      ['4', { id: '4', user: { bot: true } }],
      ['5', { id: '5', user: { bot: true } }]
    ]);

    const mockGuild = {
      name: 'Test Server',
      memberCount: 5,
      members: {
        cache: mockMembers,
        fetch: async () => mockMembers
      },
      voiceStates: {
        cache: new Map([
          ['1', { channelId: 'vc-1', member: { user: { bot: false } } }], // Manusia di voice
          ['2', { channelId: 'vc-1', member: { user: { bot: false } } }], // Manusia di voice
          ['4', { channelId: 'vc-1', member: { user: { bot: true } } }],  // Bot di voice (harus diabaikan)
          ['3', { channelId: null, member: { user: { bot: false } } }]     // Tidak di voice
        ])
      }
    };

    const stats = await calculateGuildStats(mockGuild);

    assert.equal(stats.totalMembers, 5);
    assert.equal(stats.humans, 3);
    assert.equal(stats.bots, 2);
    assert.equal(stats.humans + stats.bots, stats.totalMembers, 'Konsistensi mutlak: humans + bots = total');
    assert.equal(stats.inVoice, 2, 'Hanya manusia yang dihitung dalam inVoice');
    assert.equal(stats.isAccurate, true);
  });

  it('calculateGuildStats harus menangani kegagalan fetch member secara aman (fallback ke cache)', async () => {
    const mockCache = new Map([
      ['1', { id: '1', user: { bot: false } }],
      ['2', { id: '2', user: { bot: true } }]
    ]);

    const mockGuild = {
      name: 'Fallback Server',
      memberCount: 2,
      members: {
        cache: mockCache,
        fetch: async () => {
          throw new Error('Missing Access or Disallowed Intent');
        }
      },
      voiceStates: { cache: new Map() }
    };

    const stats = await calculateGuildStats(mockGuild);

    assert.equal(stats.isAccurate, false, 'Harus ditandai tidak akurat saat fetch gagal');
    assert.equal(stats.totalMembers, 2);
    assert.equal(stats.humans, 1);
    assert.equal(stats.bots, 1);
    assert.equal(stats.humans + stats.bots, stats.totalMembers);
  });

  it('statsConfig harus menyimpan dan memulihkan ID channel secara persisten', () => {
    const testGuildId = 'test-guild-998877';
    const testConfig = {
      enabled: true,
      categoryId: 'cat-123456',
      categoryName: '📊 SERVER STATS',
      channels: {
        members: 'ch-mem-1',
        humans: 'ch-hum-2',
        bots: 'ch-bot-3',
        inVoice: 'ch-vce-4'
      }
    };

    // Simpan
    saveGuildStatsConfig(testGuildId, testConfig);

    // Ambil kembali
    const loaded = getGuildStatsConfig(testGuildId);
    assert.ok(loaded, 'Config harus berhasil dimuat');
    assert.equal(loaded.categoryId, 'cat-123456');
    assert.equal(loaded.channels.members, 'ch-mem-1');
    assert.equal(loaded.channels.humans, 'ch-hum-2');
    assert.equal(loaded.channels.bots, 'ch-bot-3');
    assert.equal(loaded.channels.inVoice, 'ch-vce-4');
    assert.equal(loaded.enabled, true);

    // Nonaktifkan
    disableGuildStats(testGuildId);
    const disabled = getGuildStatsConfig(testGuildId);
    assert.equal(disabled.enabled, false);

    // Aktifkan kembali
    enableGuildStats(testGuildId);
    const enabled = getGuildStatsConfig(testGuildId);
    assert.equal(enabled.enabled, true);
  });

  it('buildChannelOverwrites STATS_VOICE harus melarang @everyone Connect tetapi mengizinkan ViewChannel', () => {
    const everyoneId = 'everyone-role-id';
    const roleMap = new Map([
      ['Administrator', 'admin-role-id']
    ]);

    const overwrites = buildChannelOverwrites(OVERWRITE_PRESETS.STATS_VOICE, everyoneId, roleMap);
    const everyoneOw = overwrites.find(ow => ow.id === everyoneId);
    const adminOw = overwrites.find(ow => ow.id === 'admin-role-id');

    assert.ok(everyoneOw, 'Harus ada overwrite untuk @everyone');
    assert.ok(everyoneOw.allow.includes(PermissionFlagsBits.ViewChannel), '@everyone harus bisa melihat channel');
    assert.ok(everyoneOw.deny.includes(PermissionFlagsBits.Connect), '@everyone harus dilarang Connect ke channel stats');
    assert.ok(everyoneOw.deny.includes(PermissionFlagsBits.Speak), '@everyone harus dilarang Speak di channel stats');

    assert.ok(adminOw, 'Harus ada overwrite untuk role Admin');
    assert.ok(adminOw.allow.includes(PermissionFlagsBits.ViewChannel));
    assert.ok(adminOw.allow.includes(PermissionFlagsBits.ManageChannels));
  });

  it('Template Friends & Hangout baru harus memiliki kategori 📊 SERVER STATS dengan 4 channel isStat', () => {
    const friends = getTemplate('friends');
    assert.ok(friends, 'Template friends harus ditemukan');

    const statsCategory = friends.categories.find(c => c.name.includes('SERVER STATS'));
    assert.ok(statsCategory, 'Harus memiliki kategori SERVER STATS');
    assert.equal(statsCategory.preset, OVERWRITE_PRESETS.STATS_VOICE);
    assert.equal(statsCategory.channels.length, 4);

    const statKeys = statsCategory.channels.map(c => c.isStat);
    assert.ok(statKeys.includes('members'));
    assert.ok(statKeys.includes('humans'));
    assert.ok(statKeys.includes('bots'));
    assert.ok(statKeys.includes('inVoice'));
  });

  it('Template lain tidak boleh terpengaruh dan tetap valid', () => {
    const community = getTemplate('community');
    assert.ok(community);
    assert.equal(community.id, 'community');

    const gaming = getTemplate('gaming');
    assert.ok(gaming);
    assert.equal(gaming.id, 'gaming');

    const dev = getTemplate('developer');
    assert.ok(dev);
    assert.equal(dev.id, 'developer');
  });
});
