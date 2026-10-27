/**
 * Test Suite: Community Identity Role Migration (Male & Female)
 * Menguji migrasi role identitas dari "wong ireng jembuden" ke "Male",
 * kompatibilitas mundur, non-duplikasi role, eksklusivitas pilihan,
 * dan preservasi role akses Member serta konfigurasi persisten.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { ChannelType, ButtonStyle } = require('discord.js');
const { CHOICE_ROLES } = require('../src/builders/permissions');
const { findRoleMatch } = require('../src/builders/matchingUtils');
const { reconcileServerTemplate } = require('../src/builders/reconcileServer');
const {
  CUSTOM_IDS,
  createRoleChoicePanel,
  handleRoleGateButton,
  clearActiveClicks
} = require('../src/services/roleGateService');
const {
  saveRoleGateConfig,
  getRoleGateConfig,
  deleteRoleGateConfig,
  resolveChoiceRoles,
  CONFIG_FILE
} = require('../src/services/roleGateConfig');

describe('Community Identity Role Migration Tests (Male & Female)', () => {
  const testGuildId = 'guild-migration-test-999';
  const legacyGuildId = 'guild-migration-legacy-111';

  after(() => {
    deleteRoleGateConfig(testGuildId);
    deleteRoleGateConfig(legacyGuildId);
  });

  it('1. Definisi template CHOICE_ROLES resmi harus menggunakan "Male" dan "Female"', () => {
    assert.equal(CHOICE_ROLES.length, 2);
    const roleNames = CHOICE_ROLES.map(r => r.name);
    assert.ok(roleNames.includes('Male'), 'CHOICE_ROLES harus memuat "Male"');
    assert.ok(roleNames.includes('Female'), 'CHOICE_ROLES harus memuat "Female"');
  });

  it('2. findRoleMatch: Role lama "wong ireng jembuden" dikenali sebagai role Male via legacy alias', () => {
    const mockRoles = new Map([
      ['r-old-male', { id: 'r-old-male', name: 'wong ireng jembuden' }],
      ['r-female', { id: 'r-female', name: 'Female' }]
    ]);

    // Saat template mencari role "Male", role lama "wong ireng jembuden" harus dicocokkan
    const result = findRoleMatch(mockRoles, { name: 'Male' });
    assert.ok(result.match, 'Harus menemukan role yang cocok');
    assert.equal(result.match.id, 'r-old-male', 'ID role lama harus dipertahankan');
    assert.equal(result.isAmbiguous, false);
    assert.equal(result.isLegacyAlias, true);
  });

  it('3. findRoleMatch: Jika role "Male" sudah ada, pencocokan memprioritaskan "Male" daripada role lama', () => {
    const mockRoles = new Map([
      ['r-new-male', { id: 'r-new-male', name: 'Male' }],
      ['r-old-male', { id: 'r-old-male', name: 'wong ireng jembuden' }]
    ]);

    const result = findRoleMatch(mockRoles, { name: 'Male' });
    assert.ok(result.match);
    assert.equal(result.match.id, 'r-new-male', 'Harus memprioritaskan exact match "Male"');
  });

  it('4. Safe Reconcile: Menggunakan kembali role lama "wong ireng jembuden" tanpa membuat role Male duplikat', async () => {
    let nameChangeCall = null;
    let rolesCreated = 0;

    const mockOldRole = {
      id: 'r-preserved-id-123',
      name: 'wong ireng jembuden',
      setName: async (newName, reason) => {
        nameChangeCall = { newName, reason };
        mockOldRole.name = newName;
      }
    };
    const mockFemaleRole = { id: 'r-fem-456', name: 'Female' };
    const mockMemberRole = { id: 'r-mem-789', name: 'Member' };

    const mockRoles = new Map([
      ['r-preserved-id-123', mockOldRole],
      ['r-fem-456', mockFemaleRole],
      ['r-mem-789', mockMemberRole]
    ]);

    const mockGuild = {
      id: 'guild-reconcile-role-migration',
      name: 'Migration Community',
      roles: {
        cache: mockRoles,
        fetch: async () => mockRoles,
        create: async () => {
          rolesCreated++;
          return { id: 'r-new-unwanted', name: 'Unwanted' };
        }
      },
      channels: {
        cache: new Map(),
        fetch: async () => new Map()
      }
    };

    const template = {
      name: 'Friends & Hangout',
      roles: [
        { name: 'Member' },
        { name: 'Male' },
        { name: 'Female' }
      ],
      categories: []
    };

    const report = await reconcileServerTemplate(mockGuild, template);

    // Verifikasi: Tidak ada role baru yang dibuat
    assert.equal(rolesCreated, 0, 'SAMA SEKALI tidak boleh membuat role baru karena role lama sudah ada');
    assert.equal(report.roles.created, 0);
    assert.equal(report.roles.existing, 3, 'Ketiga role (Member, Male/wong ireng, Female) harus di-reuse');
    assert.ok(nameChangeCall, 'Nama role lama harus dimutasi ke "Male" secara in-place');
    assert.equal(nameChangeCall.newName, 'Male');
    assert.equal(mockOldRole.id, 'r-preserved-id-123', 'ID role harus tetap sama persis');
  });

  it('5. Panel role gate: Menampilkan pilihan "♂️ Male" dan "♀️ Female" dengan custom ID persisten', () => {
    const mockGuild = { name: 'Tongkrongan Santai' };
    const panel = createRoleChoicePanel(mockGuild);

    assert.equal(panel.embeds.length, 1);
    const desc = panel.embeds[0].data.description;
    assert.ok(desc.includes('♂️ **Male**'), 'Deskripsi harus memuat pilihan ♂️ Male');
    assert.ok(desc.includes('♀️ **Female**'), 'Deskripsi harus memuat pilihan ♀️ Female');

    const row = panel.components[0];
    assert.equal(row.components.length, 2);

    const btnMale = row.components[0];
    assert.equal(btnMale.data.custom_id, CUSTOM_IDS.CHOICE_MALE);
    assert.equal(btnMale.data.label, 'Male');
    assert.equal(btnMale.data.emoji.name, '♂️');

    const btnFemale = row.components[1];
    assert.equal(btnFemale.data.custom_id, CUSTOM_IDS.CHOICE_FEMALE);
    assert.equal(btnFemale.data.label, 'Female');
    assert.equal(btnFemale.data.emoji.name, '♀️');
  });

  it('6. Interaksi tombol: Pilihan Male dan Female saling eksklusif dan role Member tetap utuh', async () => {
    const memberRoles = new Set(['r-mem']); // Member sudah verifikasi aturan
    let replyPayload = null;

    const mockMemberRole = { id: 'r-mem', name: 'Member' };
    const mockMaleRole = { id: 'r-male-id-101', name: 'Male' };
    const mockFemaleRole = { id: 'r-fem-id-102', name: 'Female' };
    const mockBotRole = { position: 10, comparePositionTo: () => 1 };

    const mockGuild = {
      id: testGuildId,
      name: 'Hangout Community',
      roles: {
        cache: new Map([
          ['r-mem', mockMemberRole],
          ['r-male-id-101', mockMaleRole],
          ['r-fem-id-102', mockFemaleRole]
        ])
      },
      members: {
        me: {
          permissions: { has: () => true },
          roles: { highest: mockBotRole }
        }
      }
    };

    saveRoleGateConfig(testGuildId, {
      memberRoleId: 'r-mem',
      choiceRoleIds: {
        male: 'r-male-id-101',
        female: 'r-fem-id-102'
      }
    });

    const createInteraction = (customId) => ({
      customId,
      user: { id: 'user-tester-01', tag: 'tester#1234' },
      guild: mockGuild,
      member: {
        roles: {
          cache: {
            has: (id) => memberRoles.has(id)
          },
          add: async (role) => { memberRoles.add(role.id); },
          remove: async (role) => { memberRoles.delete(role.id); }
        }
      },
      reply: async (payload) => { replyPayload = payload; }
    });

    // A. Pilih Male via tombol baru
    clearActiveClicks();
    await handleRoleGateButton(createInteraction(CUSTOM_IDS.CHOICE_MALE));
    assert.ok(memberRoles.has('r-male-id-101'), 'Anggota harus mendapatkan role Male');
    assert.equal(memberRoles.has('r-fem-id-102'), false, 'Anggota tidak boleh memiliki Female');
    assert.ok(memberRoles.has('r-mem'), 'Role Member HARUS tetap ada');

    // B. Ganti pilihan ke Female
    clearActiveClicks();
    await handleRoleGateButton(createInteraction(CUSTOM_IDS.CHOICE_FEMALE));
    assert.ok(memberRoles.has('r-fem-id-102'), 'Anggota harus mendapatkan role Female');
    assert.equal(memberRoles.has('r-male-id-101'), false, 'Role Male harus dicabut (saling eksklusif)');
    assert.ok(memberRoles.has('r-mem'), 'Role Member TIDAK boleh hilang');

    // C. Kompatibilitas tombol persisten lama (role_choice_wong_ireng)
    clearActiveClicks();
    await handleRoleGateButton(createInteraction(CUSTOM_IDS.CHOICE_WONG_IRENG));
    assert.ok(memberRoles.has('r-male-id-101'), 'Klik customId lama harus memberikan role Male');
    assert.equal(memberRoles.has('r-fem-id-102'), false, 'Role Female harus dicabut');
    assert.ok(memberRoles.has('r-mem'), 'Role Member tetap terjaga');
  });

  it('7. resolveChoiceRoles: Konfigurasi lama dengan key wong_ireng terbaca dengan benar', () => {
    const legacyGuildId = 'guild-legacy-cfg-test';
    saveRoleGateConfig(legacyGuildId, {
      memberRoleId: 'r-mem',
      choiceRoleIds: {
        wong_ireng: 'r-old-wong-id',
        female: 'r-fem-id'
      }
    });

    const mockGuild = {
      id: legacyGuildId,
      roles: {
        cache: new Map([
          ['r-old-wong-id', { id: 'r-old-wong-id', name: 'wong ireng jembuden' }],
          ['r-fem-id', { id: 'r-fem-id', name: 'Female' }]
        ])
      }
    };

    const resolved = resolveChoiceRoles(mockGuild);
    assert.ok(resolved.maleRole, 'maleRole harus ditemukan dari key wong_ireng');
    assert.equal(resolved.maleRole.id, 'r-old-wong-id');
    assert.equal(resolved.wongIrengRole.id, 'r-old-wong-id');
    assert.equal(resolved.femaleRole.id, 'r-fem-id');

    deleteRoleGateConfig(legacyGuildId);
  });

  it('8. Preview /setup dan /build-preview: Menampilkan secara eksplisit rencana migrasi role, preservasi ID, dan penegasan nol duplikat', () => {
    const { generateMigrationPreviewNotice } = require('../src/commands/setup');
    const { createPreviewEmbed } = require('../src/commands/build-preview');
    const { getTemplate } = require('../src/builders/templates');

    const mockGuildWithLegacyRole = {
      id: 'guild-preview-mig-test',
      roles: {
        cache: new Map([
          ['r-old-wong-999', { id: 'r-old-wong-999', name: 'wong ireng jembuden' }],
          ['r-fem-888', { id: 'r-fem-888', name: 'Female' }]
        ])
      }
    };

    // A. Uji generateMigrationPreviewNotice dari setup.js
    const notice = generateMigrationPreviewNotice(mockGuildWithLegacyRole);
    assert.ok(notice.includes('Rencana Migrasi Role Identitas'), 'Harus memuat judul rencana migrasi');
    assert.ok(notice.includes('wong ireng jembuden'), 'Harus menyebutkan role lama wong ireng jembuden');
    assert.ok(notice.includes('@Male'), 'Harus menyebutkan nama role baru @Male');
    assert.ok(notice.includes('r-old-wong-999'), 'Harus menyertakan ID role lama');
    assert.ok(notice.includes('digunakan kembali'), 'Harus menyatakan role akan digunakan kembali');
    assert.ok(notice.includes('dipertahankan'), 'Harus menyatakan ID & keanggotaan akan dipertahankan');
    assert.ok(notice.includes('Tidak akan dibuat role Male duplikat'), 'Harus menegaskan tidak ada duplikat');

    // B. Uji createPreviewEmbed dari build-preview.js
    const friendsTemplate = getTemplate('friends');
    const previewEmbed = createPreviewEmbed(friendsTemplate, mockGuildWithLegacyRole);
    const desc = previewEmbed.data.description;
    assert.ok(desc.includes('Rencana Migrasi Role Identitas'));
    assert.ok(desc.includes('wong ireng jembuden'));
    assert.ok(desc.includes('@Male'));
  });

  it('9. Laporan rekonsiliasi: Membedakan role yang hanya di-reuse dengan role yang namanya diubah (renamed)', async () => {
    let nameChangeCall = null;
    const mockOldRole = {
      id: 'r-role-mig-123',
      name: 'wong ireng jembuden',
      setName: async (newName) => {
        nameChangeCall = newName;
        mockOldRole.name = newName;
      }
    };
    const mockMemberRole = { id: 'r-mem-1', name: 'Member' };
    const mockFemaleRole = { id: 'r-fem-1', name: 'Female' };

    const mockRoles = new Map([
      ['r-role-mig-123', mockOldRole],
      ['r-mem-1', mockMemberRole],
      ['r-fem-1', mockFemaleRole]
    ]);

    const mockGuild = {
      id: 'guild-report-test-777',
      name: 'Report Test Guild',
      roles: {
        cache: mockRoles,
        fetch: async () => mockRoles
      },
      channels: {
        cache: new Map(),
        fetch: async () => new Map()
      }
    };

    const template = {
      name: 'Friends & Hangout',
      roles: [
        { name: 'Member' },
        { name: 'Male' },
        { name: 'Female' }
      ],
      categories: []
    };

    const report = await reconcileServerTemplate(mockGuild, template);

    // Verifikasi struktur data report
    assert.equal(report.roles.existing, 3, 'Total 3 role existing');
    assert.equal(report.roles.renamed, 1, 'Tepat 1 role yang namanya diubah');
    assert.equal(report.roles.created, 0, '0 role baru dibuat');
    assert.equal(report.roles.renamedList.length, 1);
    assert.equal(report.roles.renamedList[0].oldName, 'wong ireng jembuden');
    assert.equal(report.roles.renamedList[0].newName, 'Male');
    assert.equal(report.roles.renamedList[0].id, 'r-role-mig-123');
  });

  it('10. buildReconcileResultEmbed: Menampilkan rincian role renamed/migrasi dan blok sukses migrasi', () => {
    const { buildReconcileResultEmbed } = require('../src/commands/setup');

    const mockReport = {
      durationMs: 2500,
      success: true,
      categories: { existing: 2, created: 1 },
      channels: { existing: 5, created: 2, skipped: 0 },
      roles: {
        existing: 3,
        created: 0,
        renamed: 1,
        existingList: ['Member', 'wong ireng jembuden', 'Female'],
        createdList: [],
        renamedList: [
          { oldName: 'wong ireng jembuden', newName: 'Male', id: 'r-role-mig-123' }
        ]
      },
      misplacedChannels: [],
      ambiguities: [],
      failedItems: []
    };

    const embed = buildReconcileResultEmbed(mockReport, 'Friends & Hangout');
    const desc = embed.data.description;

    // Verifikasi pemisahan role
    assert.ok(desc.includes('Existing (Digunakan Kembali): **2**'), 'Role yang murni di-reuse tanpa ganti nama harus 2');
    assert.ok(desc.includes('Renamed/Migrasi: **1** (@wong ireng jembuden ➔ @Male)'), 'Harus menampilkan role yang dimigrasikan namanya');
    assert.ok(desc.includes('Created (Baru): **0**'));

    // Verifikasi blok penjelasan migrasi
    assert.ok(desc.includes('Migrasi Role Identitas Berhasil'));
    assert.ok(desc.includes('wong ireng jembuden'));
    assert.ok(desc.includes('@Male'));
    assert.ok(desc.includes('r-role-mig-123'));
    assert.ok(desc.includes('tidak ada role duplikat'));
  });
});

