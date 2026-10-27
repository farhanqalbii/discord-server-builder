/**
 * Discord Server Builder Bot - GuildMemberRemove Event
 * Mengirim pesan goodbye otomatis dan memicu pembaruan statistik ketika member keluar.
 */

const { Events } = require('discord.js');
const { queueStatsUpdate } = require('../services/statsService');
const { sendGoodbyeMessage } = require('../services/welcomeService');
const logger = require('../utils/logger');

module.exports = {
  name: Events.GuildMemberRemove,
  async execute(member) {
    if (!member || !member.guild) return;
    const isBot = member.user && member.user.bot;
    logger.info(`Member keluar dari "${member.guild.name}": ${member.user?.tag || member.id} (${isBot ? 'Bot' : 'Manusia'})`);

    // 1. Kirim pesan perpisahan ke channel goodbye
    try {
      await sendGoodbyeMessage(member);
    } catch (goodbyeErr) {
      logger.error('Error saat mengirim pesan goodbye:', goodbyeErr.message);
    }

    // 2. Perbarui channel statistik server
    queueStatsUpdate(member.guild, 10000);
  }
};
