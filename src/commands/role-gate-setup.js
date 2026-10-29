/**
 * Discord Server Builder Bot - /role-gate-setup Command
 * Mengatur role Member, kedua role pilihan, channel onboarding, mengunci kategori komunitas, dan memasang panel dengan konfirmasi.
 */

const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionFlagsBits,
  ComponentType
} = require('discord.js');
const { validateUserPermission } = require('../utils/validation');
const {
  resolveRoleGateChannel,
  resolveMemberRole,
  resolveChoiceRoles
} = require('../services/roleGateConfig');
const {
  setupRoleGate,
  getTargetCommunityCategories,
  findRulesChannelMatch,
  canEveryoneViewChannel,
  auditLockedCategoryChildChannels
} = require('../services/roleGateService');
const logger = require('../utils/logger');

const EMBED_COLOR = 0x5865F2;
const SUCCESS_COLOR = 0x2ECC71;
const ERROR_COLOR = 0xE74C3C;
const WARNING_COLOR = 0xF1C40F;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('role-gate-setup')
    .setDescription('Atur sistem verifikasi onboarding, kunci kategori komunitas dari @everyone, dan pasang panel role.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addChannelOption(option =>
      option.setName('channel')
        .setDescription('Channel teks tempat memasang panel (default: channel bernama pilih-role)')
        .addChannelTypes(ChannelType.GuildText)
        .setRequired(false)
    )
    .addRoleOption(option =>
      option.setName('member_role')
        .setDescription('Role akses Member yang akan diberikan (default: role bernama Member)')
        .setRequired(false)
    ),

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

    const targetChannel = interaction.options.getChannel('channel') || resolveRoleGateChannel(guild);
    const targetMemberRole = interaction.options.getRole('member_role') || resolveMemberRole(guild);
    const { maleRole, femaleRole, wongIrengRole } = resolveChoiceRoles(guild);
    const effectiveMaleRole = maleRole || wongIrengRole;

    // 2. Validasi kelengkapan komponen sebelum melanjutkan
    const missingItems = [];
    if (!targetChannel) {
      missingItems.push('• Channel onboarding (seperti `🎭・pilih-role`) belum tersedia atau belum ditentukan.');
    }
    if (!targetMemberRole) {
      missingItems.push('• Role akses `Member` belum tersedia di server. Buat role bernama `Member` terlebih dahulu.');
    }
    if (!effectiveMaleRole) {
      missingItems.push('• Role identitas `Male` (atau `wong ireng jembuden`) belum tersedia di server. Pastikan nama role persis.');
    }
    if (!femaleRole) {
      missingItems.push('• Role identitas `Female` belum tersedia di server. Pastikan nama role persis.');
    }

    if (missingItems.length > 0) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Konfigurasi Belum Lengkap')
            .setDescription(
              'Sistem tidak dapat menjalankan pengaturan onboarding karena item berikut belum siap:\n\n' +
              missingItems.join('\n') + '\n\n' +
              '💡 **Petunjuk:** Buat role dan channel yang hilang terlebih dahulu atau gunakan template `/setup template:friends`.'
            )
        ],
        ephemeral: true
      });
    }

    // 3. Validasi izin bot (ManageRoles, ManageChannels, dan hierarki posisi)
    const botMember = guild.members.me;
    if (!botMember.permissions.has([PermissionFlagsBits.ManageRoles, PermissionFlagsBits.ManageChannels])) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Izin Bot Kurang')
            .setDescription('Bot memerlukan izin `Manage Roles` dan `Manage Channels` untuk mengonfigurasi permission kategori dan memberikan role.')
        ],
        ephemeral: true
      });
    }

    if (
      botMember.roles.highest.comparePositionTo(targetMemberRole) <= 0 ||
      botMember.roles.highest.comparePositionTo(effectiveMaleRole) <= 0 ||
      botMember.roles.highest.comparePositionTo(femaleRole) <= 0
    ) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Masalah Hierarki Role')
            .setDescription(
              'Posisi role tertinggi bot berada di bawah salah satu role yang akan dikelola:\n' +
              `• Role Member: ${targetMemberRole.name}\n` +
              `• Role Identitas: ${effectiveMaleRole.name}, ${femaleRole.name}\n\n` +
              'Pindahkan posisi role bot ke posisi lebih tinggi di Pengaturan Server -> Roles.'
            )
        ],
        ephemeral: true
      });
    }

    const categories = getTargetCommunityCategories(guild);

    // 4. Validasi Lokasi Channel Onboarding & Rules: Tidak boleh berada di kategori komunitas yang akan dikunci
    const lockedTargetCat = categories.find(cat => cat.id === targetChannel.parentId);
    const rulesMatch = findRulesChannelMatch(guild);
    const rulesChannel = rulesMatch.channel;
    const lockedRulesCat = rulesChannel ? categories.find(cat => cat.id === rulesChannel.parentId) : null;

    if (lockedTargetCat || lockedRulesCat) {
      const problematicList = [];
      if (lockedTargetCat) {
        problematicList.push(`• Channel onboarding <#${targetChannel.id}> (\`#${targetChannel.name}\`) berada di kategori **${lockedTargetCat.name}**.`);
      }
      if (lockedRulesCat) {
        problematicList.push(`• Channel peraturan <#${rulesChannel.id}> (\`#${rulesChannel.name}\`) berada di kategori **${lockedRulesCat.name}**.`);
      }

      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Lokasi Channel Onboarding Tidak Valid')
            .setDescription(
              'Proses dibatalkan demi keamanan. Channel onboarding/verifikasi berada di dalam kategori komunitas yang akan dikunci dari `@everyone`:\n\n' +
              problematicList.join('\n') + '\n\n' +
              '⚠️ **Risiko Penguncian Total:**\n' +
              'Jika proses dilanjutkan, anggota baru (@everyone) tidak akan dapat mengakses channel onboarding ini untuk membaca aturan atau memverifikasi role Member.\n\n' +
              '💡 **Cara Memperbaiki:**\n' +
              '1. Pindahkan channel di atas ke kategori informasi publik (seperti **INFORMATION**) atau ke **Root** server secara manual melalui aplikasi Discord.\n' +
              '2. Jalankan kembali perintah `/role-gate-setup` setelah channel berada di lokasi yang aman.\n\n' +
              '*Bot tidak memindahkan channel atau mengubah permission secara otomatis.*'
            )
        ],
        ephemeral: true
      });
    }

    // Periksa apakah @everyone dapat membaca channel rules dan target onboarding
    const rulesEveryoneCanView = rulesChannel ? canEveryoneViewChannel(rulesChannel, guild) : true;
    const targetEveryoneCanView = targetChannel ? canEveryoneViewChannel(targetChannel, guild) : true;

    // Keterangan status channel rules target
    let rulesTargetDesc = '';
    if (rulesChannel) {
      rulesTargetDesc = `<#${rulesChannel.id}> (\`#${rulesChannel.name}\`)`;
    } else if (rulesMatch.isAmbiguous) {
      rulesTargetDesc = `⚠️ *Ambigu (${rulesMatch.candidates.map(c => '#' + c.name).join(', ')}) — publikasi peraturan dihentikan*`;
    } else {
      rulesTargetDesc = '⚠️ *Tidak ditemukan — publikasi peraturan dihentikan (bot tidak membuat channel baru)*';
    }

    let accessWarningText = '';
    if (rulesChannel && !rulesEveryoneCanView) {
      accessWarningText += `\n\n⚠️ **Peringatan Keamanan Akses Rules:**\nRole \`@everyone\` saat ini **TIDAK** dapat membaca channel <#${rulesChannel.id}>. Onboarding tidak akan siap sepenuhnya bagi anggota baru sampai izin \`View Channel\` untuk \`@everyone\` diizinkan secara manual di pengaturan channel Discord (bot tidak mengubah permission channel rules secara otomatis).`;
    }
    if (targetChannel && !targetEveryoneCanView) {
      accessWarningText += `\n\n⚠️ **Peringatan Keamanan Akses Onboarding:**\nRole \`@everyone\` saat ini **TIDAK** dapat membaca channel onboarding <#${targetChannel.id}>. Anggota baru tidak akan dapat melihat panel verifikasi sampai izin \`View Channel\` untuk \`@everyone\` diizinkan secara manual di pengaturan channel Discord.`;
    }

    // Audit permission override khusus pada channel anak di kategori yang akan dikunci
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
            `  *Masalah:* ${p.issues.join('; ')}\n` +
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
            `  *Masalah:* ${p.issues.join('; ')}\n` +
            `  *Penyesuaian:* ${permsText}${preserved}${roleWarn}`;
        }
      }).join('\n\n');

      childChannelsNotice = `\n\n⚠️ **Channel Anak yang Memerlukan Penyesuaian Permission (${childAudit.problematicChannels.length}):**\n` +
        list + '\n\n' +
        `🔒 *Peringatan: Channel di atas saat ini memiliki permission khusus yang berpotensi membocorkan akses ke anggota belum terverifikasi. Akses akan dibatasi bagi anggota yang belum terverifikasi setelah konfirmasi, sementara akses privat dan channel AFK disesuaikan sesuai kebijakan masing-masing.*`;
    } else {
      childChannelsNotice = `\n\n🟢 **Status Channel Anak:** Seluruh permission channel anak di kategori target sudah sesuai (tidak ada channel yang bocor ke @everyone).`;
    }

    // 5. Minta konfirmasi sebelum mengubah permission secara massal
    const confirmEmbed = new EmbedBuilder()
      .setColor(WARNING_COLOR)
      .setTitle('⚠️ Konfirmasi Penerapan Role Gate')
      .setDescription(
        `Anda akan menerapkan sistem Role Gate & Onboarding pada server **${guild.name}**:\n\n` +
        `📍 **Channel Target yang Sebenarnya:**\n` +
        `• **Channel Peraturan Server (#rules):** ${rulesTargetDesc}\n` +
        `• **Channel Onboarding / Pilihan Role (#pilih-role):** <#${targetChannel.id}> (\`#${targetChannel.name}\`)\n\n` +
        `🔑 **Role yang Dikelola:**\n` +
        `• **Role Akses:** <@&${targetMemberRole.id}> (\`${targetMemberRole.name}\`)\n` +
        `• **Role Identitas Komunitas:** <@&${effectiveMaleRole.id}> (♂️ ${effectiveMaleRole.name}) & <@&${femaleRole.id}> (♀️ ${femaleRole.name})\n\n` +
        `🔒 **Kategori yang Akan Dikunci dari @everyone:** ${categories.length > 0 ? categories.map(c => `\`${c.name}\``).join(', ') : '*Tidak ada kategori khusus*'}` +
        childChannelsNotice + '\n\n' +
        `📋 **Tindakan yang Akan Dilakukan Bot:**\n` +
        `1. Memublikasikan atau memperbarui isi 10 peraturan server di channel ${rulesChannel ? `<#${rulesChannel.id}>` : '#rules'}.\n` +
        `2. Memublikasikan atau memperbarui pesan pengantar dan tombol persetujuan ✅ **Setuju & Buka Akses** di channel ${rulesChannel ? `<#${rulesChannel.id}>` : '#rules'}.\n` +
        `3. Memublikasikan atau memperbarui panel pilihan identitas ♂️ **Male** dan ♀️ **Female** di channel <#${targetChannel.id}> (\`#${targetChannel.name}\`).\n` +
        `4. Mengonversi pesan persetujuan lama di <#${targetChannel.id}> (jika ada) menjadi petunjuk menuju #rules tanpa menghapus pesan.\n` +
        `5. Mengunci kategori COMMUNITY, ACTIVITIES, dan VOICE LOUNGE dari \`@everyone\`.\n` +
        (childAudit.problematicChannels.length > 0 ? `6. Menyesuaikan permission override pada ${childAudit.problematicChannels.length} channel anak agar terkunci dari @everyone tanpa menghapus permission lainnya.\n` : '') +
        accessWarningText + '\n\n' +
        `*Apakah Anda yakin ingin melanjutkan penerapan ini?*`
      )
      .setFooter({ text: 'Konfirmasi hanya berlaku untuk administrator yang memulai perintah ini (60 detik)' });

    const confirmRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('confirm_role_gate_setup')
        .setLabel('✅ Terapkan Pengaturan')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId('cancel_role_gate_setup')
        .setLabel('❌ Batalkan')
        .setStyle(ButtonStyle.Secondary)
    );

    const response = await interaction.reply({
      embeds: [confirmEmbed],
      components: [confirmRow],
      ephemeral: true
    });

    try {
      const confirmation = await response.awaitMessageComponent({
        filter: i => i.user.id === interaction.user.id,
        componentType: ComponentType.Button,
        time: 60000
      });

      if (confirmation.customId === 'cancel_role_gate_setup') {
        return confirmation.update({
          embeds: [
            new EmbedBuilder()
              .setColor(ERROR_COLOR)
              .setTitle('❌ Penerapan Dibatalkan')
              .setDescription('Pengaturan Role Gate telah dibatalkan oleh pengguna. Tidak ada perubahan yang dilakukan.')
          ],
          components: []
        });
      }

      await confirmation.deferUpdate();

      // Jalankan setup
      const result = await setupRoleGate(guild, {
        channel: targetChannel,
        memberRole: targetMemberRole,
        categories,
        rulesChannel
      });

      let rulesStatusLine = '';
      if (result.rulesResult?.success) {
        rulesStatusLine = `• **Channel Peraturan (#rules):** <#${result.rulesResult.channelId}> (Embed Peraturan: \`${result.rulesResult.messageId}\`, Panel Persetujuan: \`${result.agreementResult?.messageId}\`)\n`;
      } else if (result.rulesResult?.warning) {
        rulesStatusLine = `• **Channel Peraturan:** ⚠️ ${result.rulesResult.warning}\n`;
      }

      let onboardingStatusLine = `• **Channel Onboarding (#pilih-role):** <#${result.channel.id}> (Panel Pilihan Identitas: \`${result.panelResult?.rolesMessageId}\`)\n`;
      if (result.panelResult?.legacyNoticeMessageId) {
        onboardingStatusLine += `• **Pesan Migrasi Lama (#pilih-role):** Dikonversi menjadi petunjuk menuju #rules (ID: \`${result.panelResult.legacyNoticeMessageId}\`)\n`;
      }

      let childAdjustedLine = '';
      if (result.adjustedChildChannels && result.adjustedChildChannels.length > 0) {
        childAdjustedLine = `• **Channel Anak Disesuaikan (${result.adjustedChildChannels.length}):** ${result.adjustedChildChannels.map(c => `<#${c.id}> (\`#${c.name}\`${c.isPrivateChannel ? ' [Privat - Akses Member Dibatasi]' : ''})`).join(', ')}\n`;
      } else {
        childAdjustedLine = `• **Channel Anak:** Seluruh permission channel anak di kategori target sudah aman & tersinkronisasi.\n`;
      }

      const hasAccessIssue = (result.rulesEveryoneCanView === false || result.pilihRoleEveryoneCanView === false);
      let readyTitle = hasAccessIssue
        ? '⚠️ Role Gate Dikonfigurasi (Perlu Tindakan Akses)'
        : '✅ Role Gate Berhasil Dikonfigurasi!';

      let warningSection = '';
      if (hasAccessIssue) {
        const issues = [];
        if (result.rulesEveryoneCanView === false) {
          issues.push(`Channel peraturan <#${result.rulesResult?.channelId || rulesChannel?.id}> belum dapat dilihat oleh @everyone.`);
        }
        if (result.pilihRoleEveryoneCanView === false) {
          issues.push(`Channel onboarding <#${result.channel.id}> belum dapat dilihat oleh @everyone.`);
        }
        warningSection = `\n\n⚠️ **Catatan Keamanan Akses Anggota Baru:**\n` +
          issues.join('\n') + '\n' +
          `Onboarding **belum siap sepenuhnya** karena anggota baru belum dapat membaca aturan atau melihat panel! Silakan berikan izin \`View Channel\` untuk \`@everyone\` pada channel tersebut secara manual di pengaturan Discord (bot tidak mengubah permission channel rules/onboarding secara otomatis).`;
      }

      const successEmbed = new EmbedBuilder()
        .setColor(hasAccessIssue ? WARNING_COLOR : SUCCESS_COLOR)
        .setTitle(readyTitle)
        .setDescription(
          `Sistem onboarding dan verifikasi telah aktif di **${guild.name}**.\n\n` +
          rulesStatusLine +
          onboardingStatusLine +
          childAdjustedLine +
          `• **Role Akses:** <@&${result.memberRole.id}>\n` +
          `• **Role Identitas:** <@&${result.wongIrengRole.id}> (♂️) & <@&${result.femaleRole.id}> (♀️)\n` +
          `• **Kategori Komunitas Terkunci:** ${result.categoriesCount} kategori\n` +
          `• **Alur Verifikasi Baru:** Panel persetujuan aturan berada di channel #rules, dan panel pemilihan role identitas berada di channel <#${result.channel.id}>.` +
          warningSection + '\n\n' +
          `🔒 *Member baru kini harus membaca tata tertib dan menekan tombol "Setuju & Buka Akses" di channel rules untuk membuka komunitas, lalu mengambil role identitas di <#${result.channel.id}>.*`
        )
        .setFooter({ text: 'Konfigurasi tersimpan secara persisten' })
        .setTimestamp();

      // Catat ke #moderation-logs
      try {
        const { logStaffActivity, LogColors } = require('../services/modLogService');
        await logStaffActivity(guild, {
          executor: interaction.user,
          category: '🎭 Role Gate & Onboarding',
          action: 'Konfigurasi Role Gate & Onboarding',
          description: `Sistem verifikasi anggota dan pemilihan role identitas berhasil dikonfigurasi.`,
          color: hasAccessIssue ? LogColors.WARNING : LogColors.SUCCESS,
          fields: [
            { name: '🔒 Kategori Terkunci', value: `${result.categoriesCount} kategori`, inline: true },
            { name: '📜 Channel Aturan', value: `<#${result.rulesResult?.channelId || rulesChannel?.id}>`, inline: true },
            { name: '🎭 Channel Role', value: `<#${result.channel.id}>`, inline: true }
          ]
        });
      } catch (logErr) {
        logger.debug(`[ModLog] Gagal mencatat role gate setup: ${logErr.message}`);
      }

      await interaction.editReply({
        embeds: [successEmbed],
        components: []
      });

      logger.success(`Setup role gate selesai untuk guild "${guild.name}" oleh ${interaction.user.tag}`);
    } catch (err) {
      if (err.name === 'Error [InteractionCollectorError]' || err.code === 'InteractionCollectorError') {
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(ERROR_COLOR)
              .setTitle('⏱️ Waktu Konfirmasi Habis')
              .setDescription('Penerapan Role Gate dibatalkan karena tidak ada respons dalam 60 detik.')
          ],
          components: []
        });
      }

      logger.error('Error saat setup role gate:', err);
      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Terjadi Kesalahan')
            .setDescription(`Gagal mengonfigurasi role gate: \`${err.message}\``)
        ],
        components: []
      });
    }
  }
};
