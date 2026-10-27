/**
 * Discord Server Builder Bot - Unit Tests: Automatic Server Rules Publication & Guardrails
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
  resolveRulesChannel,
  resolveRoleGateChannel,
  resolveMemberRole,
  resolveChoiceRoles
} = require('../src/services/roleGateConfig');

const {
  SERVER_RULES,
  createServerRulesEmbed,
  canEveryoneViewChannel,
  findRulesChannelMatch,
  publishOrUpdateServerRules,
  publishOrUpdateRulesAgreement,
  createRulesAgreementPanel,
  createRoleChoicePanel,
  createLegacyRedirectNotice,
  setupRoleGate,
  refreshOrPostPanels,
  handleRoleGateButton,
  CUSTOM_IDS,
  clearActiveClicks
} = require('../src/services/roleGateService');

describe('Automatic Server Rules Publication & Guardrails Tests', () => {
  const testGuildId = 'test-guild-rules-embed-777';
  after(() => {
    deleteRoleGateConfig(testGuildId);
    deleteRoleGateConfig('test-guild-ambig-rules');
    deleteRoleGateConfig('test-guild-norules');
    deleteRoleGateConfig('test-guild-locked-rules');
  });

  beforeEach(() => {
    deleteRoleGateConfig(testGuildId);
    clearActiveClicks();
  });

  it('1. createServerRulesEmbed harus berisi seluruh 10 peraturan server komunitas', () => {
    assert.equal(SERVER_RULES.length, 10, 'Harus ada tepat 10 peraturan server');

    const mockGuild = {
      id: testGuildId,
      name: 'Komunitas Teman Santai',
      channels: { cache: new Map() }
    };

    const embed = createServerRulesEmbed(mockGuild);
    const desc = embed.data.description;

    assert.ok(desc.includes('1. Saling Menghormati'), 'Peraturan 1 harus ada');
    assert.ok(desc.includes('Saling menghormati dan tidak melakukan bullying, pelecehan, atau diskriminasi.'), 'Deskripsi 1 harus persis');

    assert.ok(desc.includes('2. Anti-Spam & Flood'), 'Peraturan 2 harus ada');
    assert.ok(desc.includes('Tidak melakukan spam, flood, atau mention berlebihan.'), 'Deskripsi 2 harus persis');

    assert.ok(desc.includes('3. Kesesuaian Channel'), 'Peraturan 3 harus ada');
    assert.ok(desc.includes('Menggunakan channel sesuai fungsinya.'), 'Deskripsi 3 harus persis');

    assert.ok(desc.includes('4. Menjaga Privasi'), 'Peraturan 4 harus ada');
    assert.ok(desc.includes('Menjaga privasi dan tidak menyebarkan informasi pribadi tanpa izin.'), 'Deskripsi 4 harus persis');

    assert.ok(desc.includes('5. Keamanan Akun & Komunitas'), 'Peraturan 5 harus ada');
    assert.ok(desc.includes('Tidak melakukan scam, phishing, atau menyebarkan malware.'), 'Deskripsi 5 harus persis');

    assert.ok(desc.includes('6. Konten Bersih & Legal'), 'Peraturan 6 harus ada');
    assert.ok(desc.includes('Tidak mengirim konten NSFW, ilegal, atau melanggar aturan Discord.'), 'Deskripsi 6 harus persis');

    assert.ok(desc.includes('7. Izin Promosi'), 'Peraturan 7 harus ada');
    assert.ok(desc.includes('Tidak melakukan promosi tanpa izin.'), 'Deskripsi 7 harus persis');

    assert.ok(desc.includes('8. Ketertiban Voice Channel'), 'Peraturan 8 harus ada');
    assert.ok(desc.includes('Menggunakan voice channel dengan tertib.'), 'Deskripsi 8 harus persis');

    assert.ok(desc.includes('9. Hormati Staf & Saluran Laporan'), 'Peraturan 9 harus ada');
    assert.ok(desc.includes('Menghormati staf dan menggunakan jalur laporan yang sesuai.'), 'Deskripsi 9 harus persis');

    assert.ok(desc.includes('10. Kepatuhan Regulasi Discord'), 'Peraturan 10 harus ada');
    assert.ok(desc.includes('Mematuhi Discord Terms of Service dan Community Guidelines.'), 'Deskripsi 10 harus persis');
  });

  it('2. Rules embed dibuat saat belum ada pesan sebelumnya di channel #rules', async () => {
    let sentPayload = null;
    let sendCalls = 0;

    const mockRulesChannel = {
      id: 'ch-rules-101',
      name: '📜・rules',
      type: ChannelType.GuildText,
      parentId: 'cat-info-1',
      isTextBased: () => true,
      messages: {
        fetch: async () => { throw new Error('Unknown Message'); }
      },
      send: async (payload) => {
        sendCalls++;
        sentPayload = payload;
        return { id: 'msg-rules-new-888', ...payload };
      }
    };

    const mockGuild = {
      id: testGuildId,
      name: 'Server Uji Rules',
      channels: {
        cache: new Map([
          ['cat-info-1', { id: 'cat-info-1', name: '📌 INFORMATION', type: ChannelType.GuildCategory }],
          ['ch-rules-101', mockRulesChannel]
        ])
      },
      roles: { everyone: { id: testGuildId, permissions: { has: () => true } } }
    };

    const result = await publishOrUpdateServerRules(mockGuild);

    assert.equal(result.success, true);
    assert.equal(result.created, true);
    assert.equal(result.updated, false);
    assert.equal(result.messageId, 'msg-rules-new-888');
    assert.equal(result.channelId, 'ch-rules-101');
    assert.equal(sendCalls, 1, 'Harus mengirim 1 pesan embed rules');
    assert.ok(sentPayload.embeds[0].data.title.includes('Peraturan Komunitas'));
  });

  it('3. Pesan rules existing diperbarui tanpa duplikasi (edit in-place)', async () => {
    let editCalls = 0;
    let sendCalls = 0;
    let editedPayload = null;

    const guildId3 = 'test-guild-rules-existing-3';
    try {
      // Simpan config yang sudah memiliki rulesContentMessageId
      saveRoleGateConfig(guildId3, {
        rulesContentMessageId: 'msg-rules-existing-777',
        rulesContentChannelId: 'ch-rules-101'
      });

      const mockExistingMessage = {
        id: 'msg-rules-existing-777',
        author: { id: 'bot-id-123', bot: true },
        edit: async (payload) => {
          editCalls++;
          editedPayload = payload;
          return mockExistingMessage;
        }
      };

      const mockRulesChannel = {
        id: 'ch-rules-101',
        name: '📜・rules',
        type: ChannelType.GuildText,
        parentId: 'cat-info-1',
        isTextBased: () => true,
        messages: {
          fetch: async (id) => {
            if (id === 'msg-rules-existing-777' || (typeof id === 'object' && id.limit)) return mockExistingMessage;
            throw new Error('Message not found');
          }
        },
        send: async () => {
          sendCalls++;
          return { id: 'msg-duplicate-bad' };
        }
      };

      const mockGuild = {
        id: guildId3,
        name: 'Server Uji Rules Existing',
        channels: {
          cache: new Map([
            ['cat-info-1', { id: 'cat-info-1', name: '📌 INFORMATION', type: ChannelType.GuildCategory }],
            ['ch-rules-101', mockRulesChannel]
          ])
        },
        members: { me: { id: 'bot-id-123' } },
        roles: { everyone: { id: guildId3, permissions: { has: () => true } } }
      };

      const result = await publishOrUpdateServerRules(mockGuild);

      assert.equal(result.success, true);
      assert.equal(result.updated, true);
      assert.equal(result.created, false);
      assert.equal(result.messageId, 'msg-rules-existing-777');
      assert.equal(editCalls, 1, 'Pesan existing harus di-edit');
      assert.equal(sendCalls, 0, 'TIDAK boleh memanggil send() baru ketika pesan existing ditemukan');
      assert.ok(editedPayload.embeds[0].data.title.includes('Peraturan Komunitas'));
    } finally {
      deleteRoleGateConfig(guildId3);
    }
  });

  it('4. ID pesan rules disimpan pada properti terpisah dari panel persetujuan (rulesContentMessageId !== rulesMessageId)', async () => {
    let panelSendCount = 0;
    let rulesSendCount = 0;

    const mockRulesChannel = {
      id: 'ch-rules-real',
      name: '📜・rules',
      type: ChannelType.GuildText,
      parentId: 'cat-info-1',
      isTextBased: () => true,
      messages: { fetch: async () => { throw new Error('none'); } },
      send: async () => {
        rulesSendCount++;
        return {
          id: rulesSendCount === 1 ? 'msg-rules-content-unique-111' : 'msg-rules-agreement-unique-222'
        };
      }
    };

    const mockPilihRoleChannel = {
      id: 'ch-pilih-role-real',
      name: '🎭・pilih-role',
      type: ChannelType.GuildText,
      parentId: 'cat-info-1',
      isTextBased: () => true,
      messages: { fetch: async () => { throw new Error('none'); } },
      send: async () => {
        panelSendCount++;
        return { id: `msg-panel-roles-${panelSendCount}` };
      }
    };

    const mockMemberRole = { id: 'role-member-id', name: 'Member' };
    const mockMaleRole = { id: 'role-male-id', name: 'Male' };
    const mockFemaleRole = { id: 'role-female-id', name: 'Female' };

    const guildId4 = 'test-guild-rules-separate-4';
    try {
      const mockGuild = {
        id: guildId4,
        name: 'Server Role Gate Separation Test',
        roles: {
          everyone: { id: guildId4, permissions: { has: () => true } },
          cache: new Map([
            ['role-member-id', mockMemberRole],
            ['role-male-id', mockMaleRole],
            ['role-female-id', mockFemaleRole]
          ])
        },
        channels: {
          cache: new Map([
            ['cat-info-1', { id: 'cat-info-1', name: '📌 INFORMATION', type: ChannelType.GuildCategory }],
            ['ch-rules-real', mockRulesChannel],
            ['ch-pilih-role-real', mockPilihRoleChannel]
          ])
        }
      };

      const result = await setupRoleGate(mockGuild, {
        channel: mockPilihRoleChannel,
        memberRole: mockMemberRole,
        categories: []
      });

      const savedConfig = getRoleGateConfig(guildId4);
      assert.ok(savedConfig, 'Konfigurasi harus tersimpan');

      // Pastikan properti terpisah
      assert.equal(savedConfig.rulesContentMessageId, 'msg-rules-content-unique-111');
      assert.equal(savedConfig.rulesContentChannelId, 'ch-rules-real');
      assert.equal(savedConfig.rulesChannelId, 'ch-rules-real');
      assert.equal(savedConfig.rulesAgreementMessageId, 'msg-rules-agreement-unique-222');
      assert.equal(savedConfig.rulesMessageId, 'msg-rules-agreement-unique-222');
      assert.equal(savedConfig.rolesMessageId, 'msg-panel-roles-1');
      assert.equal(savedConfig.channelId, 'ch-pilih-role-real');

      assert.notEqual(
        savedConfig.rulesContentMessageId,
        savedConfig.rulesMessageId,
        'rulesContentMessageId HARUS BERBEDA dari rulesMessageId (panel persetujuan)'
      );
      assert.notEqual(
        savedConfig.rulesMessageId,
        savedConfig.rolesMessageId,
        'rulesMessageId HARUS BERBEDA dari rolesMessageId (panel pilihan role)'
      );
    } finally {
      deleteRoleGateConfig(guildId4);
    }
  });

  it('5. Konfigurasi lama tetap utuh setelah penyimpanan (merge preservation)', async () => {
    const mergeGuildId = 'test-guild-rules-merge-preserve-5';
    try {
      // Simpan konfigurasi awal dengan data kustom
      saveRoleGateConfig(mergeGuildId, {
        customAdminNotes: 'jangan_hapus_catatan_ini',
        legacyKeyExample: 12345,
        rulesContentChannelId: 'old-rules-ch'
      });

      // Simpan properti baru
      saveRoleGateConfig(mergeGuildId, {
        rulesContentMessageId: 'new-rules-msg-id',
        newFeatureFlag: true
      });

      const merged = getRoleGateConfig(mergeGuildId);
      assert.ok(merged, 'Konfigurasi merged harus ada');
      assert.equal(merged.customAdminNotes, 'jangan_hapus_catatan_ini', 'Catatan admin lama harus tetap utuh');
      assert.equal(merged.legacyKeyExample, 12345, 'Field angka lama harus tetap utuh');
      assert.equal(merged.rulesContentChannelId, 'old-rules-ch', 'rulesContentChannelId lama harus tetap utuh');
      assert.equal(merged.rulesContentMessageId, 'new-rules-msg-id', 'Properti baru berhasil ditambahkan');
      assert.equal(merged.newFeatureFlag, true);
    } finally {
      deleteRoleGateConfig(mergeGuildId);
    }
  });

  it('6. Channel rules yang tidak ditemukan atau ambigu tidak menghasilkan pesan di channel yang salah', async () => {
    // Kasus A: Tidak ada channel rules sama sekali
    let sendCallsA = 0;
    const mockChannelOther = {
      id: 'ch-chat-random',
      name: '💬・obrolan',
      type: ChannelType.GuildText,
      send: async () => { sendCallsA++; }
    };
    const guildNoRules = {
      id: 'test-guild-norules',
      name: 'Server Tanpa Rules',
      channels: { cache: new Map([['ch-chat-random', mockChannelOther]]) }
    };

    const resultA = await publishOrUpdateServerRules(guildNoRules);
    assert.equal(resultA.success, false);
    assert.equal(resultA.reason, 'NOT_FOUND');
    assert.equal(sendCallsA, 0, 'Tidak boleh mengirim pesan ke channel obrolan sembarangan');

    // Kasus B: Ada 2 channel rules ambigu di kategori yang tidak jelas
    let sendCallsB = 0;
    const mockRulesCandidate1 = {
      id: 'ch-rules-1',
      name: 'rules-utama',
      type: ChannelType.GuildText,
      send: async () => { sendCallsB++; }
    };
    const mockRulesCandidate2 = {
      id: 'ch-rules-2',
      name: 'rules-cadangan',
      type: ChannelType.GuildText,
      send: async () => { sendCallsB++; }
    };
    const guildAmbigRules = {
      id: 'test-guild-ambig-rules',
      name: 'Server Ambigu Rules',
      channels: {
        cache: new Map([
          ['ch-rules-1', mockRulesCandidate1],
          ['ch-rules-2', mockRulesCandidate2]
        ])
      }
    };

    const resultB = await publishOrUpdateServerRules(guildAmbigRules);
    assert.equal(resultB.success, false);
    assert.equal(resultB.reason, 'AMBIGUOUS');
    assert.equal(sendCallsB, 0, 'Tidak boleh mengirim pesan ketika pencocokan channel ambigu');
    assert.ok(resultB.warning.includes('lebih dari 1 kandidat'));
  });

  it('7. Channel rules yang tidak dapat dibaca @everyone memunculkan peringatan', async () => {
    const mockRulesChannel = {
      id: 'ch-rules-locked',
      name: '📜・rules',
      type: ChannelType.GuildText,
      isTextBased: () => true,
      permissionOverwrites: {
        cache: new Map([
          [
            testGuildId,
            {
              id: testGuildId,
              deny: { has: (perm) => perm === PermissionFlagsBits.ViewChannel },
              allow: { has: () => false }
            }
          ]
        ])
      },
      messages: { fetch: async () => { throw new Error('none'); } },
      send: async () => ({ id: 'msg-rules-warning-123' })
    };

    const mockGuild = {
      id: testGuildId,
      name: 'Server Locked Rules',
      roles: {
        everyone: { id: testGuildId, permissions: { has: () => false } }
      },
      channels: {
        cache: new Map([['ch-rules-locked', mockRulesChannel]])
      }
    };

    const everyoneCanView = canEveryoneViewChannel(mockRulesChannel, mockGuild);
    assert.equal(everyoneCanView, false, 'canEveryoneViewChannel harus mendeteksi @everyone tidak dapat melihat rules');

    const result = await publishOrUpdateServerRules(mockGuild);
    assert.equal(result.everyoneCanView, false);
    assert.ok(result.warnings.length > 0);
    assert.ok(result.warnings[0].includes('@everyone tidak dapat melihat channel rules'));
  });

  it('8. Panel persetujuan ditempatkan di #rules dan panel pilihan identitas di #pilih-role', async () => {
    let rulesChannelPostCount = 0;
    let pilihRolePostCount = 0;
    const rulesChannelPayloads = [];
    const pilihRolePayloads = [];

    const mockRulesChannel = {
      id: 'ch-rules-777',
      name: '📜・rules',
      type: ChannelType.GuildText,
      isTextBased: () => true,
      messages: { fetch: async () => { throw new Error('none'); } },
      send: async (payload) => {
        rulesChannelPostCount++;
        rulesChannelPayloads.push(payload);
        return {
          id: rulesChannelPostCount === 1 ? 'msg-rules-embed-1' : 'msg-rules-agreement-2',
          ...payload
        };
      }
    };

    const mockPilihRoleChannel = {
      id: 'ch-pilih-role-777',
      name: '🎭・pilih-role',
      type: ChannelType.GuildText,
      isTextBased: () => true,
      messages: { fetch: async () => { throw new Error('none'); } },
      send: async (payload) => {
        pilihRolePostCount++;
        pilihRolePayloads.push(payload);
        return { id: `msg-pilih-role-${pilihRolePostCount}`, ...payload };
      }
    };

    const mockMemberRole = { id: 'role-member', name: 'Member' };
    const mockMaleRole = { id: 'role-male', name: 'Male' };
    const mockFemaleRole = { id: 'role-female', name: 'Female' };

    const mockGuild = {
      id: testGuildId,
      name: 'Server Panel Placement Test',
      roles: {
        everyone: { id: testGuildId, permissions: { has: () => true } },
        cache: new Map([
          ['role-member', mockMemberRole],
          ['role-male', mockMaleRole],
          ['role-female', mockFemaleRole]
        ])
      },
      channels: {
        cache: new Map([
          ['ch-rules-777', mockRulesChannel],
          ['ch-pilih-role-777', mockPilihRoleChannel]
        ])
      }
    };

    const result = await setupRoleGate(mockGuild, {
      channel: mockPilihRoleChannel,
      memberRole: mockMemberRole,
      categories: []
    });

    // #rules menerima tepat 2 pesan:
    // 1. Embed 10 peraturan server
    // 2. Embed pengantar "Sebelum Masuk, Kenalan Dulu!" beserta tombol persetujuan
    assert.equal(rulesChannelPostCount, 2, '#rules harus menerima tepat 2 pesan (aturan + panel persetujuan)');
    assert.ok(rulesChannelPayloads[0].embeds[0].data.title.includes('Peraturan Komunitas'));
    assert.ok(rulesChannelPayloads[1].embeds[0].data.title.includes('Sebelum Masuk, Kenalan Dulu!'));
    assert.equal(rulesChannelPayloads[1].components[0].components[0].data.custom_id, CUSTOM_IDS.AGREE_RULES);

    // #pilih-role hanya menerima tepat 1 pesan: panel pilihan role identitas (Male & Female)
    assert.equal(pilihRolePostCount, 1, '#pilih-role hanya menerima panel pilihan role identitas');
    assert.ok(pilihRolePayloads[0].embeds[0].data.title.includes('Pilih Role Identitas'));
    assert.equal(pilihRolePayloads[0].components[0].components.length, 2);
    assert.equal(pilihRolePayloads[0].components[0].components[0].data.custom_id, CUSTOM_IDS.CHOICE_MALE);
    assert.equal(pilihRolePayloads[0].components[0].components[1].data.custom_id, CUSTOM_IDS.CHOICE_FEMALE);

    // Konfigurasi mencatat ID dan channel secara akurat dan terpisah
    assert.equal(result.config.channelId, 'ch-pilih-role-777');
    assert.equal(result.config.rulesChannelId, 'ch-rules-777');
    assert.equal(result.config.rulesContentChannelId, 'ch-rules-777');
    assert.equal(result.config.rulesContentMessageId, 'msg-rules-embed-1');
    assert.equal(result.config.rulesAgreementMessageId, 'msg-rules-agreement-2');
    assert.equal(result.config.rolesMessageId, 'msg-pilih-role-1');
  });

  it('9. Role akses Member tetap dipertahankan saat tombol pilihan identitas ditekan dan diganti', async () => {
    const memberRoles = new Set(['role-member-id']); // Member sudah verifikasi aturan
    let replyPayload = null;

    const mockMemberRole = { id: 'role-member-id', name: 'Member' };
    const mockMaleRole = { id: 'role-male-id', name: 'Male' };
    const mockFemaleRole = { id: 'role-female-id', name: 'Female' };
    const mockBotRole = { position: 50, comparePositionTo: () => 1 };

    const createInteraction = (customId) => ({
      customId,
      user: { id: 'member-user-1', tag: 'user#0001' },
      guild: {
        id: testGuildId,
        name: 'Komunitas Santai',
        roles: {
          cache: new Map([
            ['role-member-id', mockMemberRole],
            ['role-male-id', mockMaleRole],
            ['role-female-id', mockFemaleRole]
          ])
        },
        members: {
          me: {
            permissions: { has: () => true },
            roles: { highest: mockBotRole }
          }
        }
      },
      member: {
        roles: {
          cache: { has: (id) => memberRoles.has(id) },
          add: async (role) => { memberRoles.add(role.id); },
          remove: async (role) => { memberRoles.delete(role.id); }
        }
      },
      reply: async (payload) => { replyPayload = payload; }
    });

    // 1. Pilih role Male
    clearActiveClicks();
    await handleRoleGateButton(createInteraction(CUSTOM_IDS.CHOICE_MALE));
    assert.ok(memberRoles.has('role-male-id'), 'User harus mendapatkan role Male');
    assert.ok(memberRoles.has('role-member-id'), 'Role Member HARUS tetap dipertahankan');
    assert.equal(memberRoles.has('role-female-id'), false);

    // 2. Ganti pilihan ke Female
    clearActiveClicks();
    await handleRoleGateButton(createInteraction(CUSTOM_IDS.CHOICE_FEMALE));
    assert.ok(memberRoles.has('role-female-id'), 'User harus mendapatkan role Female');
    assert.ok(memberRoles.has('role-member-id'), 'Role Member HARUS tetap dipertahankan saat ganti pilihan');
    assert.equal(memberRoles.has('role-male-id'), false, 'Role Male harus dilepas karena saling eksklusif');
  });

  it('10. Pesan persetujuan lama di #pilih-role dikonversi secara aman menjadi petunjuk menuju #rules (components: []) tanpa dihapus', async () => {
    let legacyMessageEdited = false;
    let legacyEditedPayload = null;
    let legacyMessageDeleted = false;
    let rolesPanelSent = false;

    const mockLegacyMessage = {
      id: 'legacy-rules-msg-999',
      edit: async (payload) => {
        legacyMessageEdited = true;
        legacyEditedPayload = payload;
        return mockLegacyMessage;
      },
      delete: async () => {
        legacyMessageDeleted = true;
      }
    };

    const mockPilihRoleChannel = {
      id: 'ch-pilih-role-10',
      name: '🎭・pilih-role',
      type: ChannelType.GuildText,
      isTextBased: () => true,
      messages: {
        fetch: async (id) => {
          if (id === 'legacy-rules-msg-999') return mockLegacyMessage;
          throw new Error('Message not found');
        }
      },
      send: async () => {
        rolesPanelSent = true;
        return { id: 'msg-roles-new-10' };
      }
    };

    const mockRulesChannel = {
      id: 'ch-rules-10',
      name: '📜・rules',
      type: ChannelType.GuildText,
      isTextBased: () => true
    };

    const legacyGuildId = 'test-guild-rules-legacy-10';
    try {
      const mockGuild = {
        id: legacyGuildId,
        name: 'Server Legacy Migration Test',
        channels: {
          cache: new Map([
            ['ch-rules-10', mockRulesChannel],
            ['ch-pilih-role-10', mockPilihRoleChannel]
          ])
        }
      };

      // Konfigurasi lama memiliki rulesMessageId di channel pilih-role
      saveRoleGateConfig(legacyGuildId, {
        channelId: 'ch-pilih-role-10',
        rulesMessageId: 'legacy-rules-msg-999'
      });

      const panelResult = await refreshOrPostPanels(mockGuild, mockPilihRoleChannel, mockRulesChannel);

      // 1. Pesan lama di-edit menjadi redirect notice
      assert.equal(legacyMessageEdited, true, 'Pesan persetujuan lama di #pilih-role harus di-edit');
      assert.equal(legacyMessageDeleted, false, 'Pesan lama TIDAK boleh dihapus');
      assert.ok(legacyEditedPayload.embeds[0].data.title.includes('Alur Verifikasi Telah Dipindahkan ke #rules'));
      assert.deepEqual(legacyEditedPayload.components, [], 'Komponen tombol persetujuan pada pesan lama harus kosong/dilepas');

      // 2. Panel pilihan role tetap diposting
      assert.equal(rolesPanelSent, true);
      assert.equal(panelResult.legacyNoticeMessageId, 'legacy-rules-msg-999');
      assert.equal(panelResult.rolesMessageId, 'msg-roles-new-10');
    } finally {
      deleteRoleGateConfig(legacyGuildId);
    }
  });

  it('11. Refresh berulang atau setup berulang tidak menambah pesan baru (edit in-place, zero duplicate)', async () => {
    const idempotencyGuildId = 'test-guild-rules-idempotency-11';
    try {
      let rulesAgreementSendCount = 0;
      let rulesAgreementEditCount = 0;
      let rolesPanelSendCount = 0;
      let rolesPanelEditCount = 0;

      const mockAgreementMessage = {
        id: 'msg-agreement-existing',
        edit: async () => {
          rulesAgreementEditCount++;
          return mockAgreementMessage;
        }
      };

      const mockRolesMessage = {
        id: 'msg-roles-existing',
        edit: async () => {
          rolesPanelEditCount++;
          return mockRolesMessage;
        }
      };

      const mockRulesChannel = {
        id: 'ch-rules-11',
        name: '📜・rules',
        type: ChannelType.GuildText,
        isTextBased: () => true,
        messages: {
          fetch: async (id) => {
            if (id === 'msg-agreement-existing') return mockAgreementMessage;
            throw new Error('Not found');
          }
        },
        send: async () => {
          rulesAgreementSendCount++;
          return mockAgreementMessage;
        }
      };

      const mockPilihRoleChannel = {
        id: 'ch-pilih-role-11',
        name: '🎭・pilih-role',
        type: ChannelType.GuildText,
        isTextBased: () => true,
        messages: {
          fetch: async (id) => {
            if (id === 'msg-roles-existing') return mockRolesMessage;
            throw new Error('Not found');
          }
        },
        send: async () => {
          rolesPanelSendCount++;
          return mockRolesMessage;
        }
      };

      const mockGuild = {
        id: idempotencyGuildId,
        name: 'Server Idempotency Test',
        channels: {
          cache: new Map([
            ['ch-rules-11', mockRulesChannel],
            ['ch-pilih-role-11', mockPilihRoleChannel]
          ])
        },
        roles: { everyone: { id: idempotencyGuildId, permissions: { has: () => true } } }
      };

      // Simpan konfigurasi yang sudah memiliki ID pesan aktif
      saveRoleGateConfig(idempotencyGuildId, {
        rulesChannelId: 'ch-rules-11',
        rulesAgreementMessageId: 'msg-agreement-existing',
        rolesMessageId: 'msg-roles-existing'
      });

      // Jalankan refresh panel dan persetujuan
      const agreeRes = await publishOrUpdateRulesAgreement(mockGuild, mockRulesChannel, mockPilihRoleChannel);
      const panelRes = await refreshOrPostPanels(mockGuild, mockPilihRoleChannel, mockRulesChannel);

      // Pastikan seluruh pesan di-edit in-place dan tidak ada send baru
      assert.equal(rulesAgreementSendCount, 0, 'publishOrUpdateRulesAgreement TIDAK boleh memanggil send() baru');
      assert.equal(rulesAgreementEditCount, 1, 'publishOrUpdateRulesAgreement harus memanggil edit() in-place');
      assert.equal(rolesPanelSendCount, 0, 'refreshOrPostPanels TIDAK boleh memanggil send() baru');
      assert.equal(rolesPanelEditCount, 1, 'refreshOrPostPanels harus memanggil edit() in-place');
    } finally {
      deleteRoleGateConfig(idempotencyGuildId);
    }
  });

  it('12. Tombol persetujuan (AGREE_RULES) tetap bekerja setelah restart, hanya memberikan role Member dan TIDAK mencabut role identitas yang sudah dimiliki', async () => {
    // Member sebelumnya sudah memiliki role Male
    const memberRoles = new Set(['role-male-12']);
    let replyPayload = null;

    const mockMemberRole = { id: 'role-member-12', name: 'Member' };
    const mockMaleRole = { id: 'role-male-12', name: 'Male' };
    const mockFemaleRole = { id: 'role-female-12', name: 'Female' };
    const mockBotRole = { position: 50, comparePositionTo: () => 1 };

    const mockInteraction = {
      customId: CUSTOM_IDS.AGREE_RULES,
      user: { id: 'member-user-12', tag: 'user12#0001' },
      guild: {
        id: testGuildId,
        name: 'Server Restart Resilience Test',
        roles: {
          cache: new Map([
            ['role-member-12', mockMemberRole],
            ['role-male-12', mockMaleRole],
            ['role-female-12', mockFemaleRole]
          ])
        },
        channels: {
          cache: new Map([
            ['ch-pilih-role-12', { id: 'ch-pilih-role-12', name: '🎭・pilih-role', isTextBased: () => true }]
          ])
        },
        members: {
          me: {
            permissions: { has: () => true },
            roles: { highest: mockBotRole }
          }
        }
      },
      member: {
        roles: {
          cache: { has: (id) => memberRoles.has(id) },
          add: async (role) => { memberRoles.add(role.id); },
          remove: async (role) => { memberRoles.delete(role.id); }
        }
      },
      reply: async (payload) => { replyPayload = payload; }
    };

    saveRoleGateConfig(testGuildId, {
      memberRoleId: 'role-member-12',
      channelId: 'ch-pilih-role-12'
    });

    clearActiveClicks();
    await handleRoleGateButton(mockInteraction);

    // 1. Role Member berhasil ditambahkan
    assert.ok(memberRoles.has('role-member-12'), 'Role Member harus berhasil diberikan');

    // 2. Role Male yang sudah dimiliki TIDAK DICABUT
    assert.ok(memberRoles.has('role-male-12'), 'Role Male yang sudah dimiliki TIDAK BOLEH dicabut');

    // 3. Pesan sukses mengarahkan ke #pilih-role
    assert.ok(replyPayload?.embeds?.[0]?.data?.title.includes('Verifikasi Berhasil'));
    assert.ok(replyPayload?.embeds?.[0]?.data?.description.includes('<#ch-pilih-role-12>'));

    // 4. Jika tombol AGREE_RULES ditekan kembali saat sudah memiliki Member
    clearActiveClicks();
    let secondReplyPayload = null;
    mockInteraction.reply = async (payload) => { secondReplyPayload = payload; };
    await handleRoleGateButton(mockInteraction);
    assert.ok(secondReplyPayload?.embeds?.[0]?.data?.title.includes('Akses Sudah Terbuka'));
  });

  it('13. Validasi akses unverified member: deteksi jika @everyone tidak dapat melihat #rules atau #pilih-role', async () => {
    // Channel rules terkunci dari @everyone
    const mockRulesLocked = {
      id: 'ch-rules-locked-13',
      name: '📜・rules',
      type: ChannelType.GuildText,
      isTextBased: () => true,
      permissionOverwrites: {
        cache: new Map([
          [
            testGuildId,
            {
              id: testGuildId,
              deny: { has: (perm) => perm === PermissionFlagsBits.ViewChannel },
              allow: { has: () => false }
            }
          ]
        ])
      },
      messages: { fetch: async () => { throw new Error('none'); } },
      send: async () => ({ id: 'msg-locked-send' })
    };

    const mockPilihRoleOpen = {
      id: 'ch-pilih-open-13',
      name: '🎭・pilih-role',
      type: ChannelType.GuildText,
      isTextBased: () => true,
      permissionOverwrites: { cache: new Map() },
      messages: { fetch: async () => { throw new Error('none'); } },
      send: async () => ({ id: 'msg-pilih-open-send' })
    };

    const mockGuild = {
      id: testGuildId,
      name: 'Server Access Validation Test',
      roles: {
        everyone: { id: testGuildId, permissions: { has: (perm) => perm === PermissionFlagsBits.ViewChannel } },
        cache: new Map([
          ['role-mem-13', { id: 'role-mem-13', name: 'Member' }],
          ['role-male-13', { id: 'role-male-13', name: 'Male' }],
          ['role-female-13', { id: 'role-female-13', name: 'Female' }]
        ])
      },
      channels: {
        cache: new Map([
          ['ch-rules-locked-13', mockRulesLocked],
          ['ch-pilih-open-13', mockPilihRoleOpen]
        ])
      }
    };

    const result = await setupRoleGate(mockGuild, {
      channel: mockPilihRoleOpen,
      memberRole: { id: 'role-mem-13', name: 'Member' },
      rulesChannel: mockRulesLocked,
      categories: []
    });

    // Bot mendeteksi @everyone tidak dapat melihat rules
    assert.equal(result.rulesEveryoneCanView, false, 'Harus mendeteksi rules tidak dapat dilihat @everyone');
    assert.equal(result.pilihRoleEveryoneCanView, true, 'Channel onboarding dapat dilihat');
  });
});
