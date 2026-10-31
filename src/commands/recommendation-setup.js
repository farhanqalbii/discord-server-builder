/**
 * Discord Server Builder Bot - /recommendation-setup Command
 * Perintah administrasi untuk mengonfigurasi dan mengelola fitur
 * Autonomous Recommendation Assistant (Film, Series, & Drakor).
 */

const {
  SlashCommandBuilder,
  EmbedBuilder,
  ChannelType,
  PermissionFlagsBits
} = require('discord.js');
const { AccessLevel, CommandCategory } = require('../utils/rbac');
const {
  getGuildRecommendationConfig,
  saveGuildRecommendationConfig,
  getGuildRecommendationState
} = require('../services/recommendationConfig');
const {
  getApiStatus,
  fetchTrendingMovies,
  fetchTrendingTV,
  fetchDiscoverDrakor
} = require('../services/tmdbService');
const {
  RecommendationCategory,
  normalizeMediaItem,
  buildRecommendationEmbed
} = require('../services/recommendationService');
const {
  resolveRecommendationsChannel,
  validateChannelPermissions,
  calculateNextScanAt,
  checkRecommendationsForGuild
} = require('../services/recommendationScheduler');
const { logStaffActivity, SUCCESS_COLOR, WARNING_COLOR, DANGER_COLOR } = require('../services/modLogService');
const logger = require('../utils/logger');

const EMBED_COLOR = 0xE50914; // Merah Sinema Elegan

module.exports = {
  accessLevel: AccessLevel.ADMIN,
  category: CommandCategory.VIDEO,

  data: new SlashCommandBuilder()
    .setName('recommendation-setup')
    .setDescription('Kelola sistem rekomendasi otomatis film, series, dan drakor.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    // 1. Subcommand: status
    .addSubcommand(sub =>
      sub
        .setName('status')
        .setDescription('Lihat status scheduler, integrasi API, dan channel tujuan rekomendasi.')
    )
    // 2. Subcommand: configure
    .addSubcommand(sub =>
      sub
        .setName('configure')
        .setDescription('Tentukan channel teks tujuan pengiriman rekomendasi (#recommendations).')
        .addChannelOption(opt =>
          opt
            .setName('channel')
            .setDescription('Pilih channel tujuan (contoh: #recommendations)')
            .addChannelTypes(ChannelType.GuildText)
            .setRequired(true)
        )
    )
    // 3. Subcommand: enable
    .addSubcommand(sub =>
      sub
        .setName('enable')
        .setDescription('Aktifkan Autonomous Recommendation Assistant di server ini.')
    )
    // 4. Subcommand: disable
    .addSubcommand(sub =>
      sub
        .setName('disable')
        .setDescription('Nonaktifkan Autonomous Recommendation Assistant.')
    )
    // 5. Subcommand: test
    .addSubcommand(sub =>
      sub
        .setName('test')
        .setDescription('Uji konektivitas TMDB API dan pratinjau embed rekomendasi secara privat (ephemeral).')
    )
    // 6. Subcommand: settings
    .addSubcommand(sub =>
      sub
        .setName('settings')
        .setDescription('Atur interval pemeriksaan dan ambang batas (threshold) skor kelayakan.')
        .addIntegerOption(opt =>
          opt
            .setName('interval_hours')
            .setDescription('Interval pemindaian dalam jam (1 - 24 jam, default: 4)')
            .setMinValue(1)
            .setMaxValue(24)
            .setRequired(false)
        )
        .addIntegerOption(opt =>
          opt
            .setName('threshold')
            .setDescription('Ambang batas skor kelayakan (40 - 90, default: 60)')
            .setMinValue(40)
            .setMaxValue(90)
            .setRequired(false)
        )
    ),

  async execute(interaction) {
    const { guild, user } = interaction;
    if (!guild) {
      return interaction.reply({
        content: '❌ Perintah `/recommendation-setup` hanya dapat dijalankan di dalam server Discord.',
        ephemeral: true
      });
    }

    const subcommand = interaction.options.getSubcommand();
    const config = getGuildRecommendationConfig(guild.id);
    const state = getGuildRecommendationState(guild.id);
    const apiStatus = getApiStatus();

    // ==========================================
    // 1. SUBCOMMAND: status
    // ==========================================
    if (subcommand === 'status') {
      const targetChannel = resolveRecommendationsChannel(guild, config.channelId);
      const permCheck = targetChannel ? validateChannelPermissions(targetChannel, guild) : { valid: false };

      let channelStatusText;
      if (!targetChannel) {
        channelStatusText = '🔴 Belum ditemukan (Gunakan `/recommendation-setup configure`)';
      } else if (!permCheck.valid) {
        channelStatusText = `🟡 <#${targetChannel.id}> (Izin bot kurang: ${permCheck.reason})`;
      } else {
        channelStatusText = `🟢 <#${targetChannel.id}> (#${targetChannel.name})`;
      }

      const apiStatusText = apiStatus.configured
        ? `🟢 Terhubung (${apiStatus.authType === 'bearer' ? 'Bearer Token' : 'API Key'})`
        : '🔴 Belum Dikonfigurasi (Tambahkan `TMDB_API_READ_ACCESS_TOKEN` di file `.env`)';

      const statusText = config.enabled ? '🟢 AKTIF' : '🔴 NONAKTIF';

      const embed = new EmbedBuilder()
        .setColor(config.enabled ? SUCCESS_COLOR : WARNING_COLOR)
        .setTitle(`🎬 Status Autonomous Recommendation Assistant — ${guild.name}`)
        .setDescription(
          `Status Fitur: **${statusText}**\n\n` +
          'Ambatumbas Recommendation Assistant bekerja secara otonom mencari, menilai, dan mengirimkan rekomendasi ' +
          'film populer, serial TV internasional, dan drama Korea langsung ke channel komunitas tanpa menunggu command anggota.\n\n' +
          '📋 **Ringkasan Konfigurasi & Integrasi:**\n' +
          `• **Sumber Data:** The Movie Database (TMDB) API\n` +
          `• **Status Kredensial API:** ${apiStatusText}\n` +
          `• **Channel Rekomendasi:** ${channelStatusText}\n` +
          `• **Interval Pemindaian:** \`Setiap ${config.pollingIntervalHours || 4} jam\`\n` +
          `• **Threshold Skor:** \`${config.scoringThreshold || 60}/100\`\n` +
          `• **Total Rekomendasi Terkirim:** \`${state.totalPosted || 0} judul\`\n` +
          `• **Pemindaian Terakhir:** ${state.lastScanAt ? `<t:${Math.floor(new Date(state.lastScanAt).getTime() / 1000)}:R>` : '*Belum pernah berjalan*'}\n` +
          `• **Jadwal Berikutnya:** ${state.nextScanAt ? `<t:${Math.floor(new Date(state.nextScanAt).getTime() / 1000)}:R>` : (config.enabled ? '*Segera setelah bot siap*' : '*Nonaktif*')}\n\n` +
          'ℹ️ *Kebijakan Kuota: Tidak ada batas maksimal pengiriman per hari. Seluruh judul yang memenuhi skor kelayakan akan dikirimkan secara tertib mematuhi rate limit Discord.*'
        )
        .setFooter({ text: 'Autonomous Recommendation Assistant • Ambatumbas' })
        .setTimestamp();

      return interaction.reply({ embeds: [embed], ephemeral: true });
    }

    // ==========================================
    // 2. SUBCOMMAND: configure
    // ==========================================
    if (subcommand === 'configure') {
      const targetChannel = interaction.options.getChannel('channel');

      if (!targetChannel || !targetChannel.isTextBased()) {
        return interaction.reply({
          content: '❌ Channel yang dipilih harus berupa channel teks yang valid.',
          ephemeral: true
        });
      }

      const permCheck = validateChannelPermissions(targetChannel, guild);
      if (!permCheck.valid) {
        return interaction.reply({
          content: `❌ Bot tidak memiliki izin yang cukup di channel <#${targetChannel.id}>: **${permCheck.reason}**.\nPastikan bot memiliki izin **View Channel**, **Send Messages**, dan **Embed Links**.`,
          ephemeral: true
        });
      }

      config.channelId = targetChannel.id;
      saveGuildRecommendationConfig(guild.id, config);

      await logStaffActivity(guild, {
        executor: user,
        action: '🎬 Mengatur Channel Rekomendasi',
        description: `Channel rekomendasi diatur ke <#${targetChannel.id}>.`,
        color: SUCCESS_COLOR
      }).catch(() => {});

      const embed = new EmbedBuilder()
        .setColor(SUCCESS_COLOR)
        .setTitle('✅ Channel Rekomendasi Berhasil Dikonfigurasi')
        .setDescription(
          `Channel tujuan rekomendasi otomatis telah diatur ke <#${targetChannel.id}> (#${targetChannel.name}).\n\n` +
          `• Status Fitur: **${config.enabled ? '🟢 AKTIF' : '🔴 NONAKTIF (Gunakan `/recommendation-setup enable` untuk mengaktifkan)'}**\n` +
          `• Izin Bot: **✅ Lengkap (View Channel, Send Messages, Embed Links)**`
        )
        .setTimestamp();

      return interaction.reply({ embeds: [embed], ephemeral: true });
    }

    // ==========================================
    // 3. SUBCOMMAND: enable
    // ==========================================
    if (subcommand === 'enable') {
      if (config.enabled) {
        return interaction.reply({
          content: 'ℹ️ Autonomous Recommendation Assistant sudah dalam keadaan aktif.',
          ephemeral: true
        });
      }

      if (!apiStatus.configured) {
        return interaction.reply({
          content: '⚠️ **Tidak dapat mengaktifkan fitur:** Kredensial `TMDB_API_READ_ACCESS_TOKEN` belum dikonfigurasi di environment hosting/bot. Harap tambahkan API Token terlebih dahulu.',
          ephemeral: true
        });
      }

      const targetChannel = resolveRecommendationsChannel(guild, config.channelId);
      if (!targetChannel) {
        return interaction.reply({
          content: '⚠️ Channel rekomendasi belum ditemukan. Gunakan `/recommendation-setup configure channel:<#channel>` untuk menentukan channel tujuan terlebih dahulu.',
          ephemeral: true
        });
      }

      const permCheck = validateChannelPermissions(targetChannel, guild);
      if (!permCheck.valid) {
        return interaction.reply({
          content: `❌ Izin bot di <#${targetChannel.id}> belum lengkap: **${permCheck.reason}**.`,
          ephemeral: true
        });
      }

      config.enabled = true;
      if (!config.channelId) {
        config.channelId = targetChannel.id;
      }
      saveGuildRecommendationConfig(guild.id, config);

      await logStaffActivity(guild, {
        executor: user,
        action: '🚀 Mengaktifkan Rekomendasi Otomatis',
        description: `Fitur Autonomous Recommendation Assistant diaktifkan di channel <#${targetChannel.id}>.`,
        color: SUCCESS_COLOR
      }).catch(() => {});

      const embed = new EmbedBuilder()
        .setColor(SUCCESS_COLOR)
        .setTitle('✅ Autonomous Recommendation Assistant Diaktifkan')
        .setDescription(
          'Bot sekarang aktif secara otonom mencari dan membagikan rekomendasi Film, Series, dan Drakor.\n\n' +
          `• **Channel Target:** <#${targetChannel.id}>\n` +
          `• **Interval Pemindaian:** Setiap ${config.pollingIntervalHours || 4} jam\n` +
          `• **Threshold Skor:** ${config.scoringThreshold || 60}/100\n` +
          '• **Aturan Kuota:** Tidak ada kuota harian (semua judul yang layak dikirimkan secara tertib)\n\n' +
          '*Bot akan segera menjalankan pemindaian otomatis.*'
        )
        .setTimestamp();

      return interaction.reply({ embeds: [embed], ephemeral: true });
    }

    // ==========================================
    // 4. SUBCOMMAND: disable
    // ==========================================
    if (subcommand === 'disable') {
      if (!config.enabled) {
        return interaction.reply({
          content: 'ℹ️ Autonomous Recommendation Assistant saat ini sudah dalam keadaan nonaktif.',
          ephemeral: true
        });
      }

      config.enabled = false;
      saveGuildRecommendationConfig(guild.id, config);

      await logStaffActivity(guild, {
        executor: user,
        action: '⏸️ Menonaktifkan Rekomendasi Otomatis',
        description: 'Fitur Autonomous Recommendation Assistant dinonaktifkan oleh administrator.',
        color: WARNING_COLOR
      }).catch(() => {});

      const embed = new EmbedBuilder()
        .setColor(DANGER_COLOR)
        .setTitle('🔴 Autonomous Recommendation Assistant Dinonaktifkan')
        .setDescription('Pemindaian dan pengiriman rekomendasi otomatis telah dimatikan. Konfigurasi dan riwayat posting tetap tersimpan.')
        .setTimestamp();

      return interaction.reply({ embeds: [embed], ephemeral: true });
    }

    // ==========================================
    // 5. SUBCOMMAND: test
    // ==========================================
    if (subcommand === 'test') {
      if (!apiStatus.configured) {
        return interaction.reply({
          content: '❌ Kredensial `TMDB_API_READ_ACCESS_TOKEN` belum dikonfigurasi. Hubungkan API token di environment bot terlebih dahulu.',
          ephemeral: true
        });
      }

      await interaction.deferReply({ ephemeral: true });

      try {
        // Ambil sampel film trending untuk pratinjau
        const trendingMovies = await fetchTrendingMovies({ timeWindow: 'week', page: 1 });
        if (!trendingMovies || trendingMovies.length === 0) {
          return interaction.editReply({
            content: '⚠️ Berhasil terhubung ke TMDB API, tetapi tidak ada data film yang dikembalikan saat ini.'
          });
        }

        const topSample = trendingMovies[0];
        const normalized = normalizeMediaItem(topSample, 'movie');
        const previewEmbed = buildRecommendationEmbed(normalized);

        return interaction.editReply({
          content: '✅ **Uji Integrasi TMDB API Berhasil!** Berikut adalah pratinjau tampilan rekomendasi yang akan diposting:',
          embeds: [previewEmbed]
        });
      } catch (err) {
        logger.error('[RECOMMENDATION] Uji integrasi API gagal:', err.message);
        return interaction.editReply({
          content: `❌ Gagal menghubungi TMDB API: **${err.message}**`
        });
      }
    }

    // ==========================================
    // 6. SUBCOMMAND: settings
    // ==========================================
    if (subcommand === 'settings') {
      const newInterval = interaction.options.getInteger('interval_hours');
      const newThreshold = interaction.options.getInteger('threshold');

      if (!newInterval && !newThreshold) {
        return interaction.reply({
          content: `📋 **Pengaturan Saat Ini:**\n• Interval: \`Setiap ${config.pollingIntervalHours || 4} jam\`\n• Threshold Skor: \`${config.scoringThreshold || 60}/100\`\n\n*Gunakan parameter \`interval_hours\` atau \`threshold\` untuk mengubah.*`,
          ephemeral: true
        });
      }

      if (newInterval) config.pollingIntervalHours = newInterval;
      if (newThreshold) config.scoringThreshold = newThreshold;

      saveGuildRecommendationConfig(guild.id, config);

      await logStaffActivity(guild, {
        executor: user,
        action: '⚙️ Memperbarui Pengaturan Rekomendasi',
        description: `Interval: ${config.pollingIntervalHours} jam, Threshold: ${config.scoringThreshold}`,
        color: SUCCESS_COLOR
      }).catch(() => {});

      const embed = new EmbedBuilder()
        .setColor(SUCCESS_COLOR)
        .setTitle('✅ Pengaturan Rekomendasi Diperbarui')
        .setDescription(
          `• **Interval Pemindaian Baru:** \`Setiap ${config.pollingIntervalHours} jam\`\n` +
          `• **Threshold Kelayakan Baru:** \`${config.scoringThreshold}/100\`\n\n` +
          '*Perubahan disimpan secara persisten dan langsung diterapkan pada siklus scheduler berikutnya.*'
        )
        .setTimestamp();

      return interaction.reply({ embeds: [embed], ephemeral: true });
    }
  }
};
