/**
 * Discord Server Builder Bot - Football Embed & Message Formatter
 * Menyusun embed Discord berbahasa Indonesia yang rapi, informatif, dan terstruktur
 * untuk pengingat jadwal pertandingan, laporan hasil, statistik, dan klasemen.
 */

const { EmbedBuilder } = require('discord.js');
const { CLUBS, getClubPerspectiveResult } = require('./footballService');

const WIN_COLOR = 0x2ECC71;    // Hijau Sukses
const DRAW_COLOR = 0xF1C40F;   // Kuning Seri
const LOSS_COLOR = 0xE74C3C;   // Merah Kalah
const REMINDER_COLOR = 0x3498DB;// Biru Pengingat

/**
 * Membangun embed pengingat pertandingan (Match Reminder)
 * Mendukung pengingat tunggal (Persib / Man City) dan pengingat gabungan jika kedua klub bertanding
 * @param {Array<object>} fixtures - Daftar fixture yang perlu diingatkan
 * @param {object} [options]
 * @param {boolean} [options.isTest]
 * @returns {EmbedBuilder}
 */
function buildMatchReminderEmbed(fixtures = [], options = {}) {
  const isCombined = fixtures.length > 1;
  const isTest = Boolean(options.isTest);

  const embed = new EmbedBuilder()
    .setColor(REMINDER_COLOR)
    .setTimestamp()
    .setFooter({
      text: `${isTest ? '🧪 [SIMULASI] • ' : ''}Football Info • Persib & Manchester City Zone`,
      iconURL: 'https://cdn-icons-png.flaticon.com/512/53/53283.png'
    });

  if (isCombined) {
    embed.setTitle(`${isTest ? '🧪 [TEST] ' : '⚽ '}MATCH DAY REMINDER — PERSIB & MANCHESTER CITY`);
    embed.setDescription(
      `${isTest ? '> ⚠️ **Pesan ini adalah simulasi pengujian format pengingat gabungan.**\n\n' : ''}` +
      'Hari ini terdapat jadwal pengingat pertandingan untuk kedua klub favorit sekaligus! Simak detail pertandingannya di bawah ini:\n'
    );

    for (const fx of fixtures) {
      const club = CLUBS[fx.clubKey?.toUpperCase()] || CLUBS.PERSIB;
      const clubPrefix = fx.clubKey === 'persib' ? '🔵 **PERSIB BANDUNG**' : '🩵 **MANCHESTER CITY**';
      const timingNote = fx.clubKey === 'persib'
        ? '*(Pertandingan berlangsung hari ini)*'
        : '*(Pertandingan berlangsung besok — D-1)*';

      embed.addFields({
        name: `${clubPrefix} ${timingNote}`,
        value: (
          `🆚 **${fx.homeTeam.name}** vs **${fx.awayTeam.name}**\n` +
          `🏆 **Kompetisi:** ${fx.competition.name}${fx.competition.stage ? ` (${fx.competition.stage})` : ''}\n` +
          `📅 **Hari & Tanggal:** ${fx.formattedDateId}\n` +
          `⏰ **Kick-off:** **${fx.timeWib}**\n` +
          `🏟️ **Stadion:** ${fx.venue}\n` +
          `──────────────────────────`
        ),
        inline: false
      });
    }

    return embed;
  }

  // Pengingat Tunggal (Single Club)
  const fx = fixtures[0];
  const club = CLUBS[fx.clubKey?.toUpperCase()] || CLUBS.PERSIB;
  const isPersib = fx.clubKey === 'persib';
  const clubEmoji = isPersib ? '🔵' : '🩵';

  embed.setColor(club.color || REMINDER_COLOR);
  embed.setThumbnail(club.logoUrl);
  embed.setTitle(`${isTest ? '🧪 [TEST] ' : '⚽ '}JADWAL PERTANDINGAN: ${club.name.toUpperCase()}`);

  const reminderTimingNotice = isPersib
    ? '📢 **Pengingat Pertandingan:** Pertandingan akan berlangsung **hari ini**!'
    : '📢 **Pengingat D-1:** Pertandingan akan berlangsung **besok hari** (H-1)!';

  embed.setDescription(
    `${isTest ? '> ⚠️ **Pesan ini adalah simulasi pengujian format pengingat.**\n\n' : ''}` +
    `${reminderTimingNotice}\n\n` +
    `⚔️ **${fx.homeTeam.name}** vs **${fx.awayTeam.name}**\n` +
    `🏆 **Kompetisi:** ${fx.competition.name}${fx.competition.stage ? ` • ${fx.competition.stage}` : ''}\n` +
    `📅 **Tanggal:** ${fx.formattedDateId}\n` +
    `⏰ **Waktu Kick-off:** **${fx.timeWib}**\n` +
    `🏟️ **Venue:** ${fx.venue}\n`
  );

  return embed;
}

/**
 * Membangun embed laporan hasil pertandingan (Match Report) lengkap dengan skor, events, dan statistik
 * @param {object} fixture
 * @param {string} clubKey
 * @param {object|null} standingsData
 * @param {object} [options]
 * @param {boolean} [options.isTest]
 * @returns {EmbedBuilder}
 */
function buildMatchReportEmbed(fixture, clubKey, standingsData = null, options = {}) {
  const isTest = Boolean(options.isTest);
  const club = CLUBS[clubKey?.toUpperCase()] || CLUBS.PERSIB;
  const result = getClubPerspectiveResult(fixture, clubKey);

  let resultColor = DRAW_COLOR;
  let resultBanner = '🟡 HASIL SERI';
  if (result === 'WIN') {
    resultColor = WIN_COLOR;
    resultBanner = '🟢 KEMENANGAN!';
  } else if (result === 'LOSS') {
    resultColor = LOSS_COLOR;
    resultBanner = '🔴 KEKALAHAN';
  }

  const embed = new EmbedBuilder()
    .setColor(resultColor)
    .setTitle(`${isTest ? '🧪 [TEST] ' : '🏁 '}FULL TIME: ${fixture.homeTeam.name} ${fixture.score.home ?? 0} - ${fixture.score.away ?? 0} ${fixture.awayTeam.name}`)
    .setThumbnail(club.logoUrl)
    .setTimestamp()
    .setFooter({
      text: `${isTest ? '🧪 [SIMULASI] • ' : ''}Football Info • Match Report Selesai`,
      iconURL: 'https://cdn-icons-png.flaticon.com/512/53/53283.png'
    });

  let scoreDetails = `**Skor Akhir:** ${fixture.score.home ?? 0} - ${fixture.score.away ?? 0}`;
  if (fixture.score.extraTime && (fixture.score.extraTime.home !== null || fixture.score.extraTime.away !== null)) {
    scoreDetails += ` (AET: ${fixture.score.extraTime.home} - ${fixture.score.extraTime.away})`;
  }
  if (fixture.score.penalties && (fixture.score.penalties.home !== null || fixture.score.penalties.away !== null)) {
    scoreDetails += ` (PEN: ${fixture.score.penalties.home} - ${fixture.score.penalties.away})`;
  }
  if (fixture.score.aggregate) {
    scoreDetails += `\n**Agregat:** ${fixture.score.aggregate}`;
  }

  embed.setDescription(
    `${isTest ? '> ⚠️ **Pesan ini adalah simulasi laporan hasil akhir pertandingan.**\n\n' : ''}` +
    `### ${resultBanner} (${club.name})\n` +
    `${scoreDetails}\n\n` +
    `🏆 **Kompetisi:** ${fixture.competition?.name || 'Pertandingan'}${fixture.competition?.stage ? ` • ${fixture.competition.stage}` : ''}\n` +
    `📅 **Tanggal:** ${fixture.formattedDateId || 'Hari Pertandingan'}${fixture.timeWib ? ` (${fixture.timeWib})` : ''}\n` +
    `🏟️ **Venue:** ${fixture.venue || 'Stadion'}\n` +
    `📊 **Status:** ${fixture.status?.label || 'Full Time (Selesai)'}\n`
  );

  // Bagian Pencetak Gol (Events)
  if (Array.isArray(fixture.events) && fixture.events.length > 0) {
    const goals = fixture.events.filter(e => e.type === 'Goal' || e.type === 'goal');
    if (goals.length > 0) {
      const goalsList = goals.map(g => {
        const assistText = g.assist ? ` *(Assist: ${g.assist})*` : '';
        const detailText = g.detail && g.detail.toLowerCase().includes('penalty') ? ' (Pen.)' : (g.detail && g.detail.toLowerCase().includes('own') ? ' (OG)' : '');
        return `⚽ **${g.player || 'Pemain'}** ${g.time}'${g.extraTime ? `+${g.extraTime}` : ''}${detailText}${assistText} — *${g.team || ''}*`;
      }).join('\n');

      embed.addFields({
        name: '⚽ Pencetak Gol',
        value: goalsList.length > 1024 ? goalsList.slice(0, 1020) + '...' : goalsList,
        inline: false
      });
    }
  }

  // Bagian Statistik Pertandingan jika tersedia
  if (Array.isArray(fixture.statistics) && fixture.statistics.length >= 2) {
    const homeStats = fixture.statistics[0]?.statistics || [];
    const awayStats = fixture.statistics[1]?.statistics || [];

    const getStat = (statsList, typeName) => {
      const item = statsList.find(s => s.type?.toLowerCase() === typeName.toLowerCase());
      return item ? item.value : '-';
    };

    const statsText = [
      `• **Penguasaan Bola:** ${getStat(homeStats, 'Ball Possession')} vs ${getStat(awayStats, 'Ball Possession')}`,
      `• **Total Tembakan:** ${getStat(homeStats, 'Total Shots')} vs ${getStat(awayStats, 'Total Shots')}`,
      `• **Tembakan ke Gawang:** ${getStat(homeStats, 'Shots on Goal')} vs ${getStat(awayStats, 'Shots on Goal')}`,
      `• **Sepak Pojok:** ${getStat(homeStats, 'Corner Kicks')} vs ${getStat(awayStats, 'Corner Kicks')}`,
      `• **Pelanggaran:** ${getStat(homeStats, 'Fouls')} vs ${getStat(awayStats, 'Fouls')}`,
      `• **Kartu Kuning:** ${getStat(homeStats, 'Yellow Cards')} vs ${getStat(awayStats, 'Yellow Cards')}`,
      `• **Kartu Merah:** ${getStat(homeStats, 'Red Cards')} vs ${getStat(awayStats, 'Red Cards')}`
    ].join('\n');

    embed.addFields({
      name: `📈 Statistik Pertandingan (${fixture.homeTeam.name} vs ${fixture.awayTeam.name})`,
      value: statsText,
      inline: false
    });
  }

  // Bagian Klasemen Terbaru (Hanya untuk Liga / Fase Grup)
  if (standingsData && Array.isArray(standingsData.standings) && standingsData.standings.length > 0) {
    const target = standingsData.targetTeamStanding;
    let standingsTable = '';

    // Ambil top 5 atau posisi di sekitar klub target
    const displayStandings = standingsData.standings.slice(0, 5);
    standingsTable = displayStandings.map(s => {
      const isTarget = s.isTargetClub ? '👉 ' : '   ';
      return `${isTarget}**#${s.rank}** ${s.teamName} • **${s.points} Pts** (${s.played}M, ${s.won}W/${s.draw}D/${s.lost}L, GD ${s.goalDifference > 0 ? '+' : ''}${s.goalDifference})`;
    }).join('\n');

    if (target && !displayStandings.some(s => s.isTargetClub)) {
      standingsTable += `\n...\n👉 **#${target.rank}** ${target.teamName} • **${target.points} Pts** (${target.played}M, ${target.won}W/${target.draw}D/${target.lost}L, GD ${target.goalDifference > 0 ? '+' : ''}${target.goalDifference})`;
    }

    embed.addFields({
      name: `🏆 Update Klasemen Terbaru — ${standingsData.competitionName}`,
      value: standingsTable.length > 1024 ? standingsTable.slice(0, 1020) + '...' : standingsTable,
      inline: false
    });
  } else if (fixture.competition.type === 'cup') {
    embed.addFields({
      name: '🏆 Status Kompetisi',
      value: `Pertandingan ini adalah bagian dari turnamen sistem gugur/piala (**${fixture.competition.name}**). Tidak menggunakan tabel klasemen liga.`,
      inline: false
    });
  }

  return embed;
}

/**
 * Membangun embed pengumuman pembatalan atau penundaan pertandingan
 * @param {object} fixture
 * @param {string} clubKey
 * @param {string} reason
 * @returns {EmbedBuilder}
 */
function buildMatchPostponedEmbed(fixture, clubKey, reason = '') {
  const club = CLUBS[clubKey?.toUpperCase()] || CLUBS.PERSIB;
  return new EmbedBuilder()
    .setColor(0xE67E22) // Oranye peringatan
    .setTitle(`⚠️ PEMBERITAHUAN JADWAL PERTANDINGAN: ${club.name.toUpperCase()}`)
    .setThumbnail(club.logoUrl)
    .setDescription(
      `Pertandingan berikut telah mengalami perubahan jadwal atau penundaan:\n\n` +
      `⚔️ **${fixture.homeTeam.name}** vs **${fixture.awayTeam.name}**\n` +
      `🏆 **Kompetisi:** ${fixture.competition.name}\n` +
      `📅 **Jadwal Semula:** ${fixture.formattedDateId} (${fixture.timeWib})\n` +
      `📌 **Status Terbaru:** **${fixture.status.label}**\n` +
      `${reason ? `📝 **Keterangan:** ${reason}\n\n` : '\n'}` +
      `Bot akan memperbarui dan mengirimkan pengingat baru saat tanggal pengganti resmi telah diumumkan.`
    )
    .setTimestamp()
    .setFooter({ text: 'Football Info • Update Jadwal Pertandingan' });
}

module.exports = {
  WIN_COLOR,
  DRAW_COLOR,
  LOSS_COLOR,
  REMINDER_COLOR,
  buildMatchReminderEmbed,
  buildMatchReportEmbed,
  buildMatchPostponedEmbed
};
