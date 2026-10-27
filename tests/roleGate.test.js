/**
 * Discord Server Builder Bot - Unit Tests: Role Gate & Onboarding System
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const {
  CONFIG_FILE,
  saveRoleGateConfig,
  getRoleGateConfig,
  deleteRoleGateConfig,
  resolveMemberRole,
  resolveChoiceRoles
} = require('../src/services/roleGateConfig');
const {
  CUSTOM_IDS,
  createRulesAgreementPanel,
  createRoleChoicePanel,
  handleRoleGateButton,
  clearActiveClicks
} = require('../src/services/roleGateService');
const { CHOICE_ROLES } = require('../src/builders/permissions');

describe('Role Gate & Onboarding System Tests', () => {
  const testGuildId = 'test-guild-rolegate-999';
  let originalConfigBackup = null;

  before(() => {
    if (fs.existsSync(CONFIG_FILE)) {
      originalConfigBackup = fs.readFileSync(CONFIG_FILE, 'utf8');
    }
  });

  after(() => {
    deleteRoleGateConfig(testGuildId);
  });


  it('CHOICE_ROLES harus tepat terdiri dari 2 role: "Male" dan "Female"', () => {
    assert.equal(CHOICE_ROLES.length, 2, 'Hanya boleh ada 2 pilihan role');
    const names = CHOICE_ROLES.map(r => r.name);
    assert.ok(names.includes('Male'), 'Harus menyertakan role Male persis');
    assert.ok(names.includes('Female'), 'Harus menyertakan role Female persis');
  });

  it('roleGateConfig harus menyimpan dan memulihkan konfigurasi per guild secara persisten', () => {
    saveRoleGateConfig(testGuildId, {
      memberRoleId: 'role-member-123',
      choiceRoleIds: {
        wong_ireng: 'role-wong-456',
        female: 'role-female-789'
      },
      channelId: 'ch-pilih-role-111'
    });

    const retrieved = getRoleGateConfig(testGuildId);
    assert.ok(retrieved, 'Konfigurasi harus ditemukan');
    assert.equal(retrieved.memberRoleId, 'role-member-123');
    assert.equal(retrieved.choiceRoleIds.wong_ireng, 'role-wong-456');
    assert.equal(retrieved.choiceRoleIds.female, 'role-female-789');
    assert.equal(retrieved.channelId, 'ch-pilih-role-111');
  });

  it('resolveMemberRole dan resolveChoiceRoles harus dapat menemukan role dari ID config atau fallback cache', () => {
    const mockMemberRole = { id: 'role-member-123', name: 'Member' };
    const mockWongRole = { id: 'role-wong-456', name: 'wong ireng jembuden' };
    const mockFemaleRole = { id: 'role-female-789', name: 'female' };

    const mockGuild = {
      id: testGuildId,
      roles: {
        cache: new Map([
          ['role-member-123', mockMemberRole],
          ['role-wong-456', mockWongRole],
          ['role-female-789', mockFemaleRole]
        ])
      }
    };

    const resolvedMember = resolveMemberRole(mockGuild);
    assert.equal(resolvedMember.id, 'role-member-123');

    const { wongIrengRole, femaleRole } = resolveChoiceRoles(mockGuild);
    assert.equal(wongIrengRole.id, 'role-wong-456');
    assert.equal(femaleRole.id, 'role-female-789');
  });

  it('createRulesAgreementPanel harus menyertakan judul dan tombol persetujuan aturan', () => {
    const mockGuild = { name: 'Komunitas Hangout' };
    const panel = createRulesAgreementPanel(mockGuild, { id: 'rules-101' });

    assert.equal(panel.embeds.length, 1);
    assert.equal(panel.embeds[0].data.title, 'Sebelum Masuk, Kenalan Dulu! 🎉');
    assert.ok(panel.embeds[0].data.description.includes('<#rules-101>'));

    assert.equal(panel.components.length, 1);
    const button = panel.components[0].components[0];
    assert.equal(button.data.custom_id, CUSTOM_IDS.AGREE_RULES);
    assert.equal(button.data.label, '✅ Setuju & Buka Akses');
  });

  it('createRoleChoicePanel harus menyertakan 2 tombol pilihan eksklusif (Male dan Female)', () => {
    const mockGuild = { name: 'Komunitas Hangout' };
    const panel = createRoleChoicePanel(mockGuild);

    assert.equal(panel.embeds.length, 1);
    assert.equal(panel.components.length, 1);
    assert.equal(panel.components[0].components.length, 2, 'Harus ada tepat 2 tombol');

    const b1 = panel.components[0].components[0];
    const b2 = panel.components[0].components[1];

    assert.equal(b1.data.custom_id, CUSTOM_IDS.CHOICE_MALE);
    assert.equal(b1.data.label, 'Male');
    assert.equal(b1.data.emoji.name, '♂️');

    assert.equal(b2.data.custom_id, CUSTOM_IDS.CHOICE_FEMALE);
    assert.equal(b2.data.label, 'Female');
    assert.equal(b2.data.emoji.name, '♀️');
  });

  it('handleRoleGateButton: tombol persetujuan aturan harus memberikan role Member jika belum punya', async () => {
    const memberRoles = new Set();
    let replyPayload = null;

    const mockMemberRole = { id: 'role-member-123', name: 'Member' };
    const mockBotRole = { position: 10, comparePositionTo: () => 1 };

    const mockInteraction = {
      customId: CUSTOM_IDS.AGREE_RULES,
      user: { id: 'user-001', tag: 'test#0001' },
      guild: {
        id: testGuildId,
        name: 'Komunitas Hangout',
        roles: {
          cache: new Map([['role-member-123', mockMemberRole]])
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
          cache: {
            has: id => memberRoles.has(id)
          },
          add: async (role) => {
            memberRoles.add(role.id);
          }
        }
      },
      reply: async (payload) => {
        replyPayload = payload;
      }
    };

    await handleRoleGateButton(mockInteraction);

    assert.ok(memberRoles.has('role-member-123'), 'Role Member harus ditambahkan ke user');
    assert.ok(replyPayload.embeds[0].data.title.includes('Verifikasi Berhasil'));

    // Uji klik kedua kali: harus memberitahu bahwa role sudah dimiliki
    clearActiveClicks();
    let secondReply = null;
    mockInteraction.reply = async (payload) => { secondReply = payload; };
    await handleRoleGateButton(mockInteraction);
    assert.ok(secondReply.embeds[0].data.title.includes('Akses Sudah Terbuka'));
  });

  it('handleRoleGateButton: pemilihan role harus ditolak jika user BELUM memiliki role Member', async () => {
    clearActiveClicks();
    const memberRoles = new Set();
    let replyPayload = null;

    const mockMemberRole = { id: 'role-member-123', name: 'Member' };
    const mockWongRole = { id: 'role-wong-456', name: 'wong ireng jembuden' };
    const mockFemaleRole = { id: 'role-female-789', name: 'female' };
    const mockBotRole = { position: 10, comparePositionTo: () => 1 };

    const mockInteraction = {
      customId: CUSTOM_IDS.CHOICE_WONG_IRENG,
      user: { id: 'user-unverified', tag: 'unverified#0001' },
      guild: {
        id: testGuildId,
        name: 'Komunitas Hangout',
        roles: {
          cache: new Map([
            ['role-member-123', mockMemberRole],
            ['role-wong-456', mockWongRole],
            ['role-female-789', mockFemaleRole]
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
          cache: {
            has: id => memberRoles.has(id)
          }
        }
      },
      reply: async (payload) => {
        replyPayload = payload;
      }
    };

    await handleRoleGateButton(mockInteraction);

    assert.ok(replyPayload.embeds[0].data.title.includes('Verifikasi Diperlukan'), 'Harus menolak karena belum ada role Member');
    assert.equal(memberRoles.has('role-wong-456'), false);
  });

  it('handleRoleGateButton: pemilihan role harus saling eksklusif dan TIDAK menghapus role Member', async () => {
    clearActiveClicks();
    const memberRoles = new Set(['role-member-123']); // Sudah verifikasi
    let replyPayload = null;

    const mockMemberRole = { id: 'role-member-123', name: 'Member' };
    const mockWongRole = { id: 'role-wong-456', name: 'wong ireng jembuden' };
    const mockFemaleRole = { id: 'role-female-789', name: 'female' };
    const mockBotRole = { position: 10, comparePositionTo: () => 1 };

    const createInteraction = (customId) => ({
      customId,
      user: { id: 'user-verified', tag: 'verified#0001' },
      guild: {
        id: testGuildId,
        name: 'Komunitas Hangout',
        roles: {
          cache: new Map([
            ['role-member-123', mockMemberRole],
            ['role-wong-456', mockWongRole],
            ['role-female-789', mockFemaleRole]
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
          cache: {
            has: id => memberRoles.has(id)
          },
          add: async (role) => {
            memberRoles.add(role.id);
          },
          remove: async (role) => {
            memberRoles.delete(role.id);
          }
        }
      },
      reply: async (payload) => {
        replyPayload = payload;
      }
    });

    // 1. Pilih 'wong ireng jembuden'
    clearActiveClicks();
    await handleRoleGateButton(createInteraction(CUSTOM_IDS.CHOICE_WONG_IRENG));
    assert.ok(memberRoles.has('role-wong-456'), 'User harus mendapat role wong ireng');
    assert.equal(memberRoles.has('role-female-789'), false);
    assert.ok(memberRoles.has('role-member-123'), 'Role Member HARUS tetap ada');

    // 2. Ganti pilihan ke 'female'
    clearActiveClicks();
    await handleRoleGateButton(createInteraction(CUSTOM_IDS.CHOICE_FEMALE));
    assert.ok(memberRoles.has('role-female-789'), 'User harus mendapat role female');
    assert.equal(memberRoles.has('role-wong-456'), false, 'Role wong ireng harus dilepas karena saling eksklusif');
    assert.ok(memberRoles.has('role-member-123'), 'Role Member TIDAK boleh terhapus saat mengganti pilihan');

    // 3. Klik lagi role 'female'
    clearActiveClicks();
    await handleRoleGateButton(createInteraction(CUSTOM_IDS.CHOICE_FEMALE));
    assert.ok(replyPayload.embeds[0].data.title.includes('Role Sudah Dimiliki'));
    assert.ok(memberRoles.has('role-female-789'));
    assert.ok(memberRoles.has('role-member-123'));
  });

  it('handleRoleGateButton: harus melakukan rate-limit / debounce jika tombol diklik beruntun tanpa jeda', async () => {
    clearActiveClicks();
    const mockMemberRole = { id: 'role-member-123', name: 'Member' };
    const mockBotRole = { position: 10, comparePositionTo: () => 1 };
    let replyPayload = null;

    const mockInteraction = {
      customId: CUSTOM_IDS.AGREE_RULES,
      user: { id: 'user-spammer', tag: 'spam#0001' },
      guild: {
        id: testGuildId,
        name: 'Komunitas Hangout',
        roles: { cache: new Map([['role-member-123', mockMemberRole]]) },
        members: {
          me: {
            permissions: { has: () => true },
            roles: { highest: mockBotRole }
          }
        }
      },
      member: {
        roles: {
          cache: { has: () => false },
          add: async () => {}
        }
      },
      reply: async (payload) => { replyPayload = payload; }
    };

    // Panggilan pertama: berhasil diproses
    await handleRoleGateButton(mockInteraction);
    assert.ok(replyPayload.embeds);

    // Panggilan kedua instan tanpa clearActiveClicks: terkena debounce
    let secondPayload = null;
    mockInteraction.reply = async (payload) => { secondPayload = payload; };
    await handleRoleGateButton(mockInteraction);
    assert.ok(secondPayload.content.includes('sedang diproses'));
  });
});
