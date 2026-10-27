/**
 * Discord Server Builder Bot - Unit Tests: Channel Cleanup Mechanism & Template Removal
 *
 * Menguji:
 * 1. Pengecualian channel dari template Friends & Hangout (📅・events & Late Night Talk).
 * 2. SAFE RECONCILE MODE tidak membuat kembali kedua channel tersebut.
 * 3. Audit pencocokan channel (Name, Type, Category, ID) dan data segar dari Discord API.
 * 4. Deteksi ambiguitas dan pembatalan otomatis jika tidak cocok secara pasti.
 * 5. Penolakan penghapusan tanpa konfirmasi eksplisit (options.confirmed === true).
 * 6. Validasi ulang identitas channel saat konfirmasi ditekan (ID, nama, tipe, kategori).
 * 7. Pembatalan channel jika validasi ulang mismatch (ID berubah, nama berubah, kategori berpindah).
 * 8. Eksekusi penghapusan hanya menghapus target tervalidasi, mempertahankan kategori & channel lain.
 * 9. Peringatan hilangnya riwayat pesan ditampilkan pada preview.
 * 10. Alur slash command: Pembatalan tombol, timeout kedaluwarsa, dan eksekusi konfirmasi.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType, PermissionFlagsBits } = require('discord.js');

const { TEMPLATES, getTemplate } = require('../src/builders/templates');
const { reconcileServerTemplate } = require('../src/builders/reconcileServer');
const {
  REMOVED_TEMPLATE_TARGETS,
  auditRemovedTemplateChannels,
  deleteRemovedTemplateChannels,
  buildCleanupPreviewEmbed
} = require('../src/services/channelCleanupService');
const channelCleanupCommand = require('../src/commands/channel-cleanup');

describe('Channel Cleanup & Template Exclusion Tests', () => {

  // =========================================================================
  // 1. VERIFIKASI DEFINISI TEMPLATE RESMI
  // =========================================================================
  describe('1. Verifikasi Definisi Template', () => {
    it('Harus menghapus 📅・events dan Late Night Talk dari template Friends & Hangout', () => {
      const template = getTemplate('friends');
      assert.ok(template, 'Template friends harus terdefinisi');

      const allChannels = [];
      for (const cat of template.categories) {
        if (cat.channels) {
          allChannels.push(...cat.channels);
        }
      }

      const channelNames = allChannels.map(c => c.name);
      assert.ok(!channelNames.includes('📅・events'), 'Template friends TIDAK boleh lagi memuat 📅・events');
      assert.ok(!channelNames.includes('Late Night Talk'), 'Template friends TIDAK boleh lagi memuat Late Night Talk');
    });

    it('Harus mempertahankan seluruh channel lain di kategori ACTIVITIES dan VOICE LOUNGE', () => {
      const template = getTemplate('friends');
      const activities = template.categories.find(c => c.name.includes('ACTIVITIES'));
      const voiceLounge = template.categories.find(c => c.name.includes('VOICE LOUNGE'));

      assert.ok(activities, 'Kategori ACTIVITIES harus ada');
      assert.ok(voiceLounge, 'Kategori VOICE LOUNGE harus ada');

      const actNames = activities.channels.map(c => c.name);
      assert.deepEqual(actNames, ['🎮・gaming', '🎵・music', '💡・recommendations']);

      const voiceNames = voiceLounge.channels.map(c => c.name);
      assert.deepEqual(voiceNames, ['Chill Room', 'Gaming Room', 'AFK']);
    });
  });

  // =========================================================================
  // 2. SAFE RECONCILE NON-DESTRUKTIF & IDEMPOTENSI
  // =========================================================================
  describe('2. Safe Reconcile Idempotensi & Non-Destructive Behavior', () => {
    it('Safe Reconcile TIDAK membuat kembali 📅・events atau Late Night Talk jika belum ada', async () => {
      const createdChannels = [];
      const mockGuild = {
        id: 'guild-reconcile-no-events-1',
        name: 'Test Reconcile Guild',
        roles: {
          cache: new Map([
            ['r-everyone', { id: 'guild-reconcile-no-events-1', name: '@everyone' }],
            ['r-owner', { id: 'r-owner', name: 'Owner', position: 10 }]
          ]),
          everyone: { id: 'guild-reconcile-no-events-1', name: '@everyone' },
          fetch: async () => mockGuild.roles.cache,
          create: async (def) => {
            const role = { id: `new-role-${def.name}`, ...def };
            mockGuild.roles.cache.set(role.id, role);
            return role;
          }
        },
        channels: {
          cache: new Map(),
          fetch: async () => mockGuild.channels.cache,
          create: async (def) => {
            const ch = { id: `new-ch-${def.name}`, ...def };
            createdChannels.push(ch);
            mockGuild.channels.cache.set(ch.id, ch);
            return ch;
          }
        }
      };

      const friendsTemplate = getTemplate('friends');
      const targetCategories = friendsTemplate.categories.filter(
        c => c.name.includes('ACTIVITIES') || c.name.includes('VOICE LOUNGE')
      );
      const template = {
        id: 'friends',
        name: 'Friends & Hangout',
        roles: [],
        categories: targetCategories
      };
      const report = await reconcileServerTemplate(mockGuild, template);

      assert.equal(report.success, true);
      const createdNames = createdChannels.map(c => c.name);
      assert.ok(!createdNames.includes('📅・events'), 'Reconciler TIDAK boleh membuat 📅・events');
      assert.ok(!createdNames.includes('Late Night Talk'), 'Reconciler TIDAK boleh membuat Late Night Talk');
    });

    it('Safe Reconcile TIDAK menghapus 📅・events atau Late Night Talk existing (tetap non-destruktif)', async () => {
      let deleteCalled = false;
      const chEvents = {
        id: 'ch-events-existing',
        name: '📅・events',
        type: ChannelType.GuildText,
        parentId: 'cat-act-id',
        delete: async () => { deleteCalled = true; }
      };
      const chLateNight = {
        id: 'ch-latenight-existing',
        name: 'Late Night Talk',
        type: ChannelType.GuildVoice,
        parentId: 'cat-voice-id',
        delete: async () => { deleteCalled = true; }
      };

      const catActivities = {
        id: 'cat-act-id',
        name: '🎮 ACTIVITIES',
        type: ChannelType.GuildCategory
      };
      const catVoice = {
        id: 'cat-voice-id',
        name: '🔊 VOICE LOUNGE',
        type: ChannelType.GuildCategory
      };

      const mockGuild = {
        id: 'guild-reconcile-keep-existing-2',
        name: 'Guild With Legacy Channels',
        roles: {
          cache: new Map([['r-everyone', { id: 'guild-reconcile-keep-existing-2', name: '@everyone' }]]),
          everyone: { id: 'guild-reconcile-keep-existing-2', name: '@everyone' },
          fetch: async () => mockGuild.roles.cache,
          create: async (def) => {
            const role = { id: `new-role-${def.name}`, ...def };
            mockGuild.roles.cache.set(role.id, role);
            return role;
          }
        },
        channels: {
          cache: new Map([
            ['cat-act-id', catActivities],
            ['cat-voice-id', catVoice],
            ['ch-events-existing', chEvents],
            ['ch-latenight-existing', chLateNight]
          ]),
          fetch: async () => mockGuild.channels.cache,
          create: async (def) => {
            const ch = { id: `new-ch-${def.name}`, ...def };
            mockGuild.channels.cache.set(ch.id, ch);
            return ch;
          }
        }
      };

      const friendsTemplate = getTemplate('friends');
      const targetCategories = friendsTemplate.categories.filter(
        c => c.name.includes('ACTIVITIES') || c.name.includes('VOICE LOUNGE')
      );
      const template = {
        id: 'friends',
        name: 'Friends & Hangout',
        roles: [],
        categories: targetCategories
      };
      const report = await reconcileServerTemplate(mockGuild, template);

      assert.equal(report.success, true);
      assert.equal(deleteCalled, false, 'Safe Reconcile SAMA SEKALI tidak boleh menghapus channel existing secara otomatis!');
    });
  });

  // =========================================================================
  // 3. AUDIT READ-ONLY CHANNEL CLEANUP SERVICE
  // =========================================================================
  describe('3. Audit Pencocokan Channel & Deteksi Target', () => {
    it('Audit memanggil guild.channels.fetch() untuk mengambil data terbaru dari Discord API', async () => {
      let fetchCalled = false;
      const mockGuild = {
        id: 'guild-fetch-check',
        channels: {
          cache: new Map(),
          fetch: async () => {
            fetchCalled = true;
            return mockGuild.channels.cache;
          }
        },
        members: { me: { permissions: { has: () => true } } }
      };

      await auditRemovedTemplateChannels(mockGuild);
      assert.equal(fetchCalled, true, 'Audit harus memanggil guild.channels.fetch()');
    });

    it('Audit mendeteksi kedua channel target secara akurat (Nama, Tipe, Kategori, ID)', async () => {
      const catActivities = { id: 'cat-act-1', name: '🎮 ACTIVITIES', type: ChannelType.GuildCategory };
      const catVoice = { id: 'cat-voice-1', name: '🔊 VOICE LOUNGE', type: ChannelType.GuildCategory };

      const chEvents = {
        id: 'ch-events-101',
        name: '📅・events',
        type: ChannelType.GuildText,
        parentId: 'cat-act-1'
      };
      const chLateNight = {
        id: 'ch-latenight-202',
        name: 'Late Night Talk',
        type: ChannelType.GuildVoice,
        parentId: 'cat-voice-1'
      };
      const chGaming = {
        id: 'ch-gaming-303',
        name: '🎮・gaming',
        type: ChannelType.GuildText,
        parentId: 'cat-act-1'
      };

      const mockGuild = {
        id: 'guild-audit-clean-1',
        name: 'Test Audit Guild',
        channels: {
          cache: new Map([
            ['cat-act-1', catActivities],
            ['cat-voice-1', catVoice],
            ['ch-events-101', chEvents],
            ['ch-latenight-202', chLateNight],
            ['ch-gaming-303', chGaming]
          ])
        },
        members: { me: { permissions: { has: () => true } } }
      };

      const audit = await auditRemovedTemplateChannels(mockGuild);

      assert.equal(audit.canDelete, true);
      assert.equal(audit.hasAmbiguity, false);
      assert.equal(audit.targetsFound.length, 2);

      const eventsTarget = audit.targetsFound.find(t => t.key === 'events');
      assert.ok(eventsTarget);
      assert.equal(eventsTarget.id, 'ch-events-101');
      assert.equal(eventsTarget.name, '📅・events');
      assert.equal(eventsTarget.type, ChannelType.GuildText);
      assert.equal(eventsTarget.categoryName, '🎮 ACTIVITIES');

      const lateNightTarget = audit.targetsFound.find(t => t.key === 'late_night_talk');
      assert.ok(lateNightTarget);
      assert.equal(lateNightTarget.id, 'ch-latenight-202');
      assert.equal(lateNightTarget.name, 'Late Night Talk');
      assert.equal(lateNightTarget.type, ChannelType.GuildVoice);
      assert.equal(lateNightTarget.categoryName, '🔊 VOICE LOUNGE');
    });

    it('Audit mendeteksi channel dengan variasi nama normalized (events & latenighttalk)', async () => {
      const catActivities = { id: 'cat-act-norm', name: 'ACTIVITIES', type: ChannelType.GuildCategory };
      const catVoice = { id: 'cat-voice-norm', name: 'VOICE LOUNGE', type: ChannelType.GuildCategory };

      const chEventsNorm = {
        id: 'ch-events-norm-1',
        name: 'events',
        type: ChannelType.GuildText,
        parentId: 'cat-act-norm'
      };
      const chLateNightNorm = {
        id: 'ch-latenight-norm-2',
        name: 'late-night-talk',
        type: ChannelType.GuildVoice,
        parentId: 'cat-voice-norm'
      };

      const mockGuild = {
        id: 'guild-audit-norm',
        channels: {
          cache: new Map([
            ['cat-act-norm', catActivities],
            ['cat-voice-norm', catVoice],
            ['ch-events-norm-1', chEventsNorm],
            ['ch-latenight-norm-2', chLateNightNorm]
          ])
        },
        members: { me: { permissions: { has: () => true } } }
      };

      const audit = await auditRemovedTemplateChannels(mockGuild);
      assert.equal(audit.canDelete, true);
      assert.equal(audit.targetsFound.length, 2);
    });

    it('Audit menangani kondisi jika target sudah tidak ada / tidak ditemukan', async () => {
      const mockGuild = {
        id: 'guild-audit-empty',
        channels: { cache: new Map() },
        members: { me: { permissions: { has: () => true } } }
      };

      const audit = await auditRemovedTemplateChannels(mockGuild);
      assert.equal(audit.canDelete, false);
      assert.equal(audit.targetsFound.length, 0);
      assert.equal(audit.notFound.length, 2);
    });
  });

  // =========================================================================
  // 4. DETEKSI AMBIGUITAS & PEMBATALAN OTOMATIS
  // =========================================================================
  describe('4. Guardrail Ambiguitas & Pembatalan Otomatis', () => {
    it('Jika terdapat lebih dari 1 kandidat di kategori target -> batalkan (canDelete: false)', async () => {
      const catActivities = { id: 'cat-act-ambig', name: '🎮 ACTIVITIES', type: ChannelType.GuildCategory };
      const chEvents1 = { id: 'ch-ev-1', name: '📅・events', type: ChannelType.GuildText, parentId: 'cat-act-ambig' };
      const chEvents2 = { id: 'ch-ev-2', name: 'events', type: ChannelType.GuildText, parentId: 'cat-act-ambig' };

      const mockGuild = {
        id: 'guild-ambig-1',
        channels: {
          cache: new Map([
            ['cat-act-ambig', catActivities],
            ['ch-ev-1', chEvents1],
            ['ch-ev-2', chEvents2]
          ])
        },
        members: { me: { permissions: { has: () => true } } }
      };

      const audit = await auditRemovedTemplateChannels(mockGuild);
      assert.equal(audit.canDelete, false);
      assert.equal(audit.hasAmbiguity, true);
      assert.equal(audit.ambiguities.length, 1);
      assert.ok(audit.ambiguities[0].reason.includes('Ditemukan 2 kandidat channel'));
    });

    it('Jika channel serupa ditemukan di luar kategori target -> batalkan (canDelete: false)', async () => {
      const catActivities = { id: 'cat-act-ok', name: '🎮 ACTIVITIES', type: ChannelType.GuildCategory };
      const catOther = { id: 'cat-other-ok', name: 'OTHER CATEGORY', type: ChannelType.GuildCategory };

      // Channel events ada di kategori OTHER, bukan ACTIVITIES
      const chEventsMisplaced = { id: 'ch-ev-other', name: '📅・events', type: ChannelType.GuildText, parentId: 'cat-other-ok' };

      const mockGuild = {
        id: 'guild-ambig-misplaced',
        channels: {
          cache: new Map([
            ['cat-act-ok', catActivities],
            ['cat-other-ok', catOther],
            ['ch-ev-other', chEventsMisplaced]
          ])
        },
        members: { me: { permissions: { has: () => true } } }
      };

      const audit = await auditRemovedTemplateChannels(mockGuild);
      assert.equal(audit.canDelete, false);
      assert.equal(audit.hasAmbiguity, true);
      assert.ok(audit.ambiguities[0].reason.includes('di luar kategori'));
    });
  });

  // =========================================================================
  // 5. KEAMANAN EKSEKUSI PENGHAPUSAN (DELETE GUARDRAILS & RE-VALIDATION)
  // =========================================================================
  describe('5. Eksekusi Penghapusan Eksplisit & Guardrails', () => {
    it('Menolak penghapusan tanpa konfirmasi eksplisit (options.confirmed !== true)', async () => {
      const mockGuild = { id: 'guild-no-confirm', channels: { cache: new Map() } };

      await assert.rejects(
        async () => {
          await deleteRemovedTemplateChannels(mockGuild, { confirmed: false });
        },
        /konfirmasi eksplisit/i
      );

      await assert.rejects(
        async () => {
          await deleteRemovedTemplateChannels(mockGuild, {});
        },
        /konfirmasi eksplisit/i
      );
    });

    it('Menolak penghapusan jika terdapat ambiguitas', async () => {
      const catActivities = { id: 'cat-act-ambig2', name: '🎮 ACTIVITIES', type: ChannelType.GuildCategory };
      const chEvents1 = { id: 'ch-ev-a', name: '📅・events', type: ChannelType.GuildText, parentId: 'cat-act-ambig2' };
      const chEvents2 = { id: 'ch-ev-b', name: 'events', type: ChannelType.GuildText, parentId: 'cat-act-ambig2' };

      const mockGuild = {
        id: 'guild-reject-ambig',
        channels: {
          cache: new Map([
            ['cat-act-ambig2', catActivities],
            ['ch-ev-a', chEvents1],
            ['ch-ev-b', chEvents2]
          ])
        },
        members: { me: { permissions: { has: () => true } } }
      };

      await assert.rejects(
        async () => {
          await deleteRemovedTemplateChannels(mockGuild, { confirmed: true });
        },
        /ambigu/i
      );
    });

    it('Eksekusi sukses: memanggil .delete() HANYA pada kedua target dan mempertahankan kategori & channel lain', async () => {
      let eventsDeleted = false;
      let lateNightDeleted = false;
      let activitiesCatDeleted = false;
      let voiceCatDeleted = false;
      let gamingChDeleted = false;

      const catActivities = {
        id: 'cat-act-safe',
        name: '🎮 ACTIVITIES',
        type: ChannelType.GuildCategory,
        delete: async () => { activitiesCatDeleted = true; }
      };
      const catVoice = {
        id: 'cat-voice-safe',
        name: '🔊 VOICE LOUNGE',
        type: ChannelType.GuildCategory,
        delete: async () => { voiceCatDeleted = true; }
      };

      const chEvents = {
        id: 'ch-events-safe',
        name: '📅・events',
        type: ChannelType.GuildText,
        parentId: 'cat-act-safe',
        delete: async () => { eventsDeleted = true; }
      };
      const chLateNight = {
        id: 'ch-latenight-safe',
        name: 'Late Night Talk',
        type: ChannelType.GuildVoice,
        parentId: 'cat-voice-safe',
        delete: async () => { lateNightDeleted = true; }
      };
      const chGaming = {
        id: 'ch-gaming-safe',
        name: '🎮・gaming',
        type: ChannelType.GuildText,
        parentId: 'cat-act-safe',
        delete: async () => { gamingChDeleted = true; }
      };

      const mockGuild = {
        id: 'guild-delete-success',
        channels: {
          cache: new Map([
            ['cat-act-safe', catActivities],
            ['cat-voice-safe', catVoice],
            ['ch-events-safe', chEvents],
            ['ch-latenight-safe', chLateNight],
            ['ch-gaming-safe', chGaming]
          ])
        },
        members: { me: { permissions: { has: () => true } } }
      };

      const result = await deleteRemovedTemplateChannels(mockGuild, { confirmed: true });

      assert.equal(result.success, true);
      assert.equal(result.deletedCount, 2);

      // Pastikan kedua channel target berhasil dihapus
      assert.equal(eventsDeleted, true, 'Channel 📅・events harus dihapus');
      assert.equal(lateNightDeleted, true, 'Channel Late Night Talk harus dihapus');

      // PASTIKAN KATEGORI & CHANNEL LAIN TIDAK DIHAPUS
      assert.equal(activitiesCatDeleted, false, 'Kategori ACTIVITIES TIDAK BOLEH dihapus!');
      assert.equal(voiceCatDeleted, false, 'Kategori VOICE LOUNGE TIDAK BOLEH dihapus!');
      assert.equal(gamingChDeleted, false, 'Channel 🎮・gaming TIDAK BOLEH dihapus!');
    });

    it('Re-validasi: jika ID channel hilang atau berubah saat konfirmasi, batalkan channel terkait', async () => {
      let eventsDeleted = false;
      const catActivities = { id: 'cat-act-val', name: 'ACTIVITIES', type: ChannelType.GuildCategory };
      const chEvents = {
        id: 'ch-events-valid',
        name: '📅・events',
        type: ChannelType.GuildText,
        parentId: 'cat-act-val',
        delete: async () => { eventsDeleted = true; }
      };

      const mockGuild = {
        id: 'guild-reval-missing-id',
        channels: {
          cache: new Map([
            ['cat-act-val', catActivities],
            ['ch-events-valid', chEvents]
          ])
        },
        members: { me: { permissions: { has: () => true } } }
      };

      // expectedTargets memiliki ch-late-missing yang sudah tidak ada lagi di cache
      const expectedTargets = [
        {
          id: 'ch-events-valid',
          name: '📅・events',
          type: ChannelType.GuildText,
          categoryId: 'cat-act-val',
          categoryName: 'ACTIVITIES'
        },
        {
          id: 'ch-late-missing',
          name: 'Late Night Talk',
          type: ChannelType.GuildVoice,
          categoryId: 'cat-voice-val',
          categoryName: 'VOICE LOUNGE'
        }
      ];

      const result = await deleteRemovedTemplateChannels(mockGuild, {
        confirmed: true,
        expectedTargets
      });

      assert.equal(result.deletedCount, 1);
      assert.equal(eventsDeleted, true);
      assert.equal(result.cancelledChannels.length, 1);
      assert.equal(result.cancelledChannels[0].id, 'ch-late-missing');
      assert.ok(result.cancelledChannels[0].reason.includes('tidak ditemukan lagi'));
    });

    it('Re-validasi: jika nama channel telah diubah sebelum konfirmasi, batalkan channel tersebut', async () => {
      let eventsDeleted = false;
      const catActivities = { id: 'cat-act-name', name: 'ACTIVITIES', type: ChannelType.GuildCategory };
      // Channel diganti namanya menjadi "acara-mingguan" oleh admin lain
      const chEventsRenamed = {
        id: 'ch-events-renamed',
        name: 'acara-mingguan',
        type: ChannelType.GuildText,
        parentId: 'cat-act-name',
        delete: async () => { eventsDeleted = true; }
      };

      const mockGuild = {
        id: 'guild-reval-name-changed',
        channels: {
          cache: new Map([
            ['cat-act-name', catActivities],
            ['ch-events-renamed', chEventsRenamed]
          ])
        },
        members: { me: { permissions: { has: () => true } } }
      };

      const expectedTargets = [
        {
          id: 'ch-events-renamed',
          name: '📅・events', // nama saat preview
          type: ChannelType.GuildText,
          categoryId: 'cat-act-name',
          categoryName: 'ACTIVITIES'
        }
      ];

      const result = await deleteRemovedTemplateChannels(mockGuild, {
        confirmed: true,
        expectedTargets
      });

      assert.equal(result.deletedCount, 0);
      assert.equal(eventsDeleted, false, 'Channel yang namanya berubah TIDAK BOLEH dihapus!');
      assert.equal(result.cancelledChannels.length, 1);
      assert.ok(result.cancelledChannels[0].reason.includes('Nama channel telah berubah'));
    });

    it('Re-validasi: jika kategori induk channel berpindah sebelum konfirmasi, batalkan channel tersebut', async () => {
      let lateNightDeleted = false;
      const catVoice = { id: 'cat-voice-orig', name: 'VOICE LOUNGE', type: ChannelType.GuildCategory };
      const catOther = { id: 'cat-other-new', name: 'PRIVATE ROOMS', type: ChannelType.GuildCategory };
      // Channel dipindahkan ke kategori PRIVATE ROOMS
      const chLateNightMoved = {
        id: 'ch-late-moved',
        name: 'Late Night Talk',
        type: ChannelType.GuildVoice,
        parentId: 'cat-other-new',
        delete: async () => { lateNightDeleted = true; }
      };

      const mockGuild = {
        id: 'guild-reval-category-moved',
        channels: {
          cache: new Map([
            ['cat-voice-orig', catVoice],
            ['cat-other-new', catOther],
            ['ch-late-moved', chLateNightMoved]
          ])
        },
        members: { me: { permissions: { has: () => true } } }
      };

      const expectedTargets = [
        {
          id: 'ch-late-moved',
          name: 'Late Night Talk',
          type: ChannelType.GuildVoice,
          categoryId: 'cat-voice-orig',
          categoryName: 'VOICE LOUNGE'
        }
      ];

      const result = await deleteRemovedTemplateChannels(mockGuild, {
        confirmed: true,
        expectedTargets
      });

      assert.equal(result.deletedCount, 0);
      assert.equal(lateNightDeleted, false, 'Channel yang berpindah kategori TIDAK BOLEH dihapus!');
      assert.equal(result.cancelledChannels.length, 1);
      assert.ok(result.cancelledChannels[0].reason.includes('Kategori induk channel telah berpindah'));
    });

    it('Jika target tidak ditemukan, penghapusan mengembalikan laporan bersih tanpa melempar error', async () => {
      const mockGuild = {
        id: 'guild-delete-empty',
        channels: { cache: new Map() },
        members: { me: { permissions: { has: () => true } } }
      };

      const result = await deleteRemovedTemplateChannels(mockGuild, { confirmed: true });
      assert.equal(result.success, true);
      assert.equal(result.deletedCount, 0);
      assert.equal(result.notFound.length, 2);
    });
  });

  // =========================================================================
  // 6. PREVIEW EMBED & PERINGATAN HILANGNYA RIWAYAT PESAN
  // =========================================================================
  describe('6. Preview Embed & Peringatan Riwayat Pesan', () => {
    it('Preview embed memuat nama, tipe, kategori, ID channel, dan peringatan hilangnya pesan permanen', async () => {
      const catActivities = { id: 'cat-act-prev', name: '🎮 ACTIVITIES', type: ChannelType.GuildCategory };
      const chEvents = {
        id: '123456789012345678',
        name: '📅・events',
        type: ChannelType.GuildText,
        parentId: 'cat-act-prev'
      };

      const mockGuild = {
        id: 'guild-preview-test',
        channels: {
          cache: new Map([
            ['cat-act-prev', catActivities],
            ['123456789012345678', chEvents]
          ])
        },
        members: { me: { permissions: { has: () => true } } }
      };

      const audit = await auditRemovedTemplateChannels(mockGuild);
      const embed = buildCleanupPreviewEmbed(audit);

      const desc = embed.data.description;
      assert.ok(desc.includes('📅・events'), 'Harus menyebutkan nama channel');
      assert.ok(desc.includes('123456789012345678'), 'Harus menyebutkan ID channel');
      assert.ok(desc.includes('GuildText'), 'Harus menyebutkan tipe channel');
      assert.ok(desc.includes('ACTIVITIES'), 'Harus menyebutkan kategori parent');

      // PERINGATAN HILANGNYA PESAN
      assert.ok(
        desc.includes('PERINGATAN PENGHAPUSAN PERMANEN') || desc.includes('HILANG SELAMANYA'),
        'Harus memuat peringatan hilangnya riwayat pesan secara permanen'
      );

      // JAMINAN KEAMANAN SUMBER DAYA LAIN
      assert.ok(desc.includes('ACTIVITIES') && desc.includes('TETAP DIPERTAHANKAN'));
      assert.ok(desc.includes('VOICE LOUNGE') && desc.includes('TETAP DIPERTAHANKAN'));
    });

    it('Preview embed menampilkan peringatan jika terdeteksi ambiguitas', async () => {
      const catVoice = { id: 'cat-voice-amb', name: '🔊 VOICE LOUNGE', type: ChannelType.GuildCategory };
      const chVoice1 = { id: 'v1', name: 'Late Night Talk', type: ChannelType.GuildVoice, parentId: 'cat-voice-amb' };
      const chVoice2 = { id: 'v2', name: 'Late Night Talk', type: ChannelType.GuildVoice, parentId: 'cat-voice-amb' };

      const mockGuild = {
        id: 'guild-prev-ambig',
        channels: {
          cache: new Map([
            ['cat-voice-amb', catVoice],
            ['v1', chVoice1],
            ['v2', chVoice2]
          ])
        },
        members: { me: { permissions: { has: () => true } } }
      };

      const audit = await auditRemovedTemplateChannels(mockGuild);
      const embed = buildCleanupPreviewEmbed(audit);

      assert.ok(embed.data.title.includes('Ditemukan Ambiguitas'));
      assert.ok(embed.data.description.includes('manual'));
    });
  });

  // =========================================================================
  // 7. SLASH COMMAND INTEGRITY & INTERACTION FLOWS
  // =========================================================================
  describe('7. Slash Command Integrity & Interaction Flows', () => {
    it('Command /channel-cleanup terdaftar dengan benar dan dibatasi untuk Administrator', () => {
      assert.equal(channelCleanupCommand.data.name, 'channel-cleanup');
      assert.equal(
        channelCleanupCommand.data.default_member_permissions,
        PermissionFlagsBits.Administrator.toString()
      );
    });

    it('Command menolak eksekusi jika user bukan Administrator', async () => {
      let replyCalled = false;
      let replyPayload = null;

      const mockInteraction = {
        user: { id: 'user-regular-1', tag: 'regular#0001' },
        guild: { id: 'guild-perm-test', name: 'Perm Guild', ownerId: 'owner-id' },
        member: {
          id: 'user-regular-1',
          permissions: { has: () => false }
        },
        reply: async (payload) => {
          replyCalled = true;
          replyPayload = payload;
        }
      };

      await channelCleanupCommand.execute(mockInteraction);

      assert.equal(replyCalled, true);
      assert.equal(replyPayload.ephemeral, true);
      assert.ok(replyPayload.embeds[0].data.title.includes('Akses Ditolak'));
    });

    it('Alur interaksi: Administrator menekan tombol "Batalkan" -> operasi dibatalkan, 0 channel dihapus', async () => {
      let cancelledUpdatePayload = null;
      let eventsDeleted = false;

      const catActivities = { id: 'cat-act-cancel', name: 'ACTIVITIES', type: ChannelType.GuildCategory };
      const chEvents = {
        id: 'ch-ev-cancel',
        name: '📅・events',
        type: ChannelType.GuildText,
        parentId: 'cat-act-cancel',
        delete: async () => { eventsDeleted = true; }
      };

      const mockGuild = {
        id: 'guild-cmd-cancel-flow',
        name: 'Flow Test Guild',
        ownerId: 'admin-owner-id',
        channels: {
          cache: new Map([
            ['cat-act-cancel', catActivities],
            ['ch-ev-cancel', chEvents]
          ]),
          fetch: async () => mockGuild.channels.cache
        },
        members: { me: { permissions: { has: () => true } } }
      };

      const mockInteraction = {
        user: { id: 'admin-owner-id', tag: 'admin#0001' },
        guild: mockGuild,
        member: {
          id: 'admin-owner-id',
          permissions: { has: () => true }
        },
        deferReply: async () => {},
        editReply: async (payload) => {
          return {
            awaitMessageComponent: async () => ({
              customId: 'cancel_channel_cleanup',
              update: async (btnPayload) => {
                cancelledUpdatePayload = btnPayload;
              }
            })
          };
        }
      };

      await channelCleanupCommand.execute(mockInteraction);

      assert.equal(eventsDeleted, false, 'Channel TIDAK BOLEH dihapus jika tombol Batal ditekan');
      assert.ok(cancelledUpdatePayload);
      assert.ok(cancelledUpdatePayload.embeds[0].data.title.includes('Penghapusan Dibatalkan'));
    });

    it('Alur interaksi: Konfirmasi kedaluwarsa (timeout 60s) -> operasi dibatalkan secara otomatis', async () => {
      let timeoutEditPayload = null;
      let eventsDeleted = false;

      const catActivities = { id: 'cat-act-timeout', name: 'ACTIVITIES', type: ChannelType.GuildCategory };
      const chEvents = {
        id: 'ch-ev-timeout',
        name: '📅・events',
        type: ChannelType.GuildText,
        parentId: 'cat-act-timeout',
        delete: async () => { eventsDeleted = true; }
      };

      const mockGuild = {
        id: 'guild-cmd-timeout-flow',
        name: 'Flow Test Guild',
        ownerId: 'admin-owner-id',
        channels: {
          cache: new Map([
            ['cat-act-timeout', catActivities],
            ['ch-ev-timeout', chEvents]
          ]),
          fetch: async () => mockGuild.channels.cache
        },
        members: { me: { permissions: { has: () => true } } }
      };

      let editCount = 0;
      const mockInteraction = {
        user: { id: 'admin-owner-id', tag: 'admin#0001' },
        guild: mockGuild,
        member: {
          id: 'admin-owner-id',
          permissions: { has: () => true }
        },
        deferReply: async () => {},
        editReply: async (payload) => {
          editCount++;
          if (editCount === 1) {
            return {
              awaitMessageComponent: async () => {
                throw new Error('Collector received no interaction: time');
              }
            };
          } else {
            timeoutEditPayload = payload;
          }
        }
      };

      await channelCleanupCommand.execute(mockInteraction);

      assert.equal(eventsDeleted, false, 'Channel TIDAK BOLEH dihapus jika timeout');
      assert.ok(timeoutEditPayload);
      assert.ok(timeoutEditPayload.embeds[0].data.title.includes('Waktu Konfirmasi Habis'));
    });

    it('Alur interaksi: Administrator menekan tombol "Konfirmasi" -> channel dihapus dengan validasi ulang', async () => {
      let eventsDeleted = false;
      let finalReportPayload = null;

      const catActivities = { id: 'cat-act-confirm', name: 'ACTIVITIES', type: ChannelType.GuildCategory };
      const chEvents = {
        id: 'ch-ev-confirm',
        name: '📅・events',
        type: ChannelType.GuildText,
        parentId: 'cat-act-confirm',
        delete: async () => { eventsDeleted = true; }
      };

      const mockGuild = {
        id: 'guild-cmd-confirm-flow',
        name: 'Flow Test Guild',
        ownerId: 'admin-owner-id',
        channels: {
          cache: new Map([
            ['cat-act-confirm', catActivities],
            ['ch-ev-confirm', chEvents]
          ]),
          fetch: async () => mockGuild.channels.cache
        },
        members: { me: { permissions: { has: () => true } } }
      };

      let editCount = 0;
      const mockInteraction = {
        user: { id: 'admin-owner-id', tag: 'admin#0001' },
        guild: mockGuild,
        member: {
          id: 'admin-owner-id',
          permissions: { has: () => true }
        },
        deferReply: async () => {},
        editReply: async (payload) => {
          editCount++;
          if (editCount === 1) {
            return {
              awaitMessageComponent: async () => ({
                customId: 'confirm_channel_cleanup',
                update: async () => {}
              })
            };
          } else {
            finalReportPayload = payload;
          }
        }
      };

      await channelCleanupCommand.execute(mockInteraction);

      assert.equal(eventsDeleted, true, 'Channel 📅・events harus dihapus saat dikonfirmasi');
      assert.ok(finalReportPayload);
      assert.ok(finalReportPayload.embeds[0].data.title.includes('Pembersihan Channel Berhasil Selesai'));
      assert.ok(finalReportPayload.embeds[0].data.description.includes('📅・events'));
    });
  });
});
