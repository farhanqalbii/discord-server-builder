/**
 * Discord Server Builder Bot - /build-preview Command
 * Menampilkan ringkasan struktur template tanpa membuat perubahan apa pun di server.
 */

const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  ComponentType
} = require('discord.js');

const { TEMPLATES, getTemplate, getTemplateStats } = require('../builders/templates');
const { findRoleMatch } = require('../builders/matchingUtils');

const EMBED_COLOR = 0x5865F2;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('build-preview')
    .setDescription('Lihat pratinjau struktur kategori, channel, dan role dari suatu template tanpa mengubah server.')
    .addStringOption(option =>
      option.setName('template')
        .setDescription('Pilih template yang ingin dilihat')
        .setRequired(false)
        .addChoices(
          { name: 'Community', value: 'community' },
          { name: 'Gaming', value: 'gaming' },
          { name: 'Developer', value: 'developer' },
          { name: 'Student', value: 'student' },
          { name: 'Creative', value: 'creative' },
          { name: 'Friends', value: 'friends' },
          { name: 'Custom', value: 'custom' }
        )
    ),

  async execute(interaction) {
    const templateChoice = interaction.options.getString('template');

    if (templateChoice) {
      const template = getTemplate(templateChoice);
      const embed = createPreviewEmbed(template, interaction.guild);
      return interaction.reply({ embeds: [embed] });
    }

    // Jika tidak memilih via option, tampilkan select menu
    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId('preview_template_select')
      .setPlaceholder('Pilih template yang ingin dipratinjau...')
      .addOptions(
        Object.values(TEMPLATES).map(tmpl =>
          new StringSelectMenuOptionBuilder()
            .setLabel(`${tmpl.emoji} ${tmpl.name}`)
            .setValue(tmpl.id)
            .setDescription(tmpl.description.substring(0, 95))
        )
      );

    const row = new ActionRowBuilder().addComponents(selectMenu);

    const initialEmbed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle('👀 Pratinjau Template Server')
      .setDescription('Pilih salah satu template dari menu di bawah untuk melihat rincian kategori, channel, dan role.')
      .setFooter({ text: 'Tidak ada perubahan apa pun yang dibuat di server saat pratinjau' });

    const response = await interaction.reply({
      embeds: [initialEmbed],
      components: [row]
    });

    try {
      const selectInteraction = await response.awaitMessageComponent({
        componentType: ComponentType.StringSelect,
        filter: i => i.user.id === interaction.user.id,
        time: 60000
      });

      const selected = getTemplate(selectInteraction.values[0]);
      const previewEmbed = createPreviewEmbed(selected, selectInteraction.guild);

      await selectInteraction.update({
        embeds: [previewEmbed],
        components: []
      });
    } catch (e) {
      // Timeout
    }
  }
};

function createPreviewEmbed(template, guild = null) {
  const stats = getTemplateStats(template);

  // Deteksi rencana migrasi role identitas (misal: "wong ireng jembuden" -> "Male")
  let roleMigrationNotice = '';
  if (template.id === 'friends' && guild && guild.roles && guild.roles.cache) {
    const legacyRoleMatch = findRoleMatch(guild.roles.cache, { name: 'Male' });
    if (legacyRoleMatch.match && (legacyRoleMatch.isLegacyAlias || legacyRoleMatch.match.name.toLowerCase() === 'wong ireng jembuden')) {
      const oldRole = legacyRoleMatch.match;
      roleMigrationNotice =
        `🔄 **Rencana Migrasi Role Identitas:**\n` +
        `• Role existing **@${oldRole.name}** (\`${oldRole.id}\`) akan digunakan kembali.\n` +
        `• Nama role tersebut akan diubah menjadi **@Male**.\n` +
        `• ID role dan seluruh keanggotaan existing akan dipertahankan.\n` +
        `• **Tidak akan dibuat role Male duplikat.**\n\n`;
    }
  }

  let structurePreview = '';
  for (const cat of template.categories) {
    structurePreview += `**${cat.name}**\n`;
    if (cat.channels && cat.channels.length > 0) {
      structurePreview += cat.channels.map(ch => {
        const icon = ch.type === 2 ? '🔊' : '#';
        const display = ch.displayName || ch.name;
        const dynamicTag = ch.isStat ? ' *(Dinamis)*' : '';
        return `└─ ${icon} \`${display}\`${dynamicTag}`;
      }).join('\n') + '\n\n';
    }
  }

  return new EmbedBuilder()
    .setColor(EMBED_COLOR)
    .setTitle(`📋 Pratinjau Struktur: ${template.emoji} ${template.name}`)
    .setDescription(
      `${template.description}\n\n` +
      roleMigrationNotice +
      `**Ringkasan Spesifikasi:**\n` +
      `• Kategori: **${stats.categoriesCount}**\n` +
      `• Channel: **${stats.channelsCount}** (Total channel & kategori: **${stats.totalChannels}**)\n` +
      `• Role: **${stats.rolesCount}**\n\n` +
      `**Daftar Role:**\n` +
      template.roles.map(r => `• **@${r.name}** - ${r.description || 'Role standar'}`).join('\n') +
      `\n\n**Struktur Kategori & Channel:**\n${structurePreview}`
    )
    .setFooter({ text: 'Jalankan /setup untuk mulai membangun struktur ini di server kamu' })
    .setTimestamp();
}

module.exports.createPreviewEmbed = createPreviewEmbed;
