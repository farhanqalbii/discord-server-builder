/**
 * Discord Server Builder Bot - Safe Reconcile Engine
 * Menyelaraskan struktur server dengan template secara non-destruktif:
 * - Tidak pernah menghapus channel, kategori, role, atau permission existing.
 * - Menggunakan pencocokan cerdas bertingkat (exact -> normalized -> fallback cross-category).
 * - Mencegah duplikasi sumber daya dan mendeteksi ambiguitas.
 */

const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { buildChannelOverwrites } = require('./permissions');
const {
  findRoleMatch,
  findCategoryMatch,
  findChannelMatch,
  normalizeName
} = require('./matchingUtils');
const { getGuildStatsConfig, saveGuildStatsConfig } = require('../services/statsConfig');
const { updateStatsChannels } = require('../services/statsService');
const { saveRoleGateConfig } = require('../services/roleGateConfig');
const logger = require('../utils/logger');

// Tracking build/reconcile aktif per guild
const activeReconciles = new Map();

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Batalkan proses reconcile aktif untuk guild tertentu
 * @param {string} guildId 
 * @returns {boolean}
 */
function cancelReconcile(guildId) {
  const current = activeReconciles.get(guildId);
  if (current) {
    current.cancelled = true;
    return true;
  }
  return false;
}

/**
 * Cek apakah reconcile sedang aktif di guild
 * @param {string} guildId 
 * @returns {boolean}
 */
function isReconcileActive(guildId) {
  return activeReconciles.has(guildId);
}

/**
 * Rekonsiliasi struktur server dengan template secara aman (SAFE RECONCILE MODE)
 * @param {import('discord.js').Guild} guild 
 * @param {object} template 
 * @param {object} [options]
 * @param {(progressMsg: string) => Promise<void>} [options.onProgress]
 * @returns {Promise<object>} Ringkasan rekonsiliasi
 */
async function reconcileServerTemplate(guild, template, options = {}) {
  const startTime = Date.now();
  const guildId = guild.id;

  if (activeReconciles.has(guildId)) {
    throw new Error('Proses rekonsiliasi/build lain sedang berjalan di server ini.');
  }

  const reconcileState = {
    cancelled: false,
    startedAt: startTime,
    progress: 'Memulai Safe Reconcile Mode...'
  };
  activeReconciles.set(guildId, reconcileState);

  const report = {
    success: false,
    cancelled: false,
    categories: {
      existing: 0,
      created: 0,
      existingList: [],
      createdList: []
    },
    channels: {
      existing: 0,
      created: 0,
      skipped: 0,
      existingList: [],
      createdList: []
    },
    roles: {
      existing: 0,
      created: 0,
      renamed: 0,
      existingList: [],
      createdList: [],
      renamedList: []
    },
    misplacedChannels: [],
    ambiguities: [],
    failedItems: [],
    durationMs: 0
  };

  async function updateProgress(msg) {
    reconcileState.progress = msg;
    if (typeof options.onProgress === 'function') {
      try {
        await options.onProgress(msg);
      } catch (err) {
        logger.debug(`Gagal memperbarui pesan progres reconcile: ${err.message}`);
      }
    }
  }

  try {
    logger.info(`[SAFE RECONCILE] Memulai rekonsiliasi untuk server "${guild.name}" (ID: ${guildId}) menggunakan template: ${template.name}`);
    await updateProgress(`Memindai struktur server untuk template **${template.name}**...`);

    // 1. Ambil seluruh data existing dari Discord API
    const existingRoles = await guild.roles.fetch();
    const existingChannels = await guild.channels.fetch();

    const roleMap = new Map();
    for (const [id, role] of existingRoles) {
      roleMap.set(role.name, id);
    }

    // ==========================================
    // TAHAP 1: ROLE RECONCILIATION
    // ==========================================
    if (template.roles && template.roles.length > 0) {
      await updateProgress('Mencocokkan dan memeriksa roles...');

      for (const roleDef of template.roles) {
        if (reconcileState.cancelled) {
          report.cancelled = true;
          break;
        }

        const matchResult = findRoleMatch(existingRoles, roleDef);

        if (matchResult.isAmbiguous) {
          // Ambiguitas terdeteksi: jangan buat role baru
          const primaryMatch = matchResult.candidates[0];
          roleMap.set(roleDef.name, primaryMatch.id);
          report.roles.existing++;
          report.roles.existingList.push(primaryMatch.name);
          report.ambiguities.push({
            type: 'Role',
            target: roleDef.name,
            reason: `Ditemukan ${matchResult.candidates.length} role serupa (${matchResult.candidates.map(r => r.name).join(', ')}). Role baru tidak dibuat. Menggunakan "${primaryMatch.name}".`
          });
          logger.warn(`[RECONCILE] Ambiguitas role untuk "${roleDef.name}": ditemukan ${matchResult.candidates.length} kandidat.`);
        } else if (matchResult.match) {
          // Role sudah ada -> reuse
          const existingRole = matchResult.match;
          roleMap.set(roleDef.name, existingRole.id);
          report.roles.existing++;
          report.roles.existingList.push(existingRole.name);
          logger.info(`[RECONCILE] Role "${roleDef.name}" cocok dengan existing role "@${existingRole.name}". Menggunakan kembali.`);

          // Jika role lama terdeteksi sebagai legacy alias (misal "wong ireng jembuden" untuk "Male"),
          // perbarui namanya menjadi nama target baru agar ID & member tetap dipertahankan
          if ((matchResult.isLegacyAlias || existingRole.name.toLowerCase() === 'wong ireng jembuden') && roleDef.name === 'Male') {
            const oldName = existingRole.name;
            if (typeof existingRole.setName === 'function') {
              try {
                await existingRole.setName(roleDef.name, `Safe Reconcile: Migrasi nama role identitas ke ${roleDef.name}`);
                logger.success(`[RECONCILE] Berhasil memperbarui nama role lama "@${oldName}" menjadi "@${roleDef.name}".`);
              } catch (renameErr) {
                logger.warn(`[RECONCILE] Gagal mengubah nama role lama: ${renameErr.message}`);
              }
            }
            report.roles.renamed++;
            report.roles.renamedList.push({
              oldName,
              newName: roleDef.name,
              id: existingRole.id
            });
          }
        } else {
          // Role belum ada -> buat baru
          try {
            const createdRole = await guild.roles.create({
              name: roleDef.name,
              color: roleDef.color || undefined,
              hoist: Boolean(roleDef.hoist),
              mentionable: Boolean(roleDef.mentionable),
              permissions: roleDef.permissions || [],
              reason: `Server Builder (Safe Reconcile): Template ${template.name}`
            });

            roleMap.set(roleDef.name, createdRole.id);
            report.roles.created++;
            report.roles.createdList.push(createdRole.name);
            logger.success(`[RECONCILE] Role baru dibuat: "@${createdRole.name}"`);
            await updateProgress(`Membuat role baru: **@${createdRole.name}**...`);
            await sleep(500);
          } catch (err) {
            logger.error(`[RECONCILE] Gagal membuat role "${roleDef.name}":`, err.message);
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
    // TAHAP 2: CATEGORY & CHANNEL RECONCILIATION
    // ==========================================
    const statChannelsTracked = {};
    let statCategoryTracked = null;
    let trackedPilihRoleId = null;
    let isPilihRoleAmbiguous = false;

    if (!report.cancelled && template.categories && template.categories.length > 0) {
      for (const catDef of template.categories) {
        if (reconcileState.cancelled) {
          report.cancelled = true;
          break;
        }

        await updateProgress(`Memeriksa kategori **${catDef.name}**...`);

        // Pencocokan kategori (exact -> normalized)
        const catMatchResult = findCategoryMatch(existingChannels, catDef);
        let category = null;

        if (catMatchResult.isAmbiguous) {
          // Ambiguitas kategori: jangan buat kategori baru
          category = catMatchResult.candidates[0];
          report.categories.existing++;
          report.categories.existingList.push(category.name);
          report.ambiguities.push({
            type: 'Category',
            target: catDef.name,
            reason: `Ditemukan ${catMatchResult.candidates.length} kategori serupa (${catMatchResult.candidates.map(c => c.name).join(', ')}). Kategori baru tidak dibuat. Menggunakan "${category.name}".`
          });
          logger.warn(`[RECONCILE] Ambiguitas kategori untuk "${catDef.name}". Menggunakan "${category.name}".`);
        } else if (catMatchResult.match) {
          // Kategori sudah ada -> reuse
          category = catMatchResult.match;
          report.categories.existing++;
          report.categories.existingList.push(category.name);
          logger.info(`[RECONCILE] Kategori "${catDef.name}" cocok dengan existing "${category.name}". Menggunakan kembali.`);
        } else {
          // Kategori belum ada -> buat baru
          try {
            const categoryOverwrites = buildChannelOverwrites(catDef.preset, guild.roles.everyone.id, roleMap);
            category = await guild.channels.create({
              name: catDef.name,
              type: ChannelType.GuildCategory,
              permissionOverwrites: categoryOverwrites,
              reason: `Server Builder (Safe Reconcile): Template ${template.name}`
            });

            report.categories.created++;
            report.categories.createdList.push(category.name);
            logger.success(`[RECONCILE] Kategori baru dibuat: "${category.name}"`);
            await updateProgress(`Membuat kategori baru: **${category.name}**...`);
            await sleep(600);
          } catch (err) {
            logger.error(`[RECONCILE] Gagal membuat kategori "${catDef.name}":`, err.message);
            report.failedItems.push({
              type: 'Category',
              name: catDef.name,
              error: err.message
            });
            continue;
          }
        }

        if (catDef.isStatsCategory && category) {
          statCategoryTracked = category.id;
        }

        // ----------------------------------------------------
        // PENCOCOKAN CHANNEL DI DALAM KATEGORI INI
        // ----------------------------------------------------
        if (catDef.channels && Array.isArray(catDef.channels)) {
          for (const chDef of catDef.channels) {
            if (reconcileState.cancelled) {
              report.cancelled = true;
              break;
            }

            const isPilihRoleChannel = normalizeName(chDef.name) === 'pilihrole';

            // Jalankan urutan pencocokan channel wajib:
            // 1. Exact match di kategori target.
            // 2. Normalized match di kategori target.
            // 3. Normalized match di kategori lain/root.
            // 4. Jika tepat 1 kandidat -> reuse existing.
            // 5. Jika > 1 kandidat -> AMBIGUOUS (JANGAN buat baru).
            // 6. Jika tidak ada -> buat baru.
            const chMatchResult = findChannelMatch(existingChannels, chDef, category);

            if (chMatchResult.isAmbiguous) {
              // AMBIGUITY: Jangan buat channel baru! Laporkan ke admin
              if (isPilihRoleChannel) {
                isPilihRoleAmbiguous = true;
                trackedPilihRoleId = null;
              }

              const candidateNames = chMatchResult.candidates.map(c => `#${c.name}`).join(', ');
              report.ambiguities.push({
                type: 'Channel',
                target: `${category ? category.name : 'Root'} / ${chDef.name}`,
                reason: `Ditemukan ${chMatchResult.candidates.length} channel serupa (${candidateNames}). Channel baru TIDAK dibuat untuk mencegah duplikasi. Silakan pilih secara manual.`
              });
              // Tetap catat sebagai skipped agar tidak hilang jejak
              report.channels.skipped++;
              report.channels.existing++;
              report.channels.existingList.push(`${category ? category.name : 'Root'} / ${chDef.name} (Ambigu)`);
              logger.warn(`[RECONCILE] Ambiguitas channel untuk "${chDef.name}": ditemukan ${chMatchResult.candidates.length} kandidat. Channel baru tidak dibuat.`);
              continue;
            }

            if (chMatchResult.match) {
              // Channel existing ditemukan (baik exact, normalized, maupun cross-category)
              const existingCh = chMatchResult.match;
              report.channels.existing++;
              report.channels.skipped++;
              report.channels.existingList.push(`${category ? category.name : 'Existing'} / ${existingCh.name}`);

              // Periksa apakah lokasi channel saat ini berbeda dengan kategori target template (berdasarkan ID kategori)
              const targetCategoryId = category ? category.id : null;
              const currentParentId = existingCh.parentId || null;

              if (currentParentId !== targetCategoryId) {
                const currentParentCat = currentParentId ? existingChannels.get(currentParentId) : null;
                const currentLocation = currentParentCat ? currentParentCat.name : 'Root';
                const targetCategoryName = category ? category.name : 'Root';

                report.misplacedChannels.push({
                  channelId: existingCh.id,
                  channelName: existingCh.name,
                  currentLocation: currentLocation,
                  currentParentId: currentParentId,
                  targetCategoryName: targetCategoryName,
                  targetCategoryId: targetCategoryId
                });

                logger.warn(`[RECONCILE] Channel "#${existingCh.name}" berada di lokasi yang salah: "${currentLocation}" (Target: "${targetCategoryName}"). Dipertahankan tanpa dipindahkan.`);
              }

              if (chDef.isStat) {
                statChannelsTracked[chDef.isStat] = existingCh.id;
              }

              if (isPilihRoleChannel && !isPilihRoleAmbiguous) {
                trackedPilihRoleId = existingCh.id;
              }

              logger.info(`[RECONCILE] Channel "${chDef.name}" ditemukan sebagai existing "#${existingCh.name}" (Lokasi: ${chMatchResult.location}). Dipertahankan.`);
              continue;
            }

            // Tidak ada kandidat sama sekali -> buat baru
            try {
              const channelOverwrites = buildChannelOverwrites(chDef.preset, guild.roles.everyone.id, roleMap);
              const createdCh = await guild.channels.create({
                name: chDef.name,
                type: chDef.type,
                parent: category ? category.id : undefined,
                topic: chDef.topic || undefined,
                permissionOverwrites: channelOverwrites,
                reason: `Server Builder (Safe Reconcile): Template ${template.name}`
              });

              if (chDef.isStat) {
                statChannelsTracked[chDef.isStat] = createdCh.id;
              }

              if (isPilihRoleChannel && !isPilihRoleAmbiguous) {
                trackedPilihRoleId = createdCh.id;
              }

              report.channels.created++;
              report.channels.createdList.push(`${category ? category.name : 'Root'} / ${createdCh.name}`);
              logger.success(`[RECONCILE] Channel baru dibuat: "${createdCh.name}" (${category ? category.name : 'Root'})`);
              await updateProgress(`Membuat channel baru: **#${createdCh.name}**...`);
              await sleep(600);
            } catch (err) {
              if (isPilihRoleChannel) {
                trackedPilihRoleId = null;
              }
              logger.error(`[RECONCILE] Gagal membuat channel "${chDef.name}":`, err.message);
              report.failedItems.push({
                type: 'Channel',
                name: `${category ? category.name : 'Root'} / ${chDef.name}`,
                error: err.message
              });
            }
          }
        }
      }

      // Sinkronisasi channel statistik jika ada channel yang terdeteksi / dibuat
      if (!report.cancelled && Object.keys(statChannelsTracked).length > 0) {
        await updateProgress('Menyinkronkan channel statistik server...');
        saveGuildStatsConfig(guildId, {
          enabled: true,
          categoryId: statCategoryTracked,
          channels: statChannelsTracked
        });

        try {
          await updateStatsChannels(guild, { force: true });
          logger.success(`[RECONCILE] Channel statistik untuk "${guild.name}" berhasil disinkronkan.`);
        } catch (statErr) {
          logger.warn(`[RECONCILE] Pembaruan awal statistik gagal: ${statErr.message}`);
        }
      }

      // Sinkronisasi konfigurasi channel role gate (pilih-role) jika terdeteksi/dibuat secara tidak ambigu
      if (!report.cancelled && trackedPilihRoleId && !isPilihRoleAmbiguous) {
        await updateProgress('Menyinkronkan konfigurasi onboarding role gate...');
        try {
          saveRoleGateConfig(guildId, {
            channelId: trackedPilihRoleId
          });
          logger.success(`[RECONCILE] ID channel pilih-role (${trackedPilihRoleId}) berhasil disinkronkan ke role gate config.`);
        } catch (cfgErr) {
          logger.warn(`[RECONCILE] Gagal menyimpan channelId role gate: ${cfgErr.message}`);
        }
      }
    }

    report.success = !report.cancelled && report.failedItems.length === 0;
    report.durationMs = Date.now() - startTime;
    return report;

  } catch (fatalError) {
    logger.error('[RECONCILE] Terjadi error fatal saat rekonsiliasi:', fatalError);
    report.failedItems.push({
      type: 'Fatal',
      name: 'Reconcile Process',
      error: fatalError.message
    });
    report.durationMs = Date.now() - startTime;
    return report;
  } finally {
    activeReconciles.delete(guildId);
  }
}

module.exports = {
  reconcileServerTemplate,
  cancelReconcile,
  isReconcileActive
};
