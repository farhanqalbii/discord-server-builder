/**
 * Discord Server Builder Bot - /role-gate-status Command
 * Menampilkan status konfigurasi Role Gate, ID role, channel, dan pemeriksaan permission bot.
 */

const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { validateUserPermission } = require('../utils/validation');
const { getRoleGateStatus } = require('../services/roleGateService');

const EMBED_COLOR = 0x5865F2;
const ERROR_COLOR = 0xE74C3C;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('role-gate-status')
    .setDescription('Tampilkan status konfigurasi Role Gate, ID role, channel, dan pemeriksaan permission.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  async execute(interaction) {
    const { guild, member } = interaction;

    // 1. Validasi hak akses Administrator / Owner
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

    const status = getRoleGateStatus(guild);
    const cfg = status.config || {};

    let channelAccess = '';
    if (status.channel) {
      channelAccess = status.channelEveryoneCanView ? ' (🟢 Akses @everyone Siap)' : ' (⚠️ @everyone Tidak Dapat Melihat)';
    }
    const channelStatus = status.channel
      ? `🟢 <#${status.channel.id}> (\`${status.channel.name}\`)${channelAccess}`
      : '🔴 *Belum dikonfigurasi / tidak ditemukan*';

    const memberRoleStatus = status.memberRole
      ? `🟢 <@&${status.memberRole.id}> (\`${status.memberRole.name}\`)`
      : '🔴 *Role "Member" belum ditemukan*';

    const maleRole = status.maleRole || status.wongIrengRole;
    const maleStatus = maleRole
      ? `🟢 <@&${maleRole.id}> (\`${maleRole.name}\`)`
      : '🔴 *Role "Male" belum ditemukan*';

    const femaleStatus = status.femaleRole
      ? `🟢 <@&${status.femaleRole.id}> (\`${status.femaleRole.name}\`)`
      : '🔴 *Role "Female" belum ditemukan*';

    const categoriesList = status.targetCategories.length > 0
      ? status.targetCategories.map(c => `• **${c.name}** (\`${c.id}\`)`).join('\n')
      : '*Tidak ada kategori komunitas target terdeteksi.*';

    const botMember = guild.members.me;
    let hierarchyStatus = '🟢 Posisi role bot aman';
    if (status.memberRole && botMember.roles.highest.comparePositionTo(status.memberRole) <= 0) {
      hierarchyStatus = '🔴 Role bot berada di bawah role Member';
    } else if (maleRole && botMember.roles.highest.comparePositionTo(maleRole) <= 0) {
      hierarchyStatus = `🔴 Role bot berada di bawah role ${maleRole.name}`;
    } else if (status.femaleRole && botMember.roles.highest.comparePositionTo(status.femaleRole) <= 0) {
      hierarchyStatus = `🔴 Role bot berada di bawah role ${status.femaleRole.name}`;
    }

    let rulesAccess = '';
    if (status.rulesChannel) {
      rulesAccess = status.rulesEveryoneCanView ? ' (🟢 Akses @everyone Siap)' : ' (⚠️ @everyone Tidak Dapat Melihat)';
    }
    const rulesStatus = status.rulesChannel
      ? `🟢 <#${status.rulesChannel.id}> (\`${status.rulesChannel.name}\`)${rulesAccess}`
      : '🔴 *Belum dikonfigurasi / tidak ditemukan*';

    let childAuditStatus = '🟢 Seluruh channel anak aman';
    if (status.childAudit && status.childAudit.problematicChannels && status.childAudit.problematicChannels.length > 0) {
      childAuditStatus = `⚠️ ${status.childAudit.problematicChannels.length} channel perlu penyesuaian (${status.childAudit.problematicChannels.map(p => '#' + p.channelName).join(', ')})`;
    }

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle(`📊 Status Role Gate & Onboarding — ${guild.name}`)
      .setDescription(
        `Status Konfigurasi Persisten: **${status.hasConfig ? '🟢 Tersimpan di data/role-gate-config.json' : '🟡 Belum Disimpan (menggunakan deteksi otomatis)'}**\n\n` +
        `📍 **Channel Onboarding (#pilih-role):**\n${channelStatus}\n\n` +
        `📜 **Channel Peraturan (#rules):**\n${rulesStatus}\n\n` +
        `🔑 **Role Akses (Member):**\n${memberRoleStatus}\n\n` +
        `🎭 **Role Identitas Komunitas (2 Pilihan Eksklusif):**\n` +
        `• Pilihan 1 (♂️ Male): ${maleStatus}\n` +
        `• Pilihan 2 (♀️ Female): ${femaleStatus}\n\n` +
        `🔒 **Kategori Komunitas Terkunci:**\n${categoriesList}\n` +
        `• **Audit Channel Anak:** ${childAuditStatus}\n\n` +
        `🛡️ **Status Izin & Hierarki Bot:**\n` +
        `• Izin Manage Roles: ${status.permissions.hasManageRoles ? '🟢 Aktif' : '🔴 Tidak Aktif'}\n` +
        `• Izin Manage Channels: ${status.permissions.hasManageChannels ? '🟢 Aktif' : '🔴 Tidak Aktif'}\n` +
        `• Hierarki Posisi Role: ${hierarchyStatus}\n\n` +
        `📜 **Pesan di Channel Peraturan (#rules):**\n` +
        `• Embed 10 Peraturan: \`${cfg.rulesContentMessageId || 'Belum tersimpan'}\`\n` +
        `• Panel Persetujuan Aturan: \`${cfg.rulesAgreementMessageId || cfg.rulesMessageId || 'Belum tersimpan'}\`\n` +
        `• Channel Peraturan ID: \`${cfg.rulesContentChannelId || cfg.rulesChannelId || 'Belum tersimpan'}\`\n\n` +
        `🎭 **Pesan di Channel Onboarding (#pilih-role):**\n` +
        `• Panel Pilihan Role Identitas: \`${cfg.rolesMessageId || 'Belum tersimpan'}\`\n` +
        (cfg.legacyNoticeMessageId ? `• Pesan Migrasi Lama: \`${cfg.legacyNoticeMessageId}\` (Dikonversi ke petunjuk arah)` : '')
      )
      .setFooter({ text: 'Gunakan /role-gate-setup untuk memperbarui konfigurasi' })
      .setTimestamp();

    await interaction.reply({ embeds: [embed], ephemeral: true });
  }
};
