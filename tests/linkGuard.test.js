/**
 * Unit Tests - Link Guard Service & Dangerous Link Protection
 * Menguji klasifikasi URL (CONFIRMED MALICIOUS, SUSPICIOUS, SAFE),
 * aturan matching domain & subdomain, sanitasi log, pengecualian bot/admin/role,
 * auto-kick hanya untuk confirmed malicious, dan integrasi event messageCreate.
 */

const { describe, it, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { PermissionFlagsBits } = require('discord.js');

const {
  LinkThreatLevel,
  normalizeDomain,
  matchesDomainPattern,
  extractUrlsFromContent,
  sanitizeUrlForLog,
  classifyLink,
  evaluateMessageContent,
  isMemberExempt,
  getGuildLinkGuardConfig,
  saveGuildLinkGuardConfig,
  handleMessageCreate,
  isValidDomain
} = require('../src/services/linkGuardService');

describe('Link Guard Protection Tests', () => {
  const testGuildId = 'test-guild-linkguard-123';

  beforeEach(() => {
    saveGuildLinkGuardConfig(testGuildId, {
      enabled: true,
      blocklist: ['malicious-phish.com', 'badware.ru'],
      allowlist: ['allowed-domain.org'],
      exemptRoleIds: ['role-staff-123'],
      exemptChannelIds: ['channel-sandbox-456'],
      actionOnMalicious: 'delete_and_kick',
      actionOnSuspicious: 'delete_and_warn'
    });
  });

  after(() => {
    saveGuildLinkGuardConfig(testGuildId, {
      enabled: false,
      blocklist: [],
      allowlist: [],
      exemptRoleIds: [],
      exemptChannelIds: []
    });
  });

  describe('A. Domain Matching & Normalization', () => {
    it('1. Domain exact match yang diblokir terdeteksi', () => {
      assert.equal(matchesDomainPattern('malicious-phish.com', 'malicious-phish.com'), true);
      assert.equal(matchesDomainPattern('https://malicious-phish.com/login', 'malicious-phish.com'), true);
    });

    it('2. Subdomain dari domain terblokir ikut terdeteksi', () => {
      assert.equal(matchesDomainPattern('login.malicious-phish.com', 'malicious-phish.com'), true);
      assert.equal(matchesDomainPattern('auth.sub.malicious-phish.com', 'malicious-phish.com'), true);
    });

    it('3. Domain yang hanya memiliki suffix serupa tidak salah terblokir', () => {
      assert.equal(matchesDomainPattern('notmalicious-phish.com', 'malicious-phish.com'), false);
      assert.equal(matchesDomainPattern('malicious-phish.com.evil.test', 'malicious-phish.com'), false);
      assert.equal(matchesDomainPattern('fake-malicious-phish.com', 'malicious-phish.com'), false);
      assert.equal(matchesDomainPattern('evil.com.example.org', 'evil.com'), false);
    });

    it('3b. isValidDomain memvalidasi domain dengan benar dan menolak input berbahaya/salah', () => {
      assert.equal(isValidDomain('evil.com'), true);
      assert.equal(isValidDomain('sub.domain.co.id'), true);
      assert.equal(isValidDomain('https://malicious.ru/login'), true);
      assert.equal(isValidDomain('invalid domain.com'), false);
      assert.equal(isValidDomain('bad'), false);
      assert.equal(isValidDomain('evil.com:8080'), true);
    });
  });

  describe('B. URL Extraction & Link Parsing', () => {
    it('4. Link Markdown memeriksa URL tujuan yang sebenarnya, bukan teks tampilan', () => {
      const markdownMsg = 'Silakan verifikasi akun di [https://discord.com](https://malicious-phish.com/steal)';
      const urls = extractUrlsFromContent(markdownMsg);
      assert.equal(urls.length, 1);
      assert.equal(urls[0].destinationUrl, 'https://malicious-phish.com/steal');
      assert.equal(urls[0].linkText, 'https://discord.com');
    });

    it('5. URL dengan karakter berbahaya atau format aneh ditangani secara aman', () => {
      const weirdUrl = 'https://example.com/path;rm -rf /?query=`whoami`';
      const sanitized = sanitizeUrlForLog(weirdUrl);
      assert.ok(!sanitized.includes('query='));
      assert.ok(sanitized.includes('example.com'));
    });
  });

  describe('C. Threat Classification (Malicious, Suspicious, Safe)', () => {
    const config = {
      blocklist: ['phishing.net', 'nitro-scam.xyz'],
      allowlist: ['trusted-intranet.com']
    };

    it('6. Link domain normal YouTube tidak menyebabkan ancaman (SAFE)', () => {
      const res = classifyLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ', config);
      assert.equal(res.level, LinkThreatLevel.SAFE);
    });

    it('7. Link normal GitHub tidak menyebabkan ancaman (SAFE)', () => {
      const res = classifyLink('https://github.com/nodejs/node', config);
      assert.equal(res.level, LinkThreatLevel.SAFE);
    });

    it('8. Link normal Discord tidak menyebabkan ancaman (SAFE)', () => {
      const res = classifyLink('https://discord.gg/developers', config);
      assert.equal(res.level, LinkThreatLevel.SAFE);
    });

    it('9. Domain dalam allowlist diproses sebagai SAFE', () => {
      const res = classifyLink('https://sub.trusted-intranet.com/docs', config);
      assert.equal(res.level, LinkThreatLevel.SAFE);
    });

    it('10. Domain yang terdaftar di blocklist diklasifikasikan sebagai CONFIRMED_MALICIOUS', () => {
      const res1 = classifyLink('https://phishing.net/login', config);
      assert.equal(res1.level, LinkThreatLevel.CONFIRMED_MALICIOUS);

      const res2 = classifyLink('https://claim.nitro-scam.xyz/free', config);
      assert.equal(res2.level, LinkThreatLevel.CONFIRMED_MALICIOUS);
    });

    it('10b. Domain exact yang masuk blocklist tidak dapat dilewati dengan allowlist (precedence)', () => {
      const conflictConfig = {
        blocklist: ['blocked-site.com'],
        allowlist: ['blocked-site.com', 'sub.blocked-site.com']
      };
      const res = classifyLink('https://blocked-site.com/home', conflictConfig);
      assert.equal(res.level, LinkThreatLevel.CONFIRMED_MALICIOUS);

      const resSub = classifyLink('https://sub.blocked-site.com/home', conflictConfig);
      assert.equal(resSub.level, LinkThreatLevel.CONFIRMED_MALICIOUS);
    });

    it('11. URL menggunakan IP address langsung dikategorikan SUSPICIOUS', () => {
      const res = classifyLink('http://192.168.1.100/admin', config);
      assert.equal(res.level, LinkThreatLevel.SUSPICIOUS);
      assert.ok(res.reason.includes('alamat IP langsung'));
    });

    it('12. URL punycode (xn--) dikategorikan SUSPICIOUS', () => {
      const res = classifyLink('https://xn--e1afmkfd.xn--p1ai/phish', config);
      assert.equal(res.level, LinkThreatLevel.SUSPICIOUS);
      assert.ok(res.reason.includes('punycode'));
    });

    it('13. URL dengan user-info menyesatkan dikategorikan SUSPICIOUS', () => {
      const res = classifyLink('https://discord.com:password@phishing-target.biz/login', config);
      assert.equal(res.level, LinkThreatLevel.SUSPICIOUS);
      assert.ok(res.reason.includes('kredensial/user-info'));
    });
  });

  describe('D. Exemption & Permissions Logic', () => {
    it('14. Server Owner selalu dikecualikan dari moderasi Link Guard', () => {
      const ownerMember = {
        id: 'guild-owner-999',
        guild: { ownerId: 'guild-owner-999' },
        roles: { cache: new Map() }
      };
      assert.equal(isMemberExempt(ownerMember, {}), true);
    });

    it('15. Administrator selalu dikecualikan dari moderasi Link Guard', () => {
      const adminMember = {
        id: 'admin-user-888',
        guild: { ownerId: 'different-owner' },
        permissions: { has: (p) => p === PermissionFlagsBits.Administrator },
        roles: { cache: new Map() }
      };
      assert.equal(isMemberExempt(adminMember, {}), true);
    });

    it('16. Role yang terdaftar di exemptRoleIds dihormati', () => {
      const staffMember = {
        id: 'staff-user-777',
        guild: { ownerId: 'different-owner' },
        permissions: { has: () => false },
        roles: { cache: new Map([['role-staff-123', { id: 'role-staff-123' }]]) }
      };
      assert.equal(isMemberExempt(staffMember, { exemptRoleIds: ['role-staff-123'] }), true);
    });
  });

  describe('E. Automatic Moderation Actions (handleMessageCreate)', () => {
    it('17. Pesan dari bot dan webhook diabaikan sepenuhnya', async () => {
      const botMsg = {
        guild: { id: testGuildId },
        channel: { id: 'ch-general' },
        author: { bot: true },
        content: 'Check https://malicious-phish.com'
      };
      const resBot = await handleMessageCreate(botMsg);
      assert.equal(resBot, null);

      const webhookMsg = {
        guild: { id: testGuildId },
        channel: { id: 'ch-general' },
        author: { bot: false },
        webhookId: 'webhook-123',
        content: 'Check https://malicious-phish.com'
      };
      const resWebhook = await handleMessageCreate(webhookMsg);
      assert.equal(resWebhook, null);
    });

    it('18. Domain confirmed malicious menyebabkan penghapusan pesan dan auto-kick member', async () => {
      let messageDeleted = false;
      let memberKicked = false;
      let kickReason = '';

      const mockMember = {
        id: 'bad-actor-001',
        guild: { ownerId: 'owner-id' },
        permissions: { has: () => false },
        roles: { cache: new Map() },
        kickable: true,
        kick: async (reason) => {
          memberKicked = true;
          kickReason = reason;
        }
      };

      const mockMessage = {
        id: 'msg-malicious-1',
        guild: {
          id: testGuildId,
          name: 'Security Test Guild',
          members: {
            me: {
              permissions: { has: () => true }
            },
            fetch: async () => mockMember
          },
          channels: { cache: new Map() }
        },
        channel: {
          id: 'ch-general',
          name: 'general',
          permissionsFor: () => ({ has: () => true })
        },
        author: {
          id: 'bad-actor-001',
          bot: false,
          tag: 'BadActor#0001',
          send: async () => {} // Mock DM
        },
        member: mockMember,
        content: 'Free nitro click here: https://malicious-phish.com/gift',
        delete: async () => { messageDeleted = true; },
        client: { user: { id: 'bot-id' } }
      };

      const result = await handleMessageCreate(mockMessage);

      assert.ok(result);
      assert.equal(result.threatLevel, LinkThreatLevel.CONFIRMED_MALICIOUS);
      assert.equal(messageDeleted, true);
      assert.equal(memberKicked, true);
      assert.ok(kickReason.includes('malicious-phish.com'));
      assert.ok(!kickReason.includes('token='), 'Audit reason tidak boleh membocorkan parameter rahasia');
    });

    it('19. Domain suspicious menyebabkan penghapusan pesan dan peringatan, tetapi TIDAK melakukan kick', async () => {
      let messageDeleted = false;
      let memberKicked = false;
      let warnSent = false;

      const mockMember = {
        id: 'curious-user-002',
        guild: { ownerId: 'owner-id' },
        permissions: { has: () => false },
        roles: { cache: new Map() },
        kickable: true,
        kick: async () => { memberKicked = true; }
      };

      const mockMessage = {
        id: 'msg-suspicious-2',
        guild: {
          id: testGuildId,
          name: 'Security Test Guild',
          members: {
            me: { permissions: { has: () => true } },
            fetch: async () => mockMember
          },
          channels: { cache: new Map() }
        },
        channel: {
          id: 'ch-general',
          name: 'general',
          permissionsFor: () => ({ has: () => true }),
          send: async () => {
            warnSent = true;
            return { delete: async () => {} };
          }
        },
        author: {
          id: 'curious-user-002',
          bot: false,
          tag: 'User#0002',
          send: async () => {}
        },
        member: mockMember,
        content: 'Open this IP: http://192.168.1.1/dashboard',
        delete: async () => { messageDeleted = true; },
        client: { user: { id: 'bot-id' } }
      };

      const result = await handleMessageCreate(mockMessage);

      assert.ok(result);
      assert.equal(result.threatLevel, LinkThreatLevel.SUSPICIOUS);
      assert.equal(messageDeleted, true);
      assert.equal(memberKicked, false, 'Tautan suspicious TIDAK BOLEH menyebabkan kick');
      assert.equal(warnSent, true, 'User harus diberikan peringatan');
    });

    it('20. Bot dengan permission kurang tidak memalsukan status tindakan', async () => {
      const mockMember = {
        id: 'actor-perm-test',
        guild: { ownerId: 'owner-id' },
        permissions: { has: () => false },
        roles: { cache: new Map() },
        kickable: false // Bot role di bawah member
      };

      const mockMessage = {
        id: 'msg-no-perm',
        guild: {
          id: testGuildId,
          name: 'Test Guild',
          members: {
            me: { permissions: { has: () => false } }, // Tidak punya permission kick
            fetch: async () => mockMember
          },
          channels: { cache: new Map() }
        },
        channel: {
          id: 'ch-general',
          name: 'general',
          permissionsFor: () => ({ has: () => false }) // Tidak punya permission manage messages
        },
        author: {
          id: 'actor-perm-test',
          bot: false,
          tag: 'Actor#0003',
          send: async () => {}
        },
        member: mockMember,
        content: 'Malicious link: https://malicious-phish.com/scam',
        client: { user: { id: 'bot-id' } }
      };

      const result = await handleMessageCreate(mockMessage);

      assert.ok(result);
      assert.equal(result.messageDeleted, false, 'Harus mencatat pesan gagal dihapus');
      assert.equal(result.memberKicked, false, 'Harus mencatat kick gagal dilakukan');
    });

    it('21. Fitur nonaktif tidak melakukan tindakan moderasi apa pun', async () => {
      saveGuildLinkGuardConfig(testGuildId, {
        enabled: false,
        blocklist: ['malicious-phish.com']
      });

      const mockMessage = {
        guild: { id: testGuildId },
        channel: { id: 'ch-general' },
        author: { id: 'user-1', bot: false },
        content: 'Check https://malicious-phish.com'
      };

      const result = await handleMessageCreate(mockMessage);
      assert.equal(result, null);
    });

    it('22. Logging tidak menyimpan token atau query string sensitif', () => {
      const urlWithSecret = 'https://malicious-phish.com/login?token=SUPER_SECRET_123&session=ABC';
      const sanitized = sanitizeUrlForLog(urlWithSecret);
      assert.equal(sanitized, 'https://malicious-phish.com/login');
      assert.ok(!sanitized.includes('SUPER_SECRET_123'));
    });
  });

  describe('F. Link Guard Setup Command & Status Intent Accuracy', () => {
    const linkGuardSetupCommand = require('../src/commands/link-guard-setup');

    it('23. /link-guard-setup status menampilkan bahwa MessageContent diminta client dan menjelaskan verifikasi manual portal', async () => {
      let repliedPayload = null;
      const mockInteractionWithIntent = {
        guild: { id: testGuildId, name: 'Test Guild' },
        member: { id: 'admin-1', permissions: { has: () => true } },
        user: { id: 'admin-1', tag: 'Admin#0001' },
        options: {
          getSubcommand: () => 'status'
        },
        client: {
          options: {
            intents: {
              has: (intentBit) => intentBit === 32768 // GatewayIntentBits.MessageContent
            }
          }
        },
        reply: async (payload) => {
          repliedPayload = payload;
          return payload;
        }
      };

      await linkGuardSetupCommand.execute(mockInteractionWithIntent);

      assert.ok(repliedPayload);
      assert.ok(repliedPayload.embeds && repliedPayload.embeds.length > 0);
      const desc = repliedPayload.embeds[0].data.description;

      // 1. Menampilkan bahwa intent diminta oleh konfigurasi client
      assert.ok(desc.includes('Diminta oleh Client'));
      // 2. Menjelaskan perlunya verifikasi manual di Developer Portal
      assert.ok(desc.includes('Verifikasi Privileged Intent di Developer Portal'));
      assert.ok(desc.includes('tidak dapat dideteksi secara otomatis melalui API client'));
      assert.ok(desc.includes('harus diverifikasi secara manual'));
      // 3. Tidak pernah mengklaim toggle portal aktif hanya dari client.options
      assert.ok(!desc.includes('toggle di Discord Dev Portal aktif'));
    });

    it('24. /link-guard-setup status saat client tidak meminta MessageContent menampilkan status tidak diminta', async () => {
      let repliedPayload = null;
      const mockInteractionNoIntent = {
        guild: { id: testGuildId, name: 'Test Guild' },
        member: { id: 'admin-1', permissions: { has: () => true } },
        user: { id: 'admin-1', tag: 'Admin#0001' },
        options: {
          getSubcommand: () => 'status'
        },
        client: {
          options: {
            intents: {
              has: () => false
            }
          }
        },
        reply: async (payload) => {
          repliedPayload = payload;
          return payload;
        }
      };

      await linkGuardSetupCommand.execute(mockInteractionNoIntent);

      assert.ok(repliedPayload);
      const desc = repliedPayload.embeds[0].data.description;
      assert.ok(desc.includes('Tidak Diminta oleh Client'));
      assert.ok(desc.includes('harus diverifikasi secara manual'));
    });
  });
});
