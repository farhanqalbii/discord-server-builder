/**
 * Discord Server Builder Bot - Recommendation Analysis & Candidate Evaluation Service
 * Mengklasifikasikan film, serial internasional, dan drama Korea,
 * menghitung skor kelayakan multi-faktor, dan membangun embed Discord yang menarik.
 */

const { EmbedBuilder } = require('discord.js');
const {
  resolveGenreNames,
  getPosterUrl,
  getTmdbWebUrl,
  TMDB_ATTRIBUTION
} = require('./tmdbService');
const { isItemAlreadyPosted } = require('./recommendationConfig');
const logger = require('../utils/logger');

// Kategori Resmi Rekomendasi
const RecommendationCategory = {
  FILM: 'film',
  SERIES: 'series',
  DRAKOR: 'drakor'
};

// Skema Warna Embed per Kategori
const CATEGORY_COLORS = {
  [RecommendationCategory.FILM]: 0xE50914,   // Merah Sinema
  [RecommendationCategory.SERIES]: 0x3498DB, // Biru Cerah Serial TV
  [RecommendationCategory.DRAKOR]: 0x9B59B6  // Ungu K-Drama Elegan
};

/**
 * Memeriksa apakah media merupakan Anime Jepang berdasarkan metadata TMDB.
 * Aturan: Memiliki genre Animasi (ID 16) DAN beridentitas Jepang (bahasa 'ja' atau negara asal 'JP').
 * @param {object} item
 * @returns {boolean}
 */
function isJapaneseAnime(item) {
  if (!item) return false;

  const genreIds = Array.isArray(item.genre_ids)
    ? item.genre_ids
    : (Array.isArray(item.genres) ? item.genres.map(g => (g && typeof g === 'object' ? g.id : g)).filter(Boolean) : []);

  const hasAnimationGenre = genreIds.includes(16);
  if (!hasAnimationGenre) {
    return false;
  }

  const isJapaneseLanguage = item.original_language === 'ja';
  const hasJapaneseOriginCountry = Array.isArray(item.origin_country) && item.origin_country.includes('JP');
  const hasJapaneseProductionCountry = Array.isArray(item.production_countries) &&
    item.production_countries.some(c => c && (c.iso_3166_1 === 'JP' || c.name === 'Japan'));

  return isJapaneseLanguage || hasJapaneseOriginCountry || hasJapaneseProductionCountry;
}

/**
 * Memeriksa apakah media beridentitas Korea Selatan berdasarkan bahasa atau negara asal.
 * @param {object} item
 * @returns {boolean}
 */
function isKoreanMedia(item) {
  if (!item) return false;

  const isKoreanLanguage = item.original_language === 'ko';
  const hasKoreanOriginCountry = Array.isArray(item.origin_country) && item.origin_country.includes('KR');
  const hasKoreanProductionCountry = Array.isArray(item.production_countries) &&
    item.production_countries.some(c => c && (c.iso_3166_1 === 'KR' || c.name === 'South Korea'));

  return isKoreanLanguage || hasKoreanOriginCountry || hasKoreanProductionCountry;
}

/**
 * Mengklasifikasikan media ke salah satu dari 3 kategori resmi:
 * 'film', 'series', atau 'drakor'
 * Menolak anime Jepang (baik film maupun serial) dan serial Korea non-drama.
 * @param {object} item - Objek data TMDB
 * @param {'movie'|'tv'} mediaType
 * @returns {'film'|'series'|'drakor'|null}
 */
function classifyMedia(item, mediaType = 'movie') {
  if (!item) return null;

  // 1. FILTER MUTLAK: Anime Jepang tidak boleh direkomendasikan sama sekali
  if (isJapaneseAnime(item)) {
    return null;
  }

  // 2. FILM: Seluruh film bioskop / streaming non-anime Jepang
  // Termasuk film animasi Barat/internasional (Disney, Pixar, dll.) dan live-action Jepang
  if (mediaType === 'movie') {
    return RecommendationCategory.FILM;
  }

  // 3. SERIAL TELEVISI (tv)
  if (mediaType === 'tv') {
    const isKorean = isKoreanMedia(item);

    if (isKorean) {
      // Syarat Drakor: Harus serial TV Korea dengan genre Drama (ID 18) dan bukan animasi
      const genreIds = Array.isArray(item.genre_ids)
        ? item.genre_ids
        : (Array.isArray(item.genres) ? item.genres.map(g => (g && typeof g === 'object' ? g.id : g)).filter(Boolean) : []);

      const hasDramaGenre = genreIds.includes(18);
      const hasAnimationGenre = genreIds.includes(16);

      if (hasDramaGenre && !hasAnimationGenre) {
        return RecommendationCategory.DRAKOR;
      }

      // Acara TV Korea non-drama (variety show, reality show, talk show, berita, animasi)
      // bukan Drakor dan tidak dimasukkan ke Series internasional
      return null;
    }

    // Serial TV internasional non-Korea (termasuk kartun/animasi Barat non-anime seperti The Simpsons, Arcane)
    return RecommendationCategory.SERIES;
  }

  return null;
}

/**
 * Menghitung skor kelayakan rekomendasi berdasarkan multi-indikator objektif
 * (Popularitas, Rating Terbobot, Kebaruan, dan Kelengkapan Metadata)
 * @param {object} item - Objek media TMDB
 * @param {'film'|'series'|'drakor'} category
 * @returns {{ totalScore: number, breakdown: object, reason: string }}
 */
function calculateScore(item, category) {
  if (!item || typeof item !== 'object') {
    return {
      totalScore: 0,
      breakdown: { popularity: 0, rating: 0, recency: 0, metadata: 0, rawPopularity: 0, voteAverage: 0, voteCount: 0 },
      reason: 'Data tidak lengkap atau tidak valid.'
    };
  }

  // 1. POPULARITAS (Maks 25 Poin)
  const rawPop = typeof item.popularity === 'number' && Number.isFinite(item.popularity) && item.popularity > 0
    ? item.popularity
    : 0;
  // Skala logaritmik: pop 10 -> ~10 poin, pop 100 -> ~20 poin, pop >= 300 -> 25 poin
  const popScore = Math.min(25, Math.max(0, Math.round(Math.log10(Math.max(1, rawPop)) * 10)));

  // 2. RATING & JUMLAH VOTE (Maks 35 Poin) - Weighted Bayesian Rating
  // Menghindari rating 10/10 dari 2 orang mengalahkan 8.4/10 dari 5.000 orang
  const voteCount = typeof item.vote_count === 'number' && Number.isFinite(item.vote_count) && item.vote_count > 0
    ? Math.floor(item.vote_count)
    : 0;
  const rawVoteAvg = typeof item.vote_average === 'number' && Number.isFinite(item.vote_average)
    ? item.vote_average
    : 0;
  const voteAvg = Math.min(10, Math.max(0, rawVoteAvg));

  // Ambang batas vote minimal meyakinkan: 30 untuk film, 15 untuk serial/drakor
  const minVotes = category === RecommendationCategory.FILM ? 30 : 15;
  const globalMean = 6.8;

  const weightedRating = (voteCount / (voteCount + minVotes)) * voteAvg + (minVotes / (voteCount + minVotes)) * globalMean;
  // Normalisasi WR (0-10) ke poin (0-35)
  const ratingScore = Math.min(35, Math.max(0, Math.round((weightedRating / 10) * 35)));

  // 3. KEBARUAN / MOMENTUM PENAYANGAN (Maks 20 Poin)
  let recencyScore = 0;
  const dateStr = item.release_date || item.first_air_date || '';
  const currentYear = new Date().getFullYear();

  if (dateStr) {
    const itemYear = parseInt(String(dateStr).slice(0, 4), 10);
    if (!isNaN(itemYear)) {
      if (itemYear === currentYear) {
        recencyScore += 15;
      } else if (itemYear === currentYear - 1) {
        recencyScore += 10;
      } else if (itemYear >= currentYear - 3) {
        recencyScore += 5;
      } else if (itemYear <= currentYear - 5 && voteAvg >= 8.0 && voteCount >= 500) {
        // Karya klasik berumur lebih dari 5 tahun yang mendapat rating tinggi dan vote banyak
        recencyScore += 12;
      }
    }
  }

  // Tambahan momentum jika status penayangan aktif
  if (item.status === 'Returning Series' || item.status === 'In Production') {
    recencyScore += 5;
  }
  // Pembatasan ketat komponen kebaruan maksimum 20 poin
  recencyScore = Math.min(20, Math.max(0, recencyScore));

  // 4. KELENGKAPAN METADATA (Maks 20 Poin)
  let metadataScore = 0;
  const hasTitle = Boolean((item.title || item.name) && String(item.title || item.name).trim().length > 0);
  const hasPoster = Boolean((item.poster_path || item.posterPath) && String(item.poster_path || item.posterPath).trim().length > 0);
  const hasOverview = Boolean(item.overview && String(item.overview).trim().length >= 30);
  const hasGenres = (Array.isArray(item.genre_ids) && item.genre_ids.length > 0) ||
    (Array.isArray(item.genres) && item.genres.length > 0);

  if (hasTitle) metadataScore += 5;
  if (hasPoster) metadataScore += 5;
  if (hasOverview) metadataScore += 5;
  if (hasGenres) metadataScore += 5;

  // Penalti berat jika judul tidak memiliki poster resmi atau judul sama sekali
  if (!hasPoster || !hasTitle) {
    metadataScore = 0;
  }
  metadataScore = Math.min(20, Math.max(0, metadataScore));

  const rawTotal = popScore + ratingScore + recencyScore + metadataScore;
  const totalScore = Number.isFinite(rawTotal) ? Math.min(100, Math.max(0, rawTotal)) : 0;

  const breakdown = {
    popularity: popScore,
    rating: ratingScore,
    recency: recencyScore,
    metadata: metadataScore,
    rawPopularity: rawPop,
    voteAverage: voteAvg,
    voteCount
  };

  const reason = generateRecommendationReason(item, category, breakdown);

  return { totalScore, breakdown, reason };
}

/**
 * Menyusun keterangan alasan rekomendasi yang faktual dan transparan
 * berdasarkan data statistik aktual
 * @param {object} item
 * @param {'film'|'series'|'drakor'} category
 * @param {object} breakdown
 * @returns {string}
 */
function generateRecommendationReason(item, category, breakdown) {
  const parts = [];

  if (breakdown.voteAverage >= 7.5 && breakdown.voteCount >= 50) {
    parts.push(`Rating penonton meyakinkan (${breakdown.voteAverage.toFixed(1)}/10 dari ${breakdown.voteCount.toLocaleString('id-ID')} suara)`);
  } else if (breakdown.voteAverage >= 7.0 && breakdown.voteCount >= 20) {
    parts.push(`Respons penonton positif (${breakdown.voteAverage.toFixed(1)}/10 dari ${breakdown.voteCount.toLocaleString('id-ID')} suara)`);
  }

  if (breakdown.rawPopularity >= 50) {
    parts.push(`Tingkat popularitas tinggi (${Math.round(breakdown.rawPopularity)}) pada data TMDB`);
  }

  const dateStr = (item && (item.release_date || item.first_air_date)) || '';
  const currentYear = new Date().getFullYear();
  if (dateStr) {
    const itemYear = parseInt(String(dateStr).slice(0, 4), 10);
    if (itemYear === currentYear) {
      if (category === RecommendationCategory.DRAKOR) {
        parts.push(`Rilis serial drama Korea terbaru tahun ${currentYear}`);
      } else if (category === RecommendationCategory.SERIES) {
        parts.push(`Rilis serial televisi terbaru tahun ${currentYear}`);
      } else {
        parts.push(`Rilis film terbaru tahun ${currentYear}`);
      }
    } else if (itemYear <= currentYear - 5 && breakdown.voteAverage >= 8.0 && breakdown.voteCount >= 500) {
      parts.push(`Karya klasik berperingkat tinggi (rilis ${itemYear})`);
    }
  }

  if (item && item.status === 'Returning Series') {
    parts.push('Status penayangan aktif (Returning Series)');
  }

  if (parts.length === 0) {
    return 'Memenuhi kriteria kurasi data TMDB berdasarkan skor evaluasi.';
  }

  return parts.join(' • ') + '.';
}

/**
 * Memeriksa apakah kandidat memenuhi kualifikasi kelayakan rekomendasi
 * @param {number} score
 * @param {number} threshold
 * @param {object} item
 * @returns {boolean}
 */
function qualifiesForRecommendation(score, threshold = 60, item = {}) {
  // Syarat mutlak: memiliki poster dan judul
  const hasPoster = Boolean(item.posterPath || item.poster_path);
  const hasTitle = Boolean(item.title || item.name);
  if (!hasPoster || !hasTitle) {
    return false;
  }
  return score >= threshold;
}

/**
 * Membangun Discord Embed resmi untuk sebuah rekomendasi
 * @param {object} rec - Objek rekomendasi lengkap
 * @returns {EmbedBuilder}
 */
function buildRecommendationEmbed(rec) {
  const {
    category,
    title,
    originalTitle,
    releaseYear,
    genreNames,
    rating,
    voteCount,
    synopsis,
    posterUrl,
    tmdbUrl,
    popularity,
    statusText,
    reason
  } = rec;

  const color = CATEGORY_COLORS[category] || 0x5865F2;

  // Header dan Ikon Kategori
  let categoryBadge;
  if (category === RecommendationCategory.DRAKOR) {
    categoryBadge = '🇰🇷 DRAMA KOREA RECOMMENDATION';
  } else if (category === RecommendationCategory.SERIES) {
    categoryBadge = '📺 REKOMENDASI SERIAL TELEVISI';
  } else {
    categoryBadge = '🎬 REKOMENDASI FILM PILIHAN';
  }

  const genresStr = Array.isArray(genreNames) && genreNames.length > 0
    ? genreNames.join(' • ')
    : 'Umum';

  const ratingStr = typeof rating === 'number' && rating > 0
    ? `⭐ **${rating.toFixed(1)}/10** (${(voteCount || 0).toLocaleString('id-ID')} suara)`
    : '⭐ Belum ada penilaian';

  const cleanSynopsis = synopsis && synopsis.trim().length > 0
    ? (synopsis.length > 950 ? `${synopsis.slice(0, 950)}...` : synopsis)
    : '*Sinopsis resmi belum tersedia dalam bahasa Indonesia.*';

  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(`${categoryBadge}`)
    .setDescription(
      `## [${title}](${tmdbUrl})\n` +
      (originalTitle && originalTitle !== title ? `*Judul Asli: ${originalTitle}*\n\n` : '\n') +
      `🎭 **Genre:** ${genresStr}\n` +
      `📅 **Tahun:** \`${releaseYear || 'TBA'}\` ${statusText ? `• *Status: ${statusText}*` : ''}\n` +
      `📊 **Penilaian:** ${ratingStr}\n` +
      (popularity ? `🔥 **Popularitas TMDB:** \`${Math.round(popularity)}\`\n\n` : '\n') +
      `📝 **Sinopsis:**\n${cleanSynopsis}\n\n` +
      `💡 **Kenapa Direkomendasikan?**\n${reason}\n\n` +
      '💬 *Siapa di sini yang sudah nonton? Gimana menurut kalian?*'
    )
    .setFooter({
      text: `${TMDB_ATTRIBUTION} • Ambatumbas Recommendation Assistant`
    })
    .setTimestamp();

  if (posterUrl) {
    embed.setImage(posterUrl);
  }

  return embed;
}

/**
 * Menormalkan objek mentah dari TMDB menjadi format kandidat seragam
 * @param {object} rawItem
 * @param {'movie'|'tv'} mediaType
 * @returns {object}
 */
function normalizeMediaItem(rawItem, mediaType = 'movie') {
  const isMovie = mediaType === 'movie';
  const tmdbId = rawItem.id;
  const title = isMovie ? (rawItem.title || rawItem.original_title) : (rawItem.name || rawItem.original_name);
  const originalTitle = isMovie ? rawItem.original_title : rawItem.original_name;
  const dateStr = isMovie ? rawItem.release_date : rawItem.first_air_date;
  const releaseYear = dateStr ? parseInt(dateStr.slice(0, 4), 10) : null;
  const category = classifyMedia(rawItem, mediaType);
  if (!category) {
    return null;
  }
  const genreNames = resolveGenreNames(rawItem.genre_ids, mediaType);
  const posterUrl = getPosterUrl(rawItem.poster_path);
  const tmdbUrl = getTmdbWebUrl(mediaType, tmdbId);

  // Status penayangan untuk serial
  let statusText = null;
  if (!isMovie) {
    if (rawItem.status) {
      statusText = rawItem.status;
    } else {
      // Jika first_air_date tahun ini, kemungkinan ongoing/baru
      const currentYear = new Date().getFullYear();
      if (releaseYear === currentYear) {
        statusText = 'Ongoing / Terbaru';
      }
    }
  }

  const { totalScore, breakdown, reason } = calculateScore(rawItem, category);

  return {
    id: `${mediaType}_${tmdbId}_${category}`,
    tmdbId,
    mediaType,
    category,
    title,
    originalTitle,
    releaseYear,
    genreNames,
    rating: rawItem.vote_average || 0,
    voteCount: rawItem.vote_count || 0,
    synopsis: rawItem.overview || '',
    posterPath: rawItem.poster_path,
    poster_path: rawItem.poster_path,
    posterUrl,
    tmdbUrl,
    popularity: rawItem.popularity || 0,
    statusText,
    score: totalScore,
    scoreBreakdown: breakdown,
    reason,
    seasonCount: rawItem.number_of_seasons || 1,
    status: rawItem.status || 'Released'
  };
}

/**
 * Mengevaluasi daftar item mentah dari TMDB, menyaring berdasarkan kategori target,
 * memeriksa kualifikasi skor, dan mengeliminasi judul yang sudah pernah diposting.
 * CATATAN PENTING: TIDAK ADA KUOTA HARIAN. Seluruh item yang memenuhi syarat dipertahankan.
 * @param {Array<object>} rawItems
 * @param {'movie'|'tv'} mediaType
 * @param {'film'|'series'|'drakor'} targetCategory
 * @param {string} guildId
 * @param {number} [threshold=60]
 * @returns {Array<object>} Daftar kandidat yang lolos seleksi
 */
function evaluateAndSelectCandidates(rawItems, mediaType, targetCategory, guildId, threshold = 60) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return [];
  }

  const selected = [];

  for (const raw of rawItems) {
    const candidate = normalizeMediaItem(raw, mediaType);
    if (!candidate) {
      continue;
    }

    // 1. Pastikan cocok dengan kategori target
    if (candidate.category !== targetCategory) {
      continue;
    }

    // 2. Evaluasi kualifikasi skor kelayakan
    if (!qualifiesForRecommendation(candidate.score, threshold, candidate)) {
      continue;
    }

    // 3. Periksa deduplikasi persisten (apakah sudah pernah diposting?)
    const alreadyPosted = isItemAlreadyPosted(
      guildId,
      candidate.mediaType,
      candidate.tmdbId,
      candidate.category,
      {
        seasonCount: candidate.seasonCount,
        status: candidate.status,
        releaseYear: candidate.releaseYear
      }
    );

    if (alreadyPosted) {
      continue; // Lewati jika sudah pernah diposting tanpa perubahan signifikan
    }

    selected.push(candidate);
  }

  // Urutkan berdasarkan skor tertinggi
  selected.sort((a, b) => b.score - a.score);

  // TIDAK ADA PEMOTONGAN KUOTA: Semua judul yang memenuhi syarat dikembalikan
  return selected;
}

module.exports = {
  RecommendationCategory,
  CATEGORY_COLORS,
  isJapaneseAnime,
  isKoreanMedia,
  classifyMedia,
  calculateScore,
  generateRecommendationReason,
  qualifiesForRecommendation,
  buildRecommendationEmbed,
  normalizeMediaItem,
  evaluateAndSelectCandidates
};
