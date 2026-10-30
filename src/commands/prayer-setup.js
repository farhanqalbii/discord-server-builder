/**
 * Discord Server Builder Bot - /prayer-setup Command
 * Mengatur fitur jadwal sholat dan pengingat otomatis, serta mengganti daerah kapan pun.
 * Mendukung pencarian autocomplete 517 kota/kabupaten di Indonesia.
 */

const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  ChannelType,
  PermissionFlagsBits
} = require('discord.js');
const { validateUserPermission } = require('../utils/validation');
const {
  searchRegions,
  getRegionById,
  getPrayerTimesForDate
} = require('../services/prayerApiService');
const {
  getGuildPrayerConfig,
  saveGuildPrayerConfig,
  markPastPrayersAsHandled
} = require('../services/prayerConfig');
const {
  PRAYER_CHANNEL_NAME,
  PRAYER_EMBED_COLOR,
  resolvePrayerChannel,
  createPrayerChannel,
  publishOrUpdateScheduleMessage,
  getLocalDateParts,
  formatIndonesianDate
} = require('../services/prayerService');
const logger = require('../utils/logger');

const SUCCESS_COLOR = 0x2ECC71;
const ERROR_COLOR = 0xE74C3C;
const WARNING_COLOR = 0xF39C12;
const INFO_COLOR = 0x3498DB;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('prayer-setup')
    .setDescription('Atur jadwal sholat dan pengingat otomatis, atau ganti kota/kabupaten kapan saja.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption(option =>
      option
        .setName('daerah')
        .setDescription('Ketik untuk mencari nama kota atau kabupaten di Indonesia')
        .setRequired(true)
        .setAutocomplete(true)
    )
    .addChannelOption(option =>
      option
        .setName('channel')
        .setDescription('Channel teks untuk jadwal & pengingat (default: #🕌・jadwal-sholat)')
        .setRequired(false)
        .addChannelTypes(ChannelType.GuildText)
    )
    .addBooleanOption(option =>
      option
        .setName('aktifkan')
        .setDescription('Aktifkan pengiriman pengingat waktu sholat otomatis? (default: Ya)')
        .setRequired(false)
    ),

  /**
   * Menangani autocomplete saat administrator mengetik pilihan daerah
   */
  async autocomplete(interaction) {
    try {
      const focusedValue = interaction.options.getFocused();
      const results = await searchRegions(focusedValue, 25);
      await interaction.respond(results);
    } catch (err) {
      logger.error('Error saat autocomplete prayer-setup:', err);
      try {
        await interaction.respond([]);
      } catch {}
    }
  },

  async execute(interaction) {
    const { guild, member } = interaction;

    // 1. Validasi hak akses Administrator / Server Owner
    const userCheck = validateUserPermission(member, guild);
    if (!userCheck.isAllowed) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Akses Ditolak')
            .setDescription(userCheck.reason)
        ],
        ephemeral: true
      });
    }

    await interaction.deferReply({ ephemeral: true });

    try {
      const regionInput = interaction.options.getString('daerah', true);
      const selectedChannel = interaction.options.getChannel('channel');
      const enabledOption = interaction.options.getBoolean('aktifkan');

      // 2. Cari metadata wilayah yang dipilih
      let region = await getRegionById(regionInput);
      if (!region) {
        // Coba cari dari nama jika input bukan ID langsung
        const searchMatches = await searchRegions(regionInput, 1);
        if (searchMatches.length > 0) {
          region = await getRegionById(searchMatches[0].value);
        }
      }

      if (!region) {
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(ERROR_COLOR)
              .setTitle('❌ Wilayah Tidak Ditemukan')
              .setDescription(
                `Wilayah \`${regionInput}\` tidak ditemukan dalam data resmi Kemenag RI.\n\n` +
                '*Tips: Silakan gunakan pilihan yang muncul pada saat mengetik di opsi `daerah` (autocomplete).*'
              )
          ]
        });
      }

      // 3. Validasi ketersediaan jadwal sholat wilayah tersebut
      const localParts = getLocalDateParts(new Date(), region.tz);
      let scheduleData;
      try {
        scheduleData = await getPrayerTimesForDate(region.id, localParts.isoDate);
      } catch (err) {
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(ERROR_COLOR)
              .setTitle('❌ Gagal Mengambil Jadwal Wilayah')
              .setDescription(
                `Tidak dapat memuat jadwal sholat untuk **${region.name}**:\n\`\`\`${err.message}\`\`\`\n` +
                '*Konfigurasi server tidak diubah. Silakan periksa kembali wilayah yang dipilih.*'
              )
          ]
        });
      }

      // 4. Deteksi konfigurasi yang sudah ada
      const existingConfig = getGuildPrayerConfig(guild.id);
      const isRegionChange = Boolean(existingConfig && existingConfig.regionId && existingConfig.regionId !== region.id);
      const isFirstSetup = !existingConfig || !existingConfig.regionId;

      // 5. Resolusi channel
      let targetChannel = selectedChannel;
      if (!targetChannel) {
        targetChannel = resolvePrayerChannel(guild, existingConfig?.channelId);
      }

      const willCreateChannel = !targetChannel;

      // 6. Bangun Embed Pratinjau & Tombol Konfirmasi
      const previewEmbed = new EmbedBuilder().setTimestamp();

      if (isRegionChange) {
        previewEmbed
          .setColor(WARNING_COLOR)
          .setTitle('🔄 Konfirmasi Pergantian Kota / Kabupaten Jadwal Sholat')
          .setDescription(
            'Kamu akan memperbarui kota/kabupaten jadwal sholat untuk server ini.\n\n' +
            '**Perbandingan Wilayah:**\n' +
            `• **Daerah Saat Ini:** ${existingConfig.regionName} (${existingConfig.province}) • \`${existingConfig.tzAbbr || 'WIB'}\`\n` +
            `• **Daerah Tujuan:** **${region.name}** (${region.province}) • \`${region.tzAbbr}\`\n\n` +
            '**Perubahan Zona Waktu:**\n' +
            `• \`${existingConfig.tzAbbr || 'WIB'}\` ➔ **\`${region.tzAbbr}\`** (UTC+${region.utcOffset})\n\n` +
            '**Pratinjau Jadwal Daerah Baru Hari Ini:**\n' +
            `🌅 Subuh: \`${scheduleData.subuh} ${region.tzAbbr}\` | ☀️ Dzuhur: \`${scheduleData.dzuhur} ${region.tzAbbr}\`\n` +
            `⛅ Ashar: \`${scheduleData.ashar} ${region.tzAbbr}\` | 🌇 Maghrib: \`${scheduleData.maghrib} ${region.tzAbbr}\`\n` +
            `🌙 Isya: \`${scheduleData.isya} ${region.tzAbbr}\`\n\n` +
            '🛡️ **Keamanan & Konsistensi:**\n' +
            '• Pesan embed jadwal yang sudah ada akan otomatis **diedit** (tidak membuat pesan duplikat).\n' +
            '• Penjadwalan daerah lama akan dihentikan dan disesuaikan dengan daerah baru.\n' +
            '• Tidak akan ada pengingat ganda untuk waktu sholat yang sudah lewat.\n' +
            `• Channel tujuan: ${targetChannel ? `<#${targetChannel.id}>` : `\`#${PRAYER_CHANNEL_NAME}\` (akan dibuat)`}\n\n` +
            '*Tekan tombol di bawah untuk menerapkan perubahan daerah.*'
          );
      } else {
        previewEmbed
          .setColor(PRAYER_EMBED_COLOR)
          .setTitle('🕌 Setup Fitur Pengingat Sholat Otomatis')
          .setDescription(
            'Berikut pratinjau konfigurasi jadwal sholat yang akan diterapkan:\n\n' +
            `📍 **Wilayah Terpilih:** **${region.name}**, ${region.province}\n` +
            `🕒 **Zona Waktu:** ${region.tzAbbr} (UTC+${region.utcOffset}, \`${region.tz}\`)\n` +
            `📢 **Status Pengingat:** ${enabledOption === false ? '🔴 Nonaktif' : '🟢 Aktif (Otomatis 5 Waktu)'}\n` +
            `💬 **Channel:** ${targetChannel ? `<#${targetChannel.id}>` : `\`#${PRAYER_CHANNEL_NAME}\` (akan dibuat otomatis)`}\n\n` +
            '**Jadwal Hari Ini:**\n' +
            `🌅 Subuh: \`${scheduleData.subuh}\` | ☀️ Dzuhur: \`${scheduleData.dzuhur}\`\n` +
            `⛅ Ashar: \`${scheduleData.ashar}\` | 🌇 Maghrib: \`${scheduleData.maghrib}\`\n` +
            `🌙 Isya: \`${scheduleData.isya}\`\n\n` +
            (willCreateChannel
              ? `ℹ️ *Channel \`#${PRAYER_CHANNEL_NAME}\` akan dibuat di kategori INFORMATION dengan izin hanya-baca untuk member.*\n\n`
              : '') +
            '*Tekan tombol "Konfirmasi & Terapkan" di bawah untuk menyimpan konfigurasi.*'
          );
      }

      // Tombol aksi
      const confirmButton = new ButtonBuilder()
        .setCustomId('confirm_prayer_setup')
        .setLabel(isRegionChange ? '✅ Konfirmasi Ganti Daerah' : '✅ Konfirmasi & Terapkan')
        .setStyle(ButtonStyle.Success);

      const cancelButton = new ButtonBuilder()
        .setCustomId('cancel_prayer_setup')
        .setLabel('❌ Batalkan')
        .setStyle(ButtonStyle.Secondary);

      const actionRow = new ActionRowBuilder().addComponents(confirmButton, cancelButton);

      const replyMsg = await interaction.editReply({
        embeds: [previewEmbed],
        components: [actionRow]
      });

      // 7. Tunggu respon tombol dari admin
      let buttonInteraction;
      try {
        buttonInteraction = await replyMsg.awaitMessageComponent({
          componentType: ComponentType.Button,
          filter: i => i.user.id === interaction.user.id,
          time: 60000 // 60 detik batas konfirmasi
        });
      } catch (err) {
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(WARNING_COLOR)
              .setTitle('⏱️ Waktu Konfirmasi Habis')
              .setDescription('Pengaturan dibatalkan karena tidak ada konfirmasi dalam 60 detik. Konfigurasi tidak diubah.')
          ],
          components: []
        });
      }

      if (buttonInteraction.customId === 'cancel_prayer_setup') {
        return buttonInteraction.update({
          embeds: [
            new EmbedBuilder()
              .setColor(SUCCESS_COLOR)
              .setTitle('✅ Pengaturan Dibatalkan')
              .setDescription('Operasi setup dibatalkan oleh administrator. Konfigurasi tidak mengalami perubahan.')
          ],
          components: []
        });
      }

      // 8. Eksekusi Konfirmasi
      await buttonInteraction.update({
        embeds: [
          new EmbedBuilder()
            .setColor(INFO_COLOR)
            .setTitle('⏳ Menerapkan Konfigurasi...')
            .setDescription('Mohon tunggu, sedang menyiapkan channel dan memublikasikan jadwal sholat...')
        ],
        components: []
      });

      // Buat channel jika belum ada
      if (!targetChannel) {
        targetChannel = await createPrayerChannel(guild, {
          reason: `Setup jadwal sholat oleh ${interaction.user.tag}`
        });
      }

      const isEnabled = enabledOption !== null
        ? enabledOption
        : (existingConfig && existingConfig.enabled !== undefined ? existingConfig.enabled : true);

      // Simpan konfigurasi persisten
      const newConfig = saveGuildPrayerConfig(guild.id, {
        enabled: isEnabled,
        regionId: region.id,
        regionName: region.name,
        province: region.province,
        timezone: region.tz,
        tzAbbr: region.tzAbbr,
        utcOffset: region.utcOffset,
        channelId: targetChannel.id,
        notificationMode: 'normal',
        fridayReminderEnabled: existingConfig?.fridayReminderEnabled !== undefined ? existingConfig.fridayReminderEnabled : true,
        fridayReminderMinutesBefore: existingConfig?.fridayReminderMinutesBefore || 30
      });

      // Tandai waktu sholat yang telah lewat hari ini agar tidak terjadi pengingat duplikat
      markPastPrayersAsHandled(guild.id, localParts.isoDate, scheduleData, localParts.timeStr);

      // Publikasikan atau perbarui pesan embed jadwal
      let publishResult = { success: false };
      try {
        publishResult = await publishOrUpdateScheduleMessage(guild, newConfig);
      } catch (pubErr) {
        logger.error(`[PRAYER] Gagal memublikasikan pesan jadwal: ${pubErr.message}`);
      }

      const resultEmbed = new EmbedBuilder()
        .setColor(SUCCESS_COLOR)
        .setTitle(isRegionChange ? '✅ Kota/Kabupaten Berhasil Diganti!' : '✅ Fitur Pengingat Sholat Berhasil Diaktifkan!')
        .setDescription(
          `Jadwal sholat resmi Kemenag RI untuk wilayah **${region.name}** telah berhasil diterapkan ke server **${guild.name}**.\n\n` +
          '**Ringkasan Konfigurasi:**\n' +
          `• 📍 **Wilayah:** ${region.name}, ${region.province}\n` +
          `• 🕒 **Zona Waktu:** ${region.tzAbbr} (UTC+${region.utcOffset})\n` +
          `• 📢 **Pengingat Otomatis:** ${isEnabled ? '🟢 Aktif' : '🔴 Nonaktif'}\n` +
          `• 💬 **Channel Jadwal:** <#${targetChannel.id}>\n` +
          `• 📨 **Status Pesan Jadwal:** ${publishResult.updated ? '🔄 Berhasil diperbarui (edit pesan existing)' : '✨ Berhasil dikirim'}\n\n` +
          '💡 *Catatan: Administrator dapat menjalankan kembali `/prayer-setup` kapan pun untuk mengganti kota/kabupaten atau channel.*'
        )
        .setFooter({ text: 'Discord Server Builder • Prayer Reminder' })
        .setTimestamp();

      // Catat rekam jejak aktivitas staf ke channel #moderation-logs
      try {
        const { logStaffActivity, LogColors } = require('../services/modLogService');
        await logStaffActivity(guild, {
          executor: interaction.user,
          category: '🕌 Prayer Reminder',
          action: isRegionChange ? 'Ganti Kota/Kabupaten Jadwal Sholat' : 'Konfigurasi Jadwal Sholat',
          description: `Administrator telah ${isRegionChange ? 'mengganti wilayah' : 'mengonfigurasi'} jadwal sholat resmi Kemenag RI untuk server ini.`,
          color: LogColors.SUCCESS,
          fields: [
            { name: '📍 Wilayah', value: `${region.name}, ${region.province}`, inline: true },
            { name: '🕒 Zona Waktu', value: `${region.tzAbbr} (UTC+${region.utcOffset})`, inline: true },
            { name: '📢 Pengingat Otomatis', value: isEnabled ? '🟢 Aktif (5 Waktu)' : '🔴 Nonaktif', inline: true },
            { name: '💬 Channel Jadwal', value: `<#${targetChannel.id}>`, inline: true }
          ]
        });
      } catch (logErr) {
        logger.debug(`[ModLog] Gagal mencatat setup sholat: ${logErr.message}`);
      }

      return interaction.editReply({
        embeds: [resultEmbed],
        components: []
      });
    } catch (err) {
      logger.error('Error saat mengeksekusi /prayer-setup:', err);
      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Terjadi Kesalahan')
            .setDescription(`Gagal menyelesaikan setup jadwal sholat:\n\`\`\`${err.message}\`\`\``)
        ],
        components: []
      });
    }
  }
};
