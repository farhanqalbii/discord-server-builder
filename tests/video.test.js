/**
 * Unit Tests - /video Command & Video Sharing Validation
 * Menguji validasi URL, sanitasi protokol, pencegahan injection,
 * verifikasi platform yang didukung, dan kepatuhan batasan Discord bot.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { validateVideoUrl, SUPPORTED_PLATFORMS } = require('../src/commands/video');

describe('Video Sharing & Security Validation Tests', () => {
  test('1. validateVideoUrl harus menolak URL kosong atau bertipe non-string', () => {
    assert.equal(validateVideoUrl('').isValid, false);
    assert.equal(validateVideoUrl('   ').isValid, false);
    assert.equal(validateVideoUrl(null).isValid, false);
    assert.equal(validateVideoUrl(undefined).isValid, false);
  });

  test('2. validateVideoUrl harus menolak URL yang melebihi 500 karakter', () => {
    const longUrl = 'https://youtube.com/watch?v=' + 'a'.repeat(550);
    const res = validateVideoUrl(longUrl);
    assert.equal(res.isValid, false);
    assert.ok(res.error.includes('maksimal 500 karakter'));
  });

  test('3. validateVideoUrl harus menolak karakter berbahaya (shell injection, newline)', () => {
    const dangerousInputs = [
      'https://youtube.com/watch?v=123; rm -rf /',
      'https://youtube.com/watch?v=123 | cat /etc/passwd',
      'https://youtube.com/watch?v=123 && echo hacked',
      'https://youtube.com/watch?v=123`id`',
      'https://youtube.com/watch?v=123\nnewline',
      'https://youtube.com/watch?v=123$HOME'
    ];

    for (const input of dangerousInputs) {
      const res = validateVideoUrl(input);
      assert.equal(res.isValid, false, `Input "${input}" harus ditolak`);
      assert.ok(res.error.includes('ilegal') || res.error.includes('tidak valid'));
    }
  });

  test('4. validateVideoUrl harus menolak protokol selain http dan https (file://, javascript:, data:)', () => {
    const invalidProtocols = [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'ftp://example.com/video.mp4',
      'ws://evil.com/stream'
    ];

    for (const input of invalidProtocols) {
      const res = validateVideoUrl(input);
      assert.equal(res.isValid, false, `Protokol "${input}" harus ditolak`);
      assert.ok(
        res.error.includes('tidak diizinkan') ||
        res.error.includes('tidak valid') ||
        res.error.includes('ilegal'),
        `Error harus menjelaskan penolakan: ${res.error}`
      );
    }
  });

  test('5. validateVideoUrl harus menolak domain yang bukan platform video resmi yang didukung', () => {
    const unsupportedUrls = [
      'https://malicious-site.com/video.mp4',
      'https://unknown-streaming-service.org/watch',
      'https://google.com'
    ];

    for (const input of unsupportedUrls) {
      const res = validateVideoUrl(input);
      assert.equal(res.isValid, false, `Domain ${input} harus ditolak`);
      assert.ok(res.error.includes('Platform video tidak didukung'));
    }
  });

  test('6. validateVideoUrl harus menerima tautan resmi YouTube dan menandai canPlayAudio = true', () => {
    const validYouTubeUrls = [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtu.be/dQw4w9WgXcQ',
      'https://m.youtube.com/watch?v=dQw4w9WgXcQ'
    ];

    for (const input of validYouTubeUrls) {
      const res = validateVideoUrl(input);
      assert.equal(res.isValid, true, `URL ${input} harus valid`);
      assert.equal(res.platform.name, 'YouTube');
      assert.equal(res.platform.canPlayAudio, true);
    }
  });

  test('7. validateVideoUrl harus menerima tautan dari TikTok, Vimeo, Twitch, dan Dailymotion', () => {
    const otherPlatforms = [
      { url: 'https://www.tiktok.com/@user/video/123456789', name: 'TikTok' },
      { url: 'https://vimeo.com/76979871', name: 'Vimeo' },
      { url: 'https://www.twitch.tv/streamer', name: 'Twitch' },
      { url: 'https://www.dailymotion.com/video/x7tgad0', name: 'Dailymotion' }
    ];

    for (const item of otherPlatforms) {
      const res = validateVideoUrl(item.url);
      assert.equal(res.isValid, true, `URL ${item.url} harus valid`);
      assert.equal(res.platform.name, item.name);
    }
  });

  test('8. SUPPORTED_PLATFORMS harus mencakup 5 platform yang dipersyaratkan', () => {
    const names = SUPPORTED_PLATFORMS.map(p => p.name);
    assert.ok(names.includes('YouTube'));
    assert.ok(names.includes('TikTok'));
    assert.ok(names.includes('Vimeo'));
    assert.ok(names.includes('Twitch'));
    assert.ok(names.includes('Dailymotion'));
  });
});
