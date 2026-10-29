/**
 * Discord Server Builder Bot - /server-backup Command
 * Menyimpan snapshot struktur server (kategori, channel, role, permission).
 */

const { SlashCommandBuilder, EmbedBuilder, ChannelType, PermissionsBitField } = require('discord.js');
const fs = require('fs');
const path = require('path');
const { validateUserPermission } = require('../utils/validation');
const logger = require('../utils/logger');

const EMBED_COLOR = 0x5865F2;
const ERROR_COLOR = 0xE74C3C;
const SUCCESS_COLOR = 0x2ECC71;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('server-backup')
    .setDescription('Simpan snapshot struktur server (role, kategori, channel, dan permission) ke file lokal.'),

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

    await interaction.deferReply({ ephemeral: false });

    try {
      // 2. Fetch roles dan channels
      const roles = await guild.roles.fetch();
      const channels = await guild.channels.fetch();

      // Struktur backup yang aman
      const backupData = {
        metadata: {
          guildId: guild.id,
          guildName: guild.name,
          createdAt: new Date().toISOString(),
          version: '1.0.0',
          disclaimer: 'Snapshot struktur server Discord API. Tidak mencakup pesan, member tokens, bot tokens, atau data privasi.'
        },
        roles: [],
        categories: [],
        standaloneChannels: []
      };

      // Simpan data role (kecuali @everyone dan managed bot roles)
      for (const [id, role] of roles) {
        if (role.name === '@everyone' || role.managed) continue;

        backupData.roles.push({
          id: role.id,
          name: role.name,
          color: role.hexColor,
          hoist: role.hoist,
          position: role.position,
          permissions: role.permissions.bitfield.toString(),
          mentionable: role.mentionable
        });
      }

      // Urutkan role berdasarkan posisi
      backupData.roles.sort((a, b) => b.position - a.position);

      // Simpan Kategori & Channel di dalamnya
      const categoryChannels = channels.filter(c => c && c.type === ChannelType.GuildCategory);
      for (const [catId, cat] of categoryChannels) {
        const catData = {
          name: cat.name,
          position: cat.position,
          overwrites: serializeOverwrites(cat.permissionOverwrites.cache, roles),
          channels: []
        };

        const childChannels = channels.filter(c => c && c.parentId === catId);
        for (const [chId, ch] of childChannels) {
          catData.channels.push({
            name: ch.name,
            type: ch.type,
            topic: ch.topic || null,
            position: ch.position,
            overwrites: serializeOverwrites(ch.permissionOverwrites.cache, roles)
          });
        }

        backupData.categories.push(catData);
      }

      // Simpan channel yang tidak berada di dalam kategori (standalone)
      const standalone = channels.filter(c => c && !c.parentId && c.type !== ChannelType.GuildCategory);
      for (const [chId, ch] of standalone) {
        backupData.standaloneChannels.push({
          name: ch.name,
          type: ch.type,
          topic: ch.topic || null,
          position: ch.position,
          overwrites: serializeOverwrites(ch.permissionOverwrites.cache, roles)
        });
      }

      // Simpan file backup ke folder data/backups/
      const backupsDir = path.join(process.cwd(), 'data', 'backups');
      if (!fs.existsSync(backupsDir)) {
        fs.mkdirSync(backupsDir, { recursive: true });
      }

      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const filename = `backup_${guild.id}_${timestamp}.json`;
      const filePath = path.join(backupsDir, filename);

      fs.writeFileSync(filePath, JSON.stringify(backupData, null, 2), 'utf8');
      logger.success(`Backup server "${guild.name}" berhasil disimpan ke: ${filename}`);

      // Hitung total item yang dibackup
      let totalChannelsInBackup = 0;
      backupData.categories.forEach(c => totalChannelsInBackup += c.channels.length);
      totalChannelsInBackup += backupData.standaloneChannels.length;

      const embed = new EmbedBuilder()
        .setColor(SUCCESS_COLOR)
        .setTitle('💾 Backup Struktur Server Berhasil!')
        .setDescription(
          `Snapshot struktur server **${guild.name}** telah berhasil disimpan ke disk lokal bot.\n\n` +
          `**File:** \`${filename}\`\n\n` +
          `**Ringkasan Data Tersimpan:**\n` +
          `• Role: **${backupData.roles.length}** role kustom\n` +
          `• Kategori: **${backupData.categories.length}** kategori\n` +
          `• Channel: **${totalChannelsInBackup}** channel (teks & suara)\n\n` +
          `⚠️ **Keterbatasan Discord API:**\n` +
          `Sesuai ketentuan privasi Discord API, backup ini **HANYA** menyimpan struktur (role, kategori, channel, dan permission).\n` +
          `Backup **TIDAK** mencakup:\n` +
          `• Riwayat pesan (chat history)\n` +
          `• Data pribadi anggota atau transfer kepemilikan server\n` +
          `• File attachment atau file aset emoji custom asli\n\n` +
          `*Gunakan \`/server-restore\` jika ingin memulihkan struktur dari backup ini.*`
        )
        .setFooter({ text: 'Backup tersimpan aman di server lokal bot' })
        .setTimestamp();

      // Catat ke #moderation-logs
      try {
        const { logStaffActivity, LogColors } = require('../services/modLogService');
        await logStaffActivity(guild, {
          executor: interaction.user,
          category: '💾 Backup & Restore',
          action: 'Backup Struktur Server',
          description: 'Snapshot struktur server (role, kategori, channel, permission) berhasil disimpan.',
          color: LogColors.SUCCESS,
          fields: [
            { name: '📄 File', value: `\`${filename}\``, inline: false },
            { name: '🏷️ Role', value: `${backupData.roles.length}`, inline: true },
            { name: '📁 Kategori', value: `${backupData.categories.length}`, inline: true },
            { name: '💬 Channel', value: `${totalChannelsInBackup}`, inline: true }
          ]
        });
      } catch (logErr) {
        logger.debug(`[ModLog] Gagal mencatat backup: ${logErr.message}`);
      }

      await interaction.editReply({ embeds: [embed] });
    } catch (err) {
      logger.error('Gagal membuat backup server:', err);
      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Gagal Membuat Backup')
            .setDescription(`Terjadi kesalahan saat menyimpan snapshot server: \`${err.message}\``)
        ]
      });
    }
  }
};

/**
 * Serialisasi permission overwrites agar dapat disimpan ke JSON
 */
function serializeOverwrites(overwritesCache, rolesMap) {
  const result = [];
  for (const [id, ow] of overwritesCache) {
    const role = rolesMap.get(id);
    result.push({
      id: id,
      targetName: role ? role.name : (id === rolesMap.first()?.guild.id ? '@everyone' : 'Unknown'),
      type: ow.type, // 0 = Role, 1 = Member
      allow: ow.allow.bitfield.toString(),
      deny: ow.deny.bitfield.toString()
    });
  }
  return result;
}
