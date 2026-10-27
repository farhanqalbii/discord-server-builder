/**
 * Discord Server Builder Bot - Permissions & Roles Engine
 * Mengatur hierarki role aman, definisi permission standar, dan channel overwrites.
 */

const { PermissionFlagsBits, ChannelType } = require('discord.js');

/**
 * Daftar role standar yang akan dibuat bot
 * Catatan Keamanan:
 * - Role 'Owner' adalah role kehormatan dan TIDAK mengubah kepemilikan asli Discord.
 * - Administrator HANYA diberikan kepada Owner dan Administrator.
 * - Role lain diberikan izin spesifik sesuai fungsinya tanpa izin Administrator.
 */
const DEFAULT_ROLES = [
  {
    name: 'Owner',
    color: '#F1C40F', // Gold
    hoist: true,
    mentionable: false,
    permissions: [
      PermissionFlagsBits.Administrator
    ],
    description: 'Role simbolis/kehormatan untuk pemilik server (bukan transfer kepemilikan Discord).'
  },
  {
    name: 'Administrator',
    color: '#E74C3C', // Red
    hoist: true,
    mentionable: false,
    permissions: [
      PermissionFlagsBits.Administrator
    ],
    description: 'Pengelola teknis dengan akses penuh ke pengaturan server.'
  },
  {
    name: 'Moderator',
    color: '#3498DB', // Blue
    hoist: true,
    mentionable: false,
    permissions: [
      PermissionFlagsBits.ViewAuditLog,
      PermissionFlagsBits.ManageMessages,
      PermissionFlagsBits.KickMembers,
      PermissionFlagsBits.BanMembers,
      PermissionFlagsBits.MuteMembers,
      PermissionFlagsBits.DeafenMembers,
      PermissionFlagsBits.MoveMembers,
      PermissionFlagsBits.ManageNicknames,
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.SendMessagesInThreads,
      PermissionFlagsBits.AttachFiles,
      PermissionFlagsBits.EmbedLinks,
      PermissionFlagsBits.ReadMessageHistory,
      PermissionFlagsBits.AddReactions,
      PermissionFlagsBits.Connect,
      PermissionFlagsBits.Speak
    ],
    description: 'Petugas keamanan dan moderasi komunitas (tanpa akses Administrator).'
  },
  {
    name: 'VIP',
    color: '#9B59B6', // Purple
    hoist: true,
    mentionable: false,
    permissions: [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.SendMessagesInThreads,
      PermissionFlagsBits.AttachFiles,
      PermissionFlagsBits.EmbedLinks,
      PermissionFlagsBits.ReadMessageHistory,
      PermissionFlagsBits.AddReactions,
      PermissionFlagsBits.UseExternalEmojis,
      PermissionFlagsBits.Connect,
      PermissionFlagsBits.Speak,
      PermissionFlagsBits.Stream,
      PermissionFlagsBits.PrioritySpeaker
    ],
    description: 'Member istimewa, donatur, atau kontributor utama.'
  },
  {
    name: 'Active Member',
    color: '#2ECC71', // Green
    hoist: true,
    mentionable: false,
    permissions: [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.SendMessagesInThreads,
      PermissionFlagsBits.AttachFiles,
      PermissionFlagsBits.EmbedLinks,
      PermissionFlagsBits.ReadMessageHistory,
      PermissionFlagsBits.AddReactions,
      PermissionFlagsBits.UseExternalEmojis,
      PermissionFlagsBits.Connect,
      PermissionFlagsBits.Speak,
      PermissionFlagsBits.Stream
    ],
    description: 'Member yang aktif berinteraksi di komunitas.'
  },
  {
    name: 'Member',
    color: '#1ABC9C', // Teal
    hoist: false,
    mentionable: false,
    permissions: [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.SendMessagesInThreads,
      PermissionFlagsBits.AttachFiles,
      PermissionFlagsBits.EmbedLinks,
      PermissionFlagsBits.ReadMessageHistory,
      PermissionFlagsBits.AddReactions,
      PermissionFlagsBits.Connect,
      PermissionFlagsBits.Speak
    ],
    description: 'Anggota terverifikasi standar komunitas.'
  },
  {
    name: 'Muted',
    color: '#7F8C8D', // Muted Gray
    hoist: false,
    mentionable: false,
    permissions: [], // Tanpa permission khusus
    description: 'Role pembatasan sementara untuk member yang melanggar aturan.'
  }
];

/**
 * Dua role pilihan identitas anggota komunitas yang saling eksklusif
 * Pilihan identitas: "Male" dan "Female".
 * Kompatibel ke belakang dengan role lama "wong ireng jembuden".
 */
const CHOICE_ROLES = [
  {
    name: 'Male',
    color: '#34495E', // Charcoal
    hoist: false,
    mentionable: false,
    permissions: [],
    description: 'Pilihan role identitas anggota komunitas (Male).'
  },
  {
    name: 'Female',
    color: '#E91E63', // Soft Pink
    hoist: false,
    mentionable: false,
    permissions: [],
    description: 'Pilihan role identitas anggota komunitas (Female).'
  }
];

/**
 * Tipe Overwrite Permission untuk Channel
 */
const OVERWRITE_PRESETS = {
  // Channel Pengumuman & Aturan: Publik hanya baca, staff bisa kirim
  READ_ONLY: 'READ_ONLY',
  
  // Channel Staff: Khusus role staff (Owner, Admin, Moderator)
  STAFF_ONLY: 'STAFF_ONLY',
  
  // Channel Publik Standar: Semua member baca & kirim, Muted dibatasi
  PUBLIC_TEXT: 'PUBLIC_TEXT',

  // Channel Voice Publik: Member bisa connect & bicara, Muted dibungkam
  PUBLIC_VOICE: 'PUBLIC_VOICE',

  // Channel Voice AFK: Member bisa connect tapi tidak bisa bicara
  AFK_VOICE: 'AFK_VOICE',

  // Channel Voice Staff: Khusus staff
  STAFF_VOICE: 'STAFF_VOICE',

  // Channel Voice Statistik: Member hanya bisa melihat, tidak bisa connect/bicara
  STATS_VOICE: 'STATS_VOICE',

  // Channel Onboarding (welcome, rules, pilih-role, goodbye): @everyone bisa baca, dilarang kirim
  ONBOARDING_READ_ONLY: 'ONBOARDING_READ_ONLY',

  // Kategori & Channel Terkunci Onboarding: @everyone dilarang melihat, role Member & Staff diizinkan
  COMMUNITY_GATED: 'COMMUNITY_GATED',

  // Voice Lounge Terkunci Onboarding: @everyone dilarang melihat/connect, role Member & Staff diizinkan
  VOICE_GATED: 'VOICE_GATED'
};

/**
 * Membangun array permission overwrites berdasarkan preset dan role map
 * @param {string} preset 
 * @param {string} everyoneRoleId 
 * @param {Map<string, string>} roleMap Peta 'NamaRole' => 'RoleId'
 * @returns {Array<import('discord.js').OverwriteResolvable>}
 */
function buildChannelOverwrites(preset, everyoneRoleId, roleMap) {
  const adminRoleId = roleMap.get('Administrator');
  const modRoleId = roleMap.get('Moderator');
  const ownerRoleId = roleMap.get('Owner');
  const mutedRoleId = roleMap.get('Muted');

  const overwrites = [];

  switch (preset) {
    case OVERWRITE_PRESETS.READ_ONLY:
      // @everyone hanya bisa baca & reaksi, tidak bisa kirim pesan atau buat thread
      overwrites.push({
        id: everyoneRoleId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AddReactions
        ],
        deny: [
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.SendMessagesInThreads,
          PermissionFlagsBits.CreatePublicThreads,
          PermissionFlagsBits.CreatePrivateThreads
        ]
      });

      // Staff bisa kirim pesan
      if (adminRoleId) {
        overwrites.push({
          id: adminRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ManageMessages,
            PermissionFlagsBits.EmbedLinks,
            PermissionFlagsBits.AttachFiles
          ]
        });
      }
      if (modRoleId) {
        overwrites.push({
          id: modRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.EmbedLinks,
            PermissionFlagsBits.AttachFiles
          ]
        });
      }
      if (ownerRoleId) {
        overwrites.push({
          id: ownerRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages
          ]
        });
      }
      break;

    case OVERWRITE_PRESETS.STAFF_ONLY:
      // @everyone tidak bisa melihat channel
      overwrites.push({
        id: everyoneRoleId,
        deny: [
          PermissionFlagsBits.ViewChannel
        ]
      });

      // Staff bisa melihat dan mengelola
      if (adminRoleId) {
        overwrites.push({
          id: adminRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.ManageMessages,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.EmbedLinks
          ]
        });
      }
      if (modRoleId) {
        overwrites.push({
          id: modRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.EmbedLinks
          ]
        });
      }
      if (ownerRoleId) {
        overwrites.push({
          id: ownerRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory
          ]
        });
      }
      break;

    case OVERWRITE_PRESETS.PUBLIC_TEXT:
      // @everyone bisa baca & kirim
      overwrites.push({
        id: everyoneRoleId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.SendMessagesInThreads,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AddReactions,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.EmbedLinks
        ]
      });

      // Role Muted dibatasi untuk kirim pesan
      if (mutedRoleId) {
        overwrites.push({
          id: mutedRoleId,
          deny: [
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.SendMessagesInThreads,
            PermissionFlagsBits.CreatePublicThreads,
            PermissionFlagsBits.CreatePrivateThreads,
            PermissionFlagsBits.AddReactions
          ]
        });
      }
      break;

    case OVERWRITE_PRESETS.PUBLIC_VOICE:
      // @everyone bisa connect & bicara
      overwrites.push({
        id: everyoneRoleId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.Connect,
          PermissionFlagsBits.Speak,
          PermissionFlagsBits.Stream
        ]
      });

      // Role Muted tidak bisa bicara di voice
      if (mutedRoleId) {
        overwrites.push({
          id: mutedRoleId,
          deny: [
            PermissionFlagsBits.Speak,
            PermissionFlagsBits.Stream
          ]
        });
      }
      break;

    case OVERWRITE_PRESETS.AFK_VOICE:
      // @everyone bisa masuk tapi tidak bisa bicara
      overwrites.push({
        id: everyoneRoleId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.Connect
        ],
        deny: [
          PermissionFlagsBits.Speak,
          PermissionFlagsBits.Stream
        ]
      });
      break;

    case OVERWRITE_PRESETS.STAFF_VOICE:
      // @everyone tidak bisa melihat/masuk
      overwrites.push({
        id: everyoneRoleId,
        deny: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.Connect
        ]
      });

      if (adminRoleId) {
        overwrites.push({
          id: adminRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.Connect,
            PermissionFlagsBits.Speak,
            PermissionFlagsBits.Stream
          ]
        });
      }
      if (modRoleId) {
        overwrites.push({
          id: modRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.Connect,
            PermissionFlagsBits.Speak,
            PermissionFlagsBits.Stream
          ]
        });
      }
      break;

    case OVERWRITE_PRESETS.STATS_VOICE:
      // @everyone bisa melihat nama channel, tetapi dilarang connect atau bicara
      overwrites.push({
        id: everyoneRoleId,
        allow: [
          PermissionFlagsBits.ViewChannel
        ],
        deny: [
          PermissionFlagsBits.Connect,
          PermissionFlagsBits.Speak
        ]
      });

      // Role Administrator diberikan izin mengelola channel jika diperlukan
      if (adminRoleId) {
        overwrites.push({
          id: adminRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.ManageChannels
          ],
          deny: [
            PermissionFlagsBits.Connect
          ]
        });
      }
      break;

    case OVERWRITE_PRESETS.ONBOARDING_READ_ONLY:
      // @everyone bisa melihat channel dan riwayat pesan, tetapi DILARANG mengirim pesan
      overwrites.push({
        id: everyoneRoleId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AddReactions
        ],
        deny: [
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.SendMessagesInThreads,
          PermissionFlagsBits.CreatePublicThreads,
          PermissionFlagsBits.CreatePrivateThreads
        ]
      });

      if (adminRoleId) {
        overwrites.push({
          id: adminRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ManageMessages
          ]
        });
      }
      if (modRoleId) {
        overwrites.push({
          id: modRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages
          ]
        });
      }
      break;

    case OVERWRITE_PRESETS.COMMUNITY_GATED:
      // @everyone DILARANG melihat channel sebelum memperoleh role verifikasi Member
      overwrites.push({
        id: everyoneRoleId,
        deny: [
          PermissionFlagsBits.ViewChannel
        ]
      });

      // Role Member diizinkan melihat dan berinteraksi di channel komunitas
      const memberRoleId = roleMap.get('Member');
      if (memberRoleId) {
        overwrites.push({
          id: memberRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.SendMessagesInThreads,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AddReactions,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.EmbedLinks
          ]
        });
      }

      // Staff tetap memiliki akses
      if (adminRoleId) {
        overwrites.push({
          id: adminRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ManageMessages,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.EmbedLinks
          ]
        });
      }
      if (modRoleId) {
        overwrites.push({
          id: modRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.EmbedLinks
          ]
        });
      }

      if (mutedRoleId) {
        overwrites.push({
          id: mutedRoleId,
          deny: [
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.AddReactions
          ]
        });
      }
      break;

    case OVERWRITE_PRESETS.VOICE_GATED:
      // @everyone DILARANG melihat dan connect ke voice lounge sebelum verifikasi
      overwrites.push({
        id: everyoneRoleId,
        deny: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.Connect
        ]
      });

      // Role Member diizinkan melihat dan connect ke voice
      const vMemberRoleId = roleMap.get('Member');
      if (vMemberRoleId) {
        overwrites.push({
          id: vMemberRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.Connect,
            PermissionFlagsBits.Speak,
            PermissionFlagsBits.Stream
          ]
        });
      }

      if (adminRoleId) {
        overwrites.push({
          id: adminRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.Connect,
            PermissionFlagsBits.Speak,
            PermissionFlagsBits.Stream
          ]
        });
      }
      if (modRoleId) {
        overwrites.push({
          id: modRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.Connect,
            PermissionFlagsBits.Speak,
            PermissionFlagsBits.Stream
          ]
        });
      }

      if (mutedRoleId) {
        overwrites.push({
          id: mutedRoleId,
          deny: [
            PermissionFlagsBits.Speak,
            PermissionFlagsBits.Stream
          ]
        });
      }
      break;

    default:
      break;
  }

  return overwrites;
}

module.exports = {
  DEFAULT_ROLES,
  CHOICE_ROLES,
  OVERWRITE_PRESETS,
  buildChannelOverwrites
};
