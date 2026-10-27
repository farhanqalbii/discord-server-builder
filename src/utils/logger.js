/**
 * Discord Server Builder Bot - Logger Utility
 * Menyediakan logging berwarna dengan timestamp dan proteksi sensor token.
 */

// ANSI Color Codes
const COLORS = {
  reset: '\x1b[0m',
  dim: '\x1b[2m',
  bold: '\x1b[1m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  magenta: '\x1b[35m'
};

/**
 * Sensor string sensitif seperti token Discord jika tidak sengaja tercetak
 * @param {string} text 
 * @returns {string}
 */
function sanitize(text) {
  if (typeof text !== 'string') return text;
  
  // Mask token dari process.env jika ada
  const token = process.env.DISCORD_TOKEN;
  let clean = text;
  if (token && token.length > 5) {
    clean = clean.split(token).join('***[DISCORD_TOKEN_CENSORED]***');
  }

  // Regex umum pola Discord token
  const discordTokenRegex = /([a-zA-Z0-9_-]{24,28}\.[a-zA-Z0-9_-]{6}\.[a-zA-Z0-9_-]{27,38})/g;
  clean = clean.replace(discordTokenRegex, '***[DISCORD_TOKEN_CENSORED]***');

  return clean;
}

/**
 * Mendapatkan string timestamp lokal saat ini
 * @returns {string}
 */
function getTimestamp() {
  const now = new Date();
  return now.toISOString().replace('T', ' ').substring(0, 19);
}

const logger = {
  info(...args) {
    const time = `${COLORS.dim}[${getTimestamp()}]${COLORS.reset}`;
    const tag = `${COLORS.cyan}[INFO]${COLORS.reset}`;
    const sanitizedArgs = args.map(arg => typeof arg === 'string' ? sanitize(arg) : arg);
    console.log(time, tag, ...sanitizedArgs);
  },

  success(...args) {
    const time = `${COLORS.dim}[${getTimestamp()}]${COLORS.reset}`;
    const tag = `${COLORS.green}[SUCCESS]${COLORS.reset}`;
    const sanitizedArgs = args.map(arg => typeof arg === 'string' ? sanitize(arg) : arg);
    console.log(time, tag, ...sanitizedArgs);
  },

  warn(...args) {
    const time = `${COLORS.dim}[${getTimestamp()}]${COLORS.reset}`;
    const tag = `${COLORS.yellow}[WARN]${COLORS.reset}`;
    const sanitizedArgs = args.map(arg => typeof arg === 'string' ? sanitize(arg) : arg);
    console.warn(time, tag, ...sanitizedArgs);
  },

  error(...args) {
    const time = `${COLORS.dim}[${getTimestamp()}]${COLORS.reset}`;
    const tag = `${COLORS.red}[ERROR]${COLORS.reset}`;
    const sanitizedArgs = args.map(arg => {
      if (arg instanceof Error) {
        return sanitize(arg.stack || arg.message);
      }
      return typeof arg === 'string' ? sanitize(arg) : arg;
    });
    console.error(time, tag, ...sanitizedArgs);
  },

  debug(...args) {
    if (process.env.DEBUG === 'true') {
      const time = `${COLORS.dim}[${getTimestamp()}]${COLORS.reset}`;
      const tag = `${COLORS.magenta}[DEBUG]${COLORS.reset}`;
      const sanitizedArgs = args.map(arg => typeof arg === 'string' ? sanitize(arg) : arg);
      console.log(time, tag, ...sanitizedArgs);
    }
  }
};

module.exports = logger;
