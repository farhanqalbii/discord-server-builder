/**
 * Discord Server Builder Bot - Safe Build Engine
 * Menjalankan proses pembuatan role, kategori, dan channel secara bertahap dan aman.
 */

const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { buildChannelOverwrites } = require('./permissions');
const { getGuildStatsConfig, saveGuildStatsConfig } = require('../services/statsConfig');
const { updateStatsChannels } = require('../services/statsService');
const logger = require('../utils/logger');

// Map penyimpan status build yang sedang aktif per Guild ID
const activeBuilds = new Map();

/**
 * Utility jeda waktu (delay) untuk meredam rate limit Discord
 * @param {number} ms 
 * @returns {Promise<void>}
 */
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Batalkan build aktif untuk guild tertentu
 * @param {string} guildId 
 * @returns {boolean} true jika ada build yang dibatalkan, false jika tidak ada
 */
function cancelBuild(guildId) {
  const current = activeBuilds.get(guildId);
  let cancelled = false;
  if (current) {
    current.cancelled = true;
    cancelled = true;
  }
  try {
    const { cancelReconcile } = require('./reconcileServer');
    if (cancelReconcile(guildId)) {
      cancelled = true;
    }
  } catch {}
  return cancelled;
}

/**
 * Cek apakah build atau reconcile aktif sedang berjalan di guild
 * @param {string} guildId 
 * @returns {boolean}
 */
function isBuildActive(guildId) {
  if (activeBuilds.has(guildId)) return true;
  try {
    const { isReconcileActive } = require('./reconcileServer');
    return isReconcileActive(guildId);
  } catch {
    return false;
  }
}

/**
 * Jalankan proses build server berdasarkan template yang dipilih
 * @param {import('discord.js').Guild} guild 
 * @param {object} template 
 * @param {object} options
 * @param {(progressMsg: string) => Promise<void>} [options.onProgress] 
 * @returns {Promise<object>} Ringkasan hasil build
 */
async function buildServer(guild, template, options = {}) {
  const startTime = Date.now();
  const guildId = guild.id;

  if (activeBuilds.has(guildId)) {
    throw new Error('Proses build lain sedang berjalan di server ini.');
  }

  // Daftarkan build aktif
  const buildState = {
    cancelled: false,
    startedAt: startTime,
    progress: 'Memulai proses build...'
  };
  activeBuilds.set(guildId, buildState);

  const report = {
    success: false,
    cancelled: false,
    createdRoles: [],
    reusedRoles: [],
    createdCategories: [],
    reusedCategories: [],
    createdChannels: [],
    skippedChannels: [],
    failedItems: [],
    durationMs: 0
  };

  /**
   * Helper untuk memperbarui status progres
   * @param {string} msg 
   */
  async function updateProgress(msg) {
    buildState.progress = msg;
    if (typeof options.onProgress === 'function') {
      try {
        await options.onProgress(msg);
      } catch (err) {
        // Abaikan error edit embed progress agar tidak mengganggu proses build
        logger.debug(`Gagal memperbarui progres pesan: ${err.message}`);
      }
    }
  }

  try {
    logger.info(`Memulai proses build server "${guild.name}" (ID: ${guildId}) menggunakan template: ${template.name}`);
    await updateProgress(`Menyiapkan konfigurasi template **${template.name}**...`);

    // 1. Fetch seluruh roles dan channels yang sudah ada di guild
    const existingRoles = await guild.roles.fetch();
    const existingChannels = await guild.channels.fetch();

    // Map untuk menyimpan 'NamaRole' => 'RoleId' (baik yang dibuat baru maupun yang sudah ada)
    const roleMap = new Map();
    // Petakan role yang sudah ada
    for (const [id, role] of existingRoles) {
      roleMap.set(role.name, id);
    }

    // ==========================================
    // TAHAP 1: PEMBUATAN ROLE
    // ==========================================
    if (template.roles && template.roles.length > 0) {
      await updateProgress('Memeriksa dan membuat roles...');

      for (const roleDef of template.roles) {
        // Cek apakah build dibatalkan
        if (buildState.cancelled) {
          report.cancelled = true;
          break;
        }

        // Cek apakah role dengan nama yang sama sudah ada
        const existing = existingRoles.find(
          r => r.name.toLowerCase() === roleDef.name.toLowerCase()
        );

        if (existing) {
          roleMap.set(roleDef.name, existing.id);
          report.reusedRoles.push(existing.name);
          logger.info(`Role "${roleDef.name}" sudah ada. Menggunakan kembali role tersebut.`);
        } else {
          try {
            const createdRole = await guild.roles.create({
              name: roleDef.name,
              color: roleDef.color || undefined,
              hoist: Boolean(roleDef.hoist),
              mentionable: Boolean(roleDef.mentionable),
              permissions: roleDef.permissions || [],
              reason: `Server Builder: Template ${template.name}`
            });

            roleMap.set(roleDef.name, createdRole.id);
            report.createdRoles.push(createdRole.name);
            logger.success(`Role dibuat: "${createdRole.name}"`);
            await updateProgress(`Membuat role: **@${createdRole.name}**...`);
            await sleep(500); // Meredam rate limit Discord
          } catch (err) {
            logger.error(`Gagal membuat role "${roleDef.name}":`, err.message);
            report.failedItems.push({
              type: 'Role',
              name: roleDef.name,
              error: err.message
            });
          }
        }
      }
    }

    // ==========================================
    // TAHAP 2: PEMBUATAN KATEGORI & CHANNEL
    // ==========================================
    const statChannelsTracked = {};
    let statCategoryTracked = null;

    if (!report.cancelled && template.categories && template.categories.length > 0) {
      for (const catDef of template.categories) {
        if (buildState.cancelled) {
          report.cancelled = true;
          break;
        }

        await updateProgress(`Menyiapkan kategori **${catDef.name}**...`);

        // Cek kategori yang sudah ada
        let category = existingChannels.find(
          c => c && c.type === ChannelType.GuildCategory && c.name.toLowerCase() === catDef.name.toLowerCase()
        );

        const categoryOverwrites = buildChannelOverwrites(catDef.preset, guild.roles.everyone.id, roleMap);

        if (category) {
          report.reusedCategories.push(category.name);
          logger.info(`Kategori "${catDef.name}" sudah ada. Menggunakan kategori yang ada.`);
        } else {
          try {
            category = await guild.channels.create({
              name: catDef.name,
              type: ChannelType.GuildCategory,
              permissionOverwrites: categoryOverwrites,
              reason: `Server Builder: Template ${template.name}`
            });
            report.createdCategories.push(category.name);
            logger.success(`Kategori dibuat: "${category.name}"`);
            await sleep(600);
          } catch (err) {
            logger.error(`Gagal membuat kategori "${catDef.name}":`, err.message);
            report.failedItems.push({
              type: 'Kategori',
              name: catDef.name,
              error: err.message
            });
            continue; // Lanjut ke kategori berikutnya jika kategori ini gagal
          }
        }

        if (catDef.isStatsCategory) {
          statCategoryTracked = category.id;
        }

        // Buat channel di dalam kategori ini
        if (catDef.channels && Array.isArray(catDef.channels)) {
          for (const chDef of catDef.channels) {
            if (buildState.cancelled) {
              report.cancelled = true;
              break;
            }

            let existingCh = null;

            // Jika ini channel statistik, periksa via konfigurasi persisten atau prefiks nama
            if (chDef.isStat) {
              const statsConfig = getGuildStatsConfig(guildId);
              if (statsConfig && statsConfig.channels && statsConfig.channels[chDef.isStat]) {
                const savedId = statsConfig.channels[chDef.isStat];
                existingCh = existingChannels.get(savedId);
              }

              if (!existingCh) {
                const prefix = chDef.name.substring(0, chDef.name.lastIndexOf('-') + 1);
                existingCh = existingChannels.find(
                  c => c && c.parentId === category.id && c.type === chDef.type && c.name.startsWith(prefix)
                );
              }
            }

            // Pemeriksaan nama channel reguler
            if (!existingCh) {
              existingCh = existingChannels.find(
                c => c && c.parentId === category.id && c.name.toLowerCase() === chDef.name.toLowerCase() && c.type === chDef.type
              );
            }

            if (existingCh) {
              if (chDef.isStat) {
                statChannelsTracked[chDef.isStat] = existingCh.id;
                statCategoryTracked = category.id;
              }
              report.skippedChannels.push(`${category.name} / ${existingCh.name}`);
              logger.info(`Channel "${chDef.name}" sudah ada di dalam "${category.name}". Dilewati.`);
              continue;
            }

            // Hitung permission overwrites khusus channel
            const channelOverwrites = buildChannelOverwrites(chDef.preset, guild.roles.everyone.id, roleMap);

            try {
              const createdCh = await guild.channels.create({
                name: chDef.name,
                type: chDef.type,
                parent: category.id,
                topic: chDef.topic || undefined,
                permissionOverwrites: channelOverwrites,
                reason: `Server Builder: Template ${template.name}`
              });

              if (chDef.isStat) {
                statChannelsTracked[chDef.isStat] = createdCh.id;
                statCategoryTracked = category.id;
              }

              report.createdChannels.push(`${category.name} / ${createdCh.name}`);
              logger.success(`Channel dibuat: "${createdCh.name}" (${category.name})`);
              await updateProgress(`Membuat channel: **#${createdCh.name}** di ${category.name}...`);
              await sleep(600);
            } catch (err) {
              logger.error(`Gagal membuat channel "${chDef.name}":`, err.message);
              report.failedItems.push({
                type: 'Channel',
                name: `${category.name} / ${chDef.name}`,
                error: err.message
              });
            }
          }
        }
      }

      // Jika template menyertakan channel statistik, simpan konfigurasi dan perbarui nama dengan data aktual
      if (!report.cancelled && Object.keys(statChannelsTracked).length > 0) {
        await updateProgress('Menginisialisasi dan memperbarui angka statistik server...');
        saveGuildStatsConfig(guildId, {
          enabled: true,
          categoryId: statCategoryTracked,
          channels: statChannelsTracked
        });

        try {
          await updateStatsChannels(guild, { force: true });
          logger.success(`Channel statistik untuk server "${guild.name}" berhasil diinisialisasi.`);
        } catch (statErr) {
          logger.warn(`Pembaruan awal statistik gagal: ${statErr.message}`);
        }
      }
    }

    report.success = !report.cancelled;
    report.durationMs = Date.now() - startTime;
    return report;

  } catch (fatalError) {
    logger.error('Error fatal saat menjalankan build server:', fatalError);
    report.failedItems.push({
      type: 'Fatal',
      name: 'Build Process',
      error: fatalError.message
    });
    report.durationMs = Date.now() - startTime;
    return report;
  } finally {
    activeBuilds.delete(guildId);
  }
}

module.exports = {
  buildServer,
  cancelBuild,
  isBuildActive
};
