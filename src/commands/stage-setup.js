/**
 * Discord Server Builder Bot - /stage-setup Command
 * Menyiapkan kategori 📢 STAGE dan Stage Channel Diskusi secara aman,
 * idempoten, dan non-destruktif tanpa mengubah struktur server lama.
 */

const {
  SlashCommandBuilder,
  EmbedBuilder,
  ChannelType,
  PermissionFlagsBits
} = require('discord.js');
const { AccessLevel, CommandCategory, validateCommandAccess } = require('../utils/rbac');
const { normalizeName, findRoleMatch } = require('../builders/matchingUtils');
const { logStaffActivity, SUCCESS_COLOR, WARNING_COLOR, DANGER_COLOR } = require('../services/modLogService');
const logger = require('../utils/logger');

const STAGE_CATEGORY_NAME = '📢 STAGE';
const STAGE_CHANNEL_NAME = 'Diskusi';

/**
 * Menerjemahkan ChannelType Discord.js menjadi label yang mudah dipahami
 * @param {number} type
 * @returns {string}
 */
function getChannelTypeName(type) {
  switch (type) {
    case ChannelType.GuildText:
      return 'Text Channel (GuildText)';
    case ChannelType.GuildVoice:
      return 'Voice Channel biasa (GuildVoice)';
    case ChannelType.GuildCategory:
      return 'Kategori (GuildCategory)';
    case ChannelType.GuildStageVoice:
      return 'Stage Channel (GuildStageVoice)';
    case ChannelType.GuildAnnouncement:
      return 'Announcement Channel';
    case ChannelType.GuildForum:
      return 'Forum Channel';
    default:
      return `Channel (Type: ${type})`;
  }
}

/**
 * Mencari kategori STAGE yang sudah ada di server (exact / normalized)
 * @param {import('discord.js').Guild} guild
 * @returns {import('discord.js').CategoryChannel|null}
 */
function findStageCategory(guild) {
  if (!guild || !guild.channels?.cache) return null;
  const channelList = typeof guild.channels.cache.values === 'function'
    ? Array.from(guild.channels.cache.values())
    : (Array.isArray(guild.channels.cache) ? guild.channels.cache : []);

  return channelList.find(c => {
    if (!c || c.type !== ChannelType.GuildCategory || !c.name) return false;
    const norm = normalizeName(c.name);
    return norm === 'stage' || c.name.toUpperCase().includes('STAGE');
  }) || null;
}

/**
 * Mencari channel bernama Diskusi (exact / normalized)
 * @param {import('discord.js').Guild} guild
 * @param {string|null} [parentId=null] - Filter parent kategori tertentu jika ada
 * @returns {import('discord.js').GuildChannel|null}
 */
function findDiskusiChannel(guild, parentId = null) {
  if (!guild || !guild.channels?.cache) return null;
  const channelList = typeof guild.channels.cache.values === 'function'
    ? Array.from(guild.channels.cache.values())
    : (Array.isArray(guild.channels.cache) ? guild.channels.cache : []);

  return channelList.find(c => {
    if (!c || !c.name) return false;
    const isDiskusi = normalizeName(c.name) === 'diskusi' || c.name.toLowerCase() === 'diskusi';
    if (!isDiskusi) return false;
    if (parentId !== null) {
      return c.parentId === parentId;
    }
    return true;
  }) || null;
}

/**
 * Membangun permission overwrites untuk Kategori 📢 STAGE
 * @param {import('discord.js').Guild} guild
 * @param {import('discord.js').GuildMember|null} me
 * @param {object} roles
 * @returns {Array<object>}
 */
function buildCategoryOverwrites(guild, me, roles = {}) {
  const overwrites = [
    {
      id: guild.roles.everyone.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.Connect
      ]
    }
  ];

  if (roles.member && roles.member.id !== guild.roles.everyone.id) {
    overwrites.push({
      id: roles.member.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.Connect
      ]
    });
  }

  if (roles.moderator) {
    overwrites.push({
      id: roles.moderator.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.Connect,
        PermissionFlagsBits.MuteMembers,
        PermissionFlagsBits.MoveMembers,
        PermissionFlagsBits.ManageChannels
      ]
    });
  }

  if (roles.admin) {
    overwrites.push({
      id: roles.admin.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.Connect,
        PermissionFlagsBits.MuteMembers,
        PermissionFlagsBits.MoveMembers,
        PermissionFlagsBits.ManageChannels
      ]
    });
  }

  if (me) {
    overwrites.push({
      id: me.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.Connect,
        PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.MuteMembers,
        PermissionFlagsBits.MoveMembers
      ]
    });
  }

  return overwrites;
}

/**
 * Membangun permission overwrites untuk Stage Channel Diskusi
 * - Audience (@everyone & Member): ViewChannel, Connect, RequestToSpeak diizinkan; Speak dilarang tanpa izin
 * - Stage Moderator (Moderator, Admin, Bot): Speak, MuteMembers, MoveMembers, ManageChannels, RequestToSpeak diizinkan
 * - Muted: Speak & RequestToSpeak ditolak
 * @param {import('discord.js').Guild} guild
 * @param {import('discord.js').GuildMember|null} me
 * @param {object} roles
 * @returns {Array<object>}
 */
function buildStageOverwrites(guild, me, roles = {}) {
  const overwrites = [
    {
      id: guild.roles.everyone.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.Connect,
        PermissionFlagsBits.RequestToSpeak
      ],
      deny: [
        PermissionFlagsBits.Speak
      ]
    }
  ];

  if (roles.member && roles.member.id !== guild.roles.everyone.id) {
    overwrites.push({
      id: roles.member.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.Connect,
        PermissionFlagsBits.RequestToSpeak
      ],
      deny: [
        PermissionFlagsBits.Speak
      ]
    });
  }

  if (roles.moderator) {
    overwrites.push({
      id: roles.moderator.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.Connect,
        PermissionFlagsBits.Speak,
        PermissionFlagsBits.MuteMembers,
        PermissionFlagsBits.MoveMembers,
        PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.RequestToSpeak
      ]
    });
  }

  if (roles.admin) {
    overwrites.push({
      id: roles.admin.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.Connect,
        PermissionFlagsBits.Speak,
        PermissionFlagsBits.MuteMembers,
        PermissionFlagsBits.MoveMembers,
        PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.RequestToSpeak
      ]
    });
  }

  if (me) {
    overwrites.push({
      id: me.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.Connect,
        PermissionFlagsBits.Speak,
        PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.MuteMembers,
        PermissionFlagsBits.MoveMembers,
        PermissionFlagsBits.RequestToSpeak
      ]
    });
  }

  if (roles.muted) {
    overwrites.push({
      id: roles.muted.id,
      deny: [
        PermissionFlagsBits.Speak,
        PermissionFlagsBits.RequestToSpeak
      ]
    });
  }

  return overwrites;
}

module.exports = {
  accessLevel: AccessLevel.ADMIN,
  category: CommandCategory.SERVER_BUILDER,

  data: new SlashCommandBuilder()
    .setName('stage-setup')
    .setDescription('Siapkan kategori 📢 STAGE dan Stage Channel Diskusi secara aman.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  getChannelTypeName,
  findStageCategory,
  findDiskusiChannel,
  buildCategoryOverwrites,
  buildStageOverwrites,

  async execute(interaction) {
    const { guild, user } = interaction;
    if (!guild) {
      return interaction.reply({
        content: '❌ Perintah `/stage-setup` hanya dapat dijalankan di dalam server Discord.',
        ephemeral: true
      });
    }

    // Acknowledge interaksi segera (< 3 detik) sebelum proses asynchronous
    await interaction.deferReply({ ephemeral: true });

    // 1. Validasi Hak Akses Pengguna (Administrator / Server Owner)
    const accessCheck = validateCommandAccess(interaction, module.exports);
    if (!accessCheck.isAllowed) {
      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(DANGER_COLOR)
            .setTitle('❌ Akses Ditolak')
            .setDescription(accessCheck.reason || 'Perintah ini dikhususkan untuk Administrator atau Pemilik Server.')
        ]
      });
    }

    // 2. Validasi Izin Bot (ManageChannels)
    const me = guild.members?.me;
    if (me && typeof me.permissions?.has === 'function') {
      if (!me.permissions.has(PermissionFlagsBits.ManageChannels)) {
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(DANGER_COLOR)
              .setTitle('❌ Izin Bot Tidak Mencukupi')
              .setDescription(
                'Bot memerlukan izin **Manage Channels (Kelola Saluran)** untuk membuat atau mengonfigurasi kategori STAGE dan Stage Channel Diskusi.\n\n' +
                'Pastikan role bot memiliki izin **Manage Channels** di pengaturan server.'
              )
              .setFooter({ text: 'Discord Server Builder • Keamanan Izin Bot' })
          ]
        });
      }
    }

    // 3. Validasi Persyaratan Community Server
    // Discord REST API mewajibkan fitur Community aktif sebelum Stage Channel (GuildStageVoice) dapat dibuat
    const hasCommunity = Array.isArray(guild.features)
      ? guild.features.includes('COMMUNITY')
      : (typeof guild.features?.has === 'function' ? guild.features.has('COMMUNITY') : false);

    if (!hasCommunity) {
      logger.warn(`[StageSetup] Percobaan /stage-setup di server non-komunitas: "${guild.name}" (ID: ${guild.id})`);
      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(WARNING_COLOR)
            .setTitle('⚠️ Persyaratan Community Server Belum Terpenuhi')
            .setDescription(
              'Discord mewajibkan server mengaktifkan fitur **Community Server** sebelum Stage Channel (`GuildStageVoice`) dapat dibuat dan dioperasikan.\n\n' +
              '**Cara Mengaktifkan Community Server di Discord:**\n' +
              '1. Buka **Server Settings (Pengaturan Server)** di Discord.\n' +
              '2. Pada menu kiri, pilih **Enable Community (Aktifkan Komunitas)**.\n' +
              '3. Klik tombol *Get Started* dan selesaikan tahapan verifikasi Discord.\n\n' +
              '🛡️ **Penting:** Sistem menghentikan pembuatan Stage Channel dan mematuhi aturan untuk **TIDAK** menggantinya secara diam-diam dengan Voice Channel biasa.'
            )
            .setFooter({ text: 'Discord Server Builder • Keamanan Stage Channel' })
            .setTimestamp()
        ]
      });
    }

    // 4. Deteksi Saluran & Konflik Resource
    const channelList = typeof guild.channels?.cache?.values === 'function'
      ? Array.from(guild.channels.cache.values())
      : (Array.isArray(guild.channels?.cache) ? guild.channels.cache : []);

    // A. Periksa Kategori STAGE
    const stageCandidates = channelList.filter(c => {
      if (!c || !c.name) return false;
      const norm = normalizeName(c.name);
      return norm === 'stage' || c.name.toUpperCase().includes('STAGE');
    });

    const conflictingStage = stageCandidates.find(c => c.type !== ChannelType.GuildCategory);
    let existingStageCategory = stageCandidates.find(c => c.type === ChannelType.GuildCategory) || null;

    if (conflictingStage && !existingStageCategory) {
      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(DANGER_COLOR)
            .setTitle('❌ Konflik Tipe Resource Kategori')
            .setDescription(
              `Ditemukan konflik: Saluran bernama **${conflictingStage.name}** sudah ada di server, namun bertipe **${getChannelTypeName(conflictingStage.type)}**, bukan Kategori (\`GuildCategory\`).\n\n` +
              'Sistem mematuhi aturan non-destruktif untuk tidak menghapus atau mengubah resource tersebut secara otomatis. Harap ubah nama atau rapikan saluran tersebut secara manual.'
            )
            .setFooter({ text: 'Discord Server Builder • Keamanan Non-Destruktif' })
        ]
      });
    }

    // B. Periksa Channel Diskusi
    const diskusiCandidates = channelList.filter(c => {
      if (!c || !c.name) return false;
      return normalizeName(c.name) === 'diskusi' || c.name.toLowerCase() === 'diskusi';
    });

    // Cek apakah ada channel Diskusi di LUAR kategori STAGE
    const externalDiskusi = diskusiCandidates.find(c => {
      if (existingStageCategory && c.parentId === existingStageCategory.id) return false;
      return true;
    });

    if (externalDiskusi) {
      const parentCat = channelList.find(c => c.id === externalDiskusi.parentId);
      const parentName = parentCat ? parentCat.name : 'Root (Tanpa Kategori)';
      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(DANGER_COLOR)
            .setTitle('❌ Konflik Channel Diskusi')
            .setDescription(
              `Ditemukan konflik: Saluran bernama **${externalDiskusi.name}** sudah ada di server (di bawah kategori **${parentName}**) dengan tipe **${getChannelTypeName(externalDiskusi.type)}**.\n\n` +
              'Sesuai ketentuan, Stage Channel `Diskusi` harus berada di bawah kategori `📢 STAGE` dan tidak boleh dimasukkan ke kategori lain (termasuk `VOICE LOUNGE`).\n\n' +
              'Bot mematuhi aturan non-destruktif untuk tidak memindahkan, menghapus, atau mengubah channel yang sudah ada secara otomatis.'
            )
            .setFooter({ text: 'Discord Server Builder • Keamanan Non-Destruktif' })
        ]
      });
    }

    // Cek apakah ada channel Diskusi di DALAM kategori STAGE yang tipenya BUKAN GuildStageVoice
    if (existingStageCategory) {
      const internalDiskusi = diskusiCandidates.find(c => c.parentId === existingStageCategory.id);
      if (internalDiskusi && internalDiskusi.type !== ChannelType.GuildStageVoice) {
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(DANGER_COLOR)
              .setTitle('❌ Konflik Tipe Channel Diskusi')
              .setDescription(
                `Saluran **${internalDiskusi.name}** sudah ada di kategori **${existingStageCategory.name}**, namun bertipe **${getChannelTypeName(internalDiskusi.type)}**, bukan Stage Channel (\`GuildStageVoice\`).\n\n` +
                'Bot mematuhi aturan non-destruktif untuk tidak menghapus atau mengubah tipe channel secara otomatis.'
              )
              .setFooter({ text: 'Discord Server Builder • Keamanan Non-Destruktif' })
          ]
        });
      }
    }

    // 5. Resolusi Role Server untuk Overwrites
    const rolesCache = guild.roles?.cache || new Map();
    const memberRole = findRoleMatch(rolesCache, { name: 'Member' })?.match ||
      (typeof rolesCache.find === 'function' ? rolesCache.find(r => r.name.toLowerCase() === 'member') : null);
    const modRole = findRoleMatch(rolesCache, { name: 'Moderator' })?.match ||
      (typeof rolesCache.find === 'function' ? rolesCache.find(r => r.name.toLowerCase() === 'moderator') : null);
    const adminRole = findRoleMatch(rolesCache, { name: 'Administrator' })?.match ||
      (typeof rolesCache.find === 'function' ? rolesCache.find(r => r.name.toLowerCase() === 'administrator') : null);
    const mutedRole = findRoleMatch(rolesCache, { name: 'Muted' })?.match ||
      (typeof rolesCache.find === 'function' ? rolesCache.find(r => r.name.toLowerCase() === 'muted') : null);

    const rolesContext = { member: memberRole, moderator: modRole, admin: adminRole, muted: mutedRole };

    // 6. Eksekusi Pembuatan / Penggunaan Kategori STAGE
    let stageCategory = existingStageCategory;
    let categoryAction = 'reused';

    if (!stageCategory) {
      try {
        const categoryOverwrites = buildCategoryOverwrites(guild, me, rolesContext);
        stageCategory = await guild.channels.create({
          name: STAGE_CATEGORY_NAME,
          type: ChannelType.GuildCategory,
          permissionOverwrites: categoryOverwrites,
          reason: 'Setup Kategori STAGE oleh Administrator via /stage-setup'
        });
        categoryAction = 'created';
        logger.success(`[StageSetup] Kategori "${stageCategory.name}" berhasil dibuat di server "${guild.name}" (ID: ${guild.id})`);
      } catch (catErr) {
        logger.error(`[StageSetup] Gagal membuat kategori STAGE di server "${guild.name}":`, catErr.message);
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(DANGER_COLOR)
              .setTitle('❌ Gagal Membuat Kategori STAGE')
              .setDescription(`Terjadi kesalahan teknis saat membuat kategori **📢 STAGE**:\n**${catErr.message}**`)
              .setFooter({ text: 'Discord Server Builder • Stage Setup Engine' })
          ]
        });
      }
    }

    // 7. Eksekusi Pembuatan / Penggunaan Stage Channel Diskusi
    let stageChannel = diskusiCandidates.find(c =>
      c.parentId === stageCategory.id && c.type === ChannelType.GuildStageVoice
    ) || null;
    let channelAction = 'reused';

    if (!stageChannel) {
      try {
        const stageOverwrites = buildStageOverwrites(guild, me, rolesContext);
        stageChannel = await guild.channels.create({
          name: STAGE_CHANNEL_NAME,
          type: ChannelType.GuildStageVoice,
          parent: stageCategory.id,
          topic: 'Panggung diskusi dan sharing komunitas.',
          permissionOverwrites: stageOverwrites,
          reason: 'Setup Stage Channel Diskusi oleh Administrator via /stage-setup'
        });
        channelAction = 'created';
        logger.success(`[StageSetup] Stage Channel "#${stageChannel.name}" berhasil dibuat di server "${guild.name}" (ID: ${guild.id})`);
      } catch (chErr) {
        logger.error(`[StageSetup] Gagal membuat Stage Channel Diskusi di server "${guild.name}":`, chErr.message);
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(DANGER_COLOR)
              .setTitle('❌ Gagal Membuat Stage Channel Diskusi')
              .setDescription(
                `Kategori **${stageCategory.name}** berhasil dipersiapkan, namun pembuatan Stage Channel **Diskusi** mengalami kegagalan:\n` +
                `**${chErr.message}**\n\n` +
                'Pastikan bot memiliki izin yang cukup dan server memenuhi seluruh persyaratan Discord.'
              )
              .setFooter({ text: 'Discord Server Builder • Stage Setup Engine' })
          ]
        });
      }
    }

    // 8. Log Aktivitas Staf (Non-blocking & Safe)
    try {
      await logStaffActivity(guild, {
        executor: user,
        action: '📢 Setup Stage Channel',
        description: `Kategori **${stageCategory.name}** (${categoryAction}) dan Stage Channel **#${stageChannel.name}** (${channelAction}) telah disiapkan.`,
        color: SUCCESS_COLOR
      }).catch((logErr) => {
        logger.warn(`[StageSetup] Gagal mengirim log aktivitas staf: ${logErr.message}`);
      });
    } catch (logErr) {
      logger.warn(`[StageSetup] Gagal mencatat log aktivitas staf: ${logErr.message}`);
    }

    // 9. Kirim Laporan Berhasil (Ephemeral)
    const successEmbed = new EmbedBuilder()
      .setColor(SUCCESS_COLOR)
      .setTitle('📢 Penyiapan Kategori STAGE & Stage Channel Selesai')
      .setDescription(
        'Kategori dan Stage Channel diskusi telah berhasil dikonfigurasi secara aman dan non-destruktif.\n\n' +
        '📋 **Detail Resource:**\n' +
        `• **Kategori:** ${categoryAction === 'created' ? '✅ Berhasil Dibuat' : '♻️ Sudah Tersedia (Digunakan Kembali)'} — **${stageCategory.name}**\n` +
        `• **Stage Channel:** ${channelAction === 'created' ? '✅ Berhasil Dibuat' : '♻️ Sudah Tersedia (Digunakan Kembali)'} — **#${stageChannel.name}**\n` +
        `• **Tipe Saluran:** \`ChannelType.GuildStageVoice\` (Stage Channel)\n` +
        `• **Parent Category:** \`${stageCategory.name}\` (ID: \`${stageCategory.id}\`)\n` +
        '• **Syarat Community Server:** ✅ Terpenuhi (Fitur Komunitas Aktif)\n\n' +
        '🔒 **Konfigurasi Izin (Permissions):**\n' +
        '• **Audience (@everyone & Member):** Dapat melihat saluran, masuk (*connect*), dan meminta izin bicara (*request to speak / angkat tangan*). Izin berbicara langsung (*Speak*) dinonaktifkan.\n' +
        '• **Stage Moderator (Moderator & Admin):** Memiliki izin berbicara, memoderasi panggung (*Mute Members, Move Members, Manage Channels*).\n' +
        '• **Bot:** Memiliki izin lengkap untuk mengelola panggung.\n\n' +
        '🛡️ **Catatan Keamanan & Integritas:**\n' +
        '• Kategori `VOICE LOUNGE` dan saluran suara lainnya (`My Sayang\'s Room`, `Chill Room`, `Gaming Room`, `AFK`) **sama sekali tidak diubah**.\n' +
        '• Struktur server dan konfigurasi fitur lain tetap terjaga.'
      )
      .setFooter({ text: 'Discord Server Builder • Stage Setup Engine' })
      .setTimestamp();

    return interaction.editReply({
      embeds: [successEmbed]
    });
  }
};
