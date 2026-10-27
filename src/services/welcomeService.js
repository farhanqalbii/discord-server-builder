/**
 * Discord Server Builder Bot - Welcome & Goodbye Service
 * Menghasilkan embed welcome dan goodbye yang estetik serta mengirimkannya ke channel yang terkonfigurasi.
 */

const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { resolveWelcomeChannel, resolveGoodbyeChannel } = require('./welcomeConfig');
const logger = require('../utils/logger');

const EMBED_COLOR = 0x5865F2; // Discord Blurple
const GOODBYE_COLOR = 0x7F8C8D; // Muted Slate

// Set untuk mencegah pengiriman pesan berulang pada event yang sama (debounce 30 detik)
const processedWelcome = new Set();
const processedGoodbye = new Set();

// Helper pencari channel yang kompatibel dengan Discord Collection maupun Map standar
function findChannel(cache, predicate) {
  if (!cache) return null;
  if (typeof cache.find === 'function') {
    return cache.find(predicate) || null;
  }
  for (const [id, c] of cache) {
    if (predicate(c)) return c;
  }
  return null;
}

/**
 * Membuat Embed Welcome yang estetik
 * @param {import('discord.js').GuildMember} member 
 * @param {boolean} [isTest=false]
 * @returns {EmbedBuilder}
 */
function createWelcomeEmbed(member, isTest = false) {
  const guild = member.guild;
  const memberCount = guild.memberCount || 'Banyak';

  // Cari channel rules, pilih-role, dan introductions di guild untuk mention yang akurat
  const rulesChannel = findChannel(guild.channels?.cache, c => c && c.isTextBased() && c.name.includes('rules'));
  const roleChannel = findChannel(guild.channels?.cache, c => c && c.isTextBased() && (c.name.includes('pilih-role') || c.name.includes('role')));
  const introChannel = findChannel(guild.channels?.cache, c => c && c.isTextBased() && c.name.includes('introduction'));

  const rulesMention = rulesChannel ? `<#${rulesChannel.id}>` : '`#rules`';
  const roleMention = roleChannel ? `<#${roleChannel.id}>` : '`#pilih-role`';
  const introMention = introChannel ? `<#${introChannel.id}>` : '`#introductions`';

  const userAvatar = member.user?.displayAvatarURL?.({ dynamic: true, size: 256 }) ||
    guild.iconURL?.({ dynamic: true, size: 256 }) || null;

  return new EmbedBuilder()
    .setColor(EMBED_COLOR)
    .setTitle(`👋 Selamat datang di ${guild.name}!`)
    .setThumbnail(userAvatar)
    .setDescription(
      `Halo <@${member.id}>! Senang kamu bergabung bersama kami di **${guild.name}**.\n\n` +
      `**Sebelum mulai ngobrol:**\n` +
      `📜 Baca peraturan di ${rulesMention}.\n` +
      `🎭 Buka ${roleMention} untuk menyelesaikan verifikasi dan mendapatkan akses komunitas.\n` +
      (introChannel ? `🙋 Kenalkan dirimu di ${introMention}.\n\n` : '\n') +
      `👥 Kamu adalah member ke-**${memberCount}** yang bergabung bersama kami.\n\n` +
      `Selamat bersenang-senang bersama kami! 💖` +
      (isTest ? '\n\n*(Ini adalah pesan uji coba sistem /welcome-test)*' : '')
    )
    .setFooter({ text: `${guild.name} • Onboarding & Verification` })
    .setTimestamp();
}

/**
 * Membuat Embed Goodbye yang sopan dan estetik
 * @param {import('discord.js').GuildMember|object} member 
 * @param {boolean} [isTest=false]
 * @returns {EmbedBuilder}
 */
function createGoodbyeEmbed(member, isTest = false) {
  const guild = member.guild;
  const displayName = member.displayName || member.user?.username || 'Member';
  const userAvatar = member.user?.displayAvatarURL?.({ dynamic: true, size: 256 }) ||
    guild.iconURL?.({ dynamic: true, size: 256 }) || null;

  return new EmbedBuilder()
    .setColor(GOODBYE_COLOR)
    .setTitle(`👋 Satu teman telah meninggalkan kita`)
    .setThumbnail(userAvatar)
    .setDescription(
      `Terima kasih, **${displayName}**, sudah pernah menjadi bagian dari **${guild.name}**.\n\n` +
      `Semoga sukses selalu dan semoga bisa bertemu lagi! 💐` +
      (isTest ? '\n\n*(Ini adalah pesan uji coba sistem /welcome-test)*' : '')
    )
    .setFooter({ text: `${guild.name} • Friends & Hangout` })
    .setTimestamp();
}

/**
 * Mengirim pesan welcome ke channel yang terkonfigurasi
 * @param {import('discord.js').GuildMember} member 
 * @returns {Promise<boolean>}
 */
async function sendWelcomeMessage(member) {
  if (!member || !member.guild) return false;

  const eventKey = `${member.guild.id}_${member.id}`;
  if (processedWelcome.has(eventKey)) {
    return false;
  }
  processedWelcome.add(eventKey);
  setTimeout(() => processedWelcome.delete(eventKey), 30000);

  const channel = resolveWelcomeChannel(member.guild);
  if (!channel) {
    logger.warn(`Channel welcome belum dikonfigurasi atau tidak ditemukan pada server "${member.guild.name}". Pesan welcome dilewati.`);
    return false;
  }

  // Cek izin bot pada channel tujuan
  const botMember = member.guild.members.me;
  if (!channel.permissionsFor(botMember).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
    logger.warn(`Bot tidak memiliki izin ViewChannel/SendMessages/EmbedLinks pada channel welcome #${channel.name} di "${member.guild.name}".`);
    return false;
  }

  try {
    const embed = createWelcomeEmbed(member);
    await channel.send({
      content: `Selamat datang <@${member.id}>! 👋`,
      embeds: [embed]
    });
    logger.success(`Pesan welcome terkirim untuk ${member.user?.tag || member.id} di #${channel.name}`);
    return true;
  } catch (err) {
    logger.error(`Gagal mengirim pesan welcome ke #${channel.name}:`, err.message);
    return false;
  }
}

/**
 * Mengirim pesan goodbye ke channel yang terkonfigurasi
 * @param {import('discord.js').GuildMember|object} member 
 * @returns {Promise<boolean>}
 */
async function sendGoodbyeMessage(member) {
  if (!member || !member.guild) return false;

  const eventKey = `${member.guild.id}_${member.id}`;
  if (processedGoodbye.has(eventKey)) {
    return false;
  }
  processedGoodbye.add(eventKey);
  setTimeout(() => processedGoodbye.delete(eventKey), 30000);

  const channel = resolveGoodbyeChannel(member.guild);
  if (!channel) {
    logger.warn(`Channel goodbye belum dikonfigurasi atau tidak ditemukan pada server "${member.guild.name}". Pesan goodbye dilewati.`);
    return false;
  }

  // Cek izin bot pada channel tujuan
  const botMember = member.guild.members.me;
  if (!channel.permissionsFor(botMember).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
    logger.warn(`Bot tidak memiliki izin ViewChannel/SendMessages/EmbedLinks pada channel goodbye #${channel.name} di "${member.guild.name}".`);
    return false;
  }

  try {
    const embed = createGoodbyeEmbed(member);
    const displayName = member.displayName || member.user?.username || 'Member';
    await channel.send({
      content: `Selamat jalan **${displayName}**! 👋`,
      embeds: [embed]
    });
    logger.success(`Pesan goodbye terkirim untuk ${displayName} di #${channel.name}`);
    return true;
  } catch (err) {
    logger.error(`Gagal mengirim pesan goodbye ke #${channel.name}:`, err.message);
    return false;
  }
}

module.exports = {
  createWelcomeEmbed,
  createGoodbyeEmbed,
  sendWelcomeMessage,
  sendGoodbyeMessage
};
