#!/usr/bin/env node
/**
 * GitHub Version Checker & Self-Updater CLI for youtube-shuffle-fix
 * Usage:
 *   node scripts/check-update.mjs           # Check latest GitHub Release vs local version
 *   node scripts/check-update.mjs --apply   # Pull latest from git remote & rebuild userscript
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const Engine = require('../extension/core/engine.js');

const GITHUB_REPO = 'MasonKLiu/youtube-shuffle-fix';
const GITHUB_LATEST_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

export function getLocalVersion() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  return pkg.version || '0.0.0';
}

export async function fetchLatestRelease(fetchImpl = fetch) {
  const resp = await fetchImpl(GITHUB_LATEST_API, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'youtube-shuffle-fix-updater',
    },
  });
  if (!resp.ok) {
    throw new Error(`GitHub API returned HTTP ${resp.status}`);
  }
  const rel = await resp.json();
  return {
    tagName: rel.tag_name || '',
    name: rel.name || rel.tag_name || '',
    htmlUrl: rel.html_url || `https://github.com/${GITHUB_REPO}/releases`,
    publishedAt: rel.published_at || null,
    assets: Array.isArray(rel.assets)
      ? rel.assets.map((a) => ({ name: a.name, downloadUrl: a.browser_download_url }))
      : [],
  };
}

export function evaluateUpdate(localVersion, latestTag) {
  const cmp = Engine.compareVersions(latestTag, localVersion);
  return {
    localVersion: `v${String(localVersion).replace(/^v/i, '')}`,
    latestVersion: latestTag.startsWith('v') ? latestTag : `v${latestTag}`,
    updateAvailable: cmp > 0,
    comparison: cmp,
  };
}

async function runCli() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const localVersion = getLocalVersion();

  console.log(`Local version : v${localVersion}`);
  console.log(`Checking GitHub (${GITHUB_REPO})...`);

  try {
    const latest = await fetchLatestRelease();
    const status = evaluateUpdate(localVersion, latest.tagName);
    console.log(`Latest release: ${status.latestVersion}`);
    console.log(`Release URL   : ${latest.htmlUrl}`);

    if (!status.updateAvailable) {
      console.log('You are already on the latest version.');
      return;
    }

    console.log(`\nNew version available: ${status.localVersion} -> ${status.latestVersion}`);
    if (!apply) {
      console.log('Run "npm run update" (or "node scripts/check-update.mjs --apply") to update.');
      return;
    }

    console.log('\nPulling latest changes from GitHub (git pull --ff-only)...');
    execSync('git pull --ff-only origin main', { cwd: ROOT, stdio: 'inherit' });
    console.log('Rebuilding Tampermonkey userscript...');
    execSync('node scripts/build-userscript.mjs', { cwd: ROOT, stdio: 'inherit' });
    console.log('\nUpdate complete! Please reload the extension in chrome://extensions/ (or edge://extensions/).');
  } catch (err) {
    console.error(`Update check failed: ${err.message}`);
    process.exit(1);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  runCli();
}
