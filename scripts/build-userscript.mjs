/**
 * Builds userscript/youtube-anti-repeat.user.js by bundling:
 * - extension/core/engine.js
 * - extension/content.js
 * with a lightweight GM_getValue/GM_setValue + localStorage shim for chrome.storage.local
 * and an interactive floating control panel + Tampermonkey menu commands.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const enginePath = path.join(ROOT, 'extension', 'core', 'engine.js');
const i18nPath = path.join(ROOT, 'extension', 'core', 'i18n.js');
const contentPath = path.join(ROOT, 'extension', 'content.js');
const manifestPath = path.join(ROOT, 'extension', 'manifest.json');
const outDir = path.join(ROOT, 'userscript');
const outPath = path.join(outDir, 'youtube-anti-repeat.user.js');

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const engineSrc = fs.readFileSync(enginePath, 'utf8');
const i18nSrc = fs.readFileSync(i18nPath, 'utf8');
const contentSrc = fs.readFileSync(contentPath, 'utf8');

const header = `// ==UserScript==
// @name         YouTube 防重複與真亂數播放 (Anti-Repeat & True Shuffle)
// @namespace    https://github.com/MasonKLiu/youtube-shuffle-fix
// @version      ${manifest.version}
// @description  偵測 YouTube / YouTube Music 自動播放與亂數播放的反覆鬼打牆問題，支援大型清單（>100 首）自動捲動載入、無重複 Fisher-Yates 真洗牌與自動播放防重複導向。
// @author       Liu Meng Tse
// @homepageURL  https://github.com/MasonKLiu/youtube-shuffle-fix
// @updateURL    https://github.com/MasonKLiu/youtube-shuffle-fix/releases/latest/download/youtube-anti-repeat.user.js
// @downloadURL  https://github.com/MasonKLiu/youtube-shuffle-fix/releases/latest/download/youtube-anti-repeat.user.js
// @license      MIT
// @match        https://www.youtube.com/*
// @match        https://music.youtube.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @run-at       document-idle
// ==/UserScript==

/*
 * Generated from extension/core/engine.js + extension/content.js
 * Rebuild with: node scripts/build-userscript.mjs
 */
`;

const shimAndUi = `
(function () {
  'use strict';

  // ---------- Storage & Runtime Shim (GM_getValue / localStorage -> chrome.storage.local) ----------
  const hasGM = typeof GM_getValue === 'function' && typeof GM_setValue === 'function';
  const LS_PREFIX = 'yt_ar_us_';
  const storageListeners = [];
  const messageListeners = [];

  function readKey(key) {
    try {
      if (hasGM) {
        const raw = GM_getValue(key, undefined);
        if (raw === undefined) return undefined;
        return typeof raw === 'string' ? JSON.parse(raw) : raw;
      }
      const raw = localStorage.getItem(LS_PREFIX + key);
      return raw ? JSON.parse(raw) : undefined;
    } catch {
      return undefined;
    }
  }

  function writeKey(key, value) {
    const serialized = JSON.stringify(value);
    if (hasGM) {
      GM_setValue(key, serialized);
    } else {
      localStorage.setItem(LS_PREFIX + key, serialized);
    }
  }

  const chromeShim = {
    storage: {
      local: {
        async get(keys) {
          const list = Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys || {});
          const result = {};
          for (const k of list) {
            const val = readKey(k);
            if (val !== undefined) result[k] = val;
          }
          return result;
        },
        async set(obj) {
          const changes = {};
          for (const [k, newValue] of Object.entries(obj || {})) {
            const oldValue = readKey(k);
            writeKey(k, newValue);
            changes[k] = { oldValue, newValue };
          }
          for (const fn of storageListeners) {
            try {
              fn(changes, 'local');
            } catch (e) {
              console.warn('[YT-AntiRepeat Userscript] storage listener error:', e);
            }
          }
        },
      },
      onChanged: {
        addListener(fn) {
          if (typeof fn === 'function') storageListeners.push(fn);
        },
      },
    },
    runtime: {
      onMessage: {
        addListener(fn) {
          if (typeof fn === 'function') messageListeners.push(fn);
        },
      },
      async sendMessage() {
        return { ok: true };
      },
    },
  };

  function dispatchInternalMessage(message) {
    return new Promise((resolve) => {
      let handled = false;
      for (const fn of messageListeners) {
        try {
          const ret = fn(message, {}, (resp) => {
            handled = true;
            resolve(resp);
          });
          if (ret === true) handled = true;
        } catch (e) {
          console.warn('[YT-AntiRepeat Userscript] message error:', e);
        }
      }
      if (!handled) resolve(null);
    });
  }

  // Expose shimmed chrome inside this IIFE scope so bundled content.js uses it seamlessly
  const chrome = chromeShim;

  // ---------- Bundled Core Engine (extension/core/engine.js) ----------
${engineSrc}

  // ---------- Bundled Bilingual i18n (extension/core/i18n.js) ----------
${i18nSrc}

  // ---------- Bundled Content Controller (extension/content.js) ----------
${contentSrc}

  // ---------- Userscript Floating Liquid Glass Panel & Menu Commands ----------
  const Engine = window.YTShuffleEngine;
  const I18n = window.YTShuffleI18n;
  const KEYS = {
    CONFIG: 'yt_ar_config',
    HISTORY: 'yt_ar_history',
    ANOMALIES: 'yt_ar_anomalies',
    DECKS: 'yt_ar_decks',
  };

  let panelEl = null;

  async function renderPanel() {
    if (!panelEl) return;
    const data = await chrome.storage.local.get([KEYS.CONFIG, KEYS.HISTORY, KEYS.ANOMALIES]);
    const cfg = { ...Engine.DEFAULT_CONFIG, ...(data[KEYS.CONFIG] || {}) };
    const tr = (k, p) => I18n.t(cfg.language, k, p);
    const hist = Array.isArray(data[KEYS.HISTORY]) ? data[KEYS.HISTORY] : [];
    const anom = Array.isArray(data[KEYS.ANOMALIES]) ? data[KEYS.ANOMALIES] : [];
    const report = Engine.buildDiagnosticReport(hist, anom);
    const live = await dispatchInternalMessage({ type: 'GET_LIVE_STATUS' });

    panelEl.textContent = '';

    const head = document.createElement('div');
    Object.assign(head.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: '8px',
      marginBottom: '10px',
    });
    const title = document.createElement('strong');
    title.textContent = tr('appTitleUserscript');
    title.style.fontSize = '12.5px';

    const rightControls = document.createElement('div');
    Object.assign(rightControls.style, { display: 'flex', alignItems: 'center', gap: '6px' });

    const langToggle = document.createElement('button');
    langToggle.textContent = cfg.language === 'en' ? '繁中' : 'EN';
    Object.assign(langToggle.style, {
      padding: '2px 8px',
      borderRadius: '999px',
      border: '1px solid rgba(255,255,255,0.22)',
      background: 'rgba(255,255,255,0.1)',
      color: '#f8fafc',
      fontSize: '10.5px',
      fontWeight: '600',
      cursor: 'pointer',
    });
    langToggle.onclick = async () => {
      cfg.language = cfg.language === 'en' ? 'zh-TW' : 'en';
      await chrome.storage.local.set({ [KEYS.CONFIG]: cfg });
      renderPanel();
    };

    const closeBtn = document.createElement('button');
    closeBtn.textContent = '✕';
    Object.assign(closeBtn.style, {
      background: 'transparent',
      border: 'none',
      color: '#94a3b8',
      cursor: 'pointer',
      fontSize: '14px',
    });
    closeBtn.onclick = () => {
      panelEl.style.display = 'none';
    };
    rightControls.appendChild(langToggle);
    rightControls.appendChild(closeBtn);
    head.appendChild(title);
    head.appendChild(rightControls);
    panelEl.appendChild(head);

    const stats = document.createElement('div');
    Object.assign(stats.style, {
      fontSize: '11.5px',
      color: '#cbd5e1',
      marginBottom: '10px',
      padding: '7px 9px',
      borderRadius: '9px',
      background: 'rgba(255,255,255,0.05)',
      border: '1px solid rgba(255,255,255,0.1)',
    });
    stats.textContent = tr('usStatsLine', {
      plays: report.totalPlays,
      rate: report.repeatRatePercent,
      anomalies: report.totalAnomalies,
      fixed: report.autoFixedCount,
    });
    panelEl.appendChild(stats);

    if (live && live.deckStats && live.deckStats.total > 0) {
      const ds = live.deckStats;
      const deckInfo = document.createElement('div');
      Object.assign(deckInfo.style, {
        fontSize: '11.5px',
        padding: '8px 9px',
        borderRadius: '9px',
        background: 'rgba(59,130,246,0.12)',
        border: '1px solid rgba(147,197,253,0.28)',
        marginBottom: '10px',
        color: '#bfdbfe',
      });
      deckInfo.textContent = tr('usDeckLine', {
        played: ds.playedCount,
        total: ds.total,
        round: ds.round,
        remaining: ds.remaining,
      });
      panelEl.appendChild(deckInfo);
    }

    const makeGlassBtn = (label, variant, onClick) => {
      const b = document.createElement('button');
      b.textContent = label;
      const styles = {
        primary: {
          background: 'linear-gradient(180deg, rgba(59,130,246,0.72), rgba(37,99,235,0.52))',
          border: '1px solid rgba(147,197,253,0.45)',
        },
        good: {
          background: 'linear-gradient(180deg, rgba(16,185,129,0.72), rgba(5,150,105,0.52))',
          border: '1px solid rgba(110,231,183,0.45)',
        },
        warn: {
          background: 'linear-gradient(180deg, rgba(245,158,11,0.72), rgba(217,119,6,0.52))',
          border: '1px solid rgba(253,230,138,0.42)',
        },
        secondary: {
          background: 'linear-gradient(180deg, rgba(255,255,255,0.13), rgba(255,255,255,0.05))',
          border: '1px solid rgba(255,255,255,0.18)',
        },
        danger: {
          background: 'linear-gradient(180deg, rgba(239,68,68,0.35), rgba(185,28,28,0.22))',
          border: '1px solid rgba(248,113,113,0.42)',
        },
      }[variant || 'secondary'];

      Object.assign(b.style, {
        width: '100%',
        padding: '7.5px 10px',
        marginBottom: '6px',
        borderRadius: '9px',
        color: '#f8fafc',
        fontSize: '12px',
        fontWeight: '600',
        cursor: 'pointer',
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.25), 0 4px 12px rgba(0,0,0,0.25)',
        backdropFilter: 'blur(12px)',
        ...styles,
      });
      b.onclick = onClick;
      panelEl.appendChild(b);
    };

    makeGlassBtn(
      cfg.enabled ? tr('usStateEnabled') : tr('usStateDisabled'),
      cfg.enabled ? 'good' : 'secondary',
      async () => {
        cfg.enabled = !cfg.enabled;
        await chrome.storage.local.set({ [KEYS.CONFIG]: cfg });
        renderPanel();
      }
    );

    makeGlassBtn(
      cfg.detectOnly ? tr('usModeDetectOnly') : tr('usModeAutoFix'),
      cfg.detectOnly ? 'warn' : 'primary',
      async () => {
        cfg.detectOnly = !cfg.detectOnly;
        await chrome.storage.local.set({ [KEYS.CONFIG]: cfg });
        renderPanel();
      }
    );

    makeGlassBtn(tr('btnSkipFresh'), 'primary', async () => {
      await dispatchInternalMessage({ type: 'SKIP_TO_FRESH' });
      panelEl.style.display = 'none';
    });

    if (live && live.currentPlaylistId && !live.isInfiniteMix) {
      makeGlassBtn(tr('btnLoadFull'), 'secondary', async () => {
        await dispatchInternalMessage({ type: 'LOAD_FULL_PLAYLIST' });
        renderPanel();
      });
      makeGlassBtn(tr('btnReshuffle'), 'secondary', async () => {
        await dispatchInternalMessage({ type: 'RESHUFFLE_DECK' });
        renderPanel();
      });
    }

    makeGlassBtn(tr('btnExportReport'), 'secondary', () => {
      const payload = {
        ...report,
        config: cfg,
        recentAnomalies: anom.slice(-50),
        recentHistory: hist.slice(-100),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'yt-anti-repeat-report-' + new Date().toISOString().slice(0, 10) + '.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    makeGlassBtn(tr('usCheckUpdate', { version: '${manifest.version}' }), 'secondary', async () => {
      try {
        const resp = await fetch('https://api.github.com/repos/MasonKLiu/youtube-shuffle-fix/releases/latest', {
          headers: { Accept: 'application/vnd.github+json' },
        });
        if (!resp.ok) {
          alert(tr('usCheckFailed', { status: resp.status }));
          return;
        }
        const rel = await resp.json();
        const latest = rel.tag_name || '';
        if (latest && Engine.compareVersions(latest, '${manifest.version}') > 0) {
          if (confirm(tr('usConfirmUpdate', { latest, current: '${manifest.version}' }))) {
            window.open('https://github.com/MasonKLiu/youtube-shuffle-fix/releases/latest/download/youtube-anti-repeat.user.js', '_blank');
          }
        } else {
          alert(tr('usAlreadyLatest', { current: '${manifest.version}' }));
        }
      } catch (err) {
        alert(tr('usOffline', { error: err.message }));
      }
    });

    makeGlassBtn(tr('btnClearData'), 'danger', async () => {
      await chrome.storage.local.set({
        [KEYS.HISTORY]: [],
        [KEYS.ANOMALIES]: [],
        [KEYS.DECKS]: {},
      });
      renderPanel();
    });
  }

  function togglePanel() {
    if (!panelEl) {
      panelEl = document.createElement('div');
      panelEl.id = 'yt-ar-userscript-panel';
      Object.assign(panelEl.style, {
        position: 'fixed',
        right: '20px',
        bottom: '68px',
        zIndex: '2147483647',
        width: '312px',
        padding: '13px',
        borderRadius: '16px',
        background: 'rgba(13, 18, 30, 0.8)',
        color: '#f8fafc',
        border: '1px solid rgba(255,255,255,0.18)',
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.22), 0 18px 42px rgba(0,0,0,0.55)',
        backdropFilter: 'blur(22px) saturate(165%)',
        WebkitBackdropFilter: 'blur(22px) saturate(165%)',
        fontFamily: '"Inter", system-ui, -apple-system, "Segoe UI", "Microsoft JhengHei", sans-serif',
        display: 'none',
      });
      document.body.appendChild(panelEl);
    }
    const show = panelEl.style.display === 'none';
    panelEl.style.display = show ? 'block' : 'none';
    if (show) renderPanel();
  }

  function mountFloatingButton() {
    if (document.getElementById('yt-ar-us-fab')) return;
    const fab = document.createElement('button');
    fab.id = 'yt-ar-us-fab';
    fab.title = 'YT Anti-Repeat & True Shuffle';
    fab.textContent = '🔀';
    Object.assign(fab.style, {
      position: 'fixed',
      right: '18px',
      bottom: '18px',
      zIndex: '2147483646',
      width: '40px',
      height: '40px',
      borderRadius: '50%',
      border: '1px solid rgba(255,255,255,0.28)',
      background: 'linear-gradient(145deg, rgba(255,255,255,0.18), rgba(15,23,42,0.75))',
      color: '#fff',
      fontSize: '16px',
      cursor: 'pointer',
      boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.4), 0 8px 22px rgba(0,0,0,0.45)',
      backdropFilter: 'blur(16px) saturate(165%)',
      WebkitBackdropFilter: 'blur(16px) saturate(165%)',
    });
    fab.onclick = togglePanel;
    document.body.appendChild(fab);
  }

  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('開啟防重複與真洗牌面板', togglePanel);
    GM_registerMenuCommand('立即跳到下一首未播', () => {
      dispatchInternalMessage({ type: 'SKIP_TO_FRESH' });
    });
    GM_registerMenuCommand('完整載入大型清單並真洗牌', () => {
      dispatchInternalMessage({ type: 'LOAD_FULL_PLAYLIST' });
    });
  }

  if (document.body) {
    mountFloatingButton();
  } else {
    window.addEventListener('DOMContentLoaded', mountFloatingButton);
  }
})();
`;

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outPath, header + shimAndUi, 'utf8');
console.log(`Built ${path.relative(ROOT, outPath)} (${(fs.statSync(outPath).size / 1024).toFixed(1)} KB)`);
