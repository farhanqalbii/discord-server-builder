/**
 * Unit Tests - Role-Based Access Control (RBAC) & Centralized Middleware
 * Menguji pembagian hak akses Member, Moderator, Administrator, dan Bot Owner,
 * serta memastikan validasi middleware terpusat bekerja secara konsisten.
 */

const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { PermissionFlagsBits } = require('discord.js');
const {
  AccessLevel,
  AccessLevelLabels,
  CommandCategory,
  CategoryMeta,
  COMMAND_REGISTRY,
  isConfiguredBotOwner,
  validateCommandAccess,
  getAllCommandsByCategory
} = require('../src/utils/rbac');

describe('RBAC & Access Control Matrix Tests', () => {
  const originalEnv = process.env.BOT_OWNER_ID;

  beforeEach(() => {
    process.env.BOT_OWNER_ID = '999888777666';
  });

  afterEach(() => {
    process.env.BOT_OWNER_ID = originalEnv;
  });

  test('1. Seluruh 11 kategori resmi harus terdefinisi dengan metadata lengkap', () => {
    const requiredCategories = [
      'umum',
      'server_info',
      'server_stats',
      'prayer',
      'music',
      'video',
      'server_builder',
      'role_gate',
      'welcome',
      'moderation',
      'backup_audit'
    ];

    assert.equal(Object.keys(CommandCategory).length, 11);
    for (const catId of requiredCategories) {
      assert.ok(CategoryMeta[catId], `Kategori ${catId} harus ada di CategoryMeta`);
      assert.ok(CategoryMeta[catId].name, `Kategori ${catId} harus memiliki nama`);
      assert.ok(CategoryMeta[catId].icon, `Kategori ${catId} harus memiliki ikon`);
      assert.ok(CategoryMeta[catId].description, `Kategori ${catId} harus memiliki deskripsi`);
    }
  });

  test('2. Seluruh 43 command project harus terdaftar di COMMAND_REGISTRY dengan kategori valid', () => {
    const registryKeys = Object.keys(COMMAND_REGISTRY);
    assert.equal(registryKeys.length, 43, 'Harus ada tepat 43 command di COMMAND_REGISTRY');

    for (const [name, meta] of Object.entries(COMMAND_REGISTRY)) {
      assert.ok(meta.category, `Command /${name} harus memiliki category`);
      assert.ok(CategoryMeta[meta.category], `Category ${meta.category} pada /${name} harus valid`);
      assert.ok(meta.accessLevel, `Command /${name} harus memiliki accessLevel`);
      assert.ok(
        [AccessLevel.MEMBER, AccessLevel.MODERATOR, AccessLevel.ADMIN].includes(meta.accessLevel),
        `AccessLevel pada /${name} harus valid`
      );
      assert.ok(meta.description, `Command /${name} harus memiliki deskripsi`);
      assert.ok(meta.usage, `Command /${name} harus memiliki pola usage`);
    }
  });

  test('3. Command Member (Umum, Info, Stats, Sholat status, Musik, Video) harus diizinkan untuk member biasa', () => {
    const memberCommands = [
      'help', 'ping', 'serverinfo', 'stats', 'prayer-status',
      'play', 'pause', 'resume', 'skip', 'queue', 'nowplaying', 'volume', 'stop', 'leave',
      'video'
    ];

    const mockInteraction = {
      member: {
        id: 'member-123',
        permissions: { has: () => false }
      },
      guild: { id: 'guild-1', ownerId: 'guild-owner-999' },
      user: { id: 'member-123', tag: 'NormalMember#1234' }
    };

    for (const cmdName of memberCommands) {
      const check = validateCommandAccess(mockInteraction, { data: { name: cmdName } });
      assert.equal(check.isAllowed, true, `Member biasa harus diizinkan menggunakan /${cmdName}`);
      assert.equal(check.requiredLevel, AccessLevel.MEMBER);
    }
  });

  test('4. Command Administratif harus ditolak secara sopan jika dijalankan oleh member biasa', () => {
    const adminCommands = [
      'setup', 'build-preview', 'build-cancel', 'channel-cleanup',
      'role-gate-setup', 'role-gate-preview', 'role-gate-refresh', 'role-gate-status',
      'stats-setup', 'stats-refresh', 'stats-disable',
      'welcome-setup', 'welcome-test',
      'prayer-setup', 'prayer-refresh', 'prayer-disable',
      'server-audit', 'server-scan', 'server-backup', 'server-restore',
      'recommendation-setup', 'stage-setup', 'football-setup'
    ];

    const mockInteraction = {
      member: {
        id: 'member-123',
        permissions: { has: (perm) => perm === PermissionFlagsBits.Administrator ? false : false }
      },
      guild: { id: 'guild-1', ownerId: 'guild-owner-999' },
      user: { id: 'member-123', tag: 'NormalMember#1234' }
    };

    for (const cmdName of adminCommands) {
      const check = validateCommandAccess(mockInteraction, { data: { name: cmdName } });
      assert.equal(check.isAllowed, false, `Member biasa harus ditolak saat menjalankan /${cmdName}`);
      assert.equal(check.requiredLevel, AccessLevel.ADMIN);
      assert.ok(check.reason.includes('Administrator'), `Pesan penolakan harus menyebut Administrator`);
    }
  });

  test('5. Administrator dan Server Owner harus diizinkan menjalankan command administratif', () => {
    // 5a. Admin dengan izin Administrator
    const mockAdmin = {
      member: {
        id: 'admin-123',
        permissions: { has: (perm) => perm === PermissionFlagsBits.Administrator }
      },
      guild: { id: 'guild-1', ownerId: 'guild-owner-999' },
      user: { id: 'admin-123', tag: 'Admin#1234' }
    };

    const checkAdmin = validateCommandAccess(mockAdmin, { data: { name: 'setup' } });
    assert.equal(checkAdmin.isAllowed, true, 'Administrator harus diizinkan /setup');

    // 5b. Server Owner
    const mockOwner = {
      member: {
        id: 'guild-owner-999',
        permissions: { has: () => false }
      },
      guild: { id: 'guild-1', ownerId: 'guild-owner-999' },
      user: { id: 'guild-owner-999', tag: 'Owner#1234' }
    };

    const checkOwner = validateCommandAccess(mockOwner, { data: { name: 'server-restore' } });
    assert.equal(checkOwner.isAllowed, true, 'Server Owner harus diizinkan /server-restore');
  });

  test('6. Bot Owner yang dikonfigurasi di environment harus mendapatkan hak akses override', () => {
    const mockBotOwner = {
      member: {
        id: '999888777666',
        permissions: { has: () => false }
      },
      guild: { id: 'guild-1', ownerId: 'someone-else' },
      user: { id: '999888777666', tag: 'BotOwner#0001' }
    };

    assert.equal(isConfiguredBotOwner('999888777666'), true);
    assert.equal(isConfiguredBotOwner('unknown-user'), false);

    const check = validateCommandAccess(mockBotOwner, { data: { name: 'server-backup' } });
    assert.equal(check.isAllowed, true, 'Bot Owner yang dikonfigurasi harus diizinkan /server-backup');
  });

  test('7. /kick harus memerlukan izin KickMembers atau Administrator (Moderator/Admin)', () => {
    // Member biasa -> tolak
    const regularMember = {
      member: {
        id: 'member-1',
        permissions: { has: () => false }
      },
      guild: { id: 'guild-1', ownerId: 'owner-1' },
      user: { id: 'member-1' }
    };
    const check1 = validateCommandAccess(regularMember, { data: { name: 'kick' } });
    assert.equal(check1.isAllowed, false, 'Member biasa tidak boleh /kick');
    assert.ok(check1.reason.includes('Kick Members'));

    // Moderator dengan izin KickMembers -> izinkan
    const moderator = {
      member: {
        id: 'mod-1',
        permissions: { has: (perm) => perm === PermissionFlagsBits.KickMembers }
      },
      guild: { id: 'guild-1', ownerId: 'owner-1' },
      user: { id: 'mod-1' }
    };
    const check2 = validateCommandAccess(moderator, { data: { name: 'kick' } });
    assert.equal(check2.isAllowed, true, 'User dengan KickMembers harus diizinkan /kick');

    // Admin dengan izin Administrator -> izinkan
    const admin = {
      member: {
        id: 'admin-1',
        permissions: { has: (perm) => perm === PermissionFlagsBits.Administrator }
      },
      guild: { id: 'guild-1', ownerId: 'owner-1' },
      user: { id: 'admin-1' }
    };
    const check3 = validateCommandAccess(admin, { data: { name: 'kick' } });
    assert.equal(check3.isAllowed, true, 'User dengan Administrator harus diizinkan /kick');
  });

  test('8. Interaksi di luar guild (DM) harus ditolak secara ramah untuk command server', () => {
    const dmInteraction = {
      member: null,
      guild: null,
      user: { id: 'user-dm-1' }
    };

    const check = validateCommandAccess(dmInteraction, { data: { name: 'setup' } });
    assert.equal(check.isAllowed, false);
    assert.ok(check.reason.includes('di dalam server Discord'));
  });

  test('9. getAllCommandsByCategory harus mengelompokkan seluruh 43 command ke 11 kategori tanpa duplikasi', () => {
    const grouped = getAllCommandsByCategory();
    let totalCount = 0;

    for (const catId of Object.values(CommandCategory)) {
      assert.ok(Array.isArray(grouped[catId]), `Kategori ${catId} harus berbentuk array`);
      totalCount += grouped[catId].length;
    }

    assert.equal(totalCount, 43, 'Jumlah seluruh command terkelompok harus persis 43');
  });
});
