/**
 * Discord Server Builder Bot - /help Command
 * Menampilkan direktori lengkap seluruh perintah bot dengan 11 kategori resmi,
 * badge hak akses (Semua Member, Moderator/Admin, Administrator), dan navigasi dropdown interaktif.
 */

const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ComponentType
} = require('discord.js');
const {
  AccessLevel,
  AccessLevelLabels,
  CommandCategory,
  CategoryMeta,
  COMMAND_REGISTRY,
  getAllCommandsByCategory
} = require('../utils/rbac');

const EMBED_COLOR = 0x5865F2;

/**
 * Membuat Embed Ringkasan Utama (Overview)
 * @param {import('discord.js').Guild} [guild]
 * @returns {EmbedBuilder}
 */
function createOverviewEmbed(guild) {
  const grouped = getAllCommandsByCategory();
  const totalCommands = Object.keys(COMMAND_REGISTRY).length;

  const embed = new EmbedBuilder()
    .setColor(EMBED_COLOR)
    .setTitle('📖 Buku Panduan & Direktori Perintah Bot')
    .setDescription(
      'Selamat datang di pusat bantuan **Discord Server Builder**!\n' +
      'Gunakan menu dropdown di bawah untuk menjelajahi rincian perintah, izin hak akses, parameter, dan contoh penggunaan per kategori.\n\n' +
      `📊 **Total Perintah Terdaftar:** \`${totalCommands} Perintah\`\n\n` +
      '### 🛡️ Keterangan Tingkat Hak Akses:\n' +
      `• **${AccessLevelLabels[AccessLevel.MEMBER].badge}:** ${AccessLevelLabels[AccessLevel.MEMBER].description}\n` +
      `• **${AccessLevelLabels[AccessLevel.MODERATOR].badge}:** ${AccessLevelLabels[AccessLevel.MODERATOR].description}\n` +
      `• **${AccessLevelLabels[AccessLevel.ADMIN].badge}:** ${AccessLevelLabels[AccessLevel.ADMIN].description}\n\n` +
      '---\n' +
      '### 📂 Daftar 11 Kategori Perintah:'
    );

  // Tambahkan ringkasan per kategori
  for (const [catId, meta] of Object.entries(CategoryMeta)) {
    const count = grouped[catId]?.length || 0;
    embed.addFields({
      name: `${meta.icon} ${meta.name} (\`${count} perintah\`)`,
      value: `${meta.description}`,
      inline: false
    });
  }

  // Petunjuk singkat status #bot-commands untuk Administrator
  if (guild) {
    try {
      const { getStaffCommandConfig } = require('../services/staffCommandConfig');
      const staffConfig = getStaffCommandConfig(guild.id);
      const staffChannel = staffConfig?.channelId && guild.channels?.cache ? guild.channels.cache.get(staffConfig.channelId) : null;

      if (!staffChannel) {
        embed.addFields({
          name: '💡 Tips Pengurus (Channel Khusus Command)',
          value:
            'Channel privat `#bot-commands` belum dikonfigurasi di server ini.\n' +
            'Administrator disarankan menjalankan `/bot-commands-setup` untuk membatasi eksekusi perintah staf ke channel privat.',
          inline: false
        });
      } else {
        embed.addFields({
          name: '🔒 Saluran Khusus Pengurus Aktif',
          value: `Perintah staf dan administrasi dibatasi untuk dijalankan di <#${staffChannel.id}>.`,
          inline: false
        });
      }
    } catch {}
  }

  embed.setFooter({ text: 'Pilih kategori melalui menu dropdown di bawah untuk melihat detail perintah.' });
  embed.setTimestamp();

  return embed;
}

/**
 * Membuat Embed Detail Perintah untuk Kategori Tertentu
 * @param {string} categoryId 
 * @returns {EmbedBuilder}
 */
function createCategoryEmbed(categoryId) {
  const meta = CategoryMeta[categoryId];
  if (!meta) return createOverviewEmbed();

  const grouped = getAllCommandsByCategory();
  const commands = grouped[categoryId] || [];

  const embed = new EmbedBuilder()
    .setColor(EMBED_COLOR)
    .setTitle(`${meta.icon} Kategori: ${meta.name}`)
    .setDescription(`${meta.description}\n\n*Menampilkan ${commands.length} perintah dalam kategori ini:*`);

  for (const cmd of commands) {
    const access = AccessLevelLabels[cmd.accessLevel] || AccessLevelLabels[AccessLevel.MEMBER];
    const fieldName = `/${cmd.name}`;
    const fieldValue =
      `**Akses:** ${access.badge}\n` +
      `**Deskripsi:** ${cmd.description}\n` +
      `**Penggunaan:** \`${cmd.usage || `/${cmd.name}`}\``;

    embed.addFields({
      name: fieldName,
      value: fieldValue,
      inline: false
    });
  }

  embed.setFooter({ text: 'Pilih kategori lain melalui menu dropdown di bawah • Discord Server Builder' });
  embed.setTimestamp();

  return embed;
}

/**
 * Membuat ActionRow dengan Select Menu untuk navigasi 11 kategori
 * @param {string} [currentValue='overview'] 
 * @param {boolean} [disabled=false] 
 * @returns {ActionRowBuilder<StringSelectMenuBuilder>}
 */
function createCategorySelectRow(currentValue = 'overview', disabled = false) {
  const options = [
    {
      label: '📋 Ringkasan Semua Kategori (Overview)',
      value: 'overview',
      description: 'Kembali ke halaman utama daftar kategori dan panduan bot.',
      default: currentValue === 'overview'
    }
  ];

  for (const [catId, meta] of Object.entries(CategoryMeta)) {
    options.push({
      label: `${meta.name}`,
      value: catId,
      description: meta.description.substring(0, 100),
      emoji: meta.icon,
      default: currentValue === catId
    });
  }

  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId('help_category_select')
    .setPlaceholder('📂 Pilih kategori untuk melihat daftar perintah...')
    .setDisabled(disabled)
    .addOptions(options);

  return new ActionRowBuilder().addComponents(selectMenu);
}

module.exports = {
  accessLevel: AccessLevel.MEMBER,
  category: CommandCategory.UMUM,

  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('Tampilkan daftar seluruh perintah bot dan panduan cara menggunakannya.')
    .addStringOption(option =>
      option
        .setName('kategori')
        .setDescription('Kategori perintah yang ingin dilihat langsung.')
        .setRequired(false)
        .setAutocomplete(true)
    ),

  async autocomplete(interaction) {
    const focusedValue = interaction.options.getFocused().toLowerCase();
    const choices = [
      { name: '📋 Ringkasan Semua Kategori (Overview)', value: 'overview' },
      ...Object.entries(CategoryMeta).map(([id, meta]) => ({
        name: `${meta.icon} ${meta.name}`,
        value: id,
        desc: meta.description
      }))
    ];

    const filtered = choices.filter(choice => {
      const matchName = choice.name.toLowerCase().includes(focusedValue);
      const matchVal = choice.value.toLowerCase().includes(focusedValue);
      const matchDesc = choice.desc ? choice.desc.toLowerCase().includes(focusedValue) : false;
      return matchName || matchVal || matchDesc;
    }).slice(0, 25).map(c => ({ name: c.name, value: c.value }));

    await interaction.respond(filtered);
  },

  async execute(interaction) {
    const selectedCategory = interaction.options.getString('kategori') || 'overview';

    let initialEmbed;
    if (selectedCategory !== 'overview' && CategoryMeta[selectedCategory]) {
      initialEmbed = createCategoryEmbed(selectedCategory);
    } else {
      initialEmbed = createOverviewEmbed(interaction.guild);
    }

    const initialRow = createCategorySelectRow(selectedCategory);

    const response = await interaction.reply({
      embeds: [initialEmbed],
      components: [initialRow],
      fetchReply: true
    });

    // Pasang Component Collector untuk navigasi menu dropdown selama 5 menit
    const collector = response.createMessageComponentCollector({
      componentType: ComponentType.StringSelect,
      time: 300_000
    });

    collector.on('collect', async (i) => {
      // Pastikan hanya user yang memanggil /help atau member server yang dapat mengubah tampilan
      if (i.user.id !== interaction.user.id) {
        return i.reply({
          content: 'Buka menu bantuanmu sendiri dengan mengetik `/help`.',
          ephemeral: true
        });
      }

      const picked = i.values[0];
      const newEmbed = picked === 'overview'
        ? createOverviewEmbed(interaction.guild)
        : createCategoryEmbed(picked);

      const newRow = createCategorySelectRow(picked);

      await i.update({
        embeds: [newEmbed],
        components: [newRow]
      });
    });

    collector.on('end', async () => {
      try {
        const disabledRow = createCategorySelectRow('overview', true);
        await interaction.editReply({
          components: [disabledRow]
        });
      } catch {}
    });
  },

  // Export helpers untuk pengujian unit
  createOverviewEmbed,
  createCategoryEmbed,
  createCategorySelectRow
};
