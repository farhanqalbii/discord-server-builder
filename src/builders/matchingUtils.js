/**
 * Discord Server Builder Bot - Matching Utilities
 * Utilitas normalisasi nama dan pencocokan cerdas non-destruktif untuk safe reconciliation.
 */

const { ChannelType } = require('discord.js');

/**
 * Normalisasi string nama dengan menghapus emoji, karakter separator dekoratif, spasi, dan mengubah ke lowercase.
 * Contoh:
 * "🎭・pilih-role" -> "pilihrole"
 * "pilih-role"     -> "pilihrole"
 * "📌 INFORMATION" -> "information"
 * "INFORMATION"    -> "information"
 * @param {string} str 
 * @returns {string}
 */
function normalizeName(str) {
  if (!str || typeof str !== 'string') return '';

  return str
    // Hapus emoji Unicode & symbol pictographic
    .replace(/\p{Extended_Pictographic}/ug, '')
    // Hapus variation selector Unicode (misal U+FE0F, U+FE0E)
    .replace(/[\uFE00-\uFE0F]/g, '')
    // Hapus separator dan simbol umum Discord (titik tengah, bullet, dash, underscore, pipe, slash, hash, dll)
    .replace(/[・•\-_|/\\#~*!?:;()[\]{}'"`+=]/g, '')
    // Hapus seluruh spasi dan whitespace
    .replace(/\s+/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Normalisasi khusus channel statistik untuk mengambil kata dasar (members, humans, bots, invoice)
 * @param {string} str 
 * @returns {string}
 */
function normalizeStatKey(str) {
  const norm = normalizeName(str);
  // Buang angka di akhir jika ada (misal members0, members125 -> members)
  return norm.replace(/\d+$/, '');
}

/**
 * Pencocokan role secara aman (exact case-insensitive -> normalized)
 * @param {import('discord.js').Collection<string, import('discord.js').Role>|Map<string, import('discord.js').Role>} rolesCache 
 * @param {object} roleDef 
 * @returns {{ match: import('discord.js').Role|null, isAmbiguous: boolean, candidates: Array<import('discord.js').Role> }}
 */
function findRoleMatch(rolesCache, roleDef) {
  if (!rolesCache || !roleDef || !roleDef.name) {
    return { match: null, isAmbiguous: false, candidates: [] };
  }

  const roleList = [];
  for (const [, role] of rolesCache) {
    if (role && role.name) {
      roleList.push(role);
    }
  }

  // 1. Exact match (case-insensitive)
  const exactMatches = roleList.filter(
    r => r.name.toLowerCase() === roleDef.name.toLowerCase()
  );
  if (exactMatches.length === 1) {
    return { match: exactMatches[0], isAmbiguous: false, candidates: exactMatches };
  }
  if (exactMatches.length > 1) {
    return { match: null, isAmbiguous: true, candidates: exactMatches };
  }

  // 2. Normalized match
  const targetNorm = normalizeName(roleDef.name);
  const normMatches = roleList.filter(
    r => normalizeName(r.name) === targetNorm
  );

  if (normMatches.length === 1) {
    return { match: normMatches[0], isAmbiguous: false, candidates: normMatches };
  }
  if (normMatches.length > 1) {
    return { match: null, isAmbiguous: true, candidates: normMatches };
  }

  // 3. Fallback Alias / Kompatibilitas Role Lama (misal "Male" <-> "wong ireng jembuden")
  const ROLE_ALIASES = {
    male: ['wong ireng jembuden', 'wongirengjembuden'],
    wongirengjembuden: ['male']
  };

  const aliases = ROLE_ALIASES[targetNorm] || [];
  if (aliases.length > 0) {
    const aliasMatches = roleList.filter(r => {
      const rNorm = normalizeName(r.name);
      const rLower = r.name.toLowerCase();
      return aliases.some(alias => rNorm === normalizeName(alias) || rLower === alias.toLowerCase());
    });

    if (aliasMatches.length === 1) {
      return { match: aliasMatches[0], isAmbiguous: false, candidates: aliasMatches, isLegacyAlias: true };
    }
    if (aliasMatches.length > 1) {
      return { match: null, isAmbiguous: true, candidates: aliasMatches };
    }
  }

  return { match: null, isAmbiguous: false, candidates: [] };
}

/**
 * Pencocokan kategori secara aman dan fleksibel
 * @param {import('discord.js').Collection<string, import('discord.js').GuildChannel>|Map<string, import('discord.js').GuildChannel>} channelsCache 
 * @param {object} catDef 
 * @returns {{ match: import('discord.js').CategoryChannel|null, isAmbiguous: boolean, candidates: Array<import('discord.js').CategoryChannel> }}
 */
function findCategoryMatch(channelsCache, catDef) {
  if (!channelsCache || !catDef || !catDef.name) {
    return { match: null, isAmbiguous: false, candidates: [] };
  }

  const categoryList = [];
  for (const [, ch] of channelsCache) {
    if (ch && ch.type === ChannelType.GuildCategory && ch.name) {
      categoryList.push(ch);
    }
  }

  // 1. Exact match
  const exactMatches = categoryList.filter(
    c => c.name.toLowerCase() === catDef.name.toLowerCase()
  );
  if (exactMatches.length === 1) {
    return { match: exactMatches[0], isAmbiguous: false, candidates: exactMatches };
  }
  if (exactMatches.length > 1) {
    return { match: null, isAmbiguous: true, candidates: exactMatches };
  }

  // 2. Normalized match
  const targetNorm = normalizeName(catDef.name);
  const normMatches = categoryList.filter(
    c => normalizeName(c.name) === targetNorm
  );

  if (normMatches.length === 1) {
    return { match: normMatches[0], isAmbiguous: false, candidates: normMatches };
  }
  if (normMatches.length > 1) {
    return { match: null, isAmbiguous: true, candidates: normMatches };
  }

  return { match: null, isAmbiguous: false, candidates: [] };
}

/**
 * Helper untuk memeriksa kecocokan channel statistik berdasarkan isStat
 * @param {import('discord.js').GuildChannel} channel 
 * @param {object} chDef 
 * @returns {boolean}
 */
function isStatChannelCandidate(channel, chDef) {
  if (!chDef.isStat || channel.type !== ChannelType.GuildVoice) {
    return false;
  }
  const normChan = normalizeStatKey(channel.name);
  const normDef = normalizeStatKey(chDef.name);

  // Jika nama dasar sama (misal 'members' === 'members')
  if (normChan === normDef) return true;

  // Atau berdasarkan mapping kata kunci
  const statAliases = {
    members: ['members', 'totalmembers', 'allmembers'],
    humans: ['humans', 'user', 'users', 'member'],
    bots: ['bots', 'bot'],
    inVoice: ['invoice', 'voice', 'inroom', 'activevoice']
  };

  const aliases = statAliases[chDef.isStat] || [chDef.isStat.toLowerCase()];
  return aliases.some(alias => normChan.includes(alias));
}

/**
 * Pencocokan channel dengan urutan prioritas wajib:
 * 1. Exact match di kategori target.
 * 2. Normalized match di kategori target.
 * 3. Jika tidak ditemukan, cari kandidat dengan nama normalized yang sama di kategori lain/root.
 * 4. Jika ditemukan tepat 1 kandidat -> gunakan channel existing tersebut.
 * 5. Jika ditemukan lebih dari 1 kandidat -> tandai sebagai AMBIGUOUS dan JANGAN membuat channel baru.
 * 6. Jika tidak ada kandidat -> baru buat channel baru.
 * 
 * @param {import('discord.js').Collection<string, import('discord.js').GuildChannel>|Map<string, import('discord.js').GuildChannel>} channelsCache 
 * @param {object} chDef 
 * @param {import('discord.js').CategoryChannel|null} targetCategory 
 * @returns {{ match: import('discord.js').GuildChannel|null, location: string, isAmbiguous: boolean, candidates: Array<import('discord.js').GuildChannel> }}
 */
function findChannelMatch(channelsCache, chDef, targetCategory) {
  if (!channelsCache || !chDef || !chDef.name) {
    return { match: null, location: 'none', isAmbiguous: false, candidates: [] };
  }

  const allChannels = [];
  for (const [, ch] of channelsCache) {
    if (ch && ch.type !== ChannelType.GuildCategory && ch.name) {
      allChannels.push(ch);
    }
  }

  const targetCategoryId = targetCategory ? targetCategory.id : null;
  const targetCategoryChannels = targetCategoryId
    ? allChannels.filter(c => c.parentId === targetCategoryId)
    : [];

  const otherCategoryChannels = targetCategoryId
    ? allChannels.filter(c => c.parentId !== targetCategoryId)
    : allChannels;

  // ----------------------------------------------------
  // LANGKAH 1: Exact match di kategori target
  // ----------------------------------------------------
  const exactTargetMatches = targetCategoryChannels.filter(
    c => c.type === chDef.type && c.name.toLowerCase() === chDef.name.toLowerCase()
  );

  if (exactTargetMatches.length === 1) {
    return {
      match: exactTargetMatches[0],
      location: 'target_category_exact',
      isAmbiguous: false,
      candidates: exactTargetMatches
    };
  }
  if (exactTargetMatches.length > 1) {
    return {
      match: null,
      location: 'target_category_exact',
      isAmbiguous: true,
      candidates: exactTargetMatches
    };
  }

  // ----------------------------------------------------
  // LANGKAH 2: Normalized match di kategori target
  // ----------------------------------------------------
  const targetNorm = normalizeName(chDef.name);
  const normTargetMatches = targetCategoryChannels.filter(c => {
    if (c.type !== chDef.type) return false;
    if (chDef.isStat && isStatChannelCandidate(c, chDef)) return true;
    return normalizeName(c.name) === targetNorm;
  });

  if (normTargetMatches.length === 1) {
    return {
      match: normTargetMatches[0],
      location: 'target_category_normalized',
      isAmbiguous: false,
      candidates: normTargetMatches
    };
  }
  if (normTargetMatches.length > 1) {
    return {
      match: null,
      location: 'target_category_normalized',
      isAmbiguous: true,
      candidates: normTargetMatches
    };
  }

  // ----------------------------------------------------
  // LANGKAH 3: Cari kandidat normalized di kategori lain / root
  // ----------------------------------------------------
  const fallbackMatches = otherCategoryChannels.filter(c => {
    if (c.type !== chDef.type) return false;
    if (chDef.isStat && isStatChannelCandidate(c, chDef)) return true;
    return normalizeName(c.name) === targetNorm;
  });

  // LANGKAH 4: Jika ditemukan tepat 1 kandidat -> gunakan channel existing tersebut
  if (fallbackMatches.length === 1) {
    return {
      match: fallbackMatches[0],
      location: 'other_category_or_root',
      isAmbiguous: false,
      candidates: fallbackMatches
    };
  }

  // LANGKAH 5: Jika ditemukan lebih dari 1 kandidat -> tandai sebagai AMBIGUOUS dan JANGAN membuat channel baru
  if (fallbackMatches.length > 1) {
    return {
      match: null,
      location: 'other_category_or_root',
      isAmbiguous: true,
      candidates: fallbackMatches
    };
  }

  // LANGKAH 6: Tidak ada kandidat ditemukan -> siap dibuat baru
  return {
    match: null,
    location: 'none',
    isAmbiguous: false,
    candidates: []
  };
}

module.exports = {
  normalizeName,
  normalizeStatKey,
  findRoleMatch,
  findCategoryMatch,
  findChannelMatch
};
