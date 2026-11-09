/**
 * Discord Server Builder Bot - /football-setup Command
 * Menyiapkan channel #football-info, mengelola status scheduler, konfigurasi klub,
 * dan menyediakan fungsi pengujian format pengingat serta laporan pertandingan.
 */

const {
  SlashCommandBuilder,
  EmbedBuilder,
  ChannelType,
  PermissionFlagsBits
} = require('discord.js');
const { AccessLevel, CommandCategory, validateCommandAccess } = require('../utils/rbac');
const { normalizeName } = require('../builders/matchingUtils');
const {
  getGuildFootballConfig,
  saveGuildFootballConfig,
  getGuildFootballState,
  getWatchlist,
  getRollingRequestCount,
  getClubSyncState
} = require('../services/footballConfig');
const {
  CLUBS,
  getFootballApiStatus,
  getProviderConfig,
  checkProviderHealth,
  fetchClubFixtures,
  fetchStandings
} = require('../services/footballService');
const {
  buildMatchReminderEmbed,
  buildMatchReportEmbed
} = require('../services/footballFormatter');
const { isSchedulerActive } = require('../services/footballScheduler');
const { logStaffActivity, SUCCESS_COLOR, WARNING_COLOR, DANGER_COLOR } = require('../services/modLogService');
const logger = require('../utils/logger');

const FOOTBALL_CHANNEL_NAME = 'football-info';

/**
 * Mencari channel football-info yang sudah ada di server (exact / normalized)
 * @param {import('discord.js').Guild} guild
 * @returns {import('discord.js').GuildChannel|null}
 */
function findFootballChannel(guild) {
  if (!guild || !guild.channels?.cache) return null;
  const channelList = typeof guild.channels.cache.values === 'function'
    ? Array.from(guild.channels.cache.values())
    : (Array.isArray(guild.channels.cache) ? guild.channels.cache : []);

  return channelList.find(c => {
    if (!c || !c.name) return false;
    const norm = normalizeName(c.name);
    return norm === 'football-info' || norm === 'footballinfo' || c.name.toLowerCase().includes('football-info');
  }) || null;
}

/**
 * Mencari kategori INFORMATION jika tersedia di server
 * @param {import('discord.js').Guild} guild
 * @returns {import('discord.js').CategoryChannel|null}
 */
function findInformationCategory(guild) {
  if (!guild || !guild.channels?.cache) return null;
  const channelList = typeof guild.channels.cache.values === 'function'
    ? Array.from(guild.channels.cache.values())
    : (Array.isArray(guild.channels.cache) ? guild.channels.cache : []);

  return channelList.find(c => {
    if (!c || !c.name || c.type !== ChannelType.GuildCategory) return false;
    const norm = normalizeName(c.name);
    return norm === 'information' || norm === 'info' || c.name.toUpperCase().includes('INFORMATION');
  }) || null;
}

/**
 * Membangun permission overwrites untuk channel #football-info
 * @param {import('discord.js').Guild} guild
 * @param {import('discord.js').GuildMember|null} me
 * @returns {Array<object>}
 */
function buildFootballChannelOverwrites(guild, me) {
  const overwrites = [
    {
      id: guild.roles.everyone.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AddReactions
      ],
      deny: [
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.CreatePublicThreads,
        PermissionFlagsBits.CreatePrivateThreads
      ]
    }
  ];

  if (me) {
    overwrites.push({
      id: me.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.ReadMessageHistory
      ]
    });
  }

  return overwrites;
}

/**
 * Format timestamp ketersediaan budget reguler ke format lengkap dan Discord relative timestamp
 * Contoh: "10 November 2026, 11:35 WIB (<t:1794285358:R>)"
 * @param {number|null|undefined} timestampMs - Epoch timestamp dalam milidetik
 * @returns {string}
 */
function formatBudgetAvailableTime(timestampMs) {
  if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs) || timestampMs <= 0) {
    return 'Menunggu rolling 24h';
  }
  const now = Date.now();
  if (timestampMs <= now) {
    return 'Menunggu evaluasi scheduler';
  }
  const d = new Date(timestampMs);
  if (isNaN(d.getTime())) {
    return 'Menunggu rolling 24h';
  }
  const dateStr = d.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta'
  });
  const timeStr = d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta'
  }).replace('.', ':');
  const unixSeconds = Math.floor(timestampMs / 1000);
  return `${dateStr}, ${timeStr} WIB (<t:${unixSeconds}:R>)`;
}

module.exports = {
  accessLevel: AccessLevel.ADMIN,
  category: CommandCategory.SERVER_INFO,

  data: new SlashCommandBuilder()
    .setName('football-setup')
    .setDescription('Konfigurasi pusat informasi, pengingat, dan hasil pertandingan Persib & Man City.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(sub =>
      sub
        .setName('setup')
        .setDescription('Menyiapkan atau menggunakan kembali channel #football-info dan mengaktifkan scheduler.')
    )
    .addSubcommand(sub =>
      sub
        .setName('status')
        .setDescription('Melihat status integrasi, scheduler, channel, dan jadwal pertandingan berikutnya.')
    )
    .addSubcommand(sub =>
      sub
        .setName('test')
        .setDescription('Mengirim pesan pengujian simulasi (reminder atau hasil) ke channel #football-info.')
        .addStringOption(opt =>
          opt
            .setName('tipe')
            .setDescription('Jenis format pengujian yang ingin disimulasikan')
            .setRequired(true)
            .addChoices(
              { name: 'Pengingat Persib (Match Day)', value: 'reminder_persib' },
              { name: 'Pengingat Man City (D-1)', value: 'reminder_mancity' },
              { name: 'Pengingat Gabungan (Kedua Klub)', value: 'reminder_combined' },
              { name: 'Laporan Hasil: Menang', value: 'report_win' },
              { name: 'Laporan Hasil: Seri', value: 'report_draw' },
              { name: 'Laporan Hasil: Kalah', value: 'report_loss' },
              { name: 'Update Klasemen Liga', value: 'standings' }
            )
        )
    )
    .addSubcommand(sub =>
      sub
        .setName('enable')
        .setDescription('Mengaktifkan scheduler pengingat dan pemantauan hasil pertandingan.')
    )
    .addSubcommand(sub =>
      sub
        .setName('disable')
        .setDescription('Menonaktifkan scheduler tanpa menghapus channel atau data tracking.')
    ),

  async execute(interaction) {
    const { guild, user } = interaction;

    if (!guild) {
      return interaction.reply({
        content: '❌ Perintah `/football-setup` hanya dapat dijalankan di dalam server Discord.',
        ephemeral: true
      });
    }

    // Acknowledge segera (< 3 detik) untuk mencegah DiscordAPIError 10062 Unknown interaction
    await interaction.deferReply({ ephemeral: true });

    // 1. Validasi Hak Akses RBAC (Administrator / Server Owner)
    const accessCheck = validateCommandAccess(interaction, module.exports);
    if (!accessCheck.isAllowed) {
      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(DANGER_COLOR)
            .setTitle('❌ Akses Ditolak')
            .setDescription(accessCheck.reason || 'Perintah ini dikhususkan untuk Administrator atau Pemilik Server.')
        ]
      });
    }

    const subcommand = interaction.options.getSubcommand();
    const config = getGuildFootballConfig(guild.id);
    const me = guild.members?.me;

    // A. SUBCOMMAND: STATUS (Strictly Read-Only — Tidak memanggil external fetch/provider)
    if (subcommand === 'status') {
      const apiStatus = getFootballApiStatus();
      const schedulerStatus = isSchedulerActive();
      const state = getGuildFootballState(guild.id) || {};
      const configuredChannel = config.channelId ? guild.channels.cache.get(config.channelId) : null;

      const persibSync = getClubSyncState('persib');
      const citySync = getClubSyncState('mancity');

      // Ambil jadwal dari cache lokal guild (state.fixturesCache) tanpa memicu fetch eksternal
      const cachedFixtures = Array.isArray(state.fixturesCache) ? state.fixturesCache : [];
      const persibFixtures = cachedFixtures.filter(f => f.clubKey === 'persib');
      const cityFixtures = cachedFixtures.filter(f => f.clubKey === 'mancity');

      let nextPersibText = '⚪ Belum ada data sinkronisasi jadwal.';
      if (persibFixtures.length > 0) {
        const next = persibFixtures[0];
        const badge = next.status?.isLive ? '🔴 LIVE' : (next.status?.isFinished ? '🏁 Selesai' : '⏳ Terjadwal');
        const syncTimeLabel = persibSync?.lastSuccessfulSyncAt
          ? new Date(persibSync.lastSuccessfulSyncAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) + ' WIB'
          : 'Data Cache Sebelumnya';
        nextPersibText = `**${next.homeTeam?.name || 'Persib'}** vs **${next.awayTeam?.name || 'Lawan'}** (${badge})\n🏆 ${next.competition?.name || 'Kompetisi'}\n📅 ${next.formattedDateId || next.kickOffUtc} (${next.timeWib || ''})\n*(Data Terakhir Diketahui: ${syncTimeLabel})*`;
      } else if (persibSync && persibSync.syncStatus === 'INVALID_PARAMETERS') {
        nextPersibText = `⚠️ *Parameter / Konfigurasi Musim Tidak Valid (${persibSync.lastError || 'Periksa Konfigurasi Season'}).*`;
      } else if (persibSync && persibSync.syncStatus === 'IN_COOLDOWN') {
        const isFiniteRetry = typeof persibSync.retryAfter === 'number' && Number.isFinite(persibSync.retryAfter) && persibSync.retryAfter > Date.now();
        const waitSec = isFiniteRetry ? Math.ceil((persibSync.retryAfter - Date.now()) / 1000) : 60;
        nextPersibText = `⚠️ *Jadwal dalam cooldown (${persibSync.failureCategory || 'Backoff'}). Retry otomatis dalam ${waitSec} detik.*`;
      } else if (persibSync && persibSync.syncStatus === 'PROVIDER_QUOTA_LOW') {
        const waitSec = (persibSync.retryAfter && typeof persibSync.retryAfter === 'number' && Number.isFinite(persibSync.retryAfter) && persibSync.retryAfter > Date.now())
          ? Math.ceil((persibSync.retryAfter - Date.now()) / 1000)
          : null;
        const resetInfo = waitSec ? ` Retry otomatis dalam ${waitSec} detik.` : '';
        nextPersibText = `⚠️ *Sinkronisasi ditunda: Kuota provider tersisa sangat sedikit. Request non-prioritas ditunda.${resetInfo}*`;
      } else if (persibSync && persibSync.syncStatus === 'BUDGET_EXHAUSTED') {
        nextPersibText = `⚠️ *Sinkronisasi ditunda: Budget reguler 24 jam tercapai (60/60).*`;
      } else if (persibSync && persibSync.syncStatus === 'FAILED') {
        nextPersibText = `⚠️ *Sinkronisasi terakhir gagal (${persibSync.lastError || persibSync.failureCategory || 'Koneksi API bermasalah'}).*`;
      } else if (persibSync && persibSync.syncStatus === 'EMPTY_SUCCESS') {
        nextPersibText = 'ℹ️ *Sinkronisasi berhasil, tetapi provider tidak mengembalikan jadwal pada periode pencarian.*';
      }

      let nextCityText = '⚪ Belum ada data sinkronisasi jadwal.';
      if (cityFixtures.length > 0) {
        const next = cityFixtures[0];
        const badge = next.status?.isLive ? '🔴 LIVE' : (next.status?.isFinished ? '🏁 Selesai' : '⏳ Terjadwal');
        const syncTimeLabel = citySync?.lastSuccessfulSyncAt
          ? new Date(citySync.lastSuccessfulSyncAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) + ' WIB'
          : 'Data Cache Sebelumnya';
        nextCityText = `**${next.homeTeam?.name || 'Manchester City'}** vs **${next.awayTeam?.name || 'Lawan'}** (${badge})\n🏆 ${next.competition?.name || 'Kompetisi'}\n📅 ${next.formattedDateId || next.kickOffUtc} (${next.timeWib || ''})\n*(Data Terakhir Diketahui: ${syncTimeLabel})*`;
      } else if (citySync && citySync.syncStatus === 'INVALID_PARAMETERS') {
        nextCityText = `⚠️ *Parameter / Konfigurasi Musim Tidak Valid (${citySync.lastError || 'Periksa Konfigurasi Season'}).*`;
      } else if (citySync && citySync.syncStatus === 'IN_COOLDOWN') {
        const isFiniteRetry = typeof citySync.retryAfter === 'number' && Number.isFinite(citySync.retryAfter) && citySync.retryAfter > Date.now();
        const waitSec = isFiniteRetry ? Math.ceil((citySync.retryAfter - Date.now()) / 1000) : 60;
        nextCityText = `⚠️ *Jadwal dalam cooldown (${citySync.failureCategory || 'Backoff'}). Retry otomatis dalam ${waitSec} detik.*`;
      } else if (citySync && citySync.syncStatus === 'PROVIDER_QUOTA_LOW') {
        const waitSec = (citySync.retryAfter && typeof citySync.retryAfter === 'number' && Number.isFinite(citySync.retryAfter) && citySync.retryAfter > Date.now())
          ? Math.ceil((citySync.retryAfter - Date.now()) / 1000)
          : null;
        const resetInfo = waitSec ? ` Retry otomatis dalam ${waitSec} detik.` : '';
        nextCityText = `⚠️ *Sinkronisasi ditunda: Kuota provider tersisa sangat sedikit. Request non-prioritas ditunda.${resetInfo}*`;
      } else if (citySync && citySync.syncStatus === 'BUDGET_EXHAUSTED') {
        nextCityText = `⚠️ *Sinkronisasi ditunda: Budget reguler 24 jam tercapai (60/60).*`;
      } else if (citySync && citySync.syncStatus === 'FAILED') {
        nextCityText = `⚠️ *Sinkronisasi terakhir gagal (${citySync.lastError || citySync.failureCategory || 'Koneksi API bermasalah'}).*`;
      } else if (citySync && citySync.syncStatus === 'EMPTY_SUCCESS') {
        nextCityText = 'ℹ️ *Sinkronisasi berhasil, tetapi provider tidak mengembalikan jadwal pada periode pencarian.*';
      }

      const remindersCount = Object.keys(state.remindersSent || {}).length;
      const reportsCount = Object.keys(state.reportsSent || {}).length;

      // 1. Provider Connectivity
      let connDisplay = '⚪ Belum Diverifikasi (Not Verified)';
      if (apiStatus.connectionStatus === 'connected') {
        connDisplay = '🟢 Terhubung (Connected)';
      } else if (apiStatus.connectionStatus === 'unauthorized') {
        connDisplay = '🔴 Tidak Diizinkan (Unauthorized)';
      } else if (apiStatus.connectionStatus === 'rate_limited') {
        connDisplay = '🟡 Rate Limited (Dibatasi Provider)';
      } else if (apiStatus.connectionStatus === 'unavailable') {
        connDisplay = '🔴 Tidak Tersedia (Unavailable)';
      }

      // 2. Fixture Synchronization
      const lastSyncText = apiStatus.lastSuccessfulSyncAt
        ? new Date(apiStatus.lastSuccessfulSyncAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) + ' WIB'
        : 'Belum Ada';

      let syncDisplay = '⚪ Belum Pernah Tersinkronisasi (Never Synced)';
      if (apiStatus.syncStatus === 'SUCCESS') {
        syncDisplay = `🟢 Berhasil Tersinkronisasi (${lastSyncText})`;
      } else if (apiStatus.syncStatus === 'INVALID_PARAMETERS') {
        syncDisplay = `🔴 Parameter / Musim Tidak Valid (${apiStatus.lastError || 'Periksa Konfigurasi Season'})`;
      } else if (apiStatus.syncStatus === 'IN_COOLDOWN') {
        const cooldownEntries = Object.values(apiStatus.activeCooldowns || {});
        const first = cooldownEntries[0];
        const waitSec = (first && typeof first.retryAfter === 'number' && Number.isFinite(first.retryAfter) && first.retryAfter > Date.now())
          ? Math.ceil((first.retryAfter - Date.now()) / 1000)
          : 0;
        syncDisplay = `🟡 Sedang Dalam Cooldown (${first?.category || 'Backoff'} - ${Math.max(1, waitSec)}s tersisa)`;
      } else if (apiStatus.syncStatus === 'PROVIDER_QUOTA_LOW') {
        syncDisplay = '🟡 Kuota Provider Menipis (Request Non-Prioritas Ditunda)';
      } else if (apiStatus.syncStatus === 'BUDGET_EXHAUSTED') {
        syncDisplay = '🟡 Budget Reguler 24 Jam Tercapai (60/60)';
      } else if (apiStatus.syncStatus === 'FAILED') {
        syncDisplay = `🔴 Gagal Sinkronisasi (${apiStatus.lastError || 'Terjadi Kesalahan'})`;
      }

      // 3. Scheduler Status
      let schedulerDisplay = '🔴 Nonaktif';
      if (schedulerStatus) {
        if (apiStatus.syncStatus === 'PROVIDER_QUOTA_LOW') {
          const retryAfter = apiStatus.retryAfter || (apiStatus.clubSync?.persib?.retryAfter) || (apiStatus.clubSync?.mancity?.retryAfter) || null;
          const waitSec = (retryAfter && typeof retryAfter === 'number' && Number.isFinite(retryAfter) && retryAfter > Date.now())
            ? Math.ceil((retryAfter - Date.now()) / 1000)
            : null;
          const resetText = waitSec ? ` (Reset dalam ${waitSec}s)` : '';
          schedulerDisplay = `🟡 Berjalan — Discovery Terjeda (Kuota Provider Menipis)${resetText}`;
        } else if (apiStatus.regularBudgetCount >= 60) {
          const availFormatted = formatBudgetAvailableTime(apiStatus.nextRegularBudgetAvailableAt);
          const isFuture = typeof apiStatus.nextRegularBudgetAvailableAt === 'number' && apiStatus.nextRegularBudgetAvailableAt > Date.now();
          const availInfo = isFuture ? ` (Tersedia lagi: ${availFormatted})` : ` (${availFormatted})`;
          schedulerDisplay = `🟡 Berjalan — Discovery Terjeda Budget${availInfo}`;
        } else if (apiStatus.syncStatus === 'IN_COOLDOWN') {
          schedulerDisplay = `🟡 Berjalan — Discovery Terjeda Backoff Cooldown`;
        } else if (apiStatus.syncStatus === 'INVALID_PARAMETERS') {
          schedulerDisplay = `🔴 Berjalan — Discovery Terhenti (Parameter / Musim Tidak Valid)`;
        } else {
          schedulerDisplay = '🟢 Berjalan Normal (Heartbeat 60s)';
        }
      }

      // 4. Budget & Quota Breakdown
      const providerQuotaText = apiStatus.requestsRemaining !== null && apiStatus.lastReadAt !== null
        ? `${apiStatus.requestsRemaining}/${apiStatus.requestsLimit || '100'} req (Mode: ${apiStatus.quotaMode || 'normal'})`
        : 'Belum Terverifikasi';

      const availFormatted = formatBudgetAvailableTime(apiStatus.nextRegularBudgetAvailableAt);
      const isFuture = typeof apiStatus.nextRegularBudgetAvailableAt === 'number' && apiStatus.nextRegularBudgetAvailableAt > Date.now();
      const regNextText = (apiStatus.regularBudgetCount >= 60 && availFormatted)
        ? (isFuture ? ` (Tersedia lagi: ${availFormatted})` : ` (${availFormatted})`)
        : '';
      const regBudgetText = `${apiStatus.regularBudgetCount || 0}/60 req${apiStatus.regularBudgetCount >= 60 ? ` ⚠️ Penuh${regNextText}` : ''}`;
      const prioBudgetText = `${apiStatus.priorityBudgetCount || 0}/20 req (Khusus Laporan Pertandingan)`;
      const healthCheckText = `${apiStatus.healthCheckCount || 0} check/24 jam (Terisolasi dari Budget)`;

      // Ringkasan Watchlist
      const watchlist = getWatchlist();
      const wlEntries = Object.values(watchlist);
      const totalWatchlist = wlEntries.length;
      const liveCount = wlEntries.filter(w => w.status?.isLive || w.state === 'LIVE').length;
      const pendingReportCount = wlEntries.filter(w => w.state === 'FINAL_PENDING_REPORT').length;
      const reportSentCount = wlEntries.filter(w => w.state === 'REPORT_SENT').length;
      const watchlistText = `${totalWatchlist} Dipantau (${liveCount} LIVE • ${pendingReportCount} Pending Report • ${reportSentCount} Selesai)`;

      const statusEmbed = new EmbedBuilder()
        .setColor(config.enabled ? SUCCESS_COLOR : WARNING_COLOR)
        .setTitle('⚽ Status Fitur Football Info (Persib & Man City)')
        .setDescription(
          `Pusat monitoring jadwal, pengingat otomatis, dan laporan hasil pertandingan sepak bola.\n\n` +
          `**⚙️ Konfigurasi Sistem**\n` +
          `• **Status Fitur:** ${config.enabled ? '🟢 Aktif' : '🔴 Nonaktif'}\n` +
          `• **Channel Target:** ${configuredChannel ? `<#${configuredChannel.id}> (\`#${configuredChannel.name}\`)` : '⚠️ Belum Dikonfigurasi (Gunakan `/football-setup setup`)'}\n` +
          `• **Scheduler Bot:** ${schedulerDisplay}\n` +
          `• **Provider Terpilih:** ${apiStatus.provider}\n` +
          `• **Kredensial API:** ${apiStatus.keyMasked ? 'Tersedia (' + apiStatus.keyMasked + ')' : 'Belum Dikonfigurasi'}\n\n` +
          `**📡 Provider Connectivity (Endpoint /status)**\n` +
          `• **Status Koneksi API:** **${connDisplay}**\n` +
          `• **Sisa Kuota Provider:** ${providerQuotaText}\n\n` +
          `**🔄 Fixture Synchronization (Jadwal Pertandingan)**\n` +
          `• **Status Sinkronisasi:** **${syncDisplay}**\n` +
          `• **Terakhir Sinkronisasi Berhasil:** ${lastSyncText}\n\n` +
          `**📊 Penggunaan Budget Internal Bot**\n` +
          `• **Budget Reguler:** ${regBudgetText}\n` +
          `• **Cadangan Match Report:** ${prioBudgetText}\n` +
          `• **Health-Check Activity:** ${healthCheckText}\n\n` +
          `**📋 Active Match Watchlist**\n` +
          `• **Status Pemantauan:** ${watchlistText}\n` +
          `• **Riwayat Notifikasi:** ${remindersCount} Pengingat • ${reportsCount} Laporan Hasil\n`
        )
        .addFields(
          { name: `🔵 Jadwal Terdekat: Persib Bandung${persibSync?.season ? ` (Musim ${persibSync.season})` : ''}`, value: nextPersibText, inline: false },
          { name: `🩵 Jadwal Terdekat: Manchester City${citySync?.season ? ` (Musim ${citySync.season})` : ''}`, value: nextCityText, inline: false }
        )
        .setFooter({ text: 'Discord Server Builder • Football Engine v2' })
        .setTimestamp();

      return interaction.editReply({ embeds: [statusEmbed] });
    }

    // B. SUBCOMMAND: ENABLE
    if (subcommand === 'enable') {
      if (!config.channelId) {
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(WARNING_COLOR)
              .setTitle('⚠️ Channel Belum Dikonfigurasi')
              .setDescription('Silakan jalankan `/football-setup setup` terlebih dahulu untuk menyiapkan channel `#football-info`.')
          ]
        });
      }

      saveGuildFootballConfig(guild.id, { enabled: true });
      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(SUCCESS_COLOR)
            .setTitle('✅ Fitur Football Info Diaktifkan')
            .setDescription(`Scheduler aktif dan akan mengirim pengingat serta laporan hasil ke <#${config.channelId}>.`)
        ]
      });
    }

    // C. SUBCOMMAND: DISABLE
    if (subcommand === 'disable') {
      saveGuildFootballConfig(guild.id, { enabled: false });
      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(WARNING_COLOR)
            .setTitle('⏸️ Fitur Football Info Dinonaktifkan')
            .setDescription('Scheduler dihentikan sementara. Seluruh channel dan riwayat data tetap dipertahankan.')
        ]
      });
    }

    // D. SUBCOMMAND: SETUP
    if (subcommand === 'setup') {
      // Periksa izin bot ManageChannels jika perlu membuat channel
      if (me && typeof me.permissions?.has === 'function') {
        if (!me.permissions.has(PermissionFlagsBits.ManageChannels)) {
          return interaction.editReply({
            embeds: [
              new EmbedBuilder()
                .setColor(DANGER_COLOR)
                .setTitle('❌ Izin Bot Tidak Mencukupi')
                .setDescription('Bot memerlukan izin **Manage Channels (Kelola Saluran)** untuk membuat atau mengonfigurasi channel `#football-info`.')
            ]
          });
        }
      }

      const existingChannel = findFootballChannel(guild);
      let targetChannel = null;
      let channelAction = 'reused';

      if (existingChannel) {
        if (existingChannel.type !== ChannelType.GuildText) {
          return interaction.editReply({
            embeds: [
              new EmbedBuilder()
                .setColor(DANGER_COLOR)
                .setTitle('❌ Konflik Tipe Channel')
                .setDescription(
                  `Ditemukan resource bernama **${existingChannel.name}**, namun tipenya bukan Text Channel (tipe: ${existingChannel.type}).\n\n` +
                  'Sesuai aturan keamanan non-destruktif, bot tidak akan menghapus atau mengubah channel tersebut secara otomatis.'
                )
            ]
          });
        }
        targetChannel = existingChannel;
      } else {
        // Buat channel baru
        const infoCat = findInformationCategory(guild);
        const overwrites = buildFootballChannelOverwrites(guild, me);

        try {
          targetChannel = await guild.channels.create({
            name: FOOTBALL_CHANNEL_NAME,
            type: ChannelType.GuildText,
            parent: infoCat ? infoCat.id : null,
            topic: 'Pusat jadwal pertandingan, pengingat, dan laporan hasil Persib Bandung & Manchester City.',
            permissionOverwrites: overwrites,
            reason: 'Setup channel Football Info oleh Administrator'
          });
          channelAction = 'created';
          logger.success(`[FootballSetup] Channel #${targetChannel.name} berhasil dibuat di ${guild.name}`);
        } catch (err) {
          logger.error(`[FootballSetup] Gagal membuat channel #${FOOTBALL_CHANNEL_NAME}: ${err.message}`);
          return interaction.editReply({
            embeds: [
              new EmbedBuilder()
                .setColor(DANGER_COLOR)
                .setTitle('❌ Gagal Membuat Channel')
                .setDescription(`Terjadi kesalahan teknis saat membuat channel: **${err.message}**`)
            ]
          });
        }
      }

      // Simpan channelId dan aktifkan fitur
      saveGuildFootballConfig(guild.id, {
        channelId: targetChannel.id,
        enabled: true
      });

      // Audit log pengurus
      try {
        await logStaffActivity(guild, {
          executor: user,
          action: '⚽ Setup Football Info',
          description: `Channel <#${targetChannel.id}> (${channelAction}) telah disiapkan dan fitur diaktifkan.`,
          color: SUCCESS_COLOR
        }).catch(() => {});
      } catch {}

      const parentInfo = targetChannel.parentId
        ? guild.channels.cache.get(targetChannel.parentId)?.name || 'Kategori Terkait'
        : 'Root (Tanpa Kategori)';

      const setupEmbed = new EmbedBuilder()
        .setColor(SUCCESS_COLOR)
        .setTitle('⚽ Setup Football Info Selesai')
        .setDescription(
          `Fitur Football Info untuk **Persib Bandung** dan **Manchester City** telah berhasil dikonfigurasi!\n\n` +
          `📋 **Rincian Konfigurasi:**\n` +
          `• **Channel:** <#${targetChannel.id}> (\`#${targetChannel.name}\`) [${channelAction === 'created' ? '✅ Baru Dibuat' : '♻️ Digunakan Kembali'}]\n` +
          `• **Kategori Induk:** **${parentInfo}**\n` +
          `• **Status Fitur:** 🟢 Aktif\n` +
          `• **Pengingat Persib:** ⏰ Pukul **07.00 WIB** pada **Hari Pertandingan**\n` +
          `• **Pengingat Man City:** ⏰ Pukul **07.00 WIB** pada **H-1 (D-1)**\n` +
          `• **Laporan Hasil:** Otomatis dikirim setelah pertandingan Full Time / Selesai\n` +
          `• **Update Klasemen:** Otomatis disertakan untuk pertandingan liga\n\n` +
          `💡 *Anda dapat mengetik \`/football-setup test\` untuk menguji tampilan pengingat atau laporan hasil pertandingan.*`
        )
        .setFooter({ text: 'Discord Server Builder • Football Setup' })
        .setTimestamp();

      return interaction.editReply({ embeds: [setupEmbed] });
    }

    // E. SUBCOMMAND: TEST
    if (subcommand === 'test') {
      const testType = interaction.options.getString('tipe');
      const targetChannel = config.channelId ? guild.channels.cache.get(config.channelId) : null;

      if (!targetChannel) {
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(WARNING_COLOR)
              .setTitle('⚠️ Channel Belum Tersedia')
              .setDescription('Silakan jalankan `/football-setup setup` terlebih dahulu untuk membuat atau mendaftarkan channel `#football-info`.')
          ]
        });
      }

      let testEmbed = null;

      if (testType === 'reminder_persib') {
        const persibFixtures = await fetchClubFixtures('persib', { allowMock: true });
        testEmbed = buildMatchReminderEmbed([persibFixtures[0]], { isTest: true });
      } else if (testType === 'reminder_mancity') {
        const cityFixtures = await fetchClubFixtures('mancity', { allowMock: true });
        testEmbed = buildMatchReminderEmbed([cityFixtures[0]], { isTest: true });
      } else if (testType === 'reminder_combined') {
        const persibFixtures = await fetchClubFixtures('persib', { allowMock: true });
        const cityFixtures = await fetchClubFixtures('mancity', { allowMock: true });
        testEmbed = buildMatchReminderEmbed([persibFixtures[0], cityFixtures[0]], { isTest: true });
      } else if (testType === 'report_win') {
        const sampleFixture = {
          id: 'test-win-1',
          clubKey: 'persib',
          competition: { name: 'BRI Liga 1 Indonesia', type: 'league', season: 2026 },
          homeTeam: { name: 'Persib Bandung', logo: CLUBS.PERSIB.logoUrl, clubKey: 'persib' },
          awayTeam: { name: 'Persija Jakarta', logo: 'https://media.api-sports.io/football/teams/10134.png' },
          status: { label: 'Full Time (Selesai)' },
          formattedDateId: 'Sabtu, 14 November 2026',
          timeWib: '19.00 WIB',
          venue: 'Stadion Gelora Bandung Lautan Api',
          score: { home: 3, away: 1 },
          events: [
            { time: 18, player: 'David da Silva', assist: 'Ciro Alves', type: 'Goal' },
            { time: 54, player: 'Beckham Putra', assist: null, type: 'Goal' },
            { time: 77, player: 'Ciro Alves', assist: 'Marc Klok', type: 'Goal' },
            { time: 89, player: 'Gustavo Almeida', assist: null, type: 'Goal' }
          ],
          statistics: [
            { statistics: [{ type: 'Ball Possession', value: '58%' }, { type: 'Total Shots', value: 16 }, { type: 'Shots on Goal', value: 8 }, { type: 'Corner Kicks', value: 6 }, { type: 'Fouls', value: 10 }, { type: 'Yellow Cards', value: 2 }, { type: 'Red Cards', value: 0 }] },
            { statistics: [{ type: 'Ball Possession', value: '42%' }, { type: 'Total Shots', value: 8 }, { type: 'Shots on Goal', value: 3 }, { type: 'Corner Kicks', value: 2 }, { type: 'Fouls', value: 15 }, { type: 'Yellow Cards', value: 3 }, { type: 'Red Cards', value: 0 }] }
          ]
        };
        const standings = await fetchStandings('liga-1', 'persib', 2026, { allowMock: true });
        testEmbed = buildMatchReportEmbed(sampleFixture, 'persib', standings, { isTest: true });
      } else if (testType === 'report_draw') {
        const sampleFixture = {
          id: 'test-draw-1',
          clubKey: 'mancity',
          competition: { name: 'Premier League', type: 'league', season: 2026 },
          homeTeam: { name: 'Arsenal', logo: 'https://media.api-sports.io/football/teams/42.png' },
          awayTeam: { name: 'Manchester City', logo: CLUBS.MANCITY.logoUrl, clubKey: 'mancity' },
          status: { label: 'Full Time (Selesai)' },
          formattedDateId: 'Minggu, 15 November 2026',
          timeWib: '23.30 WIB',
          venue: 'Emirates Stadium',
          score: { home: 2, away: 2 },
          events: [
            { time: 9, player: 'Erling Haaland', assist: 'Savinho', type: 'Goal' },
            { time: 22, player: 'Riccardo Calafiori', assist: 'Gabriel Martinelli', type: 'Goal' },
            { time: 45, extraTime: 1, player: 'Gabriel Magalhaes', assist: 'Bukayo Saka', type: 'Goal' },
            { time: 90, extraTime: 8, player: 'John Stones', assist: null, type: 'Goal' }
          ],
          statistics: [
            { statistics: [{ type: 'Ball Possession', value: '22%' }, { type: 'Total Shots', value: 5 }, { type: 'Shots on Goal', value: 3 }, { type: 'Corner Kicks', value: 3 }, { type: 'Fouls', value: 7 }, { type: 'Yellow Cards', value: 4 }, { type: 'Red Cards', value: 1 }] },
            { statistics: [{ type: 'Ball Possession', value: '78%' }, { type: 'Total Shots', value: 33 }, { type: 'Shots on Goal', value: 11 }, { type: 'Corner Kicks', value: 17 }, { type: 'Fouls', value: 6 }, { type: 'Yellow Cards', value: 2 }, { type: 'Red Cards', value: 0 }] }
          ]
        };
        const standings = await fetchStandings('pl', 'mancity', 2026, { allowMock: true });
        testEmbed = buildMatchReportEmbed(sampleFixture, 'mancity', standings, { isTest: true });
      } else if (testType === 'report_loss') {
        const sampleFixture = {
          id: 'test-loss-1',
          clubKey: 'persib',
          competition: { name: 'Piala Indonesia', type: 'cup', season: 2026 },
          homeTeam: { name: 'Arema FC' },
          awayTeam: { name: 'Persib Bandung', logo: CLUBS.PERSIB.logoUrl, clubKey: 'persib' },
          status: { label: 'Full Time (Selesai)' },
          formattedDateId: 'Rabu, 18 November 2026',
          timeWib: '15.30 WIB',
          venue: 'Stadion Kanjuruhan',
          score: { home: 2, away: 1 },
          events: [
            { time: 30, player: 'Dalberto', assist: null, type: 'Goal' },
            { time: 70, player: 'Tyronne del Pino', assist: 'Marc Klok', type: 'Goal' },
            { time: 85, player: 'Charles Lokolingoy', assist: null, type: 'Goal' }
          ]
        };
        testEmbed = buildMatchReportEmbed(sampleFixture, 'persib', null, { isTest: true });
      } else if (testType === 'standings') {
        const sampleFixture = {
          id: 'test-standings-1',
          clubKey: 'mancity',
          competition: { name: 'Premier League', type: 'league', season: 2026 },
          homeTeam: { name: 'Manchester City', logo: CLUBS.MANCITY.logoUrl, clubKey: 'mancity' },
          awayTeam: { name: 'Liverpool', logo: 'https://media.api-sports.io/football/teams/40.png' },
          status: { label: 'Full Time (Selesai)' },
          formattedDateId: 'Sabtu, 21 November 2026',
          timeWib: '19.30 WIB',
          venue: 'Etihad Stadium',
          score: { home: 1, away: 0 }
        };
        const standings = await fetchStandings('pl', 'mancity', 2026, { allowMock: true });
        testEmbed = buildMatchReportEmbed(sampleFixture, 'mancity', standings, { isTest: true });
      }

      try {
        await targetChannel.send({ embeds: [testEmbed] });
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(SUCCESS_COLOR)
              .setTitle('🧪 Simulasi Pesan Berhasil Terkirim')
              .setDescription(`Pesan simulasi tipe **${testType}** telah berhasil dikirim ke channel <#${targetChannel.id}>.`)
          ]
        });
      } catch (err) {
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(DANGER_COLOR)
              .setTitle('❌ Gagal Mengirim Pesan Simulasi')
              .setDescription(`Terjadi error saat mengirim ke <#${targetChannel.id}>: **${err.message}**`)
          ]
        });
      }
    }

    return interaction.editReply({ content: 'Subcommand tidak dikenali.' });
  },

  // Helper exports untuk testing
  findFootballChannel,
  findInformationCategory,
  buildFootballChannelOverwrites,
  formatBudgetAvailableTime
};
