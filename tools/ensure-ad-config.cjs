// AUTO-SYNCED FROM shared/yesolve-web-kit/ensure-ad-config.cjs - DO NOT EDIT DIRECTLY.
// Run `node shared/sync-shared.mjs --app NvidiaPatch` (or `node ../shared/sync-shared.mjs --app NvidiaPatch`) to sync.

const fs = require('node:fs');
const path = require('node:path');

const ADSENSE_SLOT_KEYS = ['splash', 'banner', 'floating', 'prerecording'];
const DEFAULT_ADMOB_UNITS = {
  splash: '',
  milestone: '',
  floating: '',
  banner: '',
  prerecording: '',
};
const DEFAULT_ADSENSE_CLIENT = 'ca-pub-2415998114933157';

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

function ensureAdConfig(root = path.resolve(__dirname, '..'), options = {}) {
  const target = path.join(root, 'admob-config.json');
  if (fs.existsSync(target)) {
    readJson(target);
    return false;
  }
  const units = options.units ? { ...options.units } : { ...DEFAULT_ADMOB_UNITS };
  const config = { appId: options.appId ?? '', units };
  fs.writeFileSync(target, JSON.stringify(config, null, 2) + '\n', { flag: 'wx' });
  return true;
}

function ensureAdsenseConfig(root = path.resolve(__dirname, '..'), options = {}) {
  const target = path.join(root, 'adsense-config.json');
  if (fs.existsSync(target)) {
    readJson(target);
    return false;
  }
  const slotKeys = Array.isArray(options.slotKeys) ? options.slotKeys : ADSENSE_SLOT_KEYS;
  const slots = {};
  for (const key of slotKeys) slots[key] = '';
  const config = { client: options.client ?? DEFAULT_ADSENSE_CLIENT, slots };
  fs.writeFileSync(target, JSON.stringify(config, null, 2) + '\n', { flag: 'wx' });
  return true;
}

function ensureAdResetConfig(root = path.resolve(__dirname, '..'), options = {}) {
  const target = path.join(root, 'ad-reset-config.json');
  if (fs.existsSync(target)) {
    readJson(target);
    return false;
  }
  const config = { token: options.token ?? '' };
  fs.writeFileSync(target, JSON.stringify(config, null, 2) + '\n', { flag: 'wx' });
  return true;
}

function ensureAllAdConfigs(root = path.resolve(__dirname, '..'), options = {}) {
  return {
    admobCreated: ensureAdConfig(root, options.admob),
    adsenseCreated: ensureAdsenseConfig(root, options.adsense),
    adResetCreated: ensureAdResetConfig(root, options.adReset),
  };
}

module.exports = {
  ADSENSE_SLOT_KEYS,
  DEFAULT_ADMOB_UNITS,
  DEFAULT_ADSENSE_CLIENT,
  ensureAdConfig,
  ensureAdsenseConfig,
  ensureAdResetConfig,
  ensureAllAdConfigs,
};

if (require.main === module) {
  ensureAllAdConfigs();
}
