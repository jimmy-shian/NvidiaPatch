#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SOURCE_PATH = path.join(ROOT, 'src', 'core', 'tools', 'search', 'searchHtmlParsers.js');
const TARGET_PATH = path.join(ROOT, 'cloudflare-search-worker', 'src', 'parsers.js');
const HEADER = '// AUTO-SYNCED FROM src/core/tools/search/searchHtmlParsers.js — DO NOT EDIT DIRECTLY\n';

function buildSyncedContent() {
  const source = fs.readFileSync(SOURCE_PATH, 'utf8').replace(/\r\n/g, '\n');
  return HEADER + source;
}

function main() {
  const checkMode = process.argv.includes('--check');
  const expected = buildSyncedContent();

  if (checkMode) {
    if (!fs.existsSync(TARGET_PATH)) {
      console.error(`[sync-search-parsers] Missing target file: ${TARGET_PATH}`);
      process.exit(1);
    }
    const actual = fs.readFileSync(TARGET_PATH, 'utf8').replace(/\r\n/g, '\n');
    if (actual !== expected) {
      console.error('[sync-search-parsers] Out of sync! Run: node tools/sync-search-parsers.cjs');
      process.exit(1);
    }
    console.log('[sync-search-parsers] OK: cloudflare-search-worker/src/parsers.js matches SSOT');
    return;
  }

  fs.mkdirSync(path.dirname(TARGET_PATH), { recursive: true });
  fs.writeFileSync(TARGET_PATH, expected, 'utf8');
  console.log('[sync-search-parsers] Synced src/core/tools/search/searchHtmlParsers.js -> cloudflare-search-worker/src/parsers.js');
}

main();
