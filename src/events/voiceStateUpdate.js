/**
 * Discord Server Builder Bot - VoiceStateUpdate Event
 * Memicu pembaruan statistik otomatis ketika ada perubahan status voice (masuk, keluar, pindah room).
 */

const { Events } = require('discord.js');
const { queueStatsUpdate } = require('../services/statsService');

module.exports = {
  name: Events.VoiceStateUpdate,
  execute(oldState, newState) {
    // Hanya picu update jika channel voice berubah (bukan mute/deafen)
    if (oldState.channelId !== newState.channelId) {
      const guild = newState.guild || oldState.guild;
      if (guild) {
        // Debounce 10 detik agar tidak membanjiri Discord API
        queueStatsUpdate(guild, 10000);
      }
    }
  }
};
