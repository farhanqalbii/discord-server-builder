/**
 * Test Suite: Validation Engine
 * Menguji validasi environment, hak akses pengguna, dan kapasitas server.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { PermissionFlagsBits } = require('discord.js');
const { validateEnv, validateUserPermission, checkServerCapacity } = require('../src/utils/validation');

describe('Validation Utilities Tests', () => {
  it('validateEnv harus gagal jika environment belum diisi', () => {
    // Simpan env asli
    const originalToken = process.env.DISCORD_TOKEN;
    const originalClient = process.env.CLIENT_ID;

    process.env.DISCORD_TOKEN = '';
    process.env.CLIENT_ID = 'isi_application_id_di_sini';

    const result = validateEnv();
    assert.equal(result.valid, false);
    assert.ok(result.errors.length >= 2);

    // Kembalikan env
    process.env.DISCORD_TOKEN = originalToken;
    process.env.CLIENT_ID = originalClient;
  });

  it('validateUserPermission harus mengizinkan Server Owner', () => {
    const mockGuild = { ownerId: 'user-123' };
    const mockMember = {
      id: 'user-123',
      permissions: { has: () => false }
    };

    const check = validateUserPermission(mockMember, mockGuild);
    assert.equal(check.isAllowed, true);
  });

  it('validateUserPermission harus mengizinkan anggota berizin Administrator', () => {
    const mockGuild = { ownerId: 'other-user' };
    const mockMember = {
      id: 'admin-user',
      permissions: {
        has: (perm) => perm === PermissionFlagsBits.Administrator
      }
    };

    const check = validateUserPermission(mockMember, mockGuild);
    assert.equal(check.isAllowed, true);
  });

  it('validateUserPermission harus menolak anggota biasa tanpa izin Admin', () => {
    const mockGuild = { ownerId: 'owner-user' };
    const mockMember = {
      id: 'regular-user',
      permissions: { has: () => false }
    };

    const check = validateUserPermission(mockMember, mockGuild);
    assert.equal(check.isAllowed, false);
    assert.ok(check.reason.includes('Administrator'));
  });

  it('checkServerCapacity harus mendeteksi jika melebihi batas 500 channel Discord', () => {
    const mockGuild = {
      channels: { cache: { size: 495 } },
      roles: { cache: { size: 20 } }
    };

    const check = checkServerCapacity(mockGuild, { channelsCount: 10, rolesCount: 5 });
    assert.equal(check.canFit, false);
    assert.ok(check.reason.includes('channel'));
  });

  it('checkServerCapacity harus lolos jika kapasitas mencukupi', () => {
    const mockGuild = {
      channels: { cache: { size: 20 } },
      roles: { cache: { size: 10 } }
    };

    const check = checkServerCapacity(mockGuild, { channelsCount: 15, rolesCount: 7 });
    assert.equal(check.canFit, true);
  });
});
