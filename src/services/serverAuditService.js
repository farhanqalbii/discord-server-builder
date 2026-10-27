/**
 * Discord Server Builder Bot - Full Server Audit Service (READ-ONLY)
 * Memindai seluruh struktur server, mengevaluasi peran, kategori, channel, izin,
 * konfigurasi internal, dan membandingkannya dengan template Friends & Hangout.
 *
 * JAMINAN MUTLAK:
 * Layanan ini 100% READ-ONLY. SAMA SEKALI TIDAK MELAKUKAN mutasi data, pembuatan,
 * penghapusan, pemindahan, maupun pengubahan konfigurasi/permission.
 */

const { ChannelType, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const { getTemplate } = require('../builders/templates');
const {
  normalizeName,
  findRoleMatch,
  findCategoryMatch,
  findChannelMatch
} = require('../builders/matchingUtils');
const { getGuildStatsConfig } = require('./statsConfig');
const { getRoleGateConfig } = require('./roleGateConfig');
const { getWelcomeConfig } = require('./welcomeConfig');
const logger = require('../utils/logger');

const EMBED_COLOR = 0x5865F2; // Discord Blurple
const SUCCESS_COLOR = 0x2ECC71; // Emerald Green
const WARNING_COLOR = 0xF1C40F; // Gold
const ERROR_COLOR = 0xE74C3C;   // Red

/**
 * Menjalankan audit menyeluruh server Discord secara READ-ONLY
 * @param {import('discord.js').Guild} guild 
 * @param {string} [templateId='friends'] 
 * @returns {Promise<object>}
 */
async function runFullServerAudit(guild, templateId = 'friends') {
  if (!guild || !guild.id) {
    throw new Error('Objek guild yang valid diperlukan untuk menjalankan server audit.');
  }

  const startTime = Date.now();
  logger.info(`[SERVER AUDIT] Memulai pemindaian read-only untuk server "${guild.name}" (ID: ${guild.id})...`);

  // =========================================================================
  // TAHAP 1: PENGAMBILAN DATA (FETCHING RESILIEN & FAULT-TOLERANT)
  // =========================================================================
  const scanScope = {
    rolesStatus: 'OK',
    channelsStatus: 'OK',
    membersStatus: 'OK',
    emojisStatus: 'OK',
    stickersStatus: 'OK'
  };

  // 1. Roles fetch
  let rolesMap = new Map();
  try {
    rolesMap = await guild.roles.fetch();
  } catch (err) {
    logger.warn(`[SERVER AUDIT] roles.fetch gagal (${err.message}). Menggunakan roles.cache.`);
    rolesMap = guild.roles.cache || new Map();
    scanScope.rolesStatus = 'PARTIAL_CACHE';
  }

  // 2. Channels fetch
  let channelsMap = new Map();
  try {
    channelsMap = await guild.channels.fetch();
  } catch (err) {
    logger.warn(`[SERVER AUDIT] channels.fetch gagal (${err.message}). Menggunakan channels.cache.`);
    channelsMap = guild.channels.cache || new Map();
    scanScope.channelsStatus = 'PARTIAL_CACHE';
  }

  // 3. Members fetch (dengan timeout safety)
  let membersMap = new Map();
  const totalMembers = typeof guild.memberCount === 'number' ? guild.memberCount : 0;
  let humansCount = 0;
  let botsCount = 0;
  let isMemberAccurate = false;

  try {
    // Timeout 10 detik agar tidak hang pada server besar
    const fetchedMembers = await guild.members.fetch({ time: 10000 });
    membersMap = fetchedMembers;
    isMemberAccurate = true;
    for (const [, m] of membersMap) {
      if (m && m.user && m.user.bot) {
        botsCount++;
      } else {
        humansCount++;
      }
    }
  } catch (err) {
    logger.warn(`[SERVER AUDIT] members.fetch gagal/timeout (${err.message}). Menggunakan member cache.`);
    scanScope.membersStatus = 'PARTIAL';
    membersMap = guild.members.cache || new Map();
    if (membersMap.size > 0) {
      for (const [, m] of membersMap) {
        if (m && m.user && m.user.bot) {
          botsCount++;
        }
      }
      humansCount = Math.max(0, totalMembers - botsCount);
    } else {
      humansCount = 'Tidak dapat dipastikan (Partial)';
      botsCount = 'Tidak dapat dipastikan (Partial)';
    }
  }

  // Hitung member di voice
  let inVoiceCount = 0;
  if (guild.voiceStates && guild.voiceStates.cache) {
    for (const [, vs] of guild.voiceStates.cache) {
      if (vs && vs.channelId && (!vs.member || !vs.member.user || !vs.member.user.bot)) {
        inVoiceCount++;
      }
    }
  }

  // 4. Emojis fetch
  let emojisMap = new Map();
  let staticEmojisCount = 0;
  let animatedEmojisCount = 0;
  try {
    if (guild.emojis && typeof guild.emojis.fetch === 'function') {
      emojisMap = await guild.emojis.fetch();
    } else if (guild.emojis && guild.emojis.cache) {
      emojisMap = guild.emojis.cache;
      scanScope.emojisStatus = 'PARTIAL_CACHE';
    }
    for (const [, emo] of emojisMap) {
      if (emo && emo.animated) animatedEmojisCount++;
      else staticEmojisCount++;
    }
  } catch (err) {
    logger.warn(`[SERVER AUDIT] emojis.fetch gagal (${err.message}).`);
    scanScope.emojisStatus = 'UNAVAILABLE';
  }

  // 5. Stickers fetch
  let stickersMap = new Map();
  try {
    if (guild.stickers && typeof guild.stickers.fetch === 'function') {
      stickersMap = await guild.stickers.fetch();
    } else if (guild.stickers && guild.stickers.cache) {
      stickersMap = guild.stickers.cache;
      scanScope.stickersStatus = 'PARTIAL_CACHE';
    }
  } catch (err) {
    logger.warn(`[SERVER AUDIT] stickers.fetch gagal (${err.message}).`);
    scanScope.stickersStatus = 'UNAVAILABLE';
  }

  // =========================================================================
  // TAHAP 2: AUDIT PENGATURAN DISCORD SERVER
  // =========================================================================
  const serverSettings = {
    name: guild.name,
    id: guild.id,
    ownerId: guild.ownerId,
    createdTimestamp: guild.createdTimestamp,
    iconURL: typeof guild.iconURL === 'function' ? guild.iconURL({ dynamic: true, size: 256 }) : null,
    systemChannelId: guild.systemChannelId || null,
    rulesChannelId: guild.rulesChannelId || null,
    publicUpdatesChannelId: guild.publicUpdatesChannelId || null,
    safetyAlertsChannelId: guild.safetyAlertsChannelId || null,
    afkChannelId: guild.afkChannelId || null,
    afkTimeout: typeof guild.afkTimeout === 'number' ? guild.afkTimeout : null,
    verificationLevel: guild.verificationLevel,
    explicitContentFilter: guild.explicitContentFilter,
    defaultMessageNotifications: guild.defaultMessageNotifications,
    mfaLevel: guild.mfaLevel,
    premiumTier: guild.premiumTier,
    premiumSubscriptionCount: guild.premiumSubscriptionCount || 0,
    features: Array.isArray(guild.features) ? [...guild.features] : [],
    vanityURLCode: guild.vanityURLCode || null,
    preferredLocale: guild.preferredLocale || 'id'
  };

  // =========================================================================
  // TAHAP 3: AUDIT ROLE & HIERARKI BOT
  // =========================================================================
  const allRolesList = [];
  for (const [, role] of rolesMap) {
    if (role && role.name) {
      allRolesList.push(role);
    }
  }
  allRolesList.sort((a, b) => (b.position || 0) - (a.position || 0));

  const botMember = guild.members && guild.members.me ? guild.members.me : null;
  const botHighestRole = botMember ? botMember.roles.highest : null;

  const botPermissions = {
    hasAdministrator: botMember ? botMember.permissions.has(PermissionFlagsBits.Administrator) : false,
    hasManageRoles: botMember ? botMember.permissions.has(PermissionFlagsBits.ManageRoles) : false,
    hasManageChannels: botMember ? botMember.permissions.has(PermissionFlagsBits.ManageChannels) : false,
    hasViewChannel: botMember ? botMember.permissions.has(PermissionFlagsBits.ViewChannel) : false,
    hasSendMessages: botMember ? botMember.permissions.has(PermissionFlagsBits.SendMessages) : false,
    hasEmbedLinks: botMember ? botMember.permissions.has(PermissionFlagsBits.EmbedLinks) : false,
    missing: []
  };

  const requiredFlags = [
    { flag: PermissionFlagsBits.ViewChannel, name: 'ViewChannel' },
    { flag: PermissionFlagsBits.SendMessages, name: 'SendMessages' },
    { flag: PermissionFlagsBits.EmbedLinks, name: 'EmbedLinks' },
    { flag: PermissionFlagsBits.ManageChannels, name: 'ManageChannels' },
    { flag: PermissionFlagsBits.ManageRoles, name: 'ManageRoles' }
  ];

  if (!botPermissions.hasAdministrator && botMember) {
    for (const req of requiredFlags) {
      if (!botMember.permissions.has(req.flag)) {
        botPermissions.missing.push(req.name);
      }
    }
  }

  // Muat definisi template resmi
  const template = getTemplate(templateId) || getTemplate('friends');
  const templateRoles = template.roles || [];

  const matchedRoles = [];
  const missingRoles = [];
  const ambiguousRoles = [];
  const roleMatchMap = new Map();

  for (const tRole of templateRoles) {
    const matchRes = findRoleMatch(rolesMap, tRole);
    if (matchRes.isAmbiguous) {
      ambiguousRoles.push({
        target: tRole.name,
        candidates: matchRes.candidates.map(r => r.name)
      });
    } else if (matchRes.match) {
      matchedRoles.push({
        target: tRole.name,
        matchedRole: matchRes.match
      });
      roleMatchMap.set(tRole.name, matchRes.match.id);
    } else {
      missingRoles.push(tRole.name);
    }
  }

  // Role kustom (yang ada di server tetapi bukan bagian template, bukan @everyone, dan bukan role bot managed)
  const customRoles = allRolesList.filter(role => {
    if (role.name === '@everyone' || role.managed) return false;
    const isMatched = matchedRoles.some(m => m.matchedRole.id === role.id);
    return !isMatched;
  });

  // Periksa hierarki bot terhadap role kunci
  const hierarchyIssues = [];
  if (botHighestRole) {
    const keyRolesToCheck = ['Member', 'Male', 'Female', 'wong ireng jembuden', 'female'];
    for (const keyRoleName of keyRolesToCheck) {
      const matched = matchedRoles.find(m => m.target.toLowerCase() === keyRoleName.toLowerCase());
      if (matched && botHighestRole.comparePositionTo(matched.matchedRole) <= 0) {
        // Hindari duplikasi laporan hierarki jika role yang sama cocok di target berbeda
        if (!hierarchyIssues.some(h => h.roleId === matched.matchedRole.id)) {
          hierarchyIssues.push({
            roleName: matched.matchedRole.name,
            roleId: matched.matchedRole.id,
            reason: `Posisi role bot (@${botHighestRole.name}) berada setara atau di bawah role @${matched.matchedRole.name}. Bot tidak akan dapat memberikan role ini kepada member.`
          });
        }
      }
    }
  }

  // =========================================================================
  // TAHAP 4: AUDIT KATEGORI, CHANNEL & PERMISSION OVERWRITES
  // =========================================================================
  const allChannelsList = [];
  for (const [, ch] of channelsMap) {
    if (ch && ch.name) {
      allChannelsList.push(ch);
    }
  }

  const categoriesList = allChannelsList.filter(c => c.type === ChannelType.GuildCategory);
  const textChannelsList = allChannelsList.filter(c => c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement);
  const voiceChannelsList = allChannelsList.filter(c => c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice);
  const rootChannelsList = allChannelsList.filter(c => !c.parentId && c.type !== ChannelType.GuildCategory);

  // 1. Deteksi duplikasi dan tabrakan nama channel
  const exactDuplicates = [];
  const crossCategoryDuplicates = [];
  const normalizedCollisions = [];

  const channelsByName = new Map();
  const channelsByNorm = new Map();

  for (const ch of allChannelsList) {
    if (ch.type === ChannelType.GuildCategory) continue;

    // Exact name grouping
    const lowerName = ch.name.toLowerCase();
    if (!channelsByName.has(lowerName)) {
      channelsByName.set(lowerName, []);
    }
    channelsByName.get(lowerName).push(ch);

    // Normalized name grouping
    const norm = normalizeName(ch.name);
    if (norm) {
      if (!channelsByNorm.has(norm)) {
        channelsByNorm.set(norm, []);
      }
      channelsByNorm.get(norm).push(ch);
    }
  }

  // Evaluasi duplikat exact
  for (const [name, chList] of channelsByName) {
    if (chList.length > 1) {
      // Cek apakah di parent yang sama
      const parentGroups = new Map();
      for (const c of chList) {
        const pId = c.parentId || 'ROOT';
        if (!parentGroups.has(pId)) parentGroups.set(pId, []);
        parentGroups.get(pId).push(c);
      }
      for (const [pId, pList] of parentGroups) {
        if (pList.length > 1) {
          exactDuplicates.push({
            name,
            channels: pList.map(c => ({ id: c.id, name: c.name, parentId: c.parentId }))
          });
        } else {
          crossCategoryDuplicates.push({
            name,
            channels: chList.map(c => ({ id: c.id, name: c.name, parentId: c.parentId }))
          });
          break;
        }
      }
    }
  }

  // Evaluasi tabrakan nama normalized (misal "general" vs "💬・general")
  for (const [norm, chList] of channelsByNorm) {
    if (chList.length > 1) {
      // Pastikan bukan sekadar exact name yang sama persis
      const distinctNames = new Set(chList.map(c => c.name.toLowerCase()));
      if (distinctNames.size > 1) {
        normalizedCollisions.push({
          normalizedRoot: norm,
          channels: chList.map(c => ({ id: c.id, name: c.name, parentId: c.parentId }))
        });
      }
    }
  }

  // 2. Evaluasi Sinkronisasi Permission (permissionsLocked) & Overwrites
  const desyncedChannels = [];
  const criticalPermissionIssues = [];
  const everyoneRole = guild.roles.everyone;

  for (const ch of allChannelsList) {
    // Evaluasi permissionsLocked untuk channel anak
    if (ch.parentId && ch.type !== ChannelType.GuildCategory) {
      if (typeof ch.permissionsLocked === 'boolean' && ch.permissionsLocked === false) {
        const parentCat = channelsMap.get(ch.parentId);
        desyncedChannels.push({
          channelId: ch.id,
          channelName: ch.name,
          parentName: parentCat ? parentCat.name : 'Unknown Category',
          parentId: ch.parentId,
          label: 'Permission tidak sinkron / memiliki override khusus — perlu ditinjau.'
        });
      }
    }

    // Evaluasi keamanan onboarding & permissions kritis
    const norm = normalizeName(ch.name);
    const isRules = norm === 'rules';
    const isPilihRole = norm === 'pilihrole';
    const isWelcome = norm === 'welcome';

    if (isRules || isPilihRole || isWelcome) {
      // Channel onboarding TIDAK BOLEH dilarang dilihat oleh @everyone
      const everyoneOverwrite = ch.permissionOverwrites && ch.permissionOverwrites.cache
        ? ch.permissionOverwrites.cache.get(everyoneRole.id)
        : null;

      if (everyoneOverwrite && everyoneOverwrite.deny && everyoneOverwrite.deny.has(PermissionFlagsBits.ViewChannel)) {
        criticalPermissionIssues.push({
          severity: 'CRITICAL',
          channelName: ch.name,
          channelId: ch.id,
          type: 'ONBOARDING_BLOCKED',
          issue: `Channel onboarding #${ch.name} memiliki overwrite ViewChannel=DENY untuk @everyone. Member baru tidak akan dapat melihat channel ini!`
        });
      }
    }

    // Evaluasi kebocoran akses pada channel anak di kategori yang seharusnya terkunci (COMMUNITY, ACTIVITIES, VOICE LOUNGE)
    if (ch.parentId && ch.type !== ChannelType.GuildCategory) {
      const parentCat = channelsMap.get(ch.parentId);
      if (parentCat && parentCat.name) {
        const catNameUpper = parentCat.name.toUpperCase();
        const isTargetLockedCat =
          catNameUpper.includes('COMMUNITY') ||
          catNameUpper.includes('ACTIVITIES') ||
          catNameUpper.includes('VOICE LOUNGE');
        const isVoiceLounge = catNameUpper.includes('VOICE LOUNGE');
        const isVoice = ch.type === ChannelType.GuildVoice || ch.type === ChannelType.GuildStageVoice;

        if (isTargetLockedCat) {
          const everyoneOverwrite = ch.permissionOverwrites && ch.permissionOverwrites.cache
            ? ch.permissionOverwrites.cache.get(everyoneRole.id)
            : null;

          if (everyoneOverwrite) {
            const allowsView = everyoneOverwrite.allow && typeof everyoneOverwrite.allow.has === 'function' && everyoneOverwrite.allow.has(PermissionFlagsBits.ViewChannel);
            const allowsConnect = isVoice && everyoneOverwrite.allow && typeof everyoneOverwrite.allow.has === 'function' && everyoneOverwrite.allow.has(PermissionFlagsBits.Connect);

            let leakIssue = null;
            if (allowsView) {
              leakIssue = `Channel #${ch.name} di kategori "${parentCat.name}" memiliki override ViewChannel=ALLOW untuk @everyone. Anggota belum terverifikasi tetap dapat melihat channel ini!`;
            } else if (allowsConnect) {
              leakIssue = `Voice channel #${ch.name} di kategori "${parentCat.name}" memiliki override Connect=ALLOW untuk @everyone. Anggota belum terverifikasi dapat masuk ke voice channel!`;
            } else if (isVoiceLounge && isVoice) {
              const deniesView = everyoneOverwrite.deny && typeof everyoneOverwrite.deny.has === 'function' && everyoneOverwrite.deny.has(PermissionFlagsBits.ViewChannel);
              const deniesConnect = everyoneOverwrite.deny && typeof everyoneOverwrite.deny.has === 'function' && everyoneOverwrite.deny.has(PermissionFlagsBits.Connect);
              if (!deniesView || !deniesConnect) {
                leakIssue = `Voice channel #${ch.name} di kategori "${parentCat.name}" memiliki overwrite khusus tetapi belum mengunci ViewChannel dan Connect dari @everyone.`;
              }
            }

            if (leakIssue) {
              criticalPermissionIssues.push({
                severity: 'HIGH',
                channelName: ch.name,
                channelId: ch.id,
                parentName: parentCat.name,
                parentId: parentCat.id,
                type: 'LOCKED_CATEGORY_LEAK',
                issue: leakIssue
              });
            }
          }
        }
      }
    }
  }

  // =========================================================================
  // TAHAP 5: KOMPARASI DUA ARAH DENGAN TEMPLATE FRIENDS & HANGOUT
  // =========================================================================
  const templateCategories = template.categories || [];
  const matchedCategories = [];
  const missingCategories = [];
  const ambiguousCategories = [];

  const matchedChannels = [];
  const missingChannels = [];
  const misplacedChannels = [];
  const ambiguousChannels = [];

  const matchedCatIds = new Set();
  const matchedChIds = new Set();

  for (const catDef of templateCategories) {
    const catMatch = findCategoryMatch(channelsMap, catDef);
    let targetCatObj = null;

    if (catMatch.isAmbiguous) {
      ambiguousCategories.push({
        target: catDef.name,
        candidates: catMatch.candidates.map(c => c.name)
      });
    } else if (catMatch.match) {
      matchedCategories.push({
        target: catDef.name,
        matchedCategory: catMatch.match
      });
      matchedCatIds.add(catMatch.match.id);
      targetCatObj = catMatch.match;
    } else {
      missingCategories.push(catDef.name);
    }

    // Periksa channel dalam kategori ini
    if (catDef.channels && Array.isArray(catDef.channels)) {
      for (const chDef of catDef.channels) {
        const chMatch = findChannelMatch(channelsMap, chDef, targetCatObj);

        if (chMatch.isAmbiguous) {
          ambiguousChannels.push({
            targetCategory: catDef.name,
            targetChannel: chDef.name,
            candidates: chMatch.candidates.map(c => ({ id: c.id, name: c.name, parentId: c.parentId }))
          });
        } else if (chMatch.match) {
          const chObj = chMatch.match;
          matchedChIds.add(chObj.id);
          const targetCatId = targetCatObj ? targetCatObj.id : null;
          const currentParentId = chObj.parentId || null;

          if (currentParentId !== targetCatId) {
            const currentParentCat = currentParentId ? channelsMap.get(currentParentId) : null;
            misplacedChannels.push({
              channelId: chObj.id,
              channelName: chObj.name,
              currentLocation: currentParentCat ? currentParentCat.name : 'Root',
              currentParentId,
              targetCategoryName: catDef.name,
              targetCategoryId: targetCatId
            });
          } else {
            matchedChannels.push({
              targetCategory: catDef.name,
              targetChannel: chDef.name,
              matchedChannel: chObj
            });
          }
        } else {
          missingChannels.push({
            category: catDef.name,
            channel: chDef.name,
            type: chDef.type === ChannelType.GuildVoice ? 'Voice' : 'Text'
          });
        }
      }
    }
  }

  // Kategori & channel kustom / unmanaged di luar template
  const unmanagedCategories = categoriesList
    .filter(c => !matchedCatIds.has(c.id))
    .map(c => ({ id: c.id, name: c.name }));

  const unmanagedChannels = allChannelsList
    .filter(c => c.type !== ChannelType.GuildCategory && !matchedChIds.has(c.id))
    .map(c => ({
      id: c.id,
      name: c.name,
      type: c.type === ChannelType.GuildVoice ? 'Voice' : 'Text',
      parentId: c.parentId || null
    }));

  // =========================================================================
  // TAHAP 6: AUDIT INTEGRITAS KONFIGURASI INTERNAL BOT (READ-ONLY)
  // =========================================================================
  const statsConfigRaw = getGuildStatsConfig(guild.id);
  const roleGateConfigRaw = getRoleGateConfig(guild.id);
  const welcomeConfigRaw = getWelcomeConfig(guild.id);

  const internalConfigs = {
    statsConfig: {
      status: statsConfigRaw ? 'CONFIGURED' : 'NOT_SET',
      data: statsConfigRaw,
      issues: []
    },
    roleGateConfig: {
      status: roleGateConfigRaw ? 'CONFIGURED' : 'NOT_SET',
      data: roleGateConfigRaw,
      issues: []
    },
    welcomeConfig: {
      status: welcomeConfigRaw ? 'CONFIGURED' : 'NOT_SET',
      data: welcomeConfigRaw,
      issues: []
    }
  };

  // Validasi stats config
  if (statsConfigRaw) {
    if (statsConfigRaw.categoryId) {
      const cat = channelsMap.get(statsConfigRaw.categoryId);
      if (!cat) {
        internalConfigs.statsConfig.issues.push({
          type: 'GHOST_ID',
          item: 'categoryId',
          id: statsConfigRaw.categoryId,
          message: 'Kategori statistik tercatat di config tetapi tidak ditemukan di server (Ghost ID).'
        });
      } else if (cat.type !== ChannelType.GuildCategory) {
        internalConfigs.statsConfig.issues.push({
          type: 'TYPE_MISMATCH',
          item: 'categoryId',
          id: statsConfigRaw.categoryId,
          message: `Kategori statistik tercatat bukan bertipe GuildCategory (tipe aktual: ${cat.type}).`
        });
      }
    }
    if (statsConfigRaw.channels && typeof statsConfigRaw.channels === 'object') {
      for (const [key, chId] of Object.entries(statsConfigRaw.channels)) {
        const ch = channelsMap.get(chId);
        if (!ch) {
          internalConfigs.statsConfig.issues.push({
            type: 'GHOST_ID',
            item: `channel_${key}`,
            id: chId,
            message: `Channel statistik '${key}' tercatat (${chId}) tetapi tidak ditemukan di server.`
          });
        }
      }
    }
  }

  // Validasi role-gate config
  if (roleGateConfigRaw) {
    if (roleGateConfigRaw.channelId) {
      const ch = channelsMap.get(roleGateConfigRaw.channelId);
      if (!ch) {
        internalConfigs.roleGateConfig.issues.push({
          type: 'GHOST_ID',
          item: 'channelId',
          id: roleGateConfigRaw.channelId,
          message: 'Channel onboarding (pilih-role) tercatat di config tetapi tidak ditemukan di server.'
        });
      } else {
        // Cek apakah channel onboarding berada di kategori terkunci
        if (roleGateConfigRaw.lockedCategoryIds && Array.isArray(roleGateConfigRaw.lockedCategoryIds)) {
          if (roleGateConfigRaw.lockedCategoryIds.includes(ch.parentId)) {
            internalConfigs.roleGateConfig.issues.push({
              type: 'DANGEROUS_LOCATION',
              item: 'channelId',
              id: ch.id,
              message: `Channel onboarding #${ch.name} berada di dalam kategori yang dikunci. Anggota baru akan terblokir!`
            });
          }
        }
      }
    }
    if (roleGateConfigRaw.memberRoleId) {
      const r = rolesMap.get(roleGateConfigRaw.memberRoleId);
      if (!r) {
        internalConfigs.roleGateConfig.issues.push({
          type: 'GHOST_ID',
          item: 'memberRoleId',
          id: roleGateConfigRaw.memberRoleId,
          message: 'Role Member tercatat di config tetapi tidak ditemukan di server.'
        });
      }
    }
    if (roleGateConfigRaw.choiceRoleIds && typeof roleGateConfigRaw.choiceRoleIds === 'object') {
      for (const [k, rId] of Object.entries(roleGateConfigRaw.choiceRoleIds)) {
        if (!rolesMap.has(rId)) {
          internalConfigs.roleGateConfig.issues.push({
            type: 'GHOST_ID',
            item: `choiceRole_${k}`,
            id: rId,
            message: `Role identitas '${k}' tercatat (${rId}) tetapi tidak ditemukan di server.`
          });
        }
      }
    }
  }

  // Validasi welcome config
  if (welcomeConfigRaw) {
    if (welcomeConfigRaw.welcomeChannelId && !channelsMap.has(welcomeConfigRaw.welcomeChannelId)) {
      internalConfigs.welcomeConfig.issues.push({
        type: 'GHOST_ID',
        item: 'welcomeChannelId',
        id: welcomeConfigRaw.welcomeChannelId,
        message: 'Channel welcome tercatat di config tetapi tidak ditemukan di server.'
      });
    }
    if (welcomeConfigRaw.goodbyeChannelId && !channelsMap.has(welcomeConfigRaw.goodbyeChannelId)) {
      internalConfigs.welcomeConfig.issues.push({
        type: 'GHOST_ID',
        item: 'goodbyeChannelId',
        id: welcomeConfigRaw.goodbyeChannelId,
        message: 'Channel goodbye tercatat di config tetapi tidak ditemukan di server.'
      });
    }
  }

  // =========================================================================
  // TAHAP 7: PERHITUNGAN SKOR & KESIAPAN SAFE RECONCILE
  // =========================================================================
  let score = 100;
  const criticalIssues = [...criticalPermissionIssues];
  const warnings = [];
  const notices = [];

  // 1. Bot permissions check
  if (!botPermissions.hasAdministrator) {
    if (botPermissions.missing.length > 0) {
      score -= 25;
      criticalIssues.push({
        severity: 'CRITICAL',
        type: 'BOT_MISSING_PERMS',
        issue: `Bot kekurangan izin esensial: ${botPermissions.missing.join(', ')}.`
      });
    }
  }

  // 2. Bot role hierarchy check
  if (hierarchyIssues.length > 0) {
    score -= 15;
    for (const h of hierarchyIssues) {
      warnings.push({
        type: 'ROLE_HIERARCHY',
        issue: h.reason
      });
    }
  }

  // 3. Misplaced channels check
  if (misplacedChannels.length > 0) {
    score -= Math.min(20, misplacedChannels.length * 4);
    warnings.push({
      type: 'MISPLACED_CHANNELS',
      issue: `Terdapat ${misplacedChannels.length} channel template yang berada di lokasi salah (perlu dipindahkan manual).`
    });
  }

  // 4. Ambiguous channels / collision check
  if (ambiguousChannels.length > 0 || exactDuplicates.length > 0) {
    score -= Math.min(15, (ambiguousChannels.length + exactDuplicates.length) * 5);
    warnings.push({
      type: 'AMBIGUITY_OR_DUPLICATE',
      issue: `Ditemukan ${ambiguousChannels.length} channel ambigu dan ${exactDuplicates.length} duplikasi channel exact.`
    });
  }

  // 5. Missing template structure
  const totalTemplateItems = templateCategories.length + templateRoles.length;
  const missingItemsCount = missingCategories.length + missingRoles.length + missingChannels.length;
  if (missingItemsCount > 0) {
    // Missing items adalah wajar sebelum reconcile (Safe Reconcile akan membuatnya)
    notices.push({
      type: 'MISSING_TEMPLATE_ITEMS',
      issue: `Terdapat ${missingItemsCount} elemen template yang belum ada dan akan dibuat secara otomatis saat Safe Reconcile dijalankan.`
    });
  }

  // 6. Ghost ID check
  let totalGhostIds = 0;
  totalGhostIds += internalConfigs.statsConfig.issues.filter(i => i.type === 'GHOST_ID').length;
  totalGhostIds += internalConfigs.roleGateConfig.issues.filter(i => i.type === 'GHOST_ID').length;
  totalGhostIds += internalConfigs.welcomeConfig.issues.filter(i => i.type === 'GHOST_ID').length;

  if (totalGhostIds > 0) {
    score -= Math.min(15, totalGhostIds * 5);
    warnings.push({
      type: 'GHOST_CONFIG_IDS',
      issue: `Ditemukan ${totalGhostIds} ID referensi konfigurasi internal yang sudah tidak ada di server.`
    });
  }

  // Batasi rentang skor 0 - 100
  score = Math.max(0, Math.min(100, Math.round(score)));

  let readinessStatus = 'READY';
  if (scanScope.rolesStatus !== 'OK' || scanScope.channelsStatus !== 'OK') {
    readinessStatus = 'PARTIAL_DATA';
  } else if (criticalIssues.length > 0) {
    readinessStatus = 'ACTION_REQUIRED';
  } else if (warnings.length > 0 || misplacedChannels.length > 0) {
    readinessStatus = 'READY_WITH_NOTES';
  }

  const durationMs = Date.now() - startTime;
  logger.info(`[SERVER AUDIT] Pemindaian selesai dalam ${durationMs}ms. Kesiapan: ${score}% (${readinessStatus}).`);

  return {
    timestamp: new Date().toISOString(),
    durationMs,
    guild: serverSettings,
    scanScope,
    members: {
      totalMembers,
      humans: humansCount,
      bots: botsCount,
      isAccurate: isMemberAccurate,
      inVoiceCount
    },
    inventory: {
      rolesCount: allRolesList.length,
      categoriesCount: categoriesList.length,
      textChannelsCount: textChannelsList.length,
      voiceChannelsCount: voiceChannelsList.length,
      rootChannelsCount: rootChannelsList.length,
      totalChannels: allChannelsList.length,
      emojisCount: scanScope.emojisStatus === 'OK' ? emojisMap.size : 'Tidak tersedia',
      staticEmojisCount,
      animatedEmojisCount,
      stickersCount: scanScope.stickersStatus === 'OK' ? stickersMap.size : 'Tidak tersedia'
    },
    roles: {
      all: allRolesList,
      botHighestRole: botHighestRole ? { id: botHighestRole.id, name: botHighestRole.name, position: botHighestRole.position } : null,
      botPermissions,
      hierarchyIssues,
      matched: matchedRoles,
      missing: missingRoles,
      ambiguous: ambiguousRoles,
      custom: customRoles.map(r => ({ id: r.id, name: r.name, position: r.position, color: r.hexColor }))
    },
    channels: {
      rootChannels: rootChannelsList.map(c => ({ id: c.id, name: c.name, type: c.type })),
      categories: categoriesList.map(c => ({ id: c.id, name: c.name, position: c.position })),
      duplicates: {
        exact: exactDuplicates,
        crossCategory: crossCategoryDuplicates,
        normalized: normalizedCollisions
      },
      desyncedChannels,
      criticalPermissionIssues
    },
    templateComparison: {
      templateId,
      templateName: template.name,
      matchedCategories,
      missingCategories,
      matchedChannels,
      missingChannels,
      misplacedChannels,
      ambiguousChannels,
      unmanagedCategories,
      unmanagedChannels
    },
    internalConfigs,
    readiness: {
      score,
      status: readinessStatus,
      formulaExplanation: 'Skor kesiapan (0-100%) dihitung dari: Kelengkapan Izin Bot (25%), Posisi Hierarki Role (15%), Ketiadaan Channel Misplaced (20%), Ketiadaan Ambiguitas/Duplikat (15%), dan Integritas Konfigurasi Tanpa Ghost ID (25%). Skor 100% adalah kesiapan struktural dan tidak menjamin seluruh server bebas dari penyesuaian administratif.',
      criticalIssues,
      warnings,
      notices
    }
  };
}

/**
 * Membangun array Discord Embed yang rapi dan terhindar dari batas karakter API
 * @param {object} audit 
 * @returns {Array<EmbedBuilder>}
 */
function buildAuditReportEmbeds(audit) {
  const embeds = [];

  // =========================================================================
  // EMBED 1: RINGKASAN SERVER & CAKUPAN PEMINDAIAN
  // =========================================================================
  const g = audit.guild;
  const m = audit.members;
  const inv = audit.inventory;

  const createdAtUnix = Math.floor(g.createdTimestamp / 1000);
  const embed1 = new EmbedBuilder()
    .setColor(EMBED_COLOR)
    .setTitle(`🏰 Hasil Full Server Audit — ${g.name}`)
    .setDescription(
      `**Mode Pemindaian:** \`READ-ONLY FULL SERVER AUDIT\` *(Durasi: ${(audit.durationMs / 1000).toFixed(2)}s)*\n` +
      `*Bot sama sekali tidak melakukan perubahan, pembuatan, atau penghapusan data.*\n\n` +
      `**Identitas & Keamanan Server:**\n` +
      `• Server ID: \`${g.id}\` | Pemilik: <@${g.ownerId}>\n` +
      `• Dibuat Pada: <t:${createdAtUnix}:D> (<t:${createdAtUnix}:R>)\n` +
      `• Tingkat Verifikasi: **Level ${g.verificationLevel}** | 2FA Moderasi: **${g.mfaLevel === 1 ? 'Aktif' : 'Nonaktif'}**\n` +
      `• Server Boost: **Tier ${g.premiumTier}** (${g.premiumSubscriptionCount} boost)\n` +
      `• System Channel: ${g.systemChannelId ? `<#${g.systemChannelId}>` : '*Tidak diatur*'}\n` +
      `• Rules Channel: ${g.rulesChannelId ? `<#${g.rulesChannelId}>` : '*Tidak diatur*'}\n` +
      `• Voice AFK: ${g.afkChannelId ? `<#${g.afkChannelId}> (${g.afkTimeout}s)` : '*Tidak diatur*'}\n\n` +
      `**Inventaris Sumber Daya Server:**\n` +
      `• 👥 **Anggota:** **${m.totalMembers}** total (${typeof m.humans === 'number' ? `🧑 **${m.humans}** manusia` : m.humans} • ${typeof m.bots === 'number' ? `🤖 **${m.bots}** bot` : m.bots})\n` +
      `• 🎙️ **Aktivitas Voice:** **${m.inVoiceCount}** member aktif di voice\n` +
      `• 📁 **Channel:** **${inv.totalChannels}** / 500 (Kategori: **${inv.categoriesCount}**, Teks: **${inv.textChannelsCount}**, Voice: **${inv.voiceChannelsCount}**, Root: **${inv.rootChannelsCount}**)\n` +
      `• 🎭 **Role:** **${inv.rolesCount}** / 250 role\n` +
      `• 🎨 **Emoji & Sticker:** Emoji: **${inv.emojisCount}** (Statis: ${inv.staticEmojisCount}, Animasi: ${inv.animatedEmojisCount}) | Sticker: **${inv.stickersCount}**\n\n` +
      `**Status Pengambilan Data (REST):**\n` +
      `Roles: \`${audit.scanScope.rolesStatus}\` • Channels: \`${audit.scanScope.channelsStatus}\` • Members: \`${audit.scanScope.membersStatus}\` • Emojis: \`${audit.scanScope.emojisStatus}\``
    )
    .setFooter({ text: 'Bagian 1/3 • Ringkasan Server & Inventaris' })
    .setTimestamp();

  if (g.iconURL) {
    embed1.setThumbnail(g.iconURL);
  }
  embeds.push(embed1);

  // =========================================================================
  // EMBED 2: KOMPARASI TEMPLATE FRIENDS & HANGOUT
  // =========================================================================
  const tc = audit.templateComparison;
  const r = audit.roles;

  let rolesSummary = `• Role Cocok (${r.matched.length}): ${r.matched.map(m => `\`@${m.target}\``).join(', ')}\n`;
  if (r.missing.length > 0) {
    rolesSummary += `• Role Belum Ada (${r.missing.length}): ${r.missing.map(m => `\`@${m}\``).join(', ')}\n`;
  }
  if (r.custom.length > 0) {
    const customList = r.custom.slice(0, 5).map(c => `@${c.name}`).join(', ');
    const extra = r.custom.length > 5 ? ` *...dan ${r.custom.length - 5} lainnya*` : '';
    rolesSummary += `• Role Kustom (${r.custom.length}): ${customList}${extra}\n`;
  }

  let channelSummary = `• Channel Sesuai: **${tc.matchedChannels.length}** channel\n`;
  channelSummary += `• Channel Belum Ada: **${tc.missingChannels.length}** channel\n`;
  channelSummary += `• Channel Salah Kategori (Misplaced): **${tc.misplacedChannels.length}** channel\n`;
  channelSummary += `• Channel Ambigu: **${tc.ambiguousChannels.length}** channel\n`;

  let unmanagedText = '';
  if (tc.unmanagedCategories.length > 0) {
    unmanagedText += `• Kategori Kustom (${tc.unmanagedCategories.length}): ${tc.unmanagedCategories.map(c => `\`${c.name}\``).join(', ')}\n`;
  }
  if (tc.unmanagedChannels.length > 0) {
    const chSample = tc.unmanagedChannels.slice(0, 6).map(c => `#${c.name}`).join(', ');
    const extra = tc.unmanagedChannels.length > 6 ? ` *...dan ${tc.unmanagedChannels.length - 6} channel lainnya*` : '';
    unmanagedText += `• Channel Kustom (${tc.unmanagedChannels.length}): ${chSample}${extra}\n`;
  }
  if (!unmanagedText) {
    unmanagedText = '*Seluruh channel server tercakup dalam struktur template.*\n';
  }

  const embed2 = new EmbedBuilder()
    .setColor(EMBED_COLOR)
    .setTitle(`📋 Komparasi Dua Arah: Template ${tc.templateName}`)
    .setDescription(
      `Membandingkan struktur server aktual dengan spesifikasi template resmi **${tc.templateName}**:\n\n` +
      `**1. Status Role:**\n${rolesSummary}\n` +
      `**2. Status Kategori & Channel:**\n${channelSummary}\n` +
      `**3. Resource Kustom / Unmanaged (Aman & Dipertahankan):**\n${unmanagedText}\n` +
      `🛡️ *Prinsip Safe Reconcile: Resource kustom di atas dijamin tidak akan diubah atau dihapus oleh bot.*`
    )
    .setFooter({ text: 'Bagian 2/3 • Komparasi Template' });

  embeds.push(embed2);

  // =========================================================================
  // EMBED 3: TEMUAN AUDIT, PERMISSION & KESIAPAN SAFE RECONCILE
  // =========================================================================
  const red = audit.readiness;
  const ch = audit.channels;
  const cfg = audit.internalConfigs;

  let findingsText = '';

  // 1. Temuan Kritis
  if (red.criticalIssues.length > 0) {
    findingsText += '**🚨 Masalah Kritis (Wajib Diperbaiki):**\n';
    findingsText += red.criticalIssues.map(c => `• ❌ ${c.issue}`).join('\n') + '\n\n';
  }

  // 2. Channel Misplaced
  if (tc.misplacedChannels.length > 0) {
    findingsText += `**⚠️ Channel Salah Kategori (${tc.misplacedChannels.length} channel):**\n`;
    const displayedMisplaced = tc.misplacedChannels.slice(0, 5);
    findingsText += displayedMisplaced.map(m => `• \`#${m.channelName}\` berada di \`${m.currentLocation}\` (Seharusnya: \`${m.targetCategoryName}\`)`).join('\n');
    if (tc.misplacedChannels.length > 5) {
      findingsText += `\n• *...dan ${tc.misplacedChannels.length - 5} channel lainnya.*`;
    }
    findingsText += '\n*Petunjuk: Pindahkan channel di atas ke kategori yang benar secara manual melalui Discord.*\n\n';
  }

  // 3. Channel Desynced Permission
  if (ch.desyncedChannels.length > 0) {
    findingsText += `**ℹ️ Channel Permission Tidak Sinkron (${ch.desyncedChannels.length} channel):**\n`;
    const displayedDesync = ch.desyncedChannels.slice(0, 5);
    findingsText += displayedDesync.map(d => `• \`#${d.channelName}\` (Kategori: \`${d.parentName}\`) — *Memiliki override kustom*`).join('\n');
    if (ch.desyncedChannels.length > 5) {
      findingsText += `\n• *...dan ${ch.desyncedChannels.length - 5} channel lainnya.*`;
    }
    findingsText += '\n*Catatan: Permission tidak sinkron belum tentu tidak aman; bot tidak mengubah permission tersebut.*\n\n';
  }

  // 4. Integritas Konfigurasi Bot
  const allConfigIssues = [
    ...cfg.statsConfig.issues,
    ...cfg.roleGateConfig.issues,
    ...cfg.welcomeConfig.issues
  ];

  if (allConfigIssues.length > 0) {
    findingsText += `**⚠️ Integritas Konfigurasi Internal Bot (${allConfigIssues.length} temuan):**\n`;
    findingsText += allConfigIssues.slice(0, 4).map(i => `• [${i.type}] ${i.message}`).join('\n');
    if (allConfigIssues.length > 4) {
      findingsText += `\n• *...dan ${allConfigIssues.length - 4} catatan konfigurasi lainnya.*`;
    }
    findingsText += '\n\n';
  } else {
    findingsText += '**🟢 Konfigurasi Internal Bot:** Seluruh referensi ID valid & sinkron.\n\n';
  }

  // Status Warna & Title Kesiapan
  let readinessColor = SUCCESS_COLOR;
  let readinessLabel = '🟢 SIAP DIREKONSILIASI';
  if (red.status === 'ACTION_REQUIRED') {
    readinessColor = ERROR_COLOR;
    readinessLabel = '🔴 PERLU TINDAKAN PERBAIKAN SEBELUM SETUP';
  } else if (red.status === 'READY_WITH_NOTES' || red.status === 'PARTIAL_DATA') {
    readinessColor = WARNING_COLOR;
    readinessLabel = red.status === 'PARTIAL_DATA'
      ? '🟡 DATA PEMINDAIAN PARTIAL'
      : '🟡 SIAP DENGAN CATATAN PENATAAN';
  }

  const embed3 = new EmbedBuilder()
    .setColor(readinessColor)
    .setTitle(`🔍 Temuan Audit & Kesiapan Safe Reconcile — ${readinessLabel}`)
    .setDescription(
      (findingsText || '✅ *Tidak ditemukan anomali kritis pada server.*\n\n') +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `📊 **Skor Kesiapan Rekonsiliasi: ${red.score}%**\n` +
      `• Status: **${readinessLabel}**\n` +
      `• Izin Bot: ${r.botPermissions.hasAdministrator ? '🟢 Administrator Penuh' : (r.botPermissions.missing.length === 0 ? '🟢 Seluruh Izin Lengkap' : `🔴 Kurang: ${r.botPermissions.missing.join(', ')}`)}\n` +
      `• Hierarki Role Bot: ${r.hierarchyIssues.length === 0 ? '🟢 Posisi Bot Aman' : `🔴 ${r.hierarchyIssues.length} Masalah Hierarki`}\n\n` +
      `💡 *${red.formulaExplanation}*`
    )
    .setFooter({ text: 'Bagian 3/3 • Evaluasi Kesiapan & Rekomendasi' });

  embeds.push(embed3);

  return embeds;
}

module.exports = {
  runFullServerAudit,
  buildAuditReportEmbeds
};
