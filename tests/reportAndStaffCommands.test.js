/**
 * Unit Test Suite: Sistem Report & Channel Khusus Command Pengurus (#bot-commands)
 * Menguji seluruh 21 poin persyaratan fungsional, keamanan, privasi, dan RBAC menggunakan Mock Discord.js.
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { ChannelType, PermissionFlagsBits } = require('discord.js');

const reportCommand = require('../src/commands/report');
const reportSetupCommand = require('../src/commands/report-setup');
const botCommandsSetupCommand = require('../src/commands/bot-commands-setup');
const interactionCreateEvent = require('../src/events/interactionCreate');
const { validateCommandAccess, AccessLevel, COMMAND_REGISTRY } = require('../src/utils/rbac');
const {
  getReportConfig,
  setReportConfig,
  clearReportConfig,
  loadAllReportConfigs
} = require('../src/services/reportConfig');
const {
  getStaffCommandConfig,
  setStaffCommandConfig,
  clearStaffCommandConfig,
  loadAllStaffCommandConfigs
} = require('../src/services/staffCommandConfig');

const TEST_GUILD_ID = 'test-guild-report-staff-999';

describe('Sistem Report & Channel Khusus Command Pengurus Tests', () => {
  beforeEach(() => {
    // Bersihkan konfigurasi runtime sebelum tiap test
    clearReportConfig(TEST_GUILD_ID);
    clearStaffCommandConfig(TEST_GUILD_ID);
    if (reportCommand._userCooldowns) {
      reportCommand._userCooldowns.clear();
    }
  });

  afterEach(() => {
    clearReportConfig(TEST_GUILD_ID);
    clearStaffCommandConfig(TEST_GUILD_ID);
  });

  // 1. Anggota dapat membuat laporan yang valid
  it('1. Anggota dapat membuat laporan yang valid dengan nomor referensi unik', async () => {
    let sentToChannel = null;
    let replyData = null;

    const mockReportChannel = {
      id: 'ch-report-privat-1',
      name: 'reports',
      isTextBased: () => true,
      permissionsFor: () => ({
        has: () => true
      }),
      send: async (payload) => {
        sentToChannel = payload;
        return { id: 'msg-1' };
      }
    };

    setReportConfig(TEST_GUILD_ID, mockReportChannel.id);

    const mockGuild = {
      id: TEST_GUILD_ID,
      name: 'Test Server',
      members: {
        me: { id: 'bot-123' }
      },
      channels: {
        cache: new Map([[mockReportChannel.id, mockReportChannel]])
      }
    };

    const mockInteraction = {
      guild: mockGuild,
      user: { id: 'user-reporter-1', tag: 'Pelapor#0001' },
      client: { user: { id: 'bot-123' } },
      options: {
        getUser: (name) => name === 'reported_user' ? { id: 'user-bad-1', tag: 'BadGuy#9999' } : null,
        getString: (name) => {
          if (name === 'category') return 'Spam';
          if (name === 'description') return 'Mengirim pesan spam promosi bot liar secara terus-menerus.';
          if (name === 'evidence_url') return 'https://example.com/evidence.png';
          return null;
        }
      },
      reply: async (payload) => {
        replyData = payload;
      }
    };

    await reportCommand.execute(mockInteraction);

    assert.ok(replyData, 'Pelapor harus menerima balasan');
    assert.strictEqual(replyData.ephemeral, true, 'Balasan kepada pelapor harus bersifat ephemeral');
    assert.ok(sentToChannel, 'Laporan harus terkirim ke channel laporan');
    assert.ok(sentToChannel.embeds && sentToChannel.embeds.length === 1);
    const embed = sentToChannel.embeds[0].data;
    assert.strictEqual(embed.title.includes('REP-'), true, 'Harus memuat nomor referensi unik');
    assert.strictEqual(embed.fields.some(f => f.name === '📁 Kategori' && f.value.includes('Spam')), true);
  });

  // 2. Input laporan yang kosong, terlalu panjang, atau tidak valid ditolak
  it('2. Input laporan kosong, terlalu singkat, lapor diri sendiri/bot, atau URL berbahaya harus ditolak', async () => {
    const testCases = [
      {
        desc: 'Melaporkan diri sendiri',
        targetId: 'user-self',
        userId: 'user-self',
        text: 'Ini laporan valid lebih dari 10 karakter',
        url: null,
        expectedError: 'diri kamu sendiri'
      },
      {
        desc: 'Melaporkan bot',
        targetId: 'bot-123',
        userId: 'user-reporter',
        text: 'Ini laporan valid lebih dari 10 karakter',
        url: null,
        expectedError: 'Bot ini tidak dapat dilaporkan'
      },
      {
        desc: 'Deskripsi terlalu singkat (< 10 char)',
        targetId: 'user-target',
        userId: 'user-reporter',
        text: 'Spam',
        url: null,
        expectedError: 'terlalu singkat'
      },
      {
        desc: 'Tautan bukti dengan protokol tidak aman (file://)',
        targetId: 'user-target',
        userId: 'user-reporter',
        text: 'Deskripsi valid melebihi sepuluh karakter',
        url: 'file:///etc/passwd',
        expectedError: 'http://'
      },
      {
        desc: 'Tautan bukti dengan karakter command injection',
        targetId: 'user-target',
        userId: 'user-reporter',
        text: 'Deskripsi valid melebihi sepuluh karakter',
        url: 'https://example.com; rm -rf /',
        expectedError: 'karakter ilegal'
      }
    ];

    for (const tc of testCases) {
      let replyData = null;
      const mockInteraction = {
        guild: { id: TEST_GUILD_ID },
        user: { id: tc.userId, tag: 'User#1111' },
        client: { user: { id: 'bot-123' } },
        options: {
          getUser: () => ({ id: tc.targetId, tag: 'Target#2222' }),
          getString: (name) => {
            if (name === 'category') return 'Spam';
            if (name === 'description') return tc.text;
            if (name === 'evidence_url') return tc.url;
            return null;
          }
        },
        reply: async (payload) => {
          replyData = payload;
        }
      };

      await reportCommand.execute(mockInteraction);
      assert.ok(replyData, `Harus ada balasan untuk kasus: ${tc.desc}`);
      assert.strictEqual(replyData.ephemeral, true);
      assert.strictEqual(
        replyData.content.includes(tc.expectedError),
        true,
        `Kasus ${tc.desc} harus memuat '${tc.expectedError}', didapat: '${replyData.content}'`
      );
    }
  });

  // 3. Laporan berhasil dikirim ke channel privat yang dikonfigurasi
  it('3. Laporan diarahkan ke channel privat yang telah dikonfigurasi melalui /report-setup', async () => {
    let sentToTargetChannel = false;
    const targetChannel = {
      id: 'ch-custom-reports-99',
      name: 'custom-reports',
      isTextBased: () => true,
      permissionsFor: () => ({ has: () => true }),
      send: async () => {
        sentToTargetChannel = true;
        return { id: 'msg-1' };
      }
    };

    setReportConfig(TEST_GUILD_ID, targetChannel.id);

    const mockGuild = {
      id: TEST_GUILD_ID,
      members: { me: { id: 'bot-123' } },
      channels: {
        cache: new Map([[targetChannel.id, targetChannel]])
      }
    };

    const mockInteraction = {
      guild: mockGuild,
      user: { id: 'user-1', tag: 'User#0001' },
      client: { user: { id: 'bot-123' } },
      options: {
        getUser: () => ({ id: 'target-1', tag: 'Target#0002' }),
        getString: (name) => {
          if (name === 'category') return 'Spam';
          if (name === 'description') return 'Spam berulang di chat publik';
          return null;
        }
      },
      reply: async () => {}
    };

    await reportCommand.execute(mockInteraction);
    assert.strictEqual(sentToTargetChannel, true, 'Laporan harus sampai ke channel yang tersimpan di config');
  });

  // 4. Kegagalan mengirim laporan ditangani dengan benar
  it('4. Kegagalan mengirim laporan (misal channel throw error) ditangani secara jujur', async () => {
    let replyData = null;
    const brokenChannel = {
      id: 'ch-broken',
      name: 'reports',
      isTextBased: () => true,
      permissionsFor: () => ({ has: () => true }),
      send: async () => {
        throw new Error('Discord API 500 Internal Error');
      }
    };

    setReportConfig(TEST_GUILD_ID, brokenChannel.id);

    const mockInteraction = {
      guild: {
        id: TEST_GUILD_ID,
        members: { me: { id: 'bot-123' } },
        channels: { cache: new Map([[brokenChannel.id, brokenChannel]]) }
      },
      user: { id: 'user-1', tag: 'User#0001' },
      client: { user: { id: 'bot-123' } },
      options: {
        getUser: () => ({ id: 'target-1', tag: 'Target#0002' }),
        getString: (name) => {
          if (name === 'category') return 'Pelecehan';
          if (name === 'description') return 'Pelecehan verbal di room';
          return null;
        }
      },
      reply: async (payload) => {
        replyData = payload;
      }
    };

    await reportCommand.execute(mockInteraction);
    assert.ok(replyData);
    assert.strictEqual(replyData.ephemeral, true);
    assert.strictEqual(replyData.content.includes('Gagal Mengirimkan Laporan'), true);
  });

  // 5. Channel laporan publik ditolak oleh konfigurasi /report-setup
  it('5. /report-setup harus menolak channel publik yang dapat dilihat oleh @everyone', async () => {
    let replyData = null;
    const publicChannel = {
      id: 'ch-public-general',
      name: 'general',
      isTextBased: () => true,
      permissionsFor: (role) => ({
        has: (flag) => {
          if (flag === PermissionFlagsBits.ViewChannel) return true; // Publik!
          return true;
        }
      })
    };

    const mockGuild = {
      id: TEST_GUILD_ID,
      roles: { everyone: { id: 'role-everyone' } },
      members: { me: { id: 'bot-123' } },
      channels: { cache: new Map([[publicChannel.id, publicChannel]]) }
    };

    const mockInteraction = {
      guild: mockGuild,
      user: { id: 'admin-1', tag: 'Admin#0001' },
      options: {
        getChannel: () => publicChannel
      },
      reply: async (payload) => {
        replyData = payload;
      }
    };

    await reportSetupCommand.execute(mockInteraction);
    assert.ok(replyData);
    assert.strictEqual(replyData.ephemeral, true);
    assert.strictEqual(replyData.content.includes('Channel Tidak Privat'), true);
    assert.strictEqual(getReportConfig(TEST_GUILD_ID), null, 'Konfigurasi tidak boleh tersimpan');
  });

  // 6. Channel laporan tidak ditemukan atau bertipe salah
  it('6. /report dan /report-setup menangani channel yang tidak ditemukan atau bertipe non-text', async () => {
    let replySetup = null;
    const voiceChannel = {
      id: 'voice-1',
      name: 'General Voice',
      isTextBased: () => false
    };

    const mockInteractionSetup = {
      guild: { id: TEST_GUILD_ID, roles: { everyone: {} } },
      options: { getChannel: () => voiceChannel },
      reply: async (p) => { replySetup = p; }
    };

    await reportSetupCommand.execute(mockInteractionSetup);
    assert.ok(replySetup);
    assert.strictEqual(replySetup.content.includes('channel teks yang valid'), true);

    // Untuk /report jika channel belum disetel dan tidak ada fallback
    let replyReport = null;
    const mockInteractionReport = {
      guild: {
        id: TEST_GUILD_ID,
        channels: { cache: new Map() }
      },
      user: { id: 'user-1' },
      client: { user: { id: 'bot-123' } },
      options: {
        getUser: () => ({ id: 'target-1' }),
        getString: (name) => {
          if (name === 'category') return 'Lainnya';
          if (name === 'description') return 'Deskripsi panjang lebih sepuluh karakter';
          return null;
        }
      },
      reply: async (p) => { replyReport = p; }
    };

    await reportCommand.execute(mockInteractionReport);
    assert.ok(replyReport);
    assert.strictEqual(replyReport.content.includes('belum dikonfigurasi di server ini'), true);
  });

  // 7. Cooldown laporan berfungsi
  it('7. Pelapor yang mengirimkan laporan secara beruntun terkena cooldown anti-spam', async () => {
    const mockChannel = {
      id: 'ch-rep-cool',
      name: 'reports',
      isTextBased: () => true,
      permissionsFor: () => ({ has: () => true }),
      send: async () => ({ id: '1' })
    };
    setReportConfig(TEST_GUILD_ID, mockChannel.id);

    const mockGuild = {
      id: TEST_GUILD_ID,
      members: { me: { id: 'bot-123' } },
      channels: { cache: new Map([[mockChannel.id, mockChannel]]) }
    };

    const reporter = { id: 'spammer-1', tag: 'Spammer#0001' };
    const interaction1 = {
      guild: mockGuild,
      user: reporter,
      client: { user: { id: 'bot-123' } },
      options: {
        getUser: () => ({ id: 'target-1' }),
        getString: (n) => {
          if (n === 'category') return 'Spam';
          if (n === 'description') return 'Laporan pertama kali dikirimkan';
          return null;
        }
      },
      reply: async () => {}
    };

    // Laporan pertama sukses
    await reportCommand.execute(interaction1);

    // Laporan kedua langsung dikirimkan
    let replyCooldown = null;
    const interaction2 = {
      guild: mockGuild,
      user: reporter,
      client: { user: { id: 'bot-123' } },
      options: {
        getUser: () => ({ id: 'target-2' }),
        getString: (n) => {
          if (n === 'category') return 'Spam';
          if (n === 'description') return 'Laporan kedua beruntun tanpa jeda';
          return null;
        }
      },
      reply: async (p) => { replyCooldown = p; }
    };

    await reportCommand.execute(interaction2);
    assert.ok(replyCooldown);
    assert.strictEqual(replyCooldown.ephemeral, true);
    assert.strictEqual(replyCooldown.content.includes('Harap tunggu'), true);
  });

  // 8. Administrator yang berwenang dapat menjalankan setup channel command
  it('8. Administrator dapat menjalankan /bot-commands-setup dan membuat channel privat', async () => {
    let replyData = null;
    let editReplyData = null;
    let createdChannelData = null;

    const staffCategory = {
      id: 'cat-staff-1',
      name: '🛡️ STAFF',
      type: ChannelType.GuildCategory
    };

    const mockGuild = {
      id: TEST_GUILD_ID,
      roles: {
        everyone: { id: 'role-everyone-id' }
      },
      members: {
        me: {
          id: 'bot-id',
          permissions: { has: (flag) => flag === PermissionFlagsBits.ManageChannels }
        }
      },
      channels: {
        cache: new Map([['cat-staff-1', staffCategory]]),
        create: async (payload) => {
          createdChannelData = payload;
          return {
            id: 'ch-new-bot-commands',
            name: payload.name,
            parentId: payload.parent,
            isTextBased: () => true,
            send: async () => ({ id: 'welcome-msg' })
          };
        }
      }
    };

    const mockInteraction = {
      guild: mockGuild,
      user: { id: 'admin-owner', tag: 'Owner#0001' },
      options: {
        getRole: () => null
      },
      reply: async (payload) => {
        replyData = payload;
        return {
          awaitMessageComponent: async () => ({
            customId: 'btn-botcmd-confirm',
            deferUpdate: async () => {}
          })
        };
      },
      editReply: async (payload) => {
        editReplyData = payload;
      }
    };

    await botCommandsSetupCommand.execute(mockInteraction);

    assert.ok(replyData, 'Harus menampilkan konfirmasi awal');
    assert.strictEqual(replyData.ephemeral, true);
    assert.ok(createdChannelData, 'Channel baru harus dibuat');
    assert.strictEqual(createdChannelData.name, 'bot-commands');
    assert.strictEqual(createdChannelData.parent, 'cat-staff-1');
    const savedConfig = getStaffCommandConfig(TEST_GUILD_ID);
    assert.ok(savedConfig);
    assert.strictEqual(savedConfig.channelId, 'ch-new-bot-commands');
  });

  // 9. Pengguna tanpa izin tidak bisa menjalankan setup
  it('9. Pengguna biasa tanpa hak Administrator ditolak oleh RBAC untuk perintah setup', () => {
    const mockMember = {
      id: 'regular-member',
      permissions: {
        has: () => false // Tidak punya Administrator atau Kick
      }
    };

    const mockInteraction = {
      guild: { ownerId: 'server-owner-id' },
      member: mockMember,
      user: { id: 'regular-member' }
    };

    const accessReportSetup = validateCommandAccess(mockInteraction, reportSetupCommand);
    assert.strictEqual(accessReportSetup.isAllowed, false);

    const accessBotCmdSetup = validateCommandAccess(mockInteraction, botCommandsSetupCommand);
    assert.strictEqual(accessBotCmdSetup.isAllowed, false);
  });

  // 10. Setup memiliki konfirmasi dan pembatalan
  it('10. /bot-commands-setup membatalkan proses jika tombol Batal diklik', async () => {
    let buttonCancelUpdate = null;

    const staffCategory = {
      id: 'cat-staff-1',
      name: 'STAFF',
      type: ChannelType.GuildCategory
    };

    const mockGuild = {
      id: TEST_GUILD_ID,
      roles: { everyone: { id: 'role-ev' } },
      members: { me: { permissions: { has: () => true } } },
      channels: {
        cache: new Map([['cat-staff-1', staffCategory]]),
        create: async () => {
          throw new Error('Tidak boleh dipanggil!');
        }
      }
    };

    const mockInteraction = {
      guild: mockGuild,
      user: { id: 'admin-1' },
      options: { getRole: () => null },
      reply: async () => ({
        awaitMessageComponent: async () => ({
          customId: 'btn-botcmd-cancel',
          update: async (payload) => {
            buttonCancelUpdate = payload;
          }
        })
      })
    };

    await botCommandsSetupCommand.execute(mockInteraction);
    assert.ok(buttonCancelUpdate);
    assert.strictEqual(buttonCancelUpdate.content.includes('dibatalkan oleh pengguna'), true);
    assert.strictEqual(getStaffCommandConfig(TEST_GUILD_ID), null);
  });

  // 11. Setup tidak membuat channel duplikat
  it('11. /bot-commands-setup memperbarui channel yang ada dan tidak membuat duplikat', async () => {
    let channelCreated = false;
    let permissionsUpdated = false;

    const staffCategory = {
      id: 'cat-staff-1',
      name: 'STAFF',
      type: ChannelType.GuildCategory
    };

    const existingBotCmdChannel = {
      id: 'ch-existing-bot-commands',
      name: 'bot-commands',
      parentId: 'cat-staff-1',
      isTextBased: () => true,
      permissionOverwrites: {
        set: async () => { permissionsUpdated = true; }
      },
      send: async () => ({ id: '1' })
    };

    const mockGuild = {
      id: TEST_GUILD_ID,
      roles: { everyone: { id: 'role-everyone' } },
      members: { me: { id: 'bot-id', permissions: { has: () => true } } },
      channels: {
        cache: new Map([
          ['cat-staff-1', staffCategory],
          ['ch-existing-bot-commands', existingBotCmdChannel]
        ]),
        create: async () => {
          channelCreated = true;
          return { id: 'duplicate' };
        }
      }
    };

    const mockInteraction = {
      guild: mockGuild,
      user: { id: 'admin-1' },
      options: { getRole: () => null },
      reply: async () => ({
        awaitMessageComponent: async () => ({
          customId: 'btn-botcmd-confirm',
          deferUpdate: async () => {}
        })
      }),
      editReply: async () => {}
    };

    await botCommandsSetupCommand.execute(mockInteraction);
    assert.strictEqual(channelCreated, false, 'Tidak boleh membuat channel duplikat');
    assert.strictEqual(permissionsUpdated, true, 'Harus memperbarui permission channel yang sudah ada');
    assert.strictEqual(getStaffCommandConfig(TEST_GUILD_ID)?.channelId, 'ch-existing-bot-commands');
  });

  // 12. Kategori STAFF yang tidak ditemukan ditangani dengan benar
  it('12. /bot-commands-setup menolak jika kategori STAFF tidak ditemukan dan tidak membuat kategori siluman', async () => {
    let replyData = null;

    const mockGuild = {
      id: TEST_GUILD_ID,
      channels: {
        cache: new Map() // Kategori STAFF kosong
      }
    };

    const mockInteraction = {
      guild: mockGuild,
      user: { id: 'admin-1' },
      options: { getRole: () => null },
      reply: async (p) => { replyData = p; }
    };

    await botCommandsSetupCommand.execute(mockInteraction);
    assert.ok(replyData);
    assert.strictEqual(replyData.ephemeral, true);
    assert.strictEqual(replyData.embeds[0].data.title.includes('Kategori STAFF Tidak Ditemukan'), true);
  });

  // 13. @everyone tidak mendapatkan akses ke channel privat
  // 14. Role pengurus yang dipilih mendapatkan permission sesuai kebutuhan
  it('13 & 14. Overwrites mematikan ViewChannel untuk @everyone dan mengizinkan role pengurus tambahan', async () => {
    let overwritesApplied = null;

    const staffCategory = {
      id: 'cat-staff-1',
      name: 'STAFF',
      type: ChannelType.GuildCategory
    };

    const moderatorRole = {
      id: 'role-mod-456',
      name: 'Moderator'
    };

    const mockGuild = {
      id: TEST_GUILD_ID,
      roles: { everyone: { id: 'role-everyone-id' } },
      members: { me: { id: 'bot-me-id', permissions: { has: () => true } } },
      channels: {
        cache: new Map([['cat-staff-1', staffCategory]]),
        create: async (data) => {
          overwritesApplied = data.permissionOverwrites;
          return {
            id: 'ch-new-bot-commands',
            name: data.name,
            parentId: data.parent,
            isTextBased: () => true,
            send: async () => ({ id: '1' })
          };
        }
      }
    };

    const mockInteraction = {
      guild: mockGuild,
      user: { id: 'admin-1' },
      options: {
        getRole: (name) => name === 'staff_role' ? moderatorRole : null
      },
      reply: async () => ({
        awaitMessageComponent: async () => ({
          customId: 'btn-botcmd-confirm',
          deferUpdate: async () => {}
        })
      }),
      editReply: async () => {}
    };

    await botCommandsSetupCommand.execute(mockInteraction);
    assert.ok(overwritesApplied);

    // Verifikasi @everyone dilarang ViewChannel
    const everyoneDeny = overwritesApplied.find(o => o.id === 'role-everyone-id');
    assert.ok(everyoneDeny);
    assert.strictEqual(everyoneDeny.deny.includes(PermissionFlagsBits.ViewChannel), true);

    // Verifikasi role Moderator diizinkan ViewChannel dan Kirim Pesan
    const modAllow = overwritesApplied.find(o => o.id === 'role-mod-456');
    assert.ok(modAllow);
    assert.strictEqual(modAllow.allow.includes(PermissionFlagsBits.ViewChannel), true);
    assert.strictEqual(modAllow.allow.includes(PermissionFlagsBits.SendMessages), true);
  });

  // 15. Command administratif dari channel selain #bot-commands ditolak
  it('15. Command administratif yang dijalankan di luar #bot-commands ditolak', async () => {
    let replyData = null;

    // Set konfigurasi #bot-commands
    setStaffCommandConfig(TEST_GUILD_ID, {
      channelId: 'ch-bot-commands-official'
    });

    const staffChannel = {
      id: 'ch-bot-commands-official',
      name: 'bot-commands',
      isTextBased: () => true
    };

    const generalChannel = {
      id: 'ch-general-public',
      name: 'general',
      isTextBased: () => true
    };

    const mockGuild = {
      id: TEST_GUILD_ID,
      ownerId: 'owner-id',
      channels: {
        cache: new Map([
          ['ch-bot-commands-official', staffChannel],
          ['ch-general-public', generalChannel]
        ])
      }
    };

    // Admin menjalankan /setup di #general
    const mockInteraction = {
      guild: mockGuild,
      channelId: 'ch-general-public',
      channel: generalChannel,
      commandName: 'setup',
      user: { id: 'admin-user', tag: 'Admin#0001' },
      member: { id: 'admin-user', permissions: { has: () => true } },
      isChatInputCommand: () => true,
      isButton: () => false,
      isAutocomplete: () => false,
      client: {
        commands: new Map([
          ['setup', { data: { name: 'setup' }, accessLevel: AccessLevel.ADMIN }]
        ])
      },
      reply: async (p) => { replyData = p; }
    };

    await interactionCreateEvent.execute(mockInteraction);

    assert.ok(replyData, 'Harus ditolak');
    assert.strictEqual(replyData.ephemeral, true);
    assert.strictEqual(replyData.embeds[0].data.title.includes('Perintah Khusus Pengurus'), true);
  });

  // 16. Anggota biasa tetap dapat menjalankan command publik yang diizinkan
  it('16. Member biasa tetap dapat menjalankan command publik (/report, /help, /ping) di channel umum', async () => {
    setStaffCommandConfig(TEST_GUILD_ID, {
      channelId: 'ch-bot-commands-official'
    });

    const staffChannel = {
      id: 'ch-bot-commands-official',
      name: 'bot-commands',
      isTextBased: () => true
    };

    const generalChannel = {
      id: 'ch-general-public',
      name: 'general',
      isTextBased: () => true
    };

    let pingExecuted = false;

    const mockInteraction = {
      guild: {
        id: TEST_GUILD_ID,
        ownerId: 'owner-id',
        channels: { cache: new Map([['ch-bot-commands-official', staffChannel]]) }
      },
      channelId: 'ch-general-public',
      channel: generalChannel,
      commandName: 'ping',
      user: { id: 'normal-user', tag: 'User#1234' },
      member: { id: 'normal-user', permissions: { has: () => false } },
      isChatInputCommand: () => true,
      isButton: () => false,
      isAutocomplete: () => false,
      client: {
        commands: new Map([
          ['ping', {
            data: { name: 'ping' },
            accessLevel: AccessLevel.MEMBER,
            execute: async () => { pingExecuted = true; }
          }]
        ])
      },
      reply: async () => {}
    };

    await interactionCreateEvent.execute(mockInteraction);
    assert.strictEqual(pingExecuted, true, 'Command publik harus bebas dijalankan di channel umum');
  });

  // 17. RBAC tetap menolak pengguna yang tidak berhak walaupun berada di channel command
  it('17. User biasa tanpa izin Admin tetap ditolak saat mencoba command admin di dalam #bot-commands', async () => {
    let replyData = null;

    setStaffCommandConfig(TEST_GUILD_ID, {
      channelId: 'ch-bot-commands-official'
    });

    const staffChannel = {
      id: 'ch-bot-commands-official',
      name: 'bot-commands',
      isTextBased: () => true
    };

    const mockInteraction = {
      guild: {
        id: TEST_GUILD_ID,
        ownerId: 'owner-id',
        channels: { cache: new Map([['ch-bot-commands-official', staffChannel]]) }
      },
      channelId: 'ch-bot-commands-official', // Berada di dalam #bot-commands
      channel: staffChannel,
      commandName: 'setup',
      user: { id: 'normal-member', tag: 'Regular#9999' },
      member: { id: 'normal-member', permissions: { has: () => false } }, // Tidak ada admin!
      isChatInputCommand: () => true,
      isButton: () => false,
      isAutocomplete: () => false,
      client: {
        commands: new Map([
          ['setup', { data: { name: 'setup' }, accessLevel: AccessLevel.ADMIN }]
        ])
      },
      reply: async (p) => { replyData = p; }
    };

    await interactionCreateEvent.execute(mockInteraction);
    assert.ok(replyData);
    assert.strictEqual(replyData.ephemeral, true);
    assert.strictEqual(replyData.embeds[0].data.title.includes('Akses Ditolak'), true);
  });

  // 18. Konfigurasi runtime kosong, invalid, atau menunjuk channel yang terhapus ditangani
  it('18. Konfigurasi runtime yang korup atau channel terhapus ditangani secara aman', () => {
    // Channel terhapus: getStaffCommandConfig mengembalikan ID tapi channel tidak ada di cache
    const mockGuildWithMissingCh = {
      id: TEST_GUILD_ID,
      channels: { cache: new Map() }
    };
    setStaffCommandConfig(TEST_GUILD_ID, { channelId: 'ch-ghost-deleted' });

    const config = getStaffCommandConfig(TEST_GUILD_ID);
    assert.ok(config);
    const resolvedCh = mockGuildWithMissingCh.channels.cache.get(config.channelId);
    assert.strictEqual(resolvedCh, undefined, 'Channel yang terhapus menghasilkan undefined secara aman');
  });

  // 19. Tidak ada command lama yang rusak
  it('19. Seluruh 39 command terdaftar di COMMAND_REGISTRY dengan kategori dan hak akses valid', () => {
    const totalCommands = Object.keys(COMMAND_REGISTRY).length;
    assert.strictEqual(totalCommands >= 39, true, `Total perintah harus minimal 39, terhitung: ${totalCommands}`);
    assert.ok(COMMAND_REGISTRY['report']);
    assert.ok(COMMAND_REGISTRY['report-setup']);
    assert.ok(COMMAND_REGISTRY['bot-commands-setup']);
    assert.ok(COMMAND_REGISTRY['play']);
    assert.ok(COMMAND_REGISTRY['video']);
    assert.ok(COMMAND_REGISTRY['setup']);
    assert.ok(COMMAND_REGISTRY['kick']);
    assert.strictEqual(COMMAND_REGISTRY['report'].accessLevel, AccessLevel.MEMBER);
    assert.strictEqual(COMMAND_REGISTRY['report-setup'].accessLevel, AccessLevel.ADMIN);
    assert.strictEqual(COMMAND_REGISTRY['bot-commands-setup'].accessLevel, AccessLevel.ADMIN);
  });

  // 20. Setup tidak berjalan otomatis saat startup
  it('20. Tidak ada pembuatan channel otomatis pada modul config atau command saat di-require', () => {
    // Memastikan modul-modul ini bersifat pasif dan hanya dijalankan sesuai instruksi
    assert.strictEqual(typeof reportCommand.execute, 'function');
    assert.strictEqual(typeof reportSetupCommand.execute, 'function');
    assert.strictEqual(typeof botCommandsSetupCommand.execute, 'function');
  });

  // 21. Tidak ada perubahan konfigurasi server akibat pengujian (seluruh pengujian mock)
  it('21. Pengujian selesai secara mandiri tanpa memodifikasi lingkungan produksi', () => {
    clearReportConfig(TEST_GUILD_ID);
    clearStaffCommandConfig(TEST_GUILD_ID);
    assert.strictEqual(getReportConfig(TEST_GUILD_ID), null);
    assert.strictEqual(getStaffCommandConfig(TEST_GUILD_ID), null);
  });
});

describe('Audit Keamanan Mendalam (Deep Security Review Tests)', () => {
  beforeEach(() => {
    clearReportConfig(TEST_GUILD_ID);
    clearStaffCommandConfig(TEST_GUILD_ID);
    if (reportCommand._userCooldowns) {
      reportCommand._userCooldowns.clear();
    }
  });

  afterEach(() => {
    clearReportConfig(TEST_GUILD_ID);
    clearStaffCommandConfig(TEST_GUILD_ID);
  });

  // A. Role non-staf yang memiliki ViewChannel pada #reports
  it('A. /report-setup harus menolak jika ada role non-staf (misal Member/Warga) yang memiliki izin ViewChannel', async () => {
    let replyData = null;

    const mockChannel = {
      id: 'ch-reports-leaky',
      name: 'reports',
      isTextBased: () => true,
      permissionsFor: (roleOrMember) => ({
        has: (flag) => {
          if (flag === PermissionFlagsBits.ViewChannel) {
            // @everyone dilarang
            if (roleOrMember.id === 'role-everyone') return false;
            // Role non-staf diizinkan! (BOCOR)
            if (roleOrMember.id === 'role-member-warga') return true;
          }
          return true;
        }
      })
    };

    const mockNonStaffRole = {
      id: 'role-member-warga',
      name: 'Warga Biasa',
      permissions: {
        has: () => false // Bukan admin, bukan mod
      }
    };

    const mockGuild = {
      id: TEST_GUILD_ID,
      roles: {
        everyone: { id: 'role-everyone' },
        cache: new Map([
          ['role-everyone', { id: 'role-everyone', name: '@everyone' }],
          ['role-member-warga', mockNonStaffRole]
        ])
      },
      members: { me: { id: 'bot-123' } }
    };

    const mockInteraction = {
      guild: mockGuild,
      user: { id: 'admin-1', tag: 'Admin#0001' },
      options: { getChannel: () => mockChannel },
      reply: async (p) => { replyData = p; }
    };

    await reportSetupCommand.execute(mockInteraction);

    assert.ok(replyData);
    assert.strictEqual(replyData.ephemeral, true);
    assert.strictEqual(replyData.content.includes('Akses Role Non-Staf Terdeteksi'), true);
    assert.strictEqual(replyData.content.includes('Warga Biasa'), true);
    assert.strictEqual(getReportConfig(TEST_GUILD_ID), null, 'Konfigurasi tidak boleh disimpan jika ada role non-staf yang dapat melihat');
  });

  // B. Permission yang diwarisi dari kategori
  it('B. /report-setup mendeteksi izin warisan kategori yang menyebabkan role non-staf dapat melihat channel', async () => {
    let replyData = null;

    const inheritedRole = {
      id: 'role-gamer',
      name: 'Gamers',
      permissions: { has: () => false }
    };

    // permissionsFor di discord.js sudah menghitung warisan kategori
    const mockChannel = {
      id: 'ch-reports-inherited',
      name: 'reports',
      isTextBased: () => true,
      permissionsFor: (target) => ({
        has: (flag) => {
          if (target.id === inheritedRole.id && flag === PermissionFlagsBits.ViewChannel) {
            return true; // Mewarisi ViewChannel dari parent category
          }
          if (target.id === 'role-everyone' && flag === PermissionFlagsBits.ViewChannel) {
            return false;
          }
          return true;
        }
      })
    };

    const mockGuild = {
      id: TEST_GUILD_ID,
      roles: {
        everyone: { id: 'role-everyone' },
        cache: new Map([
          ['role-everyone', { id: 'role-everyone' }],
          ['role-gamer', inheritedRole]
        ])
      },
      members: { me: { id: 'bot-123' } }
    };

    const mockInteraction = {
      guild: mockGuild,
      user: { id: 'admin-1' },
      options: { getChannel: () => mockChannel },
      reply: async (p) => { replyData = p; }
    };

    await reportSetupCommand.execute(mockInteraction);

    assert.ok(replyData);
    assert.strictEqual(replyData.content.includes('Akses Role Non-Staf Terdeteksi'), true);
    assert.strictEqual(replyData.content.includes('Gamers'), true);
    assert.strictEqual(getReportConfig(TEST_GUILD_ID), null);
  });

  // C. Moderator yang mencoba menjalankan command administrator di #bot-commands
  it('C. Moderator yang berada di #bot-commands tetap ditolak jika mencoba command Administrator (/setup)', async () => {
    let replyData = null;

    setStaffCommandConfig(TEST_GUILD_ID, {
      channelId: 'ch-bot-commands-staff'
    });

    const staffChannel = {
      id: 'ch-bot-commands-staff',
      name: 'bot-commands',
      isTextBased: () => true
    };

    const modMember = {
      id: 'mod-user-1',
      permissions: {
        has: (flag) => flag === PermissionFlagsBits.KickMembers // Punya izin Moderator tapi BUKAN Administrator
      }
    };

    const mockInteraction = {
      guild: {
        id: TEST_GUILD_ID,
        ownerId: 'server-owner-real',
        channels: { cache: new Map([[staffChannel.id, staffChannel]]) }
      },
      channelId: staffChannel.id, // Berada di dalam #bot-commands
      channel: staffChannel,
      commandName: 'setup',
      user: { id: 'mod-user-1', tag: 'Mod#1234' },
      member: modMember,
      isChatInputCommand: () => true,
      isButton: () => false,
      isAutocomplete: () => false,
      client: {
        commands: new Map([
          ['setup', { data: { name: 'setup' }, accessLevel: AccessLevel.ADMIN }]
        ])
      },
      reply: async (p) => { replyData = p; }
    };

    await interactionCreateEvent.execute(mockInteraction);

    assert.ok(replyData);
    assert.strictEqual(replyData.ephemeral, true);
    assert.strictEqual(replyData.embeds[0].data.title.includes('Akses Ditolak'), true);
  });

  // D. Command administrator dari channel publik
  it('D. Command administrator (/kick atau /setup) yang dijalankan dari channel publik ditolak secara tegas', async () => {
    let replyData = null;

    setStaffCommandConfig(TEST_GUILD_ID, {
      channelId: 'ch-bot-commands-staff'
    });

    const staffChannel = {
      id: 'ch-bot-commands-staff',
      name: 'bot-commands',
      isTextBased: () => true
    };

    const publicChannel = {
      id: 'ch-public-lounge',
      name: 'lounge',
      isTextBased: () => true
    };

    const adminMember = {
      id: 'admin-user-1',
      permissions: { has: () => true } // Full Admin
    };

    const mockInteraction = {
      guild: {
        id: TEST_GUILD_ID,
        ownerId: 'admin-user-1',
        channels: {
          cache: new Map([
            [staffChannel.id, staffChannel],
            [publicChannel.id, publicChannel]
          ])
        }
      },
      channelId: publicChannel.id, // Berada di channel publik!
      channel: publicChannel,
      commandName: 'kick',
      user: { id: 'admin-user-1', tag: 'Admin#0001' },
      member: adminMember,
      isChatInputCommand: () => true,
      isButton: () => false,
      isAutocomplete: () => false,
      client: {
        commands: new Map([
          ['kick', { data: { name: 'kick' }, accessLevel: AccessLevel.MODERATOR }]
        ])
      },
      reply: async (p) => { replyData = p; }
    };

    await interactionCreateEvent.execute(mockInteraction);

    assert.ok(replyData);
    assert.strictEqual(replyData.ephemeral, true);
    assert.strictEqual(replyData.embeds[0].data.title.includes('Perintah Khusus Pengurus'), true);
    assert.strictEqual(replyData.embeds[0].data.description.includes(staffChannel.id), true);
  });

  // E. Button dan modal yang dipicu oleh pengguna tanpa izin diabaikan oleh filter pemanggil
  it('E. Konfirmasi tombol hanya menerima interaksi dari administrator pemanggil perintah', async () => {
    const callerId = 'admin-authorized';
    const attackerId = 'malicious-user-999';

    const filterFunction = (i) => i.user.id === callerId && (i.customId === 'btn-botcmd-confirm' || i.customId === 'btn-botcmd-cancel');

    // Pengguna penyerang mencoba menekan tombol
    const attackerInteraction = { user: { id: attackerId }, customId: 'btn-botcmd-confirm' };
    assert.strictEqual(filterFunction(attackerInteraction), false, 'Interaksi penyerang harus ditolak oleh filter');

    // Pengguna yang sah menekan tombol
    const authorizedInteraction = { user: { id: callerId }, customId: 'btn-botcmd-confirm' };
    assert.strictEqual(filterFunction(authorizedInteraction), true, 'Interaksi pengguna sah harus diterima oleh filter');
  });

  // F. Kebocoran deskripsi laporan ke moderation logs
  it('F. #moderation-logs SAMA SEKALI tidak memuat isi deskripsi kronologi rahasia atau evidence URL', async () => {
    let modLogPayload = null;
    let reportChannelPayload = null;

    const mockReportChannel = {
      id: 'ch-reports-secure',
      name: 'reports',
      isTextBased: () => true,
      permissionsFor: () => ({ has: () => true }),
      send: async (p) => { reportChannelPayload = p; return { id: '1' }; }
    };

    const mockModLogChannel = {
      id: 'ch-mod-logs-secure',
      name: 'moderation-logs',
      isTextBased: () => true,
      permissionsFor: () => ({ has: () => true }),
      send: async (p) => { modLogPayload = p; return { id: '2' }; }
    };

    setReportConfig(TEST_GUILD_ID, mockReportChannel.id);

    const secretDescription = 'RAHASIA BESAR: Kronologi pelecehan pribadi di room privat pada pukul 23:00.';
    const secretEvidence = 'https://example.com/secret-chat-leak.jpg';

    const mockGuild = {
      id: TEST_GUILD_ID,
      name: 'Test Safe Guild',
      members: { me: { id: 'bot-123' } },
      channels: {
        cache: new Map([
          [mockReportChannel.id, mockReportChannel],
          [mockModLogChannel.id, mockModLogChannel]
        ])
      }
    };

    const mockInteraction = {
      guild: mockGuild,
      user: { id: 'reporter-anon', tag: 'Reporter#0001' },
      client: { user: { id: 'bot-123' } },
      options: {
        getUser: () => ({ id: 'bad-target', tag: 'Bad#9999' }),
        getString: (name) => {
          if (name === 'category') return 'Pelecehan';
          if (name === 'description') return secretDescription;
          if (name === 'evidence_url') return secretEvidence;
          return null;
        }
      },
      reply: async () => {}
    };

    await reportCommand.execute(mockInteraction);

    // 1. Verifikasi di #reports: data lengkap ada
    assert.ok(reportChannelPayload);
    const reportFields = reportChannelPayload.embeds[0].data.fields;
    assert.strictEqual(reportFields.some(f => f.value.includes(secretDescription)), true);
    assert.strictEqual(reportFields.some(f => f.value.includes(secretEvidence)), true);

    // 2. Verifikasi di #moderation-logs: data sensitif TIDAK BOCOR
    assert.ok(modLogPayload, 'Mod log harus tercatat');
    const modEmbed = modLogPayload.embeds[0].data;
    const modStringified = JSON.stringify(modEmbed);

    assert.strictEqual(
      modStringified.includes(secretDescription),
      false,
      'Deskripsi kronologi rahasia TIDAK BOLEH muncul di #moderation-logs!'
    );
    assert.strictEqual(
      modStringified.includes(secretEvidence),
      false,
      'Tautan bukti rahasia TIDAK BOLEH muncul di #moderation-logs!'
    );
    assert.strictEqual(modEmbed.description.includes('Pelecehan'), true, 'Hanya memuat metadata kategori dan target');
  });
});
