/**
 * Discord Server Builder Bot - GuildMemberAdd Event
 * Mengirim pesan welcome otomatis dan memicu pembaruan statistik ketika member baru bergabung.
 */

const { Events } = require('discord.js');
const { queueStatsUpdate } = require('../services/statsService');
const { sendWelcomeMessage } = require('../services/welcomeService');
const logger = require('../utils/logger');

module.exports = {
  name: Events.GuildMemberAdd,
  async execute(member) {
    if (!member || !member.guild) return;
    const isBot = member.user && member.user.bot;
    logger.info(`Member baru bergabung di "${member.guild.name}": ${member.user?.tag || member.id} (${isBot ? 'Bot' : 'Manusia'})`);

    // 1. Kirim pesan selamat datang ke channel welcome
    try {
      await sendWelcomeMessage(member);
    } catch (welcomeErr) {
      logger.error('Error saat mengirim pesan welcome:', welcomeErr.message);
    }

    // 2. Perbarui channel statistik server
    queueStatsUpdate(member.guild, 10000);
  }
};
