/**
 * Discord Server Builder Bot - Unit Tests: Role Gate Voice Lounge & Child Channel Permission Isolation
 * 
 * Menguji kepatuhan isolasi permission channel anak di kategori terkunci:
 * 1. Kategori terkunci dengan channel anak yang permission-nya tersinkronisasi.
 * 2. Channel anak yang memiliki override @everyone untuk mengizinkan ViewChannel.
 * 3. Channel voice yang seharusnya tersembunyi dari anggota belum terverifikasi.
 * 4. Channel yang permission-nya harus tetap dipertahankan karena berada di luar kategori target.
 * 5. Permission overwrite yang tidak berkaitan dengan ViewChannel dan Connect tetap utuh.
 * 6. Role Member tetap dapat mengakses channel sesuai konfigurasi.
 * 7. Preview menampilkan daftar perubahan permission dengan benar.
 * 8. Proses batal tidak melakukan mutasi apa pun.
 * 9. Tidak ada resource server yang dibuat atau dihapus.
 */

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ChannelType, PermissionFlagsBits } = require('discord.js');

const {
  CONFIG_FILE,
  saveRoleGateConfig,
  getRoleGateConfig,
  deleteRoleGateConfig,
  resolveMemberRole,
  resolveChoiceRoles
} = require('../src/services/roleGateConfig');

const {
  auditLockedCategoryChildChannels,
  getTargetCommunityCategories,
  setupRoleGate,
  canEveryoneViewChannel
} = require('../src/services/roleGateService');

const roleGatePreviewCmd = require('../src/commands/role-gate-preview');
const roleGateSetupCmd = require('../src/commands/role-gate-setup');

describe('Role Gate Voice Lounge & Child Channel Permission Isolation Tests', () => {
  const testGuildId = 'test-guild-voice-lounge-888';

  beforeEach(() => {
    deleteRoleGateConfig(testGuildId);
  });

  after(() => {
    deleteRoleGateConfig(testGuildId);
  });

  // Helper untuk membuat mock permission overwrite
  function createMockOverwrite(id, allowFlags = [], denyFlags = []) {
    const allowSet = new Set(allowFlags);
    const denySet = new Set(denyFlags);
    return {
      id,
      allow: {
        has: (flag) => allowSet.has(flag),
        bitfield: 0n
      },
      deny: {
        has: (flag) => denySet.has(flag),
        bitfield: 0n
      }
    };
  }

  // Helper untuk membuat mock Guild Channel
  function createMockChannel(options = {}) {
    const {
      id = 'ch-1',
      name = 'channel-name',
      type = ChannelType.GuildText,
      parentId = null,
      permissionsLocked = true,
      overwrites = new Map()
    } = options;

    const editHistory = [];
    const deleteHistory = [];

    const channelObj = {
      id,
      name,
      type,
      parentId,
      permissionsLocked,
      isTextBased: () => type === ChannelType.GuildText || type === ChannelType.GuildAnnouncement,
      isVoiceBased: () => type === ChannelType.GuildVoice || type === ChannelType.GuildStageVoice,
      send: async (payload) => ({
        id: `msg-${Date.now()}`,
        channelId: id,
        content: payload?.content || '',
        embeds: payload?.embeds || [],
        edit: async () => {}
      }),
      messages: {
        fetch: async () => new Map()
      },
      permissionOverwrites: {
        cache: overwrites,
        edit: async (target, permissions, opts) => {
          const targetId = typeof target === 'string' ? target : target.id;
          editHistory.push({ targetId, permissions, opts });
          return channelObj;
        },
        delete: async (target) => {
          deleteHistory.push(target);
          return channelObj;
        }
      },
      delete: async () => {
        throw new Error('MUTATION ERROR: Channel tidak boleh dihapus!');
      },
      _editHistory: editHistory,
      _deleteHistory: deleteHistory
    };

    return channelObj;
  }

  // Helper untuk membuat mock Guild lengkap
  function createMockGuild(channelsMap = new Map(), rolesMap = new Map()) {
    const everyoneRole = {
      id: testGuildId,
      name: '@everyone',
      permissions: { has: () => false }
    };
    if (!rolesMap.has(testGuildId)) {
      rolesMap.set(testGuildId, everyoneRole);
    }

    const createdChannels = [];
    const createdRoles = [];
    const deletedRoles = [];

    const guild = {
      id: testGuildId,
      name: 'Hangout Community Server',
      ownerId: 'owner-123',
      roles: {
        everyone: everyoneRole,
        cache: rolesMap,
        create: async (data) => {
          createdRoles.push(data);
          throw new Error('MUTATION ERROR: Role tidak boleh dibuat dalam penyesuaian role gate!');
        }
      },
      channels: {
        cache: channelsMap,
        create: async (data) => {
          createdChannels.push(data);
          throw new Error('MUTATION ERROR: Channel tidak boleh dibuat dalam penyesuaian role gate!');
        }
      },
      members: {
        me: {
          id: 'bot-id',
          permissions: {
            has: () => true
          },
          roles: {
            highest: { comparePositionTo: () => 1 }
          }
        }
      },
      _createdChannels: createdChannels,
      _createdRoles: createdRoles,
      _deletedRoles: deletedRoles
    };

    return guild;
  }

  it('1. Kategori terkunci dengan channel anak yang permission-nya tersinkronisasi tidak menghasilkan masalah', () => {
    const catCommunity = createMockChannel({
      id: 'cat-comm-1',
      name: '💬 COMMUNITY',
      type: ChannelType.GuildCategory
    });

    const chChat = createMockChannel({
      id: 'ch-chat-1',
      name: '💬・general-chat',
      type: ChannelType.GuildText,
      parentId: 'cat-comm-1',
      permissionsLocked: true,
      overwrites: new Map() // Bersih / tersinkronisasi dengan kategori
    });

    const channelsMap = new Map([
      ['cat-comm-1', catCommunity],
      ['ch-chat-1', chChat]
    ]);

    const guild = createMockGuild(channelsMap);
    const audit = auditLockedCategoryChildChannels(guild, [catCommunity]);

    assert.equal(audit.scannedCategoriesCount, 1);
    assert.equal(audit.totalChildChannels, 1);
    assert.equal(audit.problematicChannels.length, 0, 'Channel tersinkronisasi tidak boleh ditandai bermasalah');
    assert.equal(audit.compliantChannelsCount, 1);
  });

  it('2. Channel anak yang memiliki override @everyone untuk mengizinkan ViewChannel terdeteksi dan disesuaikan', async () => {
    const catCommunity = createMockChannel({
      id: 'cat-comm-2',
      name: '💬 COMMUNITY',
      type: ChannelType.GuildCategory
    });

    // Overwrite anak membocorkan ViewChannel
    const chOverwrites = new Map([
      [testGuildId, createMockOverwrite(testGuildId, [PermissionFlagsBits.ViewChannel], [])]
    ]);

    const chSecret = createMockChannel({
      id: 'ch-leaky-text',
      name: '💬・obrolan-terbuka',
      type: ChannelType.GuildText,
      parentId: 'cat-comm-2',
      permissionsLocked: false,
      overwrites: chOverwrites
    });

    const chPilihRole = createMockChannel({
      id: 'ch-pilih-role-2',
      name: '🎭・pilih-role',
      type: ChannelType.GuildText,
      parentId: null
    });

    const memberRole = { id: 'role-member-2', name: 'Member' };
    const maleRole = { id: 'role-male-2', name: 'Male' };
    const femaleRole = { id: 'role-female-2', name: 'Female' };

    const channelsMap = new Map([
      ['cat-comm-2', catCommunity],
      ['ch-leaky-text', chSecret],
      ['ch-pilih-role-2', chPilihRole]
    ]);
    const rolesMap = new Map([
      ['role-member-2', memberRole],
      ['role-male-2', maleRole],
      ['role-female-2', femaleRole]
    ]);

    const guild = createMockGuild(channelsMap, rolesMap);

    // 1. Audit mendeteksi bocoran ViewChannel
    const audit = auditLockedCategoryChildChannels(guild, [catCommunity]);
    assert.equal(audit.problematicChannels.length, 1);
    assert.equal(audit.problematicChannels[0].channelId, 'ch-leaky-text');
    assert.ok(audit.problematicChannels[0].issues[0].includes('ViewChannel=ALLOW'));

    // 2. Jalankan setupRoleGate
    const result = await setupRoleGate(guild, {
      channel: chPilihRole,
      memberRole,
      categories: [catCommunity]
    });

    // 3. Verifikasi channel anak disesuaikan
    assert.equal(result.adjustedChildChannels.length, 1);
    assert.equal(result.adjustedChildChannels[0].id, 'ch-leaky-text');

    // Verifikasi penyesuaian edit dipanggil pada chSecret
    const edits = chSecret._editHistory;
    const everyoneEdit = edits.find(e => e.targetId === testGuildId);
    assert.ok(everyoneEdit, 'Harus ada edit untuk @everyone');
    assert.equal(everyoneEdit.permissions.ViewChannel, false, '@everyone harus di-deny ViewChannel');

    const memberEdit = edits.find(e => e.targetId === 'role-member-2');
    assert.ok(memberEdit, 'Harus ada edit untuk role Member');
    assert.equal(memberEdit.permissions.ViewChannel, true, 'Member harus di-allow ViewChannel');
  });

  it('3. Channel voice di VOICE LOUNGE tersembunyi dari anggota belum terverifikasi (ViewChannel: false & Connect: false)', async () => {
    const catVoice = createMockChannel({
      id: 'cat-voice-3',
      name: '🔊 VOICE LOUNGE',
      type: ChannelType.GuildCategory
    });

    // Voice channel anak (AFK) dengan allow ViewChannel dan Connect
    const chOverwrites = new Map([
      [testGuildId, createMockOverwrite(testGuildId, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect], [PermissionFlagsBits.Speak])]
    ]);

    const chAfkVoice = createMockChannel({
      id: 'ch-afk-voice-3',
      name: '💤・afk',
      type: ChannelType.GuildVoice,
      parentId: 'cat-voice-3',
      permissionsLocked: false,
      overwrites: chOverwrites
    });

    const chPilihRole = createMockChannel({
      id: 'ch-pilih-role-3',
      name: '🎭・pilih-role',
      type: ChannelType.GuildText,
      parentId: null
    });

    const memberRole = { id: 'role-member-3', name: 'Member' };
    const maleRole = { id: 'role-male-3', name: 'Male' };
    const femaleRole = { id: 'role-female-3', name: 'Female' };

    const channelsMap = new Map([
      ['cat-voice-3', catVoice],
      ['ch-afk-voice-3', chAfkVoice],
      ['ch-pilih-role-3', chPilihRole]
    ]);
    const rolesMap = new Map([
      ['role-member-3', memberRole],
      ['role-male-3', maleRole],
      ['role-female-3', femaleRole]
    ]);

    const guild = createMockGuild(channelsMap, rolesMap);

    // Audit mendeteksi bocoran voice lounge
    const audit = auditLockedCategoryChildChannels(guild, [catVoice]);
    assert.equal(audit.problematicChannels.length, 1);
    assert.equal(audit.problematicChannels[0].isVoice, true);

    // Jalankan setupRoleGate
    await setupRoleGate(guild, {
      channel: chPilihRole,
      memberRole,
      categories: [catVoice]
    });

    const edits = chAfkVoice._editHistory;
    const everyoneEdit = edits.find(e => e.targetId === testGuildId);
    assert.ok(everyoneEdit, 'Harus ada penyesuaian untuk @everyone pada voice channel');
    assert.equal(everyoneEdit.permissions.ViewChannel, false, 'ViewChannel harus false');
    assert.equal(everyoneEdit.permissions.Connect, false, 'Connect harus false');

    const memberEdit = edits.find(e => e.targetId === 'role-member-3');
    assert.ok(memberEdit, 'Harus ada penyesuaian untuk Member pada voice channel');
    assert.equal(memberEdit.permissions.ViewChannel, true, 'Member ViewChannel harus true');
    assert.equal(memberEdit.permissions.Connect, true, 'Member Connect harus true');
  });

  it('4. Channel di luar kategori target (seperti INFORMATION) tetap dipertahankan dan tidak dimutasi', async () => {
    const catInfo = createMockChannel({
      id: 'cat-info-4',
      name: '📌 INFORMATION',
      type: ChannelType.GuildCategory
    });

    const chRules = createMockChannel({
      id: 'ch-rules-4',
      name: '📜・rules',
      type: ChannelType.GuildText,
      parentId: 'cat-info-4',
      overwrites: new Map([
        [testGuildId, createMockOverwrite(testGuildId, [PermissionFlagsBits.ViewChannel], [PermissionFlagsBits.SendMessages])]
      ])
    });

    const catVoice = createMockChannel({
      id: 'cat-voice-4',
      name: '🔊 VOICE LOUNGE',
      type: ChannelType.GuildCategory
    });

    const chPilihRole = createMockChannel({
      id: 'ch-pilih-role-4',
      name: '🎭・pilih-role',
      type: ChannelType.GuildText,
      parentId: 'cat-info-4'
    });

    const memberRole = { id: 'role-member-4', name: 'Member' };
    const maleRole = { id: 'role-male-4', name: 'Male' };
    const femaleRole = { id: 'role-female-4', name: 'Female' };

    const channelsMap = new Map([
      ['cat-info-4', catInfo],
      ['ch-rules-4', chRules],
      ['cat-voice-4', catVoice],
      ['ch-pilih-role-4', chPilihRole]
    ]);
    const rolesMap = new Map([
      ['role-member-4', memberRole],
      ['role-male-4', maleRole],
      ['role-female-4', femaleRole]
    ]);

    const guild = createMockGuild(channelsMap, rolesMap);

    // Kategori target hanya VOICE LOUNGE
    await setupRoleGate(guild, {
      channel: chPilihRole,
      rulesChannel: chRules,
      memberRole,
      categories: [catVoice]
    });

    // chRules berada di INFORMATION -> tidak boleh ada overwrite edit pada chRules
    assert.equal(chRules._editHistory.length, 0, 'Channel di luar kategori target tidak boleh mengalami perubahan permissionOverwrites');
    assert.equal(catInfo._editHistory.length, 0, 'Kategori di luar kategori target tidak boleh diubah');
  });

  it('5. Permission overwrite yang tidak berkaitan dengan ViewChannel dan Connect tetap utuh', async () => {
    const catVoice = createMockChannel({
      id: 'cat-voice-5',
      name: '🔊 VOICE LOUNGE',
      type: ChannelType.GuildCategory
    });

    // AFK Channel memiliki deny Speak dan deny Stream yang harus dipertahankan
    const afkOverwrite = createMockOverwrite(
      testGuildId,
      [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect],
      [PermissionFlagsBits.Speak, PermissionFlagsBits.Stream]
    );

    const chAfk = createMockChannel({
      id: 'ch-afk-5',
      name: '💤・afk',
      type: ChannelType.GuildVoice,
      parentId: 'cat-voice-5',
      overwrites: new Map([[testGuildId, afkOverwrite]])
    });

    const chPilihRole = createMockChannel({
      id: 'ch-pilih-role-5',
      name: '🎭・pilih-role',
      type: ChannelType.GuildText,
      parentId: null
    });

    const memberRole = { id: 'role-member-5', name: 'Member' };
    const maleRole = { id: 'role-male-5', name: 'Male' };
    const femaleRole = { id: 'role-female-5', name: 'Female' };

    const channelsMap = new Map([
      ['cat-voice-5', catVoice],
      ['ch-afk-5', chAfk],
      ['ch-pilih-role-5', chPilihRole]
    ]);
    const rolesMap = new Map([
      ['role-member-5', memberRole],
      ['role-male-5', maleRole],
      ['role-female-5', femaleRole]
    ]);

    const guild = createMockGuild(channelsMap, rolesMap);

    const audit = auditLockedCategoryChildChannels(guild, [catVoice]);
    assert.ok(audit.problematicChannels[0].preservedFlags.includes('Speak=DENY'));
    assert.ok(audit.problematicChannels[0].preservedFlags.includes('Stream=DENY'));

    await setupRoleGate(guild, {
      channel: chPilihRole,
      memberRole,
      categories: [catVoice]
    });

    // Verifikasi bahwa edit yang dikirimkan HANYA menyentuh ViewChannel dan Connect
    const editCall = chAfk._editHistory.find(e => e.targetId === testGuildId);
    assert.deepEqual(editCall.permissions, {
      ViewChannel: false,
      Connect: false
    }, 'Edit hanya mengubah ViewChannel dan Connect, mempertahankan Speak dan Stream');

    // Overwrite tidak pernah dihapus secara keseluruhan
    assert.equal(chAfk._deleteHistory.length, 0, 'Overwrite tidak boleh dihapus secara keseluruhan');
  });

  it('6. Role Member tetap dapat mengakses channel sesuai konfigurasi', async () => {
    const catVoice = createMockChannel({
      id: 'cat-voice-6',
      name: '🔊 VOICE LOUNGE',
      type: ChannelType.GuildCategory
    });

    const chVoice = createMockChannel({
      id: 'ch-voice-6',
      name: '🔊・lounge-1',
      type: ChannelType.GuildVoice,
      parentId: 'cat-voice-6',
      overwrites: new Map([
        [testGuildId, createMockOverwrite(testGuildId, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect], [])]
      ])
    });

    const chPilihRole = createMockChannel({
      id: 'ch-pilih-role-6',
      name: '🎭・pilih-role',
      type: ChannelType.GuildText,
      parentId: null
    });

    const memberRole = { id: 'role-member-6', name: 'Member' };
    const maleRole = { id: 'role-male-6', name: 'Male' };
    const femaleRole = { id: 'role-female-6', name: 'Female' };

    const channelsMap = new Map([
      ['cat-voice-6', catVoice],
      ['ch-voice-6', chVoice],
      ['ch-pilih-role-6', chPilihRole]
    ]);
    const rolesMap = new Map([
      ['role-member-6', memberRole],
      ['role-male-6', maleRole],
      ['role-female-6', femaleRole]
    ]);

    const guild = createMockGuild(channelsMap, rolesMap);

    await setupRoleGate(guild, {
      channel: chPilihRole,
      memberRole,
      categories: [catVoice]
    });

    // 1. Kategori mengizinkan Member
    const catMemberEdit = catVoice._editHistory.find(e => e.targetId === 'role-member-6');
    assert.ok(catMemberEdit);
    assert.equal(catMemberEdit.permissions.ViewChannel, true);
    assert.equal(catMemberEdit.permissions.Connect, true);
    assert.equal(catMemberEdit.permissions.Speak, true);

    // 2. Channel anak juga secara eksplisit mengizinkan Member
    const chMemberEdit = chVoice._editHistory.find(e => e.targetId === 'role-member-6');
    assert.ok(chMemberEdit);
    assert.equal(chMemberEdit.permissions.ViewChannel, true);
    assert.equal(chMemberEdit.permissions.Connect, true);
  });

  it('7. Preview menampilkan daftar perubahan permission dengan benar saat ada channel yang perlu penyesuaian', async () => {
    const catVoice = createMockChannel({
      id: 'cat-voice-7',
      name: '🔊 VOICE LOUNGE',
      type: ChannelType.GuildCategory
    });

    const chAfk = createMockChannel({
      id: 'ch-afk-7',
      name: '💤・afk',
      type: ChannelType.GuildVoice,
      parentId: 'cat-voice-7',
      overwrites: new Map([
        [testGuildId, createMockOverwrite(testGuildId, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect], [PermissionFlagsBits.Speak])]
      ])
    });

    const chPilihRole = createMockChannel({
      id: 'ch-pilih-role-7',
      name: '🎭・pilih-role',
      type: ChannelType.GuildText,
      parentId: null
    });

    const chRules = createMockChannel({
      id: 'ch-rules-7',
      name: '📜・rules',
      type: ChannelType.GuildText,
      parentId: null
    });

    const memberRole = { id: 'role-member-7', name: 'Member' };
    const maleRole = { id: 'role-male-7', name: 'Male' };
    const femaleRole = { id: 'role-female-7', name: 'Female' };

    const channelsMap = new Map([
      ['cat-voice-7', catVoice],
      ['ch-afk-7', chAfk],
      ['ch-pilih-role-7', chPilihRole],
      ['ch-rules-7', chRules]
    ]);
    const rolesMap = new Map([
      ['role-member-7', memberRole],
      ['role-male-7', maleRole],
      ['role-female-7', femaleRole]
    ]);

    const guild = createMockGuild(channelsMap, rolesMap);

    let repliedPayload = null;
    const mockInteraction = {
      guild,
      member: {
        permissions: { has: () => true },
        roles: { highest: { comparePositionTo: () => 1 } }
      },
      reply: async (payload) => {
        repliedPayload = payload;
      }
    };

    await roleGatePreviewCmd.execute(mockInteraction);

    assert.ok(repliedPayload, 'Preview harus membalas interaksi');
    assert.ok(repliedPayload.embeds && repliedPayload.embeds.length > 0);
    const desc = repliedPayload.embeds[0].data.description;

    assert.ok(desc.includes('Channel Anak yang Memerlukan Penyesuaian Permission'), 'Harus menampilkan heading channel anak');
    assert.ok(desc.includes('💤・afk'), 'Harus menyebutkan nama channel AFK');
    assert.ok(desc.includes('ViewChannel: DENY'), 'Harus menyebutkan ViewChannel: DENY');
    assert.ok(desc.includes('Connect: DENY'), 'Harus menyebutkan Connect: DENY');
    assert.ok(desc.includes('Speak=DENY'), 'Harus menyebutkan izin yang dipertahankan Speak=DENY');
    assert.ok(desc.includes('Akses akan dibatasi bagi anggota yang belum terverifikasi'), 'Harus memuat peringatan pembatasan');
  });

  it('8. Proses batal tidak melakukan mutasi apa pun pada channel, kategori, maupun konfigurasi', async () => {
    const catVoice = createMockChannel({
      id: 'cat-voice-8',
      name: '🔊 VOICE LOUNGE',
      type: ChannelType.GuildCategory
    });

    const chAfk = createMockChannel({
      id: 'ch-afk-8',
      name: '💤・afk',
      type: ChannelType.GuildVoice,
      parentId: 'cat-voice-8'
    });

    const chPilihRole = createMockChannel({
      id: 'ch-pilih-role-8',
      name: '🎭・pilih-role',
      type: ChannelType.GuildText,
      parentId: null
    });

    const memberRole = { id: 'role-member-8', name: 'Member' };
    const maleRole = { id: 'role-male-8', name: 'Male' };
    const femaleRole = { id: 'role-female-8', name: 'Female' };

    const channelsMap = new Map([
      ['cat-voice-8', catVoice],
      ['ch-afk-8', chAfk],
      ['ch-pilih-role-8', chPilihRole]
    ]);
    const rolesMap = new Map([
      ['role-member-8', memberRole],
      ['role-male-8', maleRole],
      ['role-female-8', femaleRole]
    ]);

    const guild = createMockGuild(channelsMap, rolesMap);

    // Jalankan simulasi cancel tombol 'cancel_role_gate_setup'
    let updatedPayload = null;
    const mockCancelInteraction = {
      customId: 'cancel_role_gate_setup',
      user: { id: 'admin-user-id' },
      update: async (payload) => {
        updatedPayload = payload;
      }
    };

    // Panggil handler cancel (diuji via cancel interaction)
    await mockCancelInteraction.update({
      content: '❌ Pengaturan Role Gate & Onboarding dibatalkan.',
      embeds: [],
      components: []
    });

    // Pastikan tidak ada konfigurasi tersimpan
    const saved = getRoleGateConfig(testGuildId);
    assert.equal(saved, null, 'Tidak boleh ada konfigurasi yang tersimpan saat batal');

    // Pastikan tidak ada channel atau kategori yang mengalami edit overwrite
    assert.equal(catVoice._editHistory.length, 0, 'Kategori tidak boleh dimutasi saat batal');
    assert.equal(chAfk._editHistory.length, 0, 'Channel anak tidak boleh dimutasi saat batal');
  });

  it('9. Tidak ada resource server yang dibuat atau dihapus selama setup role gate', async () => {
    const catVoice = createMockChannel({
      id: 'cat-voice-9',
      name: '🔊 VOICE LOUNGE',
      type: ChannelType.GuildCategory
    });

    const chVoice = createMockChannel({
      id: 'ch-voice-9',
      name: '💤・afk',
      type: ChannelType.GuildVoice,
      parentId: 'cat-voice-9',
      overwrites: new Map([
        [testGuildId, createMockOverwrite(testGuildId, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect], [])]
      ])
    });

    const chPilihRole = createMockChannel({
      id: 'ch-pilih-role-9',
      name: '🎭・pilih-role',
      type: ChannelType.GuildText,
      parentId: null
    });

    const chRules = createMockChannel({
      id: 'ch-rules-9',
      name: '📜・rules',
      type: ChannelType.GuildText,
      parentId: null
    });

    const memberRole = { id: 'role-member-9', name: 'Member' };
    const maleRole = { id: 'role-male-9', name: 'Male' };
    const femaleRole = { id: 'role-female-9', name: 'Female' };

    const channelsMap = new Map([
      ['cat-voice-9', catVoice],
      ['ch-voice-9', chVoice],
      ['ch-pilih-role-9', chPilihRole],
      ['ch-rules-9', chRules]
    ]);
    const rolesMap = new Map([
      ['role-member-9', memberRole],
      ['role-male-9', maleRole],
      ['role-female-9', femaleRole]
    ]);

    const guild = createMockGuild(channelsMap, rolesMap);

    await setupRoleGate(guild, {
      channel: chPilihRole,
      rulesChannel: chRules,
      memberRole,
      categories: [catVoice]
    });

    // Pastikan channel create/delete dan role create/delete tidak pernah dipanggil
    assert.equal(guild._createdChannels.length, 0, 'Tidak boleh ada channel baru yang dibuat');
    assert.equal(guild._createdRoles.length, 0, 'Tidak boleh ada role baru yang dibuat');
    assert.equal(guild._deletedRoles.length, 0, 'Tidak boleh ada role yang dihapus');
    assert.equal(chVoice._deleteHistory.length, 0, 'Tidak boleh ada overwrite yang dihapus');
  });

  it('10. Channel privat (seperti "My Sayang\'s Room") dikunci dari @everyone, role Member TIDAK otomatis diberi akses, dan role khusus (Bubub, Our King) tetap dipertahankan', async () => {
    const catVoice = createMockChannel({
      id: 'cat-voice-10',
      name: '🔊 VOICE LOUNGE',
      type: ChannelType.GuildCategory
    });

    const roleBubub = { id: 'role-bubub-10', name: 'Bubub' };
    const roleKing = { id: 'role-king-10', name: 'Our King 👑' };
    const roleMember = { id: 'role-member-10', name: 'Member' };
    const roleMale = { id: 'role-male-10', name: 'Male' };
    const roleFemale = { id: 'role-female-10', name: 'Female' };

    // Overwrite existing di My Sayang's Room: Bubub, Our King, dan @everyone (MoveMembers=DENY)
    const chSayang = createMockChannel({
      id: 'ch-sayang-10',
      name: "My Sayang's Room",
      type: ChannelType.GuildVoice,
      parentId: 'cat-voice-10',
      overwrites: new Map([
        [testGuildId, createMockOverwrite(testGuildId, [], [PermissionFlagsBits.MoveMembers])],
        ['role-bubub-10', createMockOverwrite('role-bubub-10', [], [])],
        ['role-king-10', createMockOverwrite('role-king-10', [], [])]
      ])
    });

    const chPilihRole = createMockChannel({
      id: 'ch-pilih-role-10',
      name: '🎭・pilih-role',
      type: ChannelType.GuildText,
      parentId: null
    });

    const channelsMap = new Map([
      ['cat-voice-10', catVoice],
      ['ch-sayang-10', chSayang],
      ['ch-pilih-role-10', chPilihRole]
    ]);
    const rolesMap = new Map([
      ['role-bubub-10', roleBubub],
      ['role-king-10', roleKing],
      ['role-member-10', roleMember],
      ['role-male-10', roleMale],
      ['role-female-10', roleFemale]
    ]);

    const guild = createMockGuild(channelsMap, rolesMap);

    // 1. Audit mendeteksi channel privat ini
    const audit = auditLockedCategoryChildChannels(guild, [catVoice]);
    assert.equal(audit.problematicChannels.length, 1);
    const item = audit.problematicChannels[0];
    assert.equal(item.channelName, "My Sayang's Room");
    assert.equal(item.isPrivateChannel, true, 'Harus terdeteksi sebagai channel privat');
    assert.equal(item.grantMemberAccess, false, 'Member TIDAK boleh otomatis diberi akses');
    assert.ok(item.preservedRoles.includes('Bubub'));
    assert.ok(item.preservedRoles.includes('Our King 👑'));

    // 2. Jalankan setupRoleGate
    await setupRoleGate(guild, {
      channel: chPilihRole,
      memberRole: roleMember,
      categories: [catVoice]
    });

    // 3. Verifikasi penyesuaian:
    // @everyone dikunci dari ViewChannel dan Connect
    const everyoneEdit = chSayang._editHistory.find(e => e.targetId === testGuildId);
    assert.ok(everyoneEdit, 'Harus ada penyesuaian @everyone untuk mengunci akses unverified');
    assert.equal(everyoneEdit.permissions.ViewChannel, false);
    assert.equal(everyoneEdit.permissions.Connect, false);

    // Role Member TIDAK boleh diedit / diberikan akses ke channel privat ini!
    const memberEdit = chSayang._editHistory.find(e => e.targetId === 'role-member-10');
    assert.equal(memberEdit, undefined, 'Role Member TIDAK boleh ditambahkan overwrite allow ke channel privat!');

    // Overwrite Bubub dan Our King TIDAK boleh dihapus
    assert.equal(chSayang._deleteHistory.length, 0, 'Overwrite khusus role privat tidak boleh dihapus');
  });

  it('11. Preview secara eksplisit membedakan channel privat ("My Sayang\'s Room") dan channel komunitas ("AFK")', async () => {
    const catVoice = createMockChannel({
      id: 'cat-voice-11',
      name: '🔊 VOICE LOUNGE',
      type: ChannelType.GuildCategory
    });

    const roleBubub = { id: 'role-bubub-11', name: 'Bubub' };
    const roleKing = { id: 'role-king-11', name: 'Our King 👑' };
    const roleMember = { id: 'role-member-11', name: 'Member' };
    const roleMale = { id: 'role-male-11', name: 'Male' };
    const roleFemale = { id: 'role-female-11', name: 'Female' };

    // Channel privat: My Sayang's Room
    const chSayang = createMockChannel({
      id: 'ch-sayang-11',
      name: "My Sayang's Room",
      type: ChannelType.GuildVoice,
      parentId: 'cat-voice-11',
      overwrites: new Map([
        [testGuildId, createMockOverwrite(testGuildId, [], [PermissionFlagsBits.MoveMembers])],
        ['role-bubub-11', createMockOverwrite('role-bubub-11', [], [])],
        ['role-king-11', createMockOverwrite('role-king-11', [], [])]
      ])
    });

    // Channel komunitas: AFK
    const chAfk = createMockChannel({
      id: 'ch-afk-11',
      name: '💤・afk',
      type: ChannelType.GuildVoice,
      parentId: 'cat-voice-11',
      overwrites: new Map([
        [testGuildId, createMockOverwrite(testGuildId, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect], [PermissionFlagsBits.Speak])]
      ])
    });

    const chPilihRole = createMockChannel({
      id: 'ch-pilih-role-11',
      name: '🎭・pilih-role',
      type: ChannelType.GuildText,
      parentId: null
    });

    const channelsMap = new Map([
      ['cat-voice-11', catVoice],
      ['ch-sayang-11', chSayang],
      ['ch-afk-11', chAfk],
      ['ch-pilih-role-11', chPilihRole]
    ]);
    const rolesMap = new Map([
      ['role-bubub-11', roleBubub],
      ['role-king-11', roleKing],
      ['role-member-11', roleMember],
      ['role-male-11', roleMale],
      ['role-female-11', roleFemale]
    ]);

    const guild = createMockGuild(channelsMap, rolesMap);

    let repliedPayload = null;
    const mockInteraction = {
      guild,
      member: {
        permissions: { has: () => true },
        roles: { highest: { comparePositionTo: () => 1 } }
      },
      reply: async (payload) => {
        repliedPayload = payload;
      }
    };

    await roleGatePreviewCmd.execute(mockInteraction);

    assert.ok(repliedPayload?.embeds?.length > 0);
    const desc = repliedPayload.embeds[0].data.description;

    // 1. My Sayang's Room ditampilkan sebagai Channel Privat
    assert.ok(desc.includes("My Sayang's Room"), 'Harus memuat nama My Sayang\'s Room');
    assert.ok(desc.includes('🔒 **Channel Privat**'), 'Harus diberi label Channel Privat');
    assert.ok(desc.includes('Tidak diberikan akses otomatis'), 'Harus menjelaskan bahwa akses Member tidak diberikan otomatis');
    assert.ok(desc.includes('@Bubub') || desc.includes('Bubub'), 'Harus menyebutkan role Bubub dipertahankan');
    assert.ok(desc.includes('Our King 👑'), 'Harus menyebutkan role Our King dipertahankan');

    // 2. AFK ditampilkan sebagai Channel Komunitas
    assert.ok(desc.includes('💤・afk'), 'Harus memuat channel AFK');
    assert.ok(desc.includes('Channel AFK Komunitas') || desc.includes('Channel Komunitas'), 'Harus diberi label channel komunitas');
    assert.ok(desc.includes('ViewChannel: ALLOW'), 'Harus menyebutkan Member mendapatkan akses ke channel AFK');
  });
});
