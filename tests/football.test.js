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
          parameters: { team: '2378', next: '10' },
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
          parameters: { team: '2378', next: '10' },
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
          parameters: { team: '2378', next: '10' },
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
          away: { id: 2378, name: 'Persib Bandung' }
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

        if (url.includes('team=2378')) {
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
      assert.ok(capturedUrl.includes('team=2378'), 'URL harus menyertakan ID Persib Bandung (2378)');
      assert.ok(capturedUrl.includes('timezone=Asia/Jakarta') || capturedUrl.includes('timezone=Asia%2FJakarta'), 'URL harus menyertakan timezone Asia/Jakarta');
    });

    test('11b. Persib Bandung dan Manchester City dicari secara terpisah dengan ID tim yang tepat', async () => {
      process.env.FOOTBALL_API_PROVIDER = 'direct';
      process.env.FOOTBALL_API_KEY = 'test_free_key_2';

      const queriedTeams = [];
      global.fetch = async (url) => {
        if (url.includes('team=2378')) queriedTeams.push('persib');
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

      assert.deepEqual(queriedTeams, ['persib', 'mancity'], 'Persib (2378) dan Man City (50) harus dicari secara terpisah');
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
      assert.equal(res.unavailableReason, 'FETCH_FAILED');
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
});
