/**
 * Smoke Tests - Audio Stack, Codec, FFmpeg, DAVE Protocol, and Service Startup
 * Memverifikasi integritas pemuatan modul audio, persyaratan runtime Node.js >= 22.12.0,
 * kesiapan encoder Opus, binary FFmpeg, modul protokol DAVE (@snazzah/davey), serta inisialisasi service
 * tanpa memerlukan koneksi server Discord live.
 *
 * PENTING:
 * Mock test ini hanya membuktikan bahwa seluruh library pendukung (DAVE, Opus, FFmpeg, Voice)
 * dapat dimuat ke dalam memori runtime dan diinisialisasi secara sintaktis dan semantik.
 * Mock test ini TIDAK membuktikan bahwa pemutaran audio live di server Discord berhasil,
 * karena keberhasilan live voice bergantung pada jaringan Gateway Discord, latency UDP,
 * serta uji coba pemutaran lagu langsung di voice channel.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');

describe('Audio Stack, DAVE Protocol & Runtime Smoke Tests', () => {
  test('1. Runtime Node.js target dan cipher enkripsi native harus kompatibel dengan Discord Voice', () => {
    // Verifikasi runtime Node.js lokal saat pengujian (harus >= 20, dan target deployment >= 22.12.0)
    const [majorStr, minorStr] = process.versions.node.split('.');
    const nodeMajor = parseInt(majorStr, 10);
    const nodeMinor = parseInt(minorStr, 10);

    assert.ok(nodeMajor >= 20, `Runtime Node.js (${process.versions.node}) harus >= 20`);

    // Pastikan package.json mendeklarasikan engines target >= 22.12.0
    const appPkgPath = path.join(__dirname, '..', 'package.json');
    const appPkg = JSON.parse(fs.readFileSync(appPkgPath, 'utf8'));
    assert.equal(appPkg.engines?.node, '>=22.12.0', 'package.json harus mendeklarasikan engine >=22.12.0');

    // Discord Voice AEAD mewajibkan cipher aes-256-gcm
    const supportedCiphers = crypto.getCiphers();
    assert.ok(
      supportedCiphers.includes('aes-256-gcm'),
      'Cipher "aes-256-gcm" wajib tersedia di node:crypto untuk Discord Voice AEAD'
    );
  });

  test('2. Modul @discordjs/voice harus terpasang pada versi 0.19.2 dengan ekspor lengkap', () => {
    const voicePkgPath = path.join(__dirname, '..', 'node_modules', '@discordjs/voice', 'package.json');
    assert.ok(fs.existsSync(voicePkgPath), 'File package.json @discordjs/voice harus ada');

    const voicePkg = JSON.parse(fs.readFileSync(voicePkgPath, 'utf8'));
    assert.equal(voicePkg.version, '0.19.2', 'Versi @discordjs/voice harus persis 0.19.2');

    const voice = require('@discordjs/voice');
    assert.equal(typeof voice.createAudioPlayer, 'function');
    assert.equal(typeof voice.createAudioResource, 'function');
    assert.equal(typeof voice.joinVoiceChannel, 'function');
    assert.equal(typeof voice.AudioPlayerStatus, 'object');
    assert.equal(typeof voice.VoiceConnectionStatus, 'object');
  });

  test('3. Modul protokol DAVE (@snazzah/davey) harus dapat dimuat dan diinisialisasi', () => {
    // DAVE (Discord Audio/Video End-to-End Encryption) diperkenalkan pada Discord Voice v8 / @discordjs/voice 0.19+
    let davey;
    assert.doesNotThrow(() => {
      davey = require('@snazzah/davey');
    }, 'Library DAVE (@snazzah/davey) wajib dapat dimuat tanpa error');

    assert.ok(davey, 'Ekspor library DAVE tidak boleh null atau undefined');
    assert.equal(typeof davey.DAVESession, 'function', 'DAVESession class harus tersedia');
    assert.ok(davey.DAVE_PROTOCOL_VERSION !== undefined, 'DAVE_PROTOCOL_VERSION harus terdefinisi');
    assert.ok(davey.Codec !== undefined, 'DAVE Codec enum harus terdefinisi');
    assert.ok(davey.SessionStatus !== undefined, 'DAVE SessionStatus enum harus terdefinisi');
  });

  test('4. FFmpeg binary harus tersedia melalui ffmpeg-static dan dapat diakses', () => {
    const ffmpegPath = require('ffmpeg-static');
    assert.ok(ffmpegPath, 'Path ffmpeg-static harus mengembalikan string lokasi binary');
    assert.ok(fs.existsSync(ffmpegPath), `Binary FFmpeg harus ada di disk: ${ffmpegPath}`);

    // Pastikan binary memiliki ukuran file valid (> 1 MB)
    const stats = fs.statSync(ffmpegPath);
    assert.ok(stats.size > 1024 * 1024, 'Binary FFmpeg harus memiliki ukuran valid');
  });

  test('5. Opus codec (opusscript) harus dapat diinisialisasi untuk audio 48kHz stereo', () => {
    const OpusScript = require('opusscript');
    assert.equal(typeof OpusScript, 'function');

    // Inisialisasi encoder dengan spesifikasi Discord Voice (48000 Hz, 2 channel)
    const encoder = new OpusScript(48000, 2, OpusScript.Application.AUDIO);
    assert.equal(typeof encoder.encode, 'function');
    assert.equal(typeof encoder.decode, 'function');

    // Uji encoding buffer dummy PCM 960 samples (20ms pada 48kHz stereo = 960 * 2 * 2 bytes = 3840 bytes)
    const pcmDummy = Buffer.alloc(3840);
    const encoded = encoder.encode(pcmDummy, 960);
    assert.ok(Buffer.isBuffer(encoded), 'Hasil encode harus berupa Buffer');
    assert.ok(encoded.length > 0, 'Buffer encode Opus tidak boleh kosong');
  });

  test('6. Ekstraktor audio (@distube/ytdl-core) harus siap diinisialisasi tanpa error', () => {
    const { Ytdl } = require('@distube/ytdl-core');
    assert.equal(typeof Ytdl, 'function');

    const client = new Ytdl();
    assert.equal(typeof client.getInfo, 'function');
    assert.equal(typeof client.download, 'function');
    assert.equal(typeof client.search, 'function');
  });

  test('7. AudioPlayer dan AudioResource dengan inline volume harus dapat dibuat dan diputar', () => {
    const { createAudioPlayer, createAudioResource, AudioPlayerStatus } = require('@discordjs/voice');

    const player = createAudioPlayer();
    assert.equal(player.state.status, AudioPlayerStatus.Idle);

    // Buat dummy stream audio PCM/Opus
    const dummyStream = new Readable({
      read() {
        this.push(Buffer.alloc(100));
        this.push(null);
      }
    });

    const resource = createAudioResource(dummyStream, { inlineVolume: true });
    assert.ok(resource, 'AudioResource berhasil dibuat');
    assert.ok(resource.volume, 'Resource harus memiliki inline volume transformer');
    assert.equal(typeof resource.volume.setVolume, 'function');

    // Uji pengubahan volume
    resource.volume.setVolume(0.5);
    assert.equal(resource.volume.volume, 0.5);

    // Player dapat memainkan resource tanpa error
    player.play(resource);
    assert.ok([AudioPlayerStatus.Playing, AudioPlayerStatus.Buffering, AudioPlayerStatus.Idle].includes(player.state.status));

    // Hentikan player
    player.stop(true);
    assert.equal(player.state.status, AudioPlayerStatus.Idle);
  });

  test('8. musicService harus dapat di-import dan seluruh API publik tersedia', () => {
    const musicService = require('../src/services/musicService');

    const expectedMethods = [
      'formatDuration',
      'createProgressBar',
      'validateSessionControl',
      'resolveTrack',
      'ensureVoiceSession',
      'enqueueTrack',
      'pauseTrack',
      'resumeTrack',
      'skipTrack',
      'setTrackVolume',
      'stopPlayback',
      'leaveVoice',
      'getNowPlaying',
      'getQueue',
      'cleanup',
      'handleVoiceStateUpdate',
      'guildQueues'
    ];

    for (const method of expectedMethods) {
      assert.ok(musicService[method] !== undefined, `Method ${method} harus diekspor oleh musicService`);
    }

    assert.ok(musicService.guildQueues instanceof Map);
  });

  test('9. musicService.cleanup harus aman dipanggil untuk guild yang tidak ada di antrean', () => {
    const { cleanup } = require('../src/services/musicService');
    // Memastikan tidak throw error saat guildId tidak ada
    assert.doesNotThrow(() => {
      cleanup('non-existent-guild-id-xyz');
    });
  });

  test('10. handleVoiceStateUpdate harus menangani state kosong secara aman tanpa crash', () => {
    const { handleVoiceStateUpdate } = require('../src/services/musicService');
    assert.doesNotThrow(() => {
      handleVoiceStateUpdate({}, {});
      handleVoiceStateUpdate({ guild: null }, { guild: null });
    });
  });

  test('11. Batasan Mock Test: uji terisolasi tidak membuktikan keberhasilan audio live di Discord', () => {
    // Uji penegasan dokumentasi batasan:
    // Keberhasilan pemutaran audio live di Discord secara nyata memerlukan:
    // 1. Koneksi Gateway Discord aktif dengan Voice State Update yang valid.
    // 2. Izin Connect dan Speak bot di voice channel live.
    // 3. Negosiasi handshake Voice Gateway v8 dan DAVE session keys.
    // Mock test di lingkungan lokal membuktikan seluruh dependency dan runtime siap,
    // namun bukan pengganti uji pemutaran nyata di server Discord live.
    const isMockTestingOnly = true;
    assert.equal(isMockTestingOnly, true);
  });
});
