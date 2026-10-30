/**
 * Discord Server Builder Bot - Link Guard Service
 * Sistem keamanan otomatis untuk memantau pesan anggota dan mencegah penyebaran tautan berbahaya
 * (phishing, malware, scam, IP langsung, dan domain terblokir).
 * Mendukung klasifikasi CONFIRMED MALICIOUS, SUSPICIOUS, dan SAFE/ALLOWED.
 */

const fs = require('fs');
const path = require('path');
const net = require('net');
const { PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const { logStaffActivity, DANGER_COLOR, WARNING_COLOR } = require('./modLogService');
const logger = require('../utils/logger');

const CONFIG_DIR = path.join(process.cwd(), 'data');
const CONFIG_FILE = path.join(CONFIG_DIR, 'link-guard-config.json');

// Tingkat Klasifikasi Temuan Tautan
const LinkThreatLevel = {
  CONFIRMED_MALICIOUS: 'CONFIRMED_MALICIOUS',
  SUSPICIOUS: 'SUSPICIOUS',
  SAFE: 'SAFE'
};

// URL Shortener umum yang sering dipakai menyamarkan link phishing
const KNOWN_SUSPICIOUS_SHORTENERS = [
  'bit.ly',
  'tinyurl.com',
  'cutt.ly',
  'is.gd',
  'v.gd',
  'ow.ly',
  'buff.ly',
  'adf.ly',
  't.co',
  'shorturl.at',
  'rb.gy'
];

/**
 * Memastikan direktori data/ tersedia
 */
function ensureDirExists() {
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
  }
}

/**
 * Membaca seluruh konfigurasi link-guard dari disk
 * @returns {Record<string, object>}
 */
function loadAllLinkGuardConfigs() {
  ensureDirExists();
  if (!fs.existsSync(CONFIG_FILE)) {
    return {};
  }

  try {
    const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
    if (!raw || raw.trim() === '') return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch (err) {
    logger.error('Gagal membaca data/link-guard-config.json:', err.message);
    return {};
  }
}

/**
 * Menyimpan seluruh konfigurasi link-guard ke disk
 * @param {Record<string, object>} configs
 */
function saveAllLinkGuardConfigs(configs) {
  ensureDirExists();
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(configs, null, 2), 'utf8');
  } catch (err) {
    logger.error('Gagal menulis data/link-guard-config.json:', err.message);
  }
}

/**
 * Mendapatkan konfigurasi link guard untuk guild tertentu
 * @param {string} guildId
 * @returns {object}
 */
function getGuildLinkGuardConfig(guildId) {
  if (!guildId) return null;
  const configs = loadAllLinkGuardConfigs();
  const existing = configs[guildId];

  return {
    enabled: existing?.enabled || false,
    blocklist: Array.isArray(existing?.blocklist) ? existing.blocklist : [],
    allowlist: Array.isArray(existing?.allowlist) ? existing.allowlist : [],
    exemptRoleIds: Array.isArray(existing?.exemptRoleIds) ? existing.exemptRoleIds : [],
    exemptChannelIds: Array.isArray(existing?.exemptChannelIds) ? existing.exemptChannelIds : [],
    actionOnMalicious: existing?.actionOnMalicious || 'delete_and_kick',
    actionOnSuspicious: existing?.actionOnSuspicious || 'delete_and_warn', // 'delete_and_warn' | 'warn_only' | 'ignore'
    recentIncidents: Array.isArray(existing?.recentIncidents) ? existing.recentIncidents : [],
    updatedAt: existing?.updatedAt || null
  };
}

/**
 * Menyimpan atau memperbarui konfigurasi link guard untuk guild tertentu
 * @param {string} guildId
 * @param {object} newConfig
 * @returns {object}
 */
function saveGuildLinkGuardConfig(guildId, newConfig) {
  if (!guildId) throw new Error('guildId diperlukan untuk menyimpan konfigurasi link guard.');
  const configs = loadAllLinkGuardConfigs();
  const existing = configs[guildId] || {};

  configs[guildId] = {
    ...existing,
    ...newConfig,
    guildId,
    updatedAt: new Date().toISOString()
  };

  saveAllLinkGuardConfigs(configs);
  return configs[guildId];
}

/**
 * Menormalkan domain atau hostname
 * Menghapus spasi, skema, path, dan trailing dots serta mengubah menjadi lowercase
 * @param {string} input
 * @returns {string}
 */
function normalizeDomain(input) {
  if (!input || typeof input !== 'string') return '';
  let str = input.trim().toLowerCase();

  // Jika mengandung skema, ambil hostname dari URL
  if (/^https?:\/\//i.test(str)) {
    try {
      str = new URL(str).hostname.toLowerCase();
    } catch {
      str = str.replace(/^https?:\/\//i, '').split('/')[0].split(':')[0];
    }
  } else {
    try {
      str = new URL('http://' + str).hostname.toLowerCase();
    } catch {
      str = str.split('/')[0].split(':')[0].split('@').pop();
    }
  }

  // Hapus titik di awal atau akhir
  return str.replace(/^\.+|\.+$/g, '');
}

/**
 * Validasi apakah input merupakan format domain yang sah
 * @param {string} domain
 * @returns {boolean}
 */
function isValidDomain(domain) {
  if (!domain || typeof domain !== 'string') return false;
  const clean = normalizeDomain(domain);
  if (!clean || !clean.includes('.') || clean.length < 4 || clean.length > 253) return false;
  if (/\s|["'<>\\;]/.test(clean)) return false;
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(clean);
}

/**
 * Memeriksa apakah domain cocok dengan pola target (exact match atau subdomain)
 * Contoh: 'example.com' cocok dengan 'example.com' dan 'sub.example.com',
 * tetapi TIDAK cocok dengan 'notexample.com' atau 'example.com.evil.test'.
 * @param {string} hostname
 * @param {string} targetDomain
 * @returns {boolean}
 */
function matchesDomainPattern(hostname, targetDomain) {
  const h = normalizeDomain(hostname);
  const t = normalizeDomain(targetDomain);
  if (!h || !t) return false;

  return h === t || h.endsWith(`.${t}`);
}

/**
 * Ekstraksi seluruh URL dari konten pesan teks
 * Memeriksa URL Markdown [text](href) dan raw URL tanpa melakukan HTTP fetch
 * @param {string} content
 * @returns {Array<{ originalUrl: string, destinationUrl: string, isMarkdown: boolean, linkText: string }>}
 */
function extractUrlsFromContent(content) {
  if (!content || typeof content !== 'string') return [];
  const results = [];
  const seenUrls = new Set();

  // 1. Ekstraksi Markdown links [text](href) - periksa URL tujuan aktual
  const mdRegex = /\[([^\]]*)\]\(((?:https?:\/\/|[a-z0-9.-]+\.[a-z]{2,}\/)[^\s\)]+)\)/gi;
  let cleanContent = content;
  let mdMatch;
  while ((mdMatch = mdRegex.exec(content)) !== null) {
    const rawDest = mdMatch[2].trim();
    const cleanUrl = /^https?:\/\//i.test(rawDest) ? rawDest : `https://${rawDest}`;
    results.push({
      originalUrl: mdMatch[0],
      destinationUrl: cleanUrl,
      isMarkdown: true,
      linkText: mdMatch[1]
    });
    seenUrls.add(cleanUrl.toLowerCase());
  }

  // Hapus blok markdown yang sudah diproses agar teks link di dalamnya tidak ikut di-scan sebagai raw URL
  cleanContent = content.replace(mdRegex, ' ');

  // 2. Ekstraksi Raw URLs http:// atau https://
  const rawHttpRegex = /(https?:\/\/[^\s\)<>]+)/gi;
  let rawHttpMatch;
  while ((rawHttpMatch = rawHttpRegex.exec(cleanContent)) !== null) {
    const rawUrl = rawHttpMatch[1].trim().replace(/[.,;!?]+$/g, '');
    if (!seenUrls.has(rawUrl.toLowerCase())) {
      results.push({
        originalUrl: rawUrl,
        destinationUrl: rawUrl,
        isMarkdown: false,
        linkText: ''
      });
      seenUrls.add(rawUrl.toLowerCase());
    }
  }

  return results;
}

/**
 * Sanitasi URL untuk keperluan logging dan audit reason
 * Menghilangkan query parameter, credential (user:pass), token, atau session ID
 * @param {string} urlString
 * @returns {string}
 */
function sanitizeUrlForLog(urlString) {
  if (!urlString || typeof urlString !== 'string') return '';
  try {
    const parsed = new URL(urlString);
    return `${parsed.protocol}//${parsed.hostname}${parsed.pathname}`;
  } catch {
    return urlString.split('?')[0].split('#')[0];
  }
}

/**
 * Klasifikasi keamanan tautan
 * Menghasilkan LinkThreatLevel (CONFIRMED_MALICIOUS, SUSPICIOUS, SAFE)
 * @param {string} urlString
 * @param {object} config
 * @returns {{ level: string, reason: string, domain: string, sanitizedUrl: string }}
 */
function classifyLink(urlString, config = {}) {
  let parsedUrl;
  try {
    parsedUrl = new URL(urlString);
  } catch {
    return {
      level: LinkThreatLevel.SUSPICIOUS,
      reason: 'Format URL tidak valid atau mengandung karakter berbahaya',
      domain: '',
      sanitizedUrl: sanitizeUrlForLog(urlString)
    };
  }

  const hostname = parsedUrl.hostname.toLowerCase();
  const sanitizedUrl = sanitizeUrlForLog(urlString);

  // A. Periksa apakah domain masuk ke allowlist administrator
  const isAllowlisted = (config.allowlist || []).some(allowed => matchesDomainPattern(hostname, allowed));

  // B. Periksa apakah domain masuk ke blocklist administrator (CONFIRMED MALICIOUS)
  const isBlocklisted = (config.blocklist || []).some(blocked => matchesDomainPattern(hostname, blocked));

  // Domain dalam blocklist dikonfirmasi berbahaya
  if (isBlocklisted) {
    return {
      level: LinkThreatLevel.CONFIRMED_MALICIOUS,
      reason: `Domain cocok dengan blocklist administrator (${hostname})`,
      domain: hostname,
      sanitizedUrl
    };
  }

  // Jika masuk allowlist dan tidak masuk blocklist, anggap SAFE
  if (isAllowlisted) {
    return {
      level: LinkThreatLevel.SAFE,
      reason: 'Domain terdapat pada allowlist administrator',
      domain: hostname,
      sanitizedUrl
    };
  }

  // C. Analisis Pola Mencurigakan (SUSPICIOUS)
  // 1. Menggunakan IP address langsung (v4 atau v6)
  if (net.isIP(hostname) !== 0) {
    return {
      level: LinkThreatLevel.SUSPICIOUS,
      reason: 'URL menggunakan alamat IP langsung tanpa nama domain resmi',
      domain: hostname,
      sanitizedUrl
    };
  }

  // 2. Mengandung User-Info yang menyesatkan (misal: https://bank.com:secret@phishing.com)
  if (parsedUrl.username || parsedUrl.password) {
    return {
      level: LinkThreatLevel.SUSPICIOUS,
      reason: 'URL menggunakan kredensial/user-info yang berpotensi menyamarkan domain tujuan',
      domain: hostname,
      sanitizedUrl
    };
  }

  // 3. Menggunakan domain punycode (xn--) atau karakter IDN yang dapat meniru domain lain
  if (hostname.includes('xn--')) {
    return {
      level: LinkThreatLevel.SUSPICIOUS,
      reason: 'Domain menggunakan format punycode (IDN) yang berpotensi meniru domain lain (homoglyph/lookalike)',
      domain: hostname,
      sanitizedUrl
    };
  }

  // 4. Menggunakan URL shortener yang sering disalahgunakan
  if (KNOWN_SUSPICIOUS_SHORTENERS.includes(hostname)) {
    return {
      level: LinkThreatLevel.SUSPICIOUS,
      reason: `URL menggunakan pemendek tautan umum (${hostname}) yang menyamarkan tujuan akhir`,
      domain: hostname,
      sanitizedUrl
    };
  }

  // 5. Port yang tidak lazim untuk HTTP/HTTPS (port selain 80, 443, 8080, 8443)
  if (parsedUrl.port && !['80', '443', '8080', '8443'].includes(parsedUrl.port)) {
    return {
      level: LinkThreatLevel.SUSPICIOUS,
      reason: `URL menggunakan port non-standar (:${parsedUrl.port})`,
      domain: hostname,
      sanitizedUrl
    };
  }

  // Default: Link normal dan aman
  return {
    level: LinkThreatLevel.SAFE,
    reason: 'Tautan normal',
    domain: hostname,
    sanitizedUrl
  };
}

/**
 * Evaluasi seluruh URL dalam pesan Discord
 * Menentukan klasifikasi tertinggi (CONFIRMED_MALICIOUS > SUSPICIOUS > SAFE)
 * @param {string} content
 * @param {object} config
 * @returns {{ maxThreatLevel: string, findings: Array<object>, hasThreat: boolean }}
 */
function evaluateMessageContent(content, config = {}) {
  const extracted = extractUrlsFromContent(content);
  if (extracted.length === 0) {
    return { maxThreatLevel: LinkThreatLevel.SAFE, findings: [], hasThreat: false };
  }

  const findings = [];
  let maxThreatLevel = LinkThreatLevel.SAFE;

  for (const item of extracted) {
    const result = classifyLink(item.destinationUrl, config);
    findings.push({
      ...item,
      ...result
    });

    if (result.level === LinkThreatLevel.CONFIRMED_MALICIOUS) {
      maxThreatLevel = LinkThreatLevel.CONFIRMED_MALICIOUS;
    } else if (result.level === LinkThreatLevel.SUSPICIOUS && maxThreatLevel !== LinkThreatLevel.CONFIRMED_MALICIOUS) {
      maxThreatLevel = LinkThreatLevel.SUSPICIOUS;
    }
  }

  return {
    maxThreatLevel,
    findings,
    hasThreat: maxThreatLevel !== LinkThreatLevel.SAFE
  };
}

/**
 * Memeriksa apakah pengirim pesan dikecualikan dari pemeriksaan Link Guard
 * (Server Owner, Administrator, dan Role Pengecualian)
 * @param {import('discord.js').GuildMember} member
 * @param {object} config
 * @returns {boolean}
 */
function isMemberExempt(member, config = {}) {
  if (!member) return true;
  const guild = member.guild;

  // Server Owner selalu dikecualikan
  if (guild && guild.ownerId === member.id) return true;

  // Administrator selalu dikecualikan
  if (member.permissions && typeof member.permissions.has === 'function') {
    if (member.permissions.has(PermissionFlagsBits.Administrator)) return true;
  }

  // Role yang dikecualikan pada konfigurasi
  const exemptRoles = config.exemptRoleIds || [];
  if (exemptRoles.length > 0 && member.roles && member.roles.cache) {
    const hasExemptRole = exemptRoles.some(roleId => member.roles.cache.has(roleId));
    if (hasExemptRole) return true;
  }

  return false;
}

/**
 * Menangani event messageCreate dan menegakkan kebijakan keamanan Link Guard
 * @param {import('discord.js').Message} message
 * @returns {Promise<object|null>} Hasil tindakan penegakan keamanan
 */
async function handleMessageCreate(message) {
  // 1. Filter awal: Hanya periksa pesan di dalam guild
  if (!message || !message.guild || !message.channel) return null;

  // 2. Abaikan bot, webhook, dan pesan bot sendiri
  if (message.author?.bot || message.webhookId) return null;

  // 3. Muat konfigurasi Link Guard guild
  const config = getGuildLinkGuardConfig(message.guild.id);
  if (!config || config.enabled !== true) {
    return null; // Fitur nonaktif
  }

  // 4. Periksa channel pengecualian
  if (config.exemptChannelIds && config.exemptChannelIds.includes(message.channel.id)) {
    return null;
  }

  // 5. Periksa apakah member dikecualikan (Owner, Admin, Role Pengecualian)
  const member = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
  if (isMemberExempt(member, config)) {
    return null;
  }

  // 6. Evaluasi isi konten pesan
  const content = message.content || '';
  if (!content) {
    if (logger && typeof logger.debug === 'function') {
      logger.debug(
        `[LinkGuard] Pesan tidak memiliki isi teks (ID: ${message.id}, Pengirim: ${message.author?.tag || 'Unknown'}). ` +
        'Kondisi ini dapat disebabkan oleh pesan media/stiker murni tanpa teks, pesan sistem, atau belum tersinkronisasinya Privileged Message Content Intent.'
      );
    }
    return null;
  }

  const evaluation = evaluateMessageContent(content, config);
  if (!evaluation.hasThreat) {
    return null; // Pesan aman
  }

  const botMember = message.guild.members.me;
  const botPermissions = message.channel.permissionsFor ? message.channel.permissionsFor(botMember) : null;
  const hasManageMessages = botPermissions ? botPermissions.has(PermissionFlagsBits.ManageMessages) : false;
  const hasKickPermission = botMember?.permissions ? botMember.permissions.has(PermissionFlagsBits.KickMembers) : false;

  const topFinding = evaluation.findings.find(f => f.level === evaluation.maxThreatLevel) || evaluation.findings[0];
  const detectedDomain = topFinding.domain || 'Domain Tidak Dikenal';

  const executionResult = {
    guildId: message.guild.id,
    channelId: message.channel.id,
    messageId: message.id,
    authorId: message.author.id,
    authorTag: message.author.tag || message.author.username,
    threatLevel: evaluation.maxThreatLevel,
    domain: detectedDomain,
    reason: topFinding.reason,
    messageDeleted: false,
    memberKicked: false,
    userWarned: false,
    error: null,
    timestamp: new Date().toISOString()
  };

  // ==========================================
  // SKENARIO A: CONFIRMED MALICIOUS (Terbukti Berbahaya)
  // Tindakan: Hapus Pesan, Auto-Kick Member, Log ke #moderation-logs, Beritahu DM
  // ==========================================
  if (evaluation.maxThreatLevel === LinkThreatLevel.CONFIRMED_MALICIOUS) {
    logger.warn(`[LinkGuard] DETEKSI LINK BERBAHAYA di guild "${message.guild.name}": domain=${detectedDomain} user=${executionResult.authorTag}`);

    // A1. Hapus Pesan
    if (hasManageMessages) {
      try {
        await message.delete();
        executionResult.messageDeleted = true;
      } catch (delErr) {
        logger.error(`[LinkGuard] Gagal menghapus pesan berbahaya (${message.id}):`, delErr.message);
        executionResult.error = `Gagal menghapus pesan: ${delErr.message}`;
      }
    } else {
      logger.warn(`[LinkGuard] Bot tidak memiliki izin ManageMessages di channel #${message.channel.name}`);
    }

    // A2. Notifikasi DM sebelum di-kick (jika memungkinkan)
    const dmEmbed = new EmbedBuilder()
      .setColor(DANGER_COLOR)
      .setTitle('🛡️ Peringatan Keamanan Otomatis')
      .setDescription(
        `Kamu telah dikeluarkan (**kick**) dari server **${message.guild.name}** karena mengirimkan tautan dari domain yang telah diblokir demi keamanan anggota lain.\n\n` +
        `🌐 **Domain Terdeteksi:** \`${detectedDomain}\`\n` +
        `⚠️ **Alasan:** ${topFinding.reason}\n\n` +
        'Jika akun kamu sedang dibajak atau terkena malware penyebar link otomatis, segera ganti kata sandi Discord dan aktifkan Two-Factor Authentication (2FA).'
      )
      .setFooter({ text: 'Sistem Keamanan Otomatis • Discord Server Builder' })
      .setTimestamp();

    await message.author.send({ embeds: [dmEmbed] }).catch(() => {
      logger.debug(`[LinkGuard] Tidak dapat mengirim notifikasi DM ke user ${executionResult.authorTag}`);
    });

    // A3. Auto-Kick Member
    if (member && hasKickPermission && member.kickable) {
      try {
        const auditReason = `Automatic security enforcement: confirmed malicious link (domain: ${detectedDomain}, message ID: ${message.id})`;
        await member.kick(auditReason);
        executionResult.memberKicked = true;
        logger.success(`[LinkGuard] Anggota ${executionResult.authorTag} berhasil di-kick secara otomatis.`);
      } catch (kickErr) {
        logger.error(`[LinkGuard] Gagal melakukan auto-kick terhadap ${executionResult.authorTag}:`, kickErr.message);
        executionResult.error = `Gagal kick: ${kickErr.message}`;
      }
    } else {
      logger.warn(
        `[LinkGuard] Tidak dapat melakukan kick terhadap ${executionResult.authorTag}: ` +
        `hasKickPermission=${hasKickPermission}, kickable=${member?.kickable}`
      );
    }

    // A4. Catat Log ke #moderation-logs
    await logStaffActivity(message.guild, {
      executor: { id: message.client.user.id, tag: 'Sistem Link Guard (Otomatis)', displayName: 'Link Guard' },
      action: '🚨 Auto-Kick: Tautan Berbahaya Terdeteksi',
      description: `Sistem keamanan otomatis mendeteksi dan menindak pengiriman tautan berbahaya dari domain terblokir.`,
      category: '🛡️ Keamanan & Link Guard',
      color: DANGER_COLOR,
      fields: [
        { name: '👤 Pelanggar', value: `<@${message.author.id}> (\`${executionResult.authorTag}\` | ID: \`${message.author.id}\`)`, inline: true },
        { name: '💬 Channel', value: `<#${message.channel.id}>`, inline: true },
        { name: '🌐 Domain Berbahaya', value: `\`${detectedDomain}\``, inline: true },
        { name: '🗑️ Hapus Pesan', value: executionResult.messageDeleted ? '✅ Berhasil dihapus' : '❌ Gagal / Izin Kurang', inline: true },
        { name: '👢 Tindakan Kick', value: executionResult.memberKicked ? '✅ Berhasil di-kick' : '❌ Gagal / Izin Kurang / Unkickable', inline: true },
        { name: '📋 Keterangan', value: topFinding.reason, inline: false }
      ]
    }).catch(logErr => logger.error('[LinkGuard] Gagal mencatat modlog:', logErr.message));

    // Simpan riwayat insiden
    recordIncident(message.guild.id, executionResult);
    return executionResult;
  }

  // ==========================================
  // SKENARIO B: SUSPICIOUS (Mencurigakan tetapi belum terbukti berbahaya)
  // Tindakan: Hapus Pesan jika kebijakan aktif, Beri Peringatan, Log ke #moderation-logs, JANGAN KICK!
  // ==========================================
  if (evaluation.maxThreatLevel === LinkThreatLevel.SUSPICIOUS) {
    logger.warn(`[LinkGuard] Tautan mencurigakan di guild "${message.guild.name}": domain=${detectedDomain} user=${executionResult.authorTag}`);

    // B1. Hapus Pesan jika kebijakan mengharuskan
    if (config.actionOnSuspicious !== 'ignore') {
      if (hasManageMessages) {
        try {
          await message.delete();
          executionResult.messageDeleted = true;
        } catch (delErr) {
          executionResult.error = `Gagal menghapus pesan mencurigakan: ${delErr.message}`;
        }
      }
    }

    // B2. Kirim Peringatan di Channel atau DM
    const warnEmbed = new EmbedBuilder()
      .setColor(WARNING_COLOR)
      .setTitle('⚠️ Tautan Mencurigakan Terdeteksi')
      .setDescription(
        `<@${message.author.id}>, pesan kamu dihapus karena mengandung tautan yang mencurigakan.\n\n` +
        `🌐 **Indikator:** ${topFinding.reason}\n\n` +
        '*Demi keamanan komunitas, harap berhati-hati dan jangan membagikan tautan yang tidak resmi atau berpotensi membahayakan.*'
      )
      .setFooter({ text: 'Sistem Keamanan Tautan • Discord Server Builder' })
      .setTimestamp();

    try {
      const warnMsg = await message.channel.send({ embeds: [warnEmbed] });
      executionResult.userWarned = true;
      // Hapus pesan peringatan otomatis setelah 10 detik agar chat tetap rapi
      setTimeout(() => {
        warnMsg.delete().catch(() => {});
      }, 10000);
    } catch {}

    // B3. Catat Temuan ke #moderation-logs
    await logStaffActivity(message.guild, {
      executor: { id: message.client.user.id, tag: 'Sistem Link Guard (Otomatis)', displayName: 'Link Guard' },
      action: '⚠️ Peringatan: Tautan Mencurigakan',
      description: `Sistem mendeteksi tautan dengan pola tidak lazim atau mencurigakan (tidak dilakukan kick).`,
      category: '🛡️ Keamanan & Link Guard',
      color: WARNING_COLOR,
      fields: [
        { name: '👤 Pengirim', value: `<@${message.author.id}> (\`${executionResult.authorTag}\`)`, inline: true },
        { name: '💬 Channel', value: `<#${message.channel.id}>`, inline: true },
        { name: '🌐 Domain / Host', value: `\`${detectedDomain}\``, inline: true },
        { name: '🗑️ Status Pesan', value: executionResult.messageDeleted ? '✅ Berhasil dihapus' : '⚠️ Tetap ada / Tidak dihapus', inline: true },
        { name: '📋 Indikator Temuan', value: topFinding.reason, inline: false }
      ]
    }).catch(() => {});

    recordIncident(message.guild.id, executionResult);
    return executionResult;
  }

  return null;
}

/**
 * Menyimpan riwayat insiden keamanan ringkas (maksimal 20 riwayat terakhir)
 * @param {string} guildId
 * @param {object} incident
 */
function recordIncident(guildId, incident) {
  try {
    const config = getGuildLinkGuardConfig(guildId);
    const incidents = Array.isArray(config.recentIncidents) ? config.recentIncidents : [];
    incidents.unshift({
      authorId: incident.authorId,
      authorTag: incident.authorTag,
      domain: incident.domain,
      threatLevel: incident.threatLevel,
      actionTaken: incident.memberKicked ? 'kick' : (incident.messageDeleted ? 'delete' : 'warn'),
      timestamp: incident.timestamp
    });

    // Simpan maksimal 20 insiden
    config.recentIncidents = incidents.slice(0, 20);
    saveGuildLinkGuardConfig(guildId, config);
  } catch (err) {
    logger.debug('[LinkGuard] Gagal menyimpan riwayat insiden:', err.message);
  }
}

module.exports = {
  CONFIG_FILE,
  LinkThreatLevel,
  KNOWN_SUSPICIOUS_SHORTENERS,
  normalizeDomain,
  matchesDomainPattern,
  extractUrlsFromContent,
  sanitizeUrlForLog,
  classifyLink,
  evaluateMessageContent,
  isMemberExempt,
  getGuildLinkGuardConfig,
  saveGuildLinkGuardConfig,
  handleMessageCreate,
  isValidDomain
};
