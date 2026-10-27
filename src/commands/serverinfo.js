/**
 * Discord Server Builder Bot - /serverinfo Command
 * Menampilkan ringkasan informasi dan statistik server Discord.
 */

const { SlashCommandBuilder, EmbedBuilder, ChannelType } = require('discord.js');

const EMBED_COLOR = 0x5865F2;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('serverinfo')
    .setDescription('Tampilkan informasi lengkap dan statistik server ini.'),

  async execute(interaction) {
    const { guild } = interaction;

    // Fetch owner info jika belum tercache
    let ownerTag = 'Tidak diketahui';
    try {
      const owner = await guild.fetchOwner();
      ownerTag = `${owner.user.tag} (\`${owner.id}\`)`;
    } catch (e) {
      ownerTag = `ID: \`${guild.ownerId}\``;
    }

    const channels = guild.channels.cache;
    const categoriesCount = channels.filter(c => c.type === ChannelType.GuildCategory).size;
    const textChannelsCount = channels.filter(c => c.type === ChannelType.GuildText).size;
    const voiceChannelsCount = channels.filter(c => c.type === ChannelType.GuildVoice).size;
    const totalChannels = channels.size;

    const rolesCount = guild.roles.cache.size;
    const memberCount = guild.memberCount;
    const createdAt = `<t:${Math.floor(guild.createdTimestamp / 1000)}:R>`;

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle(`🏰 Informasi Server: ${guild.name}`)
      .setThumbnail(guild.iconURL({ dynamic: true, size: 256 }) || null)
      .addFields(
        { name: '👑 Pemilik Server', value: ownerTag, inline: true },
        { name: '🆔 Server ID', value: `\`${guild.id}\``, inline: true },
        { name: '📅 Dibuat Pada', value: createdAt, inline: true },
        { name: '👥 Jumlah Anggota', value: `**${memberCount}** member`, inline: true },
        { name: '🎭 Jumlah Role', value: `**${rolesCount}** role (Maks: 250)`, inline: true },
        { name: '🚀 Server Boost', value: `Level **${guild.premiumTier}** (${guild.premiumSubscriptionCount || 0} boost)`, inline: true },
        {
          name: `📁 Channel (${totalChannels} / Maks 500)`,
          value: `• Kategori: **${categoriesCount}**\n• Teks: **${textChannelsCount}**\n• Suara: **${voiceChannelsCount}**`,
          inline: false
        }
      )
      .setFooter({ text: 'Discord Server Builder Bot' })
      .setTimestamp();

    await interaction.reply({ embeds: [embed] });
  }
};
