/**
 * Discord Server Builder Bot - /kick Command
 * Mengeluarkan anggota dari server dengan validasi hierarki role, notifikasi DM, dan logging moderasi.
 */

const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { resolveModLogChannel } = require('../services/welcomeConfig');
const logger = require('../utils/logger');

const EMBED_COLOR = 0x5865F2;
const SUCCESS_COLOR = 0x2ECC71;
const ERROR_COLOR = 0xE74C3C;
const WARNING_COLOR = 0xF1C40F;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('kick')
    .setDescription('Keluarkan anggota dari server secara aman dan tercatat di log moderasi.')
    .addUserOption(option =>
      option.setName('member')
        .setDescription('Anggota yang ingin dikeluarkan (kick)')
        .setRequired(true)
    )
    .addStringOption(option =>
      option.setName('reason')
        .setDescription('Alasan mengeluarkan anggota (opsional)')
        .setRequired(false)
        .setMaxLength(500)
    ),

  async execute(interaction) {
    const { guild, member: executor } = interaction;
    const targetUser = interaction.options.getUser('member');
    const reason = interaction.options.getString('reason') || 'Tidak ada alasan yang diberikan';

    // 1. Validasi Izin Pelaksana (Hanya Admin / Moderator / Owner)
    const isOwner = guild.ownerId === executor.id;
    const hasAdmin = executor.permissions.has(PermissionFlagsBits.Administrator);
    const hasKickPerm = executor.permissions.has(PermissionFlagsBits.KickMembers);

    // Cek apakah memiliki role Moderator/Admin
    const hasModRole = executor.roles.cache.some(r =>
      ['administrator', 'moderator', 'owner'].includes(r.name.toLowerCase())
    );

    if (!isOwner && !hasAdmin && !hasKickPerm && !hasModRole) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Akses Ditolak')
            .setDescription('Kamu harus memiliki izin **Kick Members**, **Administrator**, atau role **Moderator** untuk menggunakan perintah ini.')
        ],
        ephemeral: true
      });
    }

    // 2. Validasi Keberadaan Target di Server
    let targetMember;
    try {
      targetMember = await guild.members.fetch(targetUser.id);
    } catch (e) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Anggota Tidak Ditemukan')
            .setDescription('Pengguna tersebut tidak berada di server ini.')
        ],
        ephemeral: true
      });
    }

    // 3. Validasi Keamanan & Hierarki Role
    const botMember = guild.members.me;

    // Periksa izin bot
    if (!botMember.permissions.has(PermissionFlagsBits.KickMembers) && !botMember.permissions.has(PermissionFlagsBits.Administrator)) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Bot Kurang Izin')
            .setDescription('Bot tidak memiliki izin **Kick Members** di server ini. Harap periksa Server Settings -> Roles.')
        ],
        ephemeral: true
      });
    }

    // Tidak boleh kick diri sendiri
    if (targetUser.id === executor.id) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(WARNING_COLOR)
            .setTitle('⚠️ Tindakan Tidak Valid')
            .setDescription('Kamu tidak dapat mengeluarkan dirimu sendiri.')
        ],
        ephemeral: true
      });
    }

    // Tidak boleh kick bot itu sendiri
    if (targetUser.id === interaction.client.user.id) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(WARNING_COLOR)
            .setTitle('⚠️ Tindakan Tidak Valid')
            .setDescription('Bot tidak dapat mengeluarkan dirinya sendiri.')
        ],
        ephemeral: true
      });
    }

    // Tidak boleh kick pemilik server (Owner)
    if (targetUser.id === guild.ownerId) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Tindakan Terlarang')
            .setDescription('Pemilik server (Server Owner) tidak dapat dikeluarkan.')
        ],
        ephemeral: true
      });
    }

    // Validasi hierarki role pelaksana terhadap target
    if (!isOwner && executor.roles.highest.position <= targetMember.roles.highest.position) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Hierarki Role Tidak Cukup')
            .setDescription(`Role tertinggi kamu (${executor.roles.highest.name}) setara atau lebih rendah dari role target (${targetMember.roles.highest.name}).`)
        ],
        ephemeral: true
      });
    }

    // Validasi hierarki role bot terhadap target
    if (botMember.roles.highest.position <= targetMember.roles.highest.position) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Hierarki Bot Kalah')
            .setDescription(`Role bot (${botMember.roles.highest.name}) setara atau lebih rendah dari role target (${targetMember.roles.highest.name}). Silakan geser role bot ke urutan lebih atas di Server Settings -> Roles.`)
        ],
        ephemeral: true
      });
    }

    await interaction.deferReply({ ephemeral: true });

    // 4. Kirim DM notifikasi kepada target sebelum di-kick (jika memungkinkan)
    let dmSent = false;
    try {
      const dmEmbed = new EmbedBuilder()
        .setColor(WARNING_COLOR)
        .setTitle(`👢 Kamu Telah Dikeluarkan dari ${guild.name}`)
        .setDescription(
          `Kamu telah dikeluarkan (kick) dari server **${guild.name}**.\n\n` +
          `• **Alasan:** ${reason}\n` +
          `• **Moderator:** ${executor.user.tag}\n\n` +
          `*Catatan: Kick bukan pemblokiran permanen (ban). Kamu masih dapat bergabung kembali jika memiliki undangan server yang valid.*`
        )
        .setTimestamp();

      await targetUser.send({ embeds: [dmEmbed] });
      dmSent = true;
    } catch (dmError) {
      // DM gagal (misal DM tertutup atau bot diblokir) -> Jangan gagalkan proses kick
      logger.debug(`Tidak dapat mengirim DM kick kepada ${targetUser.tag}: ${dmError.message}`);
    }

    // 5. Eksekusi Kick
    try {
      await targetMember.kick(`[Oleh: ${executor.user.tag}] ${reason}`);
      logger.success(`Member ${targetUser.tag} (${targetUser.id}) berhasil di-kick dari "${guild.name}" oleh ${executor.user.tag}`);
    } catch (kickError) {
      logger.error(`Gagal melakukan kick terhadap ${targetUser.tag}:`, kickError.message);
      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Gagal Mengeluarkan Anggota')
            .setDescription(`Terjadi kesalahan saat memproses kick: \`${kickError.message}\``)
        ]
      });
    }

    // 6. Catat ke Channel #moderation-logs jika tersedia
    const modLogChannel = resolveModLogChannel(guild);
    let logLogged = false;

    if (modLogChannel) {
      try {
        const logEmbed = new EmbedBuilder()
          .setColor(ERROR_COLOR)
          .setTitle('👢 Tindakan Moderasi: Kick')
          .setThumbnail(targetUser.displayAvatarURL({ dynamic: true }) || null)
          .addFields(
            { name: '👤 Anggota yang Di-kick', value: `${targetUser.tag} (\`${targetUser.id}\`)`, inline: true },
            { name: '🛡️ Moderator / Pelaksana', value: `${executor.user.tag} (\`${executor.id}\`)`, inline: true },
            { name: '📩 Notifikasi DM', value: dmSent ? '✅ Terkirim' : '❌ Gagal / DM Tertutup', inline: true },
            { name: '📝 Alasan', value: `\`\`\`${reason}\`\`\``, inline: false }
          )
          .setFooter({ text: `ID Target: ${targetUser.id}` })
          .setTimestamp();

        await modLogChannel.send({ embeds: [logEmbed] });
        logLogged = true;
      } catch (logError) {
        logger.warn(`Gagal mengirim log ke channel ${modLogChannel.name}: ${logError.message}`);
      }
    }

    // 7. Respon Konfirmasi Ephemeral kepada Pelaksana
    const confirmEmbed = new EmbedBuilder()
      .setColor(SUCCESS_COLOR)
      .setTitle('✅ Anggota Berhasil Dikeluarkan')
      .setDescription(
        `**${targetUser.tag}** telah berhasil dikeluarkan dari server.\n\n` +
        `• **Alasan:** ${reason}\n` +
        `• **Notifikasi DM:** ${dmSent ? 'Terkirim kepada target' : 'Gagal terkirim (DM target ditutup)'}\n` +
        `• **Log Moderasi:** ${logLogged ? `Tercatat di <#${modLogChannel.id}>` : (modLogChannel ? 'Gagal mengirim ke channel log' : 'Channel `#moderation-logs` tidak ditemukan')}`
      )
      .setTimestamp();

    await interaction.editReply({ embeds: [confirmEmbed] });
  }
};
