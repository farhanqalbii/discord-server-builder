/**
 * Unit & Integration Tests - Stage Setup Command (/stage-setup)
 * Menguji pembuatan kategori STAGE, Stage Channel Diskusi (GuildStageVoice),
 * idempotensi, mitigasi konflik resource, persyaratan Community Server,
 * validasi RBAC dan permission bot, serta integritas channel lama (VOICE LOUNGE).
 */

const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType, PermissionFlagsBits } = require('discord.js');

const stageSetupCmd = require('../src/commands/stage-setup');
const { AccessLevel, CommandCategory } = require('../src/utils/rbac');

describe('Stage Setup Command & Category Stage Tests', () => {
  let createdChannels;
  let mockGuild;
  let mockChannelsMap;
  let mockRolesMap;
  let mockBotMember;

  beforeEach(() => {
    createdChannels = [];
    mockChannelsMap = new Map();
    mockRolesMap = new Map();

    mockBotMember = {
      id: 'bot-id-123',
      permissions: {
        has: (perm) => perm === PermissionFlagsBits.ManageChannels
      }
    };

    // Struktur awal server (mirip template Friends & Hangout)
    const voiceLoungeCategory = {
      id: 'cat-voice-lounge',
      name: '🔊 VOICE LOUNGE',
      type: ChannelType.GuildCategory
    };
    mockChannelsMap.set(voiceLoungeCategory.id, voiceLoungeCategory);

    const initialChannels = [
      { id: 'ch-chill', name: 'Chill Room', type: ChannelType.GuildVoice, parentId: voiceLoungeCategory.id },
      { id: 'ch-gaming', name: 'Gaming Room', type: ChannelType.GuildVoice, parentId: voiceLoungeCategory.id },
      { id: 'ch-afk', name: 'AFK', type: ChannelType.GuildVoice, parentId: voiceLoungeCategory.id },
      { id: 'ch-sayang', name: "My Sayang's Room", type: ChannelType.GuildVoice, parentId: voiceLoungeCategory.id }
    ];
    for (const ch of initialChannels) {
      mockChannelsMap.set(ch.id, ch);
    }

    mockRolesMap.set('role-everyone', { id: 'role-everyone', name: '@everyone' });
    mockRolesMap.set('role-member', { id: 'role-member', name: 'Member' });
    mockRolesMap.set('role-mod', { id: 'role-mod', name: 'Moderator' });
    mockRolesMap.set('role-admin', { id: 'role-admin', name: 'Administrator' });
    mockRolesMap.set('role-muted', { id: 'role-muted', name: 'Muted' });

    mockGuild = {
      id: 'guild-stage-test',
      name: 'Komunitas Discord Test',
      ownerId: 'owner-user-id',
      features: ['COMMUNITY'], // Default: memenuhi syarat Community Server
      roles: {
        everyone: { id: 'role-everyone' },
        cache: mockRolesMap
      },
      members: {
        me: mockBotMember
      },
      channels: {
        cache: mockChannelsMap,
        create: async (data) => {
          const newId = `ch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          const channelObj = {
            id: newId,
            name: data.name,
            type: data.type,
            parentId: data.parent || null,
            topic: data.topic || null,
            permissionOverwrites: data.permissionOverwrites || []
          };
          createdChannels.push(channelObj);
          mockChannelsMap.set(newId, channelObj);
          return channelObj;
        }
      }
    };
  });

  // Helper untuk membuat mock interaction
  function createMockInteraction(options = {}) {
    let replyPayload = null;
    let isDeferred = false;
    let isReplied = false;
    let isEphemeral = false;

    return {
      guild: options.guild !== undefined ? options.guild : mockGuild,
      user: options.user || { id: 'admin-user-id', tag: 'Admin#0001' },
      member: options.member || {
        id: 'admin-user-id',
        permissions: {
          has: (perm) => perm === PermissionFlagsBits.Administrator
        }
      },
      get deferred() { return isDeferred; },
      get replied() { return isReplied; },
      deferReply: async (deferOpts = {}) => {
        isDeferred = true;
        if (deferOpts?.ephemeral) isEphemeral = true;
        return deferOpts;
      },
      editReply: async (payload) => {
        isReplied = true;
        replyPayload = isEphemeral ? { ...payload, ephemeral: true } : payload;
        return replyPayload;
      },
      reply: async (payload) => {
        isReplied = true;
        if (payload?.ephemeral) isEphemeral = true;
        replyPayload = payload;
        return replyPayload;
      },
      getReply: () => replyPayload
    };
  }

  test('0. Metadata command /stage-setup terdaftar dengan benar (ADMIN & SERVER_BUILDER)', () => {
    assert.equal(stageSetupCmd.accessLevel, AccessLevel.ADMIN);
    assert.equal(stageSetupCmd.category, CommandCategory.SERVER_BUILDER);
    assert.equal(stageSetupCmd.data.name, 'stage-setup');
    assert.equal(stageSetupCmd.data.default_member_permissions, String(PermissionFlagsBits.Administrator));
  });

  test('1. Skenario 1: Kategori STAGE belum tersedia -> Membuat kategori 📢 STAGE bertipe GuildCategory', async () => {
    const interaction = createMockInteraction();
    await stageSetupCmd.execute(interaction);

    const reply = interaction.getReply();
    assert.ok(reply);
    assert.equal(reply.ephemeral, true);

    const createdCategory = createdChannels.find(c => c.type === ChannelType.GuildCategory && c.name.includes('STAGE'));
    assert.ok(createdCategory, 'Kategori 📢 STAGE harus dibuat');
    assert.equal(createdCategory.name, '📢 STAGE');
    assert.equal(createdCategory.type, ChannelType.GuildCategory);

    const embed = reply.embeds[0].data;
    assert.ok(embed.description.includes('Berhasil Dibuat'));
    assert.ok(embed.description.includes('📢 STAGE'));
  });

  test('2. Skenario 2: Kategori STAGE sudah tersedia -> Menggunakan kembali (reused) tanpa membuat duplikat', async () => {
    // Siapkan kategori STAGE yang sudah ada
    const existingCategory = {
      id: 'existing-stage-cat',
      name: '📢 STAGE',
      type: ChannelType.GuildCategory
    };
    mockChannelsMap.set(existingCategory.id, existingCategory);

    const interaction = createMockInteraction();
    await stageSetupCmd.execute(interaction);

    const createdCategories = createdChannels.filter(c => c.type === ChannelType.GuildCategory);
    assert.equal(createdCategories.length, 0, 'Tidak boleh ada kategori baru yang dibuat jika sudah ada');

    const reply = interaction.getReply();
    const embed = reply.embeds[0].data;
    assert.ok(embed.description.includes('Sudah Tersedia (Digunakan Kembali)'));
    assert.ok(embed.description.includes('📢 STAGE'));
  });

  test('3. Skenario 3: Stage Channel Diskusi belum tersedia -> Dibuat bertipe ChannelType.GuildStageVoice', async () => {
    const interaction = createMockInteraction();
    await stageSetupCmd.execute(interaction);

    const createdStage = createdChannels.find(c => c.name === 'Diskusi');
    assert.ok(createdStage, 'Channel Diskusi harus dibuat');
    assert.equal(createdStage.type, ChannelType.GuildStageVoice, 'Harus bertipe ChannelType.GuildStageVoice (13)');
    assert.ok(createdStage.parentId, 'Harus memiliki parentId');

    const stageCat = mockChannelsMap.get(createdStage.parentId);
    assert.ok(stageCat, 'Parent category harus ada');
    assert.equal(stageCat.name, '📢 STAGE');

    const reply = interaction.getReply();
    const embed = reply.embeds[0].data;
    assert.ok(embed.description.includes('GuildStageVoice'));
    assert.ok(embed.description.includes('#Diskusi'));
  });

  test('4. Skenario 4: Stage Channel Diskusi sudah tersedia -> Menggunakan kembali (reused) tanpa membuat duplikat', async () => {
    const stageCat = {
      id: 'existing-stage-cat',
      name: '📢 STAGE',
      type: ChannelType.GuildCategory
    };
    mockChannelsMap.set(stageCat.id, stageCat);

    const existingStage = {
      id: 'existing-diskusi',
      name: 'Diskusi',
      type: ChannelType.GuildStageVoice,
      parentId: stageCat.id
    };
    mockChannelsMap.set(existingStage.id, existingStage);

    const interaction = createMockInteraction();
    await stageSetupCmd.execute(interaction);

    assert.equal(createdChannels.length, 0, 'Tidak boleh ada channel atau kategori baru yang dibuat');

    const reply = interaction.getReply();
    const embed = reply.embeds[0].data;
    assert.ok(embed.description.includes('Sudah Tersedia (Digunakan Kembali)'));
    assert.ok(embed.description.includes('Diskusi'));
  });

  test('5. Skenario 5: Idempotensi: Command dijalankan berulang kali menghasilkan tepat 1 kategori dan 1 Stage Channel', async () => {
    const interaction1 = createMockInteraction();
    await stageSetupCmd.execute(interaction1);

    assert.equal(createdChannels.length, 2, 'Putaran pertama: 1 Kategori + 1 Stage Channel');

    // Putaran kedua pada server yang sama
    const interaction2 = createMockInteraction();
    await stageSetupCmd.execute(interaction2);

    assert.equal(createdChannels.length, 2, 'Putaran kedua: Tidak ada channel tambahan yang dibuat');

    // Hitung total kategori STAGE dan channel Diskusi di mockChannelsMap
    const allStageCats = Array.from(mockChannelsMap.values()).filter(c => c.type === ChannelType.GuildCategory && c.name.includes('STAGE'));
    const allDiskusiChannels = Array.from(mockChannelsMap.values()).filter(c => c.name === 'Diskusi');

    assert.equal(allStageCats.length, 1, 'Hanya boleh ada 1 kategori STAGE');
    assert.equal(allDiskusiChannels.length, 1, 'Hanya boleh ada 1 channel Diskusi');
  });

  test('6. Skenario 6: Channel Diskusi sudah ada tetapi tipenya Voice Channel biasa -> Melaporkan konflik tipe channel', async () => {
    // Simulasi ada channel Diskusi di VOICE LOUNGE bertipe GuildVoice
    const voiceLoungeCat = mockChannelsMap.get('cat-voice-lounge');
    const conflictingVoice = {
      id: 'ch-diskusi-voice',
      name: 'Diskusi',
      type: ChannelType.GuildVoice,
      parentId: voiceLoungeCat.id
    };
    mockChannelsMap.set(conflictingVoice.id, conflictingVoice);

    const interaction = createMockInteraction();
    await stageSetupCmd.execute(interaction);

    const reply = interaction.getReply();
    const embed = reply.embeds[0].data;

    assert.ok(embed.title.includes('Konflik Channel Diskusi'));
    assert.ok(embed.description.includes('Voice Channel biasa'));
    assert.ok(embed.description.includes('VOICE LOUNGE'));

    // Pastikan tidak ada penghapusan atau penggantian otomatis
    assert.equal(mockChannelsMap.has('ch-diskusi-voice'), true, 'Channel lama tidak boleh dihapus');
    assert.equal(mockChannelsMap.get('ch-diskusi-voice').type, ChannelType.GuildVoice, 'Tipe channel lama tidak boleh diubah');
  });

  test('7. Skenario 7: Kategori STAGE sudah ada tetapi resource mengalami konflik (bukan GuildCategory)', async () => {
    // Misalnya channel teks bernama "stage" sudah ada
    const textStage = {
      id: 'ch-stage-text',
      name: 'stage',
      type: ChannelType.GuildText
    };
    mockChannelsMap.set(textStage.id, textStage);

    const interaction = createMockInteraction();
    await stageSetupCmd.execute(interaction);

    const reply = interaction.getReply();
    const embed = reply.embeds[0].data;

    assert.ok(embed.title.includes('Konflik Tipe Resource Kategori'));
    assert.ok(embed.description.includes('Text Channel'));
    assert.equal(createdChannels.length, 0, 'Tidak boleh membuat channel baru saat konflik');
  });

  test('8. Skenario 8: Server belum mengaktifkan Community -> Menghentikan proses dan TIDAK diam-diam fallback ke Voice', async () => {
    mockGuild.features = []; // Tidak ada fitur COMMUNITY

    const interaction = createMockInteraction();
    await stageSetupCmd.execute(interaction);

    const reply = interaction.getReply();
    const embed = reply.embeds[0].data;

    assert.ok(embed.title.includes('Community Server Belum Terpenuhi'));
    assert.ok(embed.description.includes('Enable Community'));
    assert.ok(embed.description.includes('menggantinya secara diam-diam dengan Voice Channel biasa'));

    // Pastikan tidak ada channel yang dibuat
    assert.equal(createdChannels.length, 0);
  });

  test('9. Skenario 9: Bot tidak memiliki permission Manage Channels -> Ditolak dengan pesan jelas', async () => {
    mockBotMember.permissions.has = () => false; // Cabut izin bot

    const interaction = createMockInteraction();
    await stageSetupCmd.execute(interaction);

    const reply = interaction.getReply();
    const embed = reply.embeds[0].data;

    assert.ok(embed.title.includes('Izin Bot Tidak Mencukupi'));
    assert.ok(embed.description.includes('Manage Channels'));
    assert.equal(createdChannels.length, 0);
  });

  test('10. Skenario 10: Pengguna bukan Administrator -> Ditolak oleh RBAC', async () => {
    const regularMemberInteraction = createMockInteraction({
      user: { id: 'regular-user', tag: 'Member#0001' },
      member: {
        id: 'regular-user',
        permissions: {
          has: () => false // Bukan administrator
        }
      }
    });

    await stageSetupCmd.execute(regularMemberInteraction);

    const reply = regularMemberInteraction.getReply();
    const embed = reply.embeds[0].data;

    assert.ok(embed.title.includes('Akses Ditolak'));
    assert.ok(embed.description.includes('Administrator') || embed.description.includes('Pemilik Server'));
    assert.equal(createdChannels.length, 0);
  });

  test('11. Skenario 11: Kegagalan teknis pembuatan kategori -> Ditangani dengan aman', async () => {
    mockGuild.channels.create = async () => {
      throw new Error('Simulasi Discord API Error 50035 (Invalid Form Body)');
    };

    const interaction = createMockInteraction();
    await stageSetupCmd.execute(interaction);

    const reply = interaction.getReply();
    const embed = reply.embeds[0].data;

    assert.ok(embed.title.includes('Gagal Membuat Kategori STAGE'));
    assert.ok(embed.description.includes('Simulasi Discord API Error 50035'));
  });

  test('12. Skenario 12: Kegagalan teknis pembuatan Stage Channel -> Ditangani dengan aman', async () => {
    let callCount = 0;
    mockGuild.channels.create = async (data) => {
      callCount++;
      if (callCount === 1) {
        // Kategori berhasil
        return { id: 'cat-stage-new', name: data.name, type: data.type };
      }
      // Pembuatan stage channel gagal
      throw new Error('Simulasi Discord API Error 40060 (Stage channel creation rate limited)');
    };

    const interaction = createMockInteraction();
    await stageSetupCmd.execute(interaction);

    const reply = interaction.getReply();
    const embed = reply.embeds[0].data;

    assert.ok(embed.title.includes('Gagal Membuat Stage Channel Diskusi'));
    assert.ok(embed.description.includes('Simulasi Discord API Error 40060'));
  });

  test('13. Skenario 13: Memastikan kategori VOICE LOUNGE dan channel voice lama tidak diubah atau dihapus', async () => {
    const interaction = createMockInteraction();
    await stageSetupCmd.execute(interaction);

    // Periksa kategori VOICE LOUNGE
    const voiceLoungeCat = mockChannelsMap.get('cat-voice-lounge');
    assert.ok(voiceLoungeCat, 'Kategori VOICE LOUNGE harus tetap ada');
    assert.equal(voiceLoungeCat.name, '🔊 VOICE LOUNGE');
    assert.equal(voiceLoungeCat.type, ChannelType.GuildCategory);

    // Periksa channel-channel lama di VOICE LOUNGE
    const expectedOldChannels = [
      { id: 'ch-chill', name: 'Chill Room' },
      { id: 'ch-gaming', name: 'Gaming Room' },
      { id: 'ch-afk', name: 'AFK' },
      { id: 'ch-sayang', name: "My Sayang's Room" }
    ];

    for (const old of expectedOldChannels) {
      const ch = mockChannelsMap.get(old.id);
      assert.ok(ch, `Channel lama ${old.name} harus tetap ada`);
      assert.equal(ch.name, old.name, `Nama channel ${old.name} tidak boleh diubah`);
      assert.equal(ch.type, ChannelType.GuildVoice, `Tipe channel ${old.name} harus tetap GuildVoice`);
      assert.equal(ch.parentId, 'cat-voice-lounge', `Parent category ${old.name} harus tetap VOICE LOUNGE`);
    }

    // Pastikan channel Diskusi TIDAK berada di VOICE LOUNGE
    const diskusi = createdChannels.find(c => c.name === 'Diskusi');
    assert.ok(diskusi);
    assert.notEqual(diskusi.parentId, 'cat-voice-lounge', 'Channel Diskusi TIDAK boleh dimasukkan ke VOICE LOUNGE');
  });

  test('14. Validasi Permission Overwrites Stage Channel: Audience (@everyone, Member) Speak Denied, RequestToSpeak Allowed', () => {
    const me = { id: 'bot-123' };
    const roles = {
      member: { id: 'role-member' },
      moderator: { id: 'role-mod' },
      admin: { id: 'role-admin' },
      muted: { id: 'role-muted' }
    };

    const overwrites = stageSetupCmd.buildStageOverwrites(mockGuild, me, roles);

    // 1. @everyone: ViewChannel allow, Connect allow, RequestToSpeak allow, Speak deny
    const everyoneOw = overwrites.find(o => o.id === 'role-everyone');
    assert.ok(everyoneOw);
    assert.ok(everyoneOw.allow.includes(PermissionFlagsBits.ViewChannel));
    assert.ok(everyoneOw.allow.includes(PermissionFlagsBits.Connect));
    assert.ok(everyoneOw.allow.includes(PermissionFlagsBits.RequestToSpeak));
    assert.ok(everyoneOw.deny.includes(PermissionFlagsBits.Speak), '@everyone DILARANG Speak bebas');

    // 2. Member: ViewChannel allow, Connect allow, RequestToSpeak allow, Speak deny
    const memberOw = overwrites.find(o => o.id === 'role-member');
    assert.ok(memberOw);
    assert.ok(memberOw.allow.includes(PermissionFlagsBits.RequestToSpeak));
    assert.ok(memberOw.deny.includes(PermissionFlagsBits.Speak), 'Member DILARANG Speak bebas tanpa izin');

    // 3. Moderator: Speak allow, MuteMembers allow, MoveMembers allow, ManageChannels allow
    const modOw = overwrites.find(o => o.id === 'role-mod');
    assert.ok(modOw);
    assert.ok(modOw.allow.includes(PermissionFlagsBits.Speak));
    assert.ok(modOw.allow.includes(PermissionFlagsBits.MuteMembers));
    assert.ok(modOw.allow.includes(PermissionFlagsBits.MoveMembers));
    assert.ok(modOw.allow.includes(PermissionFlagsBits.ManageChannels));

    // 4. Muted: Speak deny, RequestToSpeak deny
    const mutedOw = overwrites.find(o => o.id === 'role-muted');
    assert.ok(mutedOw);
    assert.ok(mutedOw.deny.includes(PermissionFlagsBits.Speak));
    assert.ok(mutedOw.deny.includes(PermissionFlagsBits.RequestToSpeak));
  });

  test('15. getChannelTypeName mengembalikan deskripsi tepat untuk setiap ChannelType', () => {
    assert.equal(stageSetupCmd.getChannelTypeName(ChannelType.GuildStageVoice), 'Stage Channel (GuildStageVoice)');
    assert.equal(stageSetupCmd.getChannelTypeName(ChannelType.GuildVoice), 'Voice Channel biasa (GuildVoice)');
    assert.equal(stageSetupCmd.getChannelTypeName(ChannelType.GuildCategory), 'Kategori (GuildCategory)');
    assert.equal(stageSetupCmd.getChannelTypeName(ChannelType.GuildText), 'Text Channel (GuildText)');
    assert.ok(stageSetupCmd.getChannelTypeName(999).includes('999'));
  });

  test('16. Acknowledgement Life Cycle: Memastikan deferReply({ ephemeral: true }) dipanggil lebih dulu dan respon menggunakan editReply', async () => {
    let deferCalled = false;
    let deferOptions = null;
    let editReplyCalled = false;
    let replyAfterDeferCalled = false;

    const testInteraction = {
      guild: mockGuild,
      user: { id: 'admin-user-id', tag: 'Admin#0001' },
      member: {
        id: 'admin-user-id',
        permissions: {
          has: (perm) => perm === PermissionFlagsBits.Administrator
        }
      },
      deferred: false,
      replied: false,
      deferReply: async (opts) => {
        deferCalled = true;
        deferOptions = opts;
        testInteraction.deferred = true;
      },
      editReply: async (payload) => {
        if (!deferCalled) {
          throw new Error('editReply dipanggil sebelum deferReply!');
        }
        editReplyCalled = true;
        testInteraction.replied = true;
        return payload;
      },
      reply: async () => {
        if (deferCalled) {
          replyAfterDeferCalled = true;
          throw new Error('reply() tidak boleh dipanggil setelah deferReply!');
        }
      }
    };

    await stageSetupCmd.execute(testInteraction);

    assert.equal(deferCalled, true, 'deferReply harus dipanggil');
    assert.equal(deferOptions?.ephemeral, true, 'deferReply harus ephemeral');
    assert.equal(editReplyCalled, true, 'editReply harus digunakan untuk menyampaikan hasil');
    assert.equal(replyAfterDeferCalled, false, 'reply() tidak boleh dipanggil setelah deferReply');
  });

  test('17. Kegagalan logging staf (logStaffActivity) tidak menggagalkan command atau mengirim respons kedua', async () => {
    const modLogService = require('../src/services/modLogService');
    const originalLogStaffActivity = modLogService.logStaffActivity;

    try {
      // Simulasikan kegagalan logStaffActivity
      modLogService.logStaffActivity = async () => {
        throw new Error('Simulasi Discord API Error pada logging staf');
      };

      const interaction = createMockInteraction();
      await stageSetupCmd.execute(interaction);

      const reply = interaction.getReply();
      assert.ok(reply, 'Command harus tetap sukses merespons meskipun log staf gagal');
      assert.ok(reply.embeds[0].data.title.includes('Selesai'));
    } finally {
      modLogService.logStaffActivity = originalLogStaffActivity;
    }
  });

  test('18. Central Error Handler (interactionCreate): Merespons dengan editReply jika deferred, followUp jika replied, dan abaikan jika 10062', async () => {
    const interactionCreate = require('../src/events/interactionCreate');

    // Case A: Deferred -> editReply
    let editReplyCalled = false;
    const deferredInteraction = {
      isChatInputCommand: () => true,
      isButton: () => false,
      isAutocomplete: () => false,
      commandName: 'error-cmd-1',
      guild: mockGuild,
      user: { id: 'admin-id', tag: 'Admin#0001' },
      member: { id: 'admin-id', permissions: { has: () => true } },
      client: {
        commands: new Map([
          ['error-cmd-1', {
            data: { name: 'error-cmd-1' },
            accessLevel: AccessLevel.MEMBER,
            execute: async () => { throw new Error('Crash disengaja'); }
          }]
        ])
      },
      deferred: true,
      replied: false,
      editReply: async () => { editReplyCalled = true; }
    };
    await interactionCreate.execute(deferredInteraction);
    assert.equal(editReplyCalled, true, 'Error handler harus membalas via editReply jika interaksi sudah deferred');

    // Case B: Replied -> followUp
    let followUpCalled = false;
    const repliedInteraction = {
      isChatInputCommand: () => true,
      isButton: () => false,
      isAutocomplete: () => false,
      commandName: 'error-cmd-2',
      guild: mockGuild,
      user: { id: 'admin-id', tag: 'Admin#0001' },
      member: { id: 'admin-id', permissions: { has: () => true } },
      client: {
        commands: new Map([
          ['error-cmd-2', {
            data: { name: 'error-cmd-2' },
            accessLevel: AccessLevel.MEMBER,
            execute: async () => { throw new Error('Crash kedua'); }
          }]
        ])
      },
      deferred: true,
      replied: true,
      followUp: async () => { followUpCalled = true; }
    };
    await interactionCreate.execute(repliedInteraction);
    assert.equal(followUpCalled, true, 'Error handler harus membalas via followUp jika interaksi sudah replied');

    // Case C: Error adalah 10062 Unknown Interaction -> tidak mengirim balasan lagi
    let attemptedReplyOn10062 = false;
    const expiredInteraction = {
      isChatInputCommand: () => true,
      isButton: () => false,
      isAutocomplete: () => false,
      commandName: 'error-cmd-3',
      guild: mockGuild,
      user: { id: 'admin-id', tag: 'Admin#0001' },
      member: { id: 'admin-id', permissions: { has: () => true } },
      client: {
        commands: new Map([
          ['error-cmd-3', {
            data: { name: 'error-cmd-3' },
            accessLevel: AccessLevel.MEMBER,
            execute: async () => {
              const err = new Error('Unknown interaction');
              err.code = 10062;
              throw err;
            }
          }]
        ])
      },
      deferred: false,
      replied: false,
      reply: async () => { attemptedReplyOn10062 = true; }
    };
    await interactionCreate.execute(expiredInteraction);
    assert.equal(attemptedReplyOn10062, false, 'Error handler tidak boleh mencoba reply jika error awal sudah 10062');
  });
});
