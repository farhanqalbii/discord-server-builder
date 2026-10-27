/**
 * Discord Server Builder Bot - /role-gate-preview Command
 * Menampilkan rencana penguncian kategori komunitas dan panel onboarding tanpa mengubah permission.
 */

const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { validateUserPermission } = require('../utils/validation');
const {
  resolveRoleGateChannel,
  resolveMemberRole,
  resolveChoiceRoles
} = require('../services/roleGateConfig');
const {
  getTargetCommunityCategories,
  findRulesChannelMatch,
  canEveryoneViewChannel,
  auditLockedCategoryChildChannels
} = require('../services/roleGateService');

const EMBED_COLOR = 0x5865F2;
const ERROR_COLOR = 0xE74C3C;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('role-gate-preview')
    .setDescription('Tampilkan rencana penguncian kategori komunitas dan panel onboarding tanpa mengubah permission.')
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

    const channel = resolveRoleGateChannel(guild);
    const rulesMatch = findRulesChannelMatch(guild);
    const rulesChannel = rulesMatch.channel;
    const memberRole = resolveMemberRole(guild);
    const { maleRole, femaleRole, wongIrengRole } = resolveChoiceRoles(guild);
    const effectiveMaleRole = maleRole || wongIrengRole;
    const categories = getTargetCommunityCategories(guild);

    const botMember = guild.members.me;
    const hasManageRoles = botMember.permissions.has(PermissionFlagsBits.ManageRoles);
    const hasManageChannels = botMember.permissions.has(PermissionFlagsBits.ManageChannels);

    const categoriesList = categories.length > 0
      ? categories.map(c => `• **${c.name}** (\`${c.id}\`)`).join('\n')
      : '*Tidak ada kategori komunitas otomatis yang terdeteksi.*';

    let channelStatusText = '';
    if (channel) {
      const channelEveryoneCanView = canEveryoneViewChannel(channel, guild);
      channelStatusText = `<#${channel.id}> (\`${channel.name}\`)` + (channelEveryoneCanView ? '' : ' — ⚠️ *Peringatan: @everyone tidak dapat melihat channel ini!*');
    } else {
      channelStatusText = '⚠️ *Belum ditemukan (direkomendasikan channel `🎭・pilih-role`)*';
    }

    let rulesStatusText = '';
    if (rulesChannel) {
      const everyoneCanView = canEveryoneViewChannel(rulesChannel, guild);
      rulesStatusText = `<#${rulesChannel.id}> (\`#${rulesChannel.name}\`)` + (everyoneCanView ? '' : ' — ⚠️ *Peringatan: @everyone tidak dapat melihat channel ini!*');
    } else if (rulesMatch.isAmbiguous) {
      rulesStatusText = `⚠️ *Ambigu (${rulesMatch.candidates.map(c => '#' + c.name).join(', ')}) — publikasi peraturan dihentikan*`;
    } else {
      rulesStatusText = '⚠️ *Belum ditemukan (direkomendasikan channel `📜・rules` di kategori INFORMATION)*';
    }

    const childAudit = auditLockedCategoryChildChannels(guild, categories);
    let childChannelsNotice = '';
    if (childAudit.problematicChannels.length > 0) {
      const list = childAudit.problematicChannels.map(p => {
        const channelTag = `<#${p.channelId}> (\`#${p.channelName}\` di **${p.categoryName}**)`;
        if (p.isPrivateChannel) {
          const rolesText = p.preservedRoles && p.preservedRoles.length > 0
            ? p.preservedRoles.map(r => `@${r}`).join(', ')
            : 'Role terdaftar';
          const preserved = p.preservedFlags.length > 0 ? `\n    *Izin lain dipertahankan:* ${p.preservedFlags.join(', ')}` : '';
          return `• ${channelTag} — 🔒 **Channel Privat**\n` +
            `  *Override khusus:* ${p.issues.join('; ')}\n` +
            `  *Penyesuaian:* \`ViewChannel: DENY\`, \`Connect: DENY\` untuk \`@everyone\`${preserved}\n` +
            `  *Akses Member:* **Tidak diberikan akses otomatis** (menjaga privasi ruangan agar tidak diperluas ke seluruh Member)\n` +
            `  *Akses Khusus:* Tetap dipertahankan untuk **${rolesText}**`;
        } else {
          const permsText = p.isVoice
            ? '`ViewChannel: DENY`, `Connect: DENY` untuk `@everyone` & `ViewChannel: ALLOW`, `Connect: ALLOW` untuk `Member`'
            : '`ViewChannel: DENY` untuk `@everyone` & `ViewChannel: ALLOW` untuk `Member`';
          const preserved = p.preservedFlags.length > 0 ? `\n    *Izin lain dipertahankan:* ${p.preservedFlags.join(', ')}` : '';
          const roleWarn = p.unverifiedRoleWarnings.length > 0 ? `\n    ⚠️ *Role lain:* ${p.unverifiedRoleWarnings.join('; ')}` : '';
          const typeLabel = p.isAfk ? 'Channel AFK Komunitas' : 'Channel Komunitas';
          return `• ${channelTag} — 🌐 **${typeLabel}**\n` +
            `  *Override khusus:* ${p.issues.join('; ')}\n` +
            `  *Penyesuaian:* ${permsText}${preserved}${roleWarn}`;
        }
      }).join('\n\n');

      childChannelsNotice = `\n\n⚠️ **Channel Anak yang Memerlukan Penyesuaian Permission (${childAudit.problematicChannels.length}):**\n` +
        list + '\n\n' +
        `🔒 *Peringatan: Channel di atas saat ini memiliki permission override khusus yang berpotensi membocorkan akses ke anggota belum terverifikasi. Akses akan dibatasi bagi anggota yang belum terverifikasi setelah /role-gate-setup dikonfirmasi, sementara akses privat dan channel AFK disesuaikan sesuai kebijakan masing-masing.*`;
    } else {
      childChannelsNotice = `\n\n🟢 **Status Channel Anak:** Seluruh permission channel anak di kategori target sudah sesuai (tidak ada channel yang bocor ke @everyone).`;
    }

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle('🔍 Rencana Role Gate & Onboarding (Preview)')
      .setDescription(
        `Berikut adalah rencana perubahan sistem verifikasi dan role gate untuk **${guild.name}**.\n` +
        `*(Tidak ada permission atau channel yang diubah oleh perintah preview ini)*\n\n` +
        `📌 **Channel Onboarding Target (#pilih-role):**\n` +
        `${channelStatusText}\n\n` +
        `📜 **Channel Peraturan Server (#rules):**\n` +
        `${rulesStatusText}\n\n` +
        `🔑 **Role Akses Komunitas:**\n` +
        `${memberRole ? `• **${memberRole.name}** (\`${memberRole.id}\`)` : '⚠️ *Role `Member` belum ditemukan di server*'}\n\n` +
        `🎭 **Role Identitas Komunitas (2 Pilihan Eksklusif):**\n` +
        `1. ♂️ ${effectiveMaleRole ? `**${effectiveMaleRole.name}** (\`${effectiveMaleRole.id}\`)` : '⚠️ *Role `Male` belum ditemukan*'}\n` +
        `2. ♀️ ${femaleRole ? `**${femaleRole.name}** (\`${femaleRole.id}\`)` : '⚠️ *Role `Female` belum ditemukan*'}\n\n` +
        `🔒 **Kategori Komunitas yang Akan Dikunci dari @everyone:**\n` +
        `${categoriesList}` +
        childChannelsNotice + '\n\n' +
        `📋 **Tindakan yang Akan Dilakukan saat /role-gate-setup:**\n` +
        `1. Memublikasikan atau memperbarui embed 10 peraturan server di channel ${rulesChannel ? `<#${rulesChannel.id}>` : '#rules'}.\n` +
        `2. Memublikasikan atau memperbarui pesan pengantar "Sebelum Masuk, Kenalan Dulu!" beserta tombol persetujuan ✅ **Setuju & Buka Akses** di channel ${rulesChannel ? `<#${rulesChannel.id}>` : '#rules'}.\n` +
        `3. Memublikasikan atau memperbarui panel pilihan role identitas ♂️ **Male** dan ♀️ **Female** di channel ${channel ? `<#${channel.id}>` : '#pilih-role'} (dengan petunjuk untuk membaca & menyetujui aturan di #rules terlebih dahulu).\n` +
        `4. Mengonversi pesan persetujuan lama di #pilih-role (jika ada) menjadi petunjuk menuju #rules tanpa menghapus pesan.\n` +
        `5. Mengunci kategori COMMUNITY, ACTIVITIES, dan VOICE LOUNGE dari \`@everyone\`.\n` +
        (childAudit.problematicChannels.length > 0
          ? `6. Menyesuaikan permission channel anak yang memiliki override bertentangan (${childAudit.problematicChannels.length} channel) tanpa menghapus permission lainnya.\n\n`
          : '\n') +
        `⚙️ **Pemeriksaan Hak Akses Bot:**\n` +
        `• Manage Roles: ${hasManageRoles ? '✅ Siap' : '❌ Kurang Izin'}\n` +
        `• Manage Channels: ${hasManageChannels ? '✅ Siap' : '❌ Kurang Izin'}\n\n` +
        `*Gunakan perintah \`/role-gate-setup\` untuk menerapkan sistem ini secara aman dengan konfirmasi.*`
      )
      .setFooter({ text: 'Preview Mode • Tidak ada perubahan diterapkan' })
      .setTimestamp();

    await interaction.reply({ embeds: [embed], ephemeral: true });
  }
};
