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
  guildQueues,
  cleanup
} = require('../src/services/musicService');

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
