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
const contentPath = path.join(ROOT, 'extension', 'content.js');
const manifestPath = path.join(ROOT, 'extension', 'manifest.json');
const outDir = path.join(ROOT, 'userscript');
const outPath = path.join(outDir, 'youtube-anti-repeat.user.js');

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const engineSrc = fs.readFileSync(enginePath, 'utf8');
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

  // ---------- Bundled Content Controller (extension/content.js) ----------
${contentSrc}

  // ---------- Userscript Floating Control Panel & Menu Commands ----------
  const Engine = window.YTShuffleEngine;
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
      marginBottom: '10px',
    });
    const title = document.createElement('strong');
    title.textContent = 'YT 防重複 & 真洗牌 (Userscript)';
    title.style.fontSize = '13px';
    const closeBtn = document.createElement('button');
    closeBtn.textContent = '✕';
    Object.assign(closeBtn.style, {
      background: 'transparent',
      border: 'none',
      color: '#9ca3af',
      cursor: 'pointer',
      fontSize: '14px',
    });
    closeBtn.onclick = () => {
      panelEl.style.display = 'none';
    };
    head.appendChild(title);
    head.appendChild(closeBtn);
    panelEl.appendChild(head);

    const stats = document.createElement('div');
    stats.style.fontSize = '12px';
    stats.style.color = '#d1d5db';
    stats.style.marginBottom = '10px';
    stats.textContent =
      '總播放 ' + report.totalPlays +
      ' ｜ 重複率 ' + report.repeatRatePercent + '%' +
      ' ｜ 異常 ' + report.totalAnomalies +
      ' ｜ 已修正 ' + report.autoFixedCount;
    panelEl.appendChild(stats);

    if (live && live.deckStats && live.deckStats.total > 0) {
      const ds = live.deckStats;
      const deckInfo = document.createElement('div');
      Object.assign(deckInfo.style, {
        fontSize: '12px',
        padding: '8px',
        borderRadius: '8px',
        background: '#1f2430',
        marginBottom: '10px',
        color: '#93c5fd',
      });
      deckInfo.textContent =
        '真洗牌清單：已播 ' + ds.playedCount + ' / ' + ds.total + ' 首（第 ' + ds.round + ' 輪，剩餘 ' + ds.remaining + ' 首）';
      panelEl.appendChild(deckInfo);
    }

    const makeBtn = (label, bg, onClick) => {
      const b = document.createElement('button');
      b.textContent = label;
      Object.assign(b.style, {
        width: '100%',
        padding: '7px 10px',
        marginBottom: '6px',
        border: 'none',
        borderRadius: '7px',
        background: bg,
        color: '#fff',
        fontSize: '12px',
        fontWeight: '600',
        cursor: 'pointer',
      });
      b.onclick = onClick;
      panelEl.appendChild(b);
    };

    makeBtn(
      cfg.enabled ? '狀態：已啟用（點擊停用）' : '狀態：已停用（點擊啟用）',
      cfg.enabled ? '#059669' : '#4b5563',
      async () => {
        cfg.enabled = !cfg.enabled;
        await chrome.storage.local.set({ [KEYS.CONFIG]: cfg });
        renderPanel();
      }
    );

    makeBtn(
      cfg.detectOnly ? '模式：僅偵測（點擊改為自動修正）' : '模式：自動偵測並修正（點擊改僅偵測）',
      cfg.detectOnly ? '#d97706' : '#2563eb',
      async () => {
        cfg.detectOnly = !cfg.detectOnly;
        await chrome.storage.local.set({ [KEYS.CONFIG]: cfg });
        renderPanel();
      }
    );

    makeBtn('立即跳到下一首未播', '#2563eb', async () => {
      await dispatchInternalMessage({ type: 'SKIP_TO_FRESH' });
      panelEl.style.display = 'none';
    });

    if (live && live.currentPlaylistId && !live.isInfiniteMix) {
      makeBtn('完整載入大型清單（>100 首）並真洗牌', '#374151', async () => {
        await dispatchInternalMessage({ type: 'LOAD_FULL_PLAYLIST' });
        renderPanel();
      });
      makeBtn('重新真洗牌當前清單', '#374151', async () => {
        await dispatchInternalMessage({ type: 'RESHUFFLE_DECK' });
        renderPanel();
      });
    }

    makeBtn('匯出 JSON 診斷報告', '#374151', () => {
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

    makeBtn('檢查 GitHub 新版本 (目前 v${manifest.version})', '#1f2937', async () => {
      try {
        const resp = await fetch('https://api.github.com/repos/MasonKLiu/youtube-shuffle-fix/releases/latest', {
          headers: { Accept: 'application/vnd.github+json' },
        });
        if (!resp.ok) {
          alert('檢查版本失敗 (HTTP ' + resp.status + ')');
          return;
        }
        const rel = await resp.json();
        const latest = rel.tag_name || '';
        if (latest && Engine.compareVersions(latest, '${manifest.version}') > 0) {
          if (confirm('發現新版本 ' + latest + '（目前 v${manifest.version}），是否開啟下載更新？')) {
            window.open('https://github.com/MasonKLiu/youtube-shuffle-fix/releases/latest/download/youtube-anti-repeat.user.js', '_blank');
          }
        } else {
          alert('目前已是最新版本 (v${manifest.version})！');
        }
      } catch (err) {
        alert('無法連線至 GitHub 檢查版本：' + err.message);
      }
    });

    makeBtn('清除歷史與異常紀錄', '#7f1d1d', async () => {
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
        bottom: '64px',
        zIndex: '2147483647',
        width: '300px',
        padding: '12px',
        borderRadius: '12px',
        background: 'rgba(15, 17, 23, 0.96)',
        color: '#f9fafb',
        border: '1px solid #374151',
        boxShadow: '0 12px 32px rgba(0,0,0,0.55)',
        fontFamily: 'system-ui, -apple-system, "Segoe UI", "Microsoft JhengHei", sans-serif',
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
    fab.title = 'YouTube 防重複與真亂數播放面板';
    fab.textContent = '🔀';
    Object.assign(fab.style, {
      position: 'fixed',
      right: '18px',
      bottom: '18px',
      zIndex: '2147483646',
      width: '38px',
      height: '38px',
      borderRadius: '50%',
      border: '1px solid rgba(255,255,255,0.18)',
      background: 'rgba(17, 24, 39, 0.85)',
      color: '#fff',
      fontSize: '16px',
      cursor: 'pointer',
      boxShadow: '0 4px 14px rgba(0,0,0,0.4)',
      backdropFilter: 'blur(6px)',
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
