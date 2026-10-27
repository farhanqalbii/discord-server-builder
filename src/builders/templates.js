/**
 * Discord Server Builder Bot - Templates Engine
 * Definisi template struktur server: Community, Gaming, Developer, Student, Creative, Friends, Custom.
 */

const { ChannelType } = require('discord.js');
const { DEFAULT_ROLES, OVERWRITE_PRESETS, CHOICE_ROLES } = require('./permissions');
const fs = require('fs');
const path = require('path');

const TEMPLATES = {
  community: {
    id: 'community',
    name: 'Community Server',
    emoji: '🌐',
    description: 'Cocok untuk komunitas umum yang membutuhkan struktur rapi, pengumuman, dan area interaksi luas.',
    roles: DEFAULT_ROLES,
    categories: [
      {
        name: '📌 INFORMATION',
        preset: OVERWRITE_PRESETS.READ_ONLY,
        channels: [
          { name: 'rules', type: ChannelType.GuildText, topic: 'Peraturan resmi dan tata tertib server.', preset: OVERWRITE_PRESETS.READ_ONLY },
          { name: 'announcements', type: ChannelType.GuildText, topic: 'Pengumuman penting dan kabar terbaru komunitas.', preset: OVERWRITE_PRESETS.READ_ONLY },
          { name: 'server-info', type: ChannelType.GuildText, topic: 'Informasi seputar server dan panduan anggota.', preset: OVERWRITE_PRESETS.READ_ONLY },
          { name: 'roles', type: ChannelType.GuildText, topic: 'Daftar role dan cara mendapatkannya.', preset: OVERWRITE_PRESETS.READ_ONLY }
        ]
      },
      {
        name: '💬 COMMUNITY',
        preset: OVERWRITE_PRESETS.PUBLIC_TEXT,
        channels: [
          { name: 'general', type: ChannelType.GuildText, topic: 'Obrolan santai dan diskusi umum sesama member.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'introductions', type: ChannelType.GuildText, topic: 'Perkenalan member baru. Sapa teman-temanmu di sini!', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'media', type: ChannelType.GuildText, topic: 'Berbagi foto, video, dan konten menarik.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'memes', type: ChannelType.GuildText, topic: 'Ruang hiburan, meme, dan lelucon.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'bot-commands', type: ChannelType.GuildText, topic: 'Ruang khusus menjalankan perintah bot Discord.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT }
        ]
      },
      {
        name: '🔊 VOICE',
        preset: OVERWRITE_PRESETS.PUBLIC_VOICE,
        channels: [
          { name: 'General Voice', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.PUBLIC_VOICE },
          { name: 'Gaming Voice', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.PUBLIC_VOICE },
          { name: 'Music Lounge', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.PUBLIC_VOICE }
        ]
      },
      {
        name: '🛡️ STAFF',
        preset: OVERWRITE_PRESETS.STAFF_ONLY,
        channels: [
          { name: 'staff-chat', type: ChannelType.GuildText, topic: 'Koordinasi internal tim moderator dan administrator.', preset: OVERWRITE_PRESETS.STAFF_ONLY },
          { name: 'reports', type: ChannelType.GuildText, topic: 'Laporan pelanggaran aturan oleh member.', preset: OVERWRITE_PRESETS.STAFF_ONLY },
          { name: 'moderation-logs', type: ChannelType.GuildText, topic: 'Catatan tindakan moderasi (kick, ban, mute).', preset: OVERWRITE_PRESETS.STAFF_ONLY }
        ]
      }
    ]
  },

  gaming: {
    id: 'gaming',
    name: 'Gaming Community',
    emoji: '🎮',
    description: 'Didesain untuk gamers: voice lobby, LFG (Looking for Group), klip gameplay, dan lounge.',
    roles: DEFAULT_ROLES,
    categories: [
      {
        name: '📌 INFORMATION',
        preset: OVERWRITE_PRESETS.READ_ONLY,
        channels: [
          { name: 'rules', type: ChannelType.GuildText, topic: 'Aturan bermain dan bersosialisasi secara sportif.', preset: OVERWRITE_PRESETS.READ_ONLY },
          { name: 'announcements', type: ChannelType.GuildText, topic: 'Turnamen, event game, dan pengumuman server.', preset: OVERWRITE_PRESETS.READ_ONLY },
          { name: 'game-roles', type: ChannelType.GuildText, topic: 'Pilih role game favoritmu di sini.', preset: OVERWRITE_PRESETS.READ_ONLY }
        ]
      },
      {
        name: '💬 COMMUNITY',
        preset: OVERWRITE_PRESETS.PUBLIC_TEXT,
        channels: [
          { name: 'general', type: ChannelType.GuildText, topic: 'Obrolan umum komunitas gamer.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'looking-for-group', type: ChannelType.GuildText, topic: 'Cari teman mabar untuk berbagai game!', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'gaming-clips', type: ChannelType.GuildText, topic: 'Bagikan momen epic dan clutch kamu.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'screenshots', type: ChannelType.GuildText, topic: 'Tangkapan layar game terbaik dan aesthetic.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'gaming-news', type: ChannelType.GuildText, topic: 'Kabar dan update industri game terbaru.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT }
        ]
      },
      {
        name: '🎯 GAME LOBBIES',
        preset: OVERWRITE_PRESETS.PUBLIC_VOICE,
        channels: [
          { name: 'Game Lobby 1', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.PUBLIC_VOICE },
          { name: 'Game Lobby 2', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.PUBLIC_VOICE }
        ]
      },
      {
        name: '🔊 VOICE',
        preset: OVERWRITE_PRESETS.PUBLIC_VOICE,
        channels: [
          { name: 'Gaming Room 1', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.PUBLIC_VOICE },
          { name: 'Gaming Room 2', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.PUBLIC_VOICE },
          { name: 'AFK', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.AFK_VOICE }
        ]
      },
      {
        name: '🛡️ STAFF',
        preset: OVERWRITE_PRESETS.STAFF_ONLY,
        channels: [
          { name: 'staff-chat', type: ChannelType.GuildText, topic: 'Koordinasi internal staff gaming.', preset: OVERWRITE_PRESETS.STAFF_ONLY },
          { name: 'moderation-logs', type: ChannelType.GuildText, topic: 'Log moderasi dan laporan tindakan.', preset: OVERWRITE_PRESETS.STAFF_ONLY }
        ]
      }
    ]
  },

  developer: {
    id: 'developer',
    name: 'Developer & Coding',
    emoji: '💻',
    description: 'Server untuk programmer dan pengembang software: code help, showcase karya, dan study room.',
    roles: DEFAULT_ROLES,
    categories: [
      {
        name: '📌 INFORMATION',
        preset: OVERWRITE_PRESETS.READ_ONLY,
        channels: [
          { name: 'rules', type: ChannelType.GuildText, topic: 'Aturan komunitas pengembang dan etika bertanya kode.', preset: OVERWRITE_PRESETS.READ_ONLY },
          { name: 'announcements', type: ChannelType.GuildText, topic: 'Update komunitas developer dan teknologi.', preset: OVERWRITE_PRESETS.READ_ONLY },
          { name: 'resources', type: ChannelType.GuildText, topic: 'Tutorial, dokumentasi, library, dan referensi belajar.', preset: OVERWRITE_PRESETS.READ_ONLY }
        ]
      },
      {
        name: '💻 DEVELOPMENT',
        preset: OVERWRITE_PRESETS.PUBLIC_TEXT,
        channels: [
          { name: 'general', type: ChannelType.GuildText, topic: 'Diskusi umum dunia software engineering dan tech.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'programming', type: ChannelType.GuildText, topic: 'Bahas algoritma, logic, dan arsitektur kode.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'web-development', type: ChannelType.GuildText, topic: 'Frontend, backend, API, framework, dan cloud.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'showcase', type: ChannelType.GuildText, topic: 'Pamerkan project yang sedang kamu buat!', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'code-help', type: ChannelType.GuildText, topic: 'Tanyakan error, debugging, dan solusi teknis.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'project-discussion', type: ChannelType.GuildText, topic: 'Kolaborasi open-source dan diskusi project tim.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT }
        ]
      },
      {
        name: '🔊 VOICE',
        preset: OVERWRITE_PRESETS.PUBLIC_VOICE,
        channels: [
          { name: 'Coding Lounge', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.PUBLIC_VOICE },
          { name: 'Study Room', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.PUBLIC_VOICE }
        ]
      },
      {
        name: '🛡️ STAFF',
        preset: OVERWRITE_PRESETS.STAFF_ONLY,
        channels: [
          { name: 'staff-chat', type: ChannelType.GuildText, topic: 'Ruang koordinasi staff dan maintainer.', preset: OVERWRITE_PRESETS.STAFF_ONLY },
          { name: 'reports', type: ChannelType.GuildText, topic: 'Laporan spam, bot liar, dan pelanggaran aturan.', preset: OVERWRITE_PRESETS.STAFF_ONLY },
          { name: 'moderation-logs', type: ChannelType.GuildText, topic: 'Log moderasi internal.', preset: OVERWRITE_PRESETS.STAFF_ONLY }
        ]
      }
    ]
  },

  student: {
    id: 'student',
    name: 'Student & Academic',
    emoji: '📚',
    description: 'Server untuk pelajar dan mahasiswa: tanya tugas, belajar bareng, dan diskusi akademik.',
    roles: DEFAULT_ROLES,
    categories: [
      {
        name: '📌 INFORMATION',
        preset: OVERWRITE_PRESETS.READ_ONLY,
        channels: [
          { name: 'rules', type: ChannelType.GuildText, topic: 'Etika belajar bersama dan aturan server akademik.', preset: OVERWRITE_PRESETS.READ_ONLY },
          { name: 'announcements', type: ChannelType.GuildText, topic: 'Info jadwal belajar bersama, webinar, dan tips.', preset: OVERWRITE_PRESETS.READ_ONLY },
          { name: 'resources', type: ChannelType.GuildText, topic: 'Buku, jurnal, materi kuliah, dan tautan belajar.', preset: OVERWRITE_PRESETS.READ_ONLY }
        ]
      },
      {
        name: '📖 ACADEMIC',
        preset: OVERWRITE_PRESETS.PUBLIC_TEXT,
        channels: [
          { name: 'general', type: ChannelType.GuildText, topic: 'Ruang santai siswa/mahasiswa.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'questions', type: ChannelType.GuildText, topic: 'Ajukan pertanyaan pelajaran atau teori ilmiah.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'assignments', type: ChannelType.GuildText, topic: 'Diskusi tugas dan pemecahan masalah soal.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'programming-help', type: ChannelType.GuildText, topic: 'Bantuan praktikum dan mata kuliah pemrograman.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'project-showcase', type: ChannelType.GuildText, topic: 'Tampilkan karya tugas akhir atau proyek kelas.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT }
        ]
      },
      {
        name: '🔊 VOICE',
        preset: OVERWRITE_PRESETS.PUBLIC_VOICE,
        channels: [
          { name: 'Study Room', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.PUBLIC_VOICE },
          { name: 'Group Discussion', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.PUBLIC_VOICE }
        ]
      },
      {
        name: '🛡️ STAFF',
        preset: OVERWRITE_PRESETS.STAFF_ONLY,
        channels: [
          { name: 'staff-chat', type: ChannelType.GuildText, topic: 'Koordinasi pengurus server dan tutor.', preset: OVERWRITE_PRESETS.STAFF_ONLY },
          { name: 'moderation-logs', type: ChannelType.GuildText, topic: 'Log moderasi server akademik.', preset: OVERWRITE_PRESETS.STAFF_ONLY }
        ]
      }
    ]
  },

  creative: {
    id: 'creative',
    name: 'Creative & Art Community',
    emoji: '🎨',
    description: 'Server untuk para kreator: ilustrasi, desain grafis, fotografi, dan sesi feedback karya.',
    roles: DEFAULT_ROLES,
    categories: [
      {
        name: '📌 INFORMATION',
        preset: OVERWRITE_PRESETS.READ_ONLY,
        channels: [
          { name: 'rules', type: ChannelType.GuildText, topic: 'Aturan hak cipta dan tata krama berbagi karya seni.', preset: OVERWRITE_PRESETS.READ_ONLY },
          { name: 'announcements', type: ChannelType.GuildText, topic: 'Info pameran, kompetisi, dan update kreatif.', preset: OVERWRITE_PRESETS.READ_ONLY },
          { name: 'resources', type: ChannelType.GuildText, topic: 'Aset desain, kuas, palet warna, dan referensi tutorial.', preset: OVERWRITE_PRESETS.READ_ONLY }
        ]
      },
      {
        name: '🎨 CREATIVE SPACE',
        preset: OVERWRITE_PRESETS.PUBLIC_TEXT,
        channels: [
          { name: 'general', type: ChannelType.GuildText, topic: 'Ngobrol santai seputar dunia seni dan kreatif.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'artwork', type: ChannelType.GuildText, topic: 'Karya ilustrasi digital, gambar manual, dan sketsa.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'design', type: ChannelType.GuildText, topic: 'Desain UI/UX, poster, tipografi, dan branding.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'photography', type: ChannelType.GuildText, topic: 'Hasil jepretan kamera, street, portrait, dan landscape.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'showcase', type: ChannelType.GuildText, topic: 'Pameran karya terbaik pilihan kreator.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'feedback', type: ChannelType.GuildText, topic: 'Kritik konstruktif dan saran peningkatan karya.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT }
        ]
      },
      {
        name: '🔊 VOICE',
        preset: OVERWRITE_PRESETS.PUBLIC_VOICE,
        channels: [
          { name: 'Creative Lounge', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.PUBLIC_VOICE },
          { name: 'Collaboration Room', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.PUBLIC_VOICE }
        ]
      },
      {
        name: '🛡️ STAFF',
        preset: OVERWRITE_PRESETS.STAFF_ONLY,
        channels: [
          { name: 'staff-chat', type: ChannelType.GuildText, topic: 'Koordinasi kurator dan staff kreatif.', preset: OVERWRITE_PRESETS.STAFF_ONLY },
          { name: 'moderation-logs', type: ChannelType.GuildText, topic: 'Log moderasi karya dan tindakan.', preset: OVERWRITE_PRESETS.STAFF_ONLY }
        ]
      }
    ]
  },

  friends: {
    id: 'friends',
    name: 'Friends & Hangout',
    emoji: '☕',
    description: 'Server pertemanan modern & estetik: onboarding, dynamic stats, obrolan seru, aktivitas mabar, voice lounge, dan staf.',
    roles: [...DEFAULT_ROLES, ...CHOICE_ROLES],
    categories: [
      {
        name: '📌 INFORMATION',
        preset: OVERWRITE_PRESETS.ONBOARDING_READ_ONLY,
        channels: [
          { name: '👋・welcome', type: ChannelType.GuildText, topic: 'Selamat datang di tongkrongan! Sapa teman-temanmu di sini.', preset: OVERWRITE_PRESETS.ONBOARDING_READ_ONLY },
          { name: '📜・rules', type: ChannelType.GuildText, topic: 'Tata tertib dan etika pertemanan agar suasana tetap asyik.', preset: OVERWRITE_PRESETS.ONBOARDING_READ_ONLY },
          { name: '🎭・pilih-role', type: ChannelType.GuildText, topic: 'Selesaikan verifikasi persetujuan aturan dan pilih role identitasmu di sini.', preset: OVERWRITE_PRESETS.ONBOARDING_READ_ONLY },
          { name: '👋・goodbye', type: ChannelType.GuildText, topic: 'Pesan perpisahan untuk teman yang meninggalkan server.', preset: OVERWRITE_PRESETS.ONBOARDING_READ_ONLY }
        ]
      },
      {
        name: '📊 SERVER STATS',
        preset: OVERWRITE_PRESETS.STATS_VOICE,
        isStatsCategory: true,
        channels: [
          { name: '👥・members-0', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.STATS_VOICE, isStat: 'members', displayName: '👥・members-N' },
          { name: '🧑・humans-0', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.STATS_VOICE, isStat: 'humans', displayName: '🧑・humans-N' },
          { name: '🤖・bots-0', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.STATS_VOICE, isStat: 'bots', displayName: '🤖・bots-N' },
          { name: '🎙️・in-voice-0', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.STATS_VOICE, isStat: 'inVoice', displayName: '🎙️・in-voice-N' }
        ]
      },
      {
        name: '💬 COMMUNITY',
        preset: OVERWRITE_PRESETS.COMMUNITY_GATED,
        channels: [
          { name: '💬・general', type: ChannelType.GuildText, topic: 'Obrolan santai, curhat ringan, dan diskusi bebas apa saja.', preset: OVERWRITE_PRESETS.COMMUNITY_GATED },
          { name: '🙋・introductions', type: ChannelType.GuildText, topic: 'Kenalkan dirimu, nama panggilan, dan hobi favoritmu!', preset: OVERWRITE_PRESETS.COMMUNITY_GATED },
          { name: '😂・memes', type: ChannelType.GuildText, topic: 'Bagi meme lucu, shitpost, dan video humor pengocok perut.', preset: OVERWRITE_PRESETS.COMMUNITY_GATED },
          { name: '📸・media', type: ChannelType.GuildText, topic: 'Galeri foto, video seru, makanan enak, dan momen sehari-hari.', preset: OVERWRITE_PRESETS.COMMUNITY_GATED },
          { name: '🎲・random', type: ChannelType.GuildText, topic: 'Topik acak, obrolan larut malam, dan pemikiran unik tanpa tema khusus.', preset: OVERWRITE_PRESETS.COMMUNITY_GATED }
        ]
      },
      {
        name: '🎮 ACTIVITIES',
        preset: OVERWRITE_PRESETS.COMMUNITY_GATED,
        channels: [
          { name: '🎮・gaming', type: ChannelType.GuildText, topic: 'Ajak mabar, bahas update game, dan bagi ID game kamu.', preset: OVERWRITE_PRESETS.COMMUNITY_GATED },
          { name: '🎵・music', type: ChannelType.GuildText, topic: 'Bagi lagu favorit, playlist Spotify/YouTube, dan rekomendasi musik.', preset: OVERWRITE_PRESETS.COMMUNITY_GATED },
          { name: '💡・recommendations', type: ChannelType.GuildText, topic: 'Rekomendasi film, anime, series, kuliner, dan gadget.', preset: OVERWRITE_PRESETS.COMMUNITY_GATED }
        ]
      },
      {
        name: '🔊 VOICE LOUNGE',
        preset: OVERWRITE_PRESETS.VOICE_GATED,
        channels: [
          { name: 'Chill Room', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.VOICE_GATED },
          { name: 'Gaming Room', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.VOICE_GATED },
          { name: 'AFK', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.AFK_VOICE }
        ]
      },
      {
        name: '🔒 STAFF',
        preset: OVERWRITE_PRESETS.STAFF_ONLY,
        channels: [
          { name: 'staff-chat', type: ChannelType.GuildText, topic: 'Koordinasi internal tim pengurus dan moderator server.', preset: OVERWRITE_PRESETS.STAFF_ONLY },
          { name: 'reports', type: ChannelType.GuildText, topic: 'Laporan pelanggaran aturan atau aduan dari member.', preset: OVERWRITE_PRESETS.STAFF_ONLY },
          { name: 'moderation-logs', type: ChannelType.GuildText, topic: 'Catatan log moderasi dan rekam jejak tindakan staf.', preset: OVERWRITE_PRESETS.STAFF_ONLY }
        ]
      }
    ]
  },

  custom: {
    id: 'custom',
    name: 'Custom Template',
    emoji: '🛠️',
    description: 'Template yang dapat dikustomisasi secara fleksibel melalui file custom-template.json.',
    roles: DEFAULT_ROLES,
    categories: [
      {
        name: '📌 WELCOME & INFO',
        preset: OVERWRITE_PRESETS.READ_ONLY,
        channels: [
          { name: 'rules', type: ChannelType.GuildText, topic: 'Peraturan server kustom.', preset: OVERWRITE_PRESETS.READ_ONLY },
          { name: 'announcements', type: ChannelType.GuildText, topic: 'Pengumuman resmi.', preset: OVERWRITE_PRESETS.READ_ONLY },
          { name: 'faq', type: ChannelType.GuildText, topic: 'Pertanyaan yang sering diajukan.', preset: OVERWRITE_PRESETS.READ_ONLY }
        ]
      },
      {
        name: '💬 DISCUSSION',
        preset: OVERWRITE_PRESETS.PUBLIC_TEXT,
        channels: [
          { name: 'general', type: ChannelType.GuildText, topic: 'Ruang obrolan umum.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'media', type: ChannelType.GuildText, topic: 'Ruang berbagi konten media.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT },
          { name: 'bot-zone', type: ChannelType.GuildText, topic: 'Area interaksi dengan bot.', preset: OVERWRITE_PRESETS.PUBLIC_TEXT }
        ]
      },
      {
        name: '🔊 VOICE CHANNELS',
        preset: OVERWRITE_PRESETS.PUBLIC_VOICE,
        channels: [
          { name: 'Lounge', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.PUBLIC_VOICE },
          { name: 'Meeting Room', type: ChannelType.GuildVoice, preset: OVERWRITE_PRESETS.PUBLIC_VOICE }
        ]
      },
      {
        name: '🛡️ MANAGEMENT',
        preset: OVERWRITE_PRESETS.STAFF_ONLY,
        channels: [
          { name: 'staff-lounge', type: ChannelType.GuildText, topic: 'Ruang obrolan pengurus server.', preset: OVERWRITE_PRESETS.STAFF_ONLY },
          { name: 'bot-logs', type: ChannelType.GuildText, topic: 'Log server dan bot.', preset: OVERWRITE_PRESETS.STAFF_ONLY }
        ]
      }
    ]
  }
};

/**
 * Mengambil template berdasarkan ID (jika ada file custom-template.json dan id === 'custom', muat dari file)
 * @param {string} templateId 
 * @returns {object|null}
 */
function getTemplate(templateId) {
  const normalizedId = templateId ? templateId.toLowerCase().trim() : '';
  
  if (normalizedId === 'custom') {
    const customFilePath = path.join(process.cwd(), 'custom-template.json');
    if (fs.existsSync(customFilePath)) {
      try {
        const fileContent = fs.readFileSync(customFilePath, 'utf8');
        const customData = JSON.parse(fileContent);
        return {
          id: 'custom',
          name: customData.name || 'Custom Template (dari file)',
          emoji: customData.emoji || '🛠️',
          description: customData.description || 'Template dari custom-template.json',
          roles: customData.roles && customData.roles.length > 0 ? customData.roles : DEFAULT_ROLES,
          categories: customData.categories || TEMPLATES.custom.categories
        };
      } catch (err) {
        // Fallback ke template custom bawaan jika file JSON error
        return TEMPLATES.custom;
      }
    }
  }

  return TEMPLATES[normalizedId] || null;
}

/**
 * Menghitung total kategori dan channel dalam template
 * @param {object} template 
 * @returns {{ categoriesCount: number, channelsCount: number, totalChannels: number, rolesCount: number }}
 */
function getTemplateStats(template) {
  if (!template || !template.categories) {
    return { categoriesCount: 0, channelsCount: 0, totalChannels: 0, rolesCount: 0 };
  }

  const categoriesCount = template.categories.length;
  let channelsCount = 0;
  for (const cat of template.categories) {
    if (cat.channels && Array.isArray(cat.channels)) {
      channelsCount += cat.channels.length;
    }
  }

  const rolesCount = template.roles ? template.roles.length : 0;
  const totalChannels = categoriesCount + channelsCount; // Di Discord, Category dihitung sebagai channel

  return {
    categoriesCount,
    channelsCount,
    totalChannels,
    rolesCount
  };
}

module.exports = {
  TEMPLATES,
  getTemplate,
  getTemplateStats
};
