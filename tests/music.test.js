/**
 * Unit Tests - Music Service & Anti-Hijacking Controls
 * Menguji kalkulasi durasi, progress bar, proteksi anti-hijacking sesi,
 * hak kontrol pemutar lagu, dan pencegahan penyalahgunaan antar-member.
 */

const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { PermissionFlagsBits } = require('discord.js');
const {
  formatDuration,
  createProgressBar,
  validateSessionControl,
  setTrackVolume,
  isYouTubeUrl,
  extractYouTubeVideoId,
  detectPlaylistOrRadio,
  mapYtdlError,
  resolveTrack,
  pauseTrack,
  resumeTrack,
  skipTrack,
  guildQueues,
  cleanup
} = require('../src/services/musicService');
const { YtdlErrorCode } = require('@distube/ytdl-core');

describe('Music Player & Session Control Tests', () => {
  const TEST_GUILD_ID = 'music-test-guild-123';
  const VOICE_CHANNEL_ID = 'voice-lounge-456';
  const DJ_USER_ID = 'dj-user-001';
  const OTHER_USER_ID = 'listener-user-002';
  const ADMIN_USER_ID = 'admin-user-999';

  afterEach(() => {
    cleanup(TEST_GUILD_ID);
  });

  test('1. formatDuration harus menghasilkan string durasi MM:SS dan HH:MM:SS yang akurat', () => {
    assert.equal(formatDuration(0), '00:00');
    assert.equal(formatDuration(-5), '00:00');
    assert.equal(formatDuration(45), '00:45');
    assert.equal(formatDuration(65), '01:05');
    assert.equal(formatDuration(3599), '59:59');
    assert.equal(formatDuration(3600), '1:00:00');
    assert.equal(formatDuration(3665), '1:01:05');
  });

  test('2. createProgressBar harus merender visual progress bar dan indikator waktu', () => {
    const bar = createProgressBar(30000, 60); // 30s dari 60s (50%)
    assert.ok(bar.includes('🔘'));
    assert.ok(bar.includes('00:30'));
    assert.ok(bar.includes('01:00'));
  });

  test('3. validateSessionControl harus menolak user jika tidak berada di voice channel', () => {
    const session = {
      guildId: TEST_GUILD_ID,
      voiceChannelId: VOICE_CHANNEL_ID,
      sessionOwnerId: DJ_USER_ID
    };

    const memberNotInVoice = {
      id: OTHER_USER_ID,
      voice: { channelId: null },
      permissions: { has: () => false },
      guild: { ownerId: 'guild-owner' }
    };

    const check = validateSessionControl(session, memberNotInVoice, 'pause');
    assert.equal(check.isAllowed, false);
    assert.ok(check.reason.includes('harus bergabung ke voice channel'));
  });

  test('4. validateSessionControl harus menolak user jika berada di voice channel yang berbeda dengan bot', () => {
    const session = {
      guildId: TEST_GUILD_ID,
      voiceChannelId: VOICE_CHANNEL_ID,
      sessionOwnerId: DJ_USER_ID
    };

    const memberInDifferentVc = {
      id: OTHER_USER_ID,
      voice: { channelId: 'different-vc-789' },
      permissions: { has: () => false },
      guild: { ownerId: 'guild-owner' }
    };

    const check = validateSessionControl(session, memberInDifferentVc, 'skip');
    assert.equal(check.isAllowed, false);
    assert.ok(check.reason.includes('voice channel yang sama dengan bot'));
  });

  test('5. Administrator dan Server Owner selalu diizinkan mengontrol musik (Override)', () => {
    const session = {
      guildId: TEST_GUILD_ID,
      voiceChannelId: VOICE_CHANNEL_ID,
      sessionOwnerId: DJ_USER_ID,
      currentSong: { requesterId: 'someone-else', title: 'Lagu A' }
    };

    // 5a. Administrator
    const adminMember = {
      id: ADMIN_USER_ID,
      voice: { channelId: VOICE_CHANNEL_ID },
      permissions: { has: (perm) => perm === PermissionFlagsBits.Administrator },
      guild: { ownerId: 'guild-owner' }
    };

    assert.equal(validateSessionControl(session, adminMember, 'stop').isAllowed, true);
    assert.equal(validateSessionControl(session, adminMember, 'skip').isAllowed, true);
    assert.equal(validateSessionControl(session, adminMember, 'volume').isAllowed, true);

    // 5b. Server Owner
    const ownerMember = {
      id: 'guild-owner',
      voice: { channelId: VOICE_CHANNEL_ID },
      permissions: { has: () => false },
      guild: { ownerId: 'guild-owner' }
    };

    assert.equal(validateSessionControl(session, ownerMember, 'leave').isAllowed, true);
  });

  test('6. Pemilik Sesi (DJ) dapat mengontrol seluruh aksi pemutaran', () => {
    const session = {
      guildId: TEST_GUILD_ID,
      voiceChannelId: VOICE_CHANNEL_ID,
      sessionOwnerId: DJ_USER_ID,
      currentSong: { requesterId: OTHER_USER_ID, title: 'Lagu B' }
    };

    const djMember = {
      id: DJ_USER_ID,
      voice: { channelId: VOICE_CHANNEL_ID },
      permissions: { has: () => false },
      guild: {
        ownerId: 'guild-owner',
        channels: {
          cache: new Map([
            [VOICE_CHANNEL_ID, {
              members: new Map([
                [DJ_USER_ID, { id: DJ_USER_ID, user: { bot: false } }],
                [OTHER_USER_ID, { id: OTHER_USER_ID, user: { bot: false } }]
              ])
            }]
          ])
        }
      }
    };

    assert.equal(validateSessionControl(session, djMember, 'pause').isAllowed, true);
    assert.equal(validateSessionControl(session, djMember, 'resume').isAllowed, true);
    assert.equal(validateSessionControl(session, djMember, 'skip').isAllowed, true);
    assert.equal(validateSessionControl(session, djMember, 'volume').isAllowed, true);
    assert.equal(validateSessionControl(session, djMember, 'stop').isAllowed, true);
    assert.equal(validateSessionControl(session, djMember, 'leave').isAllowed, true);
  });

  test('7. Peminta lagu (Requester) dapat pause, resume, dan skip lagunya sendiri, namun tidak boleh stop sesi', () => {
    const session = {
      guildId: TEST_GUILD_ID,
      voiceChannelId: VOICE_CHANNEL_ID,
      sessionOwnerId: DJ_USER_ID,
      currentSong: { requesterId: OTHER_USER_ID, title: 'Lagu Yang Diminta User 2' }
    };

    const requesterMember = {
      id: OTHER_USER_ID,
      voice: { channelId: VOICE_CHANNEL_ID },
      permissions: { has: () => false },
      guild: {
        ownerId: 'guild-owner',
        channels: {
          cache: new Map([
            [VOICE_CHANNEL_ID, {
              members: new Map([
                [DJ_USER_ID, { id: DJ_USER_ID, user: { bot: false } }],
                [OTHER_USER_ID, { id: OTHER_USER_ID, user: { bot: false } }]
              ])
            }]
          ])
        }
      }
    };

    // Boleh kontrol lagunya sendiri
    assert.equal(validateSessionControl(session, requesterMember, 'pause').isAllowed, true);
    assert.equal(validateSessionControl(session, requesterMember, 'resume').isAllowed, true);
    assert.equal(validateSessionControl(session, requesterMember, 'skip').isAllowed, true);

    // Ditolak jika ingin menghentikan sesi seluruh room atau mengubah volume server
    const stopCheck = validateSessionControl(session, requesterMember, 'stop');
    assert.equal(stopCheck.isAllowed, false);
    assert.ok(stopCheck.reason.includes('dikontrol oleh'));

    const volumeCheck = validateSessionControl(session, requesterMember, 'volume');
    assert.equal(volumeCheck.isAllowed, false);
  });

  test('8. Pendengar lain yang bukan requester dilarang membajak pemutaran lagu pengguna lain', () => {
    const THIRD_USER_ID = 'third-user-003';
    const session = {
      guildId: TEST_GUILD_ID,
      voiceChannelId: VOICE_CHANNEL_ID,
      sessionOwnerId: DJ_USER_ID,
      currentSong: { requesterId: OTHER_USER_ID, title: 'Lagu Milik User 2' }
    };

    const thirdMember = {
      id: THIRD_USER_ID,
      voice: { channelId: VOICE_CHANNEL_ID },
      permissions: { has: () => false },
      guild: {
        ownerId: 'guild-owner',
        channels: {
          cache: new Map([
            [VOICE_CHANNEL_ID, {
              members: new Map([
                [DJ_USER_ID, { id: DJ_USER_ID, user: { bot: false } }],
                [OTHER_USER_ID, { id: OTHER_USER_ID, user: { bot: false } }],
                [THIRD_USER_ID, { id: THIRD_USER_ID, user: { bot: false } }]
              ])
            }]
          ])
        }
      }
    };

    const check = validateSessionControl(session, thirdMember, 'skip');
    assert.equal(check.isAllowed, false);
    assert.ok(check.reason.includes('Sesi musik ini dimulai dan dikontrol oleh'));
  });

  test('9. Jika menjadi satu-satunya pendengar manusia di room, member diizinkan mengontrol pemutaran', () => {
    const session = {
      guildId: TEST_GUILD_ID,
      voiceChannelId: VOICE_CHANNEL_ID,
      sessionOwnerId: DJ_USER_ID, // DJ asli sudah keluar room
      currentSong: { requesterId: DJ_USER_ID, title: 'Lagu Lama' }
    };

    const soleListener = {
      id: OTHER_USER_ID,
      voice: { channelId: VOICE_CHANNEL_ID },
      permissions: { has: () => false },
      guild: {
        ownerId: 'guild-owner',
        channels: {
          cache: new Map([
            [VOICE_CHANNEL_ID, {
              members: new Map([
                // Hanya OTHER_USER_ID dan bot
                [OTHER_USER_ID, { id: OTHER_USER_ID, user: { bot: false } }],
                ['bot-id', { id: 'bot-id', user: { bot: true } }]
              ])
            }]
          ])
        }
      }
    };

    assert.equal(validateSessionControl(session, soleListener, 'skip').isAllowed, true);
    assert.equal(validateSessionControl(session, soleListener, 'stop').isAllowed, true);
    assert.equal(validateSessionControl(session, soleListener, 'volume').isAllowed, true);
  });

  test('10. setTrackVolume harus membatasi nilai volume antara 1% hingga 100%', () => {
    const session = {
      guildId: TEST_GUILD_ID,
      voiceChannelId: VOICE_CHANNEL_ID,
      sessionOwnerId: DJ_USER_ID,
      volume: 100,
      currentResource: { volume: { setVolume: () => {} } }
    };
    guildQueues.set(TEST_GUILD_ID, session);

    const djMember = {
      id: DJ_USER_ID,
      voice: { channelId: VOICE_CHANNEL_ID },
      permissions: { has: () => false },
      guild: { ownerId: 'guild-owner' }
    };

    // Test volume 50%
    const res1 = setTrackVolume(TEST_GUILD_ID, djMember, 50);
    assert.equal(res1.success, true);
    assert.equal(res1.volume, 50);

    // Test volume di bawah 1 -> clamp ke 1
    const res2 = setTrackVolume(TEST_GUILD_ID, djMember, -20);
    assert.equal(res2.success, true);
    assert.equal(res2.volume, 1);

    // Test volume di atas 100 -> clamp ke 100
    const res3 = setTrackVolume(TEST_GUILD_ID, djMember, 250);
    assert.equal(res3.success, true);
    assert.equal(res3.volume, 100);
  });
});

describe('YouTube URL Resolver & Error Handling Tests (Mock Unit Tests)', () => {
  const MOCK_REQUESTER = {
    id: 'user-requester-123',
    displayName: 'Ahmad Muzaki',
    user: { tag: 'muzaki#1234' }
  };

  test('1. Short YouTube URL (youtu.be) berhasil dikenali dan diekstrak video ID-nya', () => {
    const shortUrl = 'https://youtu.be/Vto2kgrhVHM?si=LRyF-O9mJkFE1z5x';
    assert.equal(isYouTubeUrl(shortUrl), true);
    const videoId = extractYouTubeVideoId(shortUrl);
    assert.equal(videoId, 'Vto2kgrhVHM');
  });

  test('2. Standard YouTube watch URL berhasil dikenali dan diekstrak video ID-nya', () => {
    const standardUrl = 'https://www.youtube.com/watch?v=H33Wj8_pEBM';
    assert.equal(isYouTubeUrl(standardUrl), true);
    const videoId = extractYouTubeVideoId(standardUrl);
    assert.equal(videoId, 'H33Wj8_pEBM');
  });

  test('3. URL dengan list=RD...&start_radio=1 tetap mengambil video ID dari parameter v dan mendeteksi parameter playlist', () => {
    const radioUrl = 'https://www.youtube.com/watch?v=H33Wj8_pEBM&list=RDH33Wj8_pEBM&start_radio=1';
    assert.equal(isYouTubeUrl(radioUrl), true);
    const videoId = extractYouTubeVideoId(radioUrl);
    assert.equal(videoId, 'H33Wj8_pEBM');
    assert.equal(detectPlaylistOrRadio(radioUrl), true);
  });

  test('4. URL dengan parameter pelacakan si tidak menyebabkan kegagalan parsing video ID', () => {
    const trackingUrl = 'https://youtu.be/Vto2kgrhVHM?si=custom_share_token_999&feature=shared';
    const videoId = extractYouTubeVideoId(trackingUrl);
    assert.equal(videoId, 'Vto2kgrhVHM');
  });

  test('5. URL YouTube valid tidak pernah diteruskan ke text search (Mock Client Verification)', async () => {
    let searchCalled = false;
    let getInfoCalled = false;

    const mockClient = {
      getInfo: async (id) => {
        getInfoCalled = true;
        assert.equal(id, 'Vto2kgrhVHM');
        return {
          videoDetails: {
            title: 'Lagu Santai',
            lengthSeconds: '180',
            thumbnails: [{ url: 'https://img.youtube.com/vi/Vto2kgrhVHM/0.jpg' }],
            author: { name: 'Artis Lokal' }
          },
          formats: [{ itag: 251, hasAudio: true, hasVideo: false }]
        };
      },
      search: async () => {
        searchCalled = true;
        return { items: [] };
      }
    };

    const track = await resolveTrack('https://youtu.be/Vto2kgrhVHM?si=LRyF-O9mJkFE1z5x', MOCK_REQUESTER, mockClient);

    assert.equal(getInfoCalled, true);
    assert.equal(searchCalled, false, 'Text search TIDAK BOLEH dipanggil untuk URL YouTube yang valid');
    assert.equal(track.id, 'Vto2kgrhVHM');
    assert.equal(track.title, 'Lagu Santai');
  });

  test('6. Input judul biasa tetap menggunakan text search', async () => {
    let searchCalled = false;
    let getInfoCalled = false;

    const mockClient = {
      getInfo: async () => {
        getInfoCalled = true;
      },
      search: async (q) => {
        searchCalled = true;
        assert.equal(q, 'Adele - Easy On Me');
        return {
          items: [
            {
              id: 'U3ASj1L6_sY',
              title: 'Adele - Easy On Me (Official Video)',
              url: 'https://www.youtube.com/watch?v=U3ASj1L6_sY',
              lengthSeconds: 224,
              thumbnails: [{ url: 'https://i.ytimg.com/vi/U3ASj1L6_sY/hqdefault.jpg' }],
              author: { name: 'AdeleVEVO' }
            }
          ]
        };
      }
    };

    const track = await resolveTrack('Adele - Easy On Me', MOCK_REQUESTER, mockClient);

    assert.equal(getInfoCalled, false, 'getInfo tidak boleh dipanggil untuk query teks murni');
    assert.equal(searchCalled, true, 'search harus dipanggil untuk query teks murni');
    assert.equal(track.title, 'Adele - Easy On Me (Official Video)');
  });

  test('7. Video tidak ditemukan (NOT_FOUND / 404) ditangani dengan pesan informatif tanpa fallback search', async () => {
    let searchCalled = false;

    const mockClient = {
      getInfo: async () => {
        const notFoundErr = new Error('Video is unavailable');
        notFoundErr.code = YtdlErrorCode.NOT_FOUND;
        throw notFoundErr;
      },
      search: async () => {
        searchCalled = true;
      }
    };

    await assert.rejects(
      async () => {
        await resolveTrack('https://www.youtube.com/watch?v=notfound404', MOCK_REQUESTER, mockClient);
      },
      (err) => {
        assert.equal(searchCalled, false, 'Jangan pernah fallback ke search jika getInfo gagal untuk URL YouTube');
        assert.ok(err.message.includes('Video YouTube tidak ditemukan atau sudah dihapus'));
        return true;
      }
    );
  });

  test('8. Video privat atau tidak dapat diakses ditangani secara benar', async () => {
    const mockClient = {
      getInfo: async () => {
        const privateErr = new Error('This video is private');
        privateErr.code = YtdlErrorCode.PRIVATE;
        throw privateErr;
      }
    };

    await assert.rejects(
      async () => {
        await resolveTrack('https://www.youtube.com/watch?v=private1234', MOCK_REQUESTER, mockClient);
      },
      (err) => {
        assert.ok(err.message.includes('Video ini bersifat privat dan tidak dapat diakses'));
        return true;
      }
    );
  });

  test('9. Error ekstraksi metadata umum ditangani dengan aman tanpa crash', async () => {
    const mockClient = {
      getInfo: async () => {
        throw new Error('Unexpected JSON token at position 0');
      }
    };

    await assert.rejects(
      async () => {
        await resolveTrack('https://youtu.be/badjson1234', MOCK_REQUESTER, mockClient);
      },
      (err) => {
        assert.ok(err.message.includes('Gagal memproses video YouTube'));
        return true;
      }
    );
  });

  test('10. Tidak ditemukan format audio yang valid ditangani secara benar', async () => {
    const mockClient = {
      getInfo: async () => {
        return {
          videoDetails: {
            title: 'Video Bisu Tanpa Audio',
            lengthSeconds: '60'
          },
          // Hanya ada format video tanpa audio
          formats: [
            { itag: 137, hasAudio: false, hasVideo: true, isDrm: false, isOtf: false }
          ]
        };
      }
    };

    await assert.rejects(
      async () => {
        await resolveTrack('https://www.youtube.com/watch?v=mutevid1234', MOCK_REQUESTER, mockClient);
      },
      (err) => {
        assert.ok(err.message.includes('Tidak ditemukan format audio yang kompatibel'));
        return true;
      }
    );
  });

  test('11. Error HTTP 429 (Rate Limited) ditangani dengan pesan yang sesuai', async () => {
    const mockClient = {
      getInfo: async () => {
        const rateLimitErr = new Error('Too Many Requests');
        rateLimitErr.code = YtdlErrorCode.RATE_LIMITED;
        rateLimitErr.status = 429;
        throw rateLimitErr;
      }
    };

    await assert.rejects(
      async () => {
        await resolveTrack('https://www.youtube.com/watch?v=ratelimit12', MOCK_REQUESTER, mockClient);
      },
      (err) => {
        assert.ok(err.message.includes('Permintaan dibatasi oleh YouTube (HTTP 429 - Rate Limited)'));
        return true;
      }
    );
  });

  test('12. Lagu yang berhasil di-resolve memiliki seluruh struktur metadata yang lengkap', async () => {
    const mockClient = {
      getInfo: async () => {
        return {
          videoDetails: {
            title: 'Bohemian Rhapsody',
            lengthSeconds: '354',
            thumbnails: [
              { url: 'https://img.youtube.com/vi/fJ9rUzIMcZQ/default.jpg' },
              { url: 'https://img.youtube.com/vi/fJ9rUzIMcZQ/maxresdefault.jpg' }
            ],
            author: { name: 'Queen Official' }
          },
          formats: [{ itag: 251, hasAudio: true, hasVideo: false, isDrm: false, isOtf: false }]
        };
      }
    };

    const track = await resolveTrack(
      'https://www.youtube.com/watch?v=fJ9rUzIMcZQ&list=RDfJ9rUzIMcZQ&start_radio=1',
      MOCK_REQUESTER,
      mockClient
    );

    assert.equal(track.id, 'fJ9rUzIMcZQ');
    assert.equal(track.title, 'Bohemian Rhapsody');
    assert.equal(track.url, 'https://www.youtube.com/watch?v=fJ9rUzIMcZQ');
    assert.equal(track.duration, 354);
    assert.equal(track.durationFormatted, '05:54');
    assert.equal(track.thumbnail, 'https://img.youtube.com/vi/fJ9rUzIMcZQ/maxresdefault.jpg');
    assert.equal(track.author, 'Queen Official');
    assert.equal(track.requesterId, MOCK_REQUESTER.id);
    assert.equal(track.requesterTag, MOCK_REQUESTER.user.tag);
    assert.ok(typeof track.addedAt === 'number');
    assert.ok(track.playlistNote.includes('Memutar video utama'));
  });

  test('13. Requester dan session ownership tetap terjaga saat kontrol pemutaran', () => {
    const GUILD_ID = 'test-guild-ownership-456';
    const VC_ID = 'voice-ownership-789';
    const DJ_ID = 'dj-owner-001';
    const LISTENER_ID = 'listener-user-002';

    const session = {
      guildId: GUILD_ID,
      voiceChannelId: VC_ID,
      sessionOwnerId: DJ_ID,
      currentSong: {
        title: 'Lagu Sesi DJ',
        requesterId: DJ_ID
      }
    };

    const listenerMember = {
      id: LISTENER_ID,
      voice: { channelId: VC_ID },
      permissions: { has: () => false },
      guild: {
        ownerId: 'server-owner',
        channels: {
          cache: new Map([
            [VC_ID, {
              members: new Map([
                [DJ_ID, { id: DJ_ID, user: { bot: false } }],
                [LISTENER_ID, { id: LISTENER_ID, user: { bot: false } }]
              ])
            }]
          ])
        }
      }
    };

    // Pendengar tidak boleh men-skip lagu milik DJ jika DJ masih di dalam voice
    const checkSkip = validateSessionControl(session, listenerMember, 'skip');
    assert.equal(checkSkip.isAllowed, false);
    assert.ok(checkSkip.reason.includes('dimulai dan dikontrol oleh'));

    // DJ diizinkan mengontrol lagu miliknya
    const djMember = {
      id: DJ_ID,
      voice: { channelId: VC_ID },
      permissions: { has: () => false },
      guild: { ownerId: 'server-owner' }
    };
    const checkDj = validateSessionControl(session, djMember, 'skip');
    assert.equal(checkDj.isAllowed, true);
  });

  test('14. Fitur pause, resume, skip, dan cleanup tidak mengalami regresi', () => {
    const GUILD_ID = 'regression-guild-999';
    let playerPaused = false;
    let playerResumed = false;
    let playerStopped = false;
    let connectionDestroyed = false;

    const mockSession = {
      guildId: GUILD_ID,
      voiceChannelId: 'vc-reg-111',
      sessionOwnerId: 'user-dj',
      volume: 100,
      isPaused: false,
      currentSong: { title: 'Track 1', requesterId: 'user-dj' },
      songs: [{ title: 'Track 2', requesterId: 'user-dj' }],
      player: {
        pause: () => { playerPaused = true; return true; },
        unpause: () => { playerResumed = true; return true; },
        stop: () => { playerStopped = true; return true; }
      },
      connection: {
        destroy: () => { connectionDestroyed = true; }
      }
    };

    guildQueues.set(GUILD_ID, mockSession);

    const djMember = {
      id: 'user-dj',
      voice: { channelId: 'vc-reg-111' },
      permissions: { has: () => false },
      guild: { ownerId: 'owner' }
    };

    // Test pauseTrack
    const pauseRes = pauseTrack(GUILD_ID, djMember);
    assert.equal(pauseRes.success, true);
    assert.equal(mockSession.isPaused, true);
    assert.equal(playerPaused, true);

    // Test resumeTrack
    const resumeRes = resumeTrack(GUILD_ID, djMember);
    assert.equal(resumeRes.success, true);
    assert.equal(mockSession.isPaused, false);
    assert.equal(playerResumed, true);

    // Test skipTrack
    const skipRes = skipTrack(GUILD_ID, djMember);
    assert.equal(skipRes.success, true);
    assert.equal(playerStopped, true);

    // Test cleanup
    cleanup(GUILD_ID);
    assert.equal(guildQueues.has(GUILD_ID), false);
    assert.equal(connectionDestroyed, true);
  });

  test('15. URL YouTube tanpa ID video valid ditolak dengan pesan jelas tanpa fallback search', async () => {
    let searchCalled = false;
    const mockClient = {
      search: async () => { searchCalled = true; }
    };

    await assert.rejects(
      async () => {
        await resolveTrack('https://www.youtube.com/watch', MOCK_REQUESTER, mockClient);
      },
      (err) => {
        assert.equal(searchCalled, false, 'URL tidak boleh dikirim ke search');
        assert.ok(err.message.includes('URL YouTube tidak valid atau tidak memiliki ID video yang dapat diputar'));
        return true;
      }
    );
  });

  test('16. Tautan Spotify / Apple Music ditolak dengan panduan DRM tanpa fallback search', async () => {
    let searchCalled = false;
    const mockClient = {
      search: async () => { searchCalled = true; }
    };

    await assert.rejects(
      async () => {
        await resolveTrack('https://open.spotify.com/track/12345', MOCK_REQUESTER, mockClient);
      },
      (err) => {
        assert.equal(searchCalled, false);
        assert.ok(err.message.includes('dilindungi DRM'));
        return true;
      }
    );
  });

  test('17. Tautan platform lain yang tidak didukung ditolak tanpa dikirim ke text search', async () => {
    let searchCalled = false;
    const mockClient = {
      search: async () => { searchCalled = true; }
    };

    await assert.rejects(
      async () => {
        await resolveTrack('https://soundcloud.com/artist/song', MOCK_REQUESTER, mockClient);
      },
      (err) => {
        assert.equal(searchCalled, false, 'Raw URL non-YouTube tidak boleh dikirim ke text search');
        assert.ok(err.message.includes('Tautan dari platform ini belum didukung'));
        return true;
      }
    );
  });
});
