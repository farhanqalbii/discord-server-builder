/**
 * Discord Server Builder Bot - /report-setup Command
 * Mengonfigurasi channel privat untuk menerima laporan anggota dari /report.
 * Memastikan privasi channel (@everyone dilarang melihat) dan izin bot sebelum menyimpan konfigurasi.
 */

const { SlashCommandBuilder, EmbedBuilder, ChannelType, PermissionFlagsBits } = require('discord.js');
const { AccessLevel, CommandCategory } = require('../utils/rbac');
const { setReportConfig } = require('../services/reportConfig');
const { logStaffActivity, SUCCESS_COLOR, WARNING_COLOR } = require('../services/modLogService');
const logger = require('../utils/logger');

module.exports = {
  accessLevel: AccessLevel.ADMIN,
  category: CommandCategory.MODERATION,

  data: new SlashCommandBuilder()
    .setName('report-setup')
    .setDescription('Konfigurasi channel privat untuk menerima laporan anggota.')
    .addChannelOption(option =>
      option
        .setName('channel')
        .setDescription('Pilih channel teks privat penerima laporan (misal: #reports)')
        .addChannelTypes(ChannelType.GuildText)
        .setRequired(true)
    ),

  async execute(interaction) {
    const { guild, member, user } = interaction;
    if (!guild) {
      return interaction.reply({
        content: '❌ Perintah `/report-setup` hanya dapat dijalankan di dalam server Discord.',
        ephemeral: true
      });
    }

    const targetChannel = interaction.options.getChannel('channel');

    // 1. Validasi Tipe Channel
    if (!targetChannel || (typeof targetChannel.isTextBased === 'function' && !targetChannel.isTextBased())) {
      return interaction.reply({
        content: '❌ Channel yang dipilih harus berupa channel teks yang valid di server ini.',
        ephemeral: true
      });
    }

    // 2. Pemeriksaan Privasi Menyeluruh Channel Laporan
    // A. Role @everyone wajib dilarang ViewChannel
    const everyoneRole = guild.roles?.everyone;
    if (everyoneRole && typeof targetChannel.permissionsFor === 'function') {
      const everyonePerms = targetChannel.permissionsFor(everyoneRole);
      if (!everyonePerms) {
        return interaction.reply({
          content: '⚠️ Tidak dapat memastikan status privasi channel. Pastikan bot memiliki izin yang cukup untuk membaca permission channel.',
          ephemeral: true
        });
      }

      if (everyonePerms.has(PermissionFlagsBits.ViewChannel)) {
        return interaction.reply({
          content:
            '❌ **Konfigurasi Ditolak: Channel Tidak Privat!**\n\n' +
            `Channel <#${targetChannel.id}> saat ini dapat dilihat oleh \`@everyone\`.\n` +
            'Demi menjaga kerahasiaan pelapor dan keamanan data, channel laporan **wajib privat** ' +
            '(izin *View Channel* harus dimatikan untuk role `@everyone`).\n\n' +
            'Silakan ubah permission channel tersebut atau pilih channel privat yang sesuai (seperti `#reports`).',
          ephemeral: true
        });
      }
    }

    // B. Periksa seluruh role di server: cegah role non-staf memiliki izin ViewChannel
    const isStaffRole = (role) => {
      if (!role) return false;
      const perms = role.permissions;
      if (perms && typeof perms.has === 'function') {
        if (
          perms.has(PermissionFlagsBits.Administrator) ||
          perms.has(PermissionFlagsBits.ManageGuild) ||
          perms.has(PermissionFlagsBits.KickMembers) ||
          perms.has(PermissionFlagsBits.BanMembers) ||
          perms.has(PermissionFlagsBits.ModerateMembers) ||
          perms.has(PermissionFlagsBits.ManageChannels)
        ) {
          return true;
        }
      }
      const name = (role.name || '').toLowerCase();
      return name.includes('admin') || name.includes('staff') || name.includes('moderator') || name.includes('pengurus');
    };

    if (guild.roles?.cache && typeof targetChannel.permissionsFor === 'function') {
      const roleList = typeof guild.roles.cache.values === 'function'
        ? Array.from(guild.roles.cache.values())
        : Array.from(guild.roles.cache);

      const unauthorizedRoles = [];
      for (const role of roleList) {
        if (!role || role.id === guild.roles?.everyone?.id || role.managed) continue;

        const effectivePerms = targetChannel.permissionsFor(role);
        if (effectivePerms && typeof effectivePerms.has === 'function' && effectivePerms.has(PermissionFlagsBits.ViewChannel)) {
          if (!isStaffRole(role)) {
            unauthorizedRoles.push(role.name || role.id);
          }
        }
      }

      if (unauthorizedRoles.length > 0) {
        return interaction.reply({
          content:
            '❌ **Konfigurasi Ditolak: Akses Role Non-Staf Terdeteksi!**\n\n' +
            `Channel <#${targetChannel.id}> dapat dilihat oleh role non-staf berikut: **@${unauthorizedRoles.join(', @')}**.\n\n` +
            'Hal ini dapat membocorkan isi laporan rahasia anggota ke pihak yang tidak berwenang.\n' +
            'Pastikan channel laporan (atau kategori induknya) hanya mengizinkan role Administrator dan Moderator/Staf untuk melihat (*View Channel*).',
          ephemeral: true
        });
      }
    }

    // C. Periksa overwrite individual member: cegah member non-staf diberi izin ViewChannel khusus
    if (targetChannel.permissionOverwrites?.cache) {
      const overwrites = typeof targetChannel.permissionOverwrites.cache.values === 'function'
        ? Array.from(targetChannel.permissionOverwrites.cache.values())
        : Array.from(targetChannel.permissionOverwrites.cache);

      const botId = me?.id || interaction.client?.user?.id;
      for (const ow of overwrites) {
        if (ow.type === 1 || ow.type === 'member') {
          if (ow.id === botId) continue;
          if (ow.allow && typeof ow.allow.has === 'function' && ow.allow.has(PermissionFlagsBits.ViewChannel)) {
            const memberObj = guild.members?.cache?.get ? guild.members.cache.get(ow.id) : null;
            const isMemberStaff = memberObj?.permissions?.has(PermissionFlagsBits.Administrator) ||
                                 memberObj?.permissions?.has(PermissionFlagsBits.KickMembers) ||
                                 memberObj?.id === guild.ownerId;
            if (!isMemberStaff) {
              return interaction.reply({
                content:
                  '❌ **Konfigurasi Ditolak: Izin Khusus Member Non-Staf Terdeteksi!**\n\n' +
                  `Channel <#${targetChannel.id}> memiliki permission overwrite individual yang memberikan akses melihat ke anggota non-staf <@${ow.id}>.\n` +
                  'Hapus izin khusus anggota tersebut sebelum menetapkan channel ini sebagai penampung laporan.',
                ephemeral: true
              });
            }
          }
        }
      }
    }

    // 3. Pemeriksaan Permission Bot di Channel Target
    const me = guild.members?.me;
    if (me && typeof targetChannel.permissionsFor === 'function') {
      const botPerms = targetChannel.permissionsFor(me);
      if (botPerms) {
        const requiredPerms = [
          { flag: PermissionFlagsBits.ViewChannel, name: 'View Channel' },
          { flag: PermissionFlagsBits.SendMessages, name: 'Send Messages' },
          { flag: PermissionFlagsBits.EmbedLinks, name: 'Embed Links' },
          { flag: PermissionFlagsBits.ReadMessageHistory, name: 'Read Message History' }
        ];

        const missing = requiredPerms.filter(p => !botPerms.has(p.flag));
        if (missing.length > 0) {
          const missingList = missing.map(m => `• ${m.name}`).join('\n');
          return interaction.reply({
            content:
              '❌ **Bot Membutuhkan Izin Tambahan!**\n\n' +
              `Bot tidak memiliki izin yang lengkap di channel <#${targetChannel.id}>:\n` +
              `${missingList}\n\n` +
              'Harap berikan izin tersebut kepada bot sebelum menetapkan channel ini sebagai tujuan laporan.',
            ephemeral: true
          });
        }
      }
    }

    // 4. Simpan Konfigurasi Runtime
    try {
      setReportConfig(guild.id, targetChannel.id);

      // Catat ke #moderation-logs
      await logStaffActivity(guild, {
        executor: user,
        action: 'Konfigurasi Channel Laporan',
        description: `Channel penerima laporan anggota resmi disetel ke #${targetChannel.name} (<#${targetChannel.id}>).`,
        category: '🛡️ Moderasi & Laporan',
        color: SUCCESS_COLOR,
        fields: [
          { name: 'Channel Terpilih', value: `<#${targetChannel.id}>`, inline: true },
          { name: 'Status Privasi', value: '🔒 Privat (Aman)', inline: true },
          { name: 'Diatur Oleh', value: `<@${user.id}>`, inline: true }
        ]
      });

      const successEmbed = new EmbedBuilder()
        .setColor(SUCCESS_COLOR)
        .setTitle('✅ Konfigurasi Channel Laporan Berhasil Disimpan')
        .setDescription(
          `Channel <#${targetChannel.id}> kini aktif sebagai tujuan penerimaan laporan dari perintah \`/report\`.\n\n` +
          '• **Nama Channel:** `#' + targetChannel.name + '`\n' +
          '• **Status Privasi:** 🔒 Privat (Hanya staf berwenang yang dapat melihat)\n' +
          '• **Pemberitahuan Otomatis:** Setiap laporan anggota akan langsung diteruskan ke channel ini dalam bentuk embed rahasia.'
        )
        .setFooter({ text: 'Discord Server Builder • Sistem Laporan Pengurus' })
        .setTimestamp();

      return interaction.reply({
        embeds: [successEmbed],
        ephemeral: true
      });
    } catch (saveErr) {
      logger.error('Gagal menyimpan konfigurasi report channel:', saveErr);
      return interaction.reply({
        content: `❌ Gagal menyimpan konfigurasi channel: \`${saveErr.message || 'Unknown error'}\``,
        ephemeral: true
      });
    }
  },

  _isStaffRole: (role) => {
    if (!role) return false;
    const perms = role.permissions;
    if (perms && typeof perms.has === 'function') {
      if (
        perms.has(PermissionFlagsBits.Administrator) ||
        perms.has(PermissionFlagsBits.ManageGuild) ||
        perms.has(PermissionFlagsBits.KickMembers) ||
        perms.has(PermissionFlagsBits.BanMembers) ||
        perms.has(PermissionFlagsBits.ModerateMembers) ||
        perms.has(PermissionFlagsBits.ManageChannels)
      ) {
        return true;
      }
    }
    const name = (role.name || '').toLowerCase();
    return name.includes('admin') || name.includes('staff') || name.includes('moderator') || name.includes('pengurus');
  }
};
