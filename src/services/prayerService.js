/**
 * Discord Server Builder Bot - Prayer Service
 * Mengelola channel khusus, pembuatan dan pembaruan embed jadwal harian,
 * pengiriman pengingat waktu sholat, serta utilitas timezone lokal.
 */

const {
  ChannelType,
  PermissionFlagsBits,
  EmbedBuilder,
  Colors
} = require('discord.js');
const { normalizeName, findCategoryMatch } = require('../builders/matchingUtils');
const {
  getPrayerTimesForDate,
  getNextPrayer,
  formatRemainingTime,
  getRegionById
} = require('./prayerApiService');
const {
  saveGuildPrayerConfig,
  recordPrayerSent,
  isPrayerSentToday
} = require('./prayerConfig');
const logger = require('../utils/logger');

const PRAYER_CHANNEL_NAME = '🕌・jadwal-sholat';
const PRAYER_EMBED_COLOR = 0x1ABC9C; // Toska elegan Islami

// Konten pesan pengingat untuk lima waktu sholat
const PRAYER_REMINDER_MESSAGES = {
  subuh: {
    name: 'Subuh',
    icon: '🌅',
    quote: '*Ash-shalatu khairum minan naum.* Mari bangun dan awali hari dengan menunaikan sholat Subuh. Semoga hari ini penuh berkah dan kemudahan dari Allah SWT. 🤍'
  },
  dzuhur: {
    name: 'Dzuhur',
    icon: '☀️',
    quote: 'Yuk, luangkan waktu sejenak di tengah kesibukan untuk menunaikan sholat Dzuhur. Semoga segala aktivitas dan rezeki kita hari ini diberkahi Allah SWT. 🤍'
  },
  ashar: {
    name: 'Ashar',
    icon: '⛅',
    quote: 'Saatnya beristirahat sejenak untuk menunaikan sholat Ashar. Semoga setiap langkah dan ikhtiar kita selalu dalam lindungan dan ridho Allah SWT. 🤍'
  },
  maghrib: {
    name: 'Maghrib',
    icon: '🌇',
    quote: 'Alhamdulillah, waktu Maghrib telah tiba. Mari segera tunaikan sholat Maghrib. Selamat berbuka bagi yang sedang menjalankan ibadah puasa. 🤍'
  },
  isya: {
    name: 'Isya',
    icon: '🌙',
    quote: 'Mari lengkapi hari ini dengan menunaikan sholat Isya. Semoga istirahat malam kita tenang, dijauhkan dari marabahaya, dan bernilai ibadah di sisi-Nya. 🤍'
  }
};

/**
 * Mengambil bagian tanggal dan jam dalam timezone tertentu
 * @param {Date} [date]
 * @param {string} [timeZone]
 * @returns {{ isoDate: string, year: number, month: number, day: number, timeStr: string, hour: number, minute: number, second: number }}
 */
function getLocalDateParts(date = new Date(), timeZone = 'Asia/Jakarta') {
  const safeTz = timeZone || 'Asia/Jakarta';
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: safeTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
    const parts = formatter.format(date).split(', ');
    const [year, month, day] = parts[0].split('-');
    const [hour, minute, second] = parts[1].split(':');

    // Ambil nama hari dalam bahasa Inggris untuk deteksi hari Jumat
    const dayFormatter = new Intl.DateTimeFormat('en-US', {
      timeZone: safeTz,
      weekday: 'long'
    });
    const dayName = dayFormatter.format(date);
    const isFriday = dayName.toLowerCase() === 'friday';

    return {
      isoDate: parts[0],
      year: parseInt(year, 10),
      month: parseInt(month, 10),
      day: parseInt(day, 10),
      timeStr: `${hour}:${minute}`,
      hour: parseInt(hour, 10),
      minute: parseInt(minute, 10),
      second: parseInt(second, 10),
      dayName,
      isFriday
    };
  } catch (err) {
    // Fallback jika timezone string tidak valid
    logger.warn(`Timezone "${timeZone}" tidak valid, menggunakan Asia/Jakarta:`, err.message);
    return getLocalDateParts(date, 'Asia/Jakarta');
  }
}

/**
 * Format tanggal Indonesia lengkap (e.g. "Selasa, 27 Oktober 2026")
 * @param {Date} [date]
 * @param {string} [timeZone]
 * @returns {string}
 */
function formatIndonesianDate(date = new Date(), timeZone = 'Asia/Jakarta') {
  const safeTz = timeZone || 'Asia/Jakarta';
  try {
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: safeTz,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    }).format(date);
  } catch (e) {
    return date.toDateString();
  }
}

/**
 * Mencari channel jadwal sholat existing di guild
 * @param {import('discord.js').Guild} guild
 * @param {string} [knownChannelId]
 * @returns {import('discord.js').TextChannel|null}
 */
function resolvePrayerChannel(guild, knownChannelId = null) {
  if (!guild || !guild.channels || !guild.channels.cache) return null;

  // 1. Prioritaskan channel ID yang tersimpan di konfigurasi
  if (knownChannelId) {
    const ch = guild.channels.cache.get(knownChannelId);
    if (ch && ch.type === ChannelType.GuildText) return ch;
  }

  const channels = [];
  for (const [, ch] of guild.channels.cache) {
    if (ch && ch.type === ChannelType.GuildText) {
      channels.push(ch);
    }
  }

  // 2. Exact match
  const exact = channels.find(c => c.name.toLowerCase() === PRAYER_CHANNEL_NAME.toLowerCase());
  if (exact) return exact;

  // 3. Normalized match
  const targetNorm = normalizeName(PRAYER_CHANNEL_NAME);
  const norm = channels.find(c => {
    const cNorm = normalizeName(c.name);
    return cNorm === targetNorm || cNorm === 'jadwalsholat' || cNorm.includes('jadwalsholat');
  });

  return norm || null;
}

/**
 * Menemukan kategori yang sesuai untuk menempatkan channel jadwal sholat (prioritas: INFORMATION)
 * @param {import('discord.js').Guild} guild
 * @returns {import('discord.js').CategoryChannel|null}
 */
function resolveParentCategory(guild) {
  if (!guild || !guild.channels || !guild.channels.cache) return null;
  const match = findCategoryMatch(guild.channels.cache, { name: '📌 INFORMATION' });
  if (match.match) return match.match;

  const matchAlt = findCategoryMatch(guild.channels.cache, { name: 'INFORMATION' });
  if (matchAlt.match) return matchAlt.match;

  // Jika tidak ada INFORMATION, cari kategori info/pengumuman
  for (const [, ch] of guild.channels.cache) {
    if (ch && ch.type === ChannelType.GuildCategory && ch.name) {
      const norm = normalizeName(ch.name);
      if (norm.includes('information') || norm.includes('info') || norm.includes('announcement')) {
        return ch;
      }
    }
  }

  return null;
}

/**
 * Membuat channel teks 🕌・jadwal-sholat dengan permission yang tepat
 * @param {import('discord.js').Guild} guild
 * @param {object} [options]
 * @param {string} [options.reason]
 * @returns {Promise<import('discord.js').TextChannel>}
 */
async function createPrayerChannel(guild, options = {}) {
  const existing = resolvePrayerChannel(guild);
  if (existing) return existing;

  const parentCat = resolveParentCategory(guild);
  const everyoneRole = guild.roles.everyone;
  const botMember = guild.members.me;

  const permissionOverwrites = [
    {
      id: everyoneRole.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AddReactions
      ],
      deny: [
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.CreatePublicThreads,
        PermissionFlagsBits.CreatePrivateThreads,
        PermissionFlagsBits.SendMessagesInThreads
      ]
    }
  ];

  if (botMember) {
    permissionOverwrites.push({
      id: botMember.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.ManageMessages
      ]
    });
  }

  const channel = await guild.channels.create({
    name: PRAYER_CHANNEL_NAME,
    type: ChannelType.GuildText,
    topic: 'Jadwal sholat resmi dan pengingat waktu sholat otomatis Kemenag RI.',
    parent: parentCat ? parentCat.id : null,
    permissionOverwrites,
    reason: options.reason || 'Server Builder: Pembuatan channel khusus pengingat sholat'
  });

  logger.success(`Channel ${channel.name} (ID: ${channel.id}) berhasil dibuat di server "${guild.name}"`);
  return channel;
}

/**
 * Membangun Discord Embed untuk jadwal sholat harian
 * @param {object} scheduleData - Hasil dari getPrayerTimesForDate
 * @param {object} localParts - Hasil dari getLocalDateParts
 * @returns {EmbedBuilder}
 */
function buildDailyScheduleEmbed(scheduleData, localParts) {
  const dateFormatted = formatIndonesianDate(new Date(), scheduleData.timezone);
  const next = getNextPrayer(scheduleData, localParts.timeStr);

  let nextPrayerText = '-';
  if (next) {
    const countdown = formatRemainingTime(next.minutesRemaining);
    if (next.isTomorrow) {
      nextPrayerText = `**${next.name}** besok pukul **${next.time}** WIB (${countdown} lagi)`.replace('WIB', scheduleData.tzAbbr);
    } else {
      nextPrayerText = `**${next.name}** pukul **${next.time}** ${scheduleData.tzAbbr} (dalam **${countdown}**)`;
    }
  }

  const embed = new EmbedBuilder()
    .setColor(PRAYER_EMBED_COLOR)
    .setTitle(`🕌 Jadwal Sholat Harian — ${scheduleData.regionName}`)
    .setDescription(
      `📍 **Wilayah:** ${scheduleData.regionName}, ${scheduleData.province}\n` +
      `📅 **Hari & Tanggal:** ${dateFormatted}\n` +
      `🕒 **Zona Waktu:** ${scheduleData.tzAbbr} (UTC+${scheduleData.utcOffset})\n` +
      `⏳ **Waktu Sholat Berikutnya:** ${nextPrayerText}\n` +
      '───────────────────────────'
    )
    .addFields(
      {
        name: '🌅 Subuh',
        value: `\`\`\`${scheduleData.subuh} ${scheduleData.tzAbbr}\`\`\``,
        inline: true
      },
      {
        name: '☀️ Dzuhur',
        value: `\`\`\`${scheduleData.dzuhur} ${scheduleData.tzAbbr}\`\`\``,
        inline: true
      },
      {
        name: '⛅ Ashar',
        value: `\`\`\`${scheduleData.ashar} ${scheduleData.tzAbbr}\`\`\``,
        inline: true
      },
      {
        name: '🌇 Maghrib',
        value: `\`\`\`${scheduleData.maghrib} ${scheduleData.tzAbbr}\`\`\``,
        inline: true
      },
      {
        name: '🌙 Isya',
        value: `\`\`\`${scheduleData.isya} ${scheduleData.tzAbbr}\`\`\``,
        inline: true
      }
    );

  // Tambahkan Imsak & Dhuha sebagai info pelengkap jika tersedia
  const extras = [];
  if (scheduleData.imsak) extras.push(`Imsak: \`${scheduleData.imsak}\``);
  if (scheduleData.terbit) extras.push(`Terbit: \`${scheduleData.terbit}\``);
  if (scheduleData.dhuha) extras.push(`Dhuha: \`${scheduleData.dhuha}\``);

  if (extras.length > 0) {
    embed.addFields({
      name: '✨ Waktu Tambahan',
      value: extras.join('  •  '),
      inline: false
    });
  }

  let footerText = `Sumber: ${scheduleData.authority || 'Kemenag RI'} • Sajadah Open Data`;
  if (scheduleData.isFromStaleCache) {
    footerText += ' • (Menggunakan data cache terakhir)';
  }

  embed.setFooter({
    text: footerText
  });
  embed.setTimestamp();

  return embed;
}

/**
 * Menerbitkan atau memperbarui pesan embed jadwal sholat di channel khusus.
 * Jika pesan lama masih ada, pesan tersebut diedit (tidak membuat pesan baru).
 * Jika pesan dihapus atau belum ada, baru mengirim pesan baru.
 * @param {import('discord.js').Guild} guild
 * @param {object} config
 * @returns {Promise<{ success: boolean, messageId: string, updated: boolean }>}
 */
async function publishOrUpdateScheduleMessage(guild, config) {
  if (!guild || !config || !config.channelId || !config.regionId) {
    return { success: false, reason: 'Konfigurasi tidak lengkap (missing guild, channelId, atau regionId).' };
  }

  // Cari channel
  let channel = guild.channels.cache.get(config.channelId);
  if (!channel && typeof guild.channels.fetch === 'function') {
    try {
      channel = await guild.channels.fetch(config.channelId);
    } catch {}
  }

  if (!channel) {
    return { success: false, reason: `Channel jadwal sholat (${config.channelId}) tidak ditemukan di Discord.` };
  }

  const localParts = getLocalDateParts(new Date(), config.timezone);
  const scheduleData = await getPrayerTimesForDate(config.regionId, localParts.isoDate);
  const embed = buildDailyScheduleEmbed(scheduleData, localParts);

  let existingMessage = null;
  if (config.scheduleMessageId) {
    try {
      existingMessage = await channel.messages.fetch(config.scheduleMessageId);
    } catch (e) {
      logger.debug(`Pesan embed lama (ID: ${config.scheduleMessageId}) tidak ditemukan, akan dibuat pesan baru.`);
    }
  }

  if (existingMessage) {
    // Edit pesan yang sudah ada
    await existingMessage.edit({ embeds: [embed] });
    logger.debug(`[PRAYER] Pesan jadwal sholat berhasil diperbarui (edit) di #${channel.name}`);
    saveGuildPrayerConfig(guild.id, {
      scheduleMessageId: existingMessage.id,
      lastScheduledLocalDate: localParts.isoDate,
      lastSuccessfulFetchAt: new Date().toISOString()
    });
    return { success: true, messageId: existingMessage.id, updated: true };
  } else {
    // Kirim pesan baru
    const newMessage = await channel.send({ embeds: [embed] });
    logger.success(`[PRAYER] Pesan jadwal sholat baru berhasil dikirim ke #${channel.name}`);
    saveGuildPrayerConfig(guild.id, {
      scheduleMessageId: newMessage.id,
      lastScheduledLocalDate: localParts.isoDate,
      lastSuccessfulFetchAt: new Date().toISOString()
    });
    return { success: true, messageId: newMessage.id, updated: false };
  }
}

/**
 * Mengirimkan pesan pengingat sholat ke channel yang dikonfigurasi
 * @param {import('discord.js').Guild} guild
 * @param {object} config
 * @param {string} prayerKey - 'subuh' | 'dzuhur' | 'ashar' | 'maghrib' | 'isya'
 * @param {string} prayerTime - e.g. '11:37'
 * @param {string} localIsoDate - e.g. '2026-10-27'
 * @returns {Promise<boolean>}
 */
async function sendPrayerReminder(guild, config, prayerKey, prayerTime, localIsoDate) {
  if (!guild || !config || !config.channelId) return false;
  if (config.enabled === false) return false;

  const prayerMeta = PRAYER_REMINDER_MESSAGES[prayerKey];
  if (!prayerMeta) return false;

  // Verifikasi apakah sudah pernah dikirim hari ini
  if (isPrayerSentToday(guild.id, localIsoDate, prayerKey)) {
    logger.debug(`[PRAYER] Pengingat ${prayerKey} sudah pernah dikirim hari ini (${localIsoDate}) untuk ${guild.name}. Dibatalkan.`);
    return false;
  }

  let channel = guild.channels.cache.get(config.channelId);
  if (!channel && typeof guild.channels.fetch === 'function') {
    try {
      channel = await guild.channels.fetch(config.channelId);
    } catch {}
  }

  if (!channel) {
    logger.warn(`[PRAYER] Gagal mengirim pengingat ${prayerKey}: channel ${config.channelId} tidak ditemukan.`);
    return false;
  }

  const reminderEmbed = new EmbedBuilder()
    .setColor(0xE67E22) // Oranye hangat
    .setTitle(`${prayerMeta.icon} Waktunya Sholat ${prayerMeta.name}`)
    .setDescription(
      `${prayerMeta.quote}\n\n` +
      `📍 **Wilayah:** ${config.regionName || 'Setempat'}\n` +
      `⏰ **Waktu ${prayerMeta.name}:** \`${prayerTime} ${config.timezone ? (config.tzAbbr || 'WIB') : ''}\``
    )
    .setFooter({ text: 'Pengingat Otomatis • Discord Server Builder' })
    .setTimestamp();

  try {
    await channel.send({ embeds: [reminderEmbed] });
    logger.success(`[PRAYER] Pengingat sholat ${prayerMeta.name} (${prayerTime}) berhasil dikirim ke #${channel.name} (${guild.name})`);

    // Catat secara persisten bahwa sholat ini sudah terkirim hari ini
    recordPrayerSent(guild.id, localIsoDate, prayerKey, {
      time: prayerTime,
      regionId: config.regionId,
      channelId: config.channelId
    });

    return true;
  } catch (err) {
    logger.error(`[PRAYER] Gagal mengirim pesan pengingat ke #${channel.name}:`, err.message);
    return false;
  }
}

/**
 * Membangun Discord Embed khusus untuk pengingat persiapan salat Jumat
 * @param {object} config
 * @param {string} dzuhurTime - e.g. '11:45'
 * @param {number} [minutesBefore=30]
 * @returns {EmbedBuilder}
 */
function buildFridayPrayerReminderEmbed(config, dzuhurTime, minutesBefore = 30) {
  const tzLabel = config.tzAbbr || (config.timezone ? config.timezone : 'WIB');

  return new EmbedBuilder()
    .setColor(0x1ABC9C) // Toska Islami yang elegan dan hangat
    .setTitle('🕌 PERSIAPAN SALAT JUMAT')
    .setDescription(
      "Assalamu'alaikum warahmatullahi wabarakatuh.\n\n" +
      'Waktu salat Jumat semakin dekat!\n\n' +
      'Sekarang sudah waktunya mempersiapkan diri, berwudu, mengenakan pakaian terbaik, dan bersiap menuju masjid.\n\n' +
      `⏰ **Waktu Dzuhur:** \`${dzuhurTime} ${tzLabel}\`\n` +
      `🔔 **Pengingat:** ${minutesBefore} menit sebelum waktu Dzuhur\n\n` +
      'Semoga Allah memudahkan ibadah kita hari ini. Aamiin.\n\n' +
      'ℹ️ *Catatan: Waktu Dzuhur merupakan acuan jadwal setempat. Pelaksanaan khutbah atau salat berjamaah dapat mengikuti ketentuan masjid masing-masing.*'
    )
    .setFooter({ text: 'Pengingat Persiapan Salat Jumat • Discord Server Builder' })
    .setTimestamp();
}

/**
 * Mengirimkan pesan pengingat persiapan salat Jumat ke channel yang dikonfigurasi
 * @param {import('discord.js').Guild} guild
 * @param {object} config
 * @param {string} dzuhurTime - e.g. '11:45'
 * @param {string} localIsoDate - e.g. '2026-10-30'
 * @param {number} [minutesBefore=30]
 * @returns {Promise<boolean>}
 */
async function sendFridayPrayerReminder(guild, config, dzuhurTime, localIsoDate, minutesBefore = 30) {
  if (!guild || !config || !config.channelId) return false;
  if (config.enabled === false) return false;
  if (config.fridayReminderEnabled === false) return false;

  // Verifikasi apakah pengingat Jumat sudah pernah dikirim pada tanggal lokal ini
  if (isPrayerSentToday(guild.id, localIsoDate, 'friday_preparation')) {
    logger.debug(`[PRAYER] Pengingat persiapan Jumat sudah pernah dikirim hari ini (${localIsoDate}) untuk ${guild.name}. Dibatalkan.`);
    return false;
  }

  let channel = guild.channels.cache.get(config.channelId);
  if (!channel && typeof guild.channels.fetch === 'function') {
    try {
      channel = await guild.channels.fetch(config.channelId);
    } catch {}
  }

  if (!channel) {
    logger.warn(`[PRAYER] Gagal mengirim pengingat Jumat: channel ${config.channelId} tidak ditemukan di server "${guild.name}".`);
    return false;
  }

  const embed = buildFridayPrayerReminderEmbed(config, dzuhurTime, minutesBefore);

  try {
    await channel.send({ embeds: [embed] });
    logger.success(`[PRAYER] Pengingat persiapan salat Jumat (${minutesBefore}m sebelum Dzuhur ${dzuhurTime}) berhasil dikirim ke #${channel.name} (${guild.name})`);

    // Catat secara persisten bahwa pengingat persiapan Jumat sudah terkirim hari ini
    recordPrayerSent(guild.id, localIsoDate, 'friday_preparation', {
      dzuhurTime,
      minutesBefore,
      regionId: config.regionId,
      channelId: config.channelId
    });

    return true;
  } catch (err) {
    logger.error(`[PRAYER] Gagal mengirim pesan pengingat Jumat ke #${channel.name}:`, err.message);
    return false;
  }
}

module.exports = {
  PRAYER_CHANNEL_NAME,
  PRAYER_EMBED_COLOR,
  PRAYER_REMINDER_MESSAGES,
  getLocalDateParts,
  formatIndonesianDate,
  resolvePrayerChannel,
  resolveParentCategory,
  createPrayerChannel,
  buildDailyScheduleEmbed,
  publishOrUpdateScheduleMessage,
  sendPrayerReminder,
  buildFridayPrayerReminderEmbed,
  sendFridayPrayerReminder
};
