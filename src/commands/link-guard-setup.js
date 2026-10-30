/**
 * Discord Server Builder Bot - /link-guard-setup Command
 * Mengatur sistem perlindungan tautan berbahaya (Link Guard), status proteksi,
 * serta pengelolaan blocklist dan allowlist domain oleh Administrator.
 */

const {
  SlashCommandBuilder,
  EmbedBuilder,
  PermissionFlagsBits,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  GatewayIntentBits
} = require('discord.js');
const { AccessLevel, CommandCategory } = require('../utils/rbac');
const {
  getGuildLinkGuardConfig,
  saveGuildLinkGuardConfig,
  normalizeDomain,
  isValidDomain
} = require('../services/linkGuardService');
const { logStaffActivity, SUCCESS_COLOR, WARNING_COLOR, DANGER_COLOR } = require('../services/modLogService');
const logger = require('../utils/logger');

const EMBED_COLOR = 0x5865F2;

module.exports = {
  accessLevel: AccessLevel.ADMIN,
  category: CommandCategory.MODERATION,

  data: new SlashCommandBuilder()
    .setName('link-guard-setup')
    .setDescription('Kelola sistem perlindungan tautan berbahaya dan daftar domain terblokir.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    // 1. Subcommand: status
    .addSubcommand(sub =>
      sub
        .setName('status')
        .setDescription('Tampilkan status proteksi Link Guard dan ringkasan konfigurasi saat ini.')
    )
    // 2. Subcommand: enable
    .addSubcommand(sub =>
      sub
        .setName('enable')
        .setDescription('Aktifkan sistem perlindungan tautan berbahaya.')
    )
    // 3. Subcommand: disable
    .addSubcommand(sub =>
      sub
        .setName('disable')
        .setDescription('Nonaktifkan sistem perlindungan tautan berbahaya dengan konfirmasi.')
    )
    // 4. Subcommand: add-domain
    .addSubcommand(sub =>
      sub
        .setName('add-domain')
        .setDescription('Tambahkan domain berbahaya ke dalam daftar blokir (CONFIRMED MALICIOUS).')
        .addStringOption(opt =>
          opt
            .setName('domain')
            .setDescription('Nama domain yang diblokir (contoh: evil-phishing.com)')
            .setRequired(true)
        )
    )
    // 5. Subcommand: remove-domain
    .addSubcommand(sub =>
      sub
        .setName('remove-domain')
        .setDescription('Hapus domain dari daftar blokir.')
        .addStringOption(opt =>
          opt
            .setName('domain')
            .setDescription('Nama domain yang akan dihapus dari blocklist')
            .setRequired(true)
        )
    )
    // 6. Subcommand: list-domains
    .addSubcommand(sub =>
      sub
        .setName('list-domains')
        .setDescription('Tampilkan seluruh domain yang ada di dalam blocklist.')
    )
    // 7. Subcommand: allow-domain
    .addSubcommand(sub =>
      sub
        .setName('allow-domain')
        .setDescription('Tambahkan domain ke daftar domain yang diizinkan (allowlist).')
        .addStringOption(opt =>
          opt
            .setName('domain')
            .setDescription('Nama domain yang diizinkan (contoh: intranet-kampus.ac.id)')
            .setRequired(true)
        )
    ),

  async execute(interaction) {
    const { guild, member, user } = interaction;
    if (!guild) {
      return interaction.reply({
        content: '❌ Perintah `/link-guard-setup` hanya dapat dijalankan di dalam server Discord.',
        ephemeral: true
      });
    }

    const subcommand = interaction.options.getSubcommand();
    const config = getGuildLinkGuardConfig(guild.id);

    // ==========================================
    // 1. SUBCOMMAND: status
    // ==========================================
    if (subcommand === 'status') {
      const blocklistCount = config.blocklist.length;
      const allowlistCount = config.allowlist.length;
      const statusText = config.enabled ? '🟢 AKTIF' : '🔴 NONAKTIF';

      const isRequestedInClient = Boolean(
        interaction.client?.options?.intents?.has?.(GatewayIntentBits.MessageContent)
      );
      const clientIntentText = isRequestedInClient
        ? '🟢 Diminta oleh Client (`GatewayIntentBits.MessageContent`)'
        : '🔴 Tidak Diminta oleh Client (`GatewayIntentBits.MessageContent` belum terdaftar)';

      const portalVerificationText =
        'ℹ️ **Verifikasi Privileged Intent di Developer Portal:**\n' +
        'Pemeriksaan bot hanya memvalidasi bahwa intent diminta pada konfigurasi client Discord. ' +
        'Status aktif toggle "Message Content Intent" di Discord Developer Portal **tidak dapat dideteksi secara otomatis melalui API client** ' +
        'dan **harus diverifikasi secara manual** pada menu: `Discord Developer Portal > Applications > [Bot] > Bot > Privileged Gateway Intents`.';

      let blocklistSummary = '*Belum ada domain yang diblokir.*';
      if (blocklistCount > 0) {
        const previewList = config.blocklist.slice(0, 5).map(d => `• \`${d}\``).join('\n');
        blocklistSummary = `${previewList}${blocklistCount > 5 ? `\n*...dan ${blocklistCount - 5} domain lainnya.*` : ''}`;
      }

      const embed = new EmbedBuilder()
        .setColor(config.enabled ? SUCCESS_COLOR : WARNING_COLOR)
        .setTitle(`🛡️ Status Link Guard — ${guild.name}`)
        .setDescription(
          `Status Proteksi: **${statusText}**\n\n` +
          'Sistem ini memantau pesan anggota dan secara otomatis menghapus pesan serta mengeluarkan (**kick**) ' +
          'anggota yang mengirim tautan dari domain terbukti berbahaya (**CONFIRMED MALICIOUS**).\n\n' +
          '📋 **Ringkasan Konfigurasi:**\n' +
          `• **Client Message Intent:** ${clientIntentText}\n` +
          `• **Total Domain Terblokir:** \`${blocklistCount} domain\`\n` +
          `• **Total Domain Diizinkan:** \`${allowlistCount} domain\`\n` +
          `• **Tindakan Malicious:** \`${config.actionOnMalicious}\` (Hapus pesan & Auto-Kick)\n` +
          `• **Tindakan Suspicious:** \`${config.actionOnSuspicious}\` (Hapus pesan & Peringatan)\n` +
          `• **Role Dikecualikan:** ${config.exemptRoleIds.length > 0 ? config.exemptRoleIds.map(r => `<@&${r}>`).join(', ') : '*Tidak ada (Admin/Owner otomatis kebal)*'}\n\n` +
          `${portalVerificationText}\n\n` +
          (!isRequestedInClient
            ? '⚠️ **Perhatian:** Opsi client bot saat ini belum menyertakan `GatewayIntentBits.MessageContent`. Pastikan intent ini disertakan agar bot dapat menerima isi pesan teks anggota.\n\n'
            : '') +
          '🚫 **Contoh Domain Terblokir:**\n' +
          `${blocklistSummary}\n\n` +
          (blocklistCount === 0 && config.enabled
            ? '⚠️ *Catatan: Auto-kick berdasarkan blocklist belum memiliki target domain yang dikonfigurasi. Gunakan `/link-guard-setup add-domain` untuk mendaftarkan domain berbahaya.*'
            : '')
        )
        .setFooter({ text: 'Link Guard Protection • Discord Server Builder' })
        .setTimestamp();

      return interaction.reply({ embeds: [embed], ephemeral: true });
    }

    // ==========================================
    // 2. SUBCOMMAND: enable
    // ==========================================
    if (subcommand === 'enable') {
      if (config.enabled) {
        return interaction.reply({
          content: 'ℹ️ Sistem proteksi Link Guard sudah dalam keadaan aktif.',
          ephemeral: true
        });
      }

      config.enabled = true;
      saveGuildLinkGuardConfig(guild.id, config);

      await logStaffActivity(guild, {
        executor: user,
        action: '🛡️ Mengaktifkan Link Guard',
        description: 'Sistem perlindungan tautan berbahaya diaktifkan oleh administrator.',
        color: SUCCESS_COLOR
      }).catch(() => {});

      const embed = new EmbedBuilder()
        .setColor(SUCCESS_COLOR)
        .setTitle('✅ Proteksi Link Guard Berhasil Diaktifkan')
        .setDescription(
          'Sistem keamanan tautan sekarang aktif memantau pesan anggota di server ini.\n\n' +
          `• **Domain Terblokir:** \`${config.blocklist.length} domain\`\n` +
          '• **Pesan Malicious:** Otomatis dihapus dan pelaku di-kick.\n' +
          '• **Pesan Suspicious:** Otomatis dihapus dan diberi peringatan (tanpa kick).\n\n' +
          '⚠️ *Pastikan bot memiliki izin **Manage Messages** dan **Kick Members** agar penegakan keamanan dapat berjalan lancar.*'
        )
        .setTimestamp();

      return interaction.reply({ embeds: [embed], ephemeral: true });
    }

    // ==========================================
    // 3. SUBCOMMAND: disable
    // ==========================================
    if (subcommand === 'disable') {
      if (!config.enabled) {
        return interaction.reply({
          content: 'ℹ️ Sistem proteksi Link Guard saat ini sudah dalam keadaan nonaktif.',
          ephemeral: true
        });
      }

      const confirmBtn = new ButtonBuilder()
        .setCustomId('confirm_linkguard_disable')
        .setLabel('⚠️ Ya, Nonaktifkan Proteksi')
        .setStyle(ButtonStyle.Danger);

      const cancelBtn = new ButtonBuilder()
        .setCustomId('cancel_linkguard_disable')
        .setLabel('❌ Batalkan')
        .setStyle(ButtonStyle.Secondary);

      const row = new ActionRowBuilder().addComponents(confirmBtn, cancelBtn);

      const confirmEmbed = new EmbedBuilder()
        .setColor(WARNING_COLOR)
        .setTitle('⚠️ Konfirmasi Penonaktifan Link Guard')
        .setDescription(
          'Apakah kamu yakin ingin menonaktifkan sistem perlindungan tautan berbahaya?\n\n' +
          'Jika dinonaktifkan, bot **tidak akan** menghapus pesan link berbahaya atau melakukan auto-kick terhadap anggota yang menyebarkan link phishing/malware.\n\n' +
          '*Tekan tombol di bawah untuk mengonfirmasi tindakan ini.*'
        );

      const reply = await interaction.reply({
        embeds: [confirmEmbed],
        components: [row],
        ephemeral: true,
        fetchReply: true
      });

      try {
        const btnInteraction = await reply.awaitMessageComponent({
          componentType: ComponentType.Button,
          filter: i => i.user.id === user.id,
          time: 30000
        });

        if (btnInteraction.customId === 'confirm_linkguard_disable') {
          config.enabled = false;
          saveGuildLinkGuardConfig(guild.id, config);

          await logStaffActivity(guild, {
            executor: user,
            action: '⚠️ Menonaktifkan Link Guard',
            description: 'Sistem perlindungan tautan berbahaya dinonaktifkan oleh administrator.',
            color: WARNING_COLOR
          }).catch(() => {});

          return btnInteraction.update({
            embeds: [
              new EmbedBuilder()
                .setColor(DANGER_COLOR)
                .setTitle('🔴 Proteksi Link Guard Dinonaktifkan')
                .setDescription('Sistem perlindungan tautan berbahaya telah dimatikan. Anggota tidak akan dimoderasi secara otomatis untuk tautan yang dikirim.')
            ],
            components: []
          });
        } else {
          return btnInteraction.update({
            content: '✅ Penonaktifan Link Guard dibatalkan.',
            embeds: [],
            components: []
          });
        }
      } catch {
        return interaction.editReply({
          content: '⏱️ Waktu konfirmasi habis. Konfigurasi Link Guard tidak diubah.',
          embeds: [],
          components: []
        });
      }
    }

    // ==========================================
    // 4. SUBCOMMAND: add-domain
    // ==========================================
    if (subcommand === 'add-domain') {
      const rawDomain = interaction.options.getString('domain');
      const cleanDomain = normalizeDomain(rawDomain);

      if (!isValidDomain(cleanDomain)) {
        return interaction.reply({
          content: '❌ Format domain tidak valid. Masukkan nama domain yang benar tanpa spasi atau protokol (contoh: `phishing-site.xyz` atau `malicious.ru`).',
          ephemeral: true
        });
      }

      if (config.blocklist.includes(cleanDomain)) {
        return interaction.reply({
          content: `ℹ️ Domain \`${cleanDomain}\` sudah ada di dalam daftar blokir.`,
          ephemeral: true
        });
      }

      const confirmBtn = new ButtonBuilder()
        .setCustomId('confirm_linkguard_add')
        .setLabel('🚫 Ya, Tambahkan ke Blocklist')
        .setStyle(ButtonStyle.Danger);

      const cancelBtn = new ButtonBuilder()
        .setCustomId('cancel_linkguard_add')
        .setLabel('❌ Batalkan')
        .setStyle(ButtonStyle.Secondary);

      const row = new ActionRowBuilder().addComponents(confirmBtn, cancelBtn);

      const confirmEmbed = new EmbedBuilder()
        .setColor(WARNING_COLOR)
        .setTitle('⚠️ Konfirmasi Penambahan Domain ke Blocklist')
        .setDescription(
          `Apakah kamu yakin ingin memasukkan domain **\`${cleanDomain}\`** (termasuk seluruh subdomainnya seperti \`*.${cleanDomain}\`) ke dalam daftar blokir (**CONFIRMED MALICIOUS**)?\n\n` +
          '🚨 **Konsekuensi Keamanan:**\n' +
          'Setiap anggota biasa yang mengirimkan tautan dari domain ini akan langsung **dihapus pesannya dan dikeluarkan (kick)** secara otomatis jika proteksi aktif.\n\n' +
          '*Tekan tombol di bawah untuk mengonfirmasi penambahan domain ini.*'
        );

      const reply = await interaction.reply({
        embeds: [confirmEmbed],
        components: [row],
        ephemeral: true,
        fetchReply: true
      });

      try {
        const btnInteraction = await reply.awaitMessageComponent({
          componentType: ComponentType.Button,
          filter: i => i.user.id === user.id,
          time: 30000
        });

        if (btnInteraction.customId === 'confirm_linkguard_add') {
          // Hapus dari allowlist jika sebelumnya terdaftar di allowlist
          config.allowlist = config.allowlist.filter(d => d !== cleanDomain);
          config.blocklist.push(cleanDomain);
          saveGuildLinkGuardConfig(guild.id, config);

          await logStaffActivity(guild, {
            executor: user,
            action: '🚫 Menambahkan Domain ke Blocklist',
            description: `Domain \`${cleanDomain}\` ditambahkan ke blocklist Link Guard.`,
            fields: [{ name: '🌐 Domain Terblokir', value: `\`${cleanDomain}\``, inline: true }]
          }).catch(() => {});

          const embed = new EmbedBuilder()
            .setColor(SUCCESS_COLOR)
            .setTitle('✅ Domain Berhasil Ditambahkan ke Blocklist')
            .setDescription(
              `Domain **\`${cleanDomain}\`** (beserta seluruh subdomainnya seperti \`*.${cleanDomain}\`) telah dimasukkan ke daftar blokir (**CONFIRMED MALICIOUS**).\n\n` +
              'Anggota yang mengirim tautan dari domain ini akan langsung dihapus pesannya dan dikeluarkan (**kick**) secara otomatis jika proteksi aktif.\n\n' +
              `• Total domain terblokir saat ini: \`${config.blocklist.length}\``
            )
            .setTimestamp();

          return btnInteraction.update({ embeds: [embed], components: [] });
        } else {
          return btnInteraction.update({
            content: `✅ Penambahan domain \`${cleanDomain}\` ke blocklist dibatalkan.`,
            embeds: [],
            components: []
          });
        }
      } catch {
        return interaction.editReply({
          content: '⏱️ Waktu konfirmasi habis. Domain tidak ditambahkan ke blocklist.',
          embeds: [],
          components: []
        });
      }
    }

    // ==========================================
    // 5. SUBCOMMAND: remove-domain
    // ==========================================
    if (subcommand === 'remove-domain') {
      const rawDomain = interaction.options.getString('domain');
      const cleanDomain = normalizeDomain(rawDomain);

      if (!config.blocklist.includes(cleanDomain)) {
        return interaction.reply({
          content: `❌ Domain \`${cleanDomain}\` tidak ditemukan di dalam daftar blokir server ini.`,
          ephemeral: true
        });
      }

      const confirmBtn = new ButtonBuilder()
        .setCustomId('confirm_linkguard_remove')
        .setLabel('🗑️ Ya, Hapus dari Blocklist')
        .setStyle(ButtonStyle.Danger);

      const cancelBtn = new ButtonBuilder()
        .setCustomId('cancel_linkguard_remove')
        .setLabel('❌ Batalkan')
        .setStyle(ButtonStyle.Secondary);

      const row = new ActionRowBuilder().addComponents(confirmBtn, cancelBtn);

      const confirmEmbed = new EmbedBuilder()
        .setColor(WARNING_COLOR)
        .setTitle('⚠️ Konfirmasi Penghapusan Domain dari Blocklist')
        .setDescription(
          `Apakah kamu yakin ingin menghapus domain **\`${cleanDomain}\`** dari daftar blokir?\n\n` +
          '⚠️ **Perhatian:**\n' +
          'Tautan dari domain ini tidak lagi dianggap sebagai CONFIRMED MALICIOUS dan tidak akan memicu auto-kick.\n\n' +
          '*Tekan tombol di bawah untuk mengonfirmasi tindakan ini.*'
        );

      const reply = await interaction.reply({
        embeds: [confirmEmbed],
        components: [row],
        ephemeral: true,
        fetchReply: true
      });

      try {
        const btnInteraction = await reply.awaitMessageComponent({
          componentType: ComponentType.Button,
          filter: i => i.user.id === user.id,
          time: 30000
        });

        if (btnInteraction.customId === 'confirm_linkguard_remove') {
          config.blocklist = config.blocklist.filter(d => d !== cleanDomain);
          saveGuildLinkGuardConfig(guild.id, config);

          await logStaffActivity(guild, {
            executor: user,
            action: '🗑️ Menghapus Domain dari Blocklist',
            description: `Domain \`${cleanDomain}\` dihapus dari blocklist Link Guard.`,
            color: WARNING_COLOR
          }).catch(() => {});

          const embed = new EmbedBuilder()
            .setColor(SUCCESS_COLOR)
            .setTitle('✅ Domain Berhasil Dihapus dari Blocklist')
            .setDescription(
              `Domain **\`${cleanDomain}\`** telah dihapus dari daftar blokir.\n\n` +
              `• Total domain terblokir saat ini: \`${config.blocklist.length}\``
            )
            .setTimestamp();

          return btnInteraction.update({ embeds: [embed], components: [] });
        } else {
          return btnInteraction.update({
            content: `✅ Penghapusan domain \`${cleanDomain}\` dibatalkan.`,
            embeds: [],
            components: []
          });
        }
      } catch {
        return interaction.editReply({
          content: '⏱️ Waktu konfirmasi habis. Konfigurasi blocklist tidak diubah.',
          embeds: [],
          components: []
        });
      }
    }

    // ==========================================
    // 6. SUBCOMMAND: list-domains
    // ==========================================
    if (subcommand === 'list-domains') {
      if (config.blocklist.length === 0) {
        return interaction.reply({
          embeds: [
            new EmbedBuilder()
              .setColor(WARNING_COLOR)
              .setTitle('📋 Daftar Domain Terblokir (Blocklist)')
              .setDescription(
                'Belum ada domain yang terdaftar dalam blocklist server ini.\n\n' +
                'Gunakan `/link-guard-setup add-domain domain:<nama>` untuk mendaftarkan domain phishing atau berbahaya.'
              )
          ],
          ephemeral: true
        });
      }

      const domainList = config.blocklist.map((d, i) => `${i + 1}. \`${d}\``).join('\n');
      const embed = new EmbedBuilder()
        .setColor(EMBED_COLOR)
        .setTitle(`📋 Daftar Domain Terblokir (${config.blocklist.length} Domain)`)
        .setDescription(
          'Seluruh domain berikut dan subdomainnya dikategorikan sebagai **CONFIRMED MALICIOUS**:\n\n' +
          `${domainList.slice(0, 3900)}\n\n` +
          '*Gunakan `/link-guard-setup remove-domain` jika ingin menghapus domain.*'
        )
        .setTimestamp();

      return interaction.reply({ embeds: [embed], ephemeral: true });
    }

    // ==========================================
    // 7. SUBCOMMAND: allow-domain
    // ==========================================
    if (subcommand === 'allow-domain') {
      const rawDomain = interaction.options.getString('domain');
      const cleanDomain = normalizeDomain(rawDomain);

      if (!isValidDomain(cleanDomain)) {
        return interaction.reply({
          content: '❌ Format domain tidak valid. Masukkan nama domain yang benar (contoh: `intranet-kampus.ac.id`).',
          ephemeral: true
        });
      }

      // Hapus dari blocklist jika ada
      config.blocklist = config.blocklist.filter(d => d !== cleanDomain);
      if (!config.allowlist.includes(cleanDomain)) {
        config.allowlist.push(cleanDomain);
      }
      saveGuildLinkGuardConfig(guild.id, config);

      const embed = new EmbedBuilder()
        .setColor(SUCCESS_COLOR)
        .setTitle('✅ Domain Berhasil Ditambahkan ke Allowlist')
        .setDescription(
          `Domain **\`${cleanDomain}\`** berhasil ditambahkan ke daftar yang diizinkan (**allowlist**).\n` +
          'Tautan dari domain ini tidak akan dianggap mencurigakan.'
        )
        .setTimestamp();

      return interaction.reply({ embeds: [embed], ephemeral: true });
    }
  }
};
