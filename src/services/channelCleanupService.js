/**
 * Discord Server Builder Bot - Channel Cleanup Service
 * Mekanisme penghapusan eksplisit dan aman untuk channel yang telah dikeluarkan
 * dari template resmi Friends & Hangout:
 * 1. Channel teks `📅・events` di kategori `ACTIVITIES`
 * 2. Voice channel `Late Night Talk` di kategori `VOICE LOUNGE`
 *
 * Prinsip Keamanan & Guardrails:
 * - Mengambil data channel terbaru dari Discord API sebelum preview dan sebelum eksekusi.
 * - Hanya menargetkan kedua channel tersebut secara spesifik berdasarkan nama, tipe, dan kategori.
 * - Menampilkan nama, tipe, kategori, dan ID setiap channel pada preview.
 * - Menjelaskan secara tegas bahwa riwayat pesan akan hilang permanen saat channel dihapus.
 * - Mewajibkan konfirmasi eksplisit dari administrator yang memulai proses.
 * - Saat konfirmasi ditekan: memvalidasi ulang bahwa setiap channel masih memiliki ID, nama,
 *   tipe, dan kategori yang sama persis dengan hasil preview.
 * - Jika ditemukan kandidat ambigu, ID berubah, channel tidak lagi cocok, atau validasi gagal,
 *   penghapusan dibatalkan dengan penjelasan alasan.
 * - TIDAK PERNAH menghapus kategori `ACTIVITIES` atau `VOICE LOUNGE`.
 * - TIDAK PERNAH menghapus channel lain, role, pesan di channel lain, atau permission yang tidak berkaitan.
 */

const { ChannelType, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const { normalizeName } = require('../builders/matchingUtils');
const logger = require('../utils/logger');

// Definisi target channel resmi yang dikeluarkan dari template
const REMOVED_TEMPLATE_TARGETS = [
  {
    key: 'events',
    expectedName: '📅・events',
    normalizedName: 'events',
    expectedCategory: 'ACTIVITIES',
    normalizedCategory: 'activities',
    type: ChannelType.GuildText,
    typeLabel: 'Teks (GuildText)'
  },
  {
    key: 'late_night_talk',
    expectedName: 'Late Night Talk',
    normalizedName: 'latenighttalk',
    expectedCategory: 'VOICE LOUNGE',
    normalizedCategory: 'voicelounge',
    type: ChannelType.GuildVoice,
    typeLabel: 'Voice (GuildVoice)'
  }
];

const WARNING_COLOR = 0xF39C12;
const ERROR_COLOR = 0xE74C3C;
const SUCCESS_COLOR = 0x2ECC71;
const INFO_COLOR = 0x3498DB;

/**
 * Audit read-only untuk mendeteksi keberadaan channel target di server.
 * Mengambil data terbaru dari Discord API (jika method fetch tersedia),
 * memeriksa kecocokan nama, tipe, dan kategori parent, serta mendeteksi ambiguitas.
 *
 * @param {import('discord.js').Guild} guild 
 * @param {object} [options]
 * @param {boolean} [options.skipFetch] - Jika true, lewati pemanggilan API fetch
 * @returns {Promise<object>} Hasil audit pembersihan channel
 */
async function auditRemovedTemplateChannels(guild, options = {}) {
  if (!guild || !guild.channels) {
    return {
      canDelete: false,
      hasAmbiguity: false,
      targetsFound: [],
      ambiguities: [],
      notFound: [],
      botHasPermission: false,
      error: 'Guild atau objek channels tidak valid.'
    };
  }

  // 1. Ambil data channel terbaru dari Discord API jika fetch tersedia
  if (typeof guild.channels.fetch === 'function' && !options.skipFetch) {
    try {
      await guild.channels.fetch();
    } catch (err) {
      logger.debug(`[CLEANUP] Gagal fetch channel terbaru dari Discord API: ${err.message}`);
    }
  }

  const cache = guild.channels.cache || new Map();

  // 2. Periksa izin bot (ManageChannels)
  const botMember = guild.members && guild.members.me;
  const botHasPermission = botMember
    ? (botMember.permissions ? botMember.permissions.has(PermissionFlagsBits.ManageChannels) : true)
    : true;

  const targetsFound = [];
  const ambiguities = [];
  const notFound = [];

  const allChannels = [];
  for (const [, ch] of cache) {
    if (ch && ch.name) {
      allChannels.push(ch);
    }
  }

  for (const targetDef of REMOVED_TEMPLATE_TARGETS) {
    // 3. Cari kandidat di seluruh server berdasarkan tipe dan kecocokan nama (exact atau normalized)
    const matchingCandidates = allChannels.filter(ch => {
      if (ch.type !== targetDef.type) return false;
      const isExact = ch.name.toLowerCase() === targetDef.expectedName.toLowerCase();
      const isNorm = normalizeName(ch.name) === targetDef.normalizedName;
      return isExact || isNorm;
    });

    if (matchingCandidates.length === 0) {
      notFound.push({
        key: targetDef.key,
        expectedName: targetDef.expectedName,
        expectedCategory: targetDef.expectedCategory,
        typeLabel: targetDef.typeLabel,
        reason: 'Channel tidak ditemukan di server (sudah terhapus atau belum pernah dibuat).'
      });
      continue;
    }

    // 4. Evaluasi parent kategori untuk setiap kandidat
    const inTargetCategory = matchingCandidates.filter(ch => {
      if (!ch.parentId) return false;
      const parent = cache.get(ch.parentId);
      if (!parent || parent.type !== ChannelType.GuildCategory) return false;
      const parentNorm = normalizeName(parent.name);
      return parentNorm.includes(targetDef.normalizedCategory) ||
             parent.name.toLowerCase().includes(targetDef.expectedCategory.toLowerCase());
    });

    // 5. Evaluasi kecocokan pasti vs ambiguitas
    if (inTargetCategory.length > 1) {
      // Ditemukan beberapa kandidat di kategori target -> AMBIGU!
      ambiguities.push({
        key: targetDef.key,
        expectedName: targetDef.expectedName,
        expectedCategory: targetDef.expectedCategory,
        reason: `Ditemukan ${inTargetCategory.length} kandidat channel di kategori ${targetDef.expectedCategory} (${inTargetCategory.map(c => `#${c.name}`).join(', ')}). Diperlukan peninjauan manual administrator sebelum tindakan apa pun.`,
        candidates: inTargetCategory.map(c => ({
          id: c.id,
          name: c.name,
          parentId: c.parentId,
          parentName: cache.get(c.parentId)?.name || 'Unknown'
        }))
      });
    } else if (inTargetCategory.length === 1) {
      // Ditemukan tepat 1 channel di kategori target yang sesuai
      const matchedChannel = inTargetCategory[0];
      const parentCat = cache.get(matchedChannel.parentId);

      targetsFound.push({
        key: targetDef.key,
        channel: matchedChannel,
        id: matchedChannel.id,
        name: matchedChannel.name,
        type: matchedChannel.type,
        typeLabel: targetDef.typeLabel,
        categoryId: matchedChannel.parentId,
        categoryName: parentCat ? parentCat.name : targetDef.expectedCategory
      });
    } else {
      // Channel dengan nama serupa ada di luar kategori target (misal di kategori lain atau root)
      // Demi keamanan, batalkan dan laporkan sebagai ambigu/perlu peninjauan
      ambiguities.push({
        key: targetDef.key,
        expectedName: targetDef.expectedName,
        expectedCategory: targetDef.expectedCategory,
        reason: `Channel dengan nama serupa ditemukan di luar kategori ${targetDef.expectedCategory} (${matchingCandidates.map(c => `#${c.name} [Parent: ${c.parentId ? cache.get(c.parentId)?.name || 'Unknown' : 'Root'}]`).join(', ')}). Tidak cocok secara pasti, penghapusan otomatis dibatalkan.`,
        candidates: matchingCandidates.map(c => ({
          id: c.id,
          name: c.name,
          parentId: c.parentId,
          parentName: c.parentId ? (cache.get(c.parentId)?.name || 'Unknown') : 'Root'
        }))
      });
    }
  }

  const hasAmbiguity = ambiguities.length > 0;
  const canDelete = !hasAmbiguity && targetsFound.length > 0 && botHasPermission;

  return {
    canDelete,
    hasAmbiguity,
    targetsFound,
    ambiguities,
    notFound,
    botHasPermission,
    historyLossWarning: '⚠️ PERINGATAN PENTING: Penghapusan channel Discord bersifat permanen dan menghilangkan seluruh riwayat pesan, rekaman suara, dan obrolan pada channel tersebut.'
  };
}

/**
 * Eksekusi penghapusan channel yang dikeluarkan dari template secara aman dan eksplisit.
 * Memerlukan options.confirmed === true.
 * Memvalidasi ulang bahwa setiap channel masih memiliki ID, nama, tipe, dan kategori yang sama
 * persis dengan hasil preview.
 *
 * @param {import('discord.js').Guild} guild 
 * @param {object} options 
 * @param {boolean} options.confirmed - Wajib true untuk melanjutkan
 * @param {Array<object>} [options.expectedTargets] - Daftar target hasil preview untuk validasi ulang
 * @param {string} [options.reason] - Alasan audit log
 * @param {boolean} [options.skipFetch] - Jika true, lewati pemanggilan API fetch
 * @returns {Promise<object>}
 */
async function deleteRemovedTemplateChannels(guild, options = {}) {
  // 1. Verifikasi konfirmasi eksplisit dari administrator
  if (!options || options.confirmed !== true) {
    throw new Error('Penghapusan memerlukan konfirmasi eksplisit dari administrator (options.confirmed wajib true).');
  }

  // 2. Ambil data channel terbaru dari Discord API sebelum validasi ulang
  if (typeof guild?.channels?.fetch === 'function' && !options.skipFetch) {
    try {
      await guild.channels.fetch();
    } catch (err) {
      logger.debug(`[CLEANUP] Gagal fetch channel terbaru saat konfirmasi: ${err.message}`);
    }
  }

  const cache = guild?.channels?.cache || new Map();

  // 3. Periksa izin bot
  const botMember = guild?.members?.me;
  if (botMember?.permissions && !botMember.permissions.has(PermissionFlagsBits.ManageChannels)) {
    throw new Error('Bot tidak memiliki izin "Manage Channels" (Kelola Channel) untuk menghapus channel.');
  }

  // 4. Periksa apakah terdapat ambiguitas di server saat ini
  const currentAudit = await auditRemovedTemplateChannels(guild, { skipFetch: true });
  if (!options.expectedTargets && currentAudit.hasAmbiguity) {
    throw new Error('Penghapusan dibatalkan karena terdapat channel yang ambigu atau tidak cocok secara pasti. Diperlukan peninjauan manual.');
  }

  // 5. Validasi ulang identitas channel berdasarkan hasil preview (jika diberikan)
  const targetsToDelete = [];
  const cancelledChannels = [];

  if (Array.isArray(options.expectedTargets) && options.expectedTargets.length > 0) {
    for (const expected of options.expectedTargets) {
      const current = cache.get(expected.id);

      // A. Cek apakah ID channel masih ada
      if (!current) {
        cancelledChannels.push({
          id: expected.id,
          name: expected.name,
          reason: `ID channel (${expected.id}) tidak ditemukan lagi di Discord (mungkin telah dihapus manual atau ID berubah).`
        });
        continue;
      }

      // B. Cek apakah channel memiliki ambiguitas di server saat ini
      const ambig = currentAudit.ambiguities.find(a => a.key === expected.key);
      if (ambig) {
        cancelledChannels.push({
          id: expected.id,
          name: expected.name,
          reason: ambig.reason
        });
        continue;
      }

      // C. Cek apakah nama channel berubah
      if (current.name.toLowerCase() !== expected.name.toLowerCase()) {
        cancelledChannels.push({
          id: expected.id,
          name: expected.name,
          reason: `Nama channel telah berubah dari "${expected.name}" menjadi "${current.name}". Validasi gagal.`
        });
        continue;
      }

      // C. Cek apakah tipe channel berubah
      if (current.type !== expected.type) {
        cancelledChannels.push({
          id: expected.id,
          name: expected.name,
          reason: `Tipe channel telah berubah dari ${expected.type} menjadi ${current.type}. Validasi gagal.`
        });
        continue;
      }

      // D. Cek apakah kategori induk channel berpindah
      if (expected.categoryId && current.parentId !== expected.categoryId) {
        const currentParent = cache.get(current.parentId);
        cancelledChannels.push({
          id: expected.id,
          name: expected.name,
          reason: `Kategori induk channel telah berpindah dari "${expected.categoryName}" ke "${currentParent?.name || 'Root'}". Validasi gagal.`
        });
        continue;
      }

      targetsToDelete.push({
        ...expected,
        channel: current
      });
    }
  } else {
    // Jika expectedTargets tidak disertakan, gunakan hasil audit segar
    targetsToDelete.push(...currentAudit.targetsFound);
  }

  // 6. Jika tidak ada target yang valid untuk dihapus
  if (targetsToDelete.length === 0) {
    return {
      success: true,
      deletedCount: 0,
      deletedChannels: [],
      cancelledChannels,
      notFound: currentAudit.notFound,
      message: cancelledChannels.length > 0
        ? 'Penghapusan seluruh channel dibatalkan karena validasi identitas tidak cocok.'
        : 'Tidak ada channel target yang ditemukan untuk dihapus (sudah terhapus atau tidak ada di server).'
    };
  }

  const deletedChannels = [];
  const reason = options.reason || 'Server Builder: Penghapusan channel template Friends & Hangout yang dikeluarkan (dikonfirmasi admin)';

  // 7. Eksekusi penghapusan HANYA pada target yang telah tervalidasi
  for (const target of targetsToDelete) {
    const ch = target.channel;

    // Safety checks ketat:
    // - Pastikan bukan kategori
    if (ch.type === ChannelType.GuildCategory) {
      throw new Error(`Keamanan terpicu: Channel target ID ${ch.id} adalah kategori (${ch.name}). Penghapusan dibatalkan.`);
    }
    // - Pastikan ID valid dan bukan guild id
    if (!ch.id || ch.id === guild.id) {
      throw new Error(`Keamanan terpicu: ID channel tidak valid (${ch.id}). Penghapusan dibatalkan.`);
    }

    try {
      await ch.delete(reason);
      deletedChannels.push({
        id: target.id,
        name: target.name,
        typeLabel: target.typeLabel,
        categoryName: target.categoryName
      });
      logger.success(`[CLEANUP] Channel "${target.name}" (ID: ${target.id}, Kategori: "${target.categoryName}") berhasil dihapus.`);
    } catch (err) {
      logger.error(`[CLEANUP] Gagal menghapus channel "${target.name}" (ID: ${target.id}):`, err.message);
      throw new Error(`Gagal menghapus channel ${target.name} (${target.id}): ${err.message}`);
    }
  }

  return {
    success: true,
    deletedCount: deletedChannels.length,
    deletedChannels,
    cancelledChannels,
    notFound: currentAudit.notFound,
    preservedCategories: ['ACTIVITIES', 'VOICE LOUNGE']
  };
}

/**
 * Membangun Discord Embed untuk preview pembersihan channel sebelum konfirmasi.
 * Menampilkan nama, tipe, kategori, dan ID channel yang akan dihapus,
 * serta peringatan hilangnya riwayat pesan.
 *
 * @param {object} audit - Hasil dari auditRemovedTemplateChannels
 * @returns {EmbedBuilder}
 */
function buildCleanupPreviewEmbed(audit) {
  const embed = new EmbedBuilder().setTimestamp();

  if (audit.hasAmbiguity) {
    embed
      .setColor(ERROR_COLOR)
      .setTitle('⚠️ Pembersihan Dibatalkan: Ditemukan Ambiguitas Channel')
      .setDescription(
        'Penghapusan channel otomatis dibatalkan karena ditemukan kandidat channel yang ambigu atau berada di luar kategori yang diharapkan.\n\n' +
        '**Rincian Ambiguitas:**\n' +
        audit.ambiguities.map(a => `• **${a.expectedName}** (${a.expectedCategory}):\n  └─ ${a.reason}`).join('\n') +
        '\n\n*Silakan periksa dan rapikan channel terkait secara manual melalui antarmuka Discord terlebih dahulu.*'
      );
    return embed;
  }

  if (audit.targetsFound.length === 0) {
    embed
      .setColor(INFO_COLOR)
      .setTitle('ℹ️ Tidak Ada Channel yang Perlu Dihapus')
      .setDescription(
        'Struktur server sudah bersih dari channel yang dikeluarkan dari template Friends & Hangout.\n\n' +
        '**Status Target:**\n' +
        audit.notFound.map(n => `• **${n.expectedName}** (${n.typeLabel}) di kategori **${n.expectedCategory}**: *Tidak ada di server (sudah terhapus/belum pernah dibuat).*`).join('\n')
      );
    return embed;
  }

  // Terdapat target yang ditemukan dan siap dihapus setelah konfirmasi
  let channelListText = '';
  for (const t of audit.targetsFound) {
    channelListText +=
      `• **${t.name}**\n` +
      `  - Tipe Channel: \`${t.typeLabel}\`\n` +
      `  - Kategori Induk: **${t.categoryName}**\n` +
      `  - ID Channel: \`${t.id}\`\n\n`;
  }

  let notFoundText = '';
  if (audit.notFound.length > 0) {
    notFoundText =
      '**Channel yang Sudah Tidak Ada:**\n' +
      audit.notFound.map(n => `• **${n.expectedName}**: *Tidak ditemukan (sudah terhapus).*`).join('\n') +
      '\n\n';
  }

  embed
    .setColor(WARNING_COLOR)
    .setTitle('🗑️ Preview Penghapusan Channel Template Friends & Hangout')
    .setDescription(
      'Channel di bawah ini telah dikeluarkan dari template resmi Friends & Hangout dan siap dihapus dari server.\n\n' +
      '**Daftar Channel Target yang Akan Dihapus:**\n' +
      channelListText +
      notFoundText +
      '⚠️ **PERINGATAN PENGHAPUSAN PERMANEN:**\n' +
      '• Penghapusan channel Discord bersifat **permanen** dan **TIDAK DAPAT DIBATALKAN**.\n' +
      '• **Seluruh riwayat pesan, rekaman suara, obrolan teks, pin, dan media pada channel yang dihapus akan HILANG SELAMANYA.**\n\n' +
      '🛡️ **Jaminan Keamanan Sumber Daya:**\n' +
      '• Kategori **`ACTIVITIES`** dan **`VOICE LOUNGE`** **TETAP DIPERTAHANKAN**.\n' +
      '• Channel lain di ACTIVITIES (`gaming`, `music`, `recommendations`) **TETAP UTUH**.\n' +
      '• Channel lain di VOICE LOUNGE (`Chill Room`, `Gaming Room`, `AFK`) **TETAP UTUH**.\n' +
      '• Seluruh role, pesan di channel lain, dan permission server **TIDAK ADA YANG DIUBAH**.\n\n' +
      '*Tekan tombol "Konfirmasi Hapus" di bawah hanya jika kamu yakin ingin menghapus channel tersebut.*'
    )
    .setFooter({ text: 'Discord Server Builder • Konfirmasi Eksplisit Diperlukan' });

  return embed;
}

module.exports = {
  REMOVED_TEMPLATE_TARGETS,
  auditRemovedTemplateChannels,
  deleteRemovedTemplateChannels,
  buildCleanupPreviewEmbed
};
