/**
 * Discord Server Builder Bot - /server-restore Command
 * Memulihkan struktur server dari file backup lokal secara aman dan non-destruktif.
 */

const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  ChannelType
} = require('discord.js');
const fs = require('fs');
const path = require('path');
const { validateUserPermission, validateBotPermissions, checkServerCapacity } = require('../utils/validation');
const logger = require('../utils/logger');

const EMBED_COLOR = 0x5865F2;
const ERROR_COLOR = 0xE74C3C;
const WARNING_COLOR = 0xF1C40F;
const SUCCESS_COLOR = 0x2ECC71;

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

module.exports = {
  data: new SlashCommandBuilder()
    .setName('server-restore')
    .setDescription('Pulihkan struktur server dari snapshot backup lokal secara aman.'),

  async execute(interaction) {
    const { guild, member } = interaction;

    // 1. Validasi hak akses Admin/Owner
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

    // 2. Validasi permission bot
    const botCheck = validateBotPermissions(guild);
    if (!botCheck.hasAll) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Permission Bot Kurang')
            .setDescription('Bot membutuhkan permission berikut:\n' + botCheck.missing.map(m => `• ${m}`).join('\n'))
        ],
        ephemeral: true
      });
    }

    // 3. Baca daftar file backup untuk server ini
    const backupsDir = path.join(process.cwd(), 'data', 'backups');
    if (!fs.existsSync(backupsDir)) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(WARNING_COLOR)
            .setTitle('📂 Belum Ada Backup')
            .setDescription('Tidak ditemukan file backup. Jalankan `/server-backup` terlebih dahulu untuk membuat snapshot server.')
        ],
        ephemeral: true
      });
    }

    const files = fs.readdirSync(backupsDir)
      .filter(f => f.startsWith(`backup_${guild.id}_`) && f.endsWith('.json'))
      .sort()
      .reverse(); // Terbaru di paling atas

    if (files.length === 0) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(WARNING_COLOR)
            .setTitle('📂 Belum Ada Backup untuk Server Ini')
            .setDescription(`Tidak ditemukan file backup dengan ID server \`${guild.id}\`.\nJalankan \`/server-backup\` terlebih dahulu.`)
        ],
        ephemeral: true
      });
    }

    // Ambil maksimal 10 file backup terbaru untuk dropdown
    const recentFiles = files.slice(0, 10);
    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId('select_backup_file')
      .setPlaceholder('Pilih snapshot backup yang ingin dipulihkan...')
      .addOptions(
        recentFiles.map(filename => {
          // Parse timestamp dari nama file: backup_guildId_YYYY-MM-DDTHH-mm-ss-sssZ.json
          const cleanName = filename.replace(`backup_${guild.id}_`, '').replace('.json', '');
          return new StringSelectMenuOptionBuilder()
            .setLabel(`Backup ${cleanName.substring(0, 25)}`)
            .setValue(filename)
            .setDescription(`File: ${filename.substring(0, 80)}`);
        })
      );

    const row = new ActionRowBuilder().addComponents(selectMenu);

    const initialEmbed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle('🔄 Restore Server dari Backup')
      .setDescription(
        'Pilih salah satu file snapshot backup di bawah ini untuk melihat pratinjau data yang akan dipulihkan.\n\n' +
        '⚠️ **Prinsip Keamanan Pemulihan:**\n' +
        '• Bot **TIDAK AKAN** menghapus channel atau role yang sudah ada di server.\n' +
        '• Item yang hilang akan dibuat kembali.\n' +
        '• Chat history tidak dipulihkan karena keterbatasan Discord API.'
      );

    const replyMsg = await interaction.reply({
      embeds: [initialEmbed],
      components: [row]
    });

    try {
      const selectInteraction = await replyMsg.awaitMessageComponent({
        componentType: ComponentType.StringSelect,
        filter: i => i.user.id === interaction.user.id,
        time: 90000
      });

      const selectedFile = selectInteraction.values[0];
      const filePath = path.join(backupsDir, selectedFile);
      const backupData = JSON.parse(fs.readFileSync(filePath, 'utf8'));

      // Tampilkan pratinjau backup dan tombol konfirmasi
      await showRestorePreviewAndConfirm(selectInteraction, backupData, guild);
    } catch (e) {
      // Timeout
    }
  }
};

/**
 * Tampilkan pratinjau restore dan konfirmasi tombol
 */
async function showRestorePreviewAndConfirm(interaction, backupData, guild) {
  let totalChannels = 0;
  backupData.categories.forEach(c => totalChannels += (c.channels ? c.channels.length : 0));
  totalChannels += (backupData.standaloneChannels ? backupData.standaloneChannels.length : 0);
  const totalItems = totalChannels + backupData.categories.length;

  const previewEmbed = new EmbedBuilder()
    .setColor(EMBED_COLOR)
    .setTitle('📋 Pratinjau Restore Server')
    .setDescription(
      `Snapshot dari server: **${backupData.metadata.guildName}**\n` +
      `Dibuat pada: <t:${Math.floor(new Date(backupData.metadata.createdAt).getTime() / 1000)}:F>\n\n` +
      `**Konten Snapshot:**\n` +
      `• Role: **${backupData.roles.length}** role\n` +
      `• Kategori: **${backupData.categories.length}** kategori\n` +
      `• Channel: **${totalChannels}** channel\n\n` +
      `⚠️ **Pemberitahuan Restore Non-Destruktif:**\n` +
      `• Channel atau role yang sudah ada tidak akan dihapus atau diganti namanya.\n` +
      `• Bot hanya akan membuat ulang channel/role yang hilang dari snapshot.\n` +
      `• Sesuai Discord API, riwayat pesan (chat history) tidak dapat dikembalikan.`
    )
    .setFooter({ text: 'Konfirmasi pemulihan struktur' });

  const confirmBtn = new ButtonBuilder()
    .setCustomId('confirm_restore')
    .setLabel('🚀 Konfirmasi Restore')
    .setStyle(ButtonStyle.Success);

  const cancelBtn = new ButtonBuilder()
    .setCustomId('cancel_restore')
    .setLabel('❌ Batalkan')
    .setStyle(ButtonStyle.Secondary);

  const row = new ActionRowBuilder().addComponents(confirmBtn, cancelBtn);

  const msg = await interaction.update({
    embeds: [previewEmbed],
    components: [row]
  });

  try {
    const btnInteraction = await msg.awaitMessageComponent({
      componentType: ComponentType.Button,
      filter: i => i.user.id === interaction.user.id,
      time: 90000
    });

    if (btnInteraction.customId === 'cancel_restore') {
      return btnInteraction.update({
        embeds: [
          new EmbedBuilder()
            .setColor(WARNING_COLOR)
            .setTitle('🚫 Restore Dibatalkan')
            .setDescription('Proses restore dibatalkan. Tidak ada perubahan yang dilakukan.')
        ],
        components: []
      });
    }

    if (btnInteraction.customId === 'confirm_restore') {
      await btnInteraction.update({
        embeds: [
          new EmbedBuilder()
            .setColor(EMBED_COLOR)
            .setTitle('🔄 Sedang Memulihkan Struktur Server...')
            .setDescription('⏳ Memeriksa dan memulihkan role serta channel...')
        ],
        components: []
      });

      // Jalankan pemulihan bertahap
      const restoreReport = await executeRestore(guild, backupData, btnInteraction);

      const resultEmbed = new EmbedBuilder()
        .setColor(SUCCESS_COLOR)
        .setTitle('🎉 Restore Struktur Selesai!')
        .setDescription(
          `Pemulihan dari snapshot backup selesai dalam **${(restoreReport.durationMs / 1000).toFixed(1)} detik**.\n\n` +
          `**Hasil Pemulihan:**\n` +
          `• Role dibuat: **${restoreReport.createdRoles.length}**\n` +
          `• Role sudah ada: **${restoreReport.existingRoles.length}**\n` +
          `• Kategori dibuat: **${restoreReport.createdCategories.length}**\n` +
          `• Channel dibuat: **${restoreReport.createdChannels.length}**\n` +
          `• Channel sudah ada: **${restoreReport.existingChannels.length}**\n` +
          (restoreReport.errors.length > 0
            ? `\n⚠️ **Catatan Kendala (${restoreReport.errors.length}):**\n` + restoreReport.errors.slice(0, 5).map(e => `• ${e}`).join('\n')
            : '')
        )
        .setFooter({ text: 'Struktur server dipulihkan secara aman' })
        .setTimestamp();

      // Catat ke #moderation-logs
      try {
        const { logStaffActivity, LogColors } = require('../services/modLogService');
        await logStaffActivity(guild, {
          executor: interaction.user,
          category: '💾 Backup & Restore',
          action: 'Restore Struktur Server',
          description: 'Struktur server dipulihkan dari snapshot backup secara non-destruktif.',
          color: restoreReport.errors.length > 0 ? LogColors.WARNING : LogColors.SUCCESS,
          fields: [
            { name: '🏷️ Role Dibuat', value: `${restoreReport.createdRoles.length}`, inline: true },
            { name: '📁 Kategori Dibuat', value: `${restoreReport.createdCategories.length}`, inline: true },
            { name: '💬 Channel Dibuat', value: `${restoreReport.createdChannels.length}`, inline: true },
            { name: '⚠️ Kendala', value: `${restoreReport.errors.length}`, inline: true }
          ]
        });
      } catch (logErr) {
        logger.debug(`[ModLog] Gagal mencatat restore: ${logErr.message}`);
      }

      await btnInteraction.editReply({
        embeds: [resultEmbed],
        components: []
      });
    }
  } catch (e) {
    logger.warn('Timeout atau error interaksi restore:', e.message);
  }
}

/**
 * Eksekusi restore non-destruktif
 */
async function executeRestore(guild, backupData, interaction) {
  const startTime = Date.now();
  const report = {
    createdRoles: [],
    existingRoles: [],
    createdCategories: [],
    createdChannels: [],
    existingChannels: [],
    errors: [],
    durationMs: 0
  };

  try {
    const existingRoles = await guild.roles.fetch();
    const existingChannels = await guild.channels.fetch();

    // 1. Pulihkan Roles
    const roleMap = new Map();
    for (const [id, role] of existingRoles) {
      roleMap.set(role.name.toLowerCase(), role.id);
    }

    for (const rData of backupData.roles) {
      if (roleMap.has(rData.name.toLowerCase())) {
        report.existingRoles.push(rData.name);
      } else {
        try {
          const newRole = await guild.roles.create({
            name: rData.name,
            color: rData.color || undefined,
            hoist: Boolean(rData.hoist),
            mentionable: Boolean(rData.mentionable),
            permissions: BigInt(rData.permissions || '0'),
            reason: 'Server Restore dari Backup'
          });
          roleMap.set(newRole.name.toLowerCase(), newRole.id);
          report.createdRoles.push(newRole.name);
          await sleep(500);
        } catch (err) {
          report.errors.push(`Gagal membuat role ${rData.name}: ${err.message}`);
        }
      }
    }

    // 2. Pulihkan Kategori dan Channel di dalamnya
    for (const catData of backupData.categories) {
      let category = existingChannels.find(
        c => c && c.type === ChannelType.GuildCategory && c.name.toLowerCase() === catData.name.toLowerCase()
      );

      if (!category) {
        try {
          category = await guild.channels.create({
            name: catData.name,
            type: ChannelType.GuildCategory,
            reason: 'Server Restore dari Backup'
          });
          report.createdCategories.push(category.name);
          await sleep(500);
        } catch (err) {
          report.errors.push(`Gagal membuat kategori ${catData.name}: ${err.message}`);
          continue;
        }
      }

      // Channel di dalam kategori
      if (catData.channels && Array.isArray(catData.channels)) {
        for (const chData of catData.channels) {
          const exists = existingChannels.find(
            c => c && c.parentId === category.id && c.name.toLowerCase() === chData.name.toLowerCase()
          );

          if (exists) {
            report.existingChannels.push(`${category.name} / ${chData.name}`);
          } else {
            try {
              const newCh = await guild.channels.create({
                name: chData.name,
                type: chData.type,
                parent: category.id,
                topic: chData.topic || undefined,
                reason: 'Server Restore dari Backup'
              });
              report.createdChannels.push(`${category.name} / ${newCh.name}`);
              await sleep(500);
            } catch (err) {
              report.errors.push(`Gagal membuat channel ${chData.name}: ${err.message}`);
            }
          }
        }
      }
    }

    report.durationMs = Date.now() - startTime;
    return report;
  } catch (err) {
    report.errors.push(`Fatal restore error: ${err.message}`);
    report.durationMs = Date.now() - startTime;
    return report;
  }
}
