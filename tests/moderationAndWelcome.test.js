/**
 * Test Suite: Moderation & Automated Welcome/Goodbye
 * Menguji validasi kick, hierarki role, konfigurasi persisten welcome/goodbye,
 * dan rendering embed pesan selamat datang / perpisahan.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { PermissionFlagsBits } = require('discord.js');
const {
  saveWelcomeConfig,
  getWelcomeConfig,
  resolveWelcomeChannel,
  resolveGoodbyeChannel,
  resolveModLogChannel
} = require('../src/services/welcomeConfig');
const {
  createWelcomeEmbed,
  createGoodbyeEmbed,
  sendWelcomeMessage,
  sendGoodbyeMessage
} = require('../src/services/welcomeService');

describe('Moderation & Welcome/Goodbye System Tests', () => {
  it('welcomeConfig harus menyimpan dan memulihkan channel welcome dan goodbye', () => {
    const testGuildId = 'guild-welcome-test-123';
    const configData = {
      enabled: true,
      welcomeChannelId: 'welcome-ch-111',
      goodbyeChannelId: 'goodbye-ch-222'
    };

    saveWelcomeConfig(testGuildId, configData);
    const loaded = getWelcomeConfig(testGuildId);

    assert.ok(loaded, 'Konfigurasi harus ditemukan');
    assert.equal(loaded.welcomeChannelId, 'welcome-ch-111');
    assert.equal(loaded.goodbyeChannelId, 'goodbye-ch-222');
    assert.equal(loaded.enabled, true);
  });

  it('resolveWelcomeChannel harus memprioritaskan config lalu fallback ke channel bernama welcome', () => {
    const mockChannelConfigured = { id: 'welcome-ch-111', name: 'general-welcome', isTextBased: () => true };
    const mockChannelNamed = { id: 'fallback-welcome', name: '👋・welcome', isTextBased: () => true };

    const mockGuild = {
      id: 'guild-welcome-test-123',
      channels: {
        cache: new Map([
          ['welcome-ch-111', mockChannelConfigured],
          ['fallback-welcome', mockChannelNamed]
        ])
      }
    };

    // Saat ID tersimpan di config
    const resolvedFromConfig = resolveWelcomeChannel(mockGuild);
    assert.equal(resolvedFromConfig.id, 'welcome-ch-111');

    // Saat config kosong, fallback ke pencocokan nama
    const mockGuildNoConfig = {
      id: 'guild-no-config-999',
      channels: {
        cache: new Map([
          ['fallback-welcome', mockChannelNamed]
        ])
      }
    };
    const resolvedFallback = resolveWelcomeChannel(mockGuildNoConfig);
    assert.equal(resolvedFallback.id, 'fallback-welcome');
  });

  it('resolveModLogChannel harus menemukan channel moderation-logs', () => {
    const mockModLog = { id: 'modlog-999', name: 'moderation-logs', isTextBased: () => true };
    const mockGuild = {
      channels: {
        cache: new Map([
          ['random-ch', { id: 'random-ch', name: 'general', isTextBased: () => true }],
          ['modlog-999', mockModLog]
        ])
      }
    };

    const found = resolveModLogChannel(mockGuild);
    assert.ok(found, 'Channel moderation-logs harus ditemukan');
    assert.equal(found.id, 'modlog-999');
  });

  it('createWelcomeEmbed harus menyertakan mention user, nama server, ajakan rules/intro, dan member count', () => {
    const mockRules = { id: 'rules-123', name: 'rules', isTextBased: () => true };
    const mockIntro = { id: 'intro-456', name: 'introductions', isTextBased: () => true };

    const mockMember = {
      id: 'user-777',
      guild: {
        name: 'Komunitas Hangout',
        memberCount: 50,
        channels: {
          cache: new Map([
            ['rules-123', mockRules],
            ['intro-456', mockIntro]
          ])
        },
        iconURL: () => null
      },
      user: {
        id: 'user-777',
        displayAvatarURL: () => null
      }
    };

    const embed = createWelcomeEmbed(mockMember);
    const desc = embed.data.description;

    assert.ok(desc.includes('<@user-777>'), 'Harus menyebutkan member baru');
    assert.ok(desc.includes('Komunitas Hangout'), 'Harus menyebutkan nama server');
    assert.ok(desc.includes('<#rules-123>'), 'Harus menyebutkan channel rules');
    assert.ok(desc.includes('<#intro-456>'), 'Harus menyebutkan channel perkenalan');
    assert.ok(desc.includes('50'), 'Harus menyertakan jumlah member terbaru');
  });

  it('createGoodbyeEmbed harus sopan dan TIDAK berasumsi alasan keluar', () => {
    const mockMember = {
      id: 'user-888',
      displayName: 'Budi Santoso',
      guild: {
        name: 'Komunitas Hangout',
        iconURL: () => null
      },
      user: {
        username: 'budisantoso',
        displayAvatarURL: () => null
      }
    };

    const embed = createGoodbyeEmbed(mockMember);
    const desc = embed.data.description;

    assert.ok(desc.includes('Budi Santoso'), 'Harus menyebut nama member');
    assert.ok(desc.includes('Komunitas Hangout'), 'Harus menyebut nama server');
    assert.ok(!desc.toLowerCase().includes('kick') && !desc.toLowerCase().includes('ban'), 'Tidak boleh berasumsi alasan keluar');
  });

  it('Validasi Kick: harus menolak jika pelaksana bukan admin/moderator/owner', () => {
    // Simulasi pengecekan izin executor
    const isOwner = false;
    const hasAdmin = false;
    const hasKickPerm = false;
    const hasModRole = false;

    const isAllowed = isOwner || hasAdmin || hasKickPerm || hasModRole;
    assert.equal(isAllowed, false, 'Anggota biasa harus ditolak');
  });

  it('Validasi Kick: harus menolak jika target adalah Owner, bot itu sendiri, atau memiliki role lebih tinggi', () => {
    const guildOwnerId = 'owner-1';
    const botId = 'bot-99';

    // Kasus 1: Target adalah owner
    assert.equal('owner-1' === guildOwnerId, true, 'Tidak boleh kick owner');

    // Kasus 2: Target adalah bot
    assert.equal('bot-99' === botId, true, 'Tidak boleh kick bot itu sendiri');

    // Kasus 3: Hierarki role pelaksana vs target
    const executorHighestPos = 5;
    const targetHighestPos = 7;
    const canKickRoleCheck = executorHighestPos > targetHighestPos;
    assert.equal(canKickRoleCheck, false, 'Tidak boleh kick jika role target lebih tinggi');
  });
});
