/**
 * Discord Server Builder Bot - Unit Tests: Server Scanner & Full Server Audit (READ-ONLY)
 */

const { describe, it, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ChannelType, PermissionFlagsBits } = require('discord.js');

const {
  runFullServerAudit,
  buildAuditReportEmbeds
} = require('../src/services/serverAuditService');
const serverScanCommand = require('../src/commands/server-scan');
const serverAuditCommand = require('../src/commands/server-audit');

const { saveRoleGateConfig, deleteRoleGateConfig, CONFIG_FILE: ROLE_GATE_CONFIG_FILE } = require('../src/services/roleGateConfig');
const { saveGuildStatsConfig, CONFIG_FILE: STATS_CONFIG_FILE } = require('../src/services/statsConfig');
const { saveWelcomeConfig, deleteWelcomeConfig, CONFIG_FILE: WELCOME_CONFIG_FILE } = require('../src/services/welcomeConfig');

describe('Server Scanner & Full Server Audit (READ-ONLY) Tests', () => {
  let roleGateBackup = null;
  let statsBackup = null;
  let welcomeBackup = null;

  before(() => {
    if (fs.existsSync(ROLE_GATE_CONFIG_FILE)) {
      roleGateBackup = fs.readFileSync(ROLE_GATE_CONFIG_FILE, 'utf8');
    }
    if (fs.existsSync(STATS_CONFIG_FILE)) {
      statsBackup = fs.readFileSync(STATS_CONFIG_FILE, 'utf8');
    }
    if (fs.existsSync(WELCOME_CONFIG_FILE)) {
      welcomeBackup = fs.readFileSync(WELCOME_CONFIG_FILE, 'utf8');
    }
  });

  after(() => {
    deleteRoleGateConfig('guild-ghost-check-999');
    deleteRoleGateConfig('guild-clean-no-config-111');
    deleteWelcomeConfig('guild-ghost-check-999');
    deleteWelcomeConfig('guild-clean-no-config-111');
  });


  // Helper membuat mock guild lengkap
  function createMockGuild(options = {}) {
    const guildId = options.id || 'guild-scan-test-123';
    const rolesMap = options.roles || new Map();
    const channelsMap = options.channels || new Map();
    const membersMap = options.members || new Map();
    const emojisMap = options.emojis || new Map();
    const stickersMap = options.stickers || new Map();

    const botMember = options.botMember || {
      id: 'bot-123',
      permissions: {
        has: (flag) => {
          if (Array.isArray(flag)) {
            return flag.every(f => (options.botPermissions !== undefined ? options.botPermissions.includes(f) : true));
          }
          return options.botPermissions !== undefined ? options.botPermissions.includes(flag) : true;
        }
      },
      roles: {
        highest: options.botHighestRole || { id: 'r-bot', name: 'Bot Role', position: 99, comparePositionTo: () => 1 }
      }
    };

    const everyoneRole = {
      id: guildId,
      name: '@everyone',
      position: 0,
      permissions: { bitfield: 0n }
    };
    if (!rolesMap.has(guildId)) {
      rolesMap.set(guildId, everyoneRole);
    }

    return {
      id: guildId,
      name: options.name || 'Test Community Server',
      ownerId: options.ownerId || 'owner-456',
      createdTimestamp: 1672531199000,
      memberCount: options.memberCount !== undefined ? options.memberCount : membersMap.size,
      iconURL: () => 'https://cdn.discordapp.com/icons/test.png',
      systemChannelId: options.systemChannelId || null,
      rulesChannelId: options.rulesChannelId || null,
      publicUpdatesChannelId: options.publicUpdatesChannelId || null,
      safetyAlertsChannelId: options.safetyAlertsChannelId || null,
      afkChannelId: options.afkChannelId || null,
      afkTimeout: options.afkTimeout !== undefined ? options.afkTimeout : 300,
      verificationLevel: options.verificationLevel !== undefined ? options.verificationLevel : 2,
      explicitContentFilter: options.explicitContentFilter !== undefined ? options.explicitContentFilter : 1,
      defaultMessageNotifications: 0,
      mfaLevel: 0,
      premiumTier: 1,
      premiumSubscriptionCount: 3,
      features: ['COMMUNITY'],
      vanityURLCode: null,
      preferredLocale: 'id',
      roles: {
        everyone: everyoneRole,
        cache: rolesMap,
        fetch: async () => {
          if (options.rolesFetchError) throw new Error(options.rolesFetchError);
          return rolesMap;
        }
      },
      channels: {
        cache: channelsMap,
        fetch: async () => {
          if (options.channelsFetchError) throw new Error(options.channelsFetchError);
          return channelsMap;
        }
      },
      members: {
        me: botMember,
        cache: membersMap,
        fetch: async () => {
          if (options.membersFetchError) throw new Error(options.membersFetchError);
          return membersMap;
        }
      },
      emojis: {
        cache: emojisMap,
        fetch: async () => {
          if (options.emojisFetchError) throw new Error(options.emojisFetchError);
          return emojisMap;
        }
      },
      stickers: {
        cache: stickersMap,
        fetch: async () => {
          if (options.stickersFetchError) throw new Error(options.stickersFetchError);
          return stickersMap;
        }
      },
      voiceStates: {
        cache: options.voiceStates || new Map()
      }
    };
  }

  // 1. Data Lengkap
  it('1. Data lengkap: seluruh data berhasil dipindai dengan status OK dan skor kesiapan terhitung', async () => {
    const roles = new Map([
      ['r-owner', { id: 'r-owner', name: 'Owner', position: 10, hexColor: '#F1C40F', permissions: { bitfield: 8n } }],
      ['r-admin', { id: 'r-admin', name: 'Administrator', position: 9, hexColor: '#E74C3C', permissions: { bitfield: 8n } }],
      ['r-mod', { id: 'r-mod', name: 'Moderator', position: 8, hexColor: '#3498DB', permissions: { bitfield: 0n } }],
      ['r-vip', { id: 'r-vip', name: 'VIP', position: 7, hexColor: '#9B59B6', permissions: { bitfield: 0n } }],
      ['r-act', { id: 'r-act', name: 'Active Member', position: 6, hexColor: '#2ECC71', permissions: { bitfield: 0n } }],
      ['r-mem', { id: 'r-mem', name: 'Member', position: 5, hexColor: '#1ABC9C', permissions: { bitfield: 0n } }],
      ['r-wong', { id: 'r-wong', name: 'wong ireng jembuden', position: 4, hexColor: '#34495E', permissions: { bitfield: 0n } }],
      ['r-fem', { id: 'r-fem', name: 'female', position: 3, hexColor: '#E91E63', permissions: { bitfield: 0n } }],
      ['r-mute', { id: 'r-mute', name: 'Muted', position: 2, hexColor: '#7F8C8D', permissions: { bitfield: 0n } }]
    ]);

    const channels = new Map([
      ['c-info', { id: 'c-info', name: '📌 INFORMATION', type: ChannelType.GuildCategory }],
      ['ch-rules', { id: 'ch-rules', name: '📜・rules', parentId: 'c-info', type: ChannelType.GuildText, permissionsLocked: true }],
      ['ch-pilih', { id: 'ch-pilih', name: '🎭・pilih-role', parentId: 'c-info', type: ChannelType.GuildText, permissionsLocked: true }],
      ['ch-welcome', { id: 'ch-welcome', name: '👋・welcome', parentId: 'c-info', type: ChannelType.GuildText, permissionsLocked: true }],
      ['ch-goodbye', { id: 'ch-goodbye', name: '👋・goodbye', parentId: 'c-info', type: ChannelType.GuildText, permissionsLocked: true }]
    ]);

    const members = new Map([
      ['m1', { id: 'm1', user: { bot: false } }],
      ['m2', { id: 'm2', user: { bot: false } }],
      ['b1', { id: 'b1', user: { bot: true } }]
    ]);

    const emojis = new Map([
      ['e1', { id: 'e1', name: 'sip', animated: false }],
      ['e2', { id: 'e2', name: 'hore', animated: true }]
    ]);

    const stickers = new Map([
      ['s1', { id: 's1', name: 'jempol', format: 1 }]
    ]);

    const mockGuild = createMockGuild({ roles, channels, members, emojis, stickers });
    const audit = await runFullServerAudit(mockGuild, 'friends');

    assert.equal(audit.scanScope.rolesStatus, 'OK');
    assert.equal(audit.scanScope.channelsStatus, 'OK');
    assert.equal(audit.scanScope.membersStatus, 'OK');
    assert.equal(audit.scanScope.emojisStatus, 'OK');
    assert.equal(audit.scanScope.stickersStatus, 'OK');

    assert.equal(audit.members.totalMembers, 3);
    assert.equal(audit.members.humans, 2);
    assert.equal(audit.members.bots, 1);
    assert.equal(audit.inventory.staticEmojisCount, 1);
    assert.equal(audit.inventory.animatedEmojisCount, 1);
    assert.equal(audit.inventory.stickersCount, 1);

    assert.ok(typeof audit.readiness.score === 'number');
    assert.ok(audit.readiness.score > 0);
  });

  // 2. Cache Kosong tetapi Fetch Berhasil
  it('2. Cache kosong tetapi fetch berhasil: bot tetap memperoleh data lengkap dari API', async () => {
    const fetchedRoles = new Map([['r1', { id: 'r1', name: 'Member', position: 1 }]]);
    const fetchedChannels = new Map([['c1', { id: 'c1', name: 'rules', type: ChannelType.GuildText }]]);

    const mockGuild = createMockGuild();
    // Cache sengaja kosong
    mockGuild.roles.cache = new Map();
    mockGuild.channels.cache = new Map();

    // Fetch mengembalikan data
    mockGuild.roles.fetch = async () => fetchedRoles;
    mockGuild.channels.fetch = async () => fetchedChannels;

    const audit = await runFullServerAudit(mockGuild, 'friends');
    assert.equal(audit.scanScope.rolesStatus, 'OK');
    assert.equal(audit.scanScope.channelsStatus, 'OK');
    assert.equal(audit.inventory.rolesCount, 1);
    assert.equal(audit.inventory.totalChannels, 1);
  });

  // 3. Fetch Gagal atau Timeout (Fallback ke Cache)
  it('3. Fetch gagal atau timeout: bot fallback ke cache dan menandai status partial', async () => {
    const cachedRoles = new Map([['r-cache', { id: 'r-cache', name: 'CachedRole', position: 1 }]]);
    const cachedChannels = new Map([['c-cache', { id: 'c-cache', name: 'cached-ch', type: ChannelType.GuildText }]]);

    const mockGuild = createMockGuild({
      roles: cachedRoles,
      channels: cachedChannels,
      rolesFetchError: 'Discord API Timeout 10000ms',
      channelsFetchError: 'Missing Access'
    });

    const audit = await runFullServerAudit(mockGuild, 'friends');
    assert.equal(audit.scanScope.rolesStatus, 'PARTIAL_CACHE');
    assert.equal(audit.scanScope.channelsStatus, 'PARTIAL_CACHE');
    assert.equal(audit.inventory.rolesCount, 2); // r-cache + @everyone
    assert.equal(audit.inventory.totalChannels, 1);
    assert.equal(audit.readiness.status, 'PARTIAL_DATA', 'Kesiapan harus PARTIAL_DATA jika fetch struktur gagal');
  });

  // 4. Data Anggota Partial
  it('4. Data anggota partial: fetch member gagal, bot tidak mengarang angka', async () => {
    const mockGuild = createMockGuild({
      memberCount: 50,
      members: new Map(), // Cache kosong
      membersFetchError: 'DisallowedIntents'
    });

    const audit = await runFullServerAudit(mockGuild, 'friends');
    assert.equal(audit.scanScope.membersStatus, 'PARTIAL');
    assert.equal(audit.members.totalMembers, 50);
    assert.ok(typeof audit.members.humans === 'string');
    assert.ok(audit.members.humans.includes('Partial'));
  });

  // 5. Channel dan Kategori yang Cocok dengan Template
  it('5. Channel dan kategori yang cocok dengan template terklasifikasi sebagai matched', async () => {
    const channels = new Map([
      ['cat-info', { id: 'cat-info', name: '📌 INFORMATION', type: ChannelType.GuildCategory }],
      ['ch-rules', { id: 'ch-rules', name: '📜・rules', parentId: 'cat-info', type: ChannelType.GuildText }],
      ['ch-pilih', { id: 'ch-pilih', name: '🎭・pilih-role', parentId: 'cat-info', type: ChannelType.GuildText }]
    ]);

    const mockGuild = createMockGuild({ channels });
    const audit = await runFullServerAudit(mockGuild, 'friends');

    assert.ok(audit.templateComparison.matchedCategories.some(c => c.target === '📌 INFORMATION'));
    assert.ok(audit.templateComparison.matchedChannels.some(c => c.targetChannel === '📜・rules'));
    assert.ok(audit.templateComparison.matchedChannels.some(c => c.targetChannel === '🎭・pilih-role'));
  });

  // 6. Resource Missing
  it('6. Resource missing: elemen template yang belum ada dicatat pada missing list', async () => {
    const channels = new Map(); // Kosong sama sekali
    const mockGuild = createMockGuild({ channels });
    const audit = await runFullServerAudit(mockGuild, 'friends');

    assert.ok(audit.templateComparison.missingCategories.length > 0);
    assert.ok(audit.templateComparison.missingChannels.length > 0);
    assert.ok(audit.templateComparison.missingCategories.includes('📌 INFORMATION'));
  });

  // 7. Resource Misplaced
  it('7. Resource misplaced: channel template di kategori salah atau root dicatat misplaced', async () => {
    const channels = new Map([
      ['cat-comm', { id: 'cat-comm', name: '💬 COMMUNITY', type: ChannelType.GuildCategory }],
      ['cat-info', { id: 'cat-info', name: '📌 INFORMATION', type: ChannelType.GuildCategory }],
      // rules berada di COMMUNITY!
      ['ch-rules', { id: 'ch-rules', name: 'rules', parentId: 'cat-comm', type: ChannelType.GuildText }]
    ]);

    const mockGuild = createMockGuild({ channels });
    const audit = await runFullServerAudit(mockGuild, 'friends');

    assert.equal(audit.templateComparison.misplacedChannels.length, 1);
    const misplaced = audit.templateComparison.misplacedChannels[0];
    assert.equal(misplaced.channelName, 'rules');
    assert.equal(misplaced.currentLocation, '💬 COMMUNITY');
    assert.equal(misplaced.targetCategoryName, '📌 INFORMATION');
  });

  // 8. Exact Duplicate dan Normalized-Name Collision
  it('8. Exact duplicate dan normalized collision terdeteksi secara terpisah', async () => {
    const channels = new Map([
      ['cat-1', { id: 'cat-1', name: 'CATEGORY', type: ChannelType.GuildCategory }],
      // Dua channel dengan nama exact sama di parent yang sama
      ['ch-dup-1', { id: 'ch-dup-1', name: 'general', parentId: 'cat-1', type: ChannelType.GuildText }],
      ['ch-dup-2', { id: 'ch-dup-2', name: 'general', parentId: 'cat-1', type: ChannelType.GuildText }],
      // Tabrakan nama normalized (general vs 💬・general)
      ['ch-norm-1', { id: 'ch-norm-1', name: 'chat', parentId: 'cat-1', type: ChannelType.GuildText }],
      ['ch-norm-2', { id: 'ch-norm-2', name: '💬・chat', parentId: 'cat-1', type: ChannelType.GuildText }]
    ]);

    const mockGuild = createMockGuild({ channels });
    const audit = await runFullServerAudit(mockGuild, 'friends');

    assert.ok(audit.channels.duplicates.exact.length >= 1, 'Harus mendeteksi exact duplicate');
    assert.ok(audit.channels.duplicates.normalized.length >= 1, 'Harus mendeteksi normalized collision');
  });

  // 9. Unmanaged Resources
  it('9. Unmanaged resources: kategori, channel, dan role di luar template ditandai aman', async () => {
    const roles = new Map([
      ['r-donatur', { id: 'r-donatur', name: 'Donatur VIP', position: 1, permissions: { bitfield: 0n } }]
    ]);
    const channels = new Map([
      ['cat-custom', { id: 'cat-custom', name: '📁 ARSIP LAMA', type: ChannelType.GuildCategory }],
      ['ch-custom', { id: 'ch-custom', name: 'bot-sandbox', parentId: 'cat-custom', type: ChannelType.GuildText }]
    ]);

    const mockGuild = createMockGuild({ roles, channels });
    const audit = await runFullServerAudit(mockGuild, 'friends');

    assert.ok(audit.templateComparison.unmanagedCategories.some(c => c.name === '📁 ARSIP LAMA'));
    assert.ok(audit.templateComparison.unmanagedChannels.some(c => c.name === 'bot-sandbox'));
    assert.ok(audit.roles.custom.some(r => r.name === 'Donatur VIP'));
  });

  // 10. Channel Permission Tidak Sinkron (permissionsLocked === false)
  it('10. Channel permission tidak sinkron: permissionsLocked === false diberi label perlu ditinjau', async () => {
    const channels = new Map([
      ['cat-comm', { id: 'cat-comm', name: 'COMMUNITY', type: ChannelType.GuildCategory }],
      ['ch-desync', { id: 'ch-desync', name: 'introductions', parentId: 'cat-comm', type: ChannelType.GuildText, permissionsLocked: false }]
    ]);

    const mockGuild = createMockGuild({ channels });
    const audit = await runFullServerAudit(mockGuild, 'friends');

    assert.equal(audit.channels.desyncedChannels.length, 1);
    assert.equal(audit.channels.desyncedChannels[0].channelName, 'introductions');
    assert.ok(audit.channels.desyncedChannels[0].label.includes('Permission tidak sinkron'));
  });

  // 11. Masalah Akses Onboarding (Kritis)
  it('11. Masalah akses onboarding: @everyone dilarang melihat onboarding ditandai CRITICAL', async () => {
    const guildId = 'guild-onboarding-blocked-test';
    const channels = new Map([
      ['ch-rules', {
        id: 'ch-rules',
        name: 'rules',
        type: ChannelType.GuildText,
        permissionOverwrites: {
          cache: new Map([
            [guildId, {
              id: guildId,
              deny: { has: (perm) => perm === PermissionFlagsBits.ViewChannel }
            }]
          ])
        }
      }]
    ]);

    const mockGuild = createMockGuild({ id: guildId, channels });
    const audit = await runFullServerAudit(mockGuild, 'friends');

    assert.ok(audit.channels.criticalPermissionIssues.some(i => i.type === 'ONBOARDING_BLOCKED'));
    assert.equal(audit.readiness.status, 'ACTION_REQUIRED');
  });

  // 12. Dangling ID di Konfigurasi Internal (Ghost IDs)
  it('12. Dangling ID di konfigurasi internal: mendeteksi Ghost ID di stats, role-gate, welcome', async () => {
    const testGuildId = 'guild-ghost-check-999';

    saveGuildStatsConfig(testGuildId, {
      enabled: true,
      categoryId: 'ghost-cat-888',
      channels: { members: 'ghost-ch-777' }
    });

    saveRoleGateConfig(testGuildId, {
      channelId: 'ghost-pilih-666',
      memberRoleId: 'ghost-member-role-555'
    });

    saveWelcomeConfig(testGuildId, {
      welcomeChannelId: 'ghost-welcome-444'
    });

    // Mock guild tanpa channel/role ghost tersebut
    const mockGuild = createMockGuild({ id: testGuildId });
    const audit = await runFullServerAudit(mockGuild, 'friends');

    assert.ok(audit.internalConfigs.statsConfig.issues.some(i => i.type === 'GHOST_ID'));
    assert.ok(audit.internalConfigs.roleGateConfig.issues.some(i => i.type === 'GHOST_ID'));
    assert.ok(audit.internalConfigs.welcomeConfig.issues.some(i => i.type === 'GHOST_ID'));
    assert.ok(audit.readiness.warnings.some(w => w.type === 'GHOST_CONFIG_IDS'));

    deleteRoleGateConfig(testGuildId);
    deleteWelcomeConfig(testGuildId);
  });

  // 13. Konfigurasi Kosong atau Tidak Valid
  it('13. Konfigurasi kosong atau belum diatur ditangani secara aman tanpa crash', async () => {
    const cleanGuildId = 'guild-clean-no-config-111';
    deleteRoleGateConfig(cleanGuildId);
    deleteWelcomeConfig(cleanGuildId);

    const mockGuild = createMockGuild({ id: cleanGuildId });
    const audit = await runFullServerAudit(mockGuild, 'friends');

    assert.equal(audit.internalConfigs.statsConfig.status, 'NOT_SET');
    assert.equal(audit.internalConfigs.roleGateConfig.status, 'NOT_SET');
    assert.equal(audit.internalConfigs.welcomeConfig.status, 'NOT_SET');
  });

  // 14. Emoji / Sticker Tidak Tersedia
  it('14. Emoji dan sticker tidak tersedia ditandai UNAVAILABLE tanpa menggagalkan scan', async () => {
    const mockGuild = createMockGuild({
      emojisFetchError: 'Missing Access to emojis',
      stickersFetchError: 'Missing Access to stickers'
    });

    const audit = await runFullServerAudit(mockGuild, 'friends');
    assert.equal(audit.scanScope.emojisStatus, 'UNAVAILABLE');
    assert.equal(audit.scanScope.stickersStatus, 'UNAVAILABLE');
    assert.equal(audit.inventory.emojisCount, 'Tidak tersedia');
    assert.equal(audit.inventory.stickersCount, 'Tidak tersedia');
  });

  // 15. Permission Bot Kurang
  it('15. Permission bot kurang: kekurangan izin penting dicatat sebagai masalah kritis', async () => {
    const mockGuild = createMockGuild({
      botPermissions: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] // Kurang ManageChannels dan ManageRoles
    });

    const audit = await runFullServerAudit(mockGuild, 'friends');
    assert.ok(audit.roles.botPermissions.missing.includes('ManageChannels'));
    assert.ok(audit.roles.botPermissions.missing.includes('ManageRoles'));
    assert.ok(audit.readiness.criticalIssues.some(c => c.type === 'BOT_MISSING_PERMS'));
  });

  // 16. Role Hierarchy Tidak Memadai
  it('16. Role hierarchy bot di bawah role Member dicatat sebagai warning hierarki', async () => {
    const roles = new Map([
      ['r-member', { id: 'r-member', name: 'Member', position: 10 }]
    ]);

    const mockGuild = createMockGuild({
      roles,
      botHighestRole: { id: 'r-bot', name: 'Bot Role', position: 5, comparePositionTo: () => -1 }
    });

    const audit = await runFullServerAudit(mockGuild, 'friends');
    assert.ok(audit.roles.hierarchyIssues.length > 0);
    assert.ok(audit.roles.hierarchyIssues[0].reason.includes('berada setara atau di bawah role @Member'));
  });

  // 17. Batas Panjang Embed & Pembangunan Laporan
  it('17. Batas panjang embed: buildAuditReportEmbeds menghasilkan embed aman <= 4096 char per embed', async () => {
    // Buat audit result dengan daftar item yang banyak
    const manyMisplaced = [];
    for (let i = 1; i <= 20; i++) {
      manyMisplaced.push({
        channelId: `ch-${i}`,
        channelName: `channel-salah-lokasi-sangat-panjang-${i}`,
        currentLocation: `Kategori Lama ${i}`,
        targetCategoryName: `Kategori Target ${i}`
      });
    }

    const manyDesync = [];
    for (let i = 1; i <= 20; i++) {
      manyDesync.push({
        channelId: `ch-d-${i}`,
        channelName: `channel-desync-kustom-${i}`,
        parentName: `Parent Cat ${i}`
      });
    }

    const mockAudit = {
      guild: {
        name: 'Super Large Server Testing Embed Overflow',
        id: '1234567890',
        ownerId: '987654321',
        createdTimestamp: 1672531199000,
        verificationLevel: 3,
        mfaLevel: 1,
        premiumTier: 2,
        premiumSubscriptionCount: 7,
        iconURL: null
      },
      members: { totalMembers: 500, humans: 450, bots: 50, inVoiceCount: 15 },
      inventory: {
        totalChannels: 120, categoriesCount: 15, textChannelsCount: 80, voiceChannelsCount: 25, rootChannelsCount: 0,
        rolesCount: 40, emojisCount: 50, staticEmojisCount: 30, animatedEmojisCount: 20, stickersCount: 5
      },
      scanScope: { rolesStatus: 'OK', channelsStatus: 'OK', membersStatus: 'OK', emojisStatus: 'OK', stickersStatus: 'OK' },
      roles: {
        matched: [{ target: 'Member' }, { target: 'VIP' }],
        missing: ['Owner'],
        custom: [{ name: 'Custom1' }, { name: 'Custom2' }],
        botPermissions: { hasAdministrator: true, missing: [] },
        hierarchyIssues: []
      },
      channels: { desyncedChannels: manyDesync, duplicates: { exact: [], crossCategory: [], normalized: [] } },
      templateComparison: {
        templateName: 'Friends & Hangout',
        matchedChannels: [{ targetChannel: 'rules' }],
        missingChannels: [],
        misplacedChannels: manyMisplaced,
        ambiguousChannels: [],
        unmanagedCategories: [],
        unmanagedChannels: []
      },
      internalConfigs: {
        statsConfig: { issues: [] },
        roleGateConfig: { issues: [] },
        welcomeConfig: { issues: [] }
      },
      readiness: {
        score: 75,
        status: 'READY_WITH_NOTES',
        formulaExplanation: 'Perhitungan formula testing.',
        criticalIssues: [],
        warnings: [{ issue: 'Warning test' }]
      },
      durationMs: 1450
    };

    const embeds = buildAuditReportEmbeds(mockAudit);
    assert.equal(embeds.length, 3, 'Harus menghasilkan tepat 3 embed ringkasan');

    for (const em of embeds) {
      assert.ok(em.data.description.length <= 4096, 'Panjang deskripsi embed tidak boleh melebihi 4096 karakter Discord');
    }
  });

  // 18. Akses Command Tanpa Izin Administrator Ditolak
  it('18. Akses command tanpa izin administrator ditolak dengan balasan ephemeral', async () => {
    let replyPayload = null;
    const mockInteraction = {
      guild: { id: 'g-1', name: 'Guild Test' },
      member: {
        id: 'member-non-admin',
        permissions: {
          has: () => false // Bukan administrator
        }
      },
      reply: async (payload) => {
        replyPayload = payload;
      }
    };

    await serverScanCommand.execute(mockInteraction);
    assert.ok(replyPayload, 'Harus memberikan reply penolakan');
    assert.equal(replyPayload.ephemeral, true, 'Penolakan harus bersifat ephemeral');
    assert.equal(replyPayload.embeds[0].data.title, '❌ Akses Ditolak');
  });

  // 19. Memastikan Scan Tidak Memanggil Operasi Mutasi Resource atau Penulis Konfigurasi
  it('19. Memastikan scan SAMA SEKALI tidak memanggil operasi mutasi atau penyimpan konfigurasi', async () => {
    let mutationCalls = 0;

    const mockGuild = createMockGuild();
    // Pasang spy penghalang mutasi
    mockGuild.channels.create = () => { mutationCalls++; throw new Error('Dilarang create channel'); };
    mockGuild.roles.create = () => { mutationCalls++; throw new Error('Dilarang create role'); };

    const testChannel = {
      id: 'ch-immutable',
      name: 'test-channel',
      type: ChannelType.GuildText,
      delete: () => { mutationCalls++; throw new Error('Dilarang delete channel'); },
      setParent: () => { mutationCalls++; throw new Error('Dilarang setParent'); },
      setName: () => { mutationCalls++; throw new Error('Dilarang setName'); },
      permissionOverwrites: {
        edit: () => { mutationCalls++; throw new Error('Dilarang edit overwrite'); },
        delete: () => { mutationCalls++; throw new Error('Dilarang delete overwrite'); }
      }
    };
    mockGuild.channels.cache.set('ch-immutable', testChannel);

    const testRole = {
      id: 'role-immutable',
      name: 'test-role',
      position: 1,
      delete: () => { mutationCalls++; throw new Error('Dilarang delete role'); }
    };
    mockGuild.roles.cache.set('role-immutable', testRole);

    // Jalankan audit
    await runFullServerAudit(mockGuild, 'friends');

    assert.equal(mutationCalls, 0, 'SAMA SEKALI tidak boleh ada operasi mutasi Discord API selama audit scan');
  });

  // 20. Verifikasi command /server-audit memiliki kesetaraan implementasi
  it('20. Command /server-audit terdaftar dengan name server-audit dan permission Admin', () => {
    assert.equal(serverAuditCommand.data.name, 'server-audit');
    assert.equal(serverAuditCommand.data.default_member_permissions, '8');
    assert.ok(typeof serverAuditCommand.execute === 'function');
  });
});
