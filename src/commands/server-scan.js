/**
 * Discord Server Builder Bot - /server-scan Command (READ-ONLY)
 * Memindai dan mengaudit seluruh struktur server, kesesuaian template,
 * permission, dan integritas konfigurasi tanpa melakukan mutasi apa pun.
 */

const {
  SlashCommandBuilder,
  EmbedBuilder,
  PermissionFlagsBits
} = require('discord.js');
const { validateUserPermission } = require('../utils/validation');
const { runFullServerAudit, buildAuditReportEmbeds } = require('../services/serverAuditService');
const logger = require('../utils/logger');

const ERROR_COLOR = 0xE74C3C;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('server-scan')
    .setDescription('Audit menyeluruh struktur server secara READ-ONLY sebelum menjalankan Safe Reconcile.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption(option =>
      option
        .setName('template')
        .setDescription('Pilih template yang akan dibandingkan (default: Friends & Hangout)')
        .setRequired(false)
        .addChoices(
          { name: 'Friends & Hangout (Rekomendasi)', value: 'friends' },
          { name: 'Community Server', value: 'community' },
          { name: 'Gaming Community', value: 'gaming' },
          { name: 'Developer Community', value: 'developer' },
          { name: 'Student & Study', value: 'student' },
          { name: 'Creative & Art', value: 'creative' }
        )
    ),

  async execute(interaction) {
    const { guild, member } = interaction;

    // 1. Validasi hak akses Administrator / Server Owner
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

    // 2. Tanggapi dengan status pemrosesan (ephemeral demi privasi administrasi)
    await interaction.deferReply({ ephemeral: true });

    try {
      const templateId = interaction.options.getString('template') || 'friends';
      logger.info(`[COMMAND] /server-scan dijalankan oleh ${interaction.user.tag} di guild "${guild.name}" (ID: ${guild.id})`);

      // 3. Jalankan pemindaian server 100% READ-ONLY
      const auditResult = await runFullServerAudit(guild, templateId);

      // 4. Bangun embed laporan
      const embeds = buildAuditReportEmbeds(auditResult);

      // 5. Kirim laporan ke user
      await interaction.editReply({
        embeds
      });
      logger.success(`[COMMAND] /server-scan selesai untuk "${guild.name}" dalam ${auditResult.durationMs}ms`);
    } catch (err) {
      logger.error('[COMMAND] Terjadi kesalahan saat /server-scan:', err);
      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Gagal Menjalankan Server Scan')
            .setDescription(`Terjadi kesalahan sistem saat memindai server:\n\`\`\`${err.message}\`\`\``)
        ]
      });
    }
  }
};
