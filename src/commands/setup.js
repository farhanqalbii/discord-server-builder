/**
 * Discord Server Builder Bot - /setup Command
 * Menampilkan panel interaktif pemilihan template, konfirmasi, dan eksekusi build server.
 */

const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType
} = require('discord.js');

const { TEMPLATES, getTemplate, getTemplateStats } = require('../builders/templates');
const { buildServer, isBuildActive } = require('../builders/buildServer');
const { reconcileServerTemplate, isReconcileActive } = require('../builders/reconcileServer');
const { findRoleMatch } = require('../builders/matchingUtils');
const { validateUserPermission, validateBotPermissions, checkServerCapacity } = require('../utils/validation');
const logger = require('../utils/logger');

const EMBED_COLOR = 0x5865F2; // Discord Blurple
const SUCCESS_COLOR = 0x2ECC71; // Green
const ERROR_COLOR = 0xE74C3C; // Red
const WARNING_COLOR = 0xF1C40F; // Gold

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Buka panel interaktif Server Builder untuk menyusun struktur server otomatis.')
    .addStringOption(option =>
      option.setName('template')
        .setDescription('Pilih template secara langsung (opsional)')
        .setRequired(false)
        .addChoices(
          { name: 'Community', value: 'community' },
          { name: 'Gaming', value: 'gaming' },
          { name: 'Developer', value: 'developer' },
          { name: 'Student', value: 'student' },
          { name: 'Creative', value: 'creative' },
          { name: 'Friends', value: 'friends' },
          { name: 'Custom', value: 'custom' }
        )
    ),

  async execute(interaction) {
    const { guild, member } = interaction;

    // 1. Validasi hak akses Administrator atau Owner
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

    // 2. Validasi permission bot di server
    const botCheck = validateBotPermissions(guild);
    if (!botCheck.hasAll) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Permission Bot Kurang')
            .setDescription('Bot membutuhkan permission berikut untuk membangun server:\n' +
              botCheck.missing.map(m => `• **${m}**`).join('\n') +
              '\n\n*Silakan berikan permission atau jadikan role bot sebagai Administrator di Server Settings.*')
        ],
        ephemeral: true
      });
    }

    // 3. Periksa apakah sudah ada build yang sedang berjalan
    if (isBuildActive(guild.id)) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(WARNING_COLOR)
            .setTitle('⚠️ Proses Build Sedang Berjalan')
            .setDescription('Sebuah proses build sedang berjalan di server ini.\nGunakan `/build-cancel` jika ingin membatalkannya.')
        ],
        ephemeral: true
      });
    }

    // Cek apakah user langsung menentukan opsi template di command
    const directTemplateId = interaction.options.getString('template');
    let selectedTemplate = directTemplateId ? getTemplate(directTemplateId) : null;

    // Jika belum memilih template, tampilkan menu dropdown template
    if (!selectedTemplate) {
      const selectMenu = new StringSelectMenuBuilder()
        .setCustomId('select_builder_template')
        .setPlaceholder('Pilih salah satu template server...')
        .addOptions(
          Object.values(TEMPLATES).map(tmpl =>
            new StringSelectMenuOptionBuilder()
              .setLabel(`${tmpl.emoji} ${tmpl.name}`)
              .setValue(tmpl.id)
              .setDescription(tmpl.description.substring(0, 95))
          )
        );

      const menuRow = new ActionRowBuilder().addComponents(selectMenu);

      const mainEmbed = new EmbedBuilder()
        .setColor(EMBED_COLOR)
        .setTitle('🏗️ Server Builder - Panel Konfigurasi')
        .setDescription(
          'Selamat datang di **Server Builder Bot**!\n' +
          'Bot ini akan membantu kamu membangun struktur server Discord secara otomatis, rapi, dan teratur dengan sistem permission yang aman.\n\n' +
          '**Pilihan Template yang Tersedia:**\n' +
          Object.values(TEMPLATES).map(t => `• ${t.emoji} **${t.name}**: ${t.description}`).join('\n') +
          '\n\n*Pilih template di bawah untuk melihat preview lengkap sebelum memulai build.*'
        )
        .setFooter({ text: 'Discord Server Builder • Aman & Non-Destruktif' })
        .setTimestamp();

      const response = await interaction.reply({
        embeds: [mainEmbed],
        components: [menuRow]
      });

      // Tunggu interaksi pemilihan template dari menu
      try {
        const selectInteraction = await response.awaitMessageComponent({
          componentType: ComponentType.StringSelect,
          filter: i => i.user.id === interaction.user.id,
          time: 120000 // 2 menit timeout
        });

        selectedTemplate = getTemplate(selectInteraction.values[0]);
        // Lanjutkan dengan interaction selectInteraction
        await showTemplatePreviewAndConfirm(selectInteraction, selectedTemplate, guild);
      } catch (err) {
        // Timeout
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(WARNING_COLOR)
              .setTitle('⏱️ Waktu Habis')
              .setDescription('Panel pemilihan template telah kedaluwarsa karena tidak ada respons dalam 2 menit. Jalankan `/setup` kembali.')
          ],
          components: []
        });
      }
    } else {
      // User langsung memilih opsi template
      await showTemplatePreviewAndConfirm(interaction, selectedTemplate, guild, true);
    }
  }
};

/**
 * Menampilkan preview template dan tombol konfirmasi build
 */
async function showTemplatePreviewAndConfirm(interaction, template, guild, isDirectReply = false) {
  const stats = getTemplateStats(template);

  // Periksa kapasitas server
  const capacityCheck = checkServerCapacity(guild, {
    channelsCount: stats.totalChannels,
    rolesCount: stats.rolesCount
  });

  if (!capacityCheck.canFit) {
    const errorEmbed = new EmbedBuilder()
      .setColor(ERROR_COLOR)
      .setTitle('❌ Kapasitas Server Tidak Mencukupi')
      .setDescription(
        `Server ini tidak dapat menampung template **${template.name}** karena melebihi batasan Discord:\n\n` +
        `• ${capacityCheck.reason}\n\n` +
        `*Detail saat ini:* Channel: ${capacityCheck.details.currentChannels}/${capacityCheck.details.maxChannels}, Role: ${capacityCheck.details.currentRoles}/${capacityCheck.details.maxRoles}`
      );

    if (isDirectReply) {
      return interaction.reply({ embeds: [errorEmbed], ephemeral: true });
    } else {
      return interaction.update({ embeds: [errorEmbed], components: [] });
    }
  }

  // Bangun ringkasan preview teks
  let structurePreview = '';
  for (const cat of template.categories) {
    structurePreview += `**${cat.name}**\n`;
    if (cat.channels && cat.channels.length > 0) {
      structurePreview += cat.channels.map(ch => {
        const icon = ch.type === 2 ? '🔊' : '#';
        const display = ch.displayName || ch.name;
        const dynamicTag = ch.isStat ? ' *(Dinamis)*' : '';
        return `└─ ${icon} \`${display}\`${dynamicTag}`;
      }).join('\n') + '\n\n';
    }
  }

  const isReconcileMode = template.id === 'friends';
  const roleMigrationNotice = isReconcileMode ? generateMigrationPreviewNotice(guild) : '';

  const previewEmbed = new EmbedBuilder()
    .setColor(EMBED_COLOR)
    .setTitle(`📋 Preview Template: ${template.emoji} ${template.name}`)
    .setDescription(
      `${template.description}\n\n` +
      (isReconcileMode
        ? `🛡️ **Mode Pengerjaan: SAFE RECONCILE MODE (Non-Destruktif)**\n` +
          `• Memindai dan mencocokkan kategori, channel, dan role yang sudah ada.\n` +
          `• Resource existing yang cocok akan digunakan kembali (reused).\n` +
          `• Hanya membuat kategori/channel/role yang belum ada.\n` +
          `• Tidak ada channel, role, atau permission lama yang dihapus.\n\n`
        : '') +
      roleMigrationNotice +
      `**Ringkasan Sumber Daya Template:**\n` +
      `• Kategori: **${stats.categoriesCount}**\n` +
      `• Channel: **${stats.channelsCount}**\n` +
      `• Role: **${stats.rolesCount}**\n\n` +
      `**Struktur Kategori & Channel:**\n${structurePreview}` +
      `⚠️ **Prinsip Keamanan & Non-Destruktif:**\n` +
      `• Bot **TIDAK AKAN** menghapus channel atau role yang sudah ada.\n` +
      `• Channel dan role yang sudah cocok akan digunakan kembali tanpa membuat duplikat.\n` +
      `• Role \`@everyone\` tidak akan dihapus atau diubah secara destruktif.\n` +
      `• Role \`Owner\` yang dibuat adalah simbolis dan tidak memindahkan kepemilikan server Discord asli.`
    )
    .setFooter({ text: isReconcileMode ? 'Klik "Konfirmasi Reconcile" untuk memulai' : 'Klik "Konfirmasi Build" untuk mulai membangun' })
    .setTimestamp();

  const confirmBtn = new ButtonBuilder()
    .setCustomId('confirm_build')
    .setLabel(isReconcileMode ? '🛡️ Konfirmasi Reconcile' : '🚀 Konfirmasi Build')
    .setStyle(ButtonStyle.Success);

  const cancelBtn = new ButtonBuilder()
    .setCustomId('cancel_build_preview')
    .setLabel('❌ Batalkan')
    .setStyle(ButtonStyle.Secondary);

  const buttonRow = new ActionRowBuilder().addComponents(confirmBtn, cancelBtn);

  let message;
  if (isDirectReply) {
    message = await interaction.reply({
      embeds: [previewEmbed],
      components: [buttonRow]
    });
  } else {
    message = await interaction.update({
      embeds: [previewEmbed],
      components: [buttonRow]
    });
  }

  // Tangani klik tombol
  try {
    const btnInteraction = await message.awaitMessageComponent({
      componentType: ComponentType.Button,
      filter: i => i.user.id === interaction.user.id,
      time: 90000 // 1.5 menit
    });

    if (btnInteraction.customId === 'cancel_build_preview') {
      return btnInteraction.update({
        embeds: [
          new EmbedBuilder()
            .setColor(WARNING_COLOR)
            .setTitle('🚫 Proses Dibatalkan')
            .setDescription('Pembangunan/rekonsiliasi server dibatalkan oleh pengguna. Tidak ada perubahan yang dilakukan.')
        ],
        components: []
      });
    }

    if (btnInteraction.customId === 'confirm_build') {
      // Ubah embed menjadi status progres
      const progressEmbed = new EmbedBuilder()
        .setColor(EMBED_COLOR)
        .setTitle(isReconcileMode ? `⚙️ Sedang Merekonsiliasi: ${template.name}` : `⚙️ Sedang Membangun: ${template.name}`)
        .setDescription('⏳ Mempersiapkan dan memeriksa server...')
        .setFooter({ text: 'Jangan matikan bot selama proses berlangsung' });

      await btnInteraction.update({
        embeds: [progressEmbed],
        components: []
      });

      // ==============================================================
      // JIKA TEMPLATE FRIENDS -> GUNAKAN SAFE RECONCILE MODE
      // ==============================================================
      if (template.id === 'friends') {
        const report = await reconcileServerTemplate(guild, template, {
          onProgress: async (progressText) => {
            try {
              const updatedEmbed = new EmbedBuilder()
                .setColor(EMBED_COLOR)
                .setTitle(`⚙️ Sedang Merekonsiliasi: ${template.name}`)
                .setDescription(`⏳ ${progressText}`)
                .setFooter({ text: 'Gunakan /build-cancel jika ingin menghentikan' });

              await btnInteraction.editReply({ embeds: [updatedEmbed] });
            } catch (e) {
              // Abaikan jika rate limit edit pesan
            }
          }
        });

        const resultEmbed = buildReconcileResultEmbed(report, template.name);

        // Catat ke #moderation-logs
        try {
          const { logStaffActivity, LogColors } = require('../services/modLogService');
          await logStaffActivity(guild, {
            executor: interaction.user,
            category: '🏗️ Server Builder',
            action: 'Rekonsiliasi Server (Safe Reconcile)',
            description: `Rekonsiliasi struktur server template **${template.name}** selesai diproses secara aman.`,
            color: LogColors.SUCCESS,
            fields: [
              { name: '📋 Template', value: template.name, inline: true },
              { name: '🆕 Channel Dibuat', value: `${report.createdChannels?.length || 0}`, inline: true },
              { name: '♻️ Channel Digunakan', value: `${report.reusedChannels?.length || 0}`, inline: true }
            ]
          });
        } catch (logErr) {
          logger.debug(`[ModLog] Gagal mencatat reconcile: ${logErr.message}`);
        }

        await btnInteraction.editReply({
          embeds: [resultEmbed],
          components: []
        });
        return;
      }

      // ==============================================================
      // TEMPLATE LAIN -> JALANKAN BUILD SERVER STANDAR
      // ==============================================================
      const report = await buildServer(guild, template, {
        onProgress: async (progressText) => {
          try {
            const updatedEmbed = new EmbedBuilder()
              .setColor(EMBED_COLOR)
              .setTitle(`⚙️ Sedang Membangun: ${template.name}`)
              .setDescription(`⏳ ${progressText}`)
              .setFooter({ text: 'Gunakan /build-cancel jika ingin menghentikan' });

            await btnInteraction.editReply({ embeds: [updatedEmbed] });
          } catch (e) {
            // Abaikan jika rate limit edit pesan
          }
        }
      });

      // Tampilkan Laporan Hasil Akhir
      const durationSeconds = (report.durationMs / 1000).toFixed(1);
      const isCleanSuccess = report.success && report.failedItems.length === 0;

      const resultEmbed = new EmbedBuilder()
        .setColor(isCleanSuccess ? SUCCESS_COLOR : (report.cancelled ? WARNING_COLOR : WARNING_COLOR))
        .setTitle(
          report.cancelled
            ? '⚠️ Proses Build Dihentikan / Dibatalkan'
            : (isCleanSuccess ? '🎉 Server Berhasil Dibangun!' : '⚠️ Build Selesai dengan Beberapa Catatan')
        )
        .setDescription(
          `Struktur server berbasis **${template.name}** selesai diproses dalam **${durationSeconds} detik**.\n\n` +
          `**Statistik Pengerjaan:**\n` +
          `• Role dibuat: **${report.createdRoles.length}**\n` +
          `• Role digunakan kembali: **${report.reusedRoles.length}**\n` +
          `• Kategori dibuat: **${report.createdCategories.length}**\n` +
          `• Kategori digunakan kembali: **${report.reusedCategories.length}**\n` +
          `• Channel dibuat: **${report.createdChannels.length}**\n` +
          `• Channel dilewati (sudah ada): **${report.skippedChannels.length}**\n` +
          `• Item gagal: **${report.failedItems.length}**\n\n` +
          (report.failedItems.length > 0
            ? '**Daftar Kesalahan:**\n' + report.failedItems.slice(0, 5).map(f => `• [${f.type}] ${f.name}: \`${f.error}\``).join('\n') + '\n\n'
            : '') +
          `*Semua channel dan role telah dipasang dengan sistem permission yang aman.*`
        )
        .setFooter({ text: 'Discord Server Builder Bot' })
        .setTimestamp();

      // Catat ke #moderation-logs
      try {
        const { logStaffActivity, LogColors } = require('../services/modLogService');
        await logStaffActivity(guild, {
          executor: interaction.user,
          category: '🏗️ Server Builder',
          action: 'Pembangunan Struktur Server',
          description: `Pembangunan struktur server template **${template.name}** selesai diproses dalam ${durationSeconds} detik.`,
          color: isCleanSuccess ? LogColors.SUCCESS : LogColors.WARNING,
          fields: [
            { name: '📋 Template', value: template.name, inline: true },
            { name: '📁 Channel Dibuat', value: `${report.createdChannels.length}`, inline: true },
            { name: '🏷️ Role Dibuat', value: `${report.createdRoles.length}`, inline: true }
          ]
        });
      } catch (logErr) {
        logger.debug(`[ModLog] Gagal mencatat build: ${logErr.message}`);
      }

      await btnInteraction.editReply({
        embeds: [resultEmbed],
        components: []
      });
    }
  } catch (err) {
    logger.warn('Timeout atau interaksi tombol kedaluwarsa pada /setup:', err.message);
  }
}

/**
 * Membangun Discord Embed ringkasan rekonsiliasi server dengan deteksi channel misplaced
 * @param {object} report 
 * @param {string} templateName 
 * @returns {EmbedBuilder}
 */
function buildReconcileResultEmbed(report, templateName = 'Friends & Hangout') {
  const durationSeconds = ((report.durationMs || 0) / 1000).toFixed(1);
  const hasMisplaced = Array.isArray(report.misplacedChannels) && report.misplacedChannels.length > 0;
  const isCleanSuccess = report.success && (!report.failedItems || report.failedItems.length === 0) && !hasMisplaced;

  let embedTitle = '✅ Server reconciliation selesai';
  let embedColor = SUCCESS_COLOR;

  if (report.cancelled) {
    embedTitle = '⚠️ Rekonsiliasi Server Dibatalkan';
    embedColor = WARNING_COLOR;
  } else if (hasMisplaced) {
    embedTitle = '⚠️ Server Reconciliation Selesai dengan Catatan';
    embedColor = WARNING_COLOR;
  } else if (!isCleanSuccess) {
    embedColor = WARNING_COLOR;
  }

  let misplacedSection = '';
  if (hasMisplaced) {
    const maxDisplay = 6;
    const displayed = report.misplacedChannels.slice(0, maxDisplay);
    const extraCount = report.misplacedChannels.length - maxDisplay;

    misplacedSection =
      '**⚠️ Channel Perlu Ditinjau (Salah Lokasi):**\n' +
      'Channel perlu ditinjau:\n' +
      displayed.map(m => `• \`#${m.channelName}\` berada di \`${m.currentLocation}\`, seharusnya di \`${m.targetCategoryName}\`.`).join('\n') +
      (extraCount > 0 ? `\n• *...dan ${extraCount} channel lainnya.*` : '') +
      '\n\n*Bot mempertahankan channel tersebut dan tidak membuat duplikat.*\n' +
      '💡 **Petunjuk:** Administrator disarankan memindahkan channel di atas ke kategori target secara manual melalui aplikasi Discord agar struktur sepenuhnya sesuai.\n\n';
  }

  const summaryIntro = hasMisplaced
    ? `Proses rekonsiliasi server berbasis **${templateName}** selesai dalam **${durationSeconds} detik** dengan beberapa channel yang salah kategori.`
    : `Struktur server berbasis **${templateName}** selesai direkonsiliasi dalam **${durationSeconds} detik**.`;

  const hasRenamedRoles = report.roles && report.roles.renamed > 0;
  let renamedRolesSection = '';
  if (hasRenamedRoles) {
    renamedRolesSection =
      '**🔄 Migrasi Role Identitas Berhasil:**\n' +
      report.roles.renamedList.map(r =>
        `• Role existing **@${r.oldName}** (\`${r.id}\`) digunakan kembali dan namanya diubah menjadi **@${r.newName}**.\n` +
        `• ID role dan seluruh keanggotaan existing dipertahankan (tidak ada role duplikat).`
      ).join('\n') + '\n\n';
  }

  const unchangedExistingRoles = (report.roles?.existing || 0) - (report.roles?.renamed || 0);

  return new EmbedBuilder()
    .setColor(embedColor)
    .setTitle(embedTitle)
    .setDescription(
      `${summaryIntro}\n\n` +
      (hasMisplaced ? misplacedSection : '') +
      (hasRenamedRoles ? renamedRolesSection : '') +
      `**Category:**\n` +
      `• Existing: **${report.categories?.existing || 0}**\n` +
      `• Created: **${report.categories?.created || 0}**\n\n` +
      `**Channel:**\n` +
      `• Existing: **${report.channels?.existing || 0}**\n` +
      `• Created: **${report.channels?.created || 0}**\n` +
      `• Skipped/Dipertahankan: **${report.channels?.skipped || 0}**\n\n` +
      `**Role:**\n` +
      `• Existing (Digunakan Kembali): **${unchangedExistingRoles >= 0 ? unchangedExistingRoles : (report.roles?.existing || 0)}**\n` +
      (hasRenamedRoles
        ? `• Renamed/Migrasi: **${report.roles.renamed}** (${report.roles.renamedList.map(r => `@${r.oldName} ➔ @${r.newName}`).join(', ')})\n`
        : '') +
      `• Created (Baru): **${report.roles?.created || 0}**\n\n` +
      (report.ambiguities && report.ambiguities.length > 0
        ? '**⚠️ Ambiguitas Terdeteksi (Channel Baru Tidak Dibuat):**\n' +
          report.ambiguities.map(a => `• [${a.type}] ${a.target}: ${a.reason}`).join('\n') + '\n\n'
        : '') +
      (report.failedItems && report.failedItems.length > 0
        ? '**Daftar Kesalahan:**\n' + report.failedItems.slice(0, 5).map(f => `• [${f.type}] ${f.name}: \`${f.error}\``).join('\n') + '\n\n'
        : '') +
      `🛡️ *Tidak ada channel, category, atau role yang dihapus.*`
    )
    .setFooter({ text: 'Discord Server Builder • Safe Reconcile Mode' })
    .setTimestamp();
}

module.exports.buildReconcileResultEmbed = buildReconcileResultEmbed;

/**
 * Menghasilkan teks notifikasi rencana migrasi role identitas untuk embed preview
 * @param {import('discord.js').Guild} guild 
 * @returns {string}
 */
function generateMigrationPreviewNotice(guild) {
  if (!guild || !guild.roles || !guild.roles.cache) return '';
  const legacyRoleMatch = findRoleMatch(guild.roles.cache, { name: 'Male' });
  if (legacyRoleMatch.match && (legacyRoleMatch.isLegacyAlias || legacyRoleMatch.match.name.toLowerCase() === 'wong ireng jembuden')) {
    const oldRole = legacyRoleMatch.match;
    return (
      `🔄 **Rencana Migrasi Role Identitas:**\n` +
      `• Role existing **@${oldRole.name}** (\`${oldRole.id}\`) akan digunakan kembali.\n` +
      `• Nama role tersebut akan diubah menjadi **@Male**.\n` +
      `• ID role dan seluruh keanggotaan existing akan dipertahankan.\n` +
      `• **Tidak akan dibuat role Male duplikat.**\n\n`
    );
  }
  return '';
}

module.exports.generateMigrationPreviewNotice = generateMigrationPreviewNotice;
