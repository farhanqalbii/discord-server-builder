/**
 * Discord Server Builder Bot - /bot-commands-setup Command
 * Menyiapkan channel privat #bot-commands di bawah kategori STAFF untuk menjalankan
 * perintah administrasi dan moderasi agar tidak mengganggu obrolan anggota umum.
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
const { AccessLevel, CommandCategory } = require('../utils/rbac');
const { setStaffCommandConfig } = require('../services/staffCommandConfig');
const { logStaffActivity, SUCCESS_COLOR, WARNING_COLOR, DANGER_COLOR } = require('../services/modLogService');
const logger = require('../utils/logger');

const EMBED_COLOR = 0x5865F2;

module.exports = {
  accessLevel: AccessLevel.ADMIN,
  category: CommandCategory.SERVER_BUILDER,

  data: new SlashCommandBuilder()
    .setName('bot-commands-setup')
    .setDescription('Siapkan channel privat #bot-commands di bawah kategori STAFF untuk command pengurus.')
    .addRoleOption(option =>
      option
        .setName('staff_role')
        .setDescription('Role staf/moderator tambahan yang diberikan akses ke channel ini')
        .setRequired(false)
    ),

  async execute(interaction) {
    const { guild, member, user } = interaction;
    if (!guild) {
      return interaction.reply({
        content: '❌ Perintah `/bot-commands-setup` hanya dapat dijalankan di dalam server Discord.',
        ephemeral: true
      });
    }

    const staffRole = interaction.options.getRole('staff_role');

    // 1. Deteksi Kategori STAFF yang Sudah Ada
    const channelList = typeof guild.channels?.cache?.find === 'function'
      ? guild.channels.cache
      : Array.from(guild.channels?.cache?.values ? guild.channels.cache.values() : (guild.channels?.cache || []));

    const staffCategory = channelList.find ? channelList.find(c =>
      c &&
      c.type === ChannelType.GuildCategory &&
      (
        c.name.toUpperCase().includes('STAFF') ||
        c.name.toUpperCase().includes('PENGURUS') ||
        c.name.toLowerCase() === 'staff'
      )
    ) : null;

    if (!staffCategory) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(DANGER_COLOR)
            .setTitle('❌ Kategori STAFF Tidak Ditemukan')
            .setDescription(
              'Bot tidak menemukan kategori **STAFF** di server ini.\n' +
              'Channel privat `#bot-commands` wajib ditempatkan di bawah kategori STAFF agar terisolasi dari channel publik.\n\n' +
              '**Langkah yang Diperlukan:**\n' +
              '1. Buat kategori bernama `STAFF` secara manual melalui pengaturan channel Discord Anda, ATAU\n' +
              '2. Jalankan perintah `/setup` untuk membangun struktur server resmi lengkap dengan kategori STAFF.\n\n' +
              '*Sistem mematuhi aturan untuk tidak membuat kategori baru secara diam-diam tanpa persetujuan Anda.*'
            )
            .setFooter({ text: 'Discord Server Builder • Keamanan Struktur Server' })
        ],
        ephemeral: true
      });
    }

    // 2. Periksa Apakah Channel #bot-commands Sudah Ada (Mencegah Duplikasi)
    const existingChannel = channelList.find ? channelList.find(c =>
      c &&
      (typeof c.isTextBased === 'function' ? c.isTextBased() : true) &&
      c.parentId === staffCategory.id &&
      (c.name.toLowerCase() === 'bot-commands' || c.name.toLowerCase() === 'bot-command')
    ) : null;

    // 3. Periksa Permission Manage Channels pada Bot
    const me = guild.members?.me;
    if (me && typeof me.permissions?.has === 'function') {
      if (!me.permissions.has(PermissionFlagsBits.ManageChannels)) {
        return interaction.reply({
          content: '❌ Bot memerlukan izin **Manage Channels (Kelola Saluran)** untuk membuat atau mengonfigurasi `#bot-commands`.',
          ephemeral: true
        });
      }
    }

    // 4. Bangun Embed Konfirmasi Eksplisit
    const actionDesc = existingChannel
      ? `Channel <#${existingChannel.id}> sudah ditemukan di bawah kategori **${staffCategory.name}**.\n` +
        'Apakah Anda ingin memperbarui permission privasi channel tersebut dan menjadikannya channel aktif pengurus?'
      : `Bot akan membuat channel teks privat baru bernama **#bot-commands** di bawah kategori **${staffCategory.name}**.\n` +
        'Channel ini akan otomatis diisolasi dari member biasa.';

    const confirmEmbed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle('⚙️ Konfirmasi Setup Channel Khusus Pengurus')
      .setDescription(actionDesc)
      .addFields(
        { name: '📁 Kategori Induk', value: `\`${staffCategory.name}\``, inline: true },
        { name: '🏷️ Nama Channel', value: '`#bot-commands`', inline: true },
        {
          name: '🛡️ Role Staf Tambahan',
          value: staffRole ? `<@&${staffRole.id}> (${staffRole.name})` : '*Hanya Administrator*',
          inline: true
        },
        {
          name: '🔒 Hak Akses (@everyone)',
          value: '🚫 Dilarang Melihat (*Private Channel*)',
          inline: true
        },
        {
          name: '🤖 Hak Akses Bot',
          value: '✅ Diberikan izin penuh (Kirim, Baca, Embed, Slash Command)',
          inline: true
        }
      )
      .setFooter({ text: 'Klik tombol di bawah untuk menyetujui atau membatalkan (Waktu: 60 detik).' })
      .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('btn-botcmd-confirm')
        .setLabel(existingChannel ? 'Perbarui & Terapkan' : 'Konfirmasi & Buat Channel')
        .setStyle(ButtonStyle.Success)
        .setEmoji('✅'),
      new ButtonBuilder()
        .setCustomId('btn-botcmd-cancel')
        .setLabel('Batal')
        .setStyle(ButtonStyle.Secondary)
        .setEmoji('❌')
    );

    const response = await interaction.reply({
      embeds: [confirmEmbed],
      components: [row],
      ephemeral: true
    });

    // 5. Tangani Interaksi Tombol dengan Filter Pemanggil
    let buttonInteraction;
    try {
      buttonInteraction = await response.awaitMessageComponent({
        filter: i => i.user.id === user.id && (i.customId === 'btn-botcmd-confirm' || i.customId === 'btn-botcmd-cancel'),
        time: 60000,
        componentType: ComponentType.Button
      });
    } catch {
      return interaction.editReply({
        content: '⏱️ Waktu konfirmasi habis. Penyiapan channel dibatalkan secara aman.',
        embeds: [],
        components: []
      });
    }

    if (buttonInteraction.customId === 'btn-botcmd-cancel') {
      return buttonInteraction.update({
        content: '❌ Penyiapan channel `#bot-commands` dibatalkan oleh pengguna. Tidak ada perubahan yang dilakukan.',
        embeds: [],
        components: []
      });
    }

    // 6. Jalankan Pembuatan atau Pembaruan Channel
    try {
      await buttonInteraction.deferUpdate();

      // Susun permission overwrites
      const permissionOverwrites = [
        {
          id: guild.roles.everyone.id,
          deny: [PermissionFlagsBits.ViewChannel]
        }
      ];

      // Tambahkan izin bot
      if (me) {
        permissionOverwrites.push({
          id: me.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.EmbedLinks,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.UseApplicationCommands,
            PermissionFlagsBits.ManageChannels
          ]
        });
      }

      // Tambahkan izin untuk role staf tambahan (jika ditentukan)
      if (staffRole) {
        permissionOverwrites.push({
          id: staffRole.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.UseApplicationCommands
          ]
        });
      }

      let targetChannel = existingChannel;

      if (!targetChannel) {
        // Buat channel baru
        targetChannel = await guild.channels.create({
          name: 'bot-commands',
          type: ChannelType.GuildText,
          parent: staffCategory.id,
          topic: 'Channel privat khusus untuk eksekusi perintah staf, administrasi, dan moderasi bot.',
          permissionOverwrites
        });
        logger.info(`[BotCommandsSetup] Channel #${targetChannel.name} berhasil dibuat di guild ${guild.id}`);
      } else {
        // Perbarui permission channel yang sudah ada
        if (typeof targetChannel.permissionOverwrites?.set === 'function') {
          await targetChannel.permissionOverwrites.set(permissionOverwrites);
        }
        if (targetChannel.parentId !== staffCategory.id && typeof targetChannel.setParent === 'function') {
          await targetChannel.setParent(staffCategory.id, { lockPermissions: false });
        }
        logger.info(`[BotCommandsSetup] Channel #${targetChannel.name} yang sudah ada diperbarui di guild ${guild.id}`);
      }

      // Simpan konfigurasi runtime
      setStaffCommandConfig(guild.id, {
        channelId: targetChannel.id,
        staffRoleId: staffRole?.id || null
      });

      // Kirim panduan selamat datang ke channel #bot-commands
      if (typeof targetChannel.send === 'function') {
        const welcomeEmbed = new EmbedBuilder()
          .setColor(EMBED_COLOR)
          .setTitle('🛡️ Pusat Komando Bot Staf & Pengurus (#bot-commands)')
          .setDescription(
            'Selamat datang di channel privat khusus pengurus!\n\n' +
            'Channel ini digunakan untuk mengeksekusi seluruh perintah administrasi, konfigurasi, dan moderasi server agar tidak mengganggu kenyamanan obrolan publik anggota.\n\n' +
            '**Aturan Penggunaan:**\n' +
            '• Seluruh command Administrator & Moderator (seperti `/setup`, `/kick`, `/prayer-setup`, `/report-setup`, dll.) kini hanya dapat dijalankan di channel ini.\n' +
            '• Member biasa tetap dapat menggunakan command publik (`/help`, `/report`, musik, dll.) di channel umum.\n' +
            '• Role staf tambahan yang diizinkan: ' + (staffRole ? `<@&${staffRole.id}>` : '*Hanya Administrator*') + '.'
          )
          .setFooter({ text: 'Discord Server Builder • Sistem Isolasi Command Pengurus' })
          .setTimestamp();

        await targetChannel.send({ embeds: [welcomeEmbed] }).catch(err => {
          logger.warn(`Gagal mengirim panduan selamat datang ke #${targetChannel.name}: ${err.message}`);
        });
      }

      // Catat ke #moderation-logs
      await logStaffActivity(guild, {
        executor: user,
        action: 'Setup Channel Bot Commands',
        description: `Channel privat <#${targetChannel.id}> berhasil disetel sebagai pusat perintah pengurus.`,
        category: '🛡️ Keamanan & Staf',
        color: SUCCESS_COLOR,
        fields: [
          { name: 'Channel Pengurus', value: `<#${targetChannel.id}>`, inline: true },
          { name: 'Kategori', value: staffCategory.name, inline: true },
          { name: 'Role Tambahan', value: staffRole ? `<@&${staffRole.id}>` : 'None', inline: true }
        ]
      });

      const successEmbed = new EmbedBuilder()
        .setColor(SUCCESS_COLOR)
        .setTitle('✅ Channel Khusus Pengurus Berhasil Dikonfigurasi!')
        .setDescription(
          `Channel <#${targetChannel.id}> kini aktif sebagai saluran khusus eksekusi perintah pengurus.\n\n` +
          `• **Channel:** <#${targetChannel.id}> (\`#${targetChannel.name}\`)\n` +
          `• **Kategori:** \`${staffCategory.name}\`\n` +
          `• **Akses Staf:** ${staffRole ? `<@&${staffRole.id}>` : '*Hanya Administrator*'}\n` +
          '• **Status Kebijakan:** Seluruh perintah berizin Administrator dan Moderator kini dibatasi dan wajib dijalankan di channel ini.'
        )
        .setFooter({ text: 'Sistem Pembatasan Command Staf Aktif' })
        .setTimestamp();

      return interaction.editReply({
        content: null,
        embeds: [successEmbed],
        components: []
      });
    } catch (createErr) {
      logger.error('Gagal membuat atau mengonfigurasi channel bot-commands:', createErr);
      return interaction.editReply({
        content: `❌ **Gagal Menyelesaikan Setup:** ${createErr.message || 'Terjadi kesalahan saat memproses channel.'}`,
        embeds: [],
        components: []
      });
    }
  }
};
