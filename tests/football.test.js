/**
 * Unit & Integration Tests - Football Info (Persib Bandung & Manchester City)
 * Menguji seluruh aturan bisnis pengingat (Persib hari H pukul 07.00, Man City H-1 pukul 07.00),
 * pengingat gabungan, laporan hasil (FT/AET/PEN), update klasemen, penanganan piala/knockout,
 * pencegahan duplikasi, pemulihan setelah restart, mitigasi error API, dan command /football-setup.
 */

const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ChannelType, PermissionFlagsBits } = require('discord.js');

const footballService = require('../src/services/footballService');
const footballConfig = require('../src/services/footballConfig');
const footballScheduler = require('../src/services/footballScheduler');
const footballFormatter = require('../src/services/footballFormatter');
const footballSetupCmd = require('../src/commands/football-setup');
const templatesEngine = require('../src/builders/templates');
const { AccessLevel, CommandCategory, validateCommandAccess } = require('../src/utils/rbac');

const TEST_GUILD_ID = 'guild-football-test-123';
const TEST_DATA_DIR = path.join(process.cwd(), 'data');
const CONFIG_FILE = path.join(TEST_DATA_DIR, 'football-config.json');
const STATE_FILE = path.join(TEST_DATA_DIR, 'football-state.json');

describe('Football Info System Tests (Persib & Manchester City)', () => {
  let createdChannels;
  let sentMessages;
  let mockGuild;
  let mockChannelsMap;
  let mockTargetChannel;
  let originalConfigsRaw;
  let originalStatesRaw;

  beforeEach(() => {
    // Backup existing files if any
    try {
      originalConfigsRaw = fs.existsSync(CONFIG_FILE) ? fs.readFileSync(CONFIG_FILE, 'utf8') : null;
      originalStatesRaw = fs.existsSync(STATE_FILE) ? fs.readFileSync(STATE_FILE, 'utf8') : null;
    } catch {}

    createdChannels = [];
    sentMessages = [];
    mockChannelsMap = new Map();

    mockTargetChannel = {
      id: 'ch-football-info-test',
      name: 'football-info',
      type: ChannelType.GuildText,
      parentId: 'cat-info-1',
      isTextBased: () => true,
      permissionsFor: () => ({
        has: (p) => true
      }),
      send: async (payload) => {
        sentMessages.push(payload);
        return { id: `msg-${Date.now()}-${Math.random()}`, ...payload };
      }
    };
    mockChannelsMap.set(mockTargetChannel.id, mockTargetChannel);

    const infoCategory = {
      id: 'cat-info-1',
      name: '📢 INFORMATION',
      type: ChannelType.GuildCategory
    };
    mockChannelsMap.set(infoCategory.id, infoCategory);

    mockGuild = {
      id: TEST_GUILD_ID,
      name: 'Komunitas Bola Indonesia',
      ownerId: 'owner-id-1',
      roles: {
        everyone: { id: 'role-everyone' },
        cache: new Map()
      },
      members: {
        me: {
          id: 'bot-id',
          permissions: {
            has: (perm) => true
          }
        }
      },
      channels: {
        cache: mockChannelsMap,
        create: async (data) => {
          const newCh = {
            id: `ch-created-${Date.now()}`,
            name: data.name,
            type: data.type,
            parentId: data.parent || null,
            topic: data.topic || null,
            permissionOverwrites: data.permissionOverwrites || [],
            isTextBased: () => data.type === ChannelType.GuildText,
            permissionsFor: () => ({ has: () => true }),
            send: async (p) => {
              sentMessages.push(p);
              return { id: `msg-${Date.now()}`, ...p };
            }
          };
          createdChannels.push(newCh);
          mockChannelsMap.set(newCh.id, newCh);
          return newCh;
        }
      }
    };

    // Bersihkan state tracking test
    footballConfig.saveGuildFootballConfig(TEST_GUILD_ID, {
      enabled: true,
      channelId: mockTargetChannel.id,
      persibEnabled: true,
      mancityEnabled: true,
      reminderHourWib: 7
    });

    footballConfig.saveGuildFootballState(TEST_GUILD_ID, {
      remindersSent: {},
      reportsSent: {},
      cancellationsSent: {},
      fixturesCache: []
    });
  });

  afterEach(() => {
    footballScheduler.stopFootballScheduler();
    try {
      if (originalConfigsRaw !== null && originalConfigsRaw !== undefined) {
        fs.writeFileSync(CONFIG_FILE, originalConfigsRaw, 'utf8');
      }
      if (originalStatesRaw !== null && originalStatesRaw !== undefined) {
        fs.writeFileSync(STATE_FILE, originalStatesRaw, 'utf8');
      }
    } catch {}
  });

  // ==========================================
  // 1. PENGUJIAN ATURAN PENGINGAT (REMINDERS)
  // ==========================================
  describe('1. Aturan Pengingat Pertandingan (Match Reminder)', () => {
    test('1a. Persib Bandung: Pengingat dikirim pada HARI PERTANDINGAN pukul 07.00 WIB', async () => {
      const nowWib = footballService.getWibDateParts(new Date());
      const todayDate = nowWib.isoDate;

      // Mock fixture Persib hari ini kick off 19:00 WIB
      const persibFixture = {
        id: 'persib-matchday-1',
        clubKey: 'persib',
        competition: { id: 'liga-1', name: 'BRI Liga 1', type: 'league' },
        homeTeam: { name: 'Persib Bandung' },
        awayTeam: { name: 'Arema FC' },
        kickOffUtc: `${todayDate}T12:00:00.000Z`, // 19.00 WIB
        venue: 'Stadion Gelora Bandung Lautan Api',
        status: footballService.normalizeMatchStatus('NS')
      };

      const originalFetch = footballService.fetchClubFixtures;
      try {
        footballService.fetchClubFixtures = async (clubKey) => {
          return clubKey === 'persib' ? [persibFixture] : [];
        };

        const result = await footballScheduler.checkFootballForGuild(
          { guilds: { cache: new Map([[TEST_GUILD_ID, mockGuild]]) } },
          TEST_GUILD_ID
        );

        assert.equal(result.remindersSent, 1, 'Pengingat Persib harus terkirim');
        assert.equal(sentMessages.length, 1);
        const embed = sentMessages[0].embeds[0].data;
        assert.ok(embed.title.includes('PERSIB BANDUNG'));
        assert.ok(embed.description.includes('hari ini'));
        assert.ok(footballConfig.isReminderSent(TEST_GUILD_ID, persibFixture.id));
      } finally {
        footballService.fetchClubFixtures = originalFetch;
      }
    });

    test('1b. Manchester City: Pengingat dikirim SATU HARI SEBELUMNYA (D-1) pukul 07.00 WIB', async () => {
      const nowWib = footballService.getWibDateParts(new Date());
      const tomorrowDate = footballScheduler.getTomorrowDateWib(nowWib.isoDate);

      // Mock fixture Manchester City besok (D-1 dari sekarang)
      const manCityFixture = {
        id: 'mancity-d1-1',
        clubKey: 'mancity',
        competition: { id: 'pl', name: 'Premier League', type: 'league' },
        homeTeam: { name: 'Manchester City' },
        awayTeam: { name: 'Chelsea' },
        kickOffUtc: `${tomorrowDate}T15:00:00.000Z`, // 22.00 WIB besok
        venue: 'Etihad Stadium',
        status: footballService.normalizeMatchStatus('NS')
      };

      const originalFetch = footballService.fetchClubFixtures;
      try {
        footballService.fetchClubFixtures = async (clubKey) => {
          return clubKey === 'mancity' ? [manCityFixture] : [];
        };

        const result = await footballScheduler.checkFootballForGuild(
          { guilds: { cache: new Map([[TEST_GUILD_ID, mockGuild]]) } },
          TEST_GUILD_ID
        );

        assert.equal(result.remindersSent, 1, 'Pengingat Man City D-1 harus terkirim');
        assert.equal(sentMessages.length, 1);
        const embed = sentMessages[0].embeds[0].data;
        assert.ok(embed.title.includes('MANCHESTER CITY'));
        assert.ok(embed.description.includes('besok') && embed.description.includes('H-1'));
        assert.ok(footballConfig.isReminderSent(TEST_GUILD_ID, manCityFixture.id));
      } finally {
        footballService.fetchClubFixtures = originalFetch;
      }
    });

    test('1c. Pengingat Gabungan: Jika Persib bertanding hari ini & Man City bertanding besok, kirim 1 pesan gabungan', async () => {
      const nowWib = footballService.getWibDateParts(new Date());
      const todayDate = nowWib.isoDate;
      const tomorrowDate = footballScheduler.getTomorrowDateWib(todayDate);

      const persibFixture = {
        id: 'persib-comb-1',
        clubKey: 'persib',
        competition: { id: 'liga-1', name: 'BRI Liga 1', type: 'league' },
        homeTeam: { name: 'Persib Bandung' },
        awayTeam: { name: 'Persebaya' },
        kickOffUtc: `${todayDate}T12:00:00.000Z`,
        formattedDateId: 'Hari Ini',
        timeWib: '19.00 WIB',
        venue: 'GBLA',
        status: footballService.normalizeMatchStatus('NS')
      };

      const cityFixture = {
        id: 'mancity-comb-1',
        clubKey: 'mancity',
        competition: { id: 'pl', name: 'Premier League', type: 'league' },
        homeTeam: { name: 'Manchester City' },
        awayTeam: { name: 'Liverpool' },
        kickOffUtc: `${tomorrowDate}T15:00:00.000Z`,
        formattedDateId: 'Besok',
        timeWib: '22.00 WIB',
        venue: 'Etihad Stadium',
        status: footballService.normalizeMatchStatus('NS')
      };

      const originalFetch = footballService.fetchClubFixtures;
      try {
        footballService.fetchClubFixtures = async (clubKey) => {
          return clubKey === 'persib' ? [persibFixture] : [cityFixture];
        };

        const result = await footballScheduler.checkFootballForGuild(
          { guilds: { cache: new Map([[TEST_GUILD_ID, mockGuild]]) } },
          TEST_GUILD_ID
        );

        assert.equal(result.remindersSent, 2, 'Kedua pengingat harus diproses');
        assert.equal(sentMessages.length, 1, 'Hanya 1 pesan gabungan yang dikirim ke Discord');
        const embed = sentMessages[0].embeds[0].data;
        assert.ok(embed.title.includes('PERSIB & MANCHESTER CITY'));
        assert.ok(embed.fields.some(f => f.name.includes('PERSIB BANDUNG')));
        assert.ok(embed.fields.some(f => f.name.includes('MANCHESTER CITY')));
        assert.ok(footballConfig.isReminderSent(TEST_GUILD_ID, persibFixture.id));
        assert.ok(footballConfig.isReminderSent(TEST_GUILD_ID, cityFixture.id));
      } finally {
        footballService.fetchClubFixtures = originalFetch;
      }
    });

    test('1d. Pencegahan Duplikasi: Pemanggilan scheduler berulang tidak mengirim pengingat ganda', async () => {
      const nowWib = footballService.getWibDateParts(new Date());
      const todayDate = nowWib.isoDate;

      const persibFixture = {
        id: 'persib-nodupe-1',
        clubKey: 'persib',
        competition: { id: 'liga-1', name: 'BRI Liga 1', type: 'league' },
        homeTeam: { name: 'Persib Bandung' },
        awayTeam: { name: 'Semen Padang' },
        kickOffUtc: `${todayDate}T12:00:00.000Z`,
        venue: 'GBLA',
        status: footballService.normalizeMatchStatus('NS')
      };

      const originalFetch = footballService.fetchClubFixtures;
      try {
        footballService.fetchClubFixtures = async (cKey) => cKey === 'persib' ? [persibFixture] : [];

        // Pemanggilan 1: Harus kirim
        const res1 = await footballScheduler.checkFootballForGuild(
          { guilds: { cache: new Map([[TEST_GUILD_ID, mockGuild]]) } },
          TEST_GUILD_ID
        );
        assert.equal(res1.remindersSent, 1);
        assert.equal(sentMessages.length, 1);

        // Pemanggilan 2: Harus 0 (sudah tercatat persisten)
        const res2 = await footballScheduler.checkFootballForGuild(
          { guilds: { cache: new Map([[TEST_GUILD_ID, mockGuild]]) } },
          TEST_GUILD_ID
        );
        assert.equal(res2.remindersSent, 0);
        assert.equal(sentMessages.length, 1, 'Pesan tidak boleh bertambah');
      } finally {
        footballService.fetchClubFixtures = originalFetch;
      }
    });
  });

  // ==========================================
  // 2. PENGUJIAN LAPORAN HASIL & STATUS AKHIR
  // ==========================================
  describe('2. Laporan Hasil Pertandingan (Match Report)', () => {
    test('2a. Status FT / Selesai mengirim laporan dengan hasil kemenangan Persib', async () => {
      const finishedMatch = {
        id: 'persib-ft-win',
        clubKey: 'persib',
        competition: { id: 'liga-1', name: 'BRI Liga 1', type: 'league', season: 2026 },
        homeTeam: { name: 'Persib Bandung', clubKey: 'persib' },
        awayTeam: { name: 'Persik Kediri' },
        status: footballService.normalizeMatchStatus('FT'),
        kickOffUtc: '2026-11-04T12:00:00.000Z',
        score: { home: 2, away: 0 },
        events: [
          { time: 35, player: 'Ciro Alves', type: 'Goal' },
          { time: 78, player: 'David da Silva', type: 'Goal' }
        ],
        statistics: null
      };

      const originalFetch = footballService.fetchClubFixtures;
      const originalDetails = footballService.fetchMatchDetails;
      try {
        footballService.fetchClubFixtures = async (cKey) => cKey === 'persib' ? [finishedMatch] : [];
        footballService.fetchMatchDetails = async () => finishedMatch;

        const result = await footballScheduler.checkFootballForGuild(
          { guilds: { cache: new Map([[TEST_GUILD_ID, mockGuild]]) } },
          TEST_GUILD_ID
        );

        assert.equal(result.reportsSent, 1);
        assert.equal(sentMessages.length, 1);
        const embed = sentMessages[0].embeds[0].data;
        assert.ok(embed.title.includes('FULL TIME'));
        assert.ok(embed.description.includes('KEMENANGAN'));
        assert.equal(embed.color, footballFormatter.WIN_COLOR);
        assert.ok(footballConfig.isReportSent(TEST_GUILD_ID, finishedMatch.id));
      } finally {
        footballService.fetchClubFixtures = originalFetch;
        footballService.fetchMatchDetails = originalDetails;
      }
    });

    test('2b. Status AET dan Adu Penalti (PEN) ditampilkan secara akurat', async () => {
      const penMatch = {
        id: 'city-ucl-pen',
        clubKey: 'mancity',
        competition: { id: 'ucl', name: 'UEFA Champions League', type: 'cup', season: 2026 },
        homeTeam: { name: 'Manchester City', clubKey: 'mancity' },
        awayTeam: { name: 'Bayern Munich' },
        status: footballService.normalizeMatchStatus('PEN'),
        kickOffUtc: '2026-11-04T20:00:00.000Z',
        score: {
          home: 1,
          away: 1,
          extraTime: { home: 1, away: 1 },
          penalties: { home: 4, away: 3 },
          aggregate: '3 - 3 (PEN 4 - 3)'
        },
        events: [],
        statistics: null
      };

      const originalFetch = footballService.fetchClubFixtures;
      const originalDetails = footballService.fetchMatchDetails;
      try {
        footballService.fetchClubFixtures = async (cKey) => cKey === 'mancity' ? [penMatch] : [];
        footballService.fetchMatchDetails = async () => penMatch;

        const result = await footballScheduler.checkFootballForGuild(
          { guilds: { cache: new Map([[TEST_GUILD_ID, mockGuild]]) } },
          TEST_GUILD_ID
        );

        assert.equal(result.reportsSent, 1);
        const embed = sentMessages[0].embeds[0].data;
        assert.ok(embed.description.includes('PEN: 4 - 3'));
        assert.ok(embed.description.includes('KEMENANGAN'));
      } finally {
        footballService.fetchClubFixtures = originalFetch;
        footballService.fetchMatchDetails = originalDetails;
      }
    });

    test('2c. Pertandingan yang masih berlangsung (LIVE/HT/1H/2H) TIDAK dikirim sebagai laporan selesai', async () => {
      const liveMatch = {
        id: 'persib-live-1',
        clubKey: 'persib',
        competition: { id: 'liga-1', name: 'BRI Liga 1', type: 'league' },
        homeTeam: { name: 'Persib Bandung' },
        awayTeam: { name: 'Persita' },
        status: footballService.normalizeMatchStatus('2H'),
        kickOffUtc: '2026-11-04T12:00:00.000Z',
        score: { home: 1, away: 0 }
      };

      const originalFetch = footballService.fetchClubFixtures;
      try {
        footballService.fetchClubFixtures = async (cKey) => cKey === 'persib' ? [liveMatch] : [];

        const result = await footballScheduler.checkFootballForGuild(
          { guilds: { cache: new Map([[TEST_GUILD_ID, mockGuild]]) } },
          TEST_GUILD_ID
        );

        assert.equal(result.reportsSent, 0, 'Match report tidak boleh dikirim saat match masih live');
        assert.equal(sentMessages.length, 0);
      } finally {
        footballService.fetchClubFixtures = originalFetch;
      }
    });

    test('2d. Pertandingan piala knockout tidak menampilkan klasemen liga fiktif', async () => {
      const faCupMatch = {
        id: 'city-fa-cup',
        clubKey: 'mancity',
        competition: { id: 'fa-cup', name: 'FA Cup', type: 'cup' },
        homeTeam: { name: 'Manchester City' },
        awayTeam: { name: 'Watford' },
        status: footballService.normalizeMatchStatus('FT'),
        score: { home: 2, away: 1 }
      };

      const originalFetch = footballService.fetchClubFixtures;
      const originalDetails = footballService.fetchMatchDetails;
      try {
        footballService.fetchClubFixtures = async () => [faCupMatch];
        footballService.fetchMatchDetails = async () => faCupMatch;

        await footballScheduler.checkFootballForGuild(
          { guilds: { cache: new Map([[TEST_GUILD_ID, mockGuild]]) } },
          TEST_GUILD_ID
        );

        const embed = sentMessages[0].embeds[0].data;
        const statusField = embed.fields.find(f => f.name.includes('Status Kompetisi'));
        assert.ok(statusField);
        assert.ok(statusField.value.includes('sistem gugur/piala'));
      } finally {
        footballService.fetchClubFixtures = originalFetch;
        footballService.fetchMatchDetails = originalDetails;
      }
    });

    test('2e. Pertandingan ditunda (PST) mengirimkan embed peringatan penundaan', async () => {
      const postponedMatch = {
        id: 'city-postponed-1',
        clubKey: 'mancity',
        competition: { id: 'pl', name: 'Premier League', type: 'league' },
        homeTeam: { name: 'Everton' },
        awayTeam: { name: 'Manchester City' },
        status: footballService.normalizeMatchStatus('PST'),
        formattedDateId: 'Sabtu, 14 November 2026',
        timeWib: '19.30 WIB'
      };

      // Tandai bahwa pengingat sudah pernah terkirim sebelumnya
      footballConfig.recordReminderSent(TEST_GUILD_ID, postponedMatch.id);

      const originalFetch = footballService.fetchClubFixtures;
      try {
        footballService.fetchClubFixtures = async () => [postponedMatch];

        await footballScheduler.checkFootballForGuild(
          { guilds: { cache: new Map([[TEST_GUILD_ID, mockGuild]]) } },
          TEST_GUILD_ID
        );

        assert.equal(sentMessages.length, 1);
        const embed = sentMessages[0].embeds[0].data;
        assert.ok(embed.title.includes('PEMBERITAHUAN JADWAL'));
        assert.ok(embed.description.includes('Ditunda'));
        assert.ok(footballConfig.isCancellationSent(TEST_GUILD_ID, postponedMatch.id));
      } finally {
        footballService.fetchClubFixtures = originalFetch;
      }
    });
  });

  // ==========================================
  // 3. PENGUJIAN COMMAND /FOOTBALL-SETUP & RBAC
  // ==========================================
  describe('3. Slash Command /football-setup & RBAC Security', () => {
    test('3a. Metadata command /football-setup terdaftar dengan benar', () => {
      assert.equal(footballSetupCmd.accessLevel, AccessLevel.ADMIN);
      assert.equal(footballSetupCmd.category, CommandCategory.SERVER_INFO);
      assert.equal(footballSetupCmd.data.name, 'football-setup');
    });

    test('3b. Member biasa tanpa izin Administrator ditolak oleh RBAC', async () => {
      let replyData = null;
      const nonAdminInteraction = {
        guild: mockGuild,
        user: { id: 'member-1', tag: 'Regular#0001' },
        member: { id: 'member-1', permissions: { has: () => false } },
        deferred: false,
        replied: false,
        deferReply: async () => {},
        editReply: async (p) => { replyData = p; }
      };

      await footballSetupCmd.execute(nonAdminInteraction);
      assert.ok(replyData);
      assert.ok(replyData.embeds[0].data.title.includes('Akses Ditolak'));
    });

    test('3c. /football-setup setup membuat channel #football-info jika belum ada', async () => {
      // Hapus mockTargetChannel dari guild cache
      mockChannelsMap.delete(mockTargetChannel.id);

      let replyData = null;
      const adminInteraction = {
        guild: mockGuild,
        user: { id: 'admin-1', tag: 'Admin#0001' },
        member: { id: 'admin-1', permissions: { has: () => true } },
        options: { getSubcommand: () => 'setup' },
        deferred: false,
        replied: false,
        deferReply: async () => {},
        editReply: async (p) => { replyData = p; }
      };

      await footballSetupCmd.execute(adminInteraction);

      assert.ok(replyData);
      assert.ok(replyData.embeds[0].data.title.includes('Setup Football Info Selesai'));
      const created = createdChannels.find(c => c.name === 'football-info');
      assert.ok(created, 'Channel #football-info harus dibuat');
      assert.equal(created.type, ChannelType.GuildText);

      // Verifikasi tersimpan di konfigurasi
      const savedConfig = footballConfig.getGuildFootballConfig(TEST_GUILD_ID);
      assert.equal(savedConfig.channelId, created.id);
      assert.equal(savedConfig.enabled, true);
    });

    test('3d. /football-setup setup idempoten: menggunakan kembali channel existing tanpa duplikat', async () => {
      let replyData = null;
      const adminInteraction = {
        guild: mockGuild,
        user: { id: 'admin-1', tag: 'Admin#0001' },
        member: { id: 'admin-1', permissions: { has: () => true } },
        options: { getSubcommand: () => 'setup' },
        deferred: false,
        replied: false,
        deferReply: async () => {},
        editReply: async (p) => { replyData = p; }
      };

      await footballSetupCmd.execute(adminInteraction);

      assert.ok(replyData);
      assert.ok(replyData.embeds[0].data.description.includes('Digunakan Kembali'));
      assert.equal(createdChannels.length, 0, 'Tidak boleh membuat channel duplikat');
    });

    test('3e. /football-setup test mengirimkan pesan simulasi ke channel #football-info', async () => {
      let replyData = null;
      const testInteraction = {
        guild: mockGuild,
        user: { id: 'admin-1', tag: 'Admin#0001' },
        member: { id: 'admin-1', permissions: { has: () => true } },
        options: {
          getSubcommand: () => 'test',
          getString: (name) => name === 'tipe' ? 'reminder_persib' : null
        },
        deferred: false,
        replied: false,
        deferReply: async () => {},
        editReply: async (p) => { replyData = p; }
      };

      await footballSetupCmd.execute(testInteraction);

      assert.ok(replyData);
      assert.ok(replyData.embeds[0].data.title.includes('Simulasi Pesan Berhasil'));
      assert.equal(sentMessages.length, 1);
      assert.ok(sentMessages[0].embeds[0].data.title.includes('[TEST]'));
    });

    test('3f. /football-setup enable & disable mengontrol status scheduler tanpa menghapus data', async () => {
      // Disable
      let disableReply = null;
      const disableInteraction = {
        guild: mockGuild,
        user: { id: 'admin-1', tag: 'Admin#0001' },
        member: { id: 'admin-1', permissions: { has: () => true } },
        options: { getSubcommand: () => 'disable' },
        deferred: false,
        replied: false,
        deferReply: async () => {},
        editReply: async (p) => { disableReply = p; }
      };
      await footballSetupCmd.execute(disableInteraction);
      assert.ok(disableReply.embeds[0].data.title.includes('Dinonaktifkan'));
      assert.equal(footballConfig.getGuildFootballConfig(TEST_GUILD_ID).enabled, false);

      // Enable
      let enableReply = null;
      const enableInteraction = {
        guild: mockGuild,
        user: { id: 'admin-1', tag: 'Admin#0001' },
        member: { id: 'admin-1', permissions: { has: () => true } },
        options: { getSubcommand: () => 'enable' },
        deferred: false,
        replied: false,
        deferReply: async () => {},
        editReply: async (p) => { enableReply = p; }
      };
      await footballSetupCmd.execute(enableInteraction);
      assert.ok(enableReply.embeds[0].data.title.includes('Diaktifkan'));
      assert.equal(footballConfig.getGuildFootballConfig(TEST_GUILD_ID).enabled, true);
    });
  });

  // ==========================================
  // 4. PENGUJIAN LIFECYCLE SCHEDULER & RESTART
  // ==========================================
  describe('4. Lifecycle Scheduler & Restart Recovery', () => {
    test('4a. startFootballScheduler menginisialisasi timer dan stopFootballScheduler membersihkannya', () => {
      footballScheduler.startFootballScheduler({ guilds: { cache: new Map() } });
      assert.equal(footballScheduler.isSchedulerActive(), true);

      footballScheduler.stopFootballScheduler();
      assert.equal(footballScheduler.isSchedulerActive(), false);
    });

    test('4b. Konfigurasi dan riwayat state pertandingan tetap persisten setelah restart simulasi', () => {
      // Catat data sebelum restart
      footballConfig.recordReminderSent(TEST_GUILD_ID, 'fx-persist-1', { score: '2-1' });
      footballConfig.recordReportSent(TEST_GUILD_ID, 'fx-persist-1', { score: '2-1' });

      // Simulasikan pemanggilan ulang pembacaan file
      assert.equal(footballConfig.isReminderSent(TEST_GUILD_ID, 'fx-persist-1'), true);
      assert.equal(footballConfig.isReportSent(TEST_GUILD_ID, 'fx-persist-1'), true);
      assert.equal(footballConfig.isReminderSent(TEST_GUILD_ID, 'fx-persist-nonexistent'), false);
    });
  });

  // ==========================================
  // 5. TIMEZONE, API RESILIENCE & CONFLICTS
  // ==========================================
  describe('5. Timezone WIB Conversion, API Resilience & Channel Conflict', () => {
    test('5a. Perbedaan Timezone UTC vs WIB: Kick-off tengah malam UTC dikonversi akurat ke tanggal WIB berikutnya', () => {
      // 20:00 UTC tanggal 14 Nov -> 03:00 WIB tanggal 15 Nov
      const utcIso = '2026-11-14T20:00:00.000Z';
      const wibParts = footballService.getWibDateParts(utcIso);
      assert.equal(wibParts.isoDate, '2026-11-15', 'Tanggal WIB harus 15 Nov');
      assert.equal(wibParts.timeWib, '03:00 WIB', 'Jam WIB harus 03:00 WIB');
    });

    test('5b. Pertandingan Persahabatan (Friendly) ditampilkan tanpa tabel klasemen', () => {
      const friendlyMatch = {
        id: 'city-friendly-1',
        clubKey: 'mancity',
        competition: { id: 'club-friendly', name: 'Club Friendly Games', type: 'friendly' },
        homeTeam: { name: 'Manchester City' },
        awayTeam: { name: 'Celtic' },
        status: footballService.normalizeMatchStatus('FT'),
        score: { home: 4, away: 3 }
      };

      const embed = footballFormatter.buildMatchReportEmbed(friendlyMatch, 'mancity', null);
      assert.ok(embed.data.title.includes('FULL TIME'));
      const hasStandingsField = Boolean(embed.data.fields?.some(f => f.name.includes('Update Klasemen')));
      assert.equal(hasStandingsField, false, 'Friendly tidak boleh memuat klasemen');
    });

    test('5c. Kegagalan fetch data API (Error HTTP/Timeout) ditangani dengan aman tanpa crash', async () => {
      const originalFetch = footballService.fetchClubFixtures;
      try {
        footballService.fetchClubFixtures = async () => {
          throw new Error('Simulasi API External Timeout 10000ms');
        };

        const result = await footballScheduler.checkFootballForGuild(
          { guilds: { cache: new Map([[TEST_GUILD_ID, mockGuild]]) } },
          TEST_GUILD_ID
        );

        assert.equal(result.remindersSent, 0);
        assert.equal(result.reportsSent, 0);
      } finally {
        footballService.fetchClubFixtures = originalFetch;
      }
    });

    test('5d. /football-setup mendeteksi konflik jika resource bernama football-info bertipe Voice Channel', async () => {
      // Hapus channel teks lama agar channel voice menjadi satu-satunya yang bernama football-info
      mockChannelsMap.delete(mockTargetChannel.id);

      const voiceConflictChannel = {
        id: 'ch-voice-conflict',
        name: 'football-info',
        type: ChannelType.GuildVoice
      };
      mockChannelsMap.set(voiceConflictChannel.id, voiceConflictChannel);

      let replyData = null;
      const adminInteraction = {
        guild: mockGuild,
        user: { id: 'admin-1', tag: 'Admin#0001' },
        member: { id: 'admin-1', permissions: { has: () => true } },
        options: { getSubcommand: () => 'setup' },
        deferred: false,
        replied: false,
        deferReply: async () => {},
        editReply: async (p) => { replyData = p; }
      };

      await footballSetupCmd.execute(adminInteraction);

      assert.ok(replyData);
      assert.ok(replyData.embeds[0].data.title.includes('Konflik Tipe Channel'));
      assert.equal(createdChannels.length, 0, 'Resource konflik tidak boleh diubah atau ditimpa');
    });
  });

  // ==============================================================
  // 6. PRODUCTION SAFETY, MOCK ISOLATION & CACHE OPTIMIZATION TESTS
  // ==============================================================
  describe('6. Production Safety, Mock Isolation & API Optimization', () => {
    beforeEach(() => {
      footballService.clearFootballCache();
    });

    test('6a. Total Mock Isolation: Service menolak mengembalikan mock di jalur produksi jika API unconfigured', async () => {
      const prevKey = process.env.FOOTBALL_API_KEY;
      delete process.env.FOOTBALL_API_KEY;
      delete process.env.API_FOOTBALL_KEY;
      delete process.env.RAPIDAPI_KEY;

      try {
        // Pemanggilan produksi (allowMock = false secara default)
        const res = await footballService.fetchClubFixtures('persib');
        assert.equal(res.success, false, 'Harus menandai success: false');
        assert.equal(res.length, 0, 'Tidak boleh mengembalikan mock fixture fiktif');
        assert.equal(res.isMock, false, 'isMock harus false');
        assert.equal(res.unavailableReason, 'NO_API_KEY');

        // Pemanggilan simulasi eksplisit (allowMock: true) tetap dapat mengakses mock
        const mockRes = await footballService.fetchClubFixtures('persib', { allowMock: true });
        assert.equal(mockRes.success, true);
        assert.equal(mockRes.isMock, true);
        assert.equal(mockRes.source, 'mock');
        assert.ok(mockRes.length > 0);
      } finally {
        if (prevKey) process.env.FOOTBALL_API_KEY = prevKey;
      }
    });

    test('6b. Production Guard menolak fixture mock agar tidak terkirim ke Discord produksi', () => {
      const mockFx1 = { id: 'persib-fx-1', clubKey: 'persib', isMock: true, homeTeam: { name: 'Persib' }, awayTeam: { name: 'Persija' }, status: { label: 'NS' } };
      const mockFx2 = { id: 'mancity-fx-1', clubKey: 'mancity', source: 'mock', homeTeam: { name: 'City' }, awayTeam: { name: 'Arsenal' }, status: { label: 'NS' } };
      const validFx = { id: 'real-12345', clubKey: 'persib', source: 'api-football', isMock: false, homeTeam: { name: 'Persib' }, awayTeam: { name: 'Arema' }, status: { label: 'NS' } };

      assert.equal(footballScheduler.isFixtureValidForProduction(mockFx1), false, 'Fixture dengan isMock: true harus ditolak');
      assert.equal(footballScheduler.isFixtureValidForProduction(mockFx2), false, 'Fixture dengan source: mock harus ditolak');
      assert.equal(footballScheduler.isFixtureValidForProduction(validFx), true, 'Fixture nyata terverifikasi harus diterima');
    });

    test('6c. In-Memory Cache TTL & Shared Cross-Guild: Mengambil data 1x untuk banyak guild', async () => {
      const testFixtures = [
        {
          id: 'shared-fx-1',
          clubKey: 'persib',
          source: 'api-football',
          isMock: false,
          verified: true,
          competition: { name: 'BRI Liga 1', type: 'league' },
          homeTeam: { name: 'Persib Bandung' },
          awayTeam: { name: 'Semen Padang' },
          kickOffUtc: new Date(Date.now() + 50 * 3600 * 1000).toISOString(),
          venue: 'GBLA',
          status: footballService.normalizeMatchStatus('NS')
        }
      ];

      let fetchCallCount = 0;
      const originalFetch = footballService.fetchClubFixtures;

      try {
        footballService.fetchClubFixtures = async (clubKey, options = {}) => {
          fetchCallCount++;
          const res = [...testFixtures];
          res.success = true;
          res.source = 'api-football';
          res.isMock = false;
          return res;
        };

        // Simulasikan 3 guild berbeda memproses dalam siklus yang sama
        const guildIds = ['guild-1', 'guild-2', 'guild-3'];
        const preloadedMap = new Map();
        preloadedMap.set('persib', await footballService.fetchClubFixtures('persib'));

        assert.equal(fetchCallCount, 1, 'Hanya boleh memanggil fetch 1x sebelum disebarkan ke semua guild');

        for (const gId of guildIds) {
          footballConfig.saveGuildFootballConfig(gId, {
            enabled: true,
            channelId: mockTargetChannel.id,
            persibEnabled: true,
            mancityEnabled: false
          });
          await footballScheduler.checkFootballForGuild(
            { guilds: { cache: new Map([[gId, mockGuild]]) } },
            gId,
            { preloadedMap }
          );
        }

        assert.equal(fetchCallCount, 1, '3 Guild tidak boleh menyebabkan 3 pemanggilan API');
      } finally {
        footballService.fetchClubFixtures = originalFetch;
      }
    });

    test('6d. Rate Limit Header Extraction & Adaptive Quota Mode', () => {
      const mockHeaders = new Map([
        ['x-ratelimit-requests-limit', '100'],
        ['x-ratelimit-requests-remaining', '2'],
        ['retry-after', '120']
      ]);

      const extracted = footballService.extractRateLimitHeaders(mockHeaders);
      assert.equal(extracted.requestsLimit, 100);
      assert.equal(extracted.requestsRemaining, 2);
      assert.equal(extracted.retryAfter, 120);

      footballConfig.updateRateLimitInfo(extracted);
      const rl = footballConfig.getRateLimitInfo();
      assert.equal(rl.mode, 'paused', 'Sisa kuota <= 3 harus mengaktifkan mode paused');

      const budgetCheck = footballConfig.isApiBudgetAvailable(false);
      assert.equal(budgetCheck.allowed, false, 'Request non-prioritas harus ditolak saat mode paused');
    });

    test('6e. Standings Failure Isolation: Laporan skor akhir tetap dikirim jika klasemen gagal', async () => {
      const nowWib = footballService.getWibDateParts(new Date());
      const finishedFx = {
        id: 'fx-isolated-standings-1',
        clubKey: 'persib',
        source: 'api-football',
        isMock: false,
        verified: true,
        competition: { id: 'liga-1', name: 'BRI Liga 1 Indonesia', type: 'league', season: 2026 },
        homeTeam: { name: 'Persib Bandung' },
        awayTeam: { name: 'Persita' },
        kickOffUtc: `${nowWib.isoDate}T08:00:00.000Z`,
        venue: 'GBLA',
        status: footballService.normalizeMatchStatus('FT'),
        score: { home: 2, away: 0 }
      };

      const originalFetchFixtures = footballService.fetchClubFixtures;
      const originalFetchDetails = footballService.fetchMatchDetails;
      const originalFetchStandings = footballService.fetchStandings;

      try {
        footballService.fetchClubFixtures = async () => [finishedFx];
        footballService.fetchMatchDetails = async () => finishedFx;
        footballService.fetchStandings = async () => {
          throw new Error('Simulasi API Standings Down (500 Internal Server Error)');
        };

        const result = await footballScheduler.checkFootballForGuild(
          { guilds: { cache: new Map([[TEST_GUILD_ID, mockGuild]]) } },
          TEST_GUILD_ID
        );

        assert.equal(result.reportsSent, 1, 'Laporan skor harus tetap terkirim meskipun standings gagal');
        assert.equal(sentMessages.length, 1);
        const embed = sentMessages[0].embeds[0].data;
        assert.ok(embed.title.includes('FULL TIME'));
        assert.ok(footballConfig.isReportSent(TEST_GUILD_ID, finishedFx.id), 'Report harus dicatat terkirim agar tidak duplikat');
      } finally {
        footballService.fetchClubFixtures = originalFetchFixtures;
        footballService.fetchMatchDetails = originalFetchDetails;
        footballService.fetchStandings = originalFetchStandings;
      }
    });

    test('6f. Rolling 24-Hour Request Budget & Atomic Recording', () => {
      const initialCount = footballConfig.getRollingRequestCount();
      footballConfig.recordOutboundApiRequest();
      footballConfig.recordOutboundApiRequest();
      assert.equal(footballConfig.getRollingRequestCount(), initialCount + 2);
    });

    test('6g. Status Provider TheSportsDB Jujur: Menampilkan Not Implemented jika belum terhubung', () => {
      const prevKey = process.env.FOOTBALL_API_KEY;
      const prevSportsDb = process.env.THESPORTSDB_API_KEY;

      try {
        delete process.env.FOOTBALL_API_KEY;
        process.env.THESPORTSDB_API_KEY = 'test_sportsdb_token_123';

        const status = footballService.getFootballApiStatus();
        assert.equal(status.configured, false, 'Tidak boleh mengklaim configured true jika TheSportsDB belum diimplementasikan');
        assert.equal(status.status, 'Not Implemented');
        assert.ok(status.provider.includes('TheSportsDB'));
      } finally {
        if (prevKey) process.env.FOOTBALL_API_KEY = prevKey;
        if (prevSportsDb) process.env.THESPORTSDB_API_KEY = prevSportsDb;
        else delete process.env.THESPORTSDB_API_KEY;
      }
    });

    test('6h. Match Fingerprint Deterministic Duplication Prevention', () => {
      const fx1 = {
        id: 'provider1-1001',
        clubKey: 'persib',
        homeTeam: { name: 'Persib Bandung' },
        awayTeam: { name: 'Persija Jakarta' },
        dateWib: '2026-11-20'
      };
      const fx2 = {
        id: 'provider2-9999', // ID berbeda dari provider kedua
        clubKey: 'persib',
        homeTeam: { name: 'Persib Bandung' },
        awayTeam: { name: 'Persija Jakarta' },
        dateWib: '2026-11-20'
      };

      const fp1 = footballConfig.buildMatchFingerprint(fx1);
      const fp2 = footballConfig.buildMatchFingerprint(fx2);
      assert.equal(fp1, fp2, 'Fingerprint harus identik untuk pertandingan yang sama meskipun ID provider berbeda');
      assert.equal(fp1, 'persib:persijajakarta:2026-11-20');

      // Rekam di fx1 dengan fingerprint
      footballConfig.recordReminderSent(TEST_GUILD_ID, fx1.id, { fingerprint: fp1 });
      // Cek apakah fx2 terdeteksi sudah terkirim via fingerprint
      assert.ok(footballConfig.isReminderSent(TEST_GUILD_ID, fx2.id, fp2), 'Harus mendeteksi duplikasi via fingerprint');
    });
  });

  // =====================================================================
  // 7. ACTIVE MATCH WATCHLIST, PERSISTENCE & WIB FINGERPRINT TESTS
  // =====================================================================
  describe('7. Active Match Watchlist, Lifecycle Tracking & Precision WIB Fingerprint', () => {
    beforeEach(() => {
      footballService.clearFootballCache();
    });

    test('7a. Pendaftaran Active Match Watchlist & Transisi State (SCHEDULED -> PRE_MATCH -> LIVE -> FT)', () => {
      const now = Date.now();
      const scheduledFx = {
        id: 'wl-fx-1',
        clubKey: 'persib',
        homeTeam: { name: 'Persib Bandung' },
        awayTeam: { name: 'Bali United' },
        kickOffUtc: new Date(now + 24 * 3600 * 1000).toISOString(),
        status: { code: 'NS', label: 'Belum Dimulai', isUpcoming: true }
      };

      const entry1 = footballConfig.registerWatchlistFixture(scheduledFx, { allowMock: true });
      assert.ok(entry1, 'Entri watchlist harus berhasil dibuat');
      assert.equal(entry1.state, 'SCHEDULED');

      // Update ke PRE_MATCH (< 2 jam)
      scheduledFx.kickOffUtc = new Date(now + 60 * 60 * 1000).toISOString();
      const entry2 = footballConfig.registerWatchlistFixture(scheduledFx, { allowMock: true });
      assert.equal(entry2.state, 'PRE_MATCH');

      // Update ke LIVE
      scheduledFx.status = { code: '1H', label: 'Babak Pertama', isLive: true };
      const entry3 = footballConfig.registerWatchlistFixture(scheduledFx, { allowMock: true });
      assert.equal(entry3.state, 'LIVE');

      // Update ke FT
      scheduledFx.status = { code: 'FT', label: 'Full Time', isFinished: true };
      const entry4 = footballConfig.registerWatchlistFixture(scheduledFx, { allowMock: true });
      assert.equal(entry4.state, 'FINAL_PENDING_REPORT');
    });

    test('7b. Fixture yang keluar dari daftar next=10 tetap dipantau dan menghasilkan Match Report via Watchlist', async () => {
      // 1. Daftarkan fixture yang pernah diketahui sebelumnya di Watchlist
      const finishedFx = {
        id: 'wl-persib-vanished-1',
        clubKey: 'persib',
        competition: { id: 'liga-1', name: 'BRI Liga 1 Indonesia', type: 'league', season: 2026 },
        homeTeam: { name: 'Persib Bandung' },
        awayTeam: { name: 'Madura United' },
        kickOffUtc: '2026-11-04T12:00:00.000Z',
        venue: 'GBLA',
        status: footballService.normalizeMatchStatus('FT'),
        score: { home: 3, away: 0 },
        events: [{ time: 40, player: 'Ciro Alves', type: 'Goal' }]
      };

      footballConfig.registerWatchlistFixture(finishedFx, { allowMock: true });

      const originalFetchFixtures = footballService.fetchClubFixtures;
      const originalFetchDetails = footballService.fetchMatchDetails;

      try {
        // Simulasikan endpoint upcoming (next=10) mengembalikan KOSONG (karena laga sudah tuntas)
        footballService.fetchClubFixtures = async () => [];
        footballService.fetchMatchDetails = async () => finishedFx;

        const result = await footballScheduler.checkFootballForGuild(
          { guilds: { cache: new Map([[TEST_GUILD_ID, mockGuild]]) } },
          TEST_GUILD_ID,
          { allowMock: true }
        );

        assert.equal(result.reportsSent, 1, 'Match Report harus terkirim melalui pemantauan Watchlist');
        assert.equal(sentMessages.length, 1);
        const embed = sentMessages[0].embeds[0].data;
        assert.ok(embed.title.includes('FULL TIME'));
        assert.ok(footballConfig.isReportSent(TEST_GUILD_ID, finishedFx.id));
      } finally {
        footballService.fetchClubFixtures = originalFetchFixtures;
        footballService.fetchMatchDetails = originalFetchDetails;
      }
    });

    test('7c. Polling adaptif menghitung jadwal nextPollAt dengan tepat dan tidak spam heartbeat 60s', () => {
      const now = Date.now();

      // Kasus 1: Laga Live -> poll dalam 5 menit
      const liveFx = {
        id: 'fx-live',
        status: { code: '1H', isLive: true }
      };
      const nextPollLive = footballScheduler.calculateNextPollAt(liveFx);
      assert.ok(nextPollLive > now, 'Waktu poll berikutnya harus di masa depan');
      const diffMin = Math.round((nextPollLive - now) / (60 * 1000));
      assert.equal(diffMin, 5, 'Laga live normal harus dipoll tiap 5 menit');

      // Kasus 2: Laga Finished -> stop polling (null)
      const finishedFx = {
        id: 'fx-done',
        status: { code: 'FT', isFinished: true }
      };
      assert.equal(footballScheduler.calculateNextPollAt(finishedFx), null);
    });

    test('7d. Restart Recovery: Watchlist tetap utuh tersimpan di football-state.json dan pulih saat dibaca ulang', () => {
      const savedFx = {
        id: 'recovery-fx-99',
        clubKey: 'mancity',
        homeTeam: { name: 'Manchester City' },
        awayTeam: { name: 'Tottenham' },
        status: { code: '2H', isLive: true }
      };

      footballConfig.registerWatchlistFixture(savedFx, { allowMock: true });
      const retrieved = footballConfig.getWatchlistEntry(savedFx.id);
      assert.ok(retrieved);
      assert.equal(retrieved.fixtureId, 'recovery-fx-99');
      assert.equal(retrieved.clubKey, 'mancity');
      assert.equal(retrieved.state, 'LIVE');
    });

    test('7e. Multi-Guild Isolation: Kegagalan channel 1 guild tidak menghalangi guild lain menerima laporan', async () => {
      const finishedFx = {
        id: 'multi-guild-fx-1',
        clubKey: 'persib',
        competition: { name: 'BRI Liga 1', type: 'league' },
        homeTeam: { name: 'Persib Bandung' },
        awayTeam: { name: 'Persis Solo' },
        status: footballService.normalizeMatchStatus('FT'),
        score: { home: 1, away: 0 }
      };

      // Guild 1: Sukses
      const guild1Id = 'guild-success-1';
      footballConfig.saveGuildFootballConfig(guild1Id, { enabled: true, channelId: mockTargetChannel.id });

      // Guild 2: Channel error / melempar exception saat send
      const guild2Id = 'guild-fail-2';
      const failingChannel = {
        id: 'ch-fail',
        name: 'football-broken',
        isTextBased: () => true,
        permissionsFor: () => ({ has: () => true }),
        send: async () => { throw new Error('Discord API 50035 Invalid Form Body'); }
      };
      const failingGuild = {
        ...mockGuild,
        id: guild2Id,
        channels: { cache: new Map([[failingChannel.id, failingChannel]]) }
      };
      footballConfig.saveGuildFootballConfig(guild2Id, { enabled: true, channelId: failingChannel.id });

      const originalFetch = footballService.fetchClubFixtures;
      const originalDetails = footballService.fetchMatchDetails;

      try {
        footballService.fetchClubFixtures = async () => [finishedFx];
        footballService.fetchMatchDetails = async () => finishedFx;

        // Proses Guild 2 (gagal)
        const res2 = await footballScheduler.checkFootballForGuild(
          { guilds: { cache: new Map([[guild2Id, failingGuild]]) } },
          guild2Id,
          { allowMock: true }
        );
        assert.equal(res2.reportsSent, 0, 'Guild 2 yang error tidak boleh mencatat laporan terkirim');
        assert.equal(footballConfig.isReportSent(guild2Id, finishedFx.id), false);

        // Proses Guild 1 (harus tetap berhasil tanpa terganggu)
        const res1 = await footballScheduler.checkFootballForGuild(
          { guilds: { cache: new Map([[guild1Id, mockGuild]]) } },
          guild1Id,
          { allowMock: true }
        );
        assert.equal(res1.reportsSent, 1, 'Guild 1 harus tetap berhasil menerima laporan');
        assert.equal(footballConfig.isReportSent(guild1Id, finishedFx.id), true);
      } finally {
        footballService.fetchClubFixtures = originalFetch;
        footballService.fetchMatchDetails = originalDetails;
      }
    });

    test('7f. Presisi WIB Fingerprint: Konversi akurat tanggal Asia/Jakarta tanpa raw UTC slice', () => {
      // 1. Kick-off pukul 20.00 UTC -> 03.00 WIB hari berikutnya
      const fxLateUtc = {
        clubKey: 'mancity',
        homeTeam: { name: 'Manchester City' },
        awayTeam: { name: 'Real Madrid' },
        kickOffUtc: '2026-11-25T20:00:00.000Z'
      };
      const fpLate = footballConfig.buildMatchFingerprint(fxLateUtc);
      assert.equal(fpLate, 'mancity:realmadrid:2026-11-26', '20.00 UTC harus dikonversi ke tanggal WIB 26 November');

      // 2. Kick-off pukul 16.00 UTC -> 23.00 WIB hari yang sama
      const fxSameDayUtc = {
        clubKey: 'persib',
        homeTeam: { name: 'Persib Bandung' },
        awayTeam: { name: 'Persija Jakarta' },
        kickOffUtc: '2026-11-25T16:00:00.000Z'
      };
      const fpSame = footballConfig.buildMatchFingerprint(fxSameDayUtc);
      assert.equal(fpSame, 'persib:persijajakarta:2026-11-25', '16.00 UTC harus tetap berada di tanggal WIB 25 November');

      // 3. Jika dateWib tersedia secara eksplisit, prioritaskan
      const fxExplicitWib = {
        clubKey: 'persib',
        homeTeam: { name: 'Persib Bandung' },
        awayTeam: { name: 'Persebaya' },
        dateWib: '2026-12-01'
      };
      assert.equal(footballConfig.buildMatchFingerprint(fxExplicitWib), 'persib:persebaya:2026-12-01');

      // 4. Tanggal invalid tidak boleh menghasilkan fingerprint palsu
      const fxInvalid = {
        clubKey: 'persib',
        homeTeam: { name: 'Persib' },
        awayTeam: { name: 'Arema' },
        kickOffUtc: 'invalid-date-string'
      };
      assert.equal(footballConfig.buildMatchFingerprint(fxInvalid), null);
    });

    test('7g. Status HT, ET, dan LIVE tidak menghasilkan laporan final prematur', async () => {
      const matchStatuses = ['1H', 'HT', '2H', 'ET', 'LIVE'];

      for (const stCode of matchStatuses) {
        const liveMatch = {
          id: `fx-live-test-${stCode}`,
          clubKey: 'persib',
          homeTeam: { name: 'Persib Bandung' },
          awayTeam: { name: 'Persik' },
          status: footballService.normalizeMatchStatus(stCode),
          score: { home: 1, away: 0 }
        };

        const res = await footballScheduler.checkFootballForGuild(
          { guilds: { cache: new Map([[TEST_GUILD_ID, mockGuild]]) } },
          TEST_GUILD_ID,
          { allowMock: true, preloadedMap: new Map([['persib', [liveMatch]]]) }
        );

        assert.equal(res.reportsSent, 0, `Status ${stCode} tidak boleh memicu match report`);
      }
    });
  });

  // =====================================================================
  // 8. API RESPONSE VALIDATION & ERROR DIAGNOSTICS (P0)
  // =====================================================================
  describe('8. API Response Validation & Error Diagnostics', () => {
    let prevProvider, prevKey, prevRapid, prevFetch;

    beforeEach(() => {
      prevProvider = process.env.FOOTBALL_API_PROVIDER;
      prevKey = process.env.FOOTBALL_API_KEY;
      prevRapid = process.env.RAPIDAPI_KEY;
      prevFetch = global.fetch;
      footballService.clearFootballCache();
    });

    afterEach(() => {
      if (prevProvider !== undefined) process.env.FOOTBALL_API_PROVIDER = prevProvider;
      else delete process.env.FOOTBALL_API_PROVIDER;
      if (prevKey !== undefined) process.env.FOOTBALL_API_KEY = prevKey;
      else delete process.env.FOOTBALL_API_KEY;
      if (prevRapid !== undefined) process.env.RAPIDAPI_KEY = prevRapid;
      else delete process.env.RAPIDAPI_KEY;
      global.fetch = prevFetch;
      footballService.clearFootballCache();
    });

    test('8a. HTTP 200 dengan errors.token (Unauthorized) ditolak dan tidak dianggap sukses', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'invalid_test_token_123';

      global.fetch = async () => ({
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({
          get: 'fixtures',
          parameters: { team: '2445', next: '10' },
          errors: { token: 'Error/Unauthorized' },
          results: 0,
          response: []
        })
      });

      const result = await footballService.fetchClubFixtures('persib');
      assert.equal(result.success, false, 'Request harus ditandai tidak sukses');
      assert.equal(result.unavailableReason, 'UNAUTHORIZED');
      assert.equal(result.data.length, 0);

      // Pastikan response error TIDAK disimpan ke persistent shared cache
      const range = footballService.getSearchDateRange();
      const rangeKey = `fixtures:persib:${range.startDate}:${range.endDate}`;
      const cache = footballConfig.getPersistentSharedCache('fixtures:persib');
      assert.equal(cache, null, 'Cache tidak boleh menyimpan error sebagai fixtures sukses');
      assert.equal(footballConfig.getPersistentSharedCache(rangeKey), null, 'Cache rentang tanggal juga tidak boleh menyimpan error');
    });

    test('8b. HTTP 200 dengan errors.requests (Rate Limit Exceeded) ditolak dengan status RATE_LIMITED', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_token_quota_123';

      global.fetch = async () => ({
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({
          get: 'fixtures',
          parameters: { team: '50', next: '10' },
          errors: { requests: 'You have reached your request limit' },
          results: 0,
          response: []
        })
      });

      const result = await footballService.fetchClubFixtures('mancity');
      assert.equal(result.success, false);
      assert.equal(result.unavailableReason, 'RATE_LIMITED');
    });

    test('8c. HTTP 200 dengan errors.plan (Plan Restriction) ditolak dengan PLAN_RESTRICTION', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_token_plan_123';

      global.fetch = async () => ({
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({
          get: 'fixtures',
          parameters: { team: '2445', next: '10' },
          errors: { plan: 'This endpoint is not available for your subscription' },
          results: 0,
          response: []
        })
      });

      const result = await footballService.fetchClubFixtures('persib');
      assert.equal(result.success, false);
      assert.equal(result.unavailableReason, 'PLAN_RESTRICTION');
    });

    test('8d. HTTP 200 dengan errors kosong ({}) diterima sebagai respons valid', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'valid_token_test_123';

      global.fetch = async () => ({
        ok: true,
        status: 200,
        headers: new Map([['x-ratelimit-requests-remaining', '75']]),
        json: async () => ({
          get: 'fixtures',
          parameters: { team: '50', next: '10' },
          errors: {},
          results: 0,
          response: []
        })
      });

      const result = await footballService.fetchClubFixtures('mancity');
      assert.equal(result.success, true, 'Errors kosong harus dianggap respons valid');
      assert.equal(result.resultsCount, 0);
    });

    test('8e. Successful empty result (results: 0, response: []) mendapat short TTL 15 menit', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'valid_token_empty_123';

      global.fetch = async () => ({
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({
          get: 'fixtures',
          parameters: { team: '2445', next: '10' },
          errors: [],
          results: 0,
          response: []
        })
      });

      const now = Date.now();
      const result = await footballService.fetchClubFixtures('persib');
      assert.equal(result.success, true);
      assert.equal(result.resultsCount, 0);

      const range = footballService.getSearchDateRange();
      const rangeKey = `fixtures:persib:${range.startDate}:${range.endDate}`;
      const cached = footballConfig.getPersistentSharedCache(rangeKey);
      assert.ok(cached, 'Hasil kosong valid harus dicache pada key rentang tanggal');
      assert.equal(footballConfig.getPersistentSharedCache('fixtures:persib'), null, 'Key legacy tidak boleh ditulis');
      const ttlMs = cached.expiresAt - now;
      assert.ok(ttlMs <= 16 * 60 * 1000, 'TTL tidak boleh 120 menit untuk hasil kosong');
      assert.ok(ttlMs >= 14 * 60 * 1000, 'TTL minimal 14-15 menit');
    });

    test('8f. HTTP 401 dan 403 melempar UNAUTHORIZED dan status koneksi berubah', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'bad_token_401';

      global.fetch = async () => ({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        headers: new Map()
      });

      const result = await footballService.fetchClubFixtures('persib');
      assert.equal(result.success, false);
      assert.equal(result.unavailableReason, 'UNAUTHORIZED');
      assert.equal(result.httpStatus, 401);
    });

    test('8g. HTTP 204 No Content ditangani secara aman tanpa crash', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_token_204';

      global.fetch = async () => ({
        ok: true,
        status: 204,
        headers: new Map()
      });

      const result = await footballService.fetchClubFixtures('persib');
      assert.equal(result.success, true);
      assert.equal(result.resultsCount, 0);
    });

    test('8h. Invalid JSON dari provider ditangani sebagai FETCH_FAILED tanpa crash', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_token_invalid_json';

      global.fetch = async () => ({
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => {
          throw new SyntaxError('Unexpected token < in JSON at position 0');
        }
      });

      const result = await footballService.fetchClubFixtures('persib');
      assert.equal(result.success, false);
      assert.equal(result.unavailableReason, 'FETCH_FAILED');
    });
  });

  // =====================================================================
  // 9. EXPLICIT PROVIDER SELECTION & CONFIGURATION SANITIZATION (P0)
  // =====================================================================
  describe('9. Explicit Provider Selection & Configuration Sanitization', () => {
    let prevProvider, prevKey, prevRapid, prevHost;

    beforeEach(() => {
      prevProvider = process.env.FOOTBALL_API_PROVIDER;
      prevKey = process.env.FOOTBALL_API_KEY;
      prevRapid = process.env.RAPIDAPI_KEY;
      prevHost = process.env.RAPIDAPI_HOST;
    });

    afterEach(() => {
      if (prevProvider !== undefined) process.env.FOOTBALL_API_PROVIDER = prevProvider;
      else delete process.env.FOOTBALL_API_PROVIDER;
      if (prevKey !== undefined) process.env.FOOTBALL_API_KEY = prevKey;
      else delete process.env.FOOTBALL_API_KEY;
      if (prevRapid !== undefined) process.env.RAPIDAPI_KEY = prevRapid;
      else delete process.env.RAPIDAPI_KEY;
      if (prevHost !== undefined) process.env.RAPIDAPI_HOST = prevHost;
      else delete process.env.RAPIDAPI_HOST;
    });

    test('9a. Direct API-Sports mode (FOOTBALL_API_PROVIDER=direct)', () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = '  direct_key_abc123  '; // dengan whitespace

      const cfg = footballService.getProviderConfig();
      assert.equal(cfg.configured, true);
      assert.equal(cfg.provider, 'direct');
      assert.equal(cfg.baseUrl, 'https://v3.football.api-sports.io');
      assert.equal(cfg.headers['x-apisports-key'], 'direct_key_abc123', 'Whitespace harus di-trim');
      assert.equal(cfg.headers['x-rapidapi-key'], undefined);
    });

    test('9b. RapidAPI mode (FOOTBALL_API_PROVIDER=rapidapi)', () => {
      process.env.FOOTBALL_API_PROVIDER = 'rapidapi';
      process.env.RAPIDAPI_KEY = '  rapid_key_xyz987  ';
      process.env.RAPIDAPI_HOST = 'api-football-v1.p.rapidapi.com';

      const cfg = footballService.getProviderConfig();
      assert.equal(cfg.configured, true);
      assert.equal(cfg.provider, 'rapidapi');
      assert.equal(cfg.baseUrl, 'https://api-football-v1.p.rapidapi.com/v3');
      assert.equal(cfg.headers['x-rapidapi-key'], 'rapid_key_xyz987');
      assert.equal(cfg.headers['x-rapidapi-host'], 'api-football-v1.p.rapidapi.com');
      assert.equal(cfg.headers['x-apisports-key'], undefined);
    });

    test('9c. Legacy compatibility: Hanya FOOTBALL_API_KEY -> Direct API-Sports', () => {
      delete process.env.FOOTBALL_API_PROVIDER;
      delete process.env.RAPIDAPI_KEY;
      process.env.FOOTBALL_API_KEY = 'legacy_direct_key';

      const cfg = footballService.getProviderConfig();
      assert.equal(cfg.configured, true);
      assert.equal(cfg.provider, 'direct');
      assert.equal(cfg.baseUrl, 'https://v3.football.api-sports.io');
    });

    test('9d. Legacy compatibility: Hanya RAPIDAPI_KEY -> RapidAPI', () => {
      delete process.env.FOOTBALL_API_PROVIDER;
      delete process.env.FOOTBALL_API_KEY;
      process.env.RAPIDAPI_KEY = 'legacy_rapid_key';

      const cfg = footballService.getProviderConfig();
      assert.equal(cfg.configured, true);
      assert.equal(cfg.provider, 'rapidapi');
      assert.equal(cfg.baseUrl, 'https://api-football-v1.p.rapidapi.com/v3');
    });

    test('9e. Ambiguous config: Kedua credential tersedia tanpa FOOTBALL_API_PROVIDER -> Ditandai AMBIGUOUS_CONFIG', () => {
      delete process.env.FOOTBALL_API_PROVIDER;
      process.env.FOOTBALL_API_KEY = 'key_a';
      process.env.RAPIDAPI_KEY = 'key_b';

      const cfg = footballService.getProviderConfig();
      assert.equal(cfg.configured, false);
      assert.equal(cfg.error, 'AMBIGUOUS_CONFIG');

      const status = footballService.getFootballApiStatus();
      assert.equal(status.configured, false);
      assert.equal(status.connectionStatus, 'ambiguous');
    });

    test('9f. Provider tidak valid -> Ditandai INVALID_PROVIDER', () => {
      process.env.FOOTBALL_API_PROVIDER = 'unknown_vendor';
      process.env.FOOTBALL_API_KEY = 'some_key';

      const cfg = footballService.getProviderConfig();
      assert.equal(cfg.configured, false);
      assert.equal(cfg.error, 'INVALID_PROVIDER');
    });

    test('9g. Provider dipilih tetapi credential tidak tersedia -> Ditandai CREDENTIAL_MISSING', () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      delete process.env.FOOTBALL_API_KEY;

      const cfg = footballService.getProviderConfig();
      assert.equal(cfg.configured, false);
      assert.equal(cfg.error, 'CREDENTIAL_MISSING');
    });
  });

  // =====================================================================
  // 10. CACHE RECOVERY, VERSIONING & TODAY MATCH DISCOVERY (P1)
  // =====================================================================
  describe('10. Cache Recovery, Versioning & Today Match Discovery', () => {
    let prevProvider, prevKey, prevFetch;

    beforeEach(() => {
      prevProvider = process.env.FOOTBALL_API_PROVIDER;
      prevKey = process.env.FOOTBALL_API_KEY;
      prevFetch = global.fetch;
      footballService.clearFootballCache();
    });

    afterEach(() => {
      if (prevProvider !== undefined) process.env.FOOTBALL_API_PROVIDER = prevProvider;
      else delete process.env.FOOTBALL_API_PROVIDER;
      if (prevKey !== undefined) process.env.FOOTBALL_API_KEY = prevKey;
      else delete process.env.FOOTBALL_API_KEY;
      global.fetch = prevFetch;
      footballService.clearFootballCache();
    });

    test('10a. Cache versi lama (v1) diabaikan secara aman oleh v2 tanpa merusak watchlist', () => {
      const globalState = footballConfig.getGlobalFootballState();
      // Simulasikan cache lama tanpa cacheVersion
      globalState.sharedCache['fixtures:persib'] = {
        data: [],
        source: 'api-football',
        fetchedAt: new Date().toISOString(),
        expiresAt: Date.now() + 3600 * 1000 // masih aktif menurut waktu
        // cacheVersion tidak ada
      };
      footballConfig.saveGlobalFootballState({ sharedCache: globalState.sharedCache });

      const retrieved = footballConfig.getPersistentSharedCache('fixtures:persib');
      assert.equal(retrieved, null, 'Cache tanpa cacheVersion v2 harus diabaikan');
    });

    test('10b. Discovery jadwal hari ini (WIB) menemukan laga yang sedang LIVE atau sudah kickoff', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'valid_discovery_token';

      const nowWib = footballService.getWibDateParts(new Date());
      const todayDate = nowWib.isoDate;

      // Mock pertandingan hari ini (Melbourne Victory vs Persib Bandung, 14.45 WIB, status LIVE 1H)
      const mockTodayFixture = {
        fixture: {
          id: 998877,
          date: `${todayDate}T07:45:00.000Z`, // 14.45 WIB
          status: { short: '1H', long: 'First Half' },
          venue: { name: 'AAMI Park', city: 'Melbourne' }
        },
        league: { id: 17, name: 'AFC Champions League Two', season: 2026, round: 'Group Stage' },
        teams: {
          home: { id: 1122, name: 'Melbourne Victory' },
          away: { id: 2445, name: 'Persib Bandung' }
        },
        goals: { home: 1, away: 1 },
        score: {}
      };

      // Mock fetch: URL dengan from mengembalikan laga hari ini (tanpa parameter next)
      global.fetch = async (url) => {
        assert.ok(!url.includes('next='), 'Request normal TIDAK boleh menyertakan parameter next=');
        assert.ok(url.includes('from='), 'Request harus menyertakan parameter from=');
        assert.ok(url.includes('to='), 'Request harus menyertakan parameter to=');
        assert.ok(url.includes('timezone=Asia/Jakarta') || url.includes('timezone=Asia%2FJakarta'), 'Request harus menyertakan timezone=Asia/Jakarta');

        if (url.includes('team=2445')) {
          return {
            ok: true,
            status: 200,
            headers: new Map(),
            json: async () => ({
              errors: {},
              results: 1,
              response: [mockTodayFixture]
            })
          };
        }
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({
            errors: {},
            results: 0,
            response: []
          })
        };
      };

      const result = await footballService.fetchClubFixtures('persib');
      assert.equal(result.success, true);
      assert.equal(result.data.length, 1, 'Laga hari ini harus berhasil ditemukan');
      const found = result.data[0];
      assert.equal(found.id, '998877');
      assert.equal(found.status.isLive, true);
      assert.equal(found.homeTeam.name, 'Melbourne Victory');
      assert.equal(found.awayTeam.name, 'Persib Bandung');

      // Pastikan otomatis terdaftar ke Watchlist
      const wlEntry = footballConfig.getWatchlistEntry(998877);
      assert.ok(wlEntry, 'Laga hari ini harus otomatis terdaftar di Active Match Watchlist');
      assert.equal(wlEntry.state, 'LIVE');
    });

    test('10c. Discovery Manchester City H-1 tetap ditemukan melalui endpoint rentang tanggal (from & to)', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'valid_mancity_token';

      const now = Date.now();
      const tomorrowWib = footballScheduler.getTomorrowDateWib(footballService.getWibDateParts(now).isoDate);

      // Mock laga Manchester City vs RB Leipzig (besok malam)
      const mockCityUpcoming = {
        fixture: {
          id: 554433,
          date: `${tomorrowWib}T20:00:00.000Z`,
          status: { short: 'NS', long: 'Not Started' },
          venue: { name: 'Red Bull Arena', city: 'Leipzig' }
        },
        league: { id: 2, name: 'UEFA Champions League', season: 2026 },
        teams: {
          home: { id: 173, name: 'RB Leipzig' },
          away: { id: 50, name: 'Manchester City' }
        },
        goals: { home: null, away: null },
        score: {}
      };

      global.fetch = async (url) => {
        assert.ok(!url.includes('next='), 'Request normal TIDAK boleh menyertakan parameter next=');
        assert.ok(url.includes('from='), 'Request harus menyertakan parameter from=');
        assert.ok(url.includes('to='), 'Request harus menyertakan parameter to=');
        assert.ok(url.includes('timezone=Asia/Jakarta') || url.includes('timezone=Asia%2FJakarta'), 'Request harus menyertakan timezone=Asia/Jakarta');

        if (url.includes('team=50')) {
          return {
            ok: true,
            status: 200,
            headers: new Map(),
            json: async () => ({
              errors: {},
              results: 1,
              response: [mockCityUpcoming]
            })
          };
        }
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({
            errors: {},
            results: 0,
            response: []
          })
        };
      };

      const result = await footballService.fetchClubFixtures('mancity');
      assert.equal(result.success, true);
      assert.equal(result.data.length, 1);
      assert.equal(result.data[0].id, '554433');
      assert.equal(result.data[0].homeTeam.name, 'RB Leipzig');
      assert.equal(result.data[0].awayTeam.name, 'Manchester City');
    });

    test('10d. Health-check /status memperbarui status koneksi tanpa mengurangi kuota harian', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'health_check_token';

      global.fetch = async (url) => {
        if (url.includes('/status')) {
          return {
            ok: true,
            status: 200,
            headers: new Map([['x-ratelimit-requests-remaining', '88']]),
            json: async () => ({
              errors: {},
              results: 1,
              response: {
                account: { firstname: 'John', lastname: 'Doe' },
                subscription: { plan: 'Free', active: true },
                requests: { current: 12, limit_day: 100 }
              }
            })
          };
        }
        throw new Error(`Unexpected url: ${url}`);
      };

      const health = await footballService.checkProviderHealth();
      assert.equal(health.connected, true);
      assert.equal(health.plan, 'Free');
      assert.equal(health.requestsCurrent, 12);
      assert.equal(health.requestsLimitDay, 100);

      const status = footballService.getFootballApiStatus();
      assert.equal(status.status, 'Terhubung (Connected)');
      assert.equal(status.requestsRemaining, 88);
    });
  });

  describe('11. Free Tier API-Football Compatibility & Date Range Fixture Discovery', () => {
    beforeEach(() => {
      footballService.clearFootballCache();
      const gs = footballConfig.getGlobalFootballState();
      gs.watchlist = {};
      gs.sharedCache = {};
      gs.requestLog = [];
      footballConfig.saveGlobalFootballState({ watchlist: {}, sharedCache: {}, requestLog: [] });
    });

    test('11a. Pencarian fixture menggunakan parameter from, to, team, dan timezone=Asia/Jakarta tanpa next', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_free_key_1';

      let capturedUrl = null;
      global.fetch = async (url) => {
        capturedUrl = url;
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({
            errors: {},
            results: 0,
            response: []
          })
        };
      };

      await footballService.fetchClubFixtures('persib');

      assert.ok(capturedUrl, 'Fetch harus dipanggil');
      assert.ok(!capturedUrl.includes('next='), 'URL TIDAK boleh menyertakan parameter next');
      assert.ok(capturedUrl.includes('from='), 'URL harus menyertakan parameter from');
      assert.ok(capturedUrl.includes('to='), 'URL harus menyertakan parameter to');
      assert.ok(capturedUrl.includes('team=2445'), 'URL harus menyertakan ID Persib Bandung (2445)');
      assert.ok(capturedUrl.includes('timezone=Asia/Jakarta') || capturedUrl.includes('timezone=Asia%2FJakarta'), 'URL harus menyertakan timezone Asia/Jakarta');
    });

    test('11b. Persib Bandung dan Manchester City dicari secara terpisah dengan ID tim yang tepat', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_free_key_2';

      const queriedTeams = [];
      global.fetch = async (url) => {
        if (url.includes('team=2445')) queriedTeams.push('persib');
        if (url.includes('team=50')) queriedTeams.push('mancity');
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({ errors: {}, results: 0, response: [] })
        };
      };

      await footballService.fetchClubFixtures('persib');
      await footballService.fetchClubFixtures('mancity');

      assert.deepEqual(queriedTeams, ['persib', 'mancity'], 'Persib (2445) dan Man City (50) harus dicari secara terpisah');
    });

    test('11c. Pertandingan lintas kompetisi (Liga 1, ACL Two, EPL, UCL) tetap terdeteksi', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_free_key_3';

      const multiLeagueFixtures = [
        {
          fixture: { id: 101, date: '2026-11-10T12:00:00.000Z', status: { short: 'NS' } },
          league: { id: 800, name: 'BRI Liga 1 Indonesia' },
          teams: { home: { name: 'Persib Bandung' }, away: { name: 'Persebaya' } },
          goals: { home: null, away: null },
          score: {}
        },
        {
          fixture: { id: 102, date: '2026-11-20T12:00:00.000Z', status: { short: 'NS' } },
          league: { id: 17, name: 'AFC Champions League Two' },
          teams: { home: { name: 'Zhejiang FC' }, away: { name: 'Persib Bandung' } },
          goals: { home: null, away: null },
          score: {}
        }
      ];

      global.fetch = async () => ({
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({ errors: {}, results: 2, response: multiLeagueFixtures })
      });

      const res = await footballService.fetchClubFixtures('persib');
      assert.equal(res.success, true);
      assert.equal(res.data.length, 2);
      assert.equal(res.data[0].competition.name, 'BRI Liga 1 Indonesia');
      assert.equal(res.data[1].competition.name, 'AFC Champions League Two');
    });

    test('11d. Pertandingan hari ini yang sudah dimulai (LIVE 1H) tetap ditemukan dan didaftarkan ke Watchlist', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_free_key_4';

      const todayIso = footballService.getWibDateParts(Date.now()).isoDate;
      const liveFixture = {
        fixture: {
          id: 771122,
          date: `${todayIso}T08:00:00.000Z`,
          status: { short: '1H', long: 'First Half' }
        },
        league: { id: 17, name: 'AFC Champions League Two' },
        teams: { home: { name: 'Melbourne Victory' }, away: { name: 'Persib Bandung' } },
        goals: { home: 1, away: 0 },
        score: {}
      };

      global.fetch = async () => ({
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({ errors: {}, results: 1, response: [liveFixture] })
      });

      const res = await footballService.fetchClubFixtures('persib');
      assert.equal(res.data.length, 1);
      assert.equal(res.data[0].status.isLive, true);

      const wl = footballConfig.getWatchlistEntry(771122);
      assert.ok(wl, 'Laga live hari ini harus otomatis terdaftar di Active Match Watchlist');
      assert.equal(wl.state, 'LIVE');
    });

    test('11e. Penggabungan hasil tidak menghasilkan fixture duplikat (deduplikasi ID)', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_free_key_5';

      const duplicateFixtures = [
        {
          fixture: { id: 3001, date: '2026-11-15T12:00:00.000Z', status: { short: 'NS' } },
          league: { id: 800, name: 'BRI Liga 1' },
          teams: { home: { name: 'Persib Bandung' }, away: { name: 'Persis Solo' } },
          goals: { home: null, away: null },
          score: {}
        },
        {
          fixture: { id: 3001, date: '2026-11-15T12:00:00.000Z', status: { short: 'NS' } },
          league: { id: 800, name: 'BRI Liga 1' },
          teams: { home: { name: 'Persib Bandung' }, away: { name: 'Persis Solo' } },
          goals: { home: null, away: null },
          score: {}
        }
      ];

      global.fetch = async () => ({
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({ errors: {}, results: 2, response: duplicateFixtures })
      });

      const res = await footballService.fetchClubFixtures('persib');
      assert.equal(res.data.length, 1, 'Hasil harus terdeduplikasi menjadi tepat 1 fixture');
      assert.equal(res.data[0].id, '3001');
    });

    test('11f. Cache mencegah request pencarian yang berulang dalam rentang TTL', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_free_key_6';

      let fetchCount = 0;
      global.fetch = async () => {
        fetchCount++;
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({
            errors: {},
            results: 1,
            response: [{
              fixture: { id: 4001, date: '2026-11-25T12:00:00.000Z', status: { short: 'NS' } },
              league: { id: 800, name: 'BRI Liga 1' },
              teams: { home: { name: 'Persib' }, away: { name: 'Semen Padang' } },
              goals: { home: null, away: null },
              score: {}
            }]
          })
        };
      };

      const first = await footballService.fetchClubFixtures('persib');
      assert.equal(fetchCount, 1, 'Panggilan pertama harus memicu HTTP request');
      assert.equal(first.source, 'api-football');

      const second = await footballService.fetchClubFixtures('persib');
      assert.equal(fetchCount, 1, 'Panggilan kedua dalam TTL TIDAK boleh memicu HTTP request baru');
      assert.equal(second.source, 'cache');
      assert.equal(second.data.length, 1);
    });

    test('11g. Error API batasan paket (Free plans do not have access to Next) tidak dianggap sebagai hasil kosong', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_free_key_7';

      global.fetch = async () => ({
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({
          errors: { plan: 'Free plans do not have access to the Next parameter.' },
          results: 0,
          response: []
        })
      });

      const res = await footballService.fetchClubFixtures('persib');
      assert.equal(res.success, false, 'Error plan harus menandai result tidak sukses');
      assert.equal(res.unavailableReason, 'PLAN_RESTRICTION');

      const range = footballService.getSearchDateRange();
      const rangeKey = `fixtures:persib:${range.startDate}:${range.endDate}`;
      const cached = footballConfig.getPersistentSharedCache('fixtures:persib');
      assert.equal(cached, null, 'Error paket tidak boleh disimpan ke persistent cache');
      assert.equal(footballConfig.getPersistentSharedCache(rangeKey), null, 'Cache rentang tanggal juga tidak boleh menyimpan error');
    });

    test('11h. Rate limit HTTP 429 dan timeout ditangani secara aman', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_free_key_8';

      // Uji 1: Rate Limit 429
      global.fetch = async () => ({
        ok: false,
        status: 429,
        statusText: 'Too Many Requests',
        headers: new Map([['retry-after', '60']])
      });

      const res429 = await footballService.fetchClubFixtures('persib');
      assert.equal(res429.success, false);
      assert.equal(res429.unavailableReason, 'RATE_LIMITED');

      // Uji 2: Timeout (Reset rateLimit dan cache terlebih dahulu agar request diizinkan keluar)
      footballService.clearFootballCache();
      const gs = footballConfig.getGlobalFootballState();
      gs.rateLimit.isRateLimited = false;
      gs.rateLimit.resetAt = null;
      gs.requestLog = [];
      footballConfig.saveGlobalFootballState({ rateLimit: gs.rateLimit, requestLog: [] });

      global.fetch = async () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        throw err;
      };

      const resTimeout = await footballService.fetchClubFixtures('mancity');
      assert.equal(resTimeout.success, false);
      assert.equal(resTimeout.unavailableReason, 'FETCH_FAILED');
    });

    test('11i. Pengingat H (Persib) dan H-1 (Man City) tetap berfungsi dengan fixture rentang tanggal', async () => {
      const now = Date.now();
      const todayIso = footballService.getWibDateParts(now).isoDate;
      const tomorrowIso = footballScheduler.getTomorrowDateWib(todayIso);

      const persibToday = {
        id: 'fx-persib-range-today',
        clubKey: 'persib',
        competition: { id: 800, name: 'BRI Liga 1 Indonesia' },
        homeTeam: { name: 'Persib Bandung' },
        awayTeam: { name: 'Barito Putera' },
        kickOffUtc: `${todayIso}T12:00:00.000Z`,
        venue: 'GBLA',
        status: footballService.normalizeMatchStatus('NS')
      };

      const cityTomorrow = {
        id: 'fx-city-range-tomorrow',
        clubKey: 'mancity',
        competition: { id: 39, name: 'Premier League' },
        homeTeam: { name: 'Manchester City' },
        awayTeam: { name: 'Arsenal' },
        kickOffUtc: `${tomorrowIso}T16:30:00.000Z`,
        venue: 'Etihad Stadium',
        status: footballService.normalizeMatchStatus('NS')
      };

      const originalFetch = footballService.fetchClubFixtures;
      try {
        footballService.fetchClubFixtures = async (clubKey) => {
          if (clubKey === 'persib') return footballService.createFixturesResult([persibToday]);
          return footballService.createFixturesResult([cityTomorrow]);
        };

        const result = await footballScheduler.checkFootballForGuild(
          { guilds: { cache: new Map([[TEST_GUILD_ID, mockGuild]]) } },
          TEST_GUILD_ID,
          { allowMock: true }
        );

        assert.ok(result.remindersSent >= 1, 'Pengingat H/H-1 harus terkirim');
        assert.ok(footballConfig.isReminderSent(TEST_GUILD_ID, persibToday.id), 'Pengingat Persib hari H terkirim');
        assert.ok(footballConfig.isReminderSent(TEST_GUILD_ID, cityTomorrow.id), 'Pengingat Man City H-1 terkirim');
      } finally {
        footballService.fetchClubFixtures = originalFetch;
      }
    });

    test('11j. Active Match Watchlist memantau fixture hingga tuntas (FT) dan memicu laporan hasil', async () => {
      const now = Date.now();
      const todayIso = footballService.getWibDateParts(now).isoDate;

      const finishedFixture = {
        id: 'fx-range-ft-999',
        clubKey: 'persib',
        competition: { id: 800, name: 'BRI Liga 1 Indonesia', type: 'league', season: 2026 },
        homeTeam: { name: 'Persib Bandung' },
        awayTeam: { name: 'Semen Padang' },
        kickOffUtc: `${todayIso}T08:00:00.000Z`,
        venue: 'GBLA',
        status: footballService.normalizeMatchStatus('FT'),
        score: { home: 2, away: 0 },
        events: [{ time: 30, player: 'Ciro Alves', type: 'Goal' }]
      };

      footballConfig.registerWatchlistFixture(finishedFixture, { allowMock: true });

      const originalFetch = footballService.fetchClubFixtures;
      const originalFetchDetails = footballService.fetchMatchDetails;
      try {
        footballService.fetchClubFixtures = async () => [];
        footballService.fetchMatchDetails = async () => finishedFixture;

        const result = await footballScheduler.checkFootballForGuild(
          { guilds: { cache: new Map([[TEST_GUILD_ID, mockGuild]]) } },
          TEST_GUILD_ID,
          { allowMock: true }
        );

        assert.equal(result.reportsSent, 1, 'Laporan FT harus berhasil terkirim melalui Watchlist');
        assert.ok(footballConfig.isReportSent(TEST_GUILD_ID, finishedFixture.id));
      } finally {
        footballService.fetchClubFixtures = originalFetch;
        footballService.fetchMatchDetails = originalFetchDetails;
      }
    });

    test('11k. Tidak ada perubahan terhadap konfigurasi server Discord', () => {
      const template = templatesEngine.getTemplate('friends');
      assert.ok(template, 'Template Friends & Hangout harus utuh');
      assert.ok(template.categories.find(c => c.name === '📊 SERVER STATS'));
      assert.ok(template.categories.find(c => c.name === '🎮 ACTIVITIES'));
      assert.ok(template.roles.find(r => r.name === 'Administrator'));
      assert.ok(template.roles.find(r => r.name === 'VIP'));
    });
  });

  describe('12. Date Range Cache Isolation & Strict API Response Validation', () => {
    beforeEach(() => {
      footballService.clearFootballCache();
      const gs = footballConfig.getGlobalFootballState();
      gs.watchlist = {};
      gs.sharedCache = {};
      gs.requestLog = [];
      footballConfig.saveGlobalFootballState({ watchlist: {}, sharedCache: {}, requestLog: [] });
    });

    test('12a. Dua rentang tanggal berbeda menghasilkan request API terpisah', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_iso_1';

      const requestedUrls = [];
      global.fetch = async (url) => {
        requestedUrls.push(url);
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({ errors: {}, results: 0, response: [] })
        };
      };

      await footballService.fetchClubFixtures('persib', { from: '2026-11-05', to: '2026-12-05' });
      await footballService.fetchClubFixtures('persib', { from: '2026-11-06', to: '2026-12-06' });

      assert.equal(requestedUrls.length, 2, 'Harus menghasilkan tepat 2 pemanggilan API terpisah');
      assert.ok(requestedUrls[0].includes('from=2026-11-05'));
      assert.ok(requestedUrls[1].includes('from=2026-11-06'));
    });

    test('12b. Hasil rentang pertama tidak digunakan untuk rentang kedua', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_iso_2';

      const fixtureNov = {
        fixture: { id: 1101, date: '2026-11-10T12:00:00.000Z', status: { short: 'NS' } },
        league: { id: 800, name: 'BRI Liga 1' },
        teams: { home: { name: 'Persib Bandung' }, away: { name: 'Arema FC' } },
        goals: { home: null, away: null },
        score: {}
      };
      const fixtureDec = {
        fixture: { id: 1201, date: '2026-12-10T12:00:00.000Z', status: { short: 'NS' } },
        league: { id: 800, name: 'BRI Liga 1' },
        teams: { home: { name: 'Persib Bandung' }, away: { name: 'Persebaya' } },
        goals: { home: null, away: null },
        score: {}
      };

      global.fetch = async (url) => {
        if (url.includes('from=2026-11-01')) {
          return {
            ok: true,
            status: 200,
            headers: new Map(),
            json: async () => ({ errors: {}, results: 1, response: [fixtureNov] })
          };
        }
        if (url.includes('from=2026-12-01')) {
          return {
            ok: true,
            status: 200,
            headers: new Map(),
            json: async () => ({ errors: {}, results: 1, response: [fixtureDec] })
          };
        }
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({ errors: {}, results: 0, response: [] })
        };
      };

      const resNov = await footballService.fetchClubFixtures('persib', { from: '2026-11-01', to: '2026-11-30' });
      assert.equal(resNov.data.length, 1);
      assert.equal(resNov.data[0].id, '1101');

      const resDec = await footballService.fetchClubFixtures('persib', { from: '2026-12-01', to: '2026-12-31' });
      assert.equal(resDec.data.length, 1);
      assert.equal(resDec.data[0].id, '1201', 'Rentang kedua harus mengembalikan fixture Desember, BUKAN fixture November dari cache');
    });

    test('12c. In-flight request berbeda rentang tanggal tidak saling berbagi promise', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_iso_3';

      let fetchInvocations = 0;
      global.fetch = async (url) => {
        fetchInvocations++;
        await new Promise(resolve => setTimeout(resolve, 30));
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({ errors: {}, results: 0, response: [] })
        };
      };

      // Jalankan dua pemanggilan paralel dengan rentang tanggal berbeda
      const p1 = footballService.fetchClubFixtures('persib', { from: '2026-11-05', to: '2026-12-05' });
      const p2 = footballService.fetchClubFixtures('persib', { from: '2026-11-06', to: '2026-12-06' });

      await Promise.all([p1, p2]);
      assert.equal(fetchInvocations, 2, 'Dua request in-flight beda rentang harus memicu 2 request terpisah');
    });

    test('12d. Request dengan klub dan rentang tanggal sama tetap menggunakan single-flight', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_iso_4';

      let fetchInvocations = 0;
      global.fetch = async (url) => {
        fetchInvocations++;
        await new Promise(resolve => setTimeout(resolve, 30));
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({
            errors: {},
            results: 1,
            response: [{
              fixture: { id: 5001, date: '2026-11-15T12:00:00.000Z', status: { short: 'NS' } },
              league: { id: 800, name: 'BRI Liga 1' },
              teams: { home: { name: 'Persib' }, away: { name: 'Persija' } },
              goals: { home: null, away: null },
              score: {}
            }]
          })
        };
      };

      // Jalankan dua pemanggilan paralel dengan rentang tanggal SAMA persis
      const p1 = footballService.fetchClubFixtures('persib', { from: '2026-11-05', to: '2026-12-05' });
      const p2 = footballService.fetchClubFixtures('persib', { from: '2026-11-05', to: '2026-12-05' });

      const [r1, r2] = await Promise.all([p1, p2]);
      assert.equal(fetchInvocations, 1, 'Request bersamaan dengan rentang sama harus disatukan (single-flight)');
      assert.equal(r1.data[0].id, '5001');
      assert.equal(r2.data[0].id, '5001');
    });

    test('12e. Legacy cache tidak digunakan untuk mengembalikan hasil rentang yang tidak diketahui', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_iso_5';

      // Masukkan cache lama pada key legacy tanpa rentang tanggal
      const globalState = footballConfig.getGlobalFootballState();
      globalState.sharedCache['fixtures:persib'] = {
        data: [{
          id: 'stale-legacy-fx-99',
          clubKey: 'persib',
          competition: { name: 'Legacy Old League' },
          homeTeam: { name: 'Old Persib' },
          awayTeam: { name: 'Old Opponent' },
          kickOffUtc: '2026-11-01T12:00:00.000Z',
          status: { short: 'NS' }
        }],
        cacheVersion: 'v2',
        source: 'api-football',
        fetchedAt: new Date().toISOString(),
        expiresAt: Date.now() + 3600 * 1000
      };
      footballConfig.saveGlobalFootballState({ sharedCache: globalState.sharedCache });

      let fetchCalled = false;
      global.fetch = async () => {
        fetchCalled = true;
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({
            errors: {},
            results: 1,
            response: [{
              fixture: { id: 7001, date: '2026-11-20T12:00:00.000Z', status: { short: 'NS' } },
              league: { id: 800, name: 'BRI Liga 1' },
              teams: { home: { name: 'Persib' }, away: { name: 'Madura' } },
              goals: { home: null, away: null },
              score: {}
            }]
          })
        };
      };

      const result = await footballService.fetchClubFixtures('persib', { from: '2026-11-15', to: '2026-12-15' });
      assert.equal(fetchCalled, true, 'Request rentang spesifik TIDAK boleh mengambil cache legacy');
      assert.equal(result.data[0].id, '7001');
      assert.notEqual(result.data[0].id, 'stale-legacy-fx-99');
    });

    test('12f. Persistent cache hanya digunakan jika key rentang tanggal cocok', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_iso_6';

      const cachedFixture = {
        id: 'persisted-fx-12f',
        clubKey: 'persib',
        source: 'api-football',
        competition: { name: 'BRI Liga 1' },
        homeTeam: { name: 'Persib' },
        awayTeam: { name: 'PSM' },
        kickOffUtc: '2026-11-18T12:00:00.000Z',
        status: footballService.normalizeMatchStatus('NS')
      };

      // Simpan persistent cache dengan rangeKey spesifik
      const targetRangeKey = 'fixtures:persib:2026-11-10:2026-12-10';
      footballConfig.savePersistentSharedCache(targetRangeKey, {
        data: [cachedFixture],
        source: 'persistent-cache',
        isMock: false,
        fetchedAt: new Date().toISOString(),
        expiresAt: Date.now() + 3600 * 1000,
        startDate: '2026-11-10',
        endDate: '2026-12-10'
      });

      let fetchCount = 0;
      global.fetch = async () => {
        fetchCount++;
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({ errors: {}, results: 0, response: [] })
        };
      };

      // Query 1: Rentang cocok persis -> menggunakan persistent cache (0 fetch)
      const resHit = await footballService.fetchClubFixtures('persib', { from: '2026-11-10', to: '2026-12-10' });
      assert.equal(fetchCount, 0, 'Rentang yang cocok harus langsung membaca persistent cache');
      assert.equal(resHit.source, 'persistent-cache');
      assert.equal(resHit.data[0].id, 'persisted-fx-12f');

      // Query 2: Rentang berbeda -> harus memanggil API (1 fetch)
      const resMiss = await footballService.fetchClubFixtures('persib', { from: '2026-11-11', to: '2026-12-11' });
      assert.equal(fetchCount, 1, 'Rentang berbeda harus memicu API baru');
      assert.equal(resMiss.resultsCount, 0);
    });

    test('12g. Respons Fixtures tanpa array response tidak dianggap sebagai hasil kosong yang valid', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_iso_7';

      // Respons salah: objek tanpa properti 'response'
      global.fetch = async () => ({
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({
          get: 'fixtures',
          results: 0
          // response array sengaja hilang
        })
      });

      const res = await footballService.fetchClubFixtures('persib', { from: '2026-11-05', to: '2026-12-05' });
      assert.equal(res.success, false, 'Respons tanpa array response HARUS ditandai gagal');
      assert.ok(res.unavailableReason === 'INVALID_RESPONSE' || res.unavailableReason === 'FETCH_FAILED');
      assert.equal(res.httpStatus, 502);

      // Pastikan TIDAK disimpan ke cache
      const rangeKey = 'fixtures:persib:2026-11-05:2026-12-05';
      assert.equal(footballConfig.getPersistentSharedCache(rangeKey), null, 'Kegagalan format provider tidak boleh dicache');
    });

    test('12h. Respons kosong yang valid tetap dapat di-cache sesuai TTL', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_iso_8';

      // Respons sah: response adalah array kosong [] dan errors adalah {}
      global.fetch = async () => ({
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({
          get: 'fixtures',
          errors: {},
          results: 0,
          response: []
        })
      });

      const now = Date.now();
      const res = await footballService.fetchClubFixtures('persib', { from: '2026-11-05', to: '2026-12-05' });
      assert.equal(res.success, true, 'Hasil kosong sah dengan response: [] harus dianggap sukses');
      assert.equal(res.data.length, 0);

      const rangeKey = 'fixtures:persib:2026-11-05:2026-12-05';
      const cached = footballConfig.getPersistentSharedCache(rangeKey);
      assert.ok(cached, 'Hasil kosong sah harus tersimpan di persistent cache');
      assert.equal(cached.startDate, '2026-11-05');
      assert.equal(cached.endDate, '2026-12-05');
      const ttlMs = cached.expiresAt - now;
      assert.ok(ttlMs <= 16 * 60 * 1000, 'TTL hasil kosong sah harus ~15 menit');
      assert.ok(ttlMs >= 14 * 60 * 1000);
    });
  });

  describe('13. Smart Failure Backoff & Budget Isolation', () => {
    beforeEach(() => {
      footballService.clearFootballCache();
      footballConfig.clearFailureCooldowns();
      footballConfig.saveGlobalFootballState({
        requestLog: [],
        healthCheckLog: [],
        failureCooldowns: {},
        rateLimit: {
          provider: 'API-Football',
          requestsLimit: null,
          requestsRemaining: null,
          lastReadAt: null,
          retryAfter: 0,
          resetAt: null,
          isRateLimited: false,
          mode: 'normal'
        },
        connectionHealth: {
          status: 'unverified',
          lastCheckedAt: null,
          lastSuccessfulSyncAt: null,
          lastError: null,
          provider: null
        }
      });
    });

    test('13a. /status tidak memakai jatah regular budget', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_status_reg';

      global.fetch = async () => ({
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({
          response: {
            subscription: { plan: 'Free', active: true },
            requests: { current: 5, limit_day: 100 }
          }
        })
      });

      const initialCount = footballConfig.getRollingRequestCount();
      await footballService.checkProviderHealth();
      const postCount = footballConfig.getRollingRequestCount();
      assert.equal(postCount, initialCount, 'Panggilan /status TIDAK boleh menambah requestLog internal');
      assert.equal(footballConfig.getHealthCheckCount(), 1, 'Panggilan /status dicatat di healthCheckLog terpisah');
    });

    test('13b. /status tidak memakai jatah priority budget', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_status_prio';

      // Simulasikan budget reguler penuh (60/60)
      const now = Date.now();
      const logs = Array(60).fill(now);
      footballConfig.saveGlobalFootballState({ requestLog: logs });

      assert.equal(footballConfig.getRollingRequestCount(), 60);

      global.fetch = async () => ({
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({
          response: {
            subscription: { plan: 'Free', active: true },
            requests: { current: 10, limit_day: 100 }
          }
        })
      });

      // Health-check harus tetap berjalan tanpa memakan jatah prioritas 20
      const health = await footballService.checkProviderHealth({ forceRefresh: true });
      assert.equal(health.connected, true);
      assert.equal(footballConfig.getRollingRequestCount(), 60, 'Request count harus tetap 60, tidak boleh naik ke 61');
    });

    test('13c. Health-check tetap dibatasi oleh cache 15 menit', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_status_cache';

      let fetchCount = 0;
      global.fetch = async () => {
        fetchCount++;
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({
            response: {
              subscription: { plan: 'Free', active: true },
              requests: { current: 1, limit_day: 100 }
            }
          })
        };
      };

      await footballService.checkProviderHealth();
      await footballService.checkProviderHealth();
      await footballService.checkProviderHealth();

      assert.equal(fetchCount, 1, 'Health-check berulang harus dilayani dari cache 15 menit');
    });

    test('13d. Health-check simultan menggunakan single-flight', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_status_sf';

      let fetchInvocations = 0;
      global.fetch = async () => {
        fetchInvocations++;
        await new Promise(r => setTimeout(r, 40));
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({
            response: {
              subscription: { plan: 'Free', active: true },
              requests: { current: 2, limit_day: 100 }
            }
          })
        };
      };

      const [h1, h2, h3] = await Promise.all([
        footballService.checkProviderHealth({ forceRefresh: true }),
        footballService.checkProviderHealth({ forceRefresh: true }),
        footballService.checkProviderHealth({ forceRefresh: true })
      ]);

      assert.equal(fetchInvocations, 1, 'Health-check simultan harus menggunakan single-flight');
      assert.equal(h1.connected, true);
      assert.equal(h2.connected, true);
      assert.equal(h3.connected, true);
    });

    test('13e. Fixture failure tidak mengirim ulang request sebelum cooldown berakhir', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_fail_cd';

      let fetchCalls = 0;
      global.fetch = async () => {
        fetchCalls++;
        const err = new Error('Connection refused');
        err.code = 'ECONNREFUSED';
        throw err;
      };

      // Panggilan 1: Gagal dan memicu cooldown
      const res1 = await footballService.fetchClubFixtures('persib', { from: '2026-11-05', to: '2026-12-05' });
      assert.equal(res1.success, false);
      assert.equal(fetchCalls, 1);

      // Panggilan 2: Harus langsung diblokir oleh cooldown tanpa HTTP fetch
      const res2 = await footballService.fetchClubFixtures('persib', { from: '2026-11-05', to: '2026-12-05' });
      assert.equal(res2.success, false);
      assert.equal(res2.inCooldown, true);
      assert.equal(fetchCalls, 1, 'Fetch kedua harus dilewati karena masih dalam cooldown');
    });

    test('13f. Network timeout memicu failure cooldown', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_fail_timeout';

      global.fetch = async () => {
        const timeoutErr = new Error('Request timeout setelah 10000ms');
        timeoutErr.name = 'AbortError';
        timeoutErr.code = 'ETIMEDOUT';
        timeoutErr.status = 504;
        throw timeoutErr;
      };

      const res = await footballService.fetchClubFixtures('persib', { from: '2026-11-05', to: '2026-12-05' });
      assert.equal(res.success, false);
      assert.equal(res.failureCategory, 'NETWORK_TIMEOUT');

      const cd = footballConfig.getFailureCooldown('failure:fixtures:persib:2026-11-05:2026-12-05');
      assert.ok(cd, 'Failure cooldown harus tercatat di persistent state');
      assert.equal(cd.category, 'NETWORK_TIMEOUT');
      assert.ok(cd.retryAfter > Date.now());
    });

    test('13g. HTTP 429 menghormati Retry-After', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_fail_429';

      global.fetch = async () => ({
        ok: false,
        status: 429,
        statusText: 'Too Many Requests',
        headers: new Map([['retry-after', '120']])
      });

      const now = Date.now();
      const res = await footballService.fetchClubFixtures('persib', { from: '2026-11-05', to: '2026-12-05' });
      assert.equal(res.success, false);
      assert.equal(res.unavailableReason, 'RATE_LIMITED');

      const cd = footballConfig.getFailureCooldown('failure:fixtures:persib:2026-11-05:2026-12-05');
      assert.ok(cd);
      assert.equal(cd.category, 'RATE_LIMITED');
      // Retry-after 120s -> ~120000ms
      assert.ok(cd.retryAfter >= now + 119000);
    });

    test('13h. HTTP 401/403 tidak menyebabkan retry setiap menit', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'invalid_key';

      global.fetch = async () => ({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        headers: new Map()
      });

      const now = Date.now();
      const res = await footballService.fetchClubFixtures('persib', { from: '2026-11-05', to: '2026-12-05' });
      assert.equal(res.success, false);
      assert.equal(res.unavailableReason, 'UNAUTHORIZED');

      const cd = footballConfig.getFailureCooldown('failure:fixtures:persib:2026-11-05:2026-12-05');
      assert.ok(cd);
      assert.equal(cd.category, 'UNAUTHORIZED');
      // Cooldown minimal 15 menit
      assert.ok(cd.retryAfter >= now + 14 * 60 * 1000);
    });

    test('13i. PLAN_RESTRICTION tidak menyebabkan retry setiap menit', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_plan';

      global.fetch = async () => ({
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({
          errors: { plan: 'Free plans do not have access to this feature' },
          results: 0,
          response: []
        })
      });

      const now = Date.now();
      const res = await footballService.fetchClubFixtures('persib', { from: '2026-11-05', to: '2026-12-05' });
      assert.equal(res.success, false);
      assert.equal(res.unavailableReason, 'PLAN_RESTRICTION');

      const cd = footballConfig.getFailureCooldown('failure:fixtures:persib:2026-11-05:2026-12-05');
      assert.ok(cd);
      assert.equal(cd.category, 'PLAN_RESTRICTION');
      // Cooldown minimal 30 menit
      assert.ok(cd.retryAfter >= now + 29 * 60 * 1000);
    });

    test('13j. Successful fixture response membersihkan cooldown terkait', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_success_clean';

      const key = 'failure:fixtures:persib:2026-11-05:2026-12-05';
      footballConfig.setFailureCooldown(key, {
        category: 'NETWORK_TIMEOUT',
        retryAfter: Date.now() + 60000,
        failedAt: Date.now()
      });

      assert.ok(footballConfig.getFailureCooldown(key));

      // Berhasil fetch dengan forceRefresh=true
      global.fetch = async () => ({
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({
          errors: {},
          results: 1,
          response: [{
            fixture: { id: 8881, date: '2026-11-15T12:00:00.000Z', status: { short: 'NS' } },
            league: { id: 800, name: 'BRI Liga 1' },
            teams: { home: { name: 'Persib Bandung' }, away: { name: 'Persik' } },
            goals: { home: null, away: null },
            score: {}
          }]
        })
      });

      const res = await footballService.fetchClubFixtures('persib', {
        from: '2026-11-05',
        to: '2026-12-05',
        forceRefresh: true
      });
      assert.equal(res.success, true);
      assert.equal(footballConfig.getFailureCooldown(key), null, 'Cooldown harus dihapus setelah fetch berhasil');
    });

    test('13k. Cooldown Persib tidak memblokir Manchester City', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_club_iso';

      // Pasang cooldown khusus Persib
      footballConfig.setFailureCooldown('failure:fixtures:persib:2026-11-05:2026-12-05', {
        category: 'NETWORK_TIMEOUT',
        retryAfter: Date.now() + 60000,
        failedAt: Date.now()
      });

      let mancityFetched = false;
      global.fetch = async (url) => {
        if (url.includes('team=50')) {
          mancityFetched = true;
          return {
            ok: true,
            status: 200,
            headers: new Map(),
            json: async () => ({ errors: {}, results: 0, response: [] })
          };
        }
        throw new Error('Should not be called');
      };

      const cityRes = await footballService.fetchClubFixtures('mancity', { from: '2026-11-05', to: '2026-12-05' });
      assert.equal(cityRes.success, true);
      assert.equal(mancityFetched, true, 'Manchester City harus tetap dapat memanggil API');
    });

    test('13l. Cooldown date range berbeda tidak saling tercampur', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_range_cd';

      footballConfig.setFailureCooldown('failure:fixtures:persib:2026-11-01:2026-11-30', {
        category: 'NETWORK_TIMEOUT',
        retryAfter: Date.now() + 60000,
        failedAt: Date.now()
      });

      let decFetched = false;
      global.fetch = async (url) => {
        if (url.includes('from=2026-12-01')) {
          decFetched = true;
          return {
            ok: true,
            status: 200,
            headers: new Map(),
            json: async () => ({ errors: {}, results: 0, response: [] })
          };
        }
        throw new Error('Unexpected URL');
      };

      const decRes = await footballService.fetchClubFixtures('persib', { from: '2026-12-01', to: '2026-12-31' });
      assert.equal(decRes.success, true);
      assert.equal(decFetched, true, 'Rentang Desember tidak boleh terblokir oleh cooldown November');
    });

    test('13m. BUDGET_EXHAUSTED tidak melakukan HTTP fetch', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_budget_exhaust';

      // Isi requestLog dengan 60 request aktif
      const now = Date.now();
      footballConfig.saveGlobalFootballState({
        requestLog: Array(60).fill(now)
      });

      let fetchInvoked = false;
      global.fetch = async () => {
        fetchInvoked = true;
        return { ok: true, status: 200, headers: new Map(), json: async () => ({}) };
      };

      const res = await footballService.fetchClubFixtures('persib', { from: '2026-11-05', to: '2026-12-05' });
      assert.equal(res.success, false);
      assert.equal(res.unavailableReason, 'BUDGET_EXHAUSTED');
      assert.equal(fetchInvoked, false, 'HTTP fetch TIDAK boleh dipanggil saat budget habis');
    });

    test('13n. BUDGET_EXHAUSTED tidak menambah requestLog', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_budget_no_add';

      const now = Date.now();
      footballConfig.saveGlobalFootballState({
        requestLog: Array(60).fill(now)
      });

      assert.equal(footballConfig.getRollingRequestCount(), 60);

      await footballService.fetchClubFixtures('persib', { from: '2026-11-05', to: '2026-12-05' });
      await footballService.fetchClubFixtures('mancity', { from: '2026-11-05', to: '2026-12-05' });

      assert.equal(footballConfig.getRollingRequestCount(), 60, 'requestLog harus tetap 60, tidak bertambah');
    });

    test('13o. Regular budget tetap 60 dan priority reserve tetap 20', () => {
      assert.equal(footballConfig.MAX_ROLLING_REQUESTS, 80);
      assert.equal(footballConfig.RESERVED_PRIORITY_REQUESTS, 20);

      const now = Date.now();
      // Tes saat count = 59: reguler diizinkan
      footballConfig.saveGlobalFootballState({ requestLog: Array(59).fill(now) });
      assert.equal(footballConfig.isApiBudgetAvailable(false).allowed, true);

      // Tes saat count = 60: reguler ditolak, prioritas diizinkan
      footballConfig.saveGlobalFootballState({ requestLog: Array(60).fill(now) });
      assert.equal(footballConfig.isApiBudgetAvailable(false).allowed, false);
      assert.equal(footballConfig.isApiBudgetAvailable(true).allowed, true);

      // Tes saat count = 80: prioritas pun ditolak
      footballConfig.saveGlobalFootballState({ requestLog: Array(80).fill(now) });
      assert.equal(footballConfig.isApiBudgetAvailable(true).allowed, false);
    });

    test('13p. Admin status command tidak menghabiskan reserved match-report budget', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_status_no_deplete';

      // Misal count saat ini 60/60
      const now = Date.now();
      footballConfig.saveGlobalFootballState({ requestLog: Array(60).fill(now) });

      global.fetch = async () => ({
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({
          response: {
            subscription: { plan: 'Free', active: true },
            requests: { current: 5, limit_day: 100 }
          }
        })
      });

      // Jalankan health check beberapa kali
      await footballService.checkProviderHealth({ forceRefresh: true });
      await footballService.checkProviderHealth({ forceRefresh: true });

      // Sisa kuota prioritas tetap 20 (80 - 60 = 20)
      const count = footballConfig.getRollingRequestCount();
      assert.equal(count, 60, 'Health check tidak boleh menggerogoti priority reserve');
      assert.equal(footballConfig.isApiBudgetAvailable(true).allowed, true);
    });

    test('13q. Rolling budget tidak di-reset otomatis berdasarkan provider quota', () => {
      const now = Date.now();
      footballConfig.saveGlobalFootballState({ requestLog: Array(45).fill(now) });

      // Provider mengembalikan respons kuota baru
      footballConfig.updateRateLimitInfo({
        requestsRemaining: 98,
        requestsLimit: 100
      });

      // requestLog lokal tidak boleh di-reset begitu saja
      assert.equal(footballConfig.getRollingRequestCount(), 45);
    });

    test('13r. Restart recovery tidak menghapus Active Match Watchlist', () => {
      const fixtureNov = {
        id: 'fx-watchlist-restart-1',
        clubKey: 'persib',
        kickOffUtc: new Date(Date.now() + 3600000).toISOString(),
        status: { short: 'NS', isFinished: false, isLive: false },
        homeTeam: { name: 'Persib' },
        awayTeam: { name: 'Persija' },
        competition: { name: 'Liga 1' }
      };

      footballConfig.registerWatchlistFixture(fixtureNov);
      const entryBefore = footballConfig.getWatchlistEntry('fx-watchlist-restart-1');
      assert.ok(entryBefore);

      // Simulasikan pembacaan ulang global state
      const globalState = footballConfig.getGlobalFootballState();
      assert.ok(globalState.watchlist['fx-watchlist-restart-1']);
      assert.equal(globalState.watchlist['fx-watchlist-restart-1'].clubKey, 'persib');
    });

    test('13s. Match report masih dapat dikirim menggunakan priority budget', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_report_prio';

      // Simulasikan budget reguler penuh (60/60)
      const now = Date.now();
      footballConfig.saveGlobalFootballState({ requestLog: Array(60).fill(now) });

      global.fetch = async (url) => {
        if (url.includes('/fixtures?id=')) {
          return {
            ok: true,
            status: 200,
            headers: new Map(),
            json: async () => ({
              response: [{
                fixture: { id: 991, date: '2026-11-05T12:00:00.000Z', status: { short: 'FT' } },
                league: { id: 800, name: 'BRI Liga 1' },
                teams: { home: { id: 2445, name: 'Persib Bandung' }, away: { id: 10134, name: 'Persija Jakarta' } },
                goals: { home: 3, away: 1 },
                score: { fulltime: { home: 3, away: 1 } }
              }]
            })
          };
        }
        throw new Error('Unexpected URL');
      };

      // fetchFixtureById menggunakan jalur prioritas (isPriority=true)
      const detail = await footballService.fetchFixtureById('991', 'persib');
      assert.ok(detail, 'Detail fixture harus berhasil diambil menggunakan priority budget');
      assert.equal(detail.status.code, 'FT');
      assert.equal(footballConfig.getRollingRequestCount(), 61, 'Request prioritas berhasil dicatat');
    });

    test('13t. Scheduler tidak membuat banyak timer atau retry ganda', () => {
      const mockClient = { guilds: { cache: new Map() } };
      footballScheduler.startFootballScheduler(mockClient);
      assert.equal(footballScheduler.isSchedulerActive(), true);

      // Panggil start ulang kedua kali
      footballScheduler.startFootballScheduler(mockClient);
      assert.equal(footballScheduler.isSchedulerActive(), true);

      footballScheduler.stopFootballScheduler();
      assert.equal(footballScheduler.isSchedulerActive(), false);
    });

    test('13u. parseRetryAfter mendukung delta-seconds dan HTTP-date', () => {
      assert.equal(footballService.parseRetryAfter('120'), 120);
      assert.equal(footballService.parseRetryAfter(' 45 '), 45);
      assert.equal(footballService.parseRetryAfter('0'), 1, '0 detik dinormalisasi ke minimum 1s');
      assert.equal(footballService.parseRetryAfter('-10'), 1, 'Nilai negatif dinormalisasi ke minimum 1s');
      assert.equal(footballService.parseRetryAfter('invalid-header'), null);
      assert.equal(footballService.parseRetryAfter(''), null);
      assert.equal(footballService.parseRetryAfter(null), null);
      assert.equal(footballService.parseRetryAfter(undefined), null);
      assert.equal(footballService.parseRetryAfter('   '), null);

      // Non-finite dan nilai invalid
      assert.equal(footballService.parseRetryAfter('Infinity'), null, 'Infinity harus ditolak');
      assert.equal(footballService.parseRetryAfter('-Infinity'), null, '-Infinity harus ditolak');
      assert.equal(footballService.parseRetryAfter('1e309'), null, '1e309 (float overflow) harus ditolak');
      assert.equal(footballService.parseRetryAfter('-1e309'), null, '-1e309 (float overflow) harus ditolak');
      assert.equal(footballService.parseRetryAfter('1e308'), null, '1e308 (> max safe window) harus ditolak');
      assert.equal(footballService.parseRetryAfter('-1e308'), null, '-1e308 harus ditolak');
      assert.equal(footballService.parseRetryAfter('NaN'), null, 'NaN harus ditolak');

      // HTTP-date di masa depan (60 detik ke depan)
      const futureHttpDate = new Date(Date.now() + 60000).toUTCString();
      const parsedSeconds = footballService.parseRetryAfter(futureHttpDate);
      assert.ok(parsedSeconds >= 55 && parsedSeconds <= 65, `HTTP-date harus dikonversi ke detik (~60s), didapat: ${parsedSeconds}`);

      // HTTP-date di masa depan yang terlalu jauh (> 7 hari / tahun 2099)
      const distantHttpDate = new Date(Date.now() + 30 * 86400 * 1000).toUTCString();
      assert.equal(footballService.parseRetryAfter(distantHttpDate), null, 'HTTP-date 30 hari ke depan harus ditolak');
      assert.equal(footballService.parseRetryAfter('Fri, 31 Dec 2099 23:59:59 GMT'), null, 'HTTP-date tahun 2099 harus ditolak');
    });

    test('13v. Subcommand /football-setup status 100% read-only tanpa HTTP fetch atau mutasi log', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_readonly_status';

      footballConfig.saveGuildFootballConfig(TEST_GUILD_ID, {
        enabled: true,
        channelId: mockTargetChannel.id
      });

      // Simpan data fixture sebelumnya di state guild
      footballConfig.saveGuildFootballState(TEST_GUILD_ID, {
        fixturesCache: [{
          id: 'prev-fx-1',
          clubKey: 'persib',
          kickOffUtc: new Date(Date.now() + 86400000).toISOString(),
          status: { short: 'NS', isFinished: false, isLive: false },
          homeTeam: { name: 'Persib Bandung' },
          awayTeam: { name: 'Persebaya' },
          competition: { name: 'BRI Liga 1' },
          formattedDateId: 'Sabtu, 20 Nov 2026',
          timeWib: '15.30 WIB'
        }]
      });

      let fetchCalled = false;
      global.fetch = async () => {
        fetchCalled = true;
        throw new Error('fetch() TIDAK BOLEH dipanggil selama /football-setup status');
      };

      const initialRolling = footballConfig.getRollingRequestCount();
      const initialHealthCount = footballConfig.getHealthCheckCount();

      let replyData = null;
      const adminInteraction = {
        guild: mockGuild,
        user: { id: 'admin-1', tag: 'Admin#0001' },
        member: { id: 'admin-1', permissions: { has: () => true } },
        options: { getSubcommand: () => 'status' },
        deferred: false,
        replied: false,
        deferReply: async () => {},
        editReply: async (p) => { replyData = p; }
      };

      await footballSetupCmd.execute(adminInteraction);

      assert.equal(fetchCalled, false, 'global.fetch tidak boleh dipanggil');
      assert.equal(footballConfig.getRollingRequestCount(), initialRolling, 'requestLog tidak boleh bertambah');
      assert.equal(footballConfig.getHealthCheckCount(), initialHealthCount, 'healthCheckLog tidak boleh bertambah');
      assert.ok(replyData, 'Response status embed harus dihasilkan');
      assert.ok(replyData.embeds[0].data.description.includes('Status Fitur'));
      assert.ok(replyData.embeds[0].data.fields[0].value.includes('Persib Bandung'), 'Menampilkan data fixture dari cache');
    });

    test('13w. Fixture detail failure memicu cooldown dan exponential backoff per-fixture', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_fixture_detail_cd';

      const fixId = 'detail-fx-99';
      let fetchCount = 0;
      global.fetch = async () => {
        fetchCount++;
        const timeoutErr = new Error('Gateway Timeout');
        timeoutErr.status = 504;
        timeoutErr.code = 'ETIMEDOUT';
        throw timeoutErr;
      };

      // Panggilan 1: Gagal timeout
      const res1 = await footballService.fetchFixtureById(fixId, 'persib');
      assert.equal(res1.success, false);
      assert.equal(fetchCount, 1);
      assert.equal(res1.failureCategory, 'NETWORK_TIMEOUT');

      const cd1 = footballConfig.getFailureCooldown(`failure:fixture_detail:${fixId}`);
      assert.ok(cd1);
      assert.equal(cd1.consecutiveFailures, 1);

      // Panggilan 2: Sebelum cooldown habis, harus langsung ditolak tanpa HTTP fetch
      const res2 = await footballService.fetchFixtureById(fixId, 'persib');
      assert.equal(res2.success, false);
      assert.equal(res2.inCooldown, true);
      assert.equal(fetchCount, 1, 'HTTP fetch kedua harus dilewati karena masih dalam cooldown');

      // Majukan waktu melewati retryAfter
      const state = footballConfig.getGlobalFootballState();
      state.failureCooldowns[`failure:fixture_detail:${fixId}`].retryAfter = Date.now() - 1000;
      footballConfig.saveGlobalFootballState({ failureCooldowns: state.failureCooldowns });

      // Panggilan 3: Cooldown habis, fetch kembali dijalankan dan gagal lagi -> consecutive failure naik ke 2!
      const res3 = await footballService.fetchFixtureById(fixId, 'persib');
      assert.equal(res3.success, false);
      assert.equal(fetchCount, 2);

      const cd3 = footballConfig.getFailureRecord(`failure:fixture_detail:${fixId}`);
      assert.ok(cd3);
      assert.equal(cd3.consecutiveFailures, 2, 'consecutiveFailures harus bertambah ke 2');
    });

    test('13x. Watchlist scheduler menjadwalkan nextPollAt saat fetch detail gagal mencegah spam 60s', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_watchlist_backoff';

      const fixId = 'watchlist-spam-prevent-1';
      const kickOff = new Date(Date.now() + 10 * 60 * 1000).toISOString(); // 10 menit lagi (PRE_MATCH)

      footballConfig.registerWatchlistFixture({
        id: fixId,
        clubKey: 'persib',
        kickOffUtc: kickOff,
        status: { short: 'NS', isFinished: false, isLive: false },
        homeTeam: { name: 'Persib' },
        awayTeam: { name: 'Madura United' },
        competition: { name: 'Liga 1' }
      });

      let detailFetchCalls = 0;
      global.fetch = async (url) => {
        if (url.includes(`/fixtures?id=${fixId}`)) {
          detailFetchCalls++;
          const timeoutErr = new Error('AbortError: Request timeout');
          timeoutErr.name = 'AbortError';
          throw timeoutErr;
        }
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({ results: 0, response: [] })
        };
      };

      const mockClient = {
        guilds: {
          cache: new Map([[TEST_GUILD_ID, mockGuild]])
        }
      };

      // Jalankan siklus scheduler 1
      await footballScheduler.runSchedulerCycle(mockClient);
      assert.equal(detailFetchCalls, 1, 'Detail fetch harus dipanggil sekali');

      const entryAfterCycle1 = footballConfig.getWatchlistEntry(fixId);
      assert.ok(entryAfterCycle1.nextPollAt > Date.now() + 60000, 'nextPollAt harus dijadwalkan di masa depan (cooldown)');

      // Jalankan siklus scheduler 2 segera (mensimulasikan heartbeat 60s berikutnya)
      await footballScheduler.runSchedulerCycle(mockClient);
      assert.equal(detailFetchCalls, 1, 'Detail fetch TIDAK BOLEH dipanggil ulang pada heartbeat 60s jika nextPollAt belum tiba');
    });

    test('13y. Scheduler tidak menghapus last-known-good fixtures jika fetch gagal', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_preserve_cache';

      const existingFixture = {
        id: 'persib-existing-fx',
        clubKey: 'persib',
        kickOffUtc: new Date(Date.now() + 86400000).toISOString(),
        status: { short: 'NS', isFinished: false, isLive: false },
        homeTeam: { name: 'Persib Bandung' },
        awayTeam: { name: 'Arema FC' },
        competition: { name: 'BRI Liga 1' }
      };

      footballConfig.saveGuildFootballState(TEST_GUILD_ID, {
        fixturesCache: [existingFixture],
        lastSyncAt: '2026-11-04T10:00:00.000Z'
      });

      // Simulasikan fetch gagal (misal ECONNREFUSED)
      global.fetch = async () => {
        const err = new Error('Connection refused');
        err.code = 'ECONNREFUSED';
        throw err;
      };

      const mockClient = {
        guilds: {
          cache: new Map([[TEST_GUILD_ID, mockGuild]])
        }
      };

      await footballScheduler.checkFootballForGuild(mockClient, TEST_GUILD_ID);

      const stateAfter = footballConfig.getGuildFootballState(TEST_GUILD_ID);
      assert.ok(stateAfter.fixturesCache.length > 0, 'fixturesCache TIDAK boleh dihapus menjadi array kosong saat fetch gagal');
      assert.equal(stateAfter.fixturesCache[0].id, 'persib-existing-fx');
      assert.equal(stateAfter.lastSyncAt, '2026-11-04T10:00:00.000Z', 'lastSyncAt TIDAK boleh diperbarui jika fetch gagal');
    });

    test('13z. Perubahan konfigurasi provider membersihkan failure cooldown secara aman', () => {
      // Tetapkan fingerprint konfigurasi awal
      footballConfig.checkAndHandleConfigChange('direct', 'initial_key_123', 'https://v3.football.api-sports.io');

      // Pasang failure cooldown awal
      footballConfig.setFailureCooldown('failure:fixtures:persib:2026-11-05:2026-12-05', {
        category: 'UNAUTHORIZED',
        retryAfter: Date.now() + 600000,
        failedAt: Date.now()
      });
      assert.ok(footballConfig.getFailureCooldown('failure:fixtures:persib:2026-11-05:2026-12-05'));

      // Konfigurasi berubah dengan API key baru
      const changed = footballConfig.checkAndHandleConfigChange('direct', 'new_super_key_999', 'https://v3.football.api-sports.io');
      assert.equal(changed, true, 'checkAndHandleConfigChange harus mengembalikan true saat config berubah');

      // Failure cooldown lama harus dibersihkan
      const cooldownAfter = footballConfig.getFailureCooldown('failure:fixtures:persib:2026-11-05:2026-12-05');
      assert.equal(cooldownAfter, null, 'Cooldown lama harus dibersihkan saat provider config berubah');

      // State fingerprint tersimpan tanpa menyimpan raw key
      const globalState = footballConfig.getGlobalFootballState();
      assert.ok(globalState.lastConfigFingerprint);
      assert.ok(!JSON.stringify(globalState).includes('new_super_key_999'), 'API key mentah TIDAK boleh tersimpan di state');
    });
  });

  describe('14. Runtime Integrity, Exports Contract, Fingerprint Precision & Read-Only Immutability', () => {
    test('14a. Module Exports Contract: seluruh fungsi wajib diekspor dengan benar via require()', () => {
      const cfg = require('../src/services/footballConfig');
      assert.equal(typeof cfg.getFailureRecord, 'function', 'getFailureRecord harus berupa function');
      assert.equal(typeof cfg.updateClubSyncState, 'function', 'updateClubSyncState harus berupa function');
      assert.equal(typeof cfg.checkAndHandleConfigChange, 'function', 'checkAndHandleConfigChange harus berupa function');
      assert.equal(typeof cfg.isGlobalRateLimited, 'function', 'isGlobalRateLimited harus berupa function');
      assert.equal(typeof cfg.createConfigFingerprint, 'function', 'createConfigFingerprint harus berupa function');
      assert.equal(typeof cfg.isFailureCooldownActive, 'function', 'isFailureCooldownActive harus berupa function');
      assert.equal(typeof cfg.getClubSyncState, 'function', 'getClubSyncState harus berupa function');
    });

    test('14b. isGlobalRateLimited contract: membaca state lokal, auto-reset saat kedaluwarsa, tanpa HTTP fetch', () => {
      // 1. Kondisi tidak rate limited
      footballConfig.saveGlobalFootballState({
        rateLimit: { isRateLimited: false, resetAt: null }
      });
      assert.equal(footballConfig.isGlobalRateLimited(), false);

      // 2. Kondisi aktif di masa depan
      footballConfig.saveGlobalFootballState({
        rateLimit: { isRateLimited: true, resetAt: Date.now() + 60000 }
      });
      assert.equal(footballConfig.isGlobalRateLimited(), true);

      // 3. Kondisi aktif tetapi sudah kedaluwarsa (resetAt di masa lalu) -> auto-reset
      footballConfig.saveGlobalFootballState({
        rateLimit: { isRateLimited: true, resetAt: Date.now() - 1000 }
      });
      assert.equal(footballConfig.isGlobalRateLimited(), false);
      const rlState = footballConfig.getRateLimitInfo();
      assert.equal(rlState.isRateLimited, false, 'isRateLimited harus di-reset menjadi false setelah kedaluwarsa');
    });

    test('14c. Decoupling getProviderConfig: murni read-only, 0 mutasi persistent state', () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'pure_read_only_key_abc';

      const stateBefore = JSON.stringify(footballConfig.getGlobalFootballState());
      const cfg = footballService.getProviderConfig();
      assert.equal(cfg.configured, true);
      assert.equal(cfg.provider, 'direct');

      const stateAfter = JSON.stringify(footballConfig.getGlobalFootballState());
      assert.equal(stateBefore, stateAfter, 'getProviderConfig TIDAK BOLEH memutasi global state');
    });

    test('14d. Full-Credential Fingerprint: 64-karakter SHA-256, key berbeda akhiran identik berbeda, migrasi legacy aman', () => {
      const fp1 = footballConfig.createConfigFingerprint('direct', 'prod_team_alpha_9999', 'https://v3.football.api-sports.io', 'v3.football.api-sports.io');
      const fp2 = footballConfig.createConfigFingerprint('direct', 'prod_team_beta_9999', 'https://v3.football.api-sports.io', 'v3.football.api-sports.io');
      assert.equal(fp1.length, 64, 'Fingerprint harus berupa digest SHA-256 64-karakter');
      assert.notEqual(fp1, fp2, 'Fingerprint harus berbeda meskipun 4 karakter terakhirnya sama (9999)');

      // Periksa bahwa raw key tidak tersimpan
      footballConfig.checkAndHandleConfigChange('direct', 'super_secret_raw_key_123', 'https://v3.football.api-sports.io');
      const state = footballConfig.getGlobalFootballState();
      assert.ok(!JSON.stringify(state).includes('super_secret_raw_key_123'));

      // Uji migrasi transparan legacy 16-char -> 64-char tanpa false invalidation
      const full64 = footballConfig.createConfigFingerprint('direct', 'migrated_key', 'https://v3.football.api-sports.io');
      const legacy16 = full64.slice(0, 16);
      footballConfig.saveGlobalFootballState({ lastConfigFingerprint: legacy16 });
      const changed = footballConfig.checkAndHandleConfigChange('direct', 'migrated_key', 'https://v3.football.api-sports.io');
      assert.equal(changed, false, 'Migrasi format 16-char ke 64-char pada config yang sama TIDAK BOLEH memicu invalidasi');
      const stateMigrated = footballConfig.getGlobalFootballState();
      assert.equal(stateMigrated.lastConfigFingerprint, full64, 'Fingerprint harus di-upgrade ke 64-karakter penuh');
    });

    test('14e. Rate Limit Mode Preservation: info tanpa requestsRemaining mempertahankan mode sebelumnya', () => {
      // Set awal: mode critical
      footballConfig.updateRateLimitInfo({
        requestsRemaining: 5
      });
      let rl = footballConfig.getRateLimitInfo();
      assert.equal(rl.mode, 'critical');
      assert.equal(rl.requestsRemaining, 5);

      // Update parsial tanpa requestsRemaining (misal hanya retryAfter)
      footballConfig.updateRateLimitInfo({
        retryAfter: 60,
        isRateLimited: true
      });
      rl = footballConfig.getRateLimitInfo();
      assert.equal(rl.mode, 'critical', 'Mode critical harus tetap dipertahankan');
      assert.equal(rl.requestsRemaining, 5, 'requestsRemaining 5 harus tetap dipertahankan');
    });

    test('14f. Priority Budget Exhaustion: fetchFixtureById mengembalikan timestamp numerik valid', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_priority_budget';

      // Penuhi jatah priority budget (20 request)
      const now = Date.now();
      const exhaustedRequests = [];
      for (let i = 0; i < 20; i++) {
        exhaustedRequests.push({ timestamp: now - (i * 1000), type: 'PRIORITY' });
      }
      footballConfig.saveGlobalFootballState({
        requestLog: exhaustedRequests
      });

      const res = await footballService.fetchFixtureById('fx-priority-test', 'persib');
      assert.equal(res.success, false);
      assert.equal(res.unavailableReason, 'BUDGET_EXHAUSTED');
      assert.equal(typeof res.retryAfter, 'number', 'retryAfter harus berupa epoch ms numerik');
      assert.ok(res.retryAfter > 0, 'retryAfter harus lebih besar dari 0');
      assert.equal(res.retryAfter, res.nextBudgetAvailableAt);
    });

    test('14g. Valid Empty Fixture Detail: response kosong menghapus failure cooldown dan me-return isEmpty: true', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_empty_detail';

      const fixId = 'fx-valid-empty-777';
      const failureKey = `failure:fixture_detail:${fixId}`;

      // Pasang failure cooldown awal
      footballConfig.setFailureCooldown(failureKey, {
        category: 'FETCH_FAILED',
        retryAfter: Date.now() + 300000
      });
      assert.ok(footballConfig.getFailureCooldown(failureKey), 'Cooldown awal harus aktif');

      global.fetch = async (url) => {
        if (url.includes(`/fixtures?id=${fixId}`)) {
          return {
            ok: true,
            status: 200,
            headers: new Map(),
            json: async () => ({
              get: 'fixtures',
              parameters: { id: fixId },
              errors: [],
              results: 0,
              response: []
            })
          };
        }
        throw new Error('Unexpected URL');
      };

      const result = await footballService.fetchFixtureById(fixId, 'persib', { forceRefresh: true });
      assert.ok(result);
      assert.equal(result.success, true);
      assert.equal(result.isEmpty, true);
      assert.equal(result.data, null);

      // Cooldown lama harus terhapus karena respons provider valid
      const cdAfter = footballConfig.getFailureCooldown(failureKey);
      assert.equal(cdAfter, null, 'Failure cooldown harus dihapus setelah provider merespons valid empty');
    });

    test('14h. Strict Read-Only /football-setup status: 0 mutasi state global/guild, 0 mutasi log, 0 fetch HTTP', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'status_verify_key_999';

      let httpCalls = 0;
      global.fetch = async () => {
        httpCalls++;
        throw new Error('No HTTP allowed during status check');
      };

      const globalBefore = JSON.stringify(footballConfig.getGlobalFootballState());
      const guildBefore = JSON.stringify(footballConfig.getGuildFootballState(TEST_GUILD_ID));

      const mockInteraction = {
        options: {
          getSubcommand: () => 'status'
        },
        guild: mockGuild,
        deferReply: async () => {},
        editReply: async (data) => {
          assert.ok(data.embeds && data.embeds.length > 0, 'Embed status harus dikirim');
          return data;
        }
      };

      await footballSetupCmd.execute(mockInteraction);

      assert.equal(httpCalls, 0, 'Subcommand status TIDAK BOLEH memicu HTTP fetch');

      const globalAfter = JSON.stringify(footballConfig.getGlobalFootballState());
      const guildAfter = JSON.stringify(footballConfig.getGuildFootballState(TEST_GUILD_ID));

      assert.equal(globalBefore, globalAfter, 'Global state TIDAK BOLEH termutasi oleh subcommand status');
      assert.equal(guildBefore, guildAfter, 'Guild state TIDAK BOLEH termutasi oleh subcommand status');
    });

    test('14i. Strict Read-Only Rate Limit Getter: status command dengan expired rate limit 0 fetch dan 0 mutasi disk', async () => {
      const stateFilePath = path.join(__dirname, '../data/football-state.json');

      // 1. Tetapkan isRateLimited: true dengan resetAt di masa lalu (sudah kedaluwarsa)
      const pastResetAt = Date.now() - 60000;
      footballConfig.saveGlobalFootballState({
        rateLimit: {
          isRateLimited: true,
          resetAt: pastResetAt,
          provider: 'API-Football',
          mode: 'paused'
        }
      });

      // 2. Ambil snapshot byte-for-byte dari file football-state.json
      const snapBefore = fs.readFileSync(stateFilePath);

      // 3. Mock fetch agar throw jika dipanggil
      let fetchCalls = 0;
      global.fetch = async () => {
        fetchCalls++;
        throw new Error('fetch() TIDAK BOLEH dipanggil selama /football-setup status');
      };

      // 4. Jalankan /football-setup status
      const mockInteraction = {
        options: {
          getSubcommand: () => 'status'
        },
        guild: mockGuild,
        deferReply: async () => {},
        editReply: async (data) => {
          assert.ok(data.embeds && data.embeds.length > 0, 'Embed status harus dikirim');
          return data;
        }
      };

      await footballSetupCmd.execute(mockInteraction);

      // 5. Verifikasi 0 HTTP fetch
      assert.equal(fetchCalls, 0, 'global.fetch TIDAK BOLEH dipanggil');

      // 6. Verifikasi file football-state.json tetap identik byte-for-byte
      const snapAfter = fs.readFileSync(stateFilePath);
      assert.equal(Buffer.compare(snapBefore, snapAfter), 0, 'football-state.json harus tetap identik byte-for-byte');
    });

    test('14j. Fingerprint Direct API-Sports Credential Alias: mendukung API_FOOTBALL_KEY dan deteksi perubahan key', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      delete process.env.FOOTBALL_API_KEY;
      process.env.API_FOOTBALL_KEY = 'alias_sports_key_alpha';

      // Panggil checkProviderHealth untuk merekam fingerprint awal via syncProviderConfigInvalidation
      let fetchCalls = 0;
      global.fetch = async () => {
        fetchCalls++;
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({
            response: {
              account: { firstname: 'Test' },
              subscription: { active: true },
              requests: { current: 10, limit_day: 100 }
            }
          })
        };
      };

      await footballService.checkProviderHealth({ forceRefresh: true });

      // Pasang failure cooldown
      const testKey = 'failure:fixtures:persib:2026-11-05:2026-12-05';
      footballConfig.setFailureCooldown(testKey, {
        category: 'FETCH_FAILED',
        retryAfter: Date.now() + 600000
      });
      assert.ok(footballConfig.getFailureCooldown(testKey), 'Failure cooldown harus aktif');

      // Ubah credential via API_FOOTBALL_KEY alternatif kedua
      process.env.API_FOOTBALL_KEY = 'alias_sports_key_beta';

      await footballService.checkProviderHealth({ forceRefresh: true });

      // Cooldown harus terhapus karena pergantian key terdeteksi
      const cdAfter = footballConfig.getFailureCooldown(testKey);
      assert.equal(cdAfter, null, 'Perubahan via API_FOOTBALL_KEY harus membersihkan failure cooldown');

      // Pastikan raw key tidak pernah tersimpan di state
      const globalState = footballConfig.getGlobalFootballState();
      assert.ok(!JSON.stringify(globalState).includes('alias_sports_key_alpha'));
      assert.ok(!JSON.stringify(globalState).includes('alias_sports_key_beta'));

      // Bersihkan env alias
      delete process.env.API_FOOTBALL_KEY;
    });

    test('14k. Klasifikasi Global Provider Rate Limit pada Fixture Discovery: kategori RATE_LIMITED, retryAfter akurat, 0 fetch, 0 requestLog', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_discovery_rate_limit';

      const resetEpoch = Date.now() + 180000; // 3 menit ke depan
      footballConfig.saveGlobalFootballState({
        rateLimit: {
          isRateLimited: true,
          resetAt: resetEpoch,
          provider: 'API-Football',
          mode: 'paused'
        }
      });

      const initialLogCount = footballConfig.getRollingRequestCount('TOTAL');

      let fetchCalled = false;
      global.fetch = async () => {
        fetchCalled = true;
        throw new Error('fetch() TIDAK BOLEH dipanggil saat provider rate limited');
      };

      const result = await footballService.fetchClubFixtures('persib');

      assert.equal(result.success, false, 'Result success harus false saat rate limited');
      assert.equal(result.unavailableReason, 'RATE_LIMITED', 'unavailableReason harus RATE_LIMITED');
      assert.equal(result.inCooldown, true, 'inCooldown harus true');
      assert.equal(result.retryAfter, resetEpoch, 'retryAfter harus persis sama dengan rateLimit.resetAt (bukan karangan)');
      assert.equal(fetchCalled, false, 'global.fetch TIDAK BOLEH dipanggil');

      const afterLogCount = footballConfig.getRollingRequestCount('TOTAL');
      assert.equal(afterLogCount, initialLogCount, 'requestLog TIDAK BOLEH bertambah saat rate limited');

      const persibState = footballConfig.getClubSyncState('persib');
      assert.equal(persibState.syncStatus, 'IN_COOLDOWN', 'syncStatus harus IN_COOLDOWN');
      assert.equal(persibState.failureCategory, 'RATE_LIMITED', 'failureCategory harus RATE_LIMITED');
      assert.equal(persibState.retryAfter, resetEpoch, 'retryAfter pada clubSyncState harus persis resetEpoch');
    });

    test('14l. Klasifikasi PROVIDER_QUOTA_LOW: label kuota menipis, bukan 60/60, tanpa reset karangan, 0 fetch, 0 log, httpStatus null', async () => {
      const originalFetch = global.fetch;
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_quota_low';

      try {
        // 1. Simulasikan kuota tersisa 2 request tanpa resetAt valid
        footballConfig.saveGlobalFootballState({
          rateLimit: {
            isRateLimited: false,
            requestsRemaining: 2,
            requestsLimit: 100,
            resetAt: null,
            provider: 'API-Football',
            mode: 'paused'
          },
          failureCooldowns: {}
        });

        const initialLogCount = footballConfig.getRollingRequestCount('TOTAL');

        let fetchCalled = false;
        global.fetch = async () => {
          fetchCalled = true;
          throw new Error('fetch() TIDAK BOLEH dipanggil saat PROVIDER_QUOTA_LOW');
        };

        const result = await footballService.fetchClubFixtures('persib', {
          forceRefresh: true
        });

        // 2. Verifikasi hasil fetchClubFixtures
        assert.equal(result.success, false, 'Result success harus false saat kuota provider menipis');
        assert.equal(result.unavailableReason, 'PROVIDER_QUOTA_LOW', 'unavailableReason harus PROVIDER_QUOTA_LOW');
        assert.equal(result.retryAfter, null, 'retryAfter harus null jika resetAt tidak tersedia (jangan mengarang waktu)');
        assert.equal(result.httpStatus, null, 'httpStatus harus null untuk membedakan penundaan internal dari HTTP 429');
        assert.equal(result.inCooldown, false, 'inCooldown harus false');
        assert.equal(fetchCalled, false, 'global.fetch TIDAK BOLEH dipanggil');

        // 3. Verifikasi requestLog tidak bertambah
        const afterLogCount = footballConfig.getRollingRequestCount('TOTAL');
        assert.equal(afterLogCount, initialLogCount, 'requestLog TIDAK BOLEH bertambah');

        // 4. Verifikasi tidak membuat failure cooldown
        const activeCooldowns = footballConfig.getActiveFailureCooldowns();
        assert.equal(Object.keys(activeCooldowns).length, 0, 'Tidak boleh membuat failure cooldown');

        // 5. Verifikasi clubSyncState
        const persibState = footballConfig.getClubSyncState('persib');
        assert.equal(persibState.syncStatus, 'PROVIDER_QUOTA_LOW', 'syncStatus harus PROVIDER_QUOTA_LOW');
        assert.equal(persibState.failureCategory, 'PROVIDER_QUOTA_LOW', 'failureCategory harus PROVIDER_QUOTA_LOW');
        assert.ok(!persibState.syncStatusLabel.includes('60/60'), 'Label TIDAK BOLEH menyatakan budget 60/60 habis');
        assert.ok(persibState.syncStatusLabel.includes('Menipis') || persibState.syncStatusLabel.includes('tersisa'), 'Label harus mengindikasikan kuota provider menipis');
        assert.equal(persibState.retryAfter, null, 'retryAfter pada clubSyncState harus null');

        // 6. Verifikasi getFootballApiStatus
        const apiStatus = footballService.getFootballApiStatus();
        assert.equal(apiStatus.syncStatus, 'PROVIDER_QUOTA_LOW');
        assert.ok(!apiStatus.syncStatusLabel.includes('60/60'), 'Status API status label TIDAK BOLEH menyatakan 60/60 habis');
      } finally {
        global.fetch = originalFetch;
      }
    });

    test('14m. Konsistensi /football-setup status: ringkasan global menampilkan kuota menipis, scheduler tidak normal, tanpa hitungan mundur palsu', async () => {
      const originalFetch = global.fetch;
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_quota_low_cmd';

      let fetchCallCount = 0;
      global.fetch = async () => {
        fetchCallCount++;
        throw new Error('fetch() TIDAK BOLEH dipanggil selama pengujian PROVIDER_QUOTA_LOW');
      };

      try {
        // 1. Simulasikan kondisi kuota provider tersisa 2 request, resetAt: null
        footballConfig.saveGlobalFootballState({
          rateLimit: {
            isRateLimited: false,
            requestsRemaining: 2,
            requestsLimit: 100,
            resetAt: null,
            provider: 'API-Football',
            mode: 'paused'
          },
          failureCooldowns: {}
        });

        // Jalankan fetchClubFixtures dengan forceRefresh: true agar melewati cache dan clubSyncState berstatus PROVIDER_QUOTA_LOW
        await footballService.fetchClubFixtures('persib', { forceRefresh: true });
        await footballService.fetchClubFixtures('mancity', { forceRefresh: true });

        // Pastikan scheduler aktif untuk pengujian display
        const testClient = { guilds: { cache: new Map() } };
        footballScheduler.startFootballScheduler(testClient);

        let replyData = null;
        const mockInteraction = {
          guild: mockGuild,
          user: { id: 'admin-1', tag: 'Admin#0001' },
          member: { id: 'admin-1', permissions: { has: () => true } },
          options: { getSubcommand: () => 'status' },
          deferred: false,
          replied: false,
          deferReply: async () => {},
          editReply: async (p) => { replyData = p; }
        };

        await footballSetupCmd.execute(mockInteraction);

        assert.ok(replyData && replyData.embeds && replyData.embeds.length > 0, 'Embed status harus dikirim');
        const desc = replyData.embeds[0].data.description;

        // A. Ringkasan Sinkronisasi (syncDisplay): harus menampilkan kuota provider menipis & request non-prioritas ditunda
        assert.ok(desc.includes('Kuota Provider Menipis (Request Non-Prioritas Ditunda)'),
          'syncDisplay harus menampilkan informasi kuota provider menipis dan request non-prioritas ditunda');

        // B. Scheduler Display: TIDAK BOLEH menampilkan 'Berjalan Normal'
        assert.ok(!desc.includes('Berjalan Normal (Heartbeat 60s)'),
          'Scheduler display TIDAK BOLEH menampilkan Berjalan Normal saat kuota menipis');
        assert.ok(desc.includes('Discovery Terjeda (Kuota Provider Menipis)'),
          'Scheduler display harus menampilkan discovery terjeda karena kuota provider menipis');

        // C. Hitungan mundur palsu: saat retryAfter null, TIDAK BOLEH ada countdown 'Reset dalam'
        assert.ok(!desc.includes('Reset dalam'),
          'Scheduler display TIDAK BOLEH menampilkan hitungan mundur palsu saat retryAfter null');

        // D. Periksa jika retryAfter memiliki timestamp di masa depan
        const futureReset = Date.now() + 45000;
        footballConfig.saveGlobalFootballState({
          rateLimit: {
            isRateLimited: false,
            requestsRemaining: 2,
            requestsLimit: 100,
            resetAt: futureReset,
            provider: 'API-Football',
            mode: 'paused'
          }
        });
        await footballService.fetchClubFixtures('persib', { forceRefresh: true });

        let replyWithReset = null;
        const mockInteractionReset = {
          ...mockInteraction,
          editReply: async (p) => { replyWithReset = p; }
        };
        await footballSetupCmd.execute(mockInteractionReset);

        const descWithReset = replyWithReset.embeds[0].data.description;
        assert.ok(descWithReset.includes('Reset dalam'), 'Scheduler display harus menampilkan estimasi reset ketika retryAfter valid');

        // E. Verifikasi 0 pemanggilan fetch HTTP
        assert.equal(fetchCallCount, 0, 'global.fetch TIDAK BOLEH dipanggil selama pengujian /football-setup status');
      } finally {
        footballScheduler.stopFootballScheduler();
        global.fetch = originalFetch;
      }
    });

    test('14n. Idempotensi state write saat PROVIDER_QUOTA_LOW: pemanggilan berulang 0 disk write & lastAttemptAt tetap, tapi update saat kondisi kuota/reset berubah', async () => {
      const originalFetch = global.fetch;
      const stateFilePath = path.join(__dirname, '../data/football-state.json');
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_idempotent_quota';

      let fetchCallCount = 0;
      global.fetch = async () => {
        fetchCallCount++;
        throw new Error('fetch() TIDAK BOLEH dipanggil selama pengujian idempotensi PROVIDER_QUOTA_LOW');
      };

      try {
        // 1. Simulasikan kuota tersisa 2 request, resetAt: null
        footballConfig.saveGlobalFootballState({
          rateLimit: {
            isRateLimited: false,
            requestsRemaining: 2,
            requestsLimit: 100,
            resetAt: null,
            provider: 'API-Football',
            mode: 'paused'
          },
          failureCooldowns: {}
        });

        // Panggilan pertama (forceRefresh: true): mencatat status PROVIDER_QUOTA_LOW
        const res1 = await footballService.fetchClubFixtures('persib', { forceRefresh: true });
        assert.equal(res1.unavailableReason, 'PROVIDER_QUOTA_LOW');
        assert.equal(res1.httpStatus, null);

        const stateSnapBefore = fs.readFileSync(stateFilePath);
        const persibBefore = footballConfig.getClubSyncState('persib');
        const initialAttemptAt = persibBefore.lastAttemptAt;
        assert.ok(initialAttemptAt, 'lastAttemptAt pertama harus ada');

        // Beri sedikit jeda waktu (10ms) agar jika terupdate timestamp akan berbeda
        await new Promise(r => setTimeout(r, 10));

        // 2. Panggilan kedua dengan kondisi kuota IDENTIK dan forceRefresh: true (simulasi scheduler heartbeat 60s)
        const res2 = await footballService.fetchClubFixtures('persib', { forceRefresh: true });
        assert.equal(res2.unavailableReason, 'PROVIDER_QUOTA_LOW');
        assert.equal(res2.httpStatus, null);

        const stateSnapAfter = fs.readFileSync(stateFilePath);
        const persibAfter = footballConfig.getClubSyncState('persib');

        // Verifikasi: 0 penulisan file ke disk & lastAttemptAt TIDAK BERUBAH
        assert.equal(Buffer.compare(stateSnapBefore, stateSnapAfter), 0,
          'File football-state.json TIDAK BOLEH ditulis ulang saat kondisi kuota tetap identik');
        assert.equal(persibAfter.lastAttemptAt, initialAttemptAt,
          'lastAttemptAt TIDAK BOLEH diperbarui tanpa perubahan kondisi yang bermakna');

        // 3. Ubah sisa kuota (misalnya berkurang menjadi 1 request)
        footballConfig.saveGlobalFootballState({
          rateLimit: {
            isRateLimited: false,
            requestsRemaining: 1,
            requestsLimit: 100,
            resetAt: null,
            provider: 'API-Football',
            mode: 'paused'
          }
        });

        await new Promise(r => setTimeout(r, 10));

        // Panggilan ketiga (forceRefresh: true): kondisi kuota berubah nyata (2 -> 1)
        const res3 = await footballService.fetchClubFixtures('persib', { forceRefresh: true });
        assert.equal(res3.unavailableReason, 'PROVIDER_QUOTA_LOW');

        const persibUpdatedQuota = footballConfig.getClubSyncState('persib');
        assert.ok(persibUpdatedQuota.syncStatusLabel.includes('1 tersisa'),
          'syncStatusLabel harus diperbarui mencerminkan kuota 1 tersisa');
        assert.ok(persibUpdatedQuota.lastError.includes('(1)'),
          'lastError harus mencerminkan sisa kuota 1');
        assert.notEqual(persibUpdatedQuota.lastAttemptAt, initialAttemptAt,
          'lastAttemptAt HARUS diperbarui ketika sisa kuota berubah secara nyata');

        // 4. Ubah resetAt menjadi valid timestamp di masa depan
        const futureReset = Date.now() + 60000;
        footballConfig.saveGlobalFootballState({
          rateLimit: {
            isRateLimited: false,
            requestsRemaining: 1,
            requestsLimit: 100,
            resetAt: futureReset,
            provider: 'API-Football',
            mode: 'paused'
          }
        });

        // Panggilan keempat (forceRefresh: true): resetAt berubah
        await footballService.fetchClubFixtures('persib', { forceRefresh: true });
        const persibUpdatedReset = footballConfig.getClubSyncState('persib');
        assert.equal(persibUpdatedReset.retryAfter, futureReset,
          'retryAfter harus diperbarui ketika resetAt berubah');

        // 5. Verifikasi 0 pemanggilan fetch HTTP
        assert.equal(fetchCallCount, 0, 'global.fetch TIDAK BOLEH dipanggil pada seluruh pemanggilan forceRefresh');
      } finally {
        global.fetch = originalFetch;
      }
    });

    test('14o. Isolasi retryAfter global: Persib BUDGET_EXHAUSTED & City PROVIDER_QUOTA_LOW (dan sebaliknya) tidak membocorkan reset budget', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_retry_isolation';

      const budgetResetPersib = Date.now() + 3600000; // 1 jam ke depan (budget reguler)
      const quotaResetCity = Date.now() + 45000;      // 45 detik ke depan (provider quota)

      // Skenario 1: Persib BUDGET_EXHAUSTED, Man City PROVIDER_QUOTA_LOW
      footballConfig.saveGlobalFootballState({
        rateLimit: {
          isRateLimited: false,
          requestsRemaining: 2,
          requestsLimit: 100,
          resetAt: null,
          provider: 'API-Football',
          mode: 'paused'
        },
        clubSyncState: {
          persib: {
            clubKey: 'persib',
            syncStatus: 'BUDGET_EXHAUSTED',
            syncStatusLabel: 'Budget Reguler 24 Jam Tercapai (60/60)',
            retryAfter: budgetResetPersib,
            lastAttemptAt: new Date().toISOString()
          },
          mancity: {
            clubKey: 'mancity',
            syncStatus: 'PROVIDER_QUOTA_LOW',
            syncStatusLabel: 'Kuota Provider Menipis (2 tersisa). Request Non-Prioritas Ditunda.',
            failureCategory: 'PROVIDER_QUOTA_LOW',
            retryAfter: quotaResetCity,
            lastAttemptAt: new Date().toISOString()
          }
        }
      });

      const status1 = footballService.getFootballApiStatus();
      assert.equal(status1.syncStatus, 'PROVIDER_QUOTA_LOW', 'syncStatus harus PROVIDER_QUOTA_LOW');
      assert.equal(status1.retryAfter, quotaResetCity,
        'retryAfter global HARUS mengambil retryAfter milik Man City (PROVIDER_QUOTA_LOW), BUKAN Persib (BUDGET_EXHAUSTED)');
      assert.notEqual(status1.retryAfter, budgetResetPersib,
        'retryAfter global TIDAK BOLEH membocorkan waktu reset budget Persib');

      // Skenario 2: Persib PROVIDER_QUOTA_LOW, Man City BUDGET_EXHAUSTED
      const quotaResetPersib = Date.now() + 30000;   // 30 detik ke depan
      const budgetResetCity = Date.now() + 7200000;  // 2 jam ke depan

      footballConfig.saveGlobalFootballState({
        rateLimit: {
          isRateLimited: false,
          requestsRemaining: 1,
          requestsLimit: 100,
          resetAt: null,
          provider: 'API-Football',
          mode: 'paused'
        },
        clubSyncState: {
          persib: {
            clubKey: 'persib',
            syncStatus: 'PROVIDER_QUOTA_LOW',
            syncStatusLabel: 'Kuota Provider Menipis (1 tersisa). Request Non-Prioritas Ditunda.',
            failureCategory: 'PROVIDER_QUOTA_LOW',
            retryAfter: quotaResetPersib,
            lastAttemptAt: new Date().toISOString()
          },
          mancity: {
            clubKey: 'mancity',
            syncStatus: 'BUDGET_EXHAUSTED',
            syncStatusLabel: 'Budget Reguler 24 Jam Tercapai (60/60)',
            retryAfter: budgetResetCity,
            lastAttemptAt: new Date().toISOString()
          }
        }
      });

      const status2 = footballService.getFootballApiStatus();
      assert.equal(status2.syncStatus, 'PROVIDER_QUOTA_LOW', 'syncStatus harus PROVIDER_QUOTA_LOW');
      assert.equal(status2.retryAfter, quotaResetPersib,
        'retryAfter global HARUS mengambil retryAfter milik Persib (PROVIDER_QUOTA_LOW), BUKAN Man City (BUDGET_EXHAUSTED)');
      assert.notEqual(status2.retryAfter, budgetResetCity,
        'retryAfter global TIDAK BOLEH membocorkan waktu reset budget Man City');

      // Skenario 3: Kedua klub BUDGET_EXHAUSTED (tidak ada PROVIDER_QUOTA_LOW)
      footballConfig.saveGlobalFootballState({
        rateLimit: {
          isRateLimited: false,
          requestsRemaining: 50,
          requestsLimit: 100,
          resetAt: null,
          provider: 'API-Football',
          mode: 'normal'
        },
        clubSyncState: {
          persib: {
            clubKey: 'persib',
            syncStatus: 'BUDGET_EXHAUSTED',
            retryAfter: budgetResetPersib
          },
          mancity: {
            clubKey: 'mancity',
            syncStatus: 'BUDGET_EXHAUSTED',
            retryAfter: budgetResetCity
          }
        }
      });

      const status3 = footballService.getFootballApiStatus();
      assert.equal(status3.syncStatus, 'BUDGET_EXHAUSTED');
      assert.equal(status3.retryAfter, null,
        'retryAfter kuota provider harus null saat kedua klub BUDGET_EXHAUSTED');

      // Skenario 4: Provider quota low fallback ke rateLimit.resetAt saat club retryAfter bernilai null
      const providerResetFallback = Date.now() + 50000;
      footballConfig.saveGlobalFootballState({
        rateLimit: {
          isRateLimited: false,
          requestsRemaining: 2,
          requestsLimit: 100,
          resetAt: providerResetFallback,
          provider: 'API-Football',
          mode: 'paused'
        },
        clubSyncState: {
          persib: {
            clubKey: 'persib',
            syncStatus: 'PROVIDER_QUOTA_LOW',
            retryAfter: null
          },
          mancity: {
            clubKey: 'mancity',
            syncStatus: 'BUDGET_EXHAUSTED',
            retryAfter: budgetResetCity
          }
        }
      });

      const status4 = footballService.getFootballApiStatus();
      assert.equal(status4.retryAfter, providerResetFallback,
        'retryAfter global harus menggunakan rateLimit.resetAt sebagai fallback saat club retryAfter null');

      // Skenario 5: Validasi nilai tidak valid: timestamp numerik kedaluwarsa, string timestamp, dan null ditolak
      const invalidTimestamps = [
        Date.now() - 1000,          // numerik masa lalu (expired)
        String(Date.now() + 60000), // string timestamp
        null                        // null
      ];

      for (const invalidVal of invalidTimestamps) {
        // 5a. Persib PROVIDER_QUOTA_LOW dengan retryAfter invalid & Man City BUDGET_EXHAUSTED
        footballConfig.saveGlobalFootballState({
          rateLimit: {
            isRateLimited: false,
            requestsRemaining: 2,
            requestsLimit: 100,
            resetAt: invalidVal,
            provider: 'API-Football',
            mode: 'paused'
          },
          clubSyncState: {
            persib: {
              clubKey: 'persib',
              syncStatus: 'PROVIDER_QUOTA_LOW',
              retryAfter: invalidVal
            },
            mancity: {
              clubKey: 'mancity',
              syncStatus: 'BUDGET_EXHAUSTED',
              retryAfter: budgetResetCity
            }
          }
        });

        const statusPersibInvalid = footballService.getFootballApiStatus();
        assert.equal(statusPersibInvalid.retryAfter, null,
          `retryAfter harus null ketika Persib PROVIDER_QUOTA_LOW memiliki timestamp kedaluwarsa, non-number, atau null (${invalidVal})`);

        // 5b. Persib BUDGET_EXHAUSTED & Man City PROVIDER_QUOTA_LOW dengan citySync.retryAfter invalid
        footballConfig.saveGlobalFootballState({
          rateLimit: {
            isRateLimited: false,
            requestsRemaining: 2,
            requestsLimit: 100,
            resetAt: invalidVal,
            provider: 'API-Football',
            mode: 'paused'
          },
          clubSyncState: {
            persib: {
              clubKey: 'persib',
              syncStatus: 'BUDGET_EXHAUSTED',
              retryAfter: budgetResetPersib
            },
            mancity: {
              clubKey: 'mancity',
              syncStatus: 'PROVIDER_QUOTA_LOW',
              retryAfter: invalidVal
            }
          }
        });

        const statusCityInvalid = footballService.getFootballApiStatus();
        assert.equal(statusCityInvalid.retryAfter, null,
          `retryAfter harus null ketika Man City PROVIDER_QUOTA_LOW memiliki timestamp kedaluwarsa, non-number, atau null (${invalidVal})`);
      }
    });

    test('14p. Pemrosesan cache klub yang dinonaktifkan: fixture Man City di cache diabaikan saat mancityEnabled: false, Persib tetap normal', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_disabled_cache';

      const nowWib = footballService.getWibDateParts(new Date());
      const todayDate = nowWib.isoDate;
      const tomorrowDate = footballScheduler.getTomorrowDateWib(todayDate);

      // Konfigurasi guild: persibEnabled: true, mancityEnabled: false
      footballConfig.saveGuildFootballConfig(TEST_GUILD_ID, {
        enabled: true,
        channelId: mockTargetChannel.id,
        reminderHourWib: 7,
        persibEnabled: true,
        mancityEnabled: false
      });

      // Fixture Man City di cache (upcoming yang seharusnya trigger reminder jika klub aktif)
      const cachedCityUpcoming = {
        id: 'city-cached-remind-1',
        clubKey: 'mancity',
        competition: { id: 'pl-1', name: 'Premier League', type: 'league' },
        homeTeam: { name: 'Manchester City' },
        awayTeam: { name: 'Arsenal' },
        kickOffUtc: `${tomorrowDate}T15:00:00.000Z`,
        venue: 'Etihad Stadium',
        status: footballService.normalizeMatchStatus('NS')
      };

      // Fixture Man City di cache (laga FT yang seharusnya trigger report jika klub aktif)
      const cachedCityFinished = {
        id: 'city-cached-ft-1',
        clubKey: 'mancity',
        competition: { id: 'pl-1', name: 'Premier League', type: 'league' },
        homeTeam: { name: 'Manchester City', clubKey: 'mancity' },
        awayTeam: { name: 'Liverpool' },
        kickOffUtc: '2026-11-04T12:00:00.000Z',
        venue: 'Etihad Stadium',
        status: footballService.normalizeMatchStatus('FT'),
        score: { home: 3, away: 1 }
      };

      // Fixture Persib (aktif, laga hari ini yang trigger reminder)
      const persibUpcoming = {
        id: 'persib-active-today-1',
        clubKey: 'persib',
        competition: { id: 'liga-1', name: 'BRI Liga 1', type: 'league' },
        homeTeam: { name: 'Persib Bandung' },
        awayTeam: { name: 'Arema FC' },
        kickOffUtc: `${todayDate}T12:00:00.000Z`,
        venue: 'Stadion Gelora Bandung Lautan Api',
        status: footballService.normalizeMatchStatus('NS')
      };

      // Simpan fixturesCache yang mencakup fixture Man City dan Persib lama
      footballConfig.saveGuildFootballState(TEST_GUILD_ID, {
        fixturesCache: [cachedCityUpcoming, cachedCityFinished],
        remindersSent: {},
        reportsSent: {}
      });

      // Mock client channel send untuk memantau pesan yang dikirim
      const sentMessages = [];
      const trackingChannel = {
        ...mockTargetChannel,
        send: async (payload) => {
          sentMessages.push(payload);
          return { id: `msg-${Date.now()}` };
        }
      };

      const trackingGuild = {
        ...mockGuild,
        channels: {
          cache: new Map([[mockTargetChannel.id, trackingChannel]])
        }
      };

      const mockClient = {
        guilds: {
          cache: new Map([[TEST_GUILD_ID, trackingGuild]])
        }
      };

      // Mock fetchClubFixtures: Persib mengembalikan persibUpcoming, Man City tidak boleh dipanggil
      let cityFetchCalled = false;
      const originalFetch = footballService.fetchClubFixtures;
      footballService.fetchClubFixtures = async (cKey, opts) => {
        if (cKey === 'mancity') {
          cityFetchCalled = true;
          return [cachedCityUpcoming];
        }
        return [persibUpcoming];
      };

      try {
        await footballScheduler.checkFootballForGuild(mockClient, TEST_GUILD_ID, { allowMock: true });

        // 1. Man City tidak boleh di-fetch karena mancityEnabled: false
        assert.equal(cityFetchCalled, false, 'fetchClubFixtures untuk Man City TIDAK boleh dipanggil saat mancityEnabled: false');

        // 2. Tidak ada pesan pengingat atau laporan untuk Man City
        for (const msg of sentMessages) {
          const embedTitle = msg.embeds?.[0]?.data?.title || '';
          const embedDesc = msg.embeds?.[0]?.data?.description || '';
          const embedFields = JSON.stringify(msg.embeds?.[0]?.data?.fields || []);
          const fullContent = `${embedTitle} ${embedDesc} ${embedFields}`;

          assert.ok(!fullContent.includes('Manchester City'),
            'Pesan yang dikirim TIDAK boleh mengandung Manchester City karena klub dinonaktifkan');
          assert.ok(!fullContent.includes('city-cached-remind-1'),
            'Pengingat fixture Man City lama TIDAK boleh dikirim');
          assert.ok(!fullContent.includes('city-cached-ft-1'),
            'Laporan hasil pertandingan Man City lama TIDAK boleh dikirim');
        }

        // 3. Fixture Persib tetap diproses secara normal
        const stateAfter = footballConfig.getGuildFootballState(TEST_GUILD_ID);
        const hasCityInCache = (stateAfter.fixturesCache || []).some(f => f.clubKey === 'mancity');
        assert.equal(hasCityInCache, false, 'fixturesCache TIDAK boleh menyimpan fixture dari klub yang dinonaktifkan');

        const hasPersibInCache = (stateAfter.fixturesCache || []).some(f => f.clubKey === 'persib');
        assert.ok(hasPersibInCache, 'fixturesCache HARUS tetap menyimpan fixture Persib yang aktif');

        // 4. State reminder dan report tidak mencatat Man City
        assert.equal(stateAfter.remindersSent?.['city-cached-remind-1'], undefined);
        assert.equal(stateAfter.reportsSent?.['city-cached-ft-1'], undefined);

        // 5. Bukti positif: Persib yang aktif benar-benar diproses dan pesannya terkirim
        assert.ok(sentMessages.length > 0, 'Pesan pengingat Persib yang aktif HARUS terkirim ke channel');
        const persibSentMessage = sentMessages.find(m => {
          const title = m.embeds?.[0]?.data?.title || '';
          const desc = m.embeds?.[0]?.data?.description || '';
          return title.includes('Persib Bandung') || desc.includes('Persib Bandung');
        });
        assert.ok(persibSentMessage, 'Pesan embed untuk Persib Bandung HARUS benar-benar muncul');
        assert.ok(stateAfter.remindersSent?.['persib-active-today-1'], 'Pengingat Persib HARUS tercatat di state remindersSent');
      } finally {
        footballService.fetchClubFixtures = originalFetch;
      }
    });

    test('14q. Validasi Retry-After ketat: nilai non-finite (Infinity, -Infinity, 1e309, 1e308) tidak menghasilkan resetAt tak terbatas', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_strict_retry';

      const invalidHeaders = [
        'Infinity',
        '-Infinity',
        '1e309',
        '-1e309',
        '1e308',
        '-1e308',
        new Date(Date.now() + 30 * 86400 * 1000).toUTCString(), // HTTP-date 30 hari ke depan
        'Fri, 31 Dec 2099 23:59:59 GMT',                         // HTTP-date tahun 2099
        'NaN',
        'undefined',
        'invalid-retry-string'
      ];

      for (const invHeader of invalidHeaders) {
        // Mock fetch yang mengembalikan HTTP 429 dengan header Retry-After invalid
        const originalFetch = global.fetch;
        global.fetch = async () => {
          return {
            status: 429,
            ok: false,
            headers: new Headers({
              'retry-after': invHeader,
              'content-type': 'application/json'
            }),
            json: async () => ({ message: 'Rate Limit Exceeded' })
          };
        };

        try {
          // Reset rate limit state sebelum pemanggilan
          footballConfig.saveGlobalFootballState({
            rateLimit: {
              isRateLimited: false,
              resetAt: null,
              retryAfter: null,
              provider: 'API-Football',
              mode: 'normal'
            }
          });

          // Panggil checkProviderHealth yang memicu request HTTP 429
          const health = await footballService.checkProviderHealth({ forceRefresh: true });
          assert.equal(health.connected, false);
          assert.equal(health.status, 'Rate Limited');

          // Periksa state rate limit setelah error 429
          const rl = footballConfig.getRateLimitInfo();
          assert.equal(rl.isRateLimited, true, 'isRateLimited harus aktif');
          assert.ok(typeof rl.resetAt === 'number', 'resetAt harus bertipe number');
          assert.ok(Number.isFinite(rl.resetAt), `resetAt TIDAK BOLEH Infinity, didapat: ${rl.resetAt}`);
          assert.ok(rl.resetAt > Date.now(), 'resetAt harus di masa depan');
          assert.ok(rl.resetAt <= Date.now() + 120000, `resetAt harus menggunakan fallback finite (~60s), didapat: ${rl.resetAt}`);

          // Uji pemanggilan fetchClubFixtures yang mendapati 429 provider
          const fixRes = await footballService.fetchClubFixtures('persib', { forceRefresh: true });
          assert.equal(fixRes.success, false);
          assert.equal(fixRes.unavailableReason, 'RATE_LIMITED');
          assert.ok(Number.isFinite(fixRes.retryAfter), `fixRes.retryAfter harus angka terbatas, didapat: ${fixRes.retryAfter}`);
          assert.ok(fixRes.retryAfter <= Date.now() + 120000);
        } finally {
          global.fetch = originalFetch;
        }
      }
    });

    test('14r. Akurasi timestamp ringkasan: latestSuccessfulSyncAt memilih timestamp sukses paling baru', () => {
      // Skenario 1: Persib lama, Man City baru, connHealth sedang -> harus pilih Man City
      footballConfig.saveGlobalFootballState({
        clubSyncState: {
          persib: {
            clubKey: 'persib',
            syncStatus: 'SUCCESS',
            lastSuccessfulSyncAt: '2026-11-04T10:00:00.000Z' // paling lama
          },
          mancity: {
            clubKey: 'mancity',
            syncStatus: 'SUCCESS',
            lastSuccessfulSyncAt: '2026-11-06T12:00:00.000Z' // paling baru
          }
        },
        connectionHealth: {
          status: 'connected',
          lastSuccessfulSyncAt: '2026-11-05T08:00:00.000Z' // tengah
        }
      });

      const status1 = footballService.getFootballApiStatus();
      assert.equal(status1.lastSuccessfulSyncAt, '2026-11-06T12:00:00.000Z',
        'latestSuccessfulSyncAt harus memilih timestamp Man City yang paling baru, BUKAN Persib yang lebih lama');

      // Skenario 2: Connection health paling baru
      footballConfig.saveGlobalFootballState({
        clubSyncState: {
          persib: {
            clubKey: 'persib',
            syncStatus: 'SUCCESS',
            lastSuccessfulSyncAt: '2026-11-05T10:00:00.000Z'
          },
          mancity: {
            clubKey: 'mancity',
            syncStatus: 'SUCCESS',
            lastSuccessfulSyncAt: '2026-11-06T08:00:00.000Z'
          }
        },
        connectionHealth: {
          status: 'connected',
          lastSuccessfulSyncAt: '2026-11-06T15:30:00.000Z' // paling baru
        }
      });

      const status2 = footballService.getFootballApiStatus();
      assert.equal(status2.lastSuccessfulSyncAt, '2026-11-06T15:30:00.000Z',
        'latestSuccessfulSyncAt harus memilih timestamp connectionHealth saat paling baru');

      // Skenario 3: Hanya satu yang tersedia
      footballConfig.saveGlobalFootballState({
        clubSyncState: {
          persib: {
            clubKey: 'persib',
            syncStatus: 'SUCCESS',
            lastSuccessfulSyncAt: '2026-11-06T09:00:00.000Z'
          },
          mancity: {
            clubKey: 'mancity',
            syncStatus: 'FAILED',
            lastSuccessfulSyncAt: null
          }
        },
        connectionHealth: {
          status: 'connected',
          lastSuccessfulSyncAt: null
        }
      });

      const status3 = footballService.getFootballApiStatus();
      assert.equal(status3.lastSuccessfulSyncAt, '2026-11-06T09:00:00.000Z');

      // Skenario 4: Seluruhnya null
      footballConfig.saveGlobalFootballState({
        clubSyncState: {
          persib: {
            clubKey: 'persib',
            syncStatus: 'FAILED',
            lastSuccessfulSyncAt: null
          },
          mancity: {
            clubKey: 'mancity',
            syncStatus: 'FAILED',
            lastSuccessfulSyncAt: null
          }
        },
        connectionHealth: {
          status: 'disconnected',
          lastSuccessfulSyncAt: null
        }
      });

      const status4 = footballService.getFootballApiStatus();
      assert.equal(status4.lastSuccessfulSyncAt, null, 'latestSuccessfulSyncAt harus null jika tidak ada data sukses');
    });

    test('14s. Active Match Watchlist: runSchedulerCycle() tidak polling watchlist klub yang tidak diaktifkan oleh satu pun guild aktif, polling tetap berjalan jika minimal 1 guild aktif, dan entri tidak dihapus', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_key_watchlist_polling';

      const now = Date.now();
      const cityWlFixture = {
        fixtureId: 'city-wl-fx-99',
        clubKey: 'mancity',
        competition: { id: 'pl-1', name: 'Premier League' },
        homeTeam: { name: 'Manchester City' },
        awayTeam: { name: 'Arsenal' },
        kickOffUtc: new Date(now - 15 * 60 * 1000).toISOString(), // 15 menit lalu (sedang live)
        state: 'LIVE',
        status: { short: '1H', isLive: true, isFinished: false },
        nextPollAt: 0 // Siap di-poll sekarang
      };

      const persibWlFixture = {
        fixtureId: 'persib-wl-fx-99',
        clubKey: 'persib',
        competition: { id: 'liga-1', name: 'BRI Liga 1' },
        homeTeam: { name: 'Persib Bandung' },
        awayTeam: { name: 'Arema FC' },
        kickOffUtc: new Date(now - 15 * 60 * 1000).toISOString(),
        state: 'LIVE',
        status: { short: '1H', isLive: true, isFinished: false },
        nextPollAt: 0
      };

      // Daftarkan kedua entri ke watchlist
      footballConfig.registerWatchlistFixture({
        id: cityWlFixture.fixtureId,
        clubKey: cityWlFixture.clubKey,
        competition: cityWlFixture.competition,
        homeTeam: cityWlFixture.homeTeam,
        awayTeam: cityWlFixture.awayTeam,
        kickOffUtc: cityWlFixture.kickOffUtc,
        status: cityWlFixture.status
      }, { allowMock: true });

      footballConfig.registerWatchlistFixture({
        id: persibWlFixture.fixtureId,
        clubKey: persibWlFixture.clubKey,
        competition: persibWlFixture.competition,
        homeTeam: persibWlFixture.homeTeam,
        awayTeam: persibWlFixture.awayTeam,
        kickOffUtc: persibWlFixture.kickOffUtc,
        status: persibWlFixture.status
      }, { allowMock: true });

      footballConfig.updateWatchlistEntry(cityWlFixture.fixtureId, { state: 'LIVE', nextPollAt: 0 });
      footballConfig.updateWatchlistEntry(persibWlFixture.fixtureId, { state: 'LIVE', nextPollAt: 0 });

      const polledFixtures = [];
      const originalFetchById = footballService.fetchFixtureById;
      const originalFetchClub = footballService.fetchClubFixtures;

      footballService.fetchFixtureById = async (id, clubKey) => {
        polledFixtures.push({ id, clubKey });
        return {
          id,
          clubKey,
          status: { short: '2H', isLive: true, isFinished: false },
          score: { home: 1, away: 0 },
          success: true
        };
      };
      footballService.fetchClubFixtures = async () => [];

      const mockClient = {
        guilds: {
          cache: new Map([[TEST_GUILD_ID, mockGuild]])
        }
      };

      try {
        // SKENARIO 1: Guild aktif HANYA mengaktifkan Persib (mancityEnabled: false)
        // Tidak ada satu pun guild yang mengaktifkan Man City
        footballConfig.saveGuildFootballConfig(TEST_GUILD_ID, {
          enabled: true,
          channelId: mockTargetChannel.id,
          persibEnabled: true,
          mancityEnabled: false
        });

        polledFixtures.length = 0;
        await footballScheduler.runSchedulerCycle(mockClient);

        // Pastikan Persib di-poll, tetapi Man City TIDAK di-poll
        const polledCity1 = polledFixtures.find(p => p.id === 'city-wl-fx-99');
        const polledPersib1 = polledFixtures.find(p => p.id === 'persib-wl-fx-99');
        assert.equal(polledCity1, undefined, 'Watchlist Man City TIDAK BOLEH di-poll jika tidak diaktifkan oleh satu pun guild');
        assert.ok(polledPersib1, 'Watchlist Persib HARUS tetap di-poll karena diaktifkan oleh minimal satu guild');

        // Pastikan entri watchlist Man City TIDAK dihapus dari storage
        const wlAfter1 = footballConfig.getWatchlist();
        assert.ok(wlAfter1['city-wl-fx-99'], 'Entri watchlist Man City TIDAK BOLEH dihapus hanya karena klub dinonaktifkan');
        assert.ok(wlAfter1['persib-wl-fx-99'], 'Entri watchlist Persib tetap tersimpan');

        // SKENARIO 2: Tambahkan guild kedua yang mengaktifkan Man City (mancityEnabled: true)
        const GUILD_2_ID = 'guild-test-city-active';
        footballConfig.saveGuildFootballConfig(GUILD_2_ID, {
          enabled: true,
          channelId: 'channel-test-2',
          persibEnabled: false,
          mancityEnabled: true
        });

        // Reset nextPollAt agar siap di-poll
        footballConfig.updateWatchlistEntry('city-wl-fx-99', { nextPollAt: 0 });
        footballConfig.updateWatchlistEntry('persib-wl-fx-99', { nextPollAt: 0 });

        polledFixtures.length = 0;
        await footballScheduler.runSchedulerCycle(mockClient);

        // Sekarang minimal ada 1 guild yang mengaktifkan Man City dan 1 guild yang mengaktifkan Persib
        const polledCity2 = polledFixtures.find(p => p.id === 'city-wl-fx-99');
        const polledPersib2 = polledFixtures.find(p => p.id === 'persib-wl-fx-99');
        assert.ok(polledCity2, 'Watchlist Man City HARUS di-poll saat ada minimal satu guild yang mengaktifkannya');
        assert.ok(polledPersib2, 'Watchlist Persib HARUS tetap di-poll saat ada minimal satu guild yang mengaktifkannya');

        // Bersihkan config guild kedua
        footballConfig.saveGuildFootballConfig(GUILD_2_ID, { enabled: false });
      } finally {
        footballService.fetchFixtureById = originalFetchById;
        footballService.fetchClubFixtures = originalFetchClub;
      }
    });
  });

  describe('15. Production Stability, Season Resolution Engine, API-Football Parameter Integrity & Error Categorization', () => {
    let originalFetch;

    beforeEach(() => {
      originalFetch = global.fetch;
    });

    afterEach(() => {
      global.fetch = originalFetch;
      delete process.env.FOOTBALL_API_PROVIDER;
      delete process.env.FOOTBALL_API_KEY;
      delete process.env.API_FOOTBALL_KEY;
      delete process.env.RAPIDAPI_KEY;
      delete process.env.RAPIDAPI_HOST;
      delete process.env.FOOTBALL_DEFAULT_SEASON;
      footballService.clearFootballCache();
    });

    test('15a. Mandatory Season Parameter: fetchClubFixtures menyertakan &season=... pada URL query API-Football v3', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_season_key_1';

      const requestedUrls = [];
      global.fetch = async (url) => {
        requestedUrls.push(url);
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({ errors: {}, results: 0, response: [] })
        };
      };

      // 1. Uji pemanggilan Persib Bandung
      const resPersib = await footballService.fetchClubFixtures('persib', { from: '2026-11-09', to: '2026-12-09', forceRefresh: true });
      assert.equal(resPersib.success, true);
      assert.equal(requestedUrls.length, 1);
      const persibUrl = requestedUrls[0];
      assert.ok(persibUrl.includes('season=2026'), 'URL fixture Persib wajib menyertakan season=2026');
      assert.ok(persibUrl.includes('team=2445'), 'URL fixture Persib wajib menyertakan team=2445');
      assert.ok(persibUrl.includes('from=2026-11-09'), 'URL fixture Persib wajib menyertakan from=2026-11-09');
      assert.ok(persibUrl.includes('to=2026-12-09'), 'URL fixture Persib wajib menyertakan to=2026-12-09');
      assert.ok(persibUrl.includes('timezone=Asia/Jakarta'), 'URL fixture Persib menyertakan timezone Asia/Jakarta');

      // 2. Uji pemanggilan Manchester City
      requestedUrls.length = 0;
      const resCity = await footballService.fetchClubFixtures('mancity', { from: '2026-11-09', to: '2026-12-09', forceRefresh: true });
      assert.equal(resCity.success, true);
      assert.equal(requestedUrls.length, 1);
      const cityUrl = requestedUrls[0];
      assert.ok(cityUrl.includes('season=2026'), 'URL fixture Man City wajib menyertakan season=2026');
      assert.ok(cityUrl.includes('team=50'), 'URL fixture Man City wajib menyertakan team=50');
      assert.ok(cityUrl.includes('from=2026-11-09'), 'URL fixture Man City wajib menyertakan from=2026-11-09');
      assert.ok(cityUrl.includes('to=2026-12-09'), 'URL fixture Man City wajib menyertakan to=2026-12-09');
    });

    test('15b. Cross-Calendar Season Resolution: boundary dates (31 Des, 1 Jan, 30 Jun, 1 Jul, 1 Ags) & hierarki resolver', () => {
      // 1. Boundary Dates - Format Cross-Year (Premier League & Liga 1)
      assert.equal(footballService.resolveSeasonFromDate('2026-12-31'), 2026, '31 Desember 2026 adalah paruh awal musim 2026');
      assert.equal(footballService.resolveSeasonFromDate('2027-01-01'), 2026, '1 Januari 2027 adalah paruh kedua musim 2026 (2026/2027)');
      assert.equal(footballService.resolveSeasonFromDate('2027-06-30'), 2026, '30 Juni 2027 adalah akhir musim 2026 (2026/2027)');
      assert.equal(footballService.resolveSeasonFromDate('2027-07-01'), 2027, '1 Juli 2027 adalah awal musim baru 2027 (2027/2028)');
      assert.equal(footballService.resolveSeasonFromDate('2027-08-01'), 2027, '1 Agustus 2027 adalah musim 2027 (2027/2028)');

      // 2. Boundary Dates - Format Calendar-Year (Tahun kalender tunggal)
      assert.equal(footballService.resolveSeasonFromDate('2026-12-31', 'calendar'), 2026, 'Calendar-year 31 Des 2026 = 2026');
      assert.equal(footballService.resolveSeasonFromDate('2027-01-01', 'calendar'), 2027, 'Calendar-year 1 Jan 2027 = 2027');
      assert.equal(footballService.resolveSeasonFromDate('2027-06-30', 'calendar'), 2027, 'Calendar-year 30 Jun 2027 = 2027');
      assert.equal(footballService.resolveSeasonFromDate('2027-07-01', 'calendar'), 2027, 'Calendar-year 1 Jul 2027 = 2027');
      assert.equal(footballService.resolveSeasonFromDate('2027-08-01', 'calendar'), 2027, 'Calendar-year 1 Ags 2027 = 2027');

      // 3. Prioritas opsi eksplisit options.season (prioritas tertinggi)
      assert.equal(footballService.resolveFootballSeason('2026-11-09', 'persib', { season: 2024 }), 2024, 'options.season override prioritas tertinggi');
      assert.equal(footballService.resolveFootballSeason('2026-11-09', 'persib', { season: '2025' }), 2025, 'options.season string dikonversi ke integer');

      // 4. Override process.env.FOOTBALL_DEFAULT_SEASON
      process.env.FOOTBALL_DEFAULT_SEASON = '2028';
      assert.equal(footballService.resolveFootballSeason('2026-11-09', 'persib'), 2028, 'FOOTBALL_DEFAULT_SEASON override kalkulasi tanggal');
      delete process.env.FOOTBALL_DEFAULT_SEASON;

      // 5. Penanganan tanggal tidak valid -> fallback ke waktu sekarang
      const fallbackSeason = footballService.resolveFootballSeason('invalid-date-string', 'persib');
      assert.ok(typeof fallbackSeason === 'number' && Number.isFinite(fallbackSeason));
    });

    test('15c. Multi-Competition Normalization: mempertahankan league.season aktual tanpa fallback statis', () => {
      // 1. Premier League dengan season 2025
      const plItem = {
        fixture: { id: 9001, date: '2025-10-15T19:00:00.000Z', status: { short: 'FT' }, venue: { name: 'Etihad Stadium' } },
        league: { id: 39, name: 'Premier League', season: 2025, round: 'Regular Season - 8' },
        teams: { home: { id: 50, name: 'Manchester City' }, away: { id: 33, name: 'Tottenham' } },
        goals: { home: 3, away: 1 },
        score: { fulltime: { home: 3, away: 1 } }
      };
      const normalizedPl = footballService.normalizeApiFootballFixture(plItem, 'mancity');
      assert.equal(normalizedPl.competition.season, 2025, 'Season 2025 Premier League harus dipertahankan');
      assert.equal(normalizedPl.competition.name, 'Premier League');

      // 2. BRI Liga 1 dengan season 2024
      const liga1Item = {
        fixture: { id: 9002, date: '2024-09-23T12:00:00.000Z', status: { short: 'FT' }, venue: { name: 'GBLA' } },
        league: { id: 800, name: 'BRI Liga 1', season: 2024, round: 'Regular Season - 6' },
        teams: { home: { id: 2445, name: 'Persib Bandung' }, away: { id: 10134, name: 'Persija Jakarta' } },
        goals: { home: 2, away: 0 },
        score: { fulltime: { home: 2, away: 0 } }
      };
      const normalizedLiga1 = footballService.normalizeApiFootballFixture(liga1Item, 'persib');
      assert.equal(normalizedLiga1.competition.season, 2024, 'Season 2024 BRI Liga 1 harus dipertahankan');

      // 3. UEFA Champions League dengan season 2026
      const uclItem = {
        fixture: { id: 9003, date: '2026-11-25T20:00:00.000Z', status: { short: 'NS' } },
        league: { id: 2, name: 'UEFA Champions League', season: 2026, round: 'Group Stage - 5' },
        teams: { home: { id: 50, name: 'Manchester City' }, away: { id: 505, name: 'Inter Milan' } },
        goals: { home: null, away: null },
        score: {}
      };
      const normalizedUcl = footballService.normalizeApiFootballFixture(uclItem, 'mancity');
      assert.equal(normalizedUcl.competition.season, 2026, 'Season 2026 UCL harus dipertahankan');

      // 4. Fixture tanpa league.season -> dihitung dari f.date, bukan statis 2026
      const noSeasonItem = {
        fixture: { id: 9004, date: '2025-04-10T15:00:00.000Z', status: { short: 'FT' } },
        league: { id: 800, name: 'Piala Indonesia' },
        teams: { home: { id: 2445, name: 'Persib Bandung' }, away: { id: 2448, name: 'Arema FC' } },
        goals: { home: 1, away: 0 },
        score: {}
      };
      const normalizedNoSeason = footballService.normalizeApiFootballFixture(noSeasonItem, 'persib');
      assert.equal(normalizedNoSeason.competition.season, 2024, 'Bulan April 2025 dihitung sebagai season 2024 untuk liga cross-year');
    });

    test('15d. Error Categorization & Quota Guard: respon API-Football { errors: { season: ... } } dikategorikan INVALID_PARAMETERS', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_season_error_guard';

      let fetchCount = 0;
      global.fetch = async () => {
        fetchCount++;
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({
            get: 'fixtures',
            parameters: { team: '2445' },
            errors: { season: 'The Season field is required.' },
            results: 0,
            response: []
          })
        };
      };

      // 1. Fetch pertama menghasilkan error INVALID_PARAMETERS
      const res = await footballService.fetchClubFixtures('persib', { forceRefresh: true });
      assert.equal(res.success, false, 'Fetch dengan error season harus gagal');
      assert.equal(res.unavailableReason, 'INVALID_PARAMETERS');
      assert.equal(res.failureCategory, 'INVALID_PARAMETERS');
      assert.equal(fetchCount, 1);

      // Verifikasi syncStatus tercatat sebagai INVALID_PARAMETERS
      const persibState = footballConfig.getClubSyncState('persib');
      assert.equal(persibState.syncStatus, 'INVALID_PARAMETERS');
      assert.ok(persibState.lastError.includes('season: The Season field is required'));

      // 2. Fetch kedua (tanpa forceRefresh) harus tertahan oleh Negative Cache (Failure Cooldown 1 jam)
      // Request HTTP TIDAK BOLEH dikirimkan ke provider!
      const res2 = await footballService.fetchClubFixtures('persib');
      assert.equal(res2.success, false);
      assert.equal(res2.inCooldown, true, 'Harus dalam failure cooldown');
      assert.equal(fetchCount, 1, 'HTTP Fetch tidak boleh diulang saat dalam failure cooldown (hemat kuota 60/60)');
    });

    test('15e. fetchStandings Dynamic Season: fetchStandings tidak menggunakan hardcoded default', async () => {
      // 1. Pemanggilan tanpa parameter season -> dihitung otomatis dari tanggal saat ini
      const autoStandings = await footballService.fetchStandings(39, 'mancity', null, { allowMock: true });
      assert.ok(autoStandings);
      assert.equal(typeof autoStandings.season, 'number');
      assert.ok(autoStandings.season >= 2024 && autoStandings.season <= 2030);

      // 2. Pemanggilan dengan parameter season eksplisit
      const customStandings = await footballService.fetchStandings(39, 'mancity', 2024, { allowMock: true });
      assert.equal(customStandings.season, 2024, 'Season eksplisit harus dihormati');
    });

    test('15f. /football-setup status Diagnostics: status command menampilkan status INVALID_PARAMETERS secara akurat', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_status_diag_key';

      // Set state klub Persib ke INVALID_PARAMETERS
      footballConfig.updateClubSyncState('persib', {
        syncStatus: 'INVALID_PARAMETERS',
        syncStatusLabel: 'Parameter / Musim Tidak Valid',
        lastError: 'API-Football Error: season: The Season field is required.',
        failureCategory: 'INVALID_PARAMETERS',
        retryAfter: Date.now() + 3600000
      });

      const apiStatus = footballService.getFootballApiStatus();
      assert.equal(apiStatus.syncStatus, 'INVALID_PARAMETERS', 'Global syncStatus harus membedakan INVALID_PARAMETERS');
      assert.ok(apiStatus.syncStatusLabel.includes('Parameter / Musim Tidak Valid'));
      assert.equal(apiStatus.clubSync.persib.syncStatus, 'INVALID_PARAMETERS');
    });

    test('15g. Provider Credentials: 4 kondisi pengujian (Direct +/- key, RapidAPI +/- key) & isolasi total', () => {
      // Kondisi 1: Direct dengan FOOTBALL_API_KEY valid
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'direct_key_secret_123';
      delete process.env.RAPIDAPI_KEY;
      const directValid = footballService.getProviderConfig();
      assert.equal(directValid.configured, true);
      assert.equal(directValid.provider, 'direct');
      assert.equal(directValid.headers['x-apisports-key'], 'direct_key_secret_123');
      assert.equal(directValid.headers['x-rapidapi-key'], undefined);

      // Kondisi 2: Direct tanpa FOOTBALL_API_KEY (walaupun RAPIDAPI_KEY ada, Direct tidak boleh pakai RAPIDAPI_KEY)
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      delete process.env.FOOTBALL_API_KEY;
      delete process.env.API_FOOTBALL_KEY;
      process.env.RAPIDAPI_KEY = 'some_rapid_key_999';
      const directMissing = footballService.getProviderConfig();
      assert.equal(directMissing.configured, false);
      assert.equal(directMissing.error, 'CREDENTIAL_MISSING');
      assert.ok(directMissing.message.includes('FOOTBALL_API_KEY belum dikonfigurasi'));

      // Kondisi 3: RapidAPI dengan RAPIDAPI_KEY valid
      process.env.FOOTBALL_API_PROVIDER = 'rapidapi';
      process.env.RAPIDAPI_KEY = 'rapid_key_valid_456';
      delete process.env.FOOTBALL_API_KEY;
      const rapidValid = footballService.getProviderConfig();
      assert.equal(rapidValid.configured, true);
      assert.equal(rapidValid.provider, 'rapidapi');
      assert.equal(rapidValid.headers['x-rapidapi-key'], 'rapid_key_valid_456');
      assert.equal(rapidValid.headers['x-apisports-key'], undefined);

      // Kondisi 4: RapidAPI tanpa RAPIDAPI_KEY (walaupun FOOTBALL_API_KEY ada, RapidAPI tidak boleh fallback ke FOOTBALL_API_KEY)
      process.env.FOOTBALL_API_PROVIDER = 'rapidapi';
      delete process.env.RAPIDAPI_KEY;
      process.env.FOOTBALL_API_KEY = 'direct_key_secret_123';
      const rapidMissing = footballService.getProviderConfig();
      assert.equal(rapidMissing.configured, false);
      assert.equal(rapidMissing.error, 'CREDENTIAL_MISSING');
      assert.ok(rapidMissing.message.includes('RAPIDAPI_KEY belum dikonfigurasi'));
    });

    test('15h. /football-setup status: strictly read-only, menampilkan season untuk setiap klub, dan membedakan jenis error', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_diag_readonly_key';

      // Pasang state sinkronisasi klub dengan season
      footballConfig.updateClubSyncState('persib', {
        syncStatus: 'SUCCESS',
        syncStatusLabel: 'Berhasil Tersinkronisasi',
        season: 2026,
        fixturesCount: 5,
        lastSuccessfulSyncAt: new Date().toISOString()
      });
      footballConfig.updateClubSyncState('mancity', {
        syncStatus: 'INVALID_PARAMETERS',
        syncStatusLabel: 'Parameter / Musim Tidak Valid',
        season: 2026,
        lastError: 'API-Football Error: season: The Season field is required.',
        failureCategory: 'INVALID_PARAMETERS'
      });

      // Catat state disk sebelum status command
      const stateBefore = JSON.stringify(footballConfig.getGlobalFootballState());

      // Mock Discord Interaction
      let repliedEmbeds = [];
      const mockInteraction = {
        guild: mockGuild,
        user: { id: 'admin-test' },
        member: { id: 'admin-test', permissions: { has: () => true } },
        options: { getSubcommand: () => 'status' },
        deferReply: async () => {},
        editReply: async (payload) => {
          repliedEmbeds = payload.embeds || [];
        }
      };

      let fetchAttempted = false;
      global.fetch = async () => {
        fetchAttempted = true;
        throw new Error('HTTP request tidak boleh terjadi pada status!');
      };

      await footballSetupCmd.execute(mockInteraction);

      // 1. Verifikasi 0 HTTP request
      assert.equal(fetchAttempted, false, '/football-setup status TIDAK BOLEH memicu HTTP fetch');

      // 2. Verifikasi 0 mutasi state
      const stateAfter = JSON.stringify(footballConfig.getGlobalFootballState());
      assert.equal(stateBefore, stateAfter, '/football-setup status tidak boleh memutasi state');

      // 3. Verifikasi Embed menampilkan season tiap klub dan status
      assert.equal(repliedEmbeds.length, 1);
      const embedData = repliedEmbeds[0].data || {};
      const fields = embedData.fields || [];
      const persibField = fields.find(f => f.name && f.name.includes('Persib Bandung'));
      const cityField = fields.find(f => f.name && f.name.includes('Manchester City'));

      assert.ok(persibField, 'Field Persib harus ada');
      assert.ok(cityField, 'Field Manchester City harus ada');
      assert.ok(persibField.name.includes('Musim 2026'), 'Field Persib menampilkan info musim 2026');
      assert.ok(cityField.name.includes('Musim 2026'), 'Field Man City menampilkan info musim 2026');
      assert.ok(cityField.value.includes('Parameter / Konfigurasi Musim Tidak Valid'), 'Status Man City mendeteksi INVALID_PARAMETERS');
    });
  });

  describe('16. Club Identity & Official Logo Integrity', () => {
    test('16a. Identitas dan logo resmi Persib Bandung tidak menggunakan ID atau logo Albion FC', () => {
      const persib = footballService.CLUBS.PERSIB;
      assert.equal(persib.apiFootballId, 2445, 'API-Football ID Persib harus 2445 (bukan 2378 yang merupakan Albion FC Uruguay)');
      assert.notEqual(persib.apiFootballId, 2378, 'API-Football ID Persib TIDAK boleh 2378');
      assert.equal(persib.theSportsDbId, 139356, 'TheSportsDB ID Persib harus 139356');
      assert.equal(persib.logoUrl, 'https://media.api-sports.io/football/teams/2445.png', 'Logo Persib harus mengarah ke 2445.png');
      assert.ok(!persib.logoUrl.includes('2378'), 'Logo Persib tidak boleh menyertakan ID 2378 (Albion)');
    });

    test('16b. Identitas dan logo resmi Manchester City tetap akurat', () => {
      const mancity = footballService.CLUBS.MANCITY;
      assert.equal(mancity.apiFootballId, 50, 'API-Football ID Manchester City harus 50');
      assert.equal(mancity.theSportsDbId, 133613, 'TheSportsDB ID Manchester City harus 133613');
      assert.equal(mancity.logoUrl, 'https://media.api-sports.io/football/teams/50.png', 'Logo Man City harus mengarah ke 50.png');
    });

    test('16c. Mock fixtures menggunakan logo resmi Persib Bandung (2445) dan Persija Jakarta (10134)', () => {
      const fixtures = footballService.getMockFixtures('persib');
      const persibVsPersija = fixtures.find(f => f.awayTeam?.name === 'Persija Jakarta');
      assert.ok(persibVsPersija, 'Fixture Persib vs Persija harus ada');
      assert.equal(persibVsPersija.homeTeam.logo, 'https://media.api-sports.io/football/teams/2445.png', 'Home team Persib harus berlogo 2445.png');
      assert.equal(persibVsPersija.awayTeam.logo, 'https://media.api-sports.io/football/teams/10134.png', 'Away team Persija harus berlogo 10134.png (bukan 2380)');
    });

    test('16d. Embed laporan hasil (Match Report) Persib menggunakan thumbnail logo resmi Persib, bukan Albion', () => {
      const sampleFixture = {
        id: 'test-report-logo-check',
        clubKey: 'persib',
        competition: { name: 'BRI Liga 1 Indonesia', type: 'league' },
        homeTeam: { name: 'Persib Bandung', logo: footballService.CLUBS.PERSIB.logoUrl },
        awayTeam: { name: 'Persija Jakarta', logo: 'https://media.api-sports.io/football/teams/10134.png' },
        score: { home: 3, away: 1 },
        status: { label: 'Full Time' }
      };

      const embed = footballFormatter.buildMatchReportEmbed(sampleFixture, 'persib', null, { isTest: true });
      const embedData = embed.data || {};

      assert.equal(embedData.thumbnail?.url, 'https://media.api-sports.io/football/teams/2445.png', 'Thumbnail Match Report Persib harus 2445.png');
      assert.notEqual(embedData.thumbnail?.url, 'https://media.api-sports.io/football/teams/2378.png', 'Thumbnail TIDAK boleh mengarah ke 2378.png (Albion)');
    });

    test('16e. Embed laporan hasil (Match Report) Manchester City menggunakan thumbnail logo resmi Man City', () => {
      const sampleFixture = {
        id: 'test-mancity-logo-check',
        clubKey: 'mancity',
        competition: { name: 'Premier League', type: 'league' },
        homeTeam: { name: 'Manchester City', logo: footballService.CLUBS.MANCITY.logoUrl },
        awayTeam: { name: 'Liverpool', logo: 'https://media.api-sports.io/football/teams/40.png' },
        score: { home: 1, away: 0 },
        status: { label: 'Full Time' }
      };

      const embed = footballFormatter.buildMatchReportEmbed(sampleFixture, 'mancity', null, { isTest: true });
      const embedData = embed.data || {};

      assert.equal(embedData.thumbnail?.url, 'https://media.api-sports.io/football/teams/50.png', 'Thumbnail Match Report Man City harus 50.png');
    });

    test('16f. Embed pengingat (Match Reminder) Persib dan Man City menggunakan logo klub yang tepat', () => {
      const persibFixture = {
        clubKey: 'persib',
        competition: { name: 'BRI Liga 1 Indonesia' },
        homeTeam: { name: 'Persib Bandung' },
        awayTeam: { name: 'Arema FC' },
        status: { isUpcoming: true }
      };
      const cityFixture = {
        clubKey: 'mancity',
        competition: { name: 'Premier League' },
        homeTeam: { name: 'Manchester City' },
        awayTeam: { name: 'Chelsea' },
        status: { isUpcoming: true }
      };

      const persibReminder = footballFormatter.buildMatchReminderEmbed([persibFixture]);
      const cityReminder = footballFormatter.buildMatchReminderEmbed([cityFixture]);

      assert.equal(persibReminder.data.thumbnail?.url, 'https://media.api-sports.io/football/teams/2445.png', 'Thumbnail reminder Persib harus 2445.png');
      assert.equal(cityReminder.data.thumbnail?.url, 'https://media.api-sports.io/football/teams/50.png', 'Thumbnail reminder Man City harus 50.png');
    });
  });
});
