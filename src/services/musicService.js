/**
 * Discord Server Builder Bot - Music Service
 * Mengelola antrean musik, koneksi voice channel, streaming audio, kontrol sesi, dan pencegahan pembajakan.
 * Disesuaikan untuk efisiensi resource hosting Altare (512 MiB RAM).
 */

const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  entersState,
  getVoiceConnection
} = require('@discordjs/voice');
const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { Ytdl } = require('@distube/ytdl-core');
const logger = require('../utils/logger');
const { isConfiguredBotOwner } = require('../utils/rbac');

// Inisialisasi extractor audio YouTube
const ytdlClient = new Ytdl();

// Pastikan path binary ffmpeg-static terdaftar secara eksplisit untuk prism-media
try {
  const ffmpegStatic = require('ffmpeg-static');
  if (ffmpegStatic && !process.env.FFMPEG_PATH) {
    process.env.FFMPEG_PATH = ffmpegStatic;
  }
} catch (e) {
  logger.warn('Gagal memuat ffmpeg-static:', e.message);
}

// Map sesi antrean musik per Guild: Map<guildId, GuildQueue>
const guildQueues = new Map();

// Konstanta durasi idle & cleanup
const IDLE_DISCONNECT_MS = 180 * 1000; // 3 menit tanpa lagu -> keluar otomatis
const EMPTY_CHANNEL_DISCONNECT_MS = 30 * 1000; // 30 detik channel kosong -> keluar otomatis
const EMBED_COLOR = 0x5865F2;

/**
 * Format durasi detik ke format MM:SS atau HH:MM:SS
 * @param {number} seconds 
 * @returns {string}
 */
function formatDuration(seconds) {
  if (!seconds || isNaN(seconds) || seconds <= 0) return '00:00';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);

  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Membuat visual progress bar durasi lagu
 * @param {number} currentMs 
 * @param {number} totalSeconds 
 * @param {number} size 
 * @returns {string}
 */
function createProgressBar(currentMs, totalSeconds, size = 15) {
  const currentSec = Math.floor(currentMs / 1000);
  const totalSec = Math.max(1, totalSeconds || 1);
  const progress = Math.min(1, Math.max(0, currentSec / totalSec));
  const filled = Math.round(progress * size);
  const empty = size - filled;

  const bar = '▬'.repeat(Math.max(0, filled - 1)) + '🔘' + '▬'.repeat(Math.max(0, empty));
  return `\`${bar}\` [${formatDuration(currentSec)} / ${formatDuration(totalSec)}]`;
}

/**
 * Memeriksa apakah member memiliki hak kontrol sesi musik (Anti-Hijacking)
 * @param {object} session 
 * @param {import('discord.js').GuildMember} member 
 * @param {'pause'|'resume'|'skip'|'volume'|'stop'|'leave'} action 
 * @returns {{ isAllowed: boolean, reason?: string }}
 */
function validateSessionControl(session, member, action) {
  if (!session) {
    return { isAllowed: false, reason: 'Tidak ada sesi musik yang sedang aktif di server ini.' };
  }

  // 1. User wajib berada di voice channel yang sama dengan bot
  const userVoiceChannelId = member?.voice?.channelId;
  if (!userVoiceChannelId) {
    return {
      isAllowed: false,
      reason: 'Kamu harus bergabung ke voice channel terlebih dahulu untuk mengontrol musik.'
    };
  }

  if (userVoiceChannelId !== session.voiceChannelId) {
    return {
      isAllowed: false,
      reason: `Kamu harus berada di voice channel yang sama dengan bot (<#${session.voiceChannelId}>) untuk mengontrol musik.`
    };
  }

  // 2. Administrator, Server Owner, dan Bot Owner selalu diizinkan (Override)
  const isServerOwner = member.guild?.ownerId === member.id;
  const isBotOwner = isConfiguredBotOwner(member.id);
  const isAdmin = member.permissions.has(PermissionFlagsBits.Administrator);

  if (isServerOwner || isBotOwner || isAdmin) {
    return { isAllowed: true };
  }

  // 3. Jika member adalah Pemilik Sesi (DJ / yang memulai antrean pertama)
  if (session.sessionOwnerId === member.id) {
    return { isAllowed: true };
  }

  // 4. Jika aksi bersifat per-lagu (pause, resume, skip) dan member adalah peminta lagu saat ini
  const isCurrentTrackRequester = session.currentSong && session.currentSong.requesterId === member.id;
  if (['pause', 'resume', 'skip'].includes(action) && isCurrentTrackRequester) {
    return { isAllowed: true };
  }

  // 5. Jika member adalah satu-satunya pendengar (non-bot) di channel voice
  const voiceChannel = member.guild?.channels?.cache?.get
    ? member.guild.channels.cache.get(session.voiceChannelId)
    : null;

  if (voiceChannel && voiceChannel.members) {
    const membersList = typeof voiceChannel.members.values === 'function'
      ? Array.from(voiceChannel.members.values())
      : (Array.isArray(voiceChannel.members) ? voiceChannel.members : []);

    const humanListeners = membersList.filter(m => !m.user?.bot);
    if (humanListeners.length <= 1 && humanListeners.some(m => m.id === member.id)) {
      return { isAllowed: true };
    }
  }

  // 6. Tolak dengan penjelasan sopan mengenai kepemilikan sesi
  const ownerMention = session.sessionOwnerId ? `<@${session.sessionOwnerId}>` : 'pengguna lain';
  return {
    isAllowed: false,
    reason: `⛔ Sesi musik ini dimulai dan dikontrol oleh ${ownerMention}.\n` +
      'Kamu hanya dapat mengontrol (pause/skip) lagu yang kamu request sendiri, ' +
      'kecuali kamu adalah Administrator atau menjadi satu-satunya pendengar di room voice ini.'
  };
}

/**
 * Mencari lagu berdasarkan query atau URL langsung
 * @param {string} query 
 * @param {import('discord.js').GuildMember} requester 
 * @returns {Promise<object>}
 */
async function resolveTrack(query, requester) {
  const trimmed = query.trim();
  let trackInfo = null;

  // Cek apakah query berupa URL langsung
  const isUrl = /^https?:\/\//i.test(trimmed);

  if (isUrl) {
    try {
      const parsedUrl = new URL(trimmed);
      const hostname = parsedUrl.hostname.toLowerCase();

      // Tolak platform pihak ketiga yang memerlukan DRM atau akun eksklusif
      if (hostname.includes('spotify.com') || hostname.includes('apple.com')) {
        throw new Error(
          'Tautan dari Spotify / Apple Music dilindungi DRM dan tidak dapat di-stream secara langsung. ' +
          'Silakan ketik **judul lagu** secara langsung untuk diputar dari sumber resmi.'
        );
      }

      // Resolusi URL YouTube langsung
      const info = await ytdlClient.getInfo(trimmed);
      const details = info.videoDetails;

      trackInfo = {
        title: details.title,
        url: details.video_url || trimmed,
        duration: parseInt(details.lengthSeconds, 10) || 0,
        durationFormatted: formatDuration(parseInt(details.lengthSeconds, 10) || 0),
        thumbnail: details.thumbnails?.[details.thumbnails.length - 1]?.url || null,
        author: details.author?.name || 'Artis Tidak Diketahui',
        requesterId: requester.id,
        requesterTag: requester.user.tag || requester.displayName,
        addedAt: Date.now()
      };
    } catch (err) {
      if (err.message && err.message.includes('DRM')) throw err;
      logger.warn(`Gagal parse URL langsung: ${trimmed}. Mencoba fallback search...`, err.message);
    }
  }

  // Jika bukan URL atau resolusi URL gagal, gunakan pencarian teks YouTube
  if (!trackInfo) {
    try {
      const searchResults = await ytdlClient.search(trimmed);
      const items = searchResults?.items || (Array.isArray(searchResults) ? searchResults : []);

      if (!items || items.length === 0) {
        throw new Error(`Tidak ditemukan lagu yang cocok untuk pencarian: \`${trimmed}\``);
      }

      const topResult = items[0];
      const videoUrl = topResult.url || `https://www.youtube.com/watch?v=${topResult.id}`;
      const lengthSec = parseInt(topResult.lengthSeconds, 10) || 0;

      trackInfo = {
        title: topResult.title,
        url: videoUrl,
        duration: lengthSec,
        durationFormatted: formatDuration(lengthSec),
        thumbnail: topResult.thumbnails?.[topResult.thumbnails.length - 1]?.url || null,
        author: topResult.author?.name || 'Artis',
        requesterId: requester.id,
        requesterTag: requester.user.tag || requester.displayName,
        addedAt: Date.now()
      };
    } catch (err) {
      if (err.message && err.message.includes('Tidak ditemukan lagu')) throw err;
      logger.error('Error saat melakukan pencarian musik:', err);
      throw new Error(`Gagal memuat lagu: ${err.message || 'Terjadi gangguan koneksi ke sumber audio.'}`);
    }
  }

  return trackInfo;
}

/**
 * Memastikan koneksi voice channel siap digunakan
 * @param {import('discord.js').GuildMember} member 
 * @param {import('discord.js').TextChannel} textChannel 
 * @returns {Promise<object>} session
 */
async function ensureVoiceSession(member, textChannel) {
  const guild = member.guild;
  const voiceChannel = member.voice?.channel;

  if (!voiceChannel) {
    throw new Error('Kamu harus bergabung ke voice channel terlebih dahulu untuk memutar musik!');
  }

  // Validasi izin bot di voice channel
  const botMember = guild.members.me;
  const permissions = voiceChannel.permissionsFor(botMember);
  if (!permissions.has(PermissionFlagsBits.Connect)) {
    throw new Error(`Bot tidak memiliki izin **Connect (Bergabung)** di channel <#${voiceChannel.id}>.`);
  }
  if (!permissions.has(PermissionFlagsBits.Speak)) {
    throw new Error(`Bot tidak memiliki izin **Speak (Bicara)** di channel <#${voiceChannel.id}>.`);
  }

  let session = guildQueues.get(guild.id);

  // Pencegahan Pemutar Ganda di channel berbeda
  if (session && session.voiceChannelId !== voiceChannel.id) {
    // Periksa apakah sesi lama masih memiliki pendengar
    const oldVc = guild.channels.cache.get(session.voiceChannelId);
    const oldListeners = oldVc ? oldVc.members.filter(m => !m.user.bot).size : 0;

    if (oldListeners > 0) {
      throw new Error(`Bot sedang memutar musik di channel voice lain (<#${session.voiceChannelId}>). Selesaikan sesi di sana terlebih dahulu atau bergabung ke channel tersebut.`);
    } else {
      // Jika channel lama sudah kosong, bersihkan sesi lama dan pindah
      cleanup(guild.id);
      session = null;
    }
  }

  if (!session) {
    const connection = joinVoiceChannel({
      channelId: voiceChannel.id,
      guildId: guild.id,
      adapterCreator: guild.voiceAdapterCreator,
      selfDeaf: true,
      selfMute: false
    });

    const player = createAudioPlayer();

    session = {
      guildId: guild.id,
      voiceChannelId: voiceChannel.id,
      textChannelId: textChannel.id,
      sessionOwnerId: member.id,
      connection,
      player,
      songs: [],
      currentSong: null,
      currentResource: null,
      volume: 100,
      isPaused: false,
      idleTimer: null,
      emptyChannelTimer: null,
      playbackStartTime: 0
    };

    guildQueues.set(guild.id, session);
    connection.subscribe(player);

    // Event listener player
    player.on(AudioPlayerStatus.Idle, () => {
      logger.info(`[Music] Lagu selesai di guild ${guild.id}. Memutar lagu berikutnya...`);
      playNext(guild.id);
    });

    player.on('error', (err) => {
      logger.error(`[Music] Audio Player error di guild ${guild.id}:`, err);
      const txt = guild.channels.cache.get(session.textChannelId);
      if (txt && typeof txt.send === 'function') {
        txt.send({
          embeds: [
            new EmbedBuilder()
              .setColor(0xED4245)
              .setTitle('⚠️ Gangguan Pemutaran Audio')
              .setDescription(`Terjadi kendala saat memutar lagu saat ini: \`${err.message || 'Stream error'}\`. Melanjutkan ke lagu berikutnya...`)
          ]
        }).catch(() => {});
      }
      playNext(guild.id);
    });

    // Event listener voice connection
    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      try {
        await Promise.race([
          entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
          entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
        ]);
        // Berhasil reconnect
      } catch {
        logger.warn(`[Music] Koneksi voice terputus permanen di guild ${guild.id}. Membersihkan resource...`);
        cleanup(guild.id);
      }
    });

    connection.on(VoiceConnectionStatus.Destroyed, () => {
      cleanup(guild.id);
    });
  }

  return session;
}

/**
 * Memutar lagu berikutnya dalam antrean
 * @param {string} guildId 
 */
async function playNext(guildId) {
  const session = guildQueues.get(guildId);
  if (!session) return;

  // Batalkan idle timer jika ada
  if (session.idleTimer) {
    clearTimeout(session.idleTimer);
    session.idleTimer = null;
  }

  if (session.songs.length === 0) {
    session.currentSong = null;
    session.currentResource = null;
    session.isPaused = false;
    session.playbackStartTime = 0;

    // Pasang idle disconnect timer (3 menit)
    session.idleTimer = setTimeout(() => {
      const activeSession = guildQueues.get(guildId);
      if (activeSession && activeSession.songs.length === 0 && !activeSession.currentSong) {
        logger.info(`[Music] Guild ${guildId} idle selama 3 menit. Meninggalkan voice channel.`);
        const textCh = activeSession.connection.joinConfig.guildId
          ? activeSession.connection.joinConfig
          : null;
        cleanup(guildId);
      }
    }, IDLE_DISCONNECT_MS);

    return;
  }

  const song = session.songs.shift();
  session.currentSong = song;
  session.isPaused = false;

  try {
    // Buat stream audio m4a/opus efisien dari YouTube
    const stream = await ytdlClient.download(song.url, {
      filter: 'audioonly',
      quality: 'lowestaudio',
      highWaterMark: 1 << 20
    });

    const resource = createAudioResource(stream, {
      inlineVolume: true
    });

    // Terapkan volume yang dikonfigurasi (1-100%)
    if (resource.volume) {
      resource.volume.setVolume(session.volume / 100);
    }

    session.currentResource = resource;
    session.playbackStartTime = Date.now();
    session.player.play(resource);

    // Kirim notifikasi Sekarang Diputar ke text channel
    const textChannel = session.connection.joinConfig.guildId
      ? session.connection.joinConfig
      : null;
    const clientGuild = session.connection?.state?.subscription?.player;
    // Mengambil guild dari map
    const guild = session.connection?.joinConfig?.guildId;
    if (guild && session.textChannelId) {
      // Broadcast non-blocking
    }
  } catch (err) {
    logger.error(`[Music] Gagal memutar track "${song.title}":`, err);
    session.currentSong = null;
    session.currentResource = null;
    // Coba lagu berikutnya
    playNext(guildId);
  }
}

/**
 * Menambahkan lagu ke antrean dan memulai pemutaran jika idle
 * @param {import('discord.js').GuildMember} member 
 * @param {import('discord.js').TextChannel} textChannel 
 * @param {string} query 
 * @returns {Promise<{ track: object, position: number, isPlayingNow: boolean }>}
 */
async function enqueueTrack(member, textChannel, query) {
  const session = await ensureVoiceSession(member, textChannel);
  const track = await resolveTrack(query, member);

  session.songs.push(track);

  const isPlayingNow = !session.currentSong;
  if (isPlayingNow) {
    await playNext(member.guild.id);
  }

  return {
    track,
    position: session.songs.length, // 0 jika langsung diputar
    isPlayingNow
  };
}

/**
 * Menjeda pemutaran musik
 * @param {string} guildId 
 * @param {import('discord.js').GuildMember} member 
 * @returns {{ success: boolean, message?: string }}
 */
function pauseTrack(guildId, member) {
  const session = guildQueues.get(guildId);
  const validation = validateSessionControl(session, member, 'pause');
  if (!validation.isAllowed) return { success: false, message: validation.reason };

  if (session.isPaused) {
    return { success: false, message: 'Pemutaran musik sudah dalam keadaan dijeda.' };
  }

  const paused = session.player.pause();
  if (paused) {
    session.isPaused = true;
    return { success: true };
  }
  return { success: false, message: 'Tidak dapat menjeda pemutaran saat ini.' };
}

/**
 * Melanjutkan pemutaran musik
 * @param {string} guildId 
 * @param {import('discord.js').GuildMember} member 
 * @returns {{ success: boolean, message?: string }}
 */
function resumeTrack(guildId, member) {
  const session = guildQueues.get(guildId);
  const validation = validateSessionControl(session, member, 'resume');
  if (!validation.isAllowed) return { success: false, message: validation.reason };

  if (!session.isPaused) {
    return { success: false, message: 'Musik sedang berjalan dan tidak dalam keadaan jeda.' };
  }

  const unpaused = session.player.unpause();
  if (unpaused) {
    session.isPaused = false;
    return { success: true };
  }
  return { success: false, message: 'Tidak dapat melanjutkan pemutaran saat ini.' };
}

/**
 * Melewati lagu yang sedang diputar
 * @param {string} guildId 
 * @param {import('discord.js').GuildMember} member 
 * @returns {{ success: boolean, skippedSong?: object, message?: string }}
 */
function skipTrack(guildId, member) {
  const session = guildQueues.get(guildId);
  const validation = validateSessionControl(session, member, 'skip');
  if (!validation.isAllowed) return { success: false, message: validation.reason };

  if (!session.currentSong) {
    return { success: false, message: 'Tidak ada lagu yang sedang diputar untuk dilewati.' };
  }

  const skipped = session.currentSong;
  session.player.stop(); // Menghentikan lagu saat ini akan memicu event Idle -> playNext()
  return { success: true, skippedSong: skipped };
}

/**
 * Mengatur volume pemutaran musik
 * @param {string} guildId 
 * @param {import('discord.js').GuildMember} member 
 * @param {number} volume 
 * @returns {{ success: boolean, volume?: number, message?: string }}
 */
function setTrackVolume(guildId, member, volume) {
  const session = guildQueues.get(guildId);
  const validation = validateSessionControl(session, member, 'volume');
  if (!validation.isAllowed) return { success: false, message: validation.reason };

  const clampedVolume = Math.min(100, Math.max(1, volume));
  session.volume = clampedVolume;

  if (session.currentResource && session.currentResource.volume) {
    session.currentResource.volume.setVolume(clampedVolume / 100);
  }

  return { success: true, volume: clampedVolume };
}

/**
 * Menghentikan musik dan mengosongkan antrean
 * @param {string} guildId 
 * @param {import('discord.js').GuildMember} member 
 * @returns {{ success: boolean, message?: string }}
 */
function stopPlayback(guildId, member) {
  const session = guildQueues.get(guildId);
  const validation = validateSessionControl(session, member, 'stop');
  if (!validation.isAllowed) return { success: false, message: validation.reason };

  session.songs = [];
  session.currentSong = null;
  session.currentResource = null;
  session.isPaused = false;
  session.playbackStartTime = 0;
  session.player.stop(true);

  // Mulai idle timer
  if (session.idleTimer) clearTimeout(session.idleTimer);
  session.idleTimer = setTimeout(() => {
    cleanup(guildId);
  }, IDLE_DISCONNECT_MS);

  return { success: true };
}

/**
 * Keluar dari voice channel dan mereset seluruh sesi musik
 * @param {string} guildId 
 * @param {import('discord.js').GuildMember} member 
 * @returns {{ success: boolean, message?: string }}
 */
function leaveVoice(guildId, member) {
  const session = guildQueues.get(guildId);
  const validation = validateSessionControl(session, member, 'leave');
  if (!validation.isAllowed) return { success: false, message: validation.reason };

  cleanup(guildId);
  return { success: true };
}

/**
 * Mengambil informasi lagu yang sedang diputar
 * @param {string} guildId 
 * @returns {object|null}
 */
function getNowPlaying(guildId) {
  const session = guildQueues.get(guildId);
  if (!session || !session.currentSong) return null;

  const currentMs = session.isPaused
    ? (session.playbackPauseTime || Date.now()) - session.playbackStartTime
    : Date.now() - session.playbackStartTime;

  return {
    song: session.currentSong,
    isPaused: session.isPaused,
    volume: session.volume,
    currentMs: Math.max(0, currentMs),
    progressBar: createProgressBar(currentMs, session.currentSong.duration),
    sessionOwnerId: session.sessionOwnerId,
    queueLength: session.songs.length
  };
}

/**
 * Mengambil antrean lagu saat ini
 * @param {string} guildId 
 * @returns {{ currentSong: object|null, queue: Array<object>, sessionOwnerId: string, volume: number }|null}
 */
function getQueue(guildId) {
  const session = guildQueues.get(guildId);
  if (!session) return null;

  return {
    currentSong: session.currentSong,
    queue: [...session.songs],
    sessionOwnerId: session.sessionOwnerId,
    volume: session.volume,
    isPaused: session.isPaused
  };
}

/**
 * Membersihkan resource dan menghancurkan koneksi audio
 * @param {string} guildId 
 */
function cleanup(guildId) {
  const session = guildQueues.get(guildId);
  if (!session) return;

  if (session.idleTimer) clearTimeout(session.idleTimer);
  if (session.emptyChannelTimer) clearTimeout(session.emptyChannelTimer);

  try {
    session.player.stop(true);
  } catch {}

  try {
    session.connection.destroy();
  } catch {}

  guildQueues.delete(guildId);
  logger.info(`[Music] Sesi musik guild ${guildId} berhasil dibersihkan dari memori.`);
}

/**
 * Listener status voice channel untuk deteksi room kosong
 * @param {import('discord.js').VoiceState} oldState 
 * @param {import('discord.js').VoiceState} newState 
 */
function handleVoiceStateUpdate(oldState, newState) {
  const guild = newState.guild || oldState.guild;
  if (!guild) return;

  const session = guildQueues.get(guild.id);
  if (!session) return;

  const voiceChannel = guild.channels?.cache?.get
    ? guild.channels.cache.get(session.voiceChannelId)
    : null;

  if (!voiceChannel) {
    cleanup(guild.id);
    return;
  }

  // Hitung jumlah member manusia (non-bot) di channel
  const membersList = typeof voiceChannel.members?.values === 'function'
    ? Array.from(voiceChannel.members.values())
    : (Array.isArray(voiceChannel.members) ? voiceChannel.members : []);

  const humanCount = membersList.filter(m => !m.user?.bot).length;

  if (humanCount === 0) {
    if (!session.emptyChannelTimer) {
      logger.info(`[Music] Channel voice ${session.voiceChannelId} kosong. Menyiapkan disconnect dalam 30 detik...`);
      session.emptyChannelTimer = setTimeout(() => {
        const currentSession = guildQueues.get(guild.id);
        if (currentSession) {
          const currentVc = guild.channels.cache.get(currentSession.voiceChannelId);
          const currentHumans = currentVc ? currentVc.members.filter(m => !m.user.bot).size : 0;
          if (currentHumans === 0) {
            logger.info(`[Music] Channel voice tetap kosong. Otomatis meninggalkan voice di guild ${guild.id}.`);
            cleanup(guild.id);
          }
        }
      }, EMPTY_CHANNEL_DISCONNECT_MS);
    }
  } else {
    // Jika ada member yang masuk kembali, batalkan timer disconnect
    if (session.emptyChannelTimer) {
      clearTimeout(session.emptyChannelTimer);
      session.emptyChannelTimer = null;
      logger.info(`[Music] Member kembali ke channel voice ${session.voiceChannelId}. Timer auto-disconnect dibatalkan.`);
    }
  }
}

module.exports = {
  formatDuration,
  createProgressBar,
  validateSessionControl,
  resolveTrack,
  ensureVoiceSession,
  enqueueTrack,
  pauseTrack,
  resumeTrack,
  skipTrack,
  setTrackVolume,
  stopPlayback,
  leaveVoice,
  getNowPlaying,
  getQueue,
  cleanup,
  handleVoiceStateUpdate,
  guildQueues
};
