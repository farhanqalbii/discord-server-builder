/**
 * Discord Server Builder Bot - /video Command
 * Berbagi tautan video resmi, validasi URL aman, pratinjau embed, dan integrasi pemutaran audio.
 */

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { AccessLevel, CommandCategory } = require('../utils/rbac');

const EMBED_COLOR = 0x5865F2;

// Platform video resmi yang didukung
const SUPPORTED_PLATFORMS = [
  {
    name: 'YouTube',
    icon: '🔴',
    domains: ['youtube.com', 'youtu.be', 'www.youtube.com', 'm.youtube.com'],
    canPlayAudio: true,
    oEmbedUrl: (url) => `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`
  },
  {
    name: 'TikTok',
    icon: '🎵',
    domains: ['tiktok.com', 'www.tiktok.com', 'vm.tiktok.com'],
    canPlayAudio: false,
    oEmbedUrl: (url) => `https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`
  },
  {
    name: 'Vimeo',
    icon: '🟦',
    domains: ['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'],
    canPlayAudio: false,
    oEmbedUrl: (url) => `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(url)}`
  },
  {
    name: 'Twitch',
    icon: '💜',
    domains: ['twitch.tv', 'www.twitch.tv', 'clips.twitch.tv'],
    canPlayAudio: false,
    oEmbedUrl: null
  },
  {
    name: 'Dailymotion',
    icon: '🎬',
    domains: ['dailymotion.com', 'www.dailymotion.com', 'dai.ly'],
    canPlayAudio: false,
    oEmbedUrl: (url) => `https://www.dailymotion.com/services/oembed?url=${encodeURIComponent(url)}`
  }
];

/**
 * Validasi dan sanitasi URL video
 * @param {string} rawUrl 
 * @returns {{ isValid: boolean, error?: string, parsedUrl?: URL, platform?: object }}
 */
function validateVideoUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { isValid: false, error: 'URL video tidak boleh kosong.' };
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length > 500) {
    return { isValid: false, error: 'URL terlalu panjang (maksimal 500 karakter).' };
  }

  // Tolak karakter shell injection atau newline
  if (/[\r\n;&|`$<>]/.test(trimmed)) {
    return { isValid: false, error: 'URL memuat karakter ilegal atau tidak aman.' };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { isValid: false, error: 'Format URL tidak valid. Pastikan menyertakan `http://` atau `https://`.' };
  }

  // Protokol wajib http atau https
  if (!['http:', 'https:'].includes(parsed.protocol.toLowerCase())) {
    return {
      isValid: false,
      error: `Protokol \`${parsed.protocol}\` tidak diizinkan! Hanya protokol \`http:\` dan \`https:\` yang didukung.`
    };
  }

  // Cek kecocokan platform
  const hostname = parsed.hostname.toLowerCase();
  const matchedPlatform = SUPPORTED_PLATFORMS.find(p =>
    p.domains.some(domain => hostname === domain || hostname.endsWith(`.${domain}`))
  );

  if (!matchedPlatform) {
    const platformList = SUPPORTED_PLATFORMS.map(p => `• **${p.name}**`).join('\n');
    return {
      isValid: false,
      error: 'Platform video tidak didukung. Saat ini bot hanya mendukung tautan dari platform resmi berikut:\n' + platformList
    };
  }

  return {
    isValid: true,
    parsedUrl: parsed,
    platform: matchedPlatform
  };
}

/**
 * Mengambil metadata publik (oEmbed) tanpa mengunduh video
 * @param {string} url 
 * @param {object} platform 
 * @returns {Promise<{ title?: string, author?: string, thumbnail?: string }>}
 */
async function fetchVideoMetadata(url, platform) {
  if (!platform.oEmbedUrl) return {};

  try {
    const endpoint = platform.oEmbedUrl(url);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);

    const res = await fetch(endpoint, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'DiscordBot (https://github.com/farhanqalbii/discord-server-builder, 1.0.0)'
      }
    });
    clearTimeout(timeout);

    if (res.ok) {
      const data = await res.json();
      return {
        title: data.title || null,
        author: data.author_name || null,
        thumbnail: data.thumbnail_url || null
      };
    }
  } catch {}

  return {};
}

module.exports = {
  accessLevel: AccessLevel.MEMBER,
  category: CommandCategory.VIDEO,

  data: new SlashCommandBuilder()
    .setName('video')
    .setDescription('Bagikan tautan video resmi dengan pratinjau embed dan integrasi pemutaran audio.')
    .addStringOption(option =>
      option
        .setName('url')
        .setDescription('Tautan video dari YouTube, TikTok, Vimeo, Twitch, atau Dailymotion.')
        .setRequired(true)
    ),

  async execute(interaction) {
    const rawUrl = interaction.options.getString('url');
    const validation = validateVideoUrl(rawUrl);

    if (!validation.isValid) {
      return interaction.reply({
        content: `❌ **Validasi Gagal:** ${validation.error}`,
        ephemeral: true
      });
    }

    await interaction.deferReply();

    const { platform, parsedUrl } = validation;
    const cleanUrl = parsedUrl.toString();
    const metadata = await fetchVideoMetadata(cleanUrl, platform);

    const title = metadata.title || `Video ${platform.name}`;
    const author = metadata.author || 'Kreator';

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle(`${platform.icon} ${title}`)
      .setURL(cleanUrl)
      .addFields(
        { name: '📺 Platform', value: platform.name, inline: true },
        { name: '👤 Pembuat Konten', value: author, inline: true },
        { name: '🔗 Tautan Video', value: `[Buka di ${platform.name}](${cleanUrl})`, inline: false }
      )
      .setFooter({
        text: `Dibagikan oleh ${interaction.user.tag} • Bot tidak mengunduh atau menyimpan video`
      })
      .setTimestamp();

    if (metadata.thumbnail) {
      embed.setImage(metadata.thumbnail);
    }

    // Informasi Keterbatasan Platform & Integrasi Audio Player
    let descriptionText = '';
    if (platform.canPlayAudio) {
      descriptionText += '🎵 **Putar Audio di Voice Channel:**\n' +
        `Audio dari video ini dapat diputar langsung di voice channel! Jalankan perintah:\n` +
        `\`/play lagu:${cleanUrl}\`\n\n`;
    }

    descriptionText += 'ℹ️ *Catatan: Bot Discord secara teknis tidak dapat melakukan streaming video layar (Go Live / Screen Share) ke voice channel karena batasan resmi Discord API.*';
    embed.setDescription(descriptionText);

    await interaction.editReply({ embeds: [embed] });
  },

  // Export helper untuk keperluan unit testing
  validateVideoUrl,
  SUPPORTED_PLATFORMS
};
