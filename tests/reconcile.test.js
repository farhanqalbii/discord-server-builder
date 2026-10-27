/**
 * Discord Server Builder Bot - Unit Tests: Safe Reconcile Mode
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType } = require('discord.js');

const {
  normalizeName,
  normalizeStatKey,
  findRoleMatch,
  findCategoryMatch,
  findChannelMatch
} = require('../src/builders/matchingUtils');
const { reconcileServerTemplate } = require('../src/builders/reconcileServer');
const {
  getRoleGateConfig,
  saveRoleGateConfig,
  loadAllRoleGateConfigs,
  saveAllRoleGateConfigs,
  deleteRoleGateConfig
} = require('../src/services/roleGateConfig');
const { setupRoleGate } = require('../src/services/roleGateService');
const { buildReconcileResultEmbed } = require('../src/commands/setup');

describe('Safe Reconcile Engine & Matching Utilities Tests', () => {

  describe('1. Normalization & Matching Logic', () => {
    it('normalizeName: harus membersihkan emoji dan spasi (normalized emoji match)', () => {
      assert.equal(normalizeName('👋・welcome'), 'welcome');
      assert.equal(normalizeName('📜・rules'), 'rules');
      assert.equal(normalizeName('🎭・pilih-role'), 'pilihrole');
      assert.equal(normalizeName('📌 INFORMATION'), 'information');
      assert.equal(normalizeName('💬・general'), 'general');
      assert.equal(normalizeName('🎮・gaming'), 'gaming');
    });

    it('normalizeName: harus membersihkan berbagai separator dekoratif (normalized separator match)', () => {
      assert.equal(normalizeName('pilih-role'), 'pilihrole');
      assert.equal(normalizeName('pilih_role'), 'pilihrole');
      assert.equal(normalizeName('pilih role'), 'pilihrole');
      assert.equal(normalizeName('pilih・role'), 'pilihrole');
      assert.equal(normalizeName('pilih | role'), 'pilihrole');
      assert.equal(normalizeName('PILIH---ROLE'), 'pilihrole');
    });

    it('findRoleMatch: harus menemukan exact match dan normalized match', () => {
      const mockRoles = new Map([
        ['r1', { id: 'r1', name: 'Member' }],
        ['r2', { id: 'r2', name: 'wong ireng jembuden' }],
        ['r3', { id: 'r3', name: 'female' }]
      ]);

      // Exact case-insensitive match
      const m1 = findRoleMatch(mockRoles, { name: 'member' });
      assert.equal(m1.match.id, 'r1');
      assert.equal(m1.isAmbiguous, false);

      // Normalized match (dengan dash)
      const m2 = findRoleMatch(mockRoles, { name: 'wong-ireng-jembuden' });
      assert.equal(m2.match.id, 'r2');
      assert.equal(m2.isAmbiguous, false);

      // Not found
      const m3 = findRoleMatch(mockRoles, { name: 'NonExistentRole' });
      assert.equal(m3.match, null);
      assert.equal(m3.isAmbiguous, false);
    });

    it('findCategoryMatch: harus mendeteksi category existing (exact dan normalized emoji)', () => {
      const mockChannels = new Map([
        ['c1', { id: 'c1', type: ChannelType.GuildCategory, name: '📌 INFORMATION' }],
        ['c2', { id: 'c2', type: ChannelType.GuildCategory, name: 'COMMUNITY' }]
      ]);

      // Exact match
      const m1 = findCategoryMatch(mockChannels, { name: '📌 INFORMATION' });
      assert.equal(m1.match.id, 'c1');

      // Normalized match (template mencari '📌 INFORMATION', di server namanya 'INFORMATION')
      const m2 = findCategoryMatch(mockChannels, { name: 'INFORMATION' });
      assert.equal(m2.match.id, 'c1');

      // Normalized match (template mencari '💬 COMMUNITY', di server 'COMMUNITY')
      const m3 = findCategoryMatch(mockChannels, { name: '💬 COMMUNITY' });
      assert.equal(m3.match.id, 'c2');
    });

    it('findChannelMatch: Urutan 1 & 2 - Exact match dan Normalized match di kategori target', () => {
      const mockCat = { id: 'cat-info', name: 'INFORMATION' };
      const mockChannels = new Map([
        ['ch1', { id: 'ch1', parentId: 'cat-info', type: ChannelType.GuildText, name: 'rules' }],
        ['ch2', { id: 'ch2', parentId: 'cat-info', type: ChannelType.GuildText, name: 'pilih-role' }]
      ]);

      // 1. Exact match di kategori target
      const res1 = findChannelMatch(mockChannels, { name: 'rules', type: ChannelType.GuildText }, mockCat);
      assert.equal(res1.match.id, 'ch1');
      assert.equal(res1.location, 'target_category_exact');
      assert.equal(res1.isAmbiguous, false);

      // 2. Normalized match di kategori target (template cari '🎭・pilih-role', di kategori ada 'pilih-role')
      const res2 = findChannelMatch(mockChannels, { name: '🎭・pilih-role', type: ChannelType.GuildText }, mockCat);
      assert.equal(res2.match.id, 'ch2');
      assert.equal(res2.location, 'target_category_normalized');
      assert.equal(res2.isAmbiguous, false);
    });

    it('findChannelMatch: Urutan 3 & 4 - Fallback pencarian kandidat di luar kategori / root', () => {
      const mockTargetCat = { id: 'cat-info-new', name: '📌 INFORMATION' };
      // Channel 'welcome' ada di luar kategori (misal di kategori lama atau root)
      const mockChannels = new Map([
        ['ch-old-welcome', { id: 'ch-old-welcome', parentId: 'cat-old', type: ChannelType.GuildText, name: 'welcome' }]
      ]);

      // Template mencari '👋・welcome' di bawah kategori baru
      const res = findChannelMatch(mockChannels, { name: '👋・welcome', type: ChannelType.GuildText }, mockTargetCat);
      assert.equal(res.match.id, 'ch-old-welcome');
      assert.equal(res.location, 'other_category_or_root');
      assert.equal(res.isAmbiguous, false);
    });

    it('findChannelMatch: Urutan 5 - Deteksi AMBIGUITY jika terdapat > 1 kandidat', () => {
      const mockTargetCat = { id: 'cat-comm', name: 'COMMUNITY' };
      // Ada dua channel yang sama-sama normalized cocok di server
      const mockChannels = new Map([
        ['ch-gen-1', { id: 'ch-gen-1', parentId: 'cat-old-1', type: ChannelType.GuildText, name: 'general' }],
        ['ch-gen-2', { id: 'ch-gen-2', parentId: 'cat-old-2', type: ChannelType.GuildText, name: '💬・general' }]
      ]);

      const res = findChannelMatch(mockChannels, { name: '💬・general', type: ChannelType.GuildText }, mockTargetCat);
      assert.equal(res.match, null, 'Match harus null karena ambigu');
      assert.equal(res.isAmbiguous, true, 'Harus ditandai ambigu');
      assert.equal(res.candidates.length, 2, 'Harus mencatat kedua kandidat');
    });

    it('findChannelMatch: Urutan 6 - Mengembalikan null jika tidak ada kandidat sama sekali', () => {
      const mockTargetCat = { id: 'cat-act', name: 'ACTIVITIES' };
      const mockChannels = new Map();

      const res = findChannelMatch(mockChannels, { name: '🎮・gaming', type: ChannelType.GuildText }, mockTargetCat);
      assert.equal(res.match, null);
      assert.equal(res.isAmbiguous, false);
      assert.equal(res.location, 'none');
    });
  });

  describe('2. Safe Reconcile Template Execution & Guardrails', () => {
    it('reconcileServerTemplate: harus me-reuse role, kategori, dan channel yang sudah ada tanpa duplikasi', async () => {
      let roleCreatedCount = 0;
      let channelCreatedCount = 0;
      let deletedCallCount = 0;

      // Mock Guild dengan sebagian struktur sudah ada
      const mockGuild = {
        id: 'guild-reconcile-test-1',
        name: 'Server Uji Coba',
        roles: {
          everyone: { id: 'role-everyone' },
          fetch: async () => new Map([
            ['r-member', { id: 'r-member', name: 'Member', delete: () => deletedCallCount++ }],
            ['r-wong', { id: 'r-wong', name: 'wong ireng jembuden', delete: () => deletedCallCount++ }],
            ['r-female', { id: 'r-female', name: 'female', delete: () => deletedCallCount++ }]
          ]),
          create: async (data) => {
            roleCreatedCount++;
            return { id: `new-role-${roleCreatedCount}`, name: data.name, delete: () => deletedCallCount++ };
          }
        },
        channels: {
          fetch: async () => new Map([
            // Kategori sudah ada (tanpa emoji)
            ['c-info', {
              id: 'c-info',
              name: 'INFORMATION',
              type: ChannelType.GuildCategory,
              delete: () => deletedCallCount++
            }],
            // Channel di dalam kategori sudah ada (tanpa emoji)
            ['ch-rules', {
              id: 'ch-rules',
              parentId: 'c-info',
              name: 'rules',
              type: ChannelType.GuildText,
              delete: () => deletedCallCount++
            }],
            ['ch-pilih', {
              id: 'ch-pilih',
              parentId: 'c-info',
              name: 'pilih-role',
              type: ChannelType.GuildText,
              delete: () => deletedCallCount++
            }]
          ]),
          create: async (data) => {
            channelCreatedCount++;
            return {
              id: `new-ch-${channelCreatedCount}`,
              name: data.name,
              type: data.type,
              parentId: data.parent,
              delete: () => deletedCallCount++
            };
          }
        }
      };

      const mockTemplate = {
        id: 'friends',
        name: 'Friends & Hangout',
        roles: [
          { name: 'Member' },
          { name: 'wong ireng jembuden' },
          { name: 'female' },
          { name: 'VIP' } // Role ini belum ada -> harus dibuat
        ],
        categories: [
          {
            name: '📌 INFORMATION', // Sudah ada sebagai 'INFORMATION' -> harus reuse
            preset: 'ONBOARDING_READ_ONLY',
            channels: [
              { name: '📜・rules', type: ChannelType.GuildText },      // Sudah ada sebagai 'rules' -> harus reuse
              { name: '🎭・pilih-role', type: ChannelType.GuildText },  // Sudah ada sebagai 'pilih-role' -> harus reuse
              { name: '👋・welcome', type: ChannelType.GuildText }      // Belum ada -> harus dibuat
            ]
          },
          {
            name: '💬 COMMUNITY', // Belum ada -> harus dibuat
            preset: 'COMMUNITY_GATED',
            channels: [
              { name: '💬・general', type: ChannelType.GuildText }
            ]
          }
        ]
      };

      const report = await reconcileServerTemplate(mockGuild, mockTemplate);

      // Verifikasi Role
      assert.equal(report.roles.existing, 3, '3 role harus di-reuse (Member, wong ireng, female)');
      assert.equal(report.roles.created, 1, '1 role baru harus dibuat (VIP)');

      // Verifikasi Category
      assert.equal(report.categories.existing, 1, '1 kategori harus di-reuse (INFORMATION)');
      assert.equal(report.categories.created, 1, '1 kategori baru harus dibuat (COMMUNITY)');

      // Verifikasi Channel
      assert.equal(report.channels.existing, 2, '2 channel harus di-reuse (rules dan pilih-role)');
      assert.equal(report.channels.created, 2, '2 channel baru harus dibuat (welcome dan general)');
      assert.equal(report.channels.skipped, 2, '2 channel di-skipped / dipertahankan');

      // GUARDRAIL: Tidak ada delete yang dipanggil sama sekali!
      assert.equal(deletedCallCount, 0, 'SAMA SEKALI tidak boleh memanggil delete() pada resource apa pun!');
    });

    it('reconcileServerTemplate: harus mencatat ambiguitas dan TIDAK membuat channel baru jika ambigu', async () => {
      let createdChannelNames = [];

      const mockGuild = {
        id: 'guild-reconcile-ambiguity-test',
        name: 'Server Ambigu',
        roles: {
          everyone: { id: 'role-everyone' },
          fetch: async () => new Map(),
          create: async (data) => ({ id: 'r-new', name: data.name })
        },
        channels: {
          fetch: async () => new Map([
            ['cat-1', { id: 'cat-1', type: ChannelType.GuildCategory, name: 'COMMUNITY' }],
            // 2 channel general yang ambigu di server
            ['ch-g1', { id: 'ch-g1', parentId: 'cat-old', type: ChannelType.GuildText, name: 'general' }],
            ['ch-g2', { id: 'ch-g2', parentId: 'cat-other', type: ChannelType.GuildText, name: '💬・general' }]
          ]),
          create: async (data) => {
            createdChannelNames.push(data.name);
            return { id: 'created-id', name: data.name, type: data.type };
          }
        }
      };

      const mockTemplate = {
        id: 'friends',
        name: 'Friends & Hangout',
        roles: [],
        categories: [
          {
            name: '💬 COMMUNITY',
            preset: 'COMMUNITY_GATED',
            channels: [
              { name: '💬・general', type: ChannelType.GuildText }
            ]
          }
        ]
      };

      const report = await reconcileServerTemplate(mockGuild, mockTemplate);

      // Verifikasi ambiguitas
      assert.equal(report.ambiguities.length, 1, 'Harus mencatat 1 ambiguitas');
      assert.ok(report.ambiguities[0].reason.includes('channel serupa'));
      assert.equal(report.channels.created, 0, 'Channel baru TIDAK BOLEH dibuat jika ambigu!');
      assert.equal(createdChannelNames.length, 0, 'Tidak boleh ada panggilan create channel');
    });
  });

  describe('3. Final Safety Fix — Safe Reconcile & Role Gate Guardrails (12 Mandatory Tests)', () => {
    let configsBackup = null;

    // Helper untuk membuat mock guild yang aman dan termonitor
    function createSpyMockGuild(guildId, existingRolesMap = new Map(), existingChannelsMap = new Map(), spies = {}) {
      spies.deleteCalls = spies.deleteCalls || 0;
      spies.overwriteDeleteCalls = spies.overwriteDeleteCalls || 0;
      spies.overwriteEditCalls = spies.overwriteEditCalls || 0;
      spies.createdRoles = spies.createdRoles || [];
      spies.createdChannels = spies.createdChannels || [];

      // Bungkus setiap role dengan proteksi delete
      for (const [id, role] of existingRolesMap) {
        role.delete = () => {
          spies.deleteCalls++;
          throw new Error(`Role.delete() dilarang keras dipanggil pada role ${role.name}!`);
        };
      }

      // Bungkus setiap channel/kategori dengan proteksi delete & overwrite delete
      for (const [id, ch] of existingChannelsMap) {
        ch.delete = () => {
          spies.deleteCalls++;
          throw new Error(`Channel.delete() dilarang keras dipanggil pada channel ${ch.name}!`);
        };
        ch.permissionOverwrites = ch.permissionOverwrites || {};
        ch.permissionOverwrites.delete = () => {
          spies.overwriteDeleteCalls++;
          throw new Error(`permissionOverwrites.delete() dilarang dipanggil pada channel ${ch.name}!`);
        };
        if (typeof ch.permissionOverwrites.edit !== 'function') {
          ch.permissionOverwrites.edit = async () => {
            spies.overwriteEditCalls++;
          };
        }
      }

      return {
        id: guildId,
        name: `Guild-${guildId}`,
        roles: {
          everyone: { id: 'role-everyone' },
          cache: existingRolesMap,
          fetch: async () => existingRolesMap,
          create: async (data) => {
            const newRole = {
              id: `role-created-${Date.now()}-${Math.random()}`,
              name: data.name,
              delete: () => {
                spies.deleteCalls++;
                throw new Error('delete() dilarang pada role baru!');
              }
            };
            spies.createdRoles.push(newRole);
            return newRole;
          }
        },
        channels: {
          cache: existingChannelsMap,
          fetch: async () => existingChannelsMap,
          create: async (data) => {
            const newCh = {
              id: `ch-created-${Date.now()}-${Math.random()}`,
              name: data.name,
              type: data.type,
              parentId: data.parent || null,
              delete: () => {
                spies.deleteCalls++;
                throw new Error('delete() dilarang pada channel baru!');
              },
              permissionOverwrites: {
                edit: async () => { spies.overwriteEditCalls++; },
                delete: () => { spies.overwriteDeleteCalls++; }
              }
            };
            spies.createdChannels.push(newCh);
            return newCh;
          }
        }
      };
    }

    // 1. Channel existing di kategori yang benar tidak dilaporkan misplaced
    it('1. Channel existing di kategori yang benar tidak dilaporkan misplaced', async () => {
      const mockRoles = new Map([
        ['r-mem', { id: 'r-mem', name: 'Member' }]
      ]);
      const mockChannels = new Map([
        ['cat-info', { id: 'cat-info', name: 'INFORMATION', type: ChannelType.GuildCategory }],
        ['ch-rules', { id: 'ch-rules', name: 'rules', parentId: 'cat-info', type: ChannelType.GuildText }]
      ]);

      const spies = {};
      const mockGuild = createSpyMockGuild('guild-test-misplaced-correct', mockRoles, mockChannels, spies);

      const template = {
        name: 'Friends & Hangout',
        roles: [{ name: 'Member' }],
        categories: [
          {
            name: '📌 INFORMATION',
            channels: [
              { name: '📜・rules', type: ChannelType.GuildText }
            ]
          }
        ]
      };

      const report = await reconcileServerTemplate(mockGuild, template);
      assert.equal(report.misplacedChannels.length, 0, 'Channel di kategori yang benar tidak boleh masuk misplacedChannels');
      assert.equal(report.channels.created, 0, 'Tidak boleh ada channel baru dibuat');
      assert.equal(report.channels.existing, 1, 'Channel harus di-reuse');
    });

    // 2. Channel existing di kategori lain dilaporkan misplaced tanpa membuat duplikat
    it('2. Channel existing di kategori lain dilaporkan misplaced tanpa membuat duplikat', async () => {
      const mockRoles = new Map();
      const mockChannels = new Map([
        ['cat-comm', { id: 'cat-comm', name: 'COMMUNITY', type: ChannelType.GuildCategory }],
        ['cat-info', { id: 'cat-info', name: 'INFORMATION', type: ChannelType.GuildCategory }],
        // #rules berada di COMMUNITY, seharusnya di INFORMATION
        ['ch-rules', { id: 'ch-rules', name: 'rules', parentId: 'cat-comm', type: ChannelType.GuildText }]
      ]);

      const spies = {};
      const mockGuild = createSpyMockGuild('guild-test-misplaced-other-cat', mockRoles, mockChannels, spies);

      const template = {
        name: 'Friends & Hangout',
        roles: [],
        categories: [
          {
            name: '📌 INFORMATION',
            channels: [
              { name: '📜・rules', type: ChannelType.GuildText }
            ]
          }
        ]
      };

      const report = await reconcileServerTemplate(mockGuild, template);
      assert.equal(report.misplacedChannels.length, 1, 'Harus mencatat channel yang salah kategori');
      assert.equal(report.misplacedChannels[0].channelName, 'rules');
      assert.equal(report.misplacedChannels[0].currentLocation, 'COMMUNITY');
      assert.equal(report.misplacedChannels[0].currentParentId, 'cat-comm');
      assert.equal(report.misplacedChannels[0].targetCategoryName, 'INFORMATION');
      assert.equal(report.misplacedChannels[0].targetCategoryId, 'cat-info');
      assert.equal(report.channels.created, 0, 'JANGAN membuat duplikat channel!');
      assert.equal(report.channels.existing, 1, 'Channel existing harus dipertahankan');
      assert.equal(spies.deleteCalls, 0, 'Tidak boleh ada delete dipanggil');
    });

    // 3. Channel existing di root dilaporkan misplaced tanpa membuat duplikat
    it('3. Channel existing di root dilaporkan misplaced tanpa membuat duplikat', async () => {
      const mockRoles = new Map();
      const mockChannels = new Map([
        ['cat-info', { id: 'cat-info', name: 'INFORMATION', type: ChannelType.GuildCategory }],
        // #pilih-role berada di Root (parentId: null), seharusnya di INFORMATION
        ['ch-pilih', { id: 'ch-pilih', name: 'pilih-role', parentId: null, type: ChannelType.GuildText }]
      ]);

      const spies = {};
      const mockGuild = createSpyMockGuild('guild-test-misplaced-root', mockRoles, mockChannels, spies);

      const template = {
        name: 'Friends & Hangout',
        roles: [],
        categories: [
          {
            name: '📌 INFORMATION',
            channels: [
              { name: '🎭・pilih-role', type: ChannelType.GuildText }
            ]
          }
        ]
      };

      const report = await reconcileServerTemplate(mockGuild, template);
      assert.equal(report.misplacedChannels.length, 1, 'Harus mendeteksi channel root yang salah lokasi');
      assert.equal(report.misplacedChannels[0].channelName, 'pilih-role');
      assert.equal(report.misplacedChannels[0].currentLocation, 'Root');
      assert.equal(report.misplacedChannels[0].currentParentId, null);
      assert.equal(report.misplacedChannels[0].targetCategoryName, 'INFORMATION');
      assert.equal(report.misplacedChannels[0].targetCategoryId, 'cat-info');
      assert.equal(report.channels.created, 0, 'JANGAN membuat duplikat channel!');
      assert.equal(report.channels.existing, 1, 'Channel existing harus dipertahankan');
    });

    // 4. Laporan Discord menunjukkan warning jika ada channel misplaced
    it('4. Laporan Discord menunjukkan warning jika ada channel misplaced', () => {
      const mockReportWithMisplaced = {
        success: true,
        durationMs: 2500,
        misplacedChannels: [
          { channelName: 'rules', currentLocation: 'COMMUNITY', targetCategoryName: 'INFORMATION' },
          { channelName: 'pilih-role', currentLocation: 'Root', targetCategoryName: 'INFORMATION' }
        ],
        categories: { existing: 2, created: 0 },
        channels: { existing: 2, created: 0, skipped: 2 },
        roles: { existing: 3, created: 0 },
        failedItems: [],
        ambiguities: []
      };

      const embed = buildReconcileResultEmbed(mockReportWithMisplaced, 'Friends & Hangout');
      assert.equal(embed.data.title, '⚠️ Server Reconciliation Selesai dengan Catatan');
      assert.equal(embed.data.color, 0xF1C40F);
      assert.ok(embed.data.description.includes('Channel perlu ditinjau:'));
      assert.ok(embed.data.description.includes('`#rules` berada di `COMMUNITY`, seharusnya di `INFORMATION`.'));
      assert.ok(embed.data.description.includes('`#pilih-role` berada di `Root`, seharusnya di `INFORMATION`.'));
      assert.ok(embed.data.description.includes('Bot mempertahankan channel tersebut dan tidak membuat duplikat.'));
      assert.ok(embed.data.description.includes('Administrator disarankan memindahkan channel'));

      // Pengujian pemotongan batas karakter jika daftar misplaced panjang (> 6)
      const mockManyMisplaced = {
        success: true,
        durationMs: 3000,
        misplacedChannels: [
          { channelName: 'ch1', currentLocation: 'Root', targetCategoryName: 'Cat1' },
          { channelName: 'ch2', currentLocation: 'Root', targetCategoryName: 'Cat1' },
          { channelName: 'ch3', currentLocation: 'Root', targetCategoryName: 'Cat1' },
          { channelName: 'ch4', currentLocation: 'Root', targetCategoryName: 'Cat1' },
          { channelName: 'ch5', currentLocation: 'Root', targetCategoryName: 'Cat1' },
          { channelName: 'ch6', currentLocation: 'Root', targetCategoryName: 'Cat1' },
          { channelName: 'ch7', currentLocation: 'Root', targetCategoryName: 'Cat1' },
          { channelName: 'ch8', currentLocation: 'Root', targetCategoryName: 'Cat1' }
        ],
        categories: { existing: 1, created: 0 },
        channels: { existing: 8, created: 0, skipped: 8 },
        roles: { existing: 1, created: 0 },
        failedItems: []
      };
      const embedTruncated = buildReconcileResultEmbed(mockManyMisplaced, 'Friends & Hangout');
      assert.ok(embedTruncated.data.description.includes('...dan 2 channel lainnya.'));

      // Pengujian laporan normal tanpa misplaced
      const mockCleanReport = {
        success: true,
        durationMs: 1200,
        misplacedChannels: [],
        categories: { existing: 2, created: 0 },
        channels: { existing: 2, created: 0, skipped: 2 },
        roles: { existing: 2, created: 0 },
        failedItems: []
      };
      const embedClean = buildReconcileResultEmbed(mockCleanReport, 'Friends & Hangout');
      assert.equal(embedClean.data.title, '✅ Server reconciliation selesai');
      assert.equal(embedClean.data.color, 0x2ECC71);
    });

    // 5. ID pilih-role disimpan dengan benar ke konfigurasi
    it('5. ID pilih-role disimpan dengan benar ke konfigurasi', async () => {
      const guildId = 'guild-test-pilih-role-persistence';
      const mockRoles = new Map();
      const mockChannels = new Map([
        ['cat-info', { id: 'cat-info', name: 'INFORMATION', type: ChannelType.GuildCategory }],
        ['ch-pilih-999', { id: 'ch-pilih-999', name: 'pilih-role', parentId: 'cat-info', type: ChannelType.GuildText }]
      ]);

      const mockGuild = createSpyMockGuild(guildId, mockRoles, mockChannels);
      const template = {
        name: 'Friends & Hangout',
        roles: [],
        categories: [
          {
            name: '📌 INFORMATION',
            channels: [
              { name: '🎭・pilih-role', type: ChannelType.GuildText }
            ]
          }
        ]
      };

      await reconcileServerTemplate(mockGuild, template);
      const savedConfig = getRoleGateConfig(guildId);
      assert.ok(savedConfig, 'Konfigurasi role gate harus tersimpan');
      assert.equal(savedConfig.channelId, 'ch-pilih-999', 'ID channel pilih-role harus tersimpan akurat');

      deleteRoleGateConfig(guildId);
    });

    // 6. Properti konfigurasi role gate lainnya tetap utuh setelah penyimpanan
    it('6. Properti konfigurasi role gate lainnya tetap utuh setelah penyimpanan', async () => {
      const guildId = 'guild-test-config-preservation';
      // Pre-seed konfigurasi yang sudah ada
      saveRoleGateConfig(guildId, {
        channelId: 'old-pilih-channel',
        memberRoleId: 'role-member-preserved',
        choiceRoleIds: {
          wong_ireng: 'role-wong-preserved',
          female: 'role-fem-preserved'
        },
        rulesMessageId: 'msg-rules-preserved',
        rolesMessageId: 'msg-roles-preserved',
        lockedCategoryIds: ['cat-locked-1', 'cat-locked-2']
      });

      const mockRoles = new Map();
      const mockChannels = new Map([
        ['cat-info', { id: 'cat-info', name: 'INFORMATION', type: ChannelType.GuildCategory }],
        ['ch-pilih-reconciled', { id: 'ch-pilih-reconciled', name: 'pilih-role', parentId: 'cat-info', type: ChannelType.GuildText }]
      ]);

      const mockGuild = createSpyMockGuild(guildId, mockRoles, mockChannels);
      const template = {
        name: 'Friends & Hangout',
        roles: [],
        categories: [
          {
            name: '📌 INFORMATION',
            channels: [
              { name: '🎭・pilih-role', type: ChannelType.GuildText }
            ]
          }
        ]
      };

      await reconcileServerTemplate(mockGuild, template);
      const updatedConfig = getRoleGateConfig(guildId);

      // channelId diperbarui
      assert.equal(updatedConfig.channelId, 'ch-pilih-reconciled');
      // Properti lain tetap utuh
      assert.equal(updatedConfig.memberRoleId, 'role-member-preserved');
      assert.equal(updatedConfig.choiceRoleIds.wong_ireng, 'role-wong-preserved');
      assert.equal(updatedConfig.choiceRoleIds.female, 'role-fem-preserved');
      assert.equal(updatedConfig.rulesMessageId, 'msg-rules-preserved');
      assert.equal(updatedConfig.rolesMessageId, 'msg-roles-preserved');
      assert.deepEqual(updatedConfig.lockedCategoryIds, ['cat-locked-1', 'cat-locked-2']);

      deleteRoleGateConfig(guildId);
    });

    // 7. Guild lain tidak terpengaruh saat konfigurasi diperbarui
    it('7. Guild lain tidak terpengaruh saat konfigurasi diperbarui', async () => {
      const guildOther = 'guild-isolation-other';
      const guildTarget = 'guild-isolation-target';

      saveRoleGateConfig(guildOther, {
        channelId: 'other-channel-original',
        memberRoleId: 'other-member-role',
        secretNote: 'do-not-change'
      });

      saveRoleGateConfig(guildTarget, {
        channelId: 'target-old-ch'
      });

      const mockRoles = new Map();
      const mockChannels = new Map([
        ['cat-info', { id: 'cat-info', name: 'INFORMATION', type: ChannelType.GuildCategory }],
        ['ch-pilih-target', { id: 'ch-pilih-target', name: 'pilih-role', parentId: 'cat-info', type: ChannelType.GuildText }]
      ]);

      const mockGuild = createSpyMockGuild(guildTarget, mockRoles, mockChannels);
      const template = {
        name: 'Friends & Hangout',
        roles: [],
        categories: [
          {
            name: '📌 INFORMATION',
            channels: [
              { name: '🎭・pilih-role', type: ChannelType.GuildText }
            ]
          }
        ]
      };

      await reconcileServerTemplate(mockGuild, template);

      const otherConfig = getRoleGateConfig(guildOther);
      assert.equal(otherConfig.channelId, 'other-channel-original');
      assert.equal(otherConfig.memberRoleId, 'other-member-role');
      assert.equal(otherConfig.secretNote, 'do-not-change');

      deleteRoleGateConfig(guildOther);
      deleteRoleGateConfig(guildTarget);
    });

    // 8. Channel yang ambigu tidak disimpan sebagai target role gate
    it('8. Channel yang ambigu tidak disimpan sebagai target role gate', async () => {
      const guildId = 'guild-test-ambiguous-safe';
      saveRoleGateConfig(guildId, {
        channelId: 'safe-initial-ch-id'
      });

      const mockRoles = new Map();
      // Ada 2 channel pilih-role yang ambigu
      const mockChannels = new Map([
        ['cat-1', { id: 'cat-1', name: 'CATEGORY 1', type: ChannelType.GuildCategory }],
        ['cat-2', { id: 'cat-2', name: 'CATEGORY 2', type: ChannelType.GuildCategory }],
        ['ch-p1', { id: 'ch-p1', name: 'pilih-role', parentId: 'cat-1', type: ChannelType.GuildText }],
        ['ch-p2', { id: 'ch-p2', name: '🎭・pilih-role', parentId: 'cat-2', type: ChannelType.GuildText }]
      ]);

      const mockGuild = createSpyMockGuild(guildId, mockRoles, mockChannels);
      const template = {
        name: 'Friends & Hangout',
        roles: [],
        categories: [
          {
            name: '📌 INFORMATION',
            channels: [
              { name: '🎭・pilih-role', type: ChannelType.GuildText }
            ]
          }
        ]
      };

      const report = await reconcileServerTemplate(mockGuild, template);
      assert.ok(report.ambiguities.some(a => a.target.includes('pilih-role')), 'Ambiguitas harus dicatat');

      const config = getRoleGateConfig(guildId);
      assert.equal(config.channelId, 'safe-initial-ch-id', 'Channel yang ambigu TIDAK BOLEH disimpan menggantikan ID yang valid');

      deleteRoleGateConfig(guildId);
    });

    // 9. /role-gate-setup membatalkan proses sebelum perubahan permission jika onboarding berada di kategori yang akan dikunci
    it('9. /role-gate-setup membatalkan proses sebelum perubahan permission jika onboarding berada di kategori yang akan dikunci', async () => {
      let editCalls = 0;
      const lockedCat = {
        id: 'cat-community-locked',
        name: '💬 COMMUNITY',
        type: ChannelType.GuildCategory,
        permissionOverwrites: {
          edit: async () => { editCalls++; }
        }
      };

      // Onboarding channel salah lokasi: berada di dalam kategori komunitas yang akan dikunci!
      const misplacedOnboardingChannel = {
        id: 'ch-pilih-inside-comm',
        name: 'pilih-role',
        parentId: 'cat-community-locked', // SAMA DENGAN lockedCat.id!
        isTextBased: () => true
      };

      const mockGuild = {
        id: 'guild-test-rolegate-abort',
        name: 'Server Uji Pengamanan',
        roles: {
          everyone: { id: 'role-everyone' },
          cache: new Map([
            ['r-mem', { id: 'r-mem', name: 'Member' }],
            ['r-wong', { id: 'r-wong', name: 'wong ireng jembuden' }],
            ['r-female', { id: 'r-female', name: 'female' }]
          ])
        },
        channels: {
          cache: new Map([
            ['cat-community-locked', lockedCat],
            ['ch-pilih-inside-comm', misplacedOnboardingChannel]
          ])
        }
      };

      await assert.rejects(
        async () => {
          await setupRoleGate(mockGuild, {
            channel: misplacedOnboardingChannel,
            categories: [lockedCat]
          });
        },
        (err) => {
          assert.ok(err.message.includes('berada di dalam kategori "💬 COMMUNITY" yang akan dikunci'));
          return true;
        },
        'setupRoleGate harus melempar error dan membatalkan proses'
      );

      // Verifikasi pengamanan: TIDAK ADA perubahan permission yang dilakukan!
      assert.equal(editCalls, 0, 'SAMA SEKALI tidak boleh mengubah permission jika channel onboarding salah kategori!');
    });

    // 10. /role-gate-setup tetap berfungsi jika channel onboarding sudah berada di lokasi yang benar
    it('10. /role-gate-setup tetap berfungsi jika channel onboarding sudah berada di lokasi yang benar', async () => {
      let editCalls = 0;
      const lockedCat = {
        id: 'cat-community-locked',
        name: '💬 COMMUNITY',
        type: ChannelType.GuildCategory,
        permissionOverwrites: {
          edit: async () => { editCalls++; }
        }
      };

      // Onboarding channel berada di kategori aman (INFORMATION)
      const safeOnboardingChannel = {
        id: 'ch-pilih-safe-info',
        name: 'pilih-role',
        parentId: 'cat-information-safe', // Berbeda dengan lockedCat.id!
        isTextBased: () => true,
        messages: {
          fetch: async () => { throw new Error('no previous msg'); }
        },
        send: async () => ({ id: `msg-${Date.now()}` })
      };

      const mockGuild = {
        id: 'guild-test-rolegate-success',
        name: 'Server Uji Aman',
        roles: {
          everyone: { id: 'role-everyone' },
          cache: new Map([
            ['r-mem', { id: 'r-mem', name: 'Member' }],
            ['r-wong', { id: 'r-wong', name: 'wong ireng jembuden' }],
            ['r-female', { id: 'r-female', name: 'female' }]
          ])
        },
        channels: {
          cache: new Map([
            ['cat-community-locked', lockedCat],
            ['ch-pilih-safe-info', safeOnboardingChannel],
            ['ch-rules', { id: 'ch-rules', name: 'rules', isTextBased: () => true }]
          ])
        }
      };

      const result = await setupRoleGate(mockGuild, {
        channel: safeOnboardingChannel,
        categories: [lockedCat]
      });

      assert.ok(result, 'setupRoleGate harus berhasil jika channel di lokasi aman');
      assert.equal(editCalls, 2, 'Harus mengubah 2 overwrite (@everyone dan Member)');
      assert.equal(result.channel.id, 'ch-pilih-safe-info');

      deleteRoleGateConfig('guild-test-rolegate-success');
    });

    // 11. Tidak ada pemanggilan penghapusan channel, kategori, atau role
    it('11. Tidak ada pemanggilan penghapusan channel, kategori, atau role', async () => {
      const mockRoles = new Map([
        ['r-mem', { id: 'r-mem', name: 'Member' }]
      ]);
      const mockChannels = new Map([
        ['cat-info', { id: 'cat-info', name: 'INFORMATION', type: ChannelType.GuildCategory }],
        ['ch-rules', { id: 'ch-rules', name: 'rules', parentId: 'cat-info', type: ChannelType.GuildText }]
      ]);

      const spies = { deleteCalls: 0 };
      const mockGuild = createSpyMockGuild('guild-test-no-deletion', mockRoles, mockChannels, spies);

      const template = {
        name: 'Friends & Hangout',
        roles: [
          { name: 'Member' },
          { name: 'wong ireng jembuden' }
        ],
        categories: [
          {
            name: '📌 INFORMATION',
            channels: [
              { name: '📜・rules', type: ChannelType.GuildText },
              { name: '👋・welcome', type: ChannelType.GuildText }
            ]
          }
        ]
      };

      await reconcileServerTemplate(mockGuild, template);
      assert.equal(spies.deleteCalls, 0, 'SAMA SEKALI tidak boleh ada penghapusan channel, kategori, atau role');
    });

    // 12. Tidak ada permission override existing yang dihapus
    it('12. Tidak ada permission override existing yang dihapus', async () => {
      const mockRoles = new Map([
        ['r-mem', { id: 'r-mem', name: 'Member' }]
      ]);
      const mockChannels = new Map([
        ['cat-info', { id: 'cat-info', name: 'INFORMATION', type: ChannelType.GuildCategory }],
        ['ch-rules', { id: 'ch-rules', name: 'rules', parentId: 'cat-info', type: ChannelType.GuildText }]
      ]);

      const spies = { overwriteDeleteCalls: 0 };
      const mockGuild = createSpyMockGuild('guild-test-no-overwrite-delete', mockRoles, mockChannels, spies);

      const template = {
        name: 'Friends & Hangout',
        roles: [{ name: 'Member' }],
        categories: [
          {
            name: '📌 INFORMATION',
            channels: [{ name: '📜・rules', type: ChannelType.GuildText }]
          }
        ]
      };

      await reconcileServerTemplate(mockGuild, template);
      assert.equal(spies.overwriteDeleteCalls, 0, 'SAMA SEKALI tidak boleh menghapus permission override existing');
    });
  });

});
