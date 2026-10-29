/**
 * Discord Server Builder Bot - /role-gate-refresh Command
 * Memperbarui pesan panel verifikasi dan pemilihan role di channel onboarding tanpa membuat duplikat.
 */

const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { validateUserPermission } = require('../utils/validation');
const { resolveRoleGateChannel, getRoleGateConfig, saveRoleGateConfig } = require('../services/roleGateConfig');
const { refreshOrPostPanels, publishOrUpdateServerRules, publishOrUpdateRulesAgreement } = require('../services/roleGateService');
const logger = require('../utils/logger');

const SUCCESS_COLOR = 0x2ECC71;
const ERROR_COLOR = 0xE74C3C;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('role-gate-refresh')
    .setDescription('Perbarui atau sinkronkan panel verifikasi dan pemilihan role tanpa membuat duplikat.')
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
    if (!channel) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Channel Onboarding Tidak Ditemukan')
            .setDescription('Channel untuk panel role gate belum ditemukan. Jalankan `/role-gate-setup` terlebih dahulu.')
        ],
        ephemeral: true
      });
    }

    await interaction.deferReply({ ephemeral: true });

    try {
      // Perbarui pesan peraturan di #rules
      const rulesResult = await publishOrUpdateServerRules(guild);
      const rulesChannel = rulesResult?.channel || null;

      // Perbarui panel persetujuan aturan di #rules
      const agreementResult = await publishOrUpdateRulesAgreement(guild, rulesChannel, channel);

      // Perbarui panel pilihan role identitas di #pilih-role & tangani migrasi pesan lama
      const { rolesMessageId, legacyNoticeMessageId } = await refreshOrPostPanels(guild, channel, rulesChannel);

      // Simpan message IDs terbaru ke config persisten dengan safe merge
      const existing = getRoleGateConfig(guild.id) || {};
      const configToSave = {
        ...existing,
        channelId: channel.id,
        rulesMessageId: agreementResult?.messageId || existing.rulesMessageId,
        rulesAgreementMessageId: agreementResult?.messageId,
        rolesMessageId
      };
      if (rulesResult?.messageId) {
        configToSave.rulesContentMessageId = rulesResult.messageId;
      }
      if (rulesResult?.channelId) {
        configToSave.rulesContentChannelId = rulesResult.channelId;
        configToSave.rulesChannelId = rulesResult.channelId;
      }
      if (legacyNoticeMessageId) {
        configToSave.legacyNoticeMessageId = legacyNoticeMessageId;
      }
      saveRoleGateConfig(guild.id, configToSave);

      let rulesInfo = '';
      if (rulesResult?.success) {
        rulesInfo = `• **Embed 10 Peraturan (#rules):** \`${rulesResult.messageId}\` (${rulesResult.updated ? 'Diperbarui' : 'Dipublikasikan'})\n` +
          `• **Panel Persetujuan (#rules):** \`${agreementResult?.messageId}\` (${agreementResult?.updated ? 'Diperbarui' : 'Dipublikasikan'})\n`;
      } else if (rulesResult?.warning) {
        rulesInfo = `• **Channel Peraturan:** ⚠️ ${rulesResult.warning}\n`;
      }

      let onboardingInfo = `• **Channel Onboarding:** <#${channel.id}>\n` +
        `• **Panel Pilihan Role ID (#pilih-role):** \`${rolesMessageId}\`\n`;
      if (legacyNoticeMessageId) {
        onboardingInfo += `• **Pesan Migrasi Lama ID (#pilih-role):** \`${legacyNoticeMessageId}\` (Dikonversi ke petunjuk arah)\n`;
      }

      const embed = new EmbedBuilder()
        .setColor(SUCCESS_COLOR)
        .setTitle('✅ Sistem Role Gate Berhasil Disinkronkan')
        .setDescription(
          `Pesan peraturan dan panel onboarding telah berhasil disinkronkan tanpa membuat duplikat!\n\n` +
          rulesInfo +
          onboardingInfo + '\n' +
          `Tombol persetujuan aturan di #rules dan tombol role identitas (♂️ Male & ♀️ Female) di #pilih-role tetap aktif dan berfungsi normal.`
        )
        .setFooter({ text: 'Sinkronisasi berhasil' })
        .setTimestamp();

      // Catat ke #moderation-logs
      try {
        const { logStaffActivity, LogColors } = require('../services/modLogService');
        await logStaffActivity(guild, {
          executor: interaction.user,
          category: '🎭 Role Gate & Onboarding',
          action: 'Pembaruan Panel Role Gate',
          description: `Panel persetujuan aturan dan panel pemilihan role identitas dimuat ulang tanpa membuat duplikat pesan.`,
          color: LogColors.DEFAULT
        });
      } catch (logErr) {
        logger.debug(`[ModLog] Gagal mencatat role gate refresh: ${logErr.message}`);
      }

      await interaction.editReply({ embeds: [embed] });
      logger.success(`Panel role gate di #${channel.name} berhasil diperbarui di "${guild.name}"`);
    } catch (err) {
      logger.error('Error saat me-refresh panel role gate:', err);
      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(ERROR_COLOR)
            .setTitle('❌ Gagal Memperbarui Panel')
            .setDescription(`Terjadi kesalahan: \`${err.message}\``)
        ]
      });
    }
  }
};
