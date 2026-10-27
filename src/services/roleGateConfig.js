/**
 * Discord Server Builder Bot - Role Gate Configuration Storage
 * Menyimpan konfigurasi onboarding & role gate per server di data/role-gate-config.json.
 */

const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger');

const CONFIG_DIR = path.join(process.cwd(), 'data');
const CONFIG_FILE = path.join(CONFIG_DIR, 'role-gate-config.json');

const LOCK_FILE = path.join(CONFIG_DIR, 'role-gate-config.lock');

function ensureDirExists() {
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
  }
}

function acquireLock() {
  ensureDirExists();
  const start = Date.now();
  while (Date.now() - start < 3000) {
    try {
      const fd = fs.openSync(LOCK_FILE, 'wx');
      fs.closeSync(fd);
      return true;
    } catch (e) {
      try {
        const stats = fs.statSync(LOCK_FILE);
        if (Date.now() - stats.mtimeMs > 5000) {
          fs.unlinkSync(LOCK_FILE);
          continue;
        }
      } catch {}
      const wait = Date.now() + 10;
      while (Date.now() < wait) {}
    }
  }
  return false;
}

function releaseLock() {
  try {
    if (fs.existsSync(LOCK_FILE)) {
      fs.unlinkSync(LOCK_FILE);
    }
  } catch {}
}

function loadAllRoleGateConfigs() {
  ensureDirExists();
  if (!fs.existsSync(CONFIG_FILE)) {
    return {};
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
      if (!raw || raw.trim() === '') return {};
      return JSON.parse(raw);
    } catch (err) {
      if (attempt === 4) {
        logger.error('Gagal membaca data/role-gate-config.json:', err.message);
        return {};
      }
      const waitTill = Date.now() + 15;
      while (Date.now() < waitTill) {}
    }
  }
  return {};
}

function saveAllRoleGateConfigs(configs) {
  ensureDirExists();
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(configs, null, 2), 'utf8');
  } catch (err) {
    logger.error('Gagal menulis data/role-gate-config.json:', err.message);
  }
}

function getRoleGateConfig(guildId) {
  if (!guildId) return null;
  acquireLock();
  try {
    const configs = loadAllRoleGateConfigs();
    return configs[guildId] || null;
  } finally {
    releaseLock();
  }
}

function saveRoleGateConfig(guildId, newConfig) {
  if (!guildId) throw new Error('guildId diperlukan untuk menyimpan konfigurasi role-gate.');
  acquireLock();
  try {
    const configs = loadAllRoleGateConfigs();
    const existing = configs[guildId] || {};

    configs[guildId] = {
      ...existing,
      ...newConfig,
      guildId,
      updatedAt: new Date().toISOString()
    };

    saveAllRoleGateConfigs(configs);
    return configs[guildId];
  } finally {
    releaseLock();
  }
}

function deleteRoleGateConfig(guildId) {
  if (!guildId) return false;
  acquireLock();
  try {
    const configs = loadAllRoleGateConfigs();
    if (configs[guildId]) {
      delete configs[guildId];
      saveAllRoleGateConfigs(configs);
      return true;
    }
    return false;
  } finally {
    releaseLock();
  }
}

// Helper pencari dalam cache (kompatibel Map dan Collection)
function findInCache(cache, predicate) {
  if (!cache) return null;
  if (typeof cache.find === 'function') {
    return cache.find(predicate) || null;
  }
  for (const [id, item] of cache) {
    if (predicate(item)) return item;
  }
  return null;
}

/**
 * Mencari channel Role Gate yang valid (pilih-role)
 * @param {import('discord.js').Guild} guild 
 * @returns {import('discord.js').TextChannel|null}
 */
function resolveRoleGateChannel(guild) {
  if (!guild || !guild.channels || !guild.channels.cache) return null;
  const config = getRoleGateConfig(guild.id);

  if (config && config.channelId) {
    const ch = guild.channels.cache.get(config.channelId);
    if (ch && (typeof ch.isTextBased === 'function' ? ch.isTextBased() : true)) return ch;
  }

  return findInCache(
    guild.channels.cache,
    c => c && (typeof c.isTextBased === 'function' ? c.isTextBased() : true) && c.name && (c.name.includes('pilih-role') || c.name.includes('role'))
  );

}

/**
 * Mencari role verifikasi akses Member
 * @param {import('discord.js').Guild} guild 
 * @returns {import('discord.js').Role|null}
 */
function resolveMemberRole(guild) {
  if (!guild || !guild.roles || !guild.roles.cache) return null;
  const config = getRoleGateConfig(guild.id);

  if (config && config.memberRoleId) {
    const role = guild.roles.cache.get(config.memberRoleId);
    if (role) return role;
  }

  return findInCache(
    guild.roles.cache,
    r => r && r.name.toLowerCase() === 'member'
  );
}

/**
 * Mencari dua role pilihan eksklusif: "Male" (kompatibel "wong ireng jembuden") dan "Female"
 * @param {import('discord.js').Guild} guild 
 * @returns {{ maleRole: import('discord.js').Role|null, femaleRole: import('discord.js').Role|null, wongIrengRole: import('discord.js').Role|null }}
 */
function resolveChoiceRoles(guild) {
  if (!guild || !guild.roles || !guild.roles.cache) {
    return { maleRole: null, femaleRole: null, wongIrengRole: null };
  }
  const config = getRoleGateConfig(guild.id);

  let maleRole = null;
  let femaleRole = null;

  if (config && config.choiceRoleIds) {
    // Cari key 'male' atau key legacy 'wong_ireng'
    const maleId = config.choiceRoleIds.male || config.choiceRoleIds.wong_ireng;
    if (maleId) {
      maleRole = guild.roles.cache.get(maleId) || null;
    }
    if (config.choiceRoleIds.female) {
      femaleRole = guild.roles.cache.get(config.choiceRoleIds.female) || null;
    }
  }

  // Fallback ke cache Discord: cari role "Male" terlebih dahulu, jika belum ada cari legacy "wong ireng jembuden"
  if (!maleRole) {
    maleRole = findInCache(guild.roles.cache, r => r && r.name.toLowerCase() === 'male') ||
               findInCache(guild.roles.cache, r => r && r.name.toLowerCase() === 'wong ireng jembuden');
  }

  if (!femaleRole) {
    femaleRole = findInCache(guild.roles.cache, r => r && r.name.toLowerCase() === 'female');
  }

  return {
    maleRole,
    femaleRole,
    // Alias wongIrengRole tetap disediakan agar kode & test lama tetap kompatibel
    wongIrengRole: maleRole
  };
}

/**
 * Mencari channel peraturan (rules) di server
 * @param {import('discord.js').Guild} guild 
 * @returns {import('discord.js').TextChannel|null}
 */
function resolveRulesChannel(guild) {
  if (!guild || !guild.channels || !guild.channels.cache) return null;
  const config = getRoleGateConfig(guild.id);

  if (config) {
    const channelId = config.rulesChannelId || config.rulesContentChannelId;
    if (channelId) {
      const ch = guild.channels.cache.get(channelId);
      if (ch && (typeof ch.isTextBased === 'function' ? ch.isTextBased() : true)) {
        return ch;
      }
    }
  }

  return findInCache(
    guild.channels.cache,
    c => c && (typeof c.isTextBased === 'function' ? c.isTextBased() : true) && c.name && c.name.includes('rules')
  );
}

module.exports = {
  CONFIG_FILE,
  loadAllRoleGateConfigs,
  saveAllRoleGateConfigs,
  getRoleGateConfig,
  saveRoleGateConfig,
  deleteRoleGateConfig,
  resolveRoleGateChannel,
  resolveMemberRole,
  resolveChoiceRoles,
  resolveRulesChannel
};

