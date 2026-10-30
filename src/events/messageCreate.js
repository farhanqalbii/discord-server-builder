/**
 * Discord Server Builder Bot - MessageCreate Event
 * Menghubungkan setiap pesan baru dengan sistem keamanan tautan berbahaya (Link Guard).
 */

const { Events } = require('discord.js');
const { handleMessageCreate } = require('../services/linkGuardService');
const logger = require('../utils/logger');

module.exports = {
  name: Events.MessageCreate,
  once: false,
  async execute(message) {
    try {
      await handleMessageCreate(message);
    } catch (err) {
      logger.error('[MessageCreate] Error saat memproses Link Guard:', err);
    }
  }
};
