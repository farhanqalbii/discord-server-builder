/**
 * Discord Server Builder Bot - Centralized Role-Based Access Control (RBAC)
 * Mengelola klasifikasi hak akses command, kategori, dan middleware validasi keamanan terpusat.
 */

const { PermissionFlagsBits } = require('discord.js');
const logger = require('./logger');

// Tingkat Hak Akses Command
const AccessLevel = {
  MEMBER: 'member',       // Semua Member (fitur umum, musik, video, info, status)
  MODERATOR: 'moderator', // Moderator & Administrator (moderasi: kick)
  ADMIN: 'admin'          // Administrator & Pemilik Server / Bot Owner
};

// Label Hak Akses untuk Tampilan Bantuan (/help)
const AccessLevelLabels = {
  [AccessLevel.MEMBER]: {
    label: 'Semua Member',
    badge: '🟢 Semua Member',
    description: 'Dapat digunakan oleh seluruh anggota server.'
  },
  [AccessLevel.MODERATOR]: {
    label: 'Moderator / Admin',
    badge: '🟡 Moderator/Admin',
    description: 'Memerlukan izin moderasi atau Administrator.'
  },
  [AccessLevel.ADMIN]: {
    label: 'Administrator',
    badge: '🔴 Administrator',
    description: 'Dikhususkan untuk Administrator atau Pemilik Server.'
  }
};

// 11 Kategori Resmi Command
const CommandCategory = {
  UMUM: 'umum',
  SERVER_INFO: 'server_info',
  SERVER_STATS: 'server_stats',
  PRAYER: 'prayer',
  MUSIC: 'music',
  VIDEO: 'video',
  SERVER_BUILDER: 'server_builder',
  ROLE_GATE: 'role_gate',
  WELCOME: 'welcome',
  MODERATION: 'moderation',
  BACKUP_AUDIT: 'backup_audit'
};

const CategoryMeta = {
  [CommandCategory.UMUM]: {
    id: CommandCategory.UMUM,
    name: 'Umum',
    icon: '🌐',
    description: 'Perintah utilitas dasar dan panduan bot.'
  },
  [CommandCategory.SERVER_INFO]: {
    id: CommandCategory.SERVER_INFO,
    name: 'Informasi Server',
    icon: 'ℹ️',
    description: 'Melihat ringkasan dan data server Discord.'
  },
  [CommandCategory.SERVER_STATS]: {
    id: CommandCategory.SERVER_STATS,
    name: 'Statistik Server',
    icon: '📊',
    description: 'Statistik dinamis jumlah member, bot, dan voice room.'
  },
  [CommandCategory.PRAYER]: {
    id: CommandCategory.PRAYER,
    name: 'Prayer Reminder',
    icon: '🕌',
    description: 'Jadwal sholat resmi Kemenag RI dan pengingat 5 waktu otomatis.'
  },
  [CommandCategory.MUSIC]: {
    id: CommandCategory.MUSIC,
    name: 'Music Player',
    icon: '🎵',
    description: 'Pemutaran audio musik di voice channel dengan kontrol antrean.'
  },
  [CommandCategory.VIDEO]: {
    id: CommandCategory.VIDEO,
    name: 'Video',
    icon: '🎬',
    description: 'Berbagi tautan dan pratinjau video dari platform resmi.'
  },
  [CommandCategory.SERVER_BUILDER]: {
    id: CommandCategory.SERVER_BUILDER,
    name: 'Setup Server',
    icon: '🏗️',
    description: 'Pembangunan struktur channel & role server secara otomatis dan aman.'
  },
  [CommandCategory.ROLE_GATE]: {
    id: CommandCategory.ROLE_GATE,
    name: 'Role Gate & Onboarding',
    icon: '🎭',
    description: 'Sistem persetujuan aturan dan pemilihan role identitas komunitas.'
  },
  [CommandCategory.WELCOME]: {
    id: CommandCategory.WELCOME,
    name: 'Welcome & Goodbye',
    icon: '👋',
    description: 'Notifikasi sambutan anggota baru dan perpisahan anggota keluar.'
  },
  [CommandCategory.MODERATION]: {
    id: CommandCategory.MODERATION,
    name: 'Moderasi',
    icon: '🛡️',
    description: 'Alat moderasi dan penegakan ketertiban server.'
  },
  [CommandCategory.BACKUP_AUDIT]: {
    id: CommandCategory.BACKUP_AUDIT,
    name: 'Backup, Restore, & Audit',
    icon: '💾',
    description: 'Pemeriksaan kesehatan server, audit permission, serta backup & restore.'
  }
};

// Registrasi Metadata Perintah
const COMMAND_REGISTRY = {
  // 1. UMUM
  'help': {
    category: CommandCategory.UMUM,
    accessLevel: AccessLevel.MEMBER,
    description: 'Menampilkan buku panduan lengkap dan daftar seluruh perintah bot.',
    usage: '/help [kategori]'
  },
  'ping': {
    category: CommandCategory.UMUM,
    accessLevel: AccessLevel.MEMBER,
    description: 'Memeriksa latensi koneksi bot dan Discord Gateway.',
    usage: '/ping'
  },

  // 2. INFORMASI SERVER
  'serverinfo': {
    category: CommandCategory.SERVER_INFO,
    accessLevel: AccessLevel.MEMBER,
    description: 'Menampilkan informasi lengkap seputar server Discord ini.',
    usage: '/serverinfo'
  },
  'football-setup': {
    category: CommandCategory.SERVER_INFO,
    accessLevel: AccessLevel.ADMIN,
    description: 'Konfigurasi pusat informasi, pengingat, dan hasil pertandingan Persib & Man City.',
    usage: '/football-setup [setup|status|test|enable|disable]'
  },

  // 3. STATISTIK SERVER
  'stats': {
    category: CommandCategory.SERVER_STATS,
    accessLevel: AccessLevel.MEMBER,
    description: 'Menampilkan ringkasan angka statistik aktual server (member, bot, voice).',
    usage: '/stats'
  },
  'stats-setup': {
    category: CommandCategory.SERVER_STATS,
    accessLevel: AccessLevel.ADMIN,
    description: 'Membuat kategori dan channel voice statistik dinamis secara otomatis.',
    usage: '/stats-setup'
  },
  'stats-refresh': {
    category: CommandCategory.SERVER_STATS,
    accessLevel: AccessLevel.ADMIN,
    description: 'Memperbarui nama channel statistik secara manual dan seketika.',
    usage: '/stats-refresh'
  },
  'stats-disable': {
    category: CommandCategory.SERVER_STATS,
    accessLevel: AccessLevel.ADMIN,
    description: 'Menonaktifkan pembaruan otomatis channel statistik dengan konfirmasi.',
    usage: '/stats-disable'
  },

  // 4. PRAYER REMINDER
  'prayer-status': {
    category: CommandCategory.PRAYER,
    accessLevel: AccessLevel.MEMBER,
    description: 'Melihat status konfigurasi jadwal sholat dan waktu sholat berikutnya (Read-Only).',
    usage: '/prayer-status'
  },
  'prayer-setup': {
    category: CommandCategory.PRAYER,
    accessLevel: AccessLevel.ADMIN,
    description: 'Menyiapkan jadwal sholat & pengingat otomatis, atau ganti kota/kabupaten kapan saja.',
    usage: '/prayer-setup daerah:<nama_kota> [channel] [aktifkan]'
  },
  'prayer-refresh': {
    category: CommandCategory.PRAYER,
    accessLevel: AccessLevel.ADMIN,
    description: 'Memperbarui pesan embed jadwal sholat di channel menggunakan data resmi terkini.',
    usage: '/prayer-refresh'
  },
  'prayer-disable': {
    category: CommandCategory.PRAYER,
    accessLevel: AccessLevel.ADMIN,
    description: 'Menonaktifkan pengiriman pengingat waktu sholat otomatis dengan konfirmasi.',
    usage: '/prayer-disable'
  },

  // 5. MUSIC PLAYER
  'play': {
    category: CommandCategory.MUSIC,
    accessLevel: AccessLevel.MEMBER,
    description: 'Memutar audio musik di voice channel dari judul lagu atau URL yang didukung.',
    usage: '/play lagu:<judul_atau_url>'
  },
  'pause': {
    category: CommandCategory.MUSIC,
    accessLevel: AccessLevel.MEMBER,
    description: 'Menjeda sementara pemutaran lagu yang sedang berjalan.',
    usage: '/pause'
  },
  'resume': {
    category: CommandCategory.MUSIC,
    accessLevel: AccessLevel.MEMBER,
    description: 'Melanjutkan kembali pemutaran lagu yang sedang dijeda.',
    usage: '/resume'
  },
  'skip': {
    category: CommandCategory.MUSIC,
    accessLevel: AccessLevel.MEMBER,
    description: 'Melewati lagu yang sedang diputar ke lagu berikutnya dalam antrean.',
    usage: '/skip'
  },
  'queue': {
    category: CommandCategory.MUSIC,
    accessLevel: AccessLevel.MEMBER,
    description: 'Melihat daftar antrean lagu saat ini.',
    usage: '/queue [halaman]'
  },
  'nowplaying': {
    category: CommandCategory.MUSIC,
    accessLevel: AccessLevel.MEMBER,
    description: 'Menampilkan detail lagu yang sedang diputar beserta progress bar.',
    usage: '/nowplaying'
  },
  'volume': {
    category: CommandCategory.MUSIC,
    accessLevel: AccessLevel.MEMBER,
    description: 'Mengatur tingkat volume pemutaran musik (1 - 100%).',
    usage: '/volume tingkat:<1-100>'
  },
  'stop': {
    category: CommandCategory.MUSIC,
    accessLevel: AccessLevel.MEMBER,
    description: 'Menghentikan pemutaran musik dan membersihkan seluruh antrean.',
    usage: '/stop'
  },
  'leave': {
    category: CommandCategory.MUSIC,
    accessLevel: AccessLevel.MEMBER,
    description: 'Mengeluarkan bot dari voice channel dan mereset sesi musik.',
    usage: '/leave'
  },

  // 6. VIDEO & REKOMENDASI
  'video': {
    category: CommandCategory.VIDEO,
    accessLevel: AccessLevel.MEMBER,
    description: 'Berbagi tautan video resmi dengan pratinjau embed dan integrasi pemutaran audio.',
    usage: '/video url:<url_video>'
  },
  'recommendation-setup': {
    category: CommandCategory.VIDEO,
    accessLevel: AccessLevel.ADMIN,
    description: 'Konfigurasi sistem rekomendasi film, series, dan drakor otomatis tanpa kuota.',
    usage: '/recommendation-setup [status|configure|enable|disable|test|settings]'
  },

  // 7. SETUP SERVER
  'setup': {
    category: CommandCategory.SERVER_BUILDER,
    accessLevel: AccessLevel.ADMIN,
    description: 'Membangun seluruh struktur channel dan role server dari template resmi pilihan.',
    usage: '/setup template:<friends|gaming|community|study|creator|minimal|custom>'
  },
  'build-preview': {
    category: CommandCategory.SERVER_BUILDER,
    accessLevel: AccessLevel.ADMIN,
    description: 'Melihat pratinjau perubahan struktur sebelum rekonsiliasi server dijalankan.',
    usage: '/build-preview template:<nama_template>'
  },
  'build-cancel': {
    category: CommandCategory.SERVER_BUILDER,
    accessLevel: AccessLevel.ADMIN,
    description: 'Membatalkan proses pembangunan server yang sedang berlangsung secara aman.',
    usage: '/build-cancel'
  },
  'channel-cleanup': {
    category: CommandCategory.SERVER_BUILDER,
    accessLevel: AccessLevel.ADMIN,
    description: 'Pembersihan eksplisit channel yang dikeluarkan dari template dengan konfirmasi.',
    usage: '/channel-cleanup'
  },
  'bot-commands-setup': {
    category: CommandCategory.SERVER_BUILDER,
    accessLevel: AccessLevel.ADMIN,
    description: 'Menyiapkan channel privat #bot-commands di bawah kategori STAFF untuk command pengurus.',
    usage: '/bot-commands-setup [staff_role:<@role>]'
  },
  'stage-setup': {
    category: CommandCategory.SERVER_BUILDER,
    accessLevel: AccessLevel.ADMIN,
    description: 'Menyiapkan kategori 📢 STAGE dan Stage Channel Diskusi secara aman dan idempoten.',
    usage: '/stage-setup'
  },

  // 8. ROLE GATE & ONBOARDING
  'role-gate-setup': {
    category: CommandCategory.ROLE_GATE,
    accessLevel: AccessLevel.ADMIN,
    description: 'Menyiapkan sistem onboarding, mengunci kategori, dan memasang panel role gate.',
    usage: '/role-gate-setup'
  },
  'role-gate-preview': {
    category: CommandCategory.ROLE_GATE,
    accessLevel: AccessLevel.ADMIN,
    description: 'Melihat rencana penguncian kategori komunitas tanpa mengubah izin Discord.',
    usage: '/role-gate-preview'
  },
  'role-gate-refresh': {
    category: CommandCategory.ROLE_GATE,
    accessLevel: AccessLevel.ADMIN,
    description: 'Memperbarui atau memuat ulang panel role gate tanpa membuat duplikat.',
    usage: '/role-gate-refresh'
  },
  'role-gate-status': {
    category: CommandCategory.ROLE_GATE,
    accessLevel: AccessLevel.ADMIN,
    description: 'Menampilkan status konfigurasi Role Gate, ID role, channel, & permission.',
    usage: '/role-gate-status'
  },

  // 9. WELCOME & GOODBYE
  'welcome-setup': {
    category: CommandCategory.WELCOME,
    accessLevel: AccessLevel.ADMIN,
    description: 'Mengonfigurasi channel welcome dan goodbye secara persisten.',
    usage: '/welcome-setup'
  },
  'welcome-test': {
    category: CommandCategory.WELCOME,
    accessLevel: AccessLevel.ADMIN,
    description: 'Menguji tampilan pesan welcome dan goodbye secara aman.',
    usage: '/welcome-test tipe:<welcome|goodbye>'
  },

  // 10. MODERASI
  'report': {
    category: CommandCategory.MODERATION,
    accessLevel: AccessLevel.MEMBER,
    description: 'Melaporkan anggota yang melanggar aturan secara privat kepada tim pengurus server.',
    usage: '/report reported_user:<user> category:<kategori> description:<kronologi> [evidence_url:<url>]'
  },
  'report-setup': {
    category: CommandCategory.MODERATION,
    accessLevel: AccessLevel.ADMIN,
    description: 'Mengonfigurasi channel privat penerima laporan anggota (#reports).',
    usage: '/report-setup channel:<#channel>'
  },
  'kick': {
    category: CommandCategory.MODERATION,
    accessLevel: AccessLevel.MODERATOR,
    description: 'Mengeluarkan anggota dari server dengan validasi hierarki role dan log moderasi.',
    usage: '/kick target:<@user> [alasan]'
  },
  'link-guard-setup': {
    category: CommandCategory.MODERATION,
    accessLevel: AccessLevel.ADMIN,
    description: 'Konfigurasi proteksi tautan berbahaya, kelola blocklist/allowlist domain, dan aturan moderasi.',
    usage: '/link-guard-setup [subcommand]'
  },

  // 11. BACKUP, RESTORE, & AUDIT
  'server-backup': {
    category: CommandCategory.BACKUP_AUDIT,
    accessLevel: AccessLevel.ADMIN,
    description: 'Menyimpan snapshot struktur role, kategori, dan channel server ke file JSON lokal.',
    usage: '/server-backup'
  },
  'server-restore': {
    category: CommandCategory.BACKUP_AUDIT,
    accessLevel: AccessLevel.ADMIN,
    description: 'Memulihkan struktur server dari snapshot backup secara non-destruktif.',
    usage: '/server-restore'
  },
  'server-audit': {
    category: CommandCategory.BACKUP_AUDIT,
    accessLevel: AccessLevel.ADMIN,
    description: 'Pemindaian read-only komprehensif struktur server terhadap kesiapan template.',
    usage: '/server-audit [template]'
  },
  'server-scan': {
    category: CommandCategory.BACKUP_AUDIT,
    accessLevel: AccessLevel.ADMIN,
    description: 'Alias cepat untuk pemindaian read-only audit struktur server.',
    usage: '/server-scan'
  }
};

/**
 * Memeriksa apakah user adalah Bot Owner yang dikonfigurasi di environment
 * @param {string} userId 
 * @returns {boolean}
 */
function isConfiguredBotOwner(userId) {
  if (!userId) return false;
  const ownerId = process.env.BOT_OWNER_ID || process.env.OWNER_ID;
  if (!ownerId || ownerId.trim() === '') return false;
  return ownerId.split(',').map(s => s.trim()).includes(userId);
}

/**
 * Middleware terpusat untuk memvalidasi hak akses command sebelum dieksekusi
 * @param {import('discord.js').ChatInputCommandInteraction} interaction 
 * @param {object} command 
 * @returns {{ isAllowed: boolean, reason?: string, requiredLevel?: string }}
 */
function validateCommandAccess(interaction, command) {
  const commandName = command?.data?.name || interaction.commandName;
  const meta = COMMAND_REGISTRY[commandName] || {
    category: CommandCategory.UMUM,
    accessLevel: command?.accessLevel || AccessLevel.ADMIN
  };

  const accessLevel = command?.accessLevel || meta.accessLevel;

  // 1. Akses MEMBER: diizinkan untuk semua anggota
  if (accessLevel === AccessLevel.MEMBER) {
    return { isAllowed: true, requiredLevel: accessLevel };
  }

  const { member, guild, user } = interaction;
  if (!member || !guild) {
    return {
      isAllowed: false,
      reason: 'Perintah ini hanya dapat dijalankan di dalam server Discord (bukan DM).',
      requiredLevel: accessLevel
    };
  }

  // 2. Pemeriksaan Bot Owner atau Server Owner
  const isServerOwner = guild.ownerId === member.id;
  const isBotOwner = isConfiguredBotOwner(user?.id);

  if (isServerOwner || isBotOwner) {
    return { isAllowed: true, requiredLevel: accessLevel };
  }

  // 3. Akses MODERATOR: memerlukan izin KickMembers atau Administrator
  if (accessLevel === AccessLevel.MODERATOR) {
    const hasKick = member.permissions.has(PermissionFlagsBits.KickMembers);
    const hasAdmin = member.permissions.has(PermissionFlagsBits.Administrator);

    if (!hasKick && !hasAdmin) {
      return {
        isAllowed: false,
        reason: 'Kamu harus memiliki izin **Kick Members (Keluarkan Anggota)** atau **Administrator** untuk menjalankan perintah ini.',
        requiredLevel: accessLevel
      };
    }

    return { isAllowed: true, requiredLevel: accessLevel };
  }

  // 4. Akses ADMIN: mewajibkan hak akses Administrator
  if (accessLevel === AccessLevel.ADMIN) {
    const hasAdmin = member.permissions.has(PermissionFlagsBits.Administrator);
    if (!hasAdmin) {
      return {
        isAllowed: false,
        reason: 'Perintah ini dikhususkan untuk **Administrator** atau **Pemilik Server**. Kamu tidak memiliki izin yang diperlukan untuk menjalankan perintah ini.',
        requiredLevel: accessLevel
      };
    }

    return { isAllowed: true, requiredLevel: accessLevel };
  }

  return { isAllowed: true, requiredLevel: accessLevel };
}

/**
 * Mengambil metadata perintah berdasarkan nama
 * @param {string} commandName 
 * @returns {object|null}
 */
function getCommandMetadata(commandName) {
  return COMMAND_REGISTRY[commandName] || null;
}

/**
 * Mengambil daftar seluruh metadata perintah yang dikelompokkan per kategori
 * @returns {Record<string, Array<object>>}
 */
function getAllCommandsByCategory() {
  const grouped = {};
  for (const catId of Object.values(CommandCategory)) {
    grouped[catId] = [];
  }

  for (const [name, meta] of Object.entries(COMMAND_REGISTRY)) {
    if (grouped[meta.category]) {
      grouped[meta.category].push({
        name,
        ...meta
      });
    }
  }

  return grouped;
}

module.exports = {
  AccessLevel,
  AccessLevelLabels,
  CommandCategory,
  CategoryMeta,
  COMMAND_REGISTRY,
  isConfiguredBotOwner,
  validateCommandAccess,
  getCommandMetadata,
  getAllCommandsByCategory
};
