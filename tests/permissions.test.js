/**
 * Test Suite: Permissions & Roles Engine
 * Menguji keamanan hierarki role dan channel overwrites.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { PermissionFlagsBits } = require('discord.js');
const { DEFAULT_ROLES, OVERWRITE_PRESETS, buildChannelOverwrites } = require('../src/builders/permissions');

describe('Permissions & Roles Engine Tests', () => {
  it('HANYA role Owner dan Administrator yang boleh memiliki Administrator permission', () => {
    for (const role of DEFAULT_ROLES) {
      const hasAdmin = role.permissions.includes(PermissionFlagsBits.Administrator);
      if (role.name === 'Owner' || role.name === 'Administrator') {
        assert.ok(hasAdmin, `Role "${role.name}" harus memiliki permission Administrator`);
      } else {
        assert.ok(!hasAdmin, `Role "${role.name}" TIDAK BOLEH memiliki permission Administrator`);
      }
    }
  });

  it('Role Moderator harus memiliki permission moderasi tetapi BUKAN Administrator', () => {
    const mod = DEFAULT_ROLES.find(r => r.name === 'Moderator');
    assert.ok(mod, 'Role Moderator harus ada');
    assert.ok(mod.permissions.includes(PermissionFlagsBits.ManageMessages));
    assert.ok(mod.permissions.includes(PermissionFlagsBits.KickMembers));
    assert.ok(mod.permissions.includes(PermissionFlagsBits.BanMembers));
    assert.ok(!mod.permissions.includes(PermissionFlagsBits.Administrator));
  });

  it('buildChannelOverwrites READ_ONLY harus melarang @everyone mengirim pesan', () => {
    const everyoneId = 'everyone-123';
    const roleMap = new Map([
      ['Administrator', 'admin-456'],
      ['Moderator', 'mod-789']
    ]);

    const overwrites = buildChannelOverwrites(OVERWRITE_PRESETS.READ_ONLY, everyoneId, roleMap);
    const everyoneOw = overwrites.find(ow => ow.id === everyoneId);

    assert.ok(everyoneOw, 'Harus ada overwrite untuk @everyone');
    assert.ok(everyoneOw.deny.includes(PermissionFlagsBits.SendMessages), '@everyone harus dilarang SendMessages');
    assert.ok(everyoneOw.allow.includes(PermissionFlagsBits.ViewChannel), '@everyone harus diizinkan ViewChannel');
  });

  it('buildChannelOverwrites STAFF_ONLY harus menyembunyikan channel dari @everyone', () => {
    const everyoneId = 'everyone-123';
    const roleMap = new Map([
      ['Administrator', 'admin-456'],
      ['Moderator', 'mod-789']
    ]);

    const overwrites = buildChannelOverwrites(OVERWRITE_PRESETS.STAFF_ONLY, everyoneId, roleMap);
    const everyoneOw = overwrites.find(ow => ow.id === everyoneId);
    const adminOw = overwrites.find(ow => ow.id === 'admin-456');

    assert.ok(everyoneOw.deny.includes(PermissionFlagsBits.ViewChannel), '@everyone harus dilarang ViewChannel');
    assert.ok(adminOw.allow.includes(PermissionFlagsBits.ViewChannel), 'Admin harus diizinkan ViewChannel');
  });

  it('buildChannelOverwrites PUBLIC_TEXT harus membatasi role Muted', () => {
    const everyoneId = 'everyone-123';
    const roleMap = new Map([
      ['Muted', 'muted-999']
    ]);

    const overwrites = buildChannelOverwrites(OVERWRITE_PRESETS.PUBLIC_TEXT, everyoneId, roleMap);
    const mutedOw = overwrites.find(ow => ow.id === 'muted-999');

    assert.ok(mutedOw, 'Harus ada overwrite khusus untuk role Muted');
    assert.ok(mutedOw.deny.includes(PermissionFlagsBits.SendMessages), 'Muted harus dilarang SendMessages');
  });

  it('buildChannelOverwrites PUBLIC_VOICE harus melarang role Muted berbicara', () => {
    const everyoneId = 'everyone-123';
    const roleMap = new Map([
      ['Muted', 'muted-999']
    ]);

    const overwrites = buildChannelOverwrites(OVERWRITE_PRESETS.PUBLIC_VOICE, everyoneId, roleMap);
    const mutedOw = overwrites.find(ow => ow.id === 'muted-999');

    assert.ok(mutedOw, 'Harus ada overwrite voice untuk Muted');
    assert.ok(mutedOw.deny.includes(PermissionFlagsBits.Speak), 'Muted harus dilarang Speak di voice');
  });
});
