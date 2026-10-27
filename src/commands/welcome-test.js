/**
 * Discord Server Builder Bot - /welcome-test Command
 * Menguji pesan welcome dan goodbye ke channel yang sudah terkonfigurasi tanpa membuat user palsu atau DM user sungguhan.
 */

const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { resolveWelcomeChannel, resolveGoodbyeChannel } = require('../services/welcomeConfig');
const { createWelcomeEmbed, createGoodbyeEmbed } = require('../services/welcomeService');
const { validateUserPermission } = require('../utils/validation');

const EMBED_COLOR = 0x5865F2;
const SUCCESS_COLOR = 0x2ECC71;
const WARNING_COLOR = 0xF1C40F;
const ERROR_COLOR = 0xE74C3C;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('welcome-test')
    .setDescription('Uji coba pengiriman pesan welcome dan goodbye ke channel yang terkonfigurasi.'),

  async execute(interaction) {
    const { guild, member } = interaction;

    // 1. Validasi hak akses Admin/Owner/Moderator
    const isOwner = guild.ownerId === member.id;
    const hasAdmin = member.permissions.has(PermissionFlagsBits.Administrator);
    const hasMod = member.permissions.has(PermissionFlagsBits.ManageGuild);

    if (!isOwner && !hasAdmin && !hasMod) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Akses Ditolak')
            .setDescription('Kamu harus memiliki izin **Administrator** atau **Manage Server** untuk menguji pesan ini.')
        ],
        ephemeral: true
      });
    }

    await interaction.deferReply({ ephemeral: true });

    const welcomeChannel = resolveWelcomeChannel(guild);
    const goodbyeChannel = resolveGoodbyeChannel(guild);

    const results = [];
    const botMember = guild.members.me;
    const requiredPerms = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];

    // 2. Uji Coba Kirim Welcome
    if (welcomeChannel) {
      const perms = welcomeChannel.permissionsFor(botMember);
      if (!perms || !perms.has(requiredPerms)) {
        results.push(`❌ **Welcome:** Bot tidak memiliki izin kirim pesan/embed di <#${welcomeChannel.id}>.`);
      } else {
        try {
          const testEmbed = createWelcomeEmbed(member, true);
          await welcomeChannel.send({
            content: `🧪 **[UJI COBA SISTEM]** Selamat datang <@${member.id}>! 👋`,
            embeds: [testEmbed]
          });
          results.push(`✅ **Welcome:** Berhasil dikirimkan ke <#${welcomeChannel.id}>.`);
        } catch (err) {
          results.push(`❌ **Welcome:** Gagal mengirim (${err.message}).`);
        }
      }
    } else {
      results.push('⚠️ **Welcome:** Channel belum dikonfigurasi. Buat channel `#welcome` atau gunakan `/welcome-setup welcome_channel:#channel`.');
    }

    // 3. Uji Coba Kirim Goodbye
    if (goodbyeChannel) {
      const perms = goodbyeChannel.permissionsFor(botMember);
      if (!perms || !perms.has(requiredPerms)) {
        results.push(`❌ **Goodbye:** Bot tidak memiliki izin kirim pesan/embed di <#${goodbyeChannel.id}>.`);
      } else {
        try {
          const testEmbed = createGoodbyeEmbed(member, true);
          await goodbyeChannel.send({
            content: `🧪 **[UJI COBA SISTEM]** Sampai jumpa **${member.displayName}**! 👋`,
            embeds: [testEmbed]
          });
          results.push(`✅ **Goodbye:** Berhasil dikirimkan ke <#${goodbyeChannel.id}>.`);
        } catch (err) {
          results.push(`❌ **Goodbye:** Gagal mengirim (${err.message}).`);
        }
      }
    } else {
      results.push('⚠️ **Goodbye:** Channel belum dikonfigurasi. Buat channel `#goodbye` atau gunakan `/welcome-setup goodbye_channel:#channel`.');
    }

    const reportEmbed = new EmbedBuilder()
      .setColor(SUCCESS_COLOR)
      .setTitle('🧪 Hasil Uji Coba Pesan Otomatis')
      .setDescription(results.join('\n\n'))
      .setFooter({ text: 'Pesan uji coba tidak mengirim DM dan tidak membuat member palsu' })
      .setTimestamp();

    await interaction.editReply({ embeds: [reportEmbed] });
  }
};
