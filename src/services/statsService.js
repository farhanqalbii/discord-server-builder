/**
 * Discord Server Builder Bot - Dynamic Statistics Service
 * Mengelola perhitungan akurat data member, pembuatan channel voice statistik,
 * pembaruan dinamis nama channel, dan debouncing/coalescing pemanggilan Discord API.
 */

const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { OVERWRITE_PRESETS, buildChannelOverwrites } = require('../builders/permissions');
const {
  getGuildStatsConfig,
  saveGuildStatsConfig,
  getAllActiveGuildStats
} = require('./statsConfig');
const logger = require('../utils/logger');

// Definisi Tipe dan Prefiks Channel Statistik
const STAT_DEFINITIONS = [
  { key: 'members', prefix: '👥・members-', label: 'Total Members', initial: '👥・members-0' },
  { key: 'humans', prefix: '🧑・humans-', label: 'Humans', initial: '🧑・humans-0' },
  { key: 'bots', prefix: '🤖・bots-', label: 'Bots', initial: '🤖・bots-0' },
  { key: 'inVoice', prefix: '🎙️・in-voice-', label: 'In Voice', initial: '🎙️・in-voice-0' }
];

const STAT_CATEGORY_NAME = '📊 SERVER STATS';

// Map penyimpan timer debounce per Guild ID untuk coalescing pembaruan
const debounceTimers = new Map();

/**
 * Format nama channel statistik berdasarkan tipe dan jumlah
 * @param {string} key 
 * @param {number} count 
 * @returns {string}
 */
function formatChannelName(key, count) {
  const def = STAT_DEFINITIONS.find(d => d.key === key);
  const prefix = def ? def.prefix : `${key}-`;
  const safeCount = typeof count === 'number' && !isNaN(count) ? Math.max(0, count) : 0;
  return `${prefix}${safeCount}`;
}

/**
 * Menghitung statistik aktual server (Total, Humans, Bots, In Voice)
 * @param {import('discord.js').Guild} guild 
 * @returns {Promise<{ totalMembers: number, humans: number, bots: number, inVoice: number, isAccurate: boolean }>}
 */
async function calculateGuildStats(guild) {
  if (!guild) {
    return { totalMembers: 0, humans: 0, bots: 0, inVoice: 0, isAccurate: false };
  }

  let membersCollection = guild.members.cache;
  let isAccurate = true;

  // Coba ambil seluruh anggota via Guild Member Manager
  try {
    membersCollection = await guild.members.fetch({ time: 10000 });
  } catch (err) {
    isAccurate = false;
    logger.warn(`Fetch seluruh member untuk guild "${guild.name}" gagal (${err.message}). Menggunakan member cache dan guild.memberCount.`);
    membersCollection = guild.members.cache;
  }

  // Hitung bot murni berdasarkan flag Discord account user.bot (BUKAN berdasarkan role)
  let botCount = 0;
  let humanCount = 0;

  for (const [id, member] of membersCollection) {
    if (member && member.user && member.user.bot) {
      botCount++;
    } else {
      humanCount++;
    }
  }

  // Pastikan total members konsisten
  let totalMembers = guild.memberCount || membersCollection.size;

  // Jika fetch lengkap berhasil, gunakan hitungan presisi
  if (isAccurate && membersCollection.size > 0) {
    totalMembers = membersCollection.size;
    humanCount = totalMembers - botCount;
  } else {
    // Jika fetch terhalang (misal intent belum aktif), gunakan memberCount dan kurangi bot yang tercache
    if (totalMembers >= botCount) {
      humanCount = totalMembers - botCount;
    } else {
      humanCount = 0;
      totalMembers = botCount;
    }
  }

  // Validasi mutlak: Humans + Bots = Total Members
  totalMembers = humanCount + botCount;

  // Hitung jumlah member manusia yang sedang aktif di voice channel (termasuk stage channel)
  let inVoiceCount = 0;
  if (guild.voiceStates && guild.voiceStates.cache) {
    for (const [id, vs] of guild.voiceStates.cache) {
      // Pastikan member terhubung ke channel dan bukan bot
      if (vs.channelId && vs.member && !vs.member.user.bot) {
        inVoiceCount++;
      }
    }
  }

  return {
    totalMembers,
    humans: humanCount,
    bots: botCount,
    inVoice: inVoiceCount,
    isAccurate
  };
}

/**
 * Setup atau re-attaching channel statistik server secara aman dan non-destruktif
 * @param {import('discord.js').Guild} guild 
 * @returns {Promise<{ success: boolean, category: import('discord.js').CategoryChannel, channels: Record<string, import('discord.js').VoiceChannel>, createdCount: number, reusedCount: number }>}
 */
async function setupStatsChannels(guild) {
  logger.info(`Menyiapkan kategori & channel statistik untuk guild "${guild.name}" (${guild.id})...`);

  const existingChannels = await guild.channels.fetch();
  const existingRoles = await guild.roles.fetch();
  const roleMap = new Map();
  for (const [id, r] of existingRoles) {
    roleMap.set(r.name, id);
  }

  const existingConfig = getGuildStatsConfig(guild.id) || {};
  let categoryId = existingConfig.categoryId;
  let category = categoryId ? existingChannels.get(categoryId) : null;

  let createdCount = 0;
  let reusedCount = 0;

  // 1. Cari atau buat Kategori "📊 SERVER STATS"
  if (!category || category.type !== ChannelType.GuildCategory) {
    // Coba cari kategori yang bernama sama jika ID belum tersimpan
    category = existingChannels.find(
      c => c && c.type === ChannelType.GuildCategory && c.name.toLowerCase().includes('server stats')
    );
  }

  const statsOverwrites = buildChannelOverwrites(
    OVERWRITE_PRESETS.STATS_VOICE,
    guild.roles.everyone.id,
    roleMap
  );

  if (category) {
    categoryId = category.id;
    reusedCount++;
    logger.info(`Kategori statistik "${category.name}" ditemukan. Menggunakan kembali.`);
  } else {
    try {
      category = await guild.channels.create({
        name: STAT_CATEGORY_NAME,
        type: ChannelType.GuildCategory,
        permissionOverwrites: statsOverwrites,
        reason: 'Server Builder: Inisialisasi Kategori Statistik'
      });
      categoryId = category.id;
      createdCount++;
      logger.success(`Kategori statistik "${category.name}" berhasil dibuat.`);
    } catch (err) {
      logger.error('Gagal membuat kategori statistik:', err.message);
      throw err;
    }
  }

  // 2. Cari atau buat 4 Voice Channel Statistik
  const configuredChannels = existingConfig.channels || {};
  const resolvedChannels = {};

  for (const def of STAT_DEFINITIONS) {
    let channelId = configuredChannels[def.key];
    let ch = channelId ? existingChannels.get(channelId) : null;

    // Jika channel belum tersimpan atau tidak ditemukan, cari di dalam kategori berdasarkan prefiks
    if (!ch) {
      ch = existingChannels.find(
        c => c && c.parentId === category.id && c.type === ChannelType.GuildVoice && c.name.startsWith(def.prefix)
      );
    }

    if (ch) {
      resolvedChannels[def.key] = ch;
      reusedCount++;
      logger.info(`Channel statistik [${def.key}] ditemukan (${ch.name}). Menggunakan kembali.`);
    } else {
      try {
        ch = await guild.channels.create({
          name: def.initial,
          type: ChannelType.GuildVoice,
          parent: category.id,
          permissionOverwrites: statsOverwrites,
          reason: `Server Builder: Inisialisasi Channel Statistik ${def.label}`
        });
        resolvedChannels[def.key] = ch;
        createdCount++;
        logger.success(`Channel statistik [${def.key}] dibuat: "${ch.name}"`);
      } catch (err) {
        logger.error(`Gagal membuat channel statistik [${def.key}]:`, err.message);
        throw err;
      }
    }
  }

  // 3. Simpan konfigurasi ke disk lokal secara persisten
  const channelIdsMap = {};
  for (const def of STAT_DEFINITIONS) {
    if (resolvedChannels[def.key]) {
      channelIdsMap[def.key] = resolvedChannels[def.key].id;
    }
  }

  saveGuildStatsConfig(guild.id, {
    enabled: true,
    categoryId: category.id,
    categoryName: category.name,
    channels: channelIdsMap
  });

  // 4. Perbarui nama channel secara langsung dengan data terkini
  const stats = await calculateGuildStats(guild);
  await updateStatsChannels(guild, { force: true, cachedStats: stats });

  return {
    success: true,
    category,
    channels: resolvedChannels,
    createdCount,
    reusedCount
  };
}

/**
 * Memperbarui nama channel statistik dengan data terkini (Memperhatikan rate limit Discord)
 * @param {import('discord.js').Guild} guild 
 * @param {object} options
 * @param {boolean} [options.force=false]
 * @param {object} [options.cachedStats]
 * @returns {Promise<{ updated: string[], skipped: string[], errors: string[], stats: object }>}
 */
async function updateStatsChannels(guild, options = {}) {
  const config = getGuildStatsConfig(guild.id);
  if (!config || config.enabled === false) {
    return { updated: [], skipped: [], errors: ['Statistik server tidak diaktifkan pada server ini.'], stats: null };
  }

  const stats = options.cachedStats || await calculateGuildStats(guild);
  const updated = [];
  const skipped = [];
  const errors = [];

  const channelMap = config.channels || {};

  for (const def of STAT_DEFINITIONS) {
    const channelId = channelMap[def.key];
    if (!channelId) {
      skipped.push(`${def.key}: Channel ID belum terkonfigurasi`);
      continue;
    }

    let ch = guild.channels.cache.get(channelId);
    if (!ch) {
      try {
        ch = await guild.channels.fetch(channelId);
      } catch (err) {
        errors.push(`Gagal menemukan channel ${def.key} (ID: ${channelId}): ${err.message}`);
        continue;
      }
    }

    if (!ch) {
      errors.push(`Channel ${def.key} tidak ditemukan.`);
      continue;
    }

    // Ambil angka yang sesuai
    let count = 0;
    if (def.key === 'members') count = stats.totalMembers;
    else if (def.key === 'humans') count = stats.humans;
    else if (def.key === 'bots') count = stats.bots;
    else if (def.key === 'inVoice') count = stats.inVoice;

    const targetName = formatChannelName(def.key, count);

    // RATE LIMIT PROTECTION: Jika nama sudah sama persis, JANGAN edit!
    if (ch.name === targetName) {
      skipped.push(`${def.key}: Nama channel sudah sesuai (${targetName})`);
      continue;
    }

    try {
      await ch.setName(targetName, 'Pembaruan otomatis statistik server');
      updated.push(`${def.key} ➔ "${targetName}"`);
      logger.info(`Statistik [${guild.name}] ${def.key} diperbarui: "${targetName}"`);
    } catch (err) {
      logger.error(`Gagal memperbarui nama channel ${def.key} menjadi "${targetName}":`, err.message);
      errors.push(`[${def.key}] ${err.message}`);
    }
  }

  // Simpan data terakhir yang berhasil diproses
  saveGuildStatsConfig(guild.id, {
    lastStats: {
      totalMembers: stats.totalMembers,
      humans: stats.humans,
      bots: stats.bots,
      inVoice: stats.inVoice
    },
    lastUpdated: Date.now()
  });

  return { updated, skipped, errors, stats };
}

/**
 * Mendaftarkan pembaruan statistik ke antrean debounce agar banyak event berturut-turut
 * (misal beberapa user join atau voice connect berdekatan) tidak membanjiri Discord API
 * @param {import('discord.js').Guild} guild 
 * @param {number} [delayMs=15000] Delay debounce (default 15 detik)
 */
function queueStatsUpdate(guild, delayMs = 15000) {
  if (!guild) return;

  const config = getGuildStatsConfig(guild.id);
  if (!config || config.enabled === false) return;

  // Bersihkan timer lama jika masih menunggu
  if (debounceTimers.has(guild.id)) {
    clearTimeout(debounceTimers.get(guild.id));
  }

  const timer = setTimeout(async () => {
    debounceTimers.delete(guild.id);
    try {
      await updateStatsChannels(guild);
    } catch (err) {
      logger.error(`Error saat menjalankan queued stats update untuk guild ${guild.name}:`, err.message);
    }
  }, delayMs);

  debounceTimers.set(guild.id, timer);
  logger.debug(`Stats update untuk guild "${guild.name}" dijadwalkan dalam ${delayMs / 1000} detik.`);
}

module.exports = {
  STAT_DEFINITIONS,
  STAT_CATEGORY_NAME,
  formatChannelName,
  calculateGuildStats,
  setupStatsChannels,
  updateStatsChannels,
  queueStatsUpdate
};
