/**
 * Discord Server Builder Bot - Role Gate & Onboarding Service
 * Menangani alur verifikasi aturan, pemberian role Member, dan pemilihan role identitas eksklusif.
 */

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  PermissionFlagsBits,
  ChannelType
} = require('discord.js');
const {
  getRoleGateConfig,
  saveRoleGateConfig,
  resolveRoleGateChannel,
  resolveMemberRole,
  resolveChoiceRoles,
  resolveRulesChannel
} = require('./roleGateConfig');
const { normalizeName } = require('../builders/matchingUtils');
const logger = require('../utils/logger');

const COLOR_PRIMARY = 0x5865F2; // Discord Blurple
const COLOR_SUCCESS = 0x2ECC71; // Emerald Green
const COLOR_ERROR = 0xE74C3C;   // Red
const COLOR_GOLD = 0xF1C40F;    // Gold

// 10 Aturan Resmi Komunitas
const SERVER_RULES = [
  {
    number: 1,
    title: 'Saling Menghormati',
    rule: 'Saling menghormati dan tidak melakukan bullying, pelecehan, atau diskriminasi.'
  },
  {
    number: 2,
    title: 'Anti-Spam & Flood',
    rule: 'Tidak melakukan spam, flood, atau mention berlebihan.'
  },
  {
    number: 3,
    title: 'Kesesuaian Channel',
    rule: 'Menggunakan channel sesuai fungsinya.'
  },
  {
    number: 4,
    title: 'Menjaga Privasi',
    rule: 'Menjaga privasi dan tidak menyebarkan informasi pribadi tanpa izin.'
  },
  {
    number: 5,
    title: 'Keamanan Akun & Komunitas',
    rule: 'Tidak melakukan scam, phishing, atau menyebarkan malware.'
  },
  {
    number: 6,
    title: 'Konten Bersih & Legal',
    rule: 'Tidak mengirim konten NSFW, ilegal, atau melanggar aturan Discord.'
  },
  {
    number: 7,
    title: 'Izin Promosi',
    rule: 'Tidak melakukan promosi tanpa izin.'
  },
  {
    number: 8,
    title: 'Ketertiban Voice Channel',
    rule: 'Menggunakan voice channel dengan tertib.'
  },
  {
    number: 9,
    title: 'Hormati Staf & Saluran Laporan',
    rule: 'Menghormati staf dan menggunakan jalur laporan yang sesuai.'
  },
  {
    number: 10,
    title: 'Kepatuhan Regulasi Discord',
    rule: 'Mematuhi Discord Terms of Service dan Community Guidelines.'
  }
];

// Custom IDs stabil untuk tombol persisten
const CUSTOM_IDS = {
  AGREE_RULES: 'role_gate_agree_rules',
  CHOICE_MALE: 'role_choice_male',
  CHOICE_WONG_IRENG: 'role_choice_wong_ireng', // Kompatibilitas tombol persisten lama di server
  CHOICE_FEMALE: 'role_choice_female'
};

// Rate-limiting / deduplikasi klik tombol dalam hitungan detik
const activeClicks = new Set();

/**
 * Membuat Embed Peraturan Resmi Komunitas (10 Aturan Server)
 * @param {import('discord.js').Guild} guild 
 * @param {import('discord.js').TextChannel|null} [roleGateChannel]
 * @returns {import('discord.js').EmbedBuilder}
 */
function createServerRulesEmbed(guild, roleGateChannel = null) {
  const roleGate = roleGateChannel || resolveRoleGateChannel(guild);
  const verifyMention = roleGate ? `<#${roleGate.id}>` : '`#pilih-role`';

  const rulesText = SERVER_RULES.map(r => {
    return `**${r.number}. ${r.title}**\n${r.rule}`;
  }).join('\n\n');

  const embed = new EmbedBuilder()
    .setColor(COLOR_PRIMARY)
    .setTitle(`📜 Peraturan Komunitas — ${guild.name}`)
    .setDescription(
      `Selamat datang di **${guild.name}**! 🎉\n\n` +
      `Demi menciptakan komunitas yang asyik, aman, dan nyaman untuk semua anggota, seluruh member diharapkan memahami dan mematuhi 10 peraturan utama berikut:\n\n` +
      rulesText + '\n\n' +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `👉 **Buka Akses Komunitas:**\n` +
      `Setelah membaca dan memahami peraturan di atas, silakan tekan tombol **✅ Setuju & Buka Akses** pada panel di bawah ini untuk membuka akses komunitas, lalu pilih role identitas kamu di ${verifyMention}!`
    )
    .setFooter({ text: `${guild.name} • Official Server Rules` })
    .setTimestamp();

  return embed;
}

/**
 * Membuat Embed dan Komponen Panel Persetujuan Aturan (Ditempatkan di #rules)
 * @param {import('discord.js').Guild} guild 
 * @param {import('discord.js').TextChannel|null} [roleGateChannel] 
 */
function createRulesAgreementPanel(guild, roleGateChannel = null) {
  const roleGate = roleGateChannel || resolveRoleGateChannel(guild);
  const roleGateMention = roleGate ? `<#${roleGate.id}>` : '`#pilih-role`';

  const embed = new EmbedBuilder()
    .setColor(COLOR_PRIMARY)
    .setTitle('Sebelum Masuk, Kenalan Dulu! 🎉')
    .setDescription(
      `Selamat datang di **${guild.name}**!\n\n` +
      `Agar suasana tongkrongan tetap asyik, aman, dan nyaman untuk semua orang, mohon perhatikan panduan verifikasi berikut:\n\n` +
      `📜 **Wajib Membaca & Menyetujui Peraturan:**\n` +
      `Seluruh anggota wajib membaca dan menyetujui 10 peraturan resmi komunitas di atas. Dengan bergabung, kamu diharapkan saling menghargai sesama teman dan menjaga kenyamanan bersama.\n\n` +
      `🔓 **Buka Akses Komunitas:**\n` +
      `Tekan tombol hijau **✅ Setuju & Buka Akses** di bawah ini untuk menyetujui peraturan. Bot akan secara otomatis memberikan role **Member** dan membuka seluruh channel obrolan komunitas untukmu!\n\n` +
      `🎭 **Langkah Selanjutnya:**\n` +
      `Setelah membuka akses, silakan menuju channel ${roleGateMention} untuk memilih salah satu role identitas komunitas (**Male** atau **Female**).`
    )
    .setFooter({ text: `${guild.name} • Onboarding & Verification System` })
    .setTimestamp();

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(CUSTOM_IDS.AGREE_RULES)
      .setLabel('✅ Setuju & Buka Akses')
      .setStyle(ButtonStyle.Success)
  );

  return { embeds: [embed], components: [row] };
}

/**
 * Membuat Embed dan Komponen Panel Pemilihan Role Identitas Eksklusif (Ditempatkan di #pilih-role)
 * Pilihan role: 'Male' (♂️) dan 'Female' (♀️)
 * @param {import('discord.js').Guild} guild 
 * @param {import('discord.js').TextChannel|null} [rulesChannel]
 */
function createRoleChoicePanel(guild, rulesChannel = null) {
  const rules = rulesChannel || resolveRulesChannel(guild);
  const rulesMention = rules ? `<#${rules.id}>` : '`#rules`';

  const embed = new EmbedBuilder()
    .setColor(COLOR_GOLD)
    .setTitle('🎭 Pilih Role Identitas Komunitas')
    .setDescription(
      `Setelah memiliki role **Member**, silakan pilih salah satu role identitas di bawah ini:\n\n` +
      `1. ♂️ **Male**\n` +
      `2. ♀️ **Female**\n\n` +
      `📌 **Ketentuan Penting:**\n` +
      `• Kamu harus membaca dan menyetujui peraturan di ${rulesMention} terlebih dahulu untuk mendapatkan role **Member** sebelum dapat memilih role identitas.\n` +
      `• Kedua role ini bersifat **saling eksklusif** (kamu hanya dapat memiliki salah satu pada satu waktu).\n` +
      `• Mengganti pilihan role tidak akan menghapus role akses **Member** kamu.\n` +
      `• Klik tombol role yang diinginkan untuk memilih atau mengganti pilihan.`
    )
    .setFooter({ text: `${guild.name} • Identitas Komunitas` });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(CUSTOM_IDS.CHOICE_MALE)
      .setLabel('Male')
      .setEmoji('♂️')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(CUSTOM_IDS.CHOICE_FEMALE)
      .setLabel('Female')
      .setEmoji('♀️')
      .setStyle(ButtonStyle.Primary)
  );

  return { embeds: [embed], components: [row] };
}

/**
 * Membuat Embed Pemberitahuan Migrasi untuk pesan persetujuan lama di #pilih-role
 * Pesan lama tidak dihapus, melainkan dikonversi menjadi petunjuk menuju #rules tanpa tombol.
 * @param {import('discord.js').Guild} guild 
 * @param {import('discord.js').TextChannel|null} [rulesChannel]
 */
function createLegacyRedirectNotice(guild, rulesChannel = null) {
  const rules = rulesChannel || resolveRulesChannel(guild);
  const rulesMention = rules ? `<#${rules.id}>` : '`#rules`';

  const embed = new EmbedBuilder()
    .setColor(COLOR_PRIMARY)
    .setTitle('ℹ️ Alur Verifikasi Telah Dipindahkan ke #rules')
    .setDescription(
      `Pemberitahuan Migrasi:\n\n` +
      `Tombol persetujuan peraturan dan pembukaan akses komunitas kini telah dipindahkan ke channel ${rulesMention}.\n\n` +
      `👉 **Langkah untuk Bergabung:**\n` +
      `1. Silakan baca peraturan resmi komunitas di ${rulesMention}.\n` +
      `2. Tekan tombol **✅ Setuju & Buka Akses** di ${rulesMention} untuk mendapatkan role **Member**.\n` +
      `3. Setelah memiliki akses, silakan pilih role identitas kamu (**Male** / **Female**) pada panel di bawah ini.`
    )
    .setFooter({ text: `${guild.name} • Informasi Migrasi` })
    .setTimestamp();

  return { embeds: [embed], components: [] };
}

/**
 * Menangani interaksi tombol persisten onboarding & role choice
 * @param {import('discord.js').ButtonInteraction} interaction 
 */
async function handleRoleGateButton(interaction) {
  const { customId, guild, member, user } = interaction;
  if (!guild || !member) return;

  // Cek apakah custom ID merupakan bagian dari sistem Role Gate
  if (!Object.values(CUSTOM_IDS).includes(customId)) {
    return;
  }

  // Deduplikasi klik cepat
  const clickKey = `${guild.id}_${user.id}_${customId}`;
  if (activeClicks.has(clickKey)) {
    return interaction.reply({
      content: '⏳ Permintaanmu sedang diproses, mohon tunggu sebentar...',
      ephemeral: true
    }).catch(() => {});
  }
  activeClicks.add(clickKey);
  setTimeout(() => activeClicks.delete(clickKey), 3000);

  // 1. Tangani Tombol Persetujuan Aturan: 'role_gate_agree_rules'
  if (customId === CUSTOM_IDS.AGREE_RULES) {
    const memberRole = resolveMemberRole(guild);
    if (!memberRole) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(COLOR_ERROR)
            .setTitle('❌ Konfigurasi Belum Lengkap')
            .setDescription(
              'Role **Member** belum dikonfigurasi atau tidak ditemukan di server ini.\n' +
              'Silakan hubungi Administrator untuk menjalankan perintah `/role-gate-setup`.'
            )
        ],
        ephemeral: true
      });
    }

    const roleGateChannel = resolveRoleGateChannel(guild);
    const roleGateMention = roleGateChannel ? `<#${roleGateChannel.id}>` : '`#pilih-role`';

    // Periksa apakah member sudah memiliki role Member
    if (member.roles.cache.has(memberRole.id)) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(COLOR_PRIMARY)
            .setTitle('ℹ️ Akses Sudah Terbuka')
            .setDescription(
              `Kamu sudah memiliki role **${memberRole.name}** dan seluruh akses komunitas sudah terbuka!\n\n` +
              `Jika belum, silakan menuju channel ${roleGateMention} untuk memilih salah satu role identitas (**Male** atau **Female**).`
            )
        ],
        ephemeral: true
      });
    }

    // Periksa izin bot
    const botMember = guild.members.me;
    if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
      logger.error(`Bot kekurangan izin ManageRoles di server "${guild.name}"`);
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(COLOR_ERROR)
            .setTitle('❌ Izin Bot Tidak Cukup')
            .setDescription('Bot tidak memiliki izin `Manage Roles`. Silakan hubungi Administrator server.')
        ],
        ephemeral: true
      });
    }

    if (botMember.roles.highest.comparePositionTo(memberRole) <= 0) {
      logger.error(`Posisi role bot lebih rendah dari role "${memberRole.name}" di "${guild.name}"`);
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(COLOR_ERROR)
            .setTitle('❌ Masalah Hierarki Role')
            .setDescription(
              `Role bot berada di bawah role **${memberRole.name}** dalam hierarki Discord Server.\n` +
              'Pindahkan posisi role bot lebih tinggi dari role tersebut di Pengaturan Server -> Roles.'
            )
        ],
        ephemeral: true
      });
    }

    try {
      await member.roles.add(memberRole, 'Persetujuan aturan server melalui tombol onboarding');
      logger.success(`Role Member berhasil diberikan kepada ${user.tag} di "${guild.name}"`);

      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(COLOR_SUCCESS)
            .setTitle('✅ Verifikasi Berhasil! Akses Komunitas Terbuka')
            .setDescription(
              `Selamat datang, <@${user.id}>! 🎉\n\n` +
              `Kamu telah menyetujui tata tertib server dan berhasil mendapatkan role **${memberRole.name}**.\n` +
              `Kategori obrolan komunitas, media, gaming, dan voice lounge kini telah terbuka untukmu.\n\n` +
              `👉 **Langkah Selanjutnya:**\n` +
              `Silakan menuju channel ${roleGateMention} untuk memilih salah satu role identitas komunitas (**Male** atau **Female**) di panel pilihan role.`
            )
        ],
        ephemeral: true
      });
    } catch (err) {
      logger.error(`Gagal memberikan role Member kepada ${user.tag}:`, err.message);
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(COLOR_ERROR)
            .setTitle('❌ Gagal Memberikan Role')
            .setDescription(`Terjadi kesalahan sistem Discord: \`${err.message}\``)
        ],
        ephemeral: true
      });
    }
  }

  // 2. Tangani Tombol Pemilihan Role: 'role_choice_male' & 'role_choice_female' (serta 'role_choice_wong_ireng' untuk kompatibilitas)
  if (customId === CUSTOM_IDS.CHOICE_MALE || customId === CUSTOM_IDS.CHOICE_WONG_IRENG || customId === CUSTOM_IDS.CHOICE_FEMALE) {
    const memberRole = resolveMemberRole(guild);
    
    // Validasi: Member harus memiliki role Member terlebih dahulu sebelum memilih role identitas
    if (!memberRole || !member.roles.cache.has(memberRole.id)) {
      const rulesChannel = resolveRulesChannel(guild);
      const rulesMention = rulesChannel ? `<#${rulesChannel.id}>` : '`#rules`';

      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(COLOR_ERROR)
            .setTitle('🔒 Verifikasi Diperlukan')
            .setDescription(
              'Kamu harus membaca dan menyetujui peraturan server terlebih dahulu sebelum dapat memilih role identitas!\n\n' +
              `Silakan buka channel ${rulesMention} dan tekan tombol **✅ Setuju & Buka Akses** untuk mendapatkan role **Member**.`
            )
        ],
        ephemeral: true
      });
    }

    const { maleRole, femaleRole, wongIrengRole } = resolveChoiceRoles(guild);
    const effectiveMaleRole = maleRole || wongIrengRole;
    if (!effectiveMaleRole || !femaleRole) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(COLOR_ERROR)
            .setTitle('❌ Konfigurasi Role Belum Lengkap')
            .setDescription(
              'Kedua role pilihan (**Male** dan **Female**) belum siap atau belum dikonfigurasi di server ini.\n' +
              'Silakan hubungi Administrator untuk memeriksa pengaturan server.'
            )
        ],
        ephemeral: true
      });
    }

    const isSelectingMale = (customId === CUSTOM_IDS.CHOICE_MALE || customId === CUSTOM_IDS.CHOICE_WONG_IRENG);
    const targetRole = isSelectingMale ? effectiveMaleRole : femaleRole;
    const oppositeRole = isSelectingMale ? femaleRole : effectiveMaleRole;

    // Periksa izin bot & posisi role
    const botMember = guild.members.me;
    if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(COLOR_ERROR)
            .setTitle('❌ Izin Bot Tidak Cukup')
            .setDescription('Bot tidak memiliki izin `Manage Roles`. Silakan hubungi Administrator.')
        ],
        ephemeral: true
      });
    }

    if (
      botMember.roles.highest.comparePositionTo(targetRole) <= 0 ||
      botMember.roles.highest.comparePositionTo(oppositeRole) <= 0
    ) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(COLOR_ERROR)
            .setTitle('❌ Masalah Hierarki Role')
            .setDescription(
              `Role bot berada di bawah role **${targetRole.name}** / **${oppositeRole.name}**.\n` +
              'Pastikan posisi role bot dinaikkan di atas kedua role tersebut di Pengaturan Server -> Roles.'
            )
        ],
        ephemeral: true
      });
    }

    // Jika member sudah memiliki target role
    if (member.roles.cache.has(targetRole.id)) {
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(COLOR_PRIMARY)
            .setTitle('ℹ️ Role Sudah Dimiliki')
            .setDescription(`Kamu saat ini sudah memiliki role **${targetRole.name}**.`)
        ],
        ephemeral: true
      });
    }

    try {
      let removedOpposite = false;
      // Jika member memiliki role lawannya, hapus role lawan tersebut (saling eksklusif)
      if (member.roles.cache.has(oppositeRole.id)) {
        await member.roles.remove(oppositeRole, 'Pilihan role eksklusif diubah');
        removedOpposite = true;
      }

      // Berikan target role
      await member.roles.add(targetRole, 'Pilihan role komunitas dari panel onboarding');
      logger.success(`Role ${targetRole.name} berhasil diberikan kepada ${user.tag} di "${guild.name}"`);

      let desc = `Kamu berhasil memilih role **${targetRole.name}**! ✨\n\n`;
      if (removedOpposite) {
        desc += `*(Role sebelumnya **${oppositeRole.name}** telah dilepas karena kedua role ini bersifat saling eksklusif).* \n\n`;
      }
      desc += `Role akses **${memberRole.name}** kamu tetap aktif dan aman. Selamat bersenang-senang di komunitas! 🎉`;

      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(COLOR_SUCCESS)
            .setTitle('🎭 Pilihan Role Berhasil Disimpan')
            .setDescription(desc)
        ],
        ephemeral: true
      });
    } catch (err) {
      logger.error(`Gagal memperbarui role pilihan untuk ${user.tag}:`, err.message);
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(COLOR_ERROR)
            .setTitle('❌ Gagal Memperbarui Role')
            .setDescription(`Terjadi kesalahan sistem Discord: \`${err.message}\``)
        ],
        ephemeral: true
      });
    }
  }
}

/**
 * Memeriksa apakah role @everyone dapat membaca channel yang ditentukan
 * @param {import('discord.js').GuildChannel} channel 
 * @param {import('discord.js').Guild} guild 
 * @returns {boolean}
 */
function canEveryoneViewChannel(channel, guild) {
  if (!channel) return true;
  const everyoneId = guild?.roles?.everyone?.id || guild?.id;
  if (!everyoneId) return true;

  // 1. Cek permission overwrite langsung di channel
  const chOverwrite = channel.permissionOverwrites?.cache?.get(everyoneId);
  if (chOverwrite) {
    if (chOverwrite.deny && typeof chOverwrite.deny.has === 'function' && chOverwrite.deny.has(PermissionFlagsBits.ViewChannel)) {
      return false;
    }
    if (chOverwrite.allow && typeof chOverwrite.allow.has === 'function' && chOverwrite.allow.has(PermissionFlagsBits.ViewChannel)) {
      return true;
    }
  }

  // 2. Cek permission overwrite di parent category jika ada
  if (channel.parent && channel.parent.permissionOverwrites?.cache) {
    const parentOverwrite = channel.parent.permissionOverwrites.cache.get(everyoneId);
    if (parentOverwrite) {
      if (parentOverwrite.deny && typeof parentOverwrite.deny.has === 'function' && parentOverwrite.deny.has(PermissionFlagsBits.ViewChannel)) {
        return false;
      }
      if (parentOverwrite.allow && typeof parentOverwrite.allow.has === 'function' && parentOverwrite.allow.has(PermissionFlagsBits.ViewChannel)) {
        return true;
      }
    }
  }

  // 3. Cek base permission everyone role
  const everyoneRole = guild?.roles?.everyone || guild?.roles?.cache?.get(everyoneId);
  if (everyoneRole && everyoneRole.permissions && typeof everyoneRole.permissions.has === 'function') {
    return everyoneRole.permissions.has(PermissionFlagsBits.ViewChannel);
  }

  return true;
}

/**
 * Mencari channel rules di guild dengan deteksi ambiguitas dan kategori INFORMATION
 * @param {import('discord.js').Guild} guild 
 * @returns {{ channel: import('discord.js').TextChannel|null, isAmbiguous: boolean, notFound: boolean, candidates: Array<import('discord.js').TextChannel> }}
 */
function findRulesChannelMatch(guild) {
  if (!guild || !guild.channels || !guild.channels.cache) {
    return { channel: null, isAmbiguous: false, notFound: true, candidates: [] };
  }

  const config = getRoleGateConfig(guild.id);
  if (config && config.rulesContentChannelId) {
    const configuredChannel = guild.channels.cache.get(config.rulesContentChannelId);
    if (configuredChannel && (typeof configuredChannel.isTextBased === 'function' ? configuredChannel.isTextBased() : true)) {
      return { channel: configuredChannel, isAmbiguous: false, notFound: false, candidates: [configuredChannel] };
    }
  }

  const textChannels = [];
  for (const [, ch] of guild.channels.cache) {
    if (
      ch &&
      (typeof ch.isTextBased === 'function' ? ch.isTextBased() : true) &&
      ch.type !== ChannelType.GuildCategory &&
      ch.name
    ) {
      textChannels.push(ch);
    }
  }

  // Cari kategori INFORMATION jika ada
  let infoCategory = null;
  for (const [, ch] of guild.channels.cache) {
    if (ch && ch.type === ChannelType.GuildCategory && ch.name) {
      const normCat = normalizeName(ch.name);
      if (normCat === 'information' || normCat.includes('information')) {
        infoCategory = ch;
        break;
      }
    }
  }

  // 1. Channel di kategori INFORMATION dengan normalized 'rules'
  if (infoCategory) {
    const inInfoExact = textChannels.filter(c => c.parentId === infoCategory.id && normalizeName(c.name) === 'rules');
    if (inInfoExact.length === 1) {
      return { channel: inInfoExact[0], isAmbiguous: false, notFound: false, candidates: inInfoExact };
    }
    if (inInfoExact.length > 1) {
      return { channel: null, isAmbiguous: true, notFound: false, candidates: inInfoExact };
    }
    const inInfoIncludes = textChannels.filter(c => c.parentId === infoCategory.id && normalizeName(c.name).includes('rules'));
    if (inInfoIncludes.length === 1) {
      return { channel: inInfoIncludes[0], isAmbiguous: false, notFound: false, candidates: inInfoIncludes };
    }
    if (inInfoIncludes.length > 1) {
      return { channel: null, isAmbiguous: true, notFound: false, candidates: inInfoIncludes };
    }
  }

  // 2. Normalized name persis 'rules' di seluruh server
  const globalExact = textChannels.filter(c => normalizeName(c.name) === 'rules');
  if (globalExact.length === 1) {
    return { channel: globalExact[0], isAmbiguous: false, notFound: false, candidates: globalExact };
  }
  if (globalExact.length > 1) {
    return { channel: null, isAmbiguous: true, notFound: false, candidates: globalExact };
  }

  // 3. Nama mengandung 'rules' di seluruh server
  const globalIncludes = textChannels.filter(c => normalizeName(c.name).includes('rules') || c.name.toLowerCase().includes('rules'));
  if (globalIncludes.length === 1) {
    return { channel: globalIncludes[0], isAmbiguous: false, notFound: false, candidates: globalIncludes };
  }
  if (globalIncludes.length > 1) {
    return { channel: null, isAmbiguous: true, notFound: false, candidates: globalIncludes };
  }

  return { channel: null, isAmbiguous: false, notFound: true, candidates: [] };
}

/**
 * Mencari channel rules di guild (kompatibilitas helper lama)
 * @param {import('discord.js').Guild} guild 
 * @returns {import('discord.js').TextChannel|null}
 */
function findRulesChannel(guild) {
  const match = findRulesChannelMatch(guild);
  return match.channel || null;
}

/**
 * Menemukan kategori-kategori komunitas yang harus dikunci dari @everyone
 * (COMMUNITY, ACTIVITIES, VOICE LOUNGE, atau kategori non-onboarding selain SERVER STATS dan INFORMATION)
 * @param {import('discord.js').Guild} guild 
 * @returns {Array<import('discord.js').CategoryChannel>}
 */
function getTargetCommunityCategories(guild) {
  if (!guild || !guild.channels || !guild.channels.cache) return [];
  const categories = [];

  for (const [id, ch] of guild.channels.cache) {
    if (ch.type === ChannelType.GuildCategory) {
      const name = ch.name.toUpperCase();
      // Jangan kunci kategori INFORMATION, SERVER STATS, atau STAFF
      if (
        name.includes('COMMUNITY') ||
        name.includes('ACTIVITIES') ||
        name.includes('VOICE LOUNGE') ||
        name.includes('DISCUSSION') ||
        name.includes('DEVELOPMENT') ||
        name.includes('ACADEMIC') ||
        name.includes('CREATIVE') ||
        name.includes('GAME LOBBIES')
      ) {
        categories.push(ch);
      }
    }
  }

  return categories;
}

/**
 * Memeriksa seluruh channel anak di kategori target (COMMUNITY, ACTIVITIES, VOICE LOUNGE)
 * untuk mendeteksi permission override khusus yang berpotensi membocorkan akses ke anggota belum terverifikasi (@everyone).
 * 
 * @param {import('discord.js').Guild} guild 
 * @param {Array<import('discord.js').CategoryChannel>} [targetCategories]
 * @returns {{
 *   scannedCategoriesCount: number,
 *   totalChildChannels: number,
 *   problematicChannels: Array<{
 *     channel: import('discord.js').GuildChannel,
 *     channelId: string,
 *     channelName: string,
 *     categoryId: string,
 *     categoryName: string,
 *     isVoice: boolean,
 *     issues: string[],
 *     unverifiedRoleWarnings: string[],
 *     preservedFlags: string[],
 *     changes: {
 *       everyone: object,
 *       member: object
 *     }
 *   }>,
 *   compliantChannelsCount: number
 * }}
 */
function auditLockedCategoryChildChannels(guild, targetCategories = null) {
  if (!guild || !guild.channels || !guild.channels.cache) {
    return {
      scannedCategoriesCount: 0,
      totalChildChannels: 0,
      problematicChannels: [],
      compliantChannelsCount: 0
    };
  }

  const categories = targetCategories || getTargetCommunityCategories(guild);
  const everyoneRole = guild.roles?.everyone || { id: guild.id };
  const memberRole = resolveMemberRole(guild);
  const { maleRole, femaleRole, wongIrengRole } = resolveChoiceRoles(guild);
  const effectiveMaleRole = maleRole || wongIrengRole;

  // Daftar ID role yang sah dan tidak dianggap role unverified
  const authorizedRoleIds = new Set();
  if (memberRole) authorizedRoleIds.add(memberRole.id);
  if (effectiveMaleRole) authorizedRoleIds.add(effectiveMaleRole.id);
  if (femaleRole) authorizedRoleIds.add(femaleRole.id);

  if (guild.roles?.cache) {
    for (const [, role] of guild.roles.cache) {
      if (role) {
        const lower = role.name.toLowerCase();
        if (
          lower === 'owner' ||
          lower === 'administrator' ||
          lower === 'moderator' ||
          role.permissions?.has?.(PermissionFlagsBits.Administrator) ||
          role.managed
        ) {
          authorizedRoleIds.add(role.id);
        }
      }
    }
  }

  let totalChildChannels = 0;
  const problematicChannels = [];

  for (const cat of categories) {
    const childChannels = [];
    for (const [, ch] of guild.channels.cache) {
      if (ch && ch.parentId === cat.id && ch.type !== ChannelType.GuildCategory && ch.name) {
        childChannels.push(ch);
      }
    }

    for (const ch of childChannels) {
      totalChildChannels++;
      const isVoice = (ch.type === ChannelType.GuildVoice || ch.type === ChannelType.GuildStageVoice);
      const issues = [];
      const preservedFlags = [];
      const unverifiedRoleWarnings = [];

      const everyoneOverwrite = ch.permissionOverwrites?.cache?.get(everyoneRole.id);

      if (everyoneOverwrite) {
        // 1. Cek apakah @everyone diberikan izin ViewChannel: ALLOW
        if (
          everyoneOverwrite.allow &&
          typeof everyoneOverwrite.allow.has === 'function' &&
          everyoneOverwrite.allow.has(PermissionFlagsBits.ViewChannel)
        ) {
          issues.push('@everyone memiliki izin ViewChannel=ALLOW di channel anak');
        }

        // 2. Cek apakah @everyone diberikan izin Connect: ALLOW pada voice channel
        if (
          isVoice &&
          everyoneOverwrite.allow &&
          typeof everyoneOverwrite.allow.has === 'function' &&
          everyoneOverwrite.allow.has(PermissionFlagsBits.Connect)
        ) {
          issues.push('@everyone memiliki izin Connect=ALLOW di voice channel anak');
        }

        // 3. Khusus VOICE LOUNGE: jika ada overwrite @everyone tetapi tidak DENY ViewChannel atau Connect
        const isVoiceLounge = cat.name.toUpperCase().includes('VOICE LOUNGE');
        if (isVoiceLounge && isVoice) {
          const deniesView = everyoneOverwrite.deny && typeof everyoneOverwrite.deny.has === 'function' && everyoneOverwrite.deny.has(PermissionFlagsBits.ViewChannel);
          const deniesConnect = everyoneOverwrite.deny && typeof everyoneOverwrite.deny.has === 'function' && everyoneOverwrite.deny.has(PermissionFlagsBits.Connect);
          if (!deniesView || !deniesConnect) {
            if (!issues.some(i => i.includes('ViewChannel') || i.includes('Connect'))) {
              issues.push('Channel di VOICE LOUNGE memiliki overwrite khusus tetapi belum mengunci ViewChannel dan Connect dari @everyone');
            }
          }
        }

        // Catat permission non-View/Connect yang ada agar dipastikan tetap utuh
        if (everyoneOverwrite.deny && typeof everyoneOverwrite.deny.has === 'function') {
          if (everyoneOverwrite.deny.has(PermissionFlagsBits.Speak)) preservedFlags.push('Speak=DENY');
          if (everyoneOverwrite.deny.has(PermissionFlagsBits.Stream)) preservedFlags.push('Stream=DENY');
          if (everyoneOverwrite.deny.has(PermissionFlagsBits.SendMessages)) preservedFlags.push('SendMessages=DENY');
          if (everyoneOverwrite.deny.has(PermissionFlagsBits.AddReactions)) preservedFlags.push('AddReactions=DENY');
        }
        if (everyoneOverwrite.allow && typeof everyoneOverwrite.allow.has === 'function') {
          if (everyoneOverwrite.allow.has(PermissionFlagsBits.ReadMessageHistory)) preservedFlags.push('ReadMessageHistory=ALLOW');
          if (everyoneOverwrite.allow.has(PermissionFlagsBits.AddReactions)) preservedFlags.push('AddReactions=ALLOW');
        }
      }

      // 4. Periksa apakah ada role lain (bukan staff, bukan Member) yang memberi izin ViewChannel/Connect
      if (ch.permissionOverwrites?.cache) {
        for (const [id, ov] of ch.permissionOverwrites.cache) {
          if (id !== everyoneRole.id && !authorizedRoleIds.has(id)) {
            const role = guild.roles?.cache?.get(id);
            if (role && !role.managed) {
              const allowsView = ov.allow && typeof ov.allow.has === 'function' && ov.allow.has(PermissionFlagsBits.ViewChannel);
              const allowsConnect = isVoice && ov.allow && typeof ov.allow.has === 'function' && ov.allow.has(PermissionFlagsBits.Connect);
              if (allowsView || allowsConnect) {
                unverifiedRoleWarnings.push(
                  `Role "@${role.name}" memiliki izin khusus (${allowsView ? 'ViewChannel' : ''}${allowsView && allowsConnect ? ', ' : ''}${allowsConnect ? 'Connect' : ''}) yang dapat diakses oleh anggota non-Member`
                );
              }
            }
          }
        }
      }

      // 5. Evaluasi apakah channel merupakan channel privat atau channel komunitas
      const isAfk = ch.name.toLowerCase().includes('afk') || normalizeName(ch.name) === 'afk';

      // Cek apakah role Member sebelumnya memiliki overwrite eksplisit ALLOW ViewChannel
      const memberOverwrite = memberRole ? ch.permissionOverwrites?.cache?.get(memberRole.id) : null;
      const memberHadExplicitAllow = memberOverwrite?.allow && typeof memberOverwrite.allow.has === 'function' && memberOverwrite.allow.has(PermissionFlagsBits.ViewChannel);

      // Kumpulkan role / member khusus yang memiliki overwrite pada channel ini
      const customOverwrites = [];
      if (ch.permissionOverwrites?.cache) {
        for (const [id, ov] of ch.permissionOverwrites.cache) {
          if (id !== everyoneRole.id && id !== memberRole?.id) {
            const role = guild.roles?.cache?.get(id);
            if (role) {
              const lowerName = role.name.toLowerCase();
              if (!role.managed && lowerName !== 'member' && lowerName !== 'muted') {
                customOverwrites.push(role.name);
              }
            } else {
              customOverwrites.push(`User (${id})`);
            }
          }
        }
      }

      // Deteksi channel privat:
      // Bukan AFK, dan (memiliki overwrite khusus tanpa izin eksplisit Member ATAU namanya terindikasi privat/sayang)
      const isPrivateChannel = !isAfk && (
        (customOverwrites.length > 0 && !memberHadExplicitAllow) ||
        ch.name.toLowerCase().includes('sayang') ||
        ch.name.toLowerCase().includes('private') ||
        ch.name.toLowerCase().includes('rahasia')
      );

      const grantMemberAccess = !isPrivateChannel;

      if (issues.length > 0 || unverifiedRoleWarnings.length > 0) {
        problematicChannels.push({
          channel: ch,
          channelId: ch.id,
          channelName: ch.name,
          categoryId: cat.id,
          categoryName: cat.name,
          isVoice,
          isAfk,
          isPrivateChannel,
          grantMemberAccess,
          preservedRoles: customOverwrites,
          issues,
          unverifiedRoleWarnings,
          preservedFlags,
          changes: {
            everyone: {
              ViewChannel: false,
              ...(isVoice ? { Connect: false } : {})
            },
            member: grantMemberAccess ? {
              ViewChannel: true,
              ...(isVoice ? { Connect: true } : { SendMessages: true, ReadMessageHistory: true })
            } : null
          }
        });
      }
    }
  }

  return {
    scannedCategoriesCount: categories.length,
    totalChildChannels,
    problematicChannels,
    compliantChannelsCount: totalChildChannels - problematicChannels.length
  };
}


/**
 * Memublikasikan atau memperbarui embed peraturan server di channel #rules tanpa duplikasi
 * @param {import('discord.js').Guild} guild 
 * @param {import('discord.js').TextChannel|null} [explicitRulesChannel]
 * @returns {Promise<{ success: boolean, messageId?: string, channelId?: string, channel?: import('discord.js').TextChannel, created?: boolean, updated?: boolean, reason?: string, warning?: string, candidates?: Array<import('discord.js').TextChannel>, everyoneCanView?: boolean, warnings?: string[] }>}
 */
async function publishOrUpdateServerRules(guild, explicitRulesChannel = null) {
  let targetChannel = explicitRulesChannel;
  let matchInfo = null;

  if (!targetChannel) {
    matchInfo = findRulesChannelMatch(guild);
    if (matchInfo.isAmbiguous) {
      return {
        success: false,
        reason: 'AMBIGUOUS',
        warning: `Ditemukan lebih dari 1 kandidat channel rules (${matchInfo.candidates.map(c => '#' + c.name).join(', ')}). Publikasi peraturan dihentikan untuk menghindari pengiriman ke channel yang salah.`,
        candidates: matchInfo.candidates
      };
    }
    if (matchInfo.notFound || !matchInfo.channel) {
      return {
        success: false,
        reason: 'NOT_FOUND',
        warning: 'Channel peraturan (seperti #rules atau 📜・rules) tidak ditemukan di server. Bot tidak membuat channel baru.',
        candidates: []
      };
    }
    targetChannel = matchInfo.channel;
  }

  // Validasi permissions bot pada channel rules jika method permissionsFor tersedia
  const botMember = guild.members?.me;
  if (botMember && typeof targetChannel.permissionsFor === 'function') {
    const botPerms = targetChannel.permissionsFor(botMember);
    if (botPerms && (!botPerms.has(PermissionFlagsBits.ViewChannel) || !botPerms.has(PermissionFlagsBits.SendMessages))) {
      return {
        success: false,
        reason: 'BOT_NO_PERMISSION',
        warning: `Bot tidak memiliki izin untuk melihat atau mengirim pesan di channel <#${targetChannel.id}> (\`#${targetChannel.name}\`).`,
        channelId: targetChannel.id,
        channel: targetChannel
      };
    }
  }

  // Validasi akses @everyone
  const everyoneCanView = canEveryoneViewChannel(targetChannel, guild);
  const warnings = [];
  if (!everyoneCanView) {
    warnings.push(`Role @everyone tidak dapat melihat channel rules <#${targetChannel.id}>. Onboarding belum siap sepenuhnya.`);
  }

  const rulesEmbed = createServerRulesEmbed(guild);
  const existingConfig = getRoleGateConfig(guild.id) || {};
  let existingMessage = null;

  // 1. Coba fetch pesan berdasarkan config.rulesContentMessageId
  if (existingConfig.rulesContentMessageId && targetChannel.messages && typeof targetChannel.messages.fetch === 'function') {
    try {
      existingMessage = await targetChannel.messages.fetch(existingConfig.rulesContentMessageId);
    } catch {
      existingMessage = null;
    }
  }

  // 2. Jika config belum menyimpan ID, cari pesan bot sebelumnya di channel rules untuk mencegah duplikasi
  if (!existingMessage && targetChannel.messages && typeof targetChannel.messages.fetch === 'function') {
    try {
      const recentMessages = await targetChannel.messages.fetch({ limit: 10 });
      const botId = botMember?.id || guild.client?.user?.id;
      const foundBotMsg = recentMessages.find?.(m => {
        const isBotAuthor = botId ? m.author?.id === botId : (m.author?.bot || m.author?.id === 'bot');
        const hasRulesTitle = m.embeds?.[0]?.data?.title?.includes('Peraturan Komunitas') ||
                              m.embeds?.[0]?.title?.includes('Peraturan Komunitas');
        return isBotAuthor && hasRulesTitle;
      });
      if (foundBotMsg) {
        existingMessage = foundBotMsg;
      }
    } catch (err) {
      logger.debug('Tidak dapat memindai pesan recent di channel rules:', err.message);
    }
  }

  // 3. Edit pesan bot yang sudah ada (tidak menghapus pesan apa pun milik anggota)
  if (existingMessage) {
    try {
      await existingMessage.edit({ embeds: [rulesEmbed] });
      return {
        success: true,
        updated: true,
        created: false,
        messageId: existingMessage.id,
        channelId: targetChannel.id,
        channel: targetChannel,
        everyoneCanView,
        warnings
      };
    } catch (err) {
      logger.warn(`Gagal mengedit pesan peraturan existing (${existingMessage.id}):`, err.message);
    }
  }

  // 4. Kirim satu pesan baru jika belum ada pesan peraturan bot
  if (typeof targetChannel.send === 'function') {
    const newMsg = await targetChannel.send({ embeds: [rulesEmbed] });
    return {
      success: true,
      updated: false,
      created: true,
      messageId: newMsg.id,
      channelId: targetChannel.id,
      channel: targetChannel,
      everyoneCanView,
      warnings
    };
  }

  return {
    success: false,
    reason: 'SEND_FAILED',
    warning: 'Channel target tidak mendukung pengiriman pesan.',
    channelId: targetChannel.id,
    channel: targetChannel
  };
}

/**
 * Memublikasikan atau memperbarui panel persetujuan aturan dengan tombol persetujuan di channel #rules tanpa duplikasi
 * @param {import('discord.js').Guild} guild 
 * @param {import('discord.js').TextChannel|null} [explicitRulesChannel]
 * @param {import('discord.js').TextChannel|null} [explicitRoleGateChannel]
 * @returns {Promise<{ success: boolean, messageId?: string, channelId?: string, channel?: import('discord.js').TextChannel, created?: boolean, updated?: boolean, reason?: string, warning?: string, candidates?: Array<import('discord.js').TextChannel>, everyoneCanView?: boolean, warnings?: string[] }>}
 */
async function publishOrUpdateRulesAgreement(guild, explicitRulesChannel = null, explicitRoleGateChannel = null) {
  let targetChannel = explicitRulesChannel;
  let matchInfo = null;

  if (!targetChannel) {
    matchInfo = findRulesChannelMatch(guild);
    if (matchInfo.isAmbiguous) {
      return {
        success: false,
        reason: 'AMBIGUOUS',
        warning: `Ditemukan lebih dari 1 kandidat channel rules (${matchInfo.candidates.map(c => '#' + c.name).join(', ')}). Publikasi panel persetujuan dihentikan untuk menghindari pengiriman ke channel yang salah.`,
        candidates: matchInfo.candidates
      };
    }
    if (matchInfo.notFound || !matchInfo.channel) {
      return {
        success: false,
        reason: 'NOT_FOUND',
        warning: 'Channel peraturan (seperti #rules atau 📜・rules) tidak ditemukan di server. Bot tidak membuat channel baru.',
        candidates: []
      };
    }
    targetChannel = matchInfo.channel;
  }

  // Validasi permissions bot pada channel rules
  const botMember = guild.members?.me;
  if (botMember && typeof targetChannel.permissionsFor === 'function') {
    const botPerms = targetChannel.permissionsFor(botMember);
    if (botPerms && (!botPerms.has(PermissionFlagsBits.ViewChannel) || !botPerms.has(PermissionFlagsBits.SendMessages))) {
      return {
        success: false,
        reason: 'BOT_NO_PERMISSION',
        warning: `Bot tidak memiliki izin untuk melihat atau mengirim pesan di channel <#${targetChannel.id}> (\`#${targetChannel.name}\`).`,
        channelId: targetChannel.id,
        channel: targetChannel
      };
    }
  }

  // Validasi akses @everyone
  const everyoneCanView = canEveryoneViewChannel(targetChannel, guild);
  const warnings = [];
  if (!everyoneCanView) {
    warnings.push(`Role @everyone tidak dapat melihat channel rules <#${targetChannel.id}>. Onboarding belum siap sepenuhnya.`);
  }

  const roleGateChannel = explicitRoleGateChannel || resolveRoleGateChannel(guild);
  const agreementPayload = createRulesAgreementPanel(guild, roleGateChannel);
  const existingConfig = getRoleGateConfig(guild.id) || {};
  let existingMessage = null;

  // 1. Coba fetch berdasarkan rulesAgreementMessageId
  const candidateMsgId = existingConfig.rulesAgreementMessageId || 
    (existingConfig.rulesContentChannelId === targetChannel.id || existingConfig.rulesChannelId === targetChannel.id ? existingConfig.rulesMessageId : null);

  if (candidateMsgId && targetChannel.messages && typeof targetChannel.messages.fetch === 'function') {
    try {
      existingMessage = await targetChannel.messages.fetch(candidateMsgId);
    } catch {
      existingMessage = null;
    }
  }

  // 2. Scan recent messages di targetChannel untuk bot message dengan "Sebelum Masuk" atau tombol AGREE_RULES
  if (!existingMessage && targetChannel.messages && typeof targetChannel.messages.fetch === 'function') {
    try {
      const recentMessages = await targetChannel.messages.fetch({ limit: 10 });
      const botId = botMember?.id || guild.client?.user?.id;
      const foundBotMsg = recentMessages.find?.(m => {
        const isBotAuthor = botId ? m.author?.id === botId : (m.author?.bot || m.author?.id === 'bot');
        const hasAgreementTitle = m.embeds?.[0]?.data?.title?.includes('Sebelum Masuk') ||
                                  m.embeds?.[0]?.title?.includes('Sebelum Masuk');
        const hasAgreeButton = m.components?.[0]?.components?.some?.(c => c.customId === CUSTOM_IDS.AGREE_RULES || c.data?.custom_id === CUSTOM_IDS.AGREE_RULES);
        return isBotAuthor && (hasAgreementTitle || hasAgreeButton);
      });
      if (foundBotMsg) {
        existingMessage = foundBotMsg;
      }
    } catch (err) {
      logger.debug('Tidak dapat memindai pesan recent di channel rules:', err.message);
    }
  }

  // 3. Edit in-place jika pesan existing ditemukan
  if (existingMessage) {
    try {
      await existingMessage.edit(agreementPayload);
      return {
        success: true,
        updated: true,
        created: false,
        messageId: existingMessage.id,
        channelId: targetChannel.id,
        channel: targetChannel,
        everyoneCanView,
        warnings
      };
    } catch (err) {
      logger.warn(`Gagal mengedit pesan persetujuan existing (${existingMessage.id}):`, err.message);
    }
  }

  // 4. Kirim satu pesan baru jika belum ada pesan persetujuan bot
  if (typeof targetChannel.send === 'function') {
    const newMsg = await targetChannel.send(agreementPayload);
    return {
      success: true,
      updated: false,
      created: true,
      messageId: newMsg.id,
      channelId: targetChannel.id,
      channel: targetChannel,
      everyoneCanView,
      warnings
    };
  }

  return {
    success: false,
    reason: 'SEND_FAILED',
    warning: 'Channel target tidak mendukung pengiriman pesan.',
    channelId: targetChannel.id,
    channel: targetChannel
  };
}

/**
 * Memperbarui atau memposting panel pemilihan role di channel pilih-role dan menangani migrasi pesan lama
 * @param {import('discord.js').Guild} guild 
 * @param {import('discord.js').TextChannel} targetChannel 
 * @param {import('discord.js').TextChannel|null} [rulesChannel]
 * @returns {Promise<{ rolesMessageId: string|null, legacyNoticeMessageId: string|null }>}
 */
async function refreshOrPostPanels(guild, targetChannel, rulesChannel = null) {
  const rulesCh = rulesChannel || resolveRulesChannel(guild) || findRulesChannel(guild);
  const rolesPayload = createRoleChoicePanel(guild, rulesCh);
  const redirectPayload = createLegacyRedirectNotice(guild, rulesCh);

  const existingConfig = getRoleGateConfig(guild.id) || {};
  let rolesMessage = null;
  let legacyNoticeMessage = null;

  // 1. Tangani legacy agreement message di #pilih-role secara aman tanpa menghapus
  if (existingConfig.legacyNoticeMessageId && targetChannel.messages && typeof targetChannel.messages.fetch === 'function') {
    try {
      legacyNoticeMessage = await targetChannel.messages.fetch(existingConfig.legacyNoticeMessageId);
      await legacyNoticeMessage.edit(redirectPayload);
    } catch {
      legacyNoticeMessage = null;
    }
  }

  // Jika belum ada legacyNoticeMessageId, periksa apakah rulesMessageId lama berada di channel pilih-role ini
  if (!legacyNoticeMessage && existingConfig.rulesMessageId && targetChannel.messages && typeof targetChannel.messages.fetch === 'function') {
    try {
      if (existingConfig.rulesMessageId !== existingConfig.rolesMessageId && existingConfig.rulesMessageId !== existingConfig.rulesContentMessageId) {
        const potentialLegacy = await targetChannel.messages.fetch(existingConfig.rulesMessageId);
        if (potentialLegacy) {
          await potentialLegacy.edit(redirectPayload);
          legacyNoticeMessage = potentialLegacy;
        }
      }
    } catch {
      // Pesan tidak ditemukan di targetChannel
    }
  }

  // Jika masih belum terdeteksi, cari pesan bot recent di targetChannel yang memiliki judul "Sebelum Masuk" atau tombol persetujuan
  if (!legacyNoticeMessage && targetChannel.messages && typeof targetChannel.messages.fetch === 'function') {
    try {
      const recentMessages = await targetChannel.messages.fetch({ limit: 10 });
      const botMember = guild.members?.me;
      const botId = botMember?.id || guild.client?.user?.id;
      const foundLegacy = recentMessages.find?.(m => {
        const isBotAuthor = botId ? m.author?.id === botId : (m.author?.bot || m.author?.id === 'bot');
        const hasLegacyTitle = m.embeds?.[0]?.data?.title?.includes('Sebelum Masuk') ||
                               m.embeds?.[0]?.title?.includes('Sebelum Masuk') ||
                               m.embeds?.[0]?.data?.title?.includes('Alur Verifikasi') ||
                               m.embeds?.[0]?.title?.includes('Alur Verifikasi');
        const hasAgreeBtn = m.components?.[0]?.components?.some?.(c => c.customId === CUSTOM_IDS.AGREE_RULES || c.data?.custom_id === CUSTOM_IDS.AGREE_RULES);
        return isBotAuthor && (hasLegacyTitle || hasAgreeBtn) && m.id !== existingConfig.rolesMessageId;
      });
      if (foundLegacy) {
        await foundLegacy.edit(redirectPayload);
        legacyNoticeMessage = foundLegacy;
      }
    } catch (err) {
      logger.debug('Tidak dapat memindai legacy message di #pilih-role:', err.message);
    }
  }

  // 2. Tangani Panel Pemilihan Role (Male & Female)
  if (existingConfig.rolesMessageId && targetChannel.messages && typeof targetChannel.messages.fetch === 'function') {
    try {
      rolesMessage = await targetChannel.messages.fetch(existingConfig.rolesMessageId);
      await rolesMessage.edit(rolesPayload);
    } catch {
      rolesMessage = null;
    }
  }

  // Scan recent bot messages untuk mencari panel pilihan role agar tidak duplikat
  if (!rolesMessage && targetChannel.messages && typeof targetChannel.messages.fetch === 'function') {
    try {
      const recentMessages = await targetChannel.messages.fetch({ limit: 10 });
      const botMember = guild.members?.me;
      const botId = botMember?.id || guild.client?.user?.id;
      const foundRoleMsg = recentMessages.find?.(m => {
        const isBotAuthor = botId ? m.author?.id === botId : (m.author?.bot || m.author?.id === 'bot');
        const hasRoleTitle = m.embeds?.[0]?.data?.title?.includes('Pilih Role Identitas') ||
                             m.embeds?.[0]?.title?.includes('Pilih Role Identitas');
        return isBotAuthor && hasRoleTitle;
      });
      if (foundRoleMsg) {
        await foundRoleMsg.edit(rolesPayload);
        rolesMessage = foundRoleMsg;
      }
    } catch (err) {
      logger.debug('Tidak dapat memindai recent message role choice di #pilih-role:', err.message);
    }
  }

  // Kirim panel pilihan role baru jika belum ada
  if (!rolesMessage && typeof targetChannel.send === 'function') {
    rolesMessage = await targetChannel.send(rolesPayload);
  }

  return {
    rolesMessageId: rolesMessage ? rolesMessage.id : null,
    legacyNoticeMessageId: legacyNoticeMessage ? legacyNoticeMessage.id : null
  };
}

/**
 * Menyiapkan role gate secara menyeluruh:
 * 1. Mengunci kategori komunitas dari @everyone
 * 2. Mengizinkan role Member & Staff di kategori komunitas
 * 3. Memublikasikan atau memperbarui embed peraturan di #rules
 * 4. Memublikasikan atau memperbarui panel persetujuan aturan di #rules
 * 5. Memposting atau memperbarui panel pilihan role di #pilih-role
 * 6. Menyimpan konfigurasi persisten
 * @param {import('discord.js').Guild} guild 
 * @param {object} [options]
 */
async function setupRoleGate(guild, options = {}) {
  const channel = options.channel || resolveRoleGateChannel(guild);
  if (!channel) {
    throw new Error('Channel untuk panel role gate (misalnya 🎭・pilih-role) tidak ditemukan.');
  }

  let memberRole = options.memberRole || resolveMemberRole(guild);
  if (!memberRole) {
    throw new Error('Role "Member" tidak ditemukan di server. Pastikan role ini sudah dibuat.');
  }

  const { maleRole, femaleRole, wongIrengRole } = resolveChoiceRoles(guild);
  const effectiveMaleRole = maleRole || wongIrengRole;
  if (!effectiveMaleRole || !femaleRole) {
    throw new Error('Salah satu atau kedua role pilihan ("Male", "Female") belum tersedia di server.');
  }

  const categories = options.categories || getTargetCommunityCategories(guild);

  // Pengamanan: Pastikan channel onboarding tidak berada di kategori yang akan dikunci
  const misplacedCategory = categories.find(cat => cat.id === channel.parentId);
  if (misplacedCategory) {
    throw new Error(
      `Channel onboarding #${channel.name} berada di dalam kategori "${misplacedCategory.name}" yang akan dikunci. Proses dibatalkan untuk mencegah hilangnya akses onboarding bagi anggota baru.`
    );
  }

  const everyoneRole = guild.roles.everyone;
  const lockedCategoryIds = [];

  // Terapkan permission overwrite pada setiap kategori komunitas target
  for (const cat of categories) {
    lockedCategoryIds.push(cat.id);
    try {
      // 1. Kunci @everyone dari ViewChannel
      await cat.permissionOverwrites.edit(everyoneRole, {
        ViewChannel: false
      }, { reason: 'Role Gate: Kunci kategori komunitas dari member belum terverifikasi' });

      // 2. Izinkan role Member untuk ViewChannel, SendMessages, Connect, Speak
      await cat.permissionOverwrites.edit(memberRole, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
        Connect: true,
        Speak: true
      }, { reason: 'Role Gate: Buka akses kategori komunitas untuk Member' });
    } catch (err) {
      logger.warn(`Gagal memperbarui overwrite pada kategori "${cat.name}":`, err.message);
    }
  }

  // 1.5. Amankan channel anak di kategori target yang memiliki permission khusus bertentangan
  const childAudit = auditLockedCategoryChildChannels(guild, categories);
  const adjustedChildChannels = [];

  for (const item of childAudit.problematicChannels) {
    const ch = item.channel;
    if (ch && ch.permissionOverwrites && typeof ch.permissionOverwrites.edit === 'function') {
      try {
        // Terapkan penyesuaian pada @everyone
        await ch.permissionOverwrites.edit(everyoneRole, item.changes.everyone, {
          reason: 'Role Gate: Kunci channel anak dari member belum terverifikasi'
        });

        // Hanya buka akses role Member jika channel adalah channel komunitas / AFK (bukan channel privat)
        if (item.grantMemberAccess && item.changes.member) {
          await ch.permissionOverwrites.edit(memberRole, item.changes.member, {
            reason: 'Role Gate: Buka akses channel komunitas untuk role Member'
          });
        }

        adjustedChildChannels.push({
          id: ch.id,
          name: ch.name,
          categoryName: item.categoryName,
          isVoice: item.isVoice,
          isPrivateChannel: item.isPrivateChannel,
          grantMemberAccess: item.grantMemberAccess,
          issues: item.issues
        });
      } catch (err) {
        logger.warn(`Gagal memperbarui overwrite pada channel anak #${ch.name}:`, err.message);
      }
    }
  }

  // 1. Publikasikan atau perbarui isi peraturan di channel rules
  const rulesResult = await publishOrUpdateServerRules(guild, options.rulesChannel);
  const rulesCh = options.rulesChannel || rulesResult.channel || findRulesChannel(guild);

  // 2. Publikasikan atau perbarui panel persetujuan aturan di channel rules
  const agreementResult = await publishOrUpdateRulesAgreement(guild, rulesCh, channel);

  // 3. Posting atau update panel pilihan role di channel pilih-role & migrasikan pesan lama
  const panelResult = await refreshOrPostPanels(guild, channel, rulesCh);

  // Validasi keterbacaan untuk @everyone
  const rulesEveryoneCanView = rulesCh ? canEveryoneViewChannel(rulesCh, guild) : false;
  const pilihRoleEveryoneCanView = canEveryoneViewChannel(channel, guild);

  // 4. Simpan konfigurasi persisten dengan merge
  const configToSave = {
    channelId: channel.id,
    memberRoleId: memberRole.id,
    choiceRoleIds: {
      male: effectiveMaleRole.id,
      wong_ireng: effectiveMaleRole.id, // Kompatibilitas pembacaan lama
      female: femaleRole.id
    },
    rulesChannelId: rulesCh ? rulesCh.id : (rulesResult?.channelId || null),
    rulesContentChannelId: rulesResult?.channelId || (rulesCh ? rulesCh.id : null),
    rulesContentMessageId: rulesResult?.messageId,
    rulesAgreementMessageId: agreementResult?.messageId,
    rulesMessageId: agreementResult?.messageId, // Panel persetujuan di #rules
    rolesMessageId: panelResult.rolesMessageId,
    lockedCategoryIds
  };

  if (panelResult.legacyNoticeMessageId) {
    configToSave.legacyNoticeMessageId = panelResult.legacyNoticeMessageId;
  }

  const saved = saveRoleGateConfig(guild.id, configToSave);

  return {
    config: saved,
    channel,
    rulesChannel: rulesCh,
    memberRole,
    maleRole: effectiveMaleRole,
    wongIrengRole: effectiveMaleRole, // alias
    femaleRole,
    categoriesCount: lockedCategoryIds.length,
    rulesResult,
    agreementResult,
    panelResult,
    childAudit,
    adjustedChildChannels,
    rulesEveryoneCanView,
    pilihRoleEveryoneCanView
  };
}

/**
 * Memeriksa status konfigurasi Role Gate di guild
 * @param {import('discord.js').Guild} guild 
 */
function getRoleGateStatus(guild) {
  const config = getRoleGateConfig(guild.id);
  const channel = resolveRoleGateChannel(guild);
  const rulesMatch = findRulesChannelMatch(guild);
  const memberRole = resolveMemberRole(guild);
  const { maleRole, femaleRole, wongIrengRole } = resolveChoiceRoles(guild);
  const effectiveMaleRole = maleRole || wongIrengRole;
  const targetCategories = getTargetCommunityCategories(guild);
  const childAudit = auditLockedCategoryChildChannels(guild, targetCategories);

  const rulesEveryoneCanView = rulesMatch.channel ? canEveryoneViewChannel(rulesMatch.channel, guild) : false;
  const channelEveryoneCanView = channel ? canEveryoneViewChannel(channel, guild) : false;

  const botMember = guild.members.me;
  const hasManageRoles = botMember.permissions.has(PermissionFlagsBits.ManageRoles);
  const hasManageChannels = botMember.permissions.has(PermissionFlagsBits.ManageChannels);

  return {
    hasConfig: !!config,
    config,
    channel,
    channelEveryoneCanView,
    rulesChannel: rulesMatch.channel,
    rulesEveryoneCanView,
    rulesMatch,
    memberRole,
    maleRole: effectiveMaleRole,
    wongIrengRole: effectiveMaleRole,
    femaleRole,
    targetCategories,
    childAudit,
    permissions: {
      hasManageRoles,
      hasManageChannels,
      botHighestRole: botMember.roles.highest
    }
  };
}

module.exports = {
  CUSTOM_IDS,
  SERVER_RULES,
  createServerRulesEmbed,
  canEveryoneViewChannel,
  findRulesChannelMatch,
  findRulesChannel,
  publishOrUpdateServerRules,
  createRulesAgreementPanel,
  createRoleChoicePanel,
  createLegacyRedirectNotice,
  publishOrUpdateRulesAgreement,
  handleRoleGateButton,
  setupRoleGate,
  refreshOrPostPanels,
  getRoleGateStatus,
  getTargetCommunityCategories,
  auditLockedCategoryChildChannels,
  clearActiveClicks: () => activeClicks.clear()
};

