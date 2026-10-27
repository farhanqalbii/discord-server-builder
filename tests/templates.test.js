/**
 * Test Suite: Templates Engine
 * Menguji integritas definisi template, role, kategori, dan channel.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { TEMPLATES, getTemplate, getTemplateStats } = require('../src/builders/templates');

describe('Templates Engine Tests', () => {
  const expectedTemplates = ['community', 'gaming', 'developer', 'student', 'creative', 'friends', 'custom'];

  it('Harus memiliki seluruh 7 template yang dipersyaratkan', () => {
    for (const key of expectedTemplates) {
      assert.ok(TEMPLATES[key], `Template "${key}" harus terdefinisi`);
      assert.ok(TEMPLATES[key].name, `Template "${key}" harus memiliki nama`);
      assert.ok(TEMPLATES[key].emoji, `Template "${key}" harus memiliki emoji`);
      assert.ok(TEMPLATES[key].description, `Template "${key}" harus memiliki deskripsi`);
      assert.ok(Array.isArray(TEMPLATES[key].roles), `Template "${key}" harus memiliki array roles`);
      assert.ok(Array.isArray(TEMPLATES[key].categories), `Template "${key}" harus memiliki array categories`);
    }
  });

  it('Fungsi getTemplate harus mengembalikan template yang benar dengan case-insensitive', () => {
    const tmpl1 = getTemplate('COMMUNITY');
    assert.equal(tmpl1.id, 'community');

    const tmpl2 = getTemplate('gaming');
    assert.equal(tmpl2.id, 'gaming');

    const notFound = getTemplate('non_existent_template');
    assert.equal(notFound, null);
  });

  it('Setiap template harus memiliki struktur role standar yang lengkap', () => {
    const requiredRoles = ['Owner', 'Administrator', 'Moderator', 'VIP', 'Active Member', 'Member', 'Muted'];

    for (const key of expectedTemplates) {
      const tmpl = TEMPLATES[key];
      const roleNames = tmpl.roles.map(r => r.name);
      for (const role of requiredRoles) {
        assert.ok(
          roleNames.includes(role),
          `Template "${key}" harus menyertakan role "${role}"`
        );
      }
    }
  });

  it('Fungsi getTemplateStats harus menghitung total channel dan role secara akurat', () => {
    const community = getTemplate('community');
    const stats = getTemplateStats(community);

    assert.ok(stats.categoriesCount > 0, 'Kategori harus lebih dari 0');
    assert.ok(stats.channelsCount > 0, 'Channel harus lebih dari 0');
    assert.equal(stats.totalChannels, stats.categoriesCount + stats.channelsCount);
    assert.equal(stats.rolesCount, community.roles.length);
  });

  it('Template Friends & Hangout harus mengecualikan 📅・events dan Late Night Talk namun mempertahankan channel lainnya', () => {
    const friends = getTemplate('friends');
    assert.ok(friends, 'Template friends harus terdefinisi');

    // 1. Kategori ACTIVITIES
    const activitiesCat = friends.categories.find(c => c.name.includes('ACTIVITIES'));
    assert.ok(activitiesCat, 'Kategori ACTIVITIES harus ada');
    const actChannelNames = activitiesCat.channels.map(ch => ch.name);

    assert.ok(!actChannelNames.includes('📅・events'), 'Channel "📅・events" TIDAK boleh ada di ACTIVITIES');
    assert.ok(actChannelNames.includes('🎮・gaming'), 'Channel "🎮・gaming" harus tetap ada');
    assert.ok(actChannelNames.includes('🎵・music'), 'Channel "🎵・music" harus tetap ada');
    assert.ok(actChannelNames.includes('💡・recommendations'), 'Channel "💡・recommendations" harus tetap ada');
    assert.equal(activitiesCat.channels.length, 3, 'ACTIVITIES harus memiliki tepat 3 channel');

    // 2. Kategori VOICE LOUNGE
    const voiceCat = friends.categories.find(c => c.name.includes('VOICE LOUNGE'));
    assert.ok(voiceCat, 'Kategori VOICE LOUNGE harus ada');
    const voiceChannelNames = voiceCat.channels.map(ch => ch.name);

    assert.ok(!voiceChannelNames.includes('Late Night Talk'), 'Channel "Late Night Talk" TIDAK boleh ada di VOICE LOUNGE');
    assert.ok(voiceChannelNames.includes('Chill Room'), 'Channel "Chill Room" harus tetap ada');
    assert.ok(voiceChannelNames.includes('Gaming Room'), 'Channel "Gaming Room" harus tetap ada');
    assert.ok(voiceChannelNames.includes('AFK'), 'Channel "AFK" harus tetap ada');
    assert.equal(voiceCat.channels.length, 3, 'VOICE LOUNGE harus memiliki tepat 3 channel');
  });
});
