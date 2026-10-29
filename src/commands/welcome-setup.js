/**
 * Discord Server Builder Bot - /welcome-setup Command
 * Mengatur channel tujuan pesan welcome dan goodbye secara persisten per server.
 */

const { SlashCommandBuilder, EmbedBuilder, ChannelType, PermissionFlagsBits } = require('discord.js');
const { getWelcomeConfig, saveWelcomeConfig } = require('../services/welcomeConfig');
const { validateUserPermission } = require('../utils/validation');

const EMBED_COLOR = 0x5865F2;
const SUCCESS_COLOR = 0x2ECC71;
const ERROR_COLOR = 0xE74C3C;
const WARNING_COLOR = 0xF1C40F;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('welcome-setup')
    .setDescription('Atur channel untuk pengiriman pesan selamat datang (welcome) dan perpisahan (goodbye).')
    .addChannelOption(option =>
      option.setName('welcome_channel')
        .setDescription('Channel teks untuk pesan selamat datang (welcome)')
        .addChannelTypes(ChannelType.GuildText)
        .setRequired(false)
    )
    .addChannelOption(option =>
      option.setName('goodbye_channel')
        .setDescription('Channel teks untuk pesan perpisahan (goodbye)')
        .addChannelTypes(ChannelType.GuildText)
        .setRequired(false)
    )
    .addBooleanOption(option =>
      option.setName('enabled')
        .setDescription('Aktifkan atau nonaktifkan fitur pesan otomatis ini')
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

    const welcomeChannel = interaction.options.getChannel('welcome_channel');
    const goodbyeChannel = interaction.options.getChannel('goodbye_channel');
    const enabledOption = interaction.options.getBoolean('enabled');

    const currentConfig = getWelcomeConfig(guild.id) || {};
    const botMember = guild.members.me;

    // Jika tidak ada argumen sama sekali, tampilkan konfigurasi saat ini
    if (!welcomeChannel && !goodbyeChannel && enabledOption === null) {
      const wCh = currentConfig.welcomeChannelId ? guild.channels.cache.get(currentConfig.welcomeChannelId) : null;
      const gCh = currentConfig.goodbyeChannelId ? guild.channels.cache.get(currentConfig.goodbyeChannelId) : null;

      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(EMBED_COLOR)
            .setTitle('⚙️ Konfigurasi Welcome & Goodbye Saat Ini')
            .setDescription(
              `Status Fitur: **${currentConfig.enabled !== false ? '🟢 Aktif' : '🔴 Nonaktif'}**\n\n` +
              `• **Channel Welcome:** ${wCh ? `<#${wCh.id}>` : (currentConfig.welcomeChannelId ? `\`${currentConfig.welcomeChannelId}\` (Dihapus)` : '*Belum diatur (menggunakan channel bernama "welcome" jika ada)*')}\n` +
              `• **Channel Goodbye:** ${gCh ? `<#${gCh.id}>` : (currentConfig.goodbyeChannelId ? `\`${currentConfig.goodbyeChannelId}\` (Dihapus)` : '*Belum diatur (menggunakan channel bernama "goodbye" jika ada)*')}\n\n` +
              `*Gunakan opsi pada \`/welcome-setup welcome_channel:#channel goodbye_channel:#channel\` untuk mengubah pengaturan.*`
            )
        ],
        ephemeral: true
      });
    }

    // 2. Validasi izin bot pada channel yang dipilih
    const requiredPerms = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];

    if (welcomeChannel) {
      const perms = welcomeChannel.permissionsFor(botMember);
      if (!perms || !perms.has(requiredPerms)) {
        return interaction.reply({
          embeds: [
            new EmbedBuilder()
              .setColor(ERROR_COLOR)
              .setTitle('❌ Bot Kurang Izin di Channel Welcome')
              .setDescription(`Bot tidak memiliki izin **ViewChannel**, **SendMessages**, atau **EmbedLinks** di channel <#${welcomeChannel.id}>.`)
          ],
          ephemeral: true
        });
      }
    }

    if (goodbyeChannel) {
      const perms = goodbyeChannel.permissionsFor(botMember);
      if (!perms || !perms.has(requiredPerms)) {
        return interaction.reply({
          embeds: [
            new EmbedBuilder()
              .setColor(ERROR_COLOR)
              .setTitle('❌ Bot Kurang Izin di Channel Goodbye')
              .setDescription(`Bot tidak memiliki izin **ViewChannel**, **SendMessages**, atau **EmbedLinks** di channel <#${goodbyeChannel.id}>.`)
          ],
          ephemeral: true
        });
      }
    }

    // 3. Simpan konfigurasi
    const newConfig = {
      enabled: enabledOption !== null ? enabledOption : (currentConfig.enabled !== false),
      welcomeChannelId: welcomeChannel ? welcomeChannel.id : currentConfig.welcomeChannelId,
      goodbyeChannelId: goodbyeChannel ? goodbyeChannel.id : currentConfig.goodbyeChannelId
    };

    saveWelcomeConfig(guild.id, newConfig);

    const resolvedWelcome = newConfig.welcomeChannelId ? `<#${newConfig.welcomeChannelId}>` : '*Belum diatur*';
    const resolvedGoodbye = newConfig.goodbyeChannelId ? `<#${newConfig.goodbyeChannelId}>` : '*Belum diatur*';

    const embed = new EmbedBuilder()
      .setColor(SUCCESS_COLOR)
      .setTitle('✅ Konfigurasi Welcome & Goodbye Disimpan!')
      .setDescription(
        `Pengaturan pesan otomatis untuk server **${guild.name}** berhasil diperbarui.\n\n` +
        `• **Status:** ${newConfig.enabled ? '🟢 Aktif' : '🔴 Nonaktif'}\n` +
        `• **Channel Welcome:** ${resolvedWelcome}\n` +
        `• **Channel Goodbye:** ${resolvedGoodbye}\n\n` +
        `*Gunakan perintah \`/welcome-test\` untuk menguji tampilan pesan di channel tersebut.*`
      )
      .setFooter({ text: 'Tersimpan aman di konfigurasi persisten lokal' })
      .setTimestamp();

    // Catat ke #moderation-logs
    try {
      const { logStaffActivity, LogColors } = require('../services/modLogService');
      await logStaffActivity(guild, {
        executor: interaction.user,
        category: '👋 Welcome & Goodbye',
        action: 'Konfigurasi Channel Welcome & Goodbye',
        description: 'Administrator telah memperbarui pengaturan channel welcome dan goodbye otomatis.',
        color: LogColors.SUCCESS,
        fields: [
          { name: '📢 Status', value: newConfig.enabled ? '🟢 Aktif' : '🔴 Nonaktif', inline: true },
          { name: '📥 Channel Welcome', value: resolvedWelcome, inline: true },
          { name: '📤 Channel Goodbye', value: resolvedGoodbye, inline: true }
        ]
      });
    } catch (logErr) {
      logger.debug(`[ModLog] Gagal mencatat welcome setup: ${logErr.message}`);
    }

    await interaction.reply({ embeds: [embed], ephemeral: true });
  }
};
