// ==UserScript==
// @name         YouTube 防重複與真亂數播放 (Anti-Repeat & True Shuffle)
// @namespace    https://github.com/MasonKLiu/youtube-shuffle-fix
// @version      1.1.0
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
/**
 * YouTube Shuffle & Autoplay Anti-Repeat Core Engine
 * Pure JavaScript UMD module (works in browser content/popup scripts and Node.js tests).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.YTShuffleEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_CONFIG = Object.freeze({
    enabled: true,
    language: 'zh-TW', // 'zh-TW' | 'en'
    detectOnly: false, // true = only detect & log, false = detect + auto-fix
    trueShuffleEnabled: true,
    autoLoadLargePlaylist: true,
    maxPlaylistLoadTracks: 1000,
    autoplayGuardEnabled: true,
    clearAccidentalLoop: true,
    showToast: true,
    cooldownTracks: 20, // Avoid repeating any track played within the last N plays
    cooldownMinutes: 120, // Also avoid repeating within N minutes (0 = disabled)
    shortCycleWindow: 10, // Sliding window size for detecting small-set looping
    shortCycleMaxUniqueRatio: 0.5, // <= 50% unique tracks in window triggers short_cycle_loop
    autoplayPickStrategy: 'weighted_random', // 'first_fresh' | 'weighted_random'
    maxHistorySize: 500,
    maxAnomaliesSize: 200,
  });

  /**
   * Unbiased Fisher-Yates shuffle. Returns a new shuffled array.
   * @template T
   * @param {T[]} items
   * @param {() => number} [rng=Math.random]
   * @returns {T[]}
   */
  function fisherYatesShuffle(items, rng = Math.random) {
    const arr = items.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  /**
   * Extract a YouTube video ID from a URL or raw ID string.
   * @param {string} input
   * @returns {string|null}
   */
  function extractVideoId(input) {
    if (!input || typeof input !== 'string') return null;
    const trimmed = input.trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
    try {
      const url = new URL(trimmed, 'https://www.youtube.com');
      const v = url.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const shortMatch = url.pathname.match(/^\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{11})/);
      if (shortMatch) return shortMatch[1];
      if (url.hostname === 'youtu.be') {
        const id = url.pathname.replace(/^\//, '').slice(0, 11);
        if (/^[a-zA-Z0-9_-]{11}$/.test(id)) return id;
      }
    } catch {
      return null;
    }
    return null;
  }

  /**
   * Extract playlist ID (`list=...`) from a YouTube URL.
   * @param {string} input
   * @returns {string|null}
   */
  function extractPlaylistId(input) {
    if (!input || typeof input !== 'string') return null;
    try {
      const url = new URL(input, 'https://www.youtube.com');
      const list = url.searchParams.get('list');
      return list && list.length > 0 ? list : null;
    } catch {
      return null;
    }
  }

  /**
   * Detect whether a YouTube playlist ID is an infinite dynamic Mix/Radio
   * (where auto-scrolling to the bottom would load indefinitely).
   * Curated finite playlists like PL..., OLAK..., RDCLAK..., LL, WL return false.
   * @param {string|null} playlistId
   * @returns {boolean}
   */
  function isInfiniteMixPlaylist(playlistId) {
    if (!playlistId || typeof playlistId !== 'string') return false;
    if (/^RDCLAK/i.test(playlistId)) return false; // YouTube Music curated finite playlist
    return /^RD(?:AMVM|MM|EM|QM|CM|[a-zA-Z0-9_-]{11})/i.test(playlistId);
  }

  /**
   * Parse expected total track count from YouTube playlist header text,
   * e.g. "12 / 350", "1/250", "350 部影片", "1,200 videos".
   * @param {string|null} text
   * @returns {number|null}
   */
  function parsePlaylistTotalCount(text) {
    if (!text || typeof text !== 'string') return null;
    const cleaned = text.replace(/,/g, '').trim();
    const slashMatch = cleaned.match(/\d+\s*\/\s*(\d+)/);
    if (slashMatch) {
      const n = parseInt(slashMatch[1], 10);
      return Number.isFinite(n) && n > 0 ? n : null;
    }
    const countMatch = cleaned.match(/(\d+)\s*(?:部影片|首歌曲|首|videos?|tracks?|songs?)/i);
    if (countMatch) {
      const n = parseInt(countMatch[1], 10);
      return Number.isFinite(n) && n > 0 ? n : null;
    }
    return null;
  }

  /**
   * Check whether a videoId is currently within the cooldown window.
   * @param {string} videoId
   * @param {Array<{videoId: string, timestamp: number}>} history - chronological (oldest -> newest)
   * @param {object} config
   * @param {number} [now=Date.now()]
   * @returns {{ inCooldown: boolean, tracksAgo: number|null, minutesAgo: number|null }}
   */
  function checkCooldown(videoId, history, config = DEFAULT_CONFIG, now = Date.now()) {
    const cfg = { ...DEFAULT_CONFIG, ...config };
    if (!videoId || !Array.isArray(history) || history.length === 0) {
      return { inCooldown: false, tracksAgo: null, minutesAgo: null };
    }

    for (let i = history.length - 1; i >= 0; i--) {
      const entry = history[i];
      if (entry && entry.videoId === videoId) {
        const tracksAgo = history.length - i;
        const minutesAgo = Math.max(0, (now - (entry.timestamp || 0)) / 60000);
        const byTracks = cfg.cooldownTracks > 0 && tracksAgo <= cfg.cooldownTracks;
        const byTime = cfg.cooldownMinutes > 0 && minutesAgo <= cfg.cooldownMinutes;
        return {
          inCooldown: byTracks || byTime,
          tracksAgo,
          minutesAgo: Math.round(minutesAgo * 10) / 10,
        };
      }
    }
    return { inCooldown: false, tracksAgo: null, minutesAgo: null };
  }

  /**
   * Analyze a newly started (or upcoming) track against play history and context
   * to detect YouTube autoplay/shuffle repeat anomalies.
   *
   * @param {object} current - { videoId, title?, playlistId?, timestamp?, videoLoopFlag?, playlistSize?, unplayedCount? }
   * @param {Array<object>} history - chronological history BEFORE current track is appended
   * @param {object} [config]
   * @returns {{ isRepeatAnomaly: boolean, shouldIntervene: boolean, anomalies: Array<object> }}
   */
  function detectAnomalies(current, history = [], config = DEFAULT_CONFIG) {
    const cfg = { ...DEFAULT_CONFIG, ...config };
    const now = current.timestamp || Date.now();
    const anomalies = [];

    if (!current || !current.videoId) {
      return { isRepeatAnomaly: false, shouldIntervene: false, anomalies };
    }

    const len = history.length;
    const last = len >= 1 ? history[len - 1] : null;
    const secondLast = len >= 2 ? history[len - 2] : null;

    // 1. Accidental <video loop> flag
    if (current.videoLoopFlag) {
      anomalies.push({
        type: 'video_loop_flag',
        severity: 'medium',
        videoId: current.videoId,
        title: current.title || current.videoId,
        timestamp: now,
        reason: '偵測到播放器單曲循環 (loop) 處於開啟狀態',
        details: { playlistId: current.playlistId || null },
      });
    }

    // 2. Immediate back-to-back repeat (A -> A)
    if (last && last.videoId === current.videoId) {
      anomalies.push({
        type: 'immediate_repeat',
        severity: 'high',
        videoId: current.videoId,
        title: current.title || current.videoId,
        timestamp: now,
        reason: '同一首歌連續重複播放 (A → A)',
        details: {
          tracksAgo: 1,
          secondsAgo: Math.round(Math.max(0, (now - (last.timestamp || 0)) / 1000)),
        },
      });
    }

    // 3. Ping-pong loop (A -> B -> A)
    if (
      secondLast &&
      last &&
      secondLast.videoId === current.videoId &&
      last.videoId !== current.videoId
    ) {
      anomalies.push({
        type: 'ping_pong_loop',
        severity: 'high',
        videoId: current.videoId,
        title: current.title || current.videoId,
        timestamp: now,
        reason: `偵測到兩首歌來回循環 (${current.title || current.videoId} ↔ ${last.title || last.videoId})`,
        details: {
          otherVideoId: last.videoId,
          otherTitle: last.title || last.videoId,
          tracksAgo: 2,
        },
      });
    }

    // 4. Cooldown repeat / Playlist shuffle stagnation
    const cooldown = checkCooldown(current.videoId, history, cfg, now);
    const alreadyFlaggedImmediate = anomalies.some(
      (a) => a.type === 'immediate_repeat' || a.type === 'ping_pong_loop'
    );

    if (cooldown.inCooldown && !alreadyFlaggedImmediate) {
      const isShuffleStagnation =
        Boolean(current.playlistId) &&
        typeof current.playlistSize === 'number' &&
        current.playlistSize >= 10 &&
        typeof current.unplayedCount === 'number' &&
        current.unplayedCount > 0;

      anomalies.push({
        type: isShuffleStagnation ? 'shuffle_stagnation' : 'cooldown_repeat',
        severity: isShuffleStagnation ? 'high' : 'medium',
        videoId: current.videoId,
        title: current.title || current.videoId,
        timestamp: now,
        reason: isShuffleStagnation
          ? `播放清單尚有 ${current.unplayedCount} 首未播，但 YouTube 亂數仍重播 ${cooldown.tracksAgo} 首前聽過的歌`
          : `在冷卻範圍內重複播放（距離上次僅 ${cooldown.tracksAgo} 首 / ${cooldown.minutesAgo} 分鐘前）`,
        details: {
          tracksAgo: cooldown.tracksAgo,
          minutesAgo: cooldown.minutesAgo,
          playlistId: current.playlistId || null,
          playlistSize: current.playlistSize ?? null,
          unplayedCount: current.unplayedCount ?? null,
        },
      });
    }

    // 5. Short-cycle small-pool looping (e.g., stuck cycling 3-4 songs over the last 10 plays)
    const windowSize = Math.max(6, cfg.shortCycleWindow || 10);
    if (len >= windowSize - 1) {
      const recentSlice = history.slice(-(windowSize - 1)).concat([current]);
      const counts = new Map();
      for (const item of recentSlice) {
        counts.set(item.videoId, (counts.get(item.videoId) || 0) + 1);
      }
      const uniqueCount = counts.size;
      const uniqueRatio = uniqueCount / recentSlice.length;
      if (uniqueRatio <= cfg.shortCycleMaxUniqueRatio) {
        const currentCount = counts.get(current.videoId) || 1;
        if (currentCount >= 2) {
          anomalies.push({
            type: 'short_cycle_loop',
            severity: 'high',
            videoId: current.videoId,
            title: current.title || current.videoId,
            timestamp: now,
            reason: `最近 ${recentSlice.length} 次播放僅涵蓋 ${uniqueCount} 首不同歌曲，陷入小範圍鬼打牆`,
            details: {
              windowSize: recentSlice.length,
              uniqueCount,
              uniqueRatio: Math.round(uniqueRatio * 100) / 100,
              currentOccurrences: currentCount,
            },
          });
        }
      }
    }

    const isRepeatAnomaly = anomalies.some((a) => a.type !== 'video_loop_flag');
    const shouldIntervene =
      cfg.enabled &&
      !cfg.detectOnly &&
      (isRepeatAnomaly || (cfg.clearAccidentalLoop && current.videoLoopFlag));

    return { isRepeatAnomaly, shouldIntervene, anomalies };
  }

  /**
   * True Shuffle Deck for a playlist (Fisher-Yates bag with zero repeats per full cycle).
   */
  class TrueShuffleDeck {
    /**
     * @param {string} playlistId
     * @param {object} [state]
     */
    constructor(playlistId, state = null) {
      this.playlistId = playlistId;
      this.allTracks = new Map(); // videoId -> { videoId, title, index }
      this.queue = []; // remaining shuffled videoIds
      this.played = new Set(); // videoIds played in current round
      this.round = 1;
      this.lastPlayedId = null;

      if (state && state.playlistId === playlistId) {
        if (Array.isArray(state.allTracks)) {
          for (const t of state.allTracks) {
            if (t && t.videoId) this.allTracks.set(t.videoId, t);
          }
        }
        if (Array.isArray(state.queue)) {
          this.queue = state.queue.filter((id) => typeof id === 'string');
        }
        if (Array.isArray(state.played)) {
          this.played = new Set(state.played);
        }
        this.round = typeof state.round === 'number' ? state.round : 1;
        this.lastPlayedId = state.lastPlayedId || null;
      }
    }

    /**
     * Sync discovered playlist tracks into the deck without losing progress.
     * Newly discovered tracks are shuffled and interleaved into the remaining queue.
     * @param {Array<{videoId: string, title?: string, index?: number}>} tracks
     * @param {() => number} [rng=Math.random]
     * @returns {number} count of newly added tracks
     */
    syncTracks(tracks, rng = Math.random) {
      if (!Array.isArray(tracks) || tracks.length === 0) return 0;
      const newlyAdded = [];
      for (const track of tracks) {
        if (!track || !track.videoId) continue;
        const existing = this.allTracks.get(track.videoId);
        if (!existing) {
          this.allTracks.set(track.videoId, {
            videoId: track.videoId,
            title: track.title || track.videoId,
            index: track.index ?? null,
          });
          if (!this.played.has(track.videoId) && !this.queue.includes(track.videoId)) {
            newlyAdded.push(track.videoId);
          }
        } else if (track.title && existing.title === existing.videoId) {
          existing.title = track.title;
        }
      }

      if (newlyAdded.length > 0) {
        const combined = this.queue.concat(newlyAdded);
        this.queue = fisherYatesShuffle(combined, rng);
        this._avoidImmediateBoundaryRepeat();
      }
      return newlyAdded.length;
    }

    /**
     * Mark a videoId as played in the current round and remove it from pending queue.
     * @param {string} videoId
     */
    markPlayed(videoId) {
      if (!videoId) return;
      this.played.add(videoId);
      this.lastPlayedId = videoId;
      this.queue = this.queue.filter((id) => id !== videoId);
    }

    /**
     * Return the next unplayed track in the shuffled deck.
     * If the current round is exhausted, starts a new round with Fisher-Yates shuffle.
     * @param {object} [options]
     * @param {string} [options.excludeId]
     * @param {() => number} [options.rng=Math.random]
     * @returns {{ videoId: string, title: string, round: number, restartedRound: boolean } | null}
     */
    nextTrack({ excludeId = null, rng = Math.random } = {}) {
      if (this.allTracks.size === 0) return null;
      let restartedRound = false;

      // Filter out any stale IDs not in allTracks
      this.queue = this.queue.filter((id) => this.allTracks.has(id) && !this.played.has(id));

      if (this.queue.length === 0) {
        // Start a fresh round
        this.played.clear();
        this.round += 1;
        restartedRound = true;
        const allIds = Array.from(this.allTracks.keys());
        this.queue = fisherYatesShuffle(allIds, rng);
        this._avoidImmediateBoundaryRepeat(excludeId || this.lastPlayedId);
      }

      let pickIndex = 0;
      if (excludeId && this.queue.length > 1 && this.queue[0] === excludeId) {
        pickIndex = 1;
      }

      const nextId = this.queue.splice(pickIndex, 1)[0];
      if (!nextId) return null;
      const track = this.allTracks.get(nextId) || { videoId: nextId, title: nextId };
      return {
        videoId: track.videoId,
        title: track.title,
        round: this.round,
        restartedRound,
      };
    }

    /**
     * Force a fresh reshuffle of all known tracks (optionally keeping current track played).
     * @param {string|null} [currentVideoId=null]
     * @param {() => number} [rng=Math.random]
     */
    reshuffleAll(currentVideoId = null, rng = Math.random) {
      this.played.clear();
      const allIds = Array.from(this.allTracks.keys());
      const pool = currentVideoId ? allIds.filter((id) => id !== currentVideoId) : allIds;
      if (currentVideoId && this.allTracks.has(currentVideoId)) {
        this.played.add(currentVideoId);
        this.lastPlayedId = currentVideoId;
      }
      this.queue = fisherYatesShuffle(pool, rng);
      this._avoidImmediateBoundaryRepeat(currentVideoId);
    }

    _avoidImmediateBoundaryRepeat(avoidId = this.lastPlayedId) {
      if (avoidId && this.queue.length > 1 && this.queue[0] === avoidId) {
        const swapIdx = 1 + Math.floor(this.queue.length / 2);
        const target = Math.min(swapIdx, this.queue.length - 1);
        const tmp = this.queue[0];
        this.queue[0] = this.queue[target];
        this.queue[target] = tmp;
      }
    }

    getStats() {
      const total = this.allTracks.size;
      const remaining = this.queue.length;
      const playedCount = Math.min(total, this.played.size);
      return {
        playlistId: this.playlistId,
        total,
        playedCount,
        remaining,
        round: this.round,
        nextPreview: this.queue.slice(0, 5).map((id) => {
          const t = this.allTracks.get(id);
          return { videoId: id, title: t ? t.title : id };
        }),
      };
    }

    serialize() {
      return {
        playlistId: this.playlistId,
        allTracks: Array.from(this.allTracks.values()),
        queue: this.queue.slice(),
        played: Array.from(this.played),
        round: this.round,
        lastPlayedId: this.lastPlayedId,
      };
    }
  }

  /**
   * Select a fresh next video from YouTube Autoplay / Up Next candidates,
   * filtering out the current video and anything inside the cooldown window.
   *
   * @param {Array<{videoId: string, title?: string, watchedPercent?: number}>} candidates
   * @param {Array<{videoId: string, timestamp: number}>} history
   * @param {object} [options]
   * @returns {{ candidate: object|null, filteredOutCount: number, reason: string }}
   */
  function pickFreshAutoplayCandidate(
    candidates,
    history = [],
    { currentVideoId = null, config = DEFAULT_CONFIG, now = Date.now(), rng = Math.random } = {}
  ) {
    const cfg = { ...DEFAULT_CONFIG, ...config };
    if (!Array.isArray(candidates) || candidates.length === 0) {
      return { candidate: null, filteredOutCount: 0, reason: 'no_candidates' };
    }

    const seen = new Set();
    const fresh = [];
    let filteredOutCount = 0;

    for (const item of candidates) {
      if (!item || !item.videoId || seen.has(item.videoId)) continue;
      seen.add(item.videoId);

      if (item.videoId === currentVideoId) {
        filteredOutCount += 1;
        continue;
      }

      const cd = checkCooldown(item.videoId, history, cfg, now);
      if (cd.inCooldown) {
        filteredOutCount += 1;
        continue;
      }

      fresh.push(item);
    }

    if (fresh.length === 0) {
      // Fallback: pick the candidate that was played longest ago (never currentVideoId)
      const fallbackPool = candidates.filter(
        (c) => c && c.videoId && c.videoId !== currentVideoId
      );
      if (fallbackPool.length === 0) {
        return { candidate: null, filteredOutCount, reason: 'all_filtered_no_fallback' };
      }
      let oldest = fallbackPool[0];
      let oldestTime = Infinity;
      for (const c of fallbackPool) {
        let lastPlayed = -1;
        for (let i = history.length - 1; i >= 0; i--) {
          if (history[i].videoId === c.videoId) {
            lastPlayed = history[i].timestamp || 0;
            break;
          }
        }
        if (lastPlayed < oldestTime) {
          oldestTime = lastPlayed;
          oldest = c;
        }
      }
      return { candidate: oldest, filteredOutCount, reason: 'fallback_least_recent' };
    }

    // Prefer unwatched videos when available
    const unwatchedFresh = fresh.filter((c) => (c.watchedPercent || 0) < 70);
    const pool = unwatchedFresh.length > 0 ? unwatchedFresh : fresh;

    if (cfg.autoplayPickStrategy === 'first_fresh') {
      return { candidate: pool[0], filteredOutCount, reason: 'first_fresh' };
    }

    // Weighted random among top 5 fresh candidates (keeps relevance while breaking loops)
    const topPool = pool.slice(0, Math.min(5, pool.length));
    const weights = topPool.map((_, idx) => topPool.length - idx);
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    let r = rng() * totalWeight;
    for (let i = 0; i < topPool.length; i++) {
      r -= weights[i];
      if (r <= 0) {
        return { candidate: topPool[i], filteredOutCount, reason: 'weighted_random_fresh' };
      }
    }
    return { candidate: topPool[0], filteredOutCount, reason: 'weighted_random_fresh' };
  }

  /**
   * Compute diagnostic summary metrics from play history and recorded anomalies.
   * @param {Array<object>} history
   * @param {Array<object>} anomalies
   */
  function buildDiagnosticReport(history = [], anomalies = []) {
    const totalPlays = history.length;
    const freq = new Map();
    for (const h of history) {
      if (!h || !h.videoId) continue;
      const existing = freq.get(h.videoId) || {
        videoId: h.videoId,
        title: h.title || h.videoId,
        count: 0,
        lastPlayed: 0,
      };
      existing.count += 1;
      existing.lastPlayed = Math.max(existing.lastPlayed, h.timestamp || 0);
      if (h.title && existing.title === existing.videoId) {
        existing.title = h.title;
      }
      freq.set(h.videoId, existing);
    }

    const uniqueTracks = freq.size;
    const repeatPlays = Math.max(0, totalPlays - uniqueTracks);
    const repeatRate = totalPlays > 0 ? Math.round((repeatPlays / totalPlays) * 1000) / 10 : 0;

    const topRepeated = Array.from(freq.values())
      .filter((x) => x.count > 1)
      .sort((a, b) => b.count - a.count || b.lastPlayed - a.lastPlayed)
      .slice(0, 10);

    const anomalyCounts = {};
    let autoFixedCount = 0;
    for (const a of anomalies) {
      anomalyCounts[a.type] = (anomalyCounts[a.type] || 0) + 1;
      if (a.actionTaken && a.actionTaken !== 'detected_only') {
        autoFixedCount += 1;
      }
    }

    let healthStatus = 'healthy';
    if (repeatRate >= 35 || anomalies.filter((a) => a.severity === 'high').length >= 3) {
      healthStatus = 'looping_detected';
    } else if (repeatRate >= 15 || anomalies.length >= 1) {
      healthStatus = 'minor_repeats';
    }

    return {
      generatedAt: new Date().toISOString(),
      healthStatus,
      totalPlays,
      uniqueTracks,
      repeatPlays,
      repeatRatePercent: repeatRate,
      totalAnomalies: anomalies.length,
      autoFixedCount,
      anomalyCounts,
      topRepeated,
    };
  }

  /**
   * Compare two semantic version strings (e.g. "v1.2.0" vs "1.1.9").
   * Returns 1 if a > b, -1 if a < b, 0 if equal.
   * @param {string} a
   * @param {string} b
   * @returns {-1 | 0 | 1}
   */
  function compareVersions(a, b) {
    const parse = (v) =>
      String(v || '0.0.0')
        .trim()
        .replace(/^v/i, '')
        .split('-')[0]
        .split('.')
        .map((n) => parseInt(n, 10) || 0);
    const pa = parse(a);
    const pb = parse(b);
    const len = Math.max(pa.length, pb.length, 3);
    for (let i = 0; i < len; i++) {
      const na = pa[i] || 0;
      const nb = pb[i] || 0;
      if (na > nb) return 1;
      if (na < nb) return -1;
    }
    return 0;
  }

  return {
    DEFAULT_CONFIG,
    fisherYatesShuffle,
    extractVideoId,
    extractPlaylistId,
    isInfiniteMixPlaylist,
    parsePlaylistTotalCount,
    compareVersions,
    checkCooldown,
    detectAnomalies,
    TrueShuffleDeck,
    pickFreshAutoplayCandidate,
    buildDiagnosticReport,
  };
});


  // ---------- Bundled Bilingual i18n (extension/core/i18n.js) ----------
/**
 * Bilingual i18n Module (Traditional Chinese 'zh-TW' & English 'en')
 * Pure JS UMD module shared by Extension Popup, Content Script, Userscript, and Tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.YTShuffleI18n = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MESSAGES = {
    'zh-TW': {
      appTitle: 'YT 防重複 & 真洗牌',
      appTitleUserscript: 'YT 防重複 & 真洗牌 (Userscript)',
      loadingStatus: '載入狀態中…',
      openYtTab: '請開啟 YouTube 或 YouTube Music 分頁',
      waitingVideo: '等待頁面播放影片…',
      nowPlaying: '播放中：{title}',
      monitoringTab: 'YouTube 分頁監控中',
      reloadTabHint: '請重新整理 YouTube 分頁以啟用監控',
      cannotConnectTab: '無法連線到 YouTube 分頁，請重整頁面',

      statTotalPlays: '總播放',
      statRepeatRate: '重複率',
      statAnomalies: '偵測異常',
      statAutoFixed: '自動修正',

      deckTitle: '真亂數播放清單',
      deckRound: '第 {round} 輪',
      deckPlayed: '已播 {played} / {total} 首',
      deckRemaining: '剩餘 {remaining} 首未播',
      deckNextItem: '接下來 #{idx}：{title}',
      deckLoadingProgress: '⏳ 正在自動捲動載入清單：{loaded} / {expected} 首…',
      deckLoadingUnknown: '⏳ 正在自動捲動載入清單：已抓取 {loaded} 首…',
      deckPartialNotice: '目前僅載入 {loaded} / {expected} 首，可點下方按鈕載入完整清單',

      btnSkipFresh: '跳到下一首未播',
      btnReshuffle: '重新真洗牌',
      btnLoadFull: '完整載入大型清單並真洗牌',
      btnLoadFullPartial: '載入完整清單 ({loaded}/{expected})',
      btnLoading: '清單載入中…',
      btnScrollingLoad: '正在捲動載入完整清單…',
      btnForceSkip: '強制換一首未播',
      btnExportReport: '匯出診斷報告',
      btnOpenRelease: '前往 GitHub 下載更新',
      btnCheckUpdate: '檢查更新',
      btnChecking: '檢查中…',
      btnClearData: '清除所有歷史與偵測紀錄',

      liveControlTitle: '即時控制',
      healthHealthy: '播放健康正常',
      healthMinor: '有零星重複',
      healthLooping: '偵測到高頻循環',

      updateAvailableTitle: '發現新版本',
      updateBannerDesc: '目前版本 v{current}，GitHub 已發布 {latest}，點擊下載最新套件。',
      versionCurrent: '目前版本：v{current}',
      versionUpToDate: '目前已是最新版本 (v{current})',
      versionHasUpdate: '目前 v{current} → 最新 {latest}（可更新）',
      versionChecking: '正在連線 GitHub 檢查版本（目前 v{current}）…',
      versionNoRelease: '目前版本 v{current}（GitHub 尚無正式 Release）',
      versionCheckHttpErr: '檢查失敗 (HTTP {status})',
      versionCheckOffline: '目前 v{current}（無法連線至 GitHub）',

      tabAnomalies: '偵測紀錄',
      tabHistory: '播放歷史',
      tabSettings: '設定',

      emptyAnomalies: '尚未偵測到重複或鬼打牆異常。',
      emptyHistory: '尚無播放紀錄。',
      topRepeatedTitle: '最常重複播放的歌曲',
      timesUnit: '({count} 次) {title}',
      modePlaylist: '清單模式',
      modeAutoplay: '自動播放',

      setDetectOnlyTitle: '僅偵測模式（不自動跳轉）',
      setDetectOnlyDesc: '只記錄重複問題與提醒，不主動切歌',
      setTrueShuffleTitle: '播放清單真亂數洗牌',
      setTrueShuffleDesc: '使用 Fisher-Yates 洗牌，整輪播完前絕不重複',
      setAutoLoadTitle: '自動載入大型清單（>100 首）',
      setAutoLoadDesc: '自動捲動抓取完整播放清單再洗牌（略過無限 Mix）',
      setAutoplayGuardTitle: '自動播放防重複導向',
      setAutoplayGuardDesc: '自動避開近期播過的歌曲，改播新鮮推薦',
      setClearLoopTitle: '自動解除單曲循環 (loop)',
      setClearLoopDesc: '偵測到影片 loop 屬性開啟時自動關閉',
      setShowToastTitle: '顯示畫面左下角提示',
      setShowToastDesc: '攔截重複或切歌時顯示短暫通知',
      setCooldownTracksTitle: '防重複冷卻首數',
      setCooldownTracksDesc: '最近 N 首內不重複播放',
      setCooldownMinutesTitle: '防重複冷卻時間（分鐘）',
      setCooldownMinutesDesc: '設為 0 表示僅依首數判斷',
      setVersionTitle: '版本與更新檢查',
      masterSwitchTooltip: '總開關',

      type_immediate_repeat: '連續重播',
      type_ping_pong_loop: '雙曲來回循環',
      type_short_cycle_loop: '小範圍鬼打牆',
      type_shuffle_stagnation: '亂數洗牌停滯',
      type_cooldown_repeat: '冷卻期內重播',
      type_video_loop_flag: '單曲循環鎖定',

      action_skipped_to_unplayed: '已改播未播清單曲',
      action_rerouted_autoplay: '已導向新鮮推薦',
      action_cleared_loop: '已解除單曲循環',
      action_detected_only: '僅偵測紀錄',

      // Content script toasts
      toastRateLimitedTitle: '防循環保護已暫緩',
      toastRateLimitedDetail: '15 秒內已連續切換 3 次，暫停自動跳轉以避免異常',
      toastTrueShuffleNext: '真亂數下一首：{title}（第 {round} 輪，剩餘 {remaining} 首）',
      toastAutoplayReroute: '已避開 {filtered} 首近期重播，切換至：{title}',
      toastLoopClearedTitle: '已解除單曲循環',
      toastLoopClearedDetail: '偵測到播放器 loop 屬性開啟，已自動關閉',
      toastShuffleContinue: '真亂數洗牌接續播放',
      toastInterceptAutoplay: '攔截自動播放重播',
      toastRepeatFixed: '偵測到重複播放，已自動解決',
      toastRepeatDetectOnly: '偵測到重複播放異常（僅偵測模式）',
      toastManualSkip: '手動觸發：跳至未播歌曲',
      toastReshuffledTitle: '真亂數重新洗牌完成',
      toastReshuffledDetail: '已重新洗牌 {total} 首歌曲',
      toastInfiniteMixTitle: '此為無限自動合輯 (Mix)',
      toastInfiniteMixDetail: 'YouTube Mix 沒有固定長度，無需預載完整清單',
      toastNoPanelTitle: '找不到播放清單面板',
      toastNoPanelDetail: '請確認播放清單側欄已展開後再試一次',
      toastLoadingPlaylistTitle: '正在完整載入大型播放清單…',
      toastLoadingPlaylistKnown: '目前 {loaded} / {expected} 首，自動捲動抓取剩餘曲目',
      toastLoadingPlaylistUnknown: '目前已載入 {loaded} 首，正在抓取更多曲目',
      toastLoadedPlaylistTitle: '大型播放清單載入完成！',
      toastLoadedPlaylistDetail: '已收錄共 {total} 首歌曲並完成無重複真洗牌',

      // Userscript panel
      usStatsLine: '總播放 {plays} ｜ 重複率 {rate}% ｜ 異常 {anomalies} ｜ 已修正 {fixed}',
      usDeckLine: '真洗牌清單：已播 {played} / {total} 首（第 {round} 輪，剩餘 {remaining} 首）',
      usStateEnabled: '狀態：已啟用（點擊停用）',
      usStateDisabled: '狀態：已停用（點擊啟用）',
      usModeDetectOnly: '模式：僅偵測（點擊改為自動修正）',
      usModeAutoFix: '模式：自動偵測並修正（點擊改僅偵測）',
      usCheckUpdate: '檢查 GitHub 新版本 (目前 v{version})',
      usConfirmUpdate: '發現新版本 {latest}（目前 v{current}），是否開啟下載更新？',
      usAlreadyLatest: '目前已是最新版本 (v{current})！',
      usCheckFailed: '檢查版本失敗 (HTTP {status})',
      usOffline: '無法連線至 GitHub 檢查版本：{error}',
    },
    en: {
      appTitle: 'YT Anti-Repeat & Shuffle',
      appTitleUserscript: 'YT Anti-Repeat & Shuffle (Userscript)',
      loadingStatus: 'Loading status…',
      openYtTab: 'Open a YouTube or YouTube Music tab',
      waitingVideo: 'Waiting for video playback…',
      nowPlaying: 'Playing: {title}',
      monitoringTab: 'Monitoring YouTube tab',
      reloadTabHint: 'Refresh your YouTube tab to activate monitoring',
      cannotConnectTab: 'Cannot reach YouTube tab—please refresh the page',

      statTotalPlays: 'Plays',
      statRepeatRate: 'Repeat',
      statAnomalies: 'Loops',
      statAutoFixed: 'Fixed',

      deckTitle: 'True Shuffle Playlist',
      deckRound: 'Round {round}',
      deckPlayed: 'Played {played} / {total}',
      deckRemaining: '{remaining} unplayed',
      deckNextItem: 'Up next #{idx}: {title}',
      deckLoadingProgress: '⏳ Auto-scrolling playlist: {loaded} / {expected}…',
      deckLoadingUnknown: '⏳ Auto-scrolling playlist: {loaded} loaded…',
      deckPartialNotice: 'Loaded {loaded} / {expected} tracks — click below to load all',

      btnSkipFresh: 'Next Unplayed',
      btnReshuffle: 'Reshuffle Deck',
      btnLoadFull: 'Load Full Playlist & Shuffle',
      btnLoadFullPartial: 'Load Full Playlist ({loaded}/{expected})',
      btnLoading: 'Loading playlist…',
      btnScrollingLoad: 'Scrolling to load full playlist…',
      btnForceSkip: 'Skip to Fresh Track',
      btnExportReport: 'Export Report',
      btnOpenRelease: 'Download Update on GitHub',
      btnCheckUpdate: 'Check Update',
      btnChecking: 'Checking…',
      btnClearData: 'Clear All History & Logs',

      liveControlTitle: 'Quick Actions',
      healthHealthy: 'Playback Healthy',
      healthMinor: 'Minor Repeats',
      healthLooping: 'Looping Detected',

      updateAvailableTitle: 'Update Available',
      updateBannerDesc: 'Current v{current} → GitHub {latest} is out. Click to download.',
      versionCurrent: 'Current version: v{current}',
      versionUpToDate: 'Up to date (v{current})',
      versionHasUpdate: 'Current v{current} → Latest {latest} (Update)',
      versionChecking: 'Checking GitHub releases (v{current})…',
      versionNoRelease: 'Current v{current} (No GitHub Release yet)',
      versionCheckHttpErr: 'Check failed (HTTP {status})',
      versionCheckOffline: 'Current v{current} (Offline)',

      tabAnomalies: 'Anomalies',
      tabHistory: 'History',
      tabSettings: 'Settings',

      emptyAnomalies: 'No repeat or loop anomalies detected yet.',
      emptyHistory: 'No playback history yet.',
      topRepeatedTitle: 'Most Repeated Tracks',
      timesUnit: '({count}x) {title}',
      modePlaylist: 'Playlist',
      modeAutoplay: 'Autoplay',

      setDetectOnlyTitle: 'Detect-Only Mode',
      setDetectOnlyDesc: 'Log anomalies and notify without auto-skipping',
      setTrueShuffleTitle: 'Playlist True Shuffle',
      setTrueShuffleDesc: 'Fisher-Yates shuffle with zero repeats per full round',
      setAutoLoadTitle: 'Auto-Load Large Playlists (>100)',
      setAutoLoadDesc: 'Scroll to collect all tracks before shuffling (skips Mixes)',
      setAutoplayGuardTitle: 'Autoplay Anti-Repeat Guard',
      setAutoplayGuardDesc: 'Filter recently played tracks out of Up Next',
      setClearLoopTitle: 'Auto-Clear Video Loop',
      setClearLoopDesc: 'Disable unexpected <video loop> flags automatically',
      setShowToastTitle: 'Show On-Page Toast Alerts',
      setShowToastDesc: 'Display brief bottom-left notifications on fixes',
      setCooldownTracksTitle: 'Cooldown Tracks',
      setCooldownTracksDesc: 'Avoid repeating tracks played within last N songs',
      setCooldownMinutesTitle: 'Cooldown Minutes',
      setCooldownMinutesDesc: 'Set to 0 to use track count only',
      setVersionTitle: 'Version & Updates',
      masterSwitchTooltip: 'Master Switch',

      type_immediate_repeat: 'Immediate Repeat',
      type_ping_pong_loop: 'Ping-Pong Loop',
      type_short_cycle_loop: 'Short-Cycle Loop',
      type_shuffle_stagnation: 'Shuffle Stagnation',
      type_cooldown_repeat: 'Cooldown Repeat',
      type_video_loop_flag: 'Video Loop Flag',

      action_skipped_to_unplayed: 'Switched to Unplayed',
      action_rerouted_autoplay: 'Rerouted Autoplay',
      action_cleared_loop: 'Cleared Loop Flag',
      action_detected_only: 'Detected Only',

      // Content script toasts
      toastRateLimitedTitle: 'Anti-Thrash Guard Paused',
      toastRateLimitedDetail: '3 auto-skips in 15s — pausing briefly to prevent loops',
      toastTrueShuffleNext: 'True Shuffle next: {title} (Round {round}, {remaining} left)',
      toastAutoplayReroute: 'Avoided {filtered} recent repeats → {title}',
      toastLoopClearedTitle: 'Cleared Single-Track Loop',
      toastLoopClearedDetail: 'Detected <video loop> flag active and disabled it',
      toastShuffleContinue: 'True Shuffle Next Track',
      toastInterceptAutoplay: 'Blocked Autoplay Repeat',
      toastRepeatFixed: 'Repeat Detected & Auto-Fixed',
      toastRepeatDetectOnly: 'Repeat Anomaly Detected (Detect-Only)',
      toastManualSkip: 'Manual Skip to Fresh Track',
      toastReshuffledTitle: 'True Shuffle Reshuffled',
      toastReshuffledDetail: 'Reshuffled {total} tracks cleanly',
      toastInfiniteMixTitle: 'Infinite YouTube Mix',
      toastInfiniteMixDetail: 'YouTube Mix has no fixed end; full preload skipped',
      toastNoPanelTitle: 'Playlist Panel Not Found',
      toastNoPanelDetail: 'Expand the playlist sidebar and try again',
      toastLoadingPlaylistTitle: 'Loading Large Playlist…',
      toastLoadingPlaylistKnown: 'Loaded {loaded} / {expected} tracks — scrolling for more',
      toastLoadingPlaylistUnknown: 'Loaded {loaded} tracks — scrolling for more',
      toastLoadedPlaylistTitle: 'Large Playlist Loaded!',
      toastLoadedPlaylistDetail: 'Collected {total} tracks and built True Shuffle deck',

      // Userscript panel
      usStatsLine: 'Plays {plays} | Repeat {rate}% | Loops {anomalies} | Fixed {fixed}',
      usDeckLine: 'True Shuffle: {played} / {total} (Round {round}, {remaining} left)',
      usStateEnabled: 'Status: Enabled (Click to Pause)',
      usStateDisabled: 'Status: Paused (Click to Enable)',
      usModeDetectOnly: 'Mode: Detect-Only (Click for Auto-Fix)',
      usModeAutoFix: 'Mode: Auto-Fix Active (Click for Detect-Only)',
      usCheckUpdate: 'Check GitHub Update (v{version})',
      usConfirmUpdate: 'New version {latest} is available (current v{current}). Download update now?',
      usAlreadyLatest: 'You are on the latest version (v{current})!',
      usCheckFailed: 'Update check failed (HTTP {status})',
      usOffline: 'Cannot reach GitHub: {error}',
    },
  };

  function normalizeLang(lang) {
    if (!lang || typeof lang !== 'string') return 'zh-TW';
    return lang.toLowerCase().startsWith('en') ? 'en' : 'zh-TW';
  }

  function t(lang, key, params = null) {
    const code = normalizeLang(lang);
    const dict = MESSAGES[code] || MESSAGES['zh-TW'];
    let str = Object.prototype.hasOwnProperty.call(dict, key)
      ? dict[key]
      : MESSAGES['zh-TW'][key] || key;
    if (params && typeof params === 'object') {
      for (const [k, v] of Object.entries(params)) {
        str = str.replaceAll(`{${k}}`, String(v ?? ''));
      }
    }
    return str;
  }

  return {
    MESSAGES,
    normalizeLang,
    t,
  };
});


  // ---------- Bundled Content Controller (extension/content.js) ----------
/**
 * Content Script for YouTube & YouTube Music
 * Detects autoplay/shuffle repeat loops and resolves them via:
 * 1) Fisher-Yates True Shuffle Deck for playlists
 * 2) Autoplay Anti-Repeat candidate rerouting
 * 3) Accidental <video loop> detection & clearing
 */
(function () {
  'use strict';

  const Engine = window.YTShuffleEngine;
  const I18n = window.YTShuffleI18n;
  if (!Engine) {
    console.error('[YT-AntiRepeat] Engine failed to load.');
    return;
  }
  const tr = (key, params) => (I18n ? I18n.t(config.language, key, params) : key);

  const STORAGE_KEYS = {
    CONFIG: 'yt_ar_config',
    HISTORY: 'yt_ar_history',
    ANOMALIES: 'yt_ar_anomalies',
    DECKS: 'yt_ar_decks',
  };

  const isYTMusic = location.hostname === 'music.youtube.com';

  let config = { ...Engine.DEFAULT_CONFIG };
  let history = [];
  let anomalies = [];
  let decksMap = {}; // playlistId -> serialized deck
  let activeDeck = null;

  let currentVideoId = null;
  let currentPlaylistId = null;
  let lastHandledVideoKey = null;
  let preEndTriggeredForId = null;
  let lastManualClickAt = 0;
  let autoSkipTimestamps = [];
  let attachedVideoEl = null;
  const autoLoadedPlaylists = new Set();
  let playlistLoadState = {
    inProgress: false,
    playlistId: null,
    loaded: 0,
    expected: null,
  };

  // ---------- Storage Helpers ----------

  async function loadState() {
    try {
      const data = await chrome.storage.local.get([
        STORAGE_KEYS.CONFIG,
        STORAGE_KEYS.HISTORY,
        STORAGE_KEYS.ANOMALIES,
        STORAGE_KEYS.DECKS,
      ]);
      config = { ...Engine.DEFAULT_CONFIG, ...(data[STORAGE_KEYS.CONFIG] || {}) };
      history = Array.isArray(data[STORAGE_KEYS.HISTORY]) ? data[STORAGE_KEYS.HISTORY] : [];
      anomalies = Array.isArray(data[STORAGE_KEYS.ANOMALIES]) ? data[STORAGE_KEYS.ANOMALIES] : [];
      decksMap = data[STORAGE_KEYS.DECKS] && typeof data[STORAGE_KEYS.DECKS] === 'object'
        ? data[STORAGE_KEYS.DECKS]
        : {};
    } catch (err) {
      console.warn('[YT-AntiRepeat] Failed to load state:', err);
    }
  }

  async function saveHistoryAndAnomalies() {
    try {
      if (history.length > config.maxHistorySize) {
        history = history.slice(-config.maxHistorySize);
      }
      if (anomalies.length > config.maxAnomaliesSize) {
        anomalies = anomalies.slice(-config.maxAnomaliesSize);
      }
      await chrome.storage.local.set({
        [STORAGE_KEYS.HISTORY]: history,
        [STORAGE_KEYS.ANOMALIES]: anomalies,
      });
    } catch (err) {
      console.warn('[YT-AntiRepeat] Failed to save history:', err);
    }
  }

  async function saveActiveDeck() {
    if (!activeDeck) return;
    try {
      decksMap[activeDeck.playlistId] = activeDeck.serialize();
      // Keep at most 15 playlists cached in storage
      const keys = Object.keys(decksMap);
      if (keys.length > 15) {
        for (const k of keys.slice(0, keys.length - 15)) {
          if (k !== activeDeck.playlistId) delete decksMap[k];
        }
      }
      await chrome.storage.local.set({ [STORAGE_KEYS.DECKS]: decksMap });
    } catch (err) {
      console.warn('[YT-AntiRepeat] Failed to save deck:', err);
    }
  }

  // ---------- Toast HUD ----------

  let toastTimer = null;
  function showToast(title, detail, level = 'info') {
    if (!config.showToast) return;
    let el = document.getElementById('yt-ar-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'yt-ar-toast';
      Object.assign(el.style, {
        position: 'fixed',
        left: '20px',
        bottom: '24px',
        zIndex: '2147483647',
        maxWidth: '360px',
        padding: '12px 16px',
        borderRadius: '14px',
        background: 'rgba(15, 20, 34, 0.78)',
        color: '#f8fafc',
        fontFamily: '"Inter", system-ui, -apple-system, "Segoe UI", "Microsoft JhengHei", sans-serif',
        fontSize: '13px',
        lineHeight: '1.45',
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.22), 0 14px 36px rgba(0, 0, 0, 0.5)',
        border: '1px solid rgba(255, 255, 255, 0.16)',
        borderLeft: '4px solid #10b981',
        backdropFilter: 'blur(20px) saturate(165%)',
        WebkitBackdropFilter: 'blur(20px) saturate(165%)',
        transition: 'opacity 0.25s cubic-bezier(0.22, 1, 0.36, 1), transform 0.25s cubic-bezier(0.22, 1, 0.36, 1)',
        opacity: '0',
        transform: 'translateY(8px)',
        pointerEvents: 'auto',
        cursor: 'pointer',
      });
      el.addEventListener('click', () => {
        el.style.opacity = '0';
      });
      document.body.appendChild(el);
    }

    const accent =
      level === 'warn' ? '#f59e0b' : level === 'error' ? '#ef4444' : '#10b981';
    el.style.borderLeftColor = accent;
    el.textContent = '';

    const titleEl = document.createElement('div');
    titleEl.style.fontWeight = '600';
    titleEl.style.marginBottom = detail ? '2px' : '0';
    titleEl.textContent = title;
    el.appendChild(titleEl);

    if (detail) {
      const detailEl = document.createElement('div');
      detailEl.style.color = '#d1d5db';
      detailEl.style.fontSize = '12px';
      detailEl.textContent = detail;
      el.appendChild(detailEl);
    }

    requestAnimationFrame(() => {
      el.style.opacity = '1';
      el.style.transform = 'translateY(0)';
    });

    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
    }, 4000);
  }

  // ---------- DOM Scrapers (YouTube + YouTube Music) ----------

  function getCurrentTrackTitle(videoId) {
    if (isYTMusic) {
      const el = document.querySelector('ytmusic-player-bar .title');
      if (el && el.textContent.trim()) return el.textContent.trim();
    } else {
      const selectors = [
        'h1.ytd-watch-metadata yt-formatted-string',
        'h1.title yt-formatted-string',
        '#title h1 yt-formatted-string',
      ];
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (el && el.textContent.trim()) return el.textContent.trim();
      }
    }
    const docTitle = (document.title || '').replace(/\s*-\s*YouTube(\s+Music)?\s*$/i, '').trim();
    return docTitle || videoId || 'Unknown';
  }

  function scrapePlaylistTracks() {
    const tracks = [];
    const seen = new Set();

    if (isYTMusic) {
      const items = document.querySelectorAll('ytmusic-player-queue-item');
      items.forEach((item, index) => {
        const link = item.querySelector('a[href*="watch?v="]');
        const titleEl = item.querySelector('.song-title');
        const vid = link ? Engine.extractVideoId(link.getAttribute('href')) : null;
        if (vid && !seen.has(vid)) {
          seen.add(vid);
          tracks.push({
            videoId: vid,
            title: titleEl ? titleEl.textContent.trim() : vid,
            index,
          });
        }
      });
      return tracks;
    }

    const panelItems = document.querySelectorAll(
      'ytd-playlist-panel-video-renderer, ytd-playlist-video-renderer'
    );
    panelItems.forEach((item, index) => {
      const link = item.querySelector('a#wc-endpoint, a#video-title, a[href*="/watch?v="]');
      if (!link) return;
      const vid = Engine.extractVideoId(link.getAttribute('href'));
      if (!vid || seen.has(vid)) return;
      seen.add(vid);
      const titleEl = item.querySelector('#video-title');
      const title =
        (titleEl && (titleEl.getAttribute('title') || titleEl.textContent.trim())) || vid;
      tracks.push({ videoId: vid, title, index });
    });

    return tracks;
  }

  function getExpectedPlaylistTotal() {
    if (isYTMusic) return null;
    const selectors = [
      'ytd-playlist-panel-renderer .index-message-wrapper',
      'ytd-playlist-panel-renderer .index-message',
      'ytd-playlist-panel-renderer #publisher-container',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.textContent) {
        const parsed = Engine.parsePlaylistTotalCount(el.textContent);
        if (parsed) return parsed;
      }
    }
    return null;
  }

  function getPlaylistScrollContainer() {
    if (isYTMusic) {
      return (
        document.querySelector('ytmusic-player-queue #contents') ||
        document.querySelector('ytmusic-player-queue')
      );
    }
    return (
      document.querySelector('ytd-playlist-panel-renderer #items.playlist-items') ||
      document.querySelector('ytd-playlist-panel-renderer #items')
    );
  }

  function hasPlaylistContinuationSpinner(container) {
    if (!container) return false;
    return Boolean(
      container.querySelector('ytd-continuation-item-renderer, tp-yt-paper-spinner, .ytmusic-continuation-item-renderer')
    );
  }

  /**
   * Automatically scroll the playlist panel to load all tracks (>100 songs)
   * before building/reshuffling the True Shuffle deck.
   */
  async function loadFullPlaylist({ reshuffleAfter = false, manual = false } = {}) {
    const playlistId = currentPlaylistId;
    if (!playlistId) return { ok: false, reason: 'not_in_playlist' };

    if (Engine.isInfiniteMixPlaylist(playlistId)) {
      if (manual) {
        showToast(tr('toastInfiniteMixTitle'), tr('toastInfiniteMixDetail'), 'warn');
      }
      return { ok: false, reason: 'infinite_mix' };
    }

    if (playlistLoadState.inProgress) {
      return { ok: false, reason: 'already_loading', state: { ...playlistLoadState } };
    }

    const container = getPlaylistScrollContainer();
    if (!container) {
      if (manual) {
        showToast(tr('toastNoPanelTitle'), tr('toastNoPanelDetail'), 'warn');
      }
      return { ok: false, reason: 'no_container' };
    }

    const maxTracks = Math.max(100, config.maxPlaylistLoadTracks || 1000);
    const expected = getExpectedPlaylistTotal();
    let tracks = scrapePlaylistTracks();

    if (!manual && expected && tracks.length >= expected) {
      autoLoadedPlaylists.add(playlistId);
      return { ok: true, alreadyComplete: true, total: tracks.length };
    }

    const savedScrollTop = container.scrollTop;
    playlistLoadState = {
      inProgress: true,
      playlistId,
      loaded: tracks.length,
      expected,
    };

    showToast(
      tr('toastLoadingPlaylistTitle'),
      expected
        ? tr('toastLoadingPlaylistKnown', { loaded: tracks.length, expected })
        : tr('toastLoadingPlaylistUnknown', { loaded: tracks.length }),
      'info'
    );

    let stagnantRounds = 0;
    let lastCount = tracks.length;
    const maxIterations = 45;

    try {
      for (let i = 0; i < maxIterations; i++) {
        // Abort if user navigated to another playlist
        if (currentPlaylistId !== playlistId) break;

        container.scrollTop = container.scrollHeight;
        await new Promise((r) => setTimeout(r, 650));

        tracks = scrapePlaylistTracks();
        playlistLoadState.loaded = tracks.length;
        const latestExpected = getExpectedPlaylistTotal() || expected;
        playlistLoadState.expected = latestExpected;

        if (tracks.length >= maxTracks) break;
        if (latestExpected && tracks.length >= latestExpected) break;

        if (tracks.length > lastCount) {
          lastCount = tracks.length;
          stagnantRounds = 0;
        } else {
          stagnantRounds += 1;
          const spinnerActive = hasPlaylistContinuationSpinner(container);
          if (stagnantRounds >= (spinnerActive ? 5 : 3)) {
            break;
          }
        }
      }
    } finally {
      // Restore user's scroll position
      container.scrollTop = savedScrollTop;
      playlistLoadState.inProgress = false;
      autoLoadedPlaylists.add(playlistId);
    }

    const deck = ensureActiveDeck(playlistId);
    if (deck && tracks.length > 0) {
      const added = deck.syncTracks(tracks);
      if (reshuffleAfter || (added > 0 && deck.played.size <= 1)) {
        deck.reshuffleAll(currentVideoId);
      }
      await saveActiveDeck();
      showToast(
        tr('toastLoadedPlaylistTitle'),
        tr('toastLoadedPlaylistDetail', { total: deck.allTracks.size }),
        'info'
      );
      return {
        ok: true,
        total: deck.allTracks.size,
        added,
        deckStats: deck.getStats(),
      };
    }

    return { ok: true, total: tracks.length, added: 0 };
  }

  function maybeAutoLoadLargePlaylist(playlistId) {
    if (!playlistId || !config.enabled || !config.trueShuffleEnabled || !config.autoLoadLargePlaylist) {
      return;
    }
    if (autoLoadedPlaylists.has(playlistId) || playlistLoadState.inProgress) return;
    if (Engine.isInfiniteMixPlaylist(playlistId)) return;

    const container = getPlaylistScrollContainer();
    if (!container) return;

    const scraped = scrapePlaylistTracks();
    const expected = getExpectedPlaylistTotal();
    const needsMore =
      (expected && expected > 100 && scraped.length < expected) ||
      (scraped.length >= 90 && hasPlaylistContinuationSpinner(container));

    if (needsMore) {
      loadFullPlaylist({ reshuffleAfter: false, manual: false });
    } else if (expected && scraped.length >= expected) {
      autoLoadedPlaylists.add(playlistId);
    }
  }

  function scrapeAutoplayCandidates() {
    const candidates = [];
    const seen = new Set();

    if (isYTMusic) {
      return scrapePlaylistTracks();
    }

    const container =
      document.querySelector('#secondary #related') ||
      document.querySelector('ytd-watch-next-secondary-results-renderer') ||
      document.querySelector('#secondary');
    if (!container) return candidates;

    const links = container.querySelectorAll('a[href*="/watch?v="]');
    for (const link of links) {
      const href = link.getAttribute('href');
      const vid = Engine.extractVideoId(href);
      if (!vid || seen.has(vid)) continue;
      // Skip playlist links inside sidebar if they point to mixes without a fresh video
      const card = link.closest(
        'ytd-compact-video-renderer, yt-lockup-view-model, ytd-compact-radio-renderer'
      );
      if (!card) continue;

      seen.add(vid);
      const titleEl =
        card.querySelector('#video-title') ||
        card.querySelector('.yt-lockup-metadata-view-model-wiz__title') ||
        card.querySelector('h3');
      const title =
        (titleEl && (titleEl.getAttribute('title') || titleEl.textContent.trim())) || vid;

      let watchedPercent = 0;
      const progressBar = card.querySelector('#progress, .ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment');
      if (progressBar && progressBar.style && progressBar.style.width) {
        const parsed = parseFloat(progressBar.style.width);
        if (!Number.isNaN(parsed)) watchedPercent = parsed;
      }

      candidates.push({ videoId: vid, title, watchedPercent });
    }

    return candidates;
  }

  // ---------- Navigation & Safety ----------

  function canAutoSkipNow() {
    const now = Date.now();
    autoSkipTimestamps = autoSkipTimestamps.filter((ts) => now - ts < 15000);
    return autoSkipTimestamps.length < 3;
  }

  function recordAutoSkip() {
    autoSkipTimestamps.push(Date.now());
  }

  function navigateToVideo(videoId, playlistId = null) {
    if (!videoId) return false;
    recordAutoSkip();

    if (isYTMusic) {
      // Try clicking the matching queue item first for seamless SPA transition
      const queueItems = document.querySelectorAll('ytmusic-player-queue-item');
      for (const item of queueItems) {
        const link = item.querySelector('a[href*="watch?v="]');
        if (link && Engine.extractVideoId(link.getAttribute('href')) === videoId) {
          const playBtn = item.querySelector('ytmusic-play-button-renderer') || item;
          playBtn.click();
          return true;
        }
      }
      const targetUrl = playlistId
        ? `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}&list=${encodeURIComponent(playlistId)}`
        : `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
      location.href = targetUrl;
      return true;
    }

    // On YouTube web, try clicking the playlist item if present for instant SPA switch
    if (playlistId) {
      const panelLinks = document.querySelectorAll(
        'ytd-playlist-panel-video-renderer a#wc-endpoint'
      );
      for (const link of panelLinks) {
        if (Engine.extractVideoId(link.getAttribute('href')) === videoId) {
          link.click();
          return true;
        }
      }
    }

    const url = new URL('https://www.youtube.com/watch');
    url.searchParams.set('v', videoId);
    if (playlistId) url.searchParams.set('list', playlistId);
    location.href = url.toString();
    return true;
  }

  // ---------- Deck Sync ----------

  function ensureActiveDeck(playlistId) {
    if (!playlistId) {
      activeDeck = null;
      return null;
    }
    if (!activeDeck || activeDeck.playlistId !== playlistId) {
      activeDeck = new Engine.TrueShuffleDeck(playlistId, decksMap[playlistId] || null);
    }
    const scraped = scrapePlaylistTracks();
    if (scraped.length > 0) {
      const added = activeDeck.syncTracks(scraped);
      if (added > 0) saveActiveDeck();
    }
    return activeDeck;
  }

  // ---------- Core Resolution Actions ----------

  async function jumpToNextFreshTrack(reasonLabel = null) {
    const label = reasonLabel || tr('toastShuffleContinue');
    if (!canAutoSkipNow()) {
      showToast(tr('toastRateLimitedTitle'), tr('toastRateLimitedDetail'), 'warn');
      return { ok: false, reason: 'rate_limited' };
    }

    // 1. Playlist True Shuffle
    if (currentPlaylistId && config.trueShuffleEnabled) {
      const deck = ensureActiveDeck(currentPlaylistId);
      if (deck && deck.allTracks.size > 1) {
        const next = deck.nextTrack({ excludeId: currentVideoId });
        if (next && next.videoId) {
          await saveActiveDeck();
          showToast(
            label,
            tr('toastTrueShuffleNext', {
              title: next.title,
              round: next.round,
              remaining: deck.queue.length,
            }),
            'info'
          );
          navigateToVideo(next.videoId, currentPlaylistId);
          return { ok: true, mode: 'true_shuffle', next };
        }
      }
    }

    // 2. Autoplay Anti-Repeat Guard
    if (config.autoplayGuardEnabled) {
      const candidates = scrapeAutoplayCandidates();
      const pick = Engine.pickFreshAutoplayCandidate(candidates, history, {
        currentVideoId,
        config,
      });
      if (pick.candidate && pick.candidate.videoId) {
        showToast(
          label,
          tr('toastAutoplayReroute', {
            filtered: pick.filteredOutCount,
            title: pick.candidate.title,
          }),
          'info'
        );
        navigateToVideo(pick.candidate.videoId, null);
        return { ok: true, mode: 'autoplay_guard', next: pick.candidate };
      }
    }

    return { ok: false, reason: 'no_fresh_target' };
  }

  // ---------- Video Playback & Navigation Monitoring ----------

  function bindVideoElement() {
    const video = document.querySelector('video');
    if (!video || video === attachedVideoEl) return;
    attachedVideoEl = video;

    video.addEventListener('timeupdate', () => {
      if (!config.enabled || config.detectOnly || !currentVideoId) return;
      if (!video.duration || !Number.isFinite(video.duration) || video.duration < 5) return;

      // Clear accidental <video loop> during playback
      if (config.clearAccidentalLoop && video.loop) {
        video.loop = false;
        showToast(tr('toastLoopClearedTitle'), tr('toastLoopClearedDetail'), 'warn');
      }

      const remaining = video.duration - video.currentTime;
      if (remaining <= 1.2 && remaining > 0 && preEndTriggeredForId !== currentVideoId) {
        // Intercept before YouTube's broken shuffle/autoplay takes over
        const shouldTakeOverPlaylist =
          Boolean(currentPlaylistId) && config.trueShuffleEnabled && activeDeck && activeDeck.allTracks.size > 1;
        const shouldTakeOverAutoplay =
          !currentPlaylistId && config.autoplayGuardEnabled;

        if (shouldTakeOverPlaylist) {
          preEndTriggeredForId = currentVideoId;
          jumpToNextFreshTrack(tr('toastShuffleContinue'));
        } else if (shouldTakeOverAutoplay) {
          // Check if YouTube's default next candidate is in cooldown; if so, proactively reroute
          const candidates = scrapeAutoplayCandidates();
          if (candidates.length > 0) {
            const topNext = candidates[0];
            const cd = Engine.checkCooldown(topNext.videoId, history, config);
            if (cd.inCooldown || topNext.videoId === currentVideoId) {
              preEndTriggeredForId = currentVideoId;
              jumpToNextFreshTrack(tr('toastInterceptAutoplay'));
            }
          }
        }
      }
    });

    video.addEventListener('ended', () => {
      if (!config.enabled || config.detectOnly || !currentVideoId) return;
      if (preEndTriggeredForId === currentVideoId) return;
      if (currentPlaylistId && config.trueShuffleEnabled && activeDeck && activeDeck.allTracks.size > 1) {
        preEndTriggeredForId = currentVideoId;
        jumpToNextFreshTrack(tr('toastShuffleContinue'));
      }
    });
  }

  async function handleTrackChange() {
    const videoId = Engine.extractVideoId(location.href);
    const playlistId = Engine.extractPlaylistId(location.href);
    if (!videoId) return;

    const trackKey = `${videoId}::${playlistId || ''}`;
    if (trackKey === lastHandledVideoKey) return;
    lastHandledVideoKey = trackKey;
    currentVideoId = videoId;
    currentPlaylistId = playlistId;
    preEndTriggeredForId = null;

    bindVideoElement();

    // Small delay so YouTube finishes updating the DOM title & playlist panel
    await new Promise((r) => setTimeout(r, 700));
    if (Engine.extractVideoId(location.href) !== videoId) return;

    const title = getCurrentTrackTitle(videoId);
    const video = document.querySelector('video');
    const videoLoopFlag = Boolean(video && video.loop);

    const deck = ensureActiveDeck(playlistId);
    const playlistSize = deck ? deck.allTracks.size : null;
    const unplayedCount = deck ? deck.queue.length : null;

    const isManualClick = Date.now() - lastManualClickAt < 2500;
    const now = Date.now();

    const detection = Engine.detectAnomalies(
      {
        videoId,
        title,
        playlistId,
        timestamp: now,
        videoLoopFlag,
        playlistSize,
        unplayedCount,
      },
      history,
      config
    );

    let actionTaken = 'detected_only';

    if (videoLoopFlag && config.enabled && !config.detectOnly && config.clearAccidentalLoop && video) {
      video.loop = false;
      actionTaken = 'cleared_loop';
    }

    if (detection.isRepeatAnomaly && detection.shouldIntervene && !isManualClick) {
      const res = await jumpToNextFreshTrack(tr('toastRepeatFixed'));
      if (res.ok) {
        actionTaken = res.mode === 'true_shuffle' ? 'skipped_to_unplayed' : 'rerouted_autoplay';
      }
    } else if (detection.isRepeatAnomaly && config.detectOnly) {
      const top = detection.anomalies[0];
      showToast(tr('toastRepeatDetectOnly'), top ? top.reason : title, 'warn');
    }

    // Record anomalies
    if (detection.anomalies.length > 0) {
      for (const a of detection.anomalies) {
        anomalies.push({
          ...a,
          id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
          actionTaken,
          manualOverride: isManualClick,
        });
      }
    }

    // Record history entry (avoid duplicating if we immediately skipped away)
    if (actionTaken !== 'skipped_to_unplayed' && actionTaken !== 'rerouted_autoplay') {
      history.push({
        videoId,
        title,
        playlistId: playlistId || null,
        timestamp: now,
        source: isYTMusic ? 'youtube_music' : 'youtube',
      });
      if (deck) {
        deck.markPlayed(videoId);
        await saveActiveDeck();
      }
    }

    await saveHistoryAndAnomalies();

    // If this is a large playlist (>100 tracks), auto-scroll to collect all songs for True Shuffle
    if (playlistId) {
      maybeAutoLoadLargePlaylist(playlistId);
    }
  }

  // Track user manual clicks so we never fight intentional replays
  document.addEventListener(
    'click',
    (e) => {
      const link = e.target && e.target.closest ? e.target.closest('a[href*="/watch?v="], ytmusic-player-queue-item') : null;
      if (link) {
        lastManualClickAt = Date.now();
      }
    },
    true
  );

  // Listen to storage config updates from Popup
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes[STORAGE_KEYS.CONFIG] && changes[STORAGE_KEYS.CONFIG].newValue) {
      config = { ...Engine.DEFAULT_CONFIG, ...changes[STORAGE_KEYS.CONFIG].newValue };
    }
    if (changes[STORAGE_KEYS.HISTORY] && Array.isArray(changes[STORAGE_KEYS.HISTORY].newValue)) {
      history = changes[STORAGE_KEYS.HISTORY].newValue;
    }
    if (changes[STORAGE_KEYS.ANOMALIES] && Array.isArray(changes[STORAGE_KEYS.ANOMALIES].newValue)) {
      anomalies = changes[STORAGE_KEYS.ANOMALIES].newValue;
    }
  });

  // Listen to commands from Popup
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === 'GET_LIVE_STATUS') {
      if (currentPlaylistId) ensureActiveDeck(currentPlaylistId);
      sendResponse({
        ok: true,
        isYTMusic,
        currentVideoId,
        currentTitle: currentVideoId ? getCurrentTrackTitle(currentVideoId) : null,
        currentPlaylistId,
        expectedPlaylistTotal: currentPlaylistId ? getExpectedPlaylistTotal() : null,
        isInfiniteMix: currentPlaylistId ? Engine.isInfiniteMixPlaylist(currentPlaylistId) : false,
        playlistLoadState: { ...playlistLoadState },
        deckStats: activeDeck ? activeDeck.getStats() : null,
        videoLoopFlag: Boolean(document.querySelector('video')?.loop),
      });
      return true;
    }

    if (message.type === 'LOAD_FULL_PLAYLIST') {
      loadFullPlaylist({ reshuffleAfter: true, manual: true }).then((res) => sendResponse(res));
      return true;
    }

    if (message.type === 'SKIP_TO_FRESH') {
      jumpToNextFreshTrack(tr('toastManualSkip')).then((res) => sendResponse(res));
      return true;
    }

    if (message.type === 'RESHUFFLE_DECK') {
      if (!currentPlaylistId) {
        sendResponse({ ok: false, reason: 'not_in_playlist' });
        return true;
      }
      const deck = ensureActiveDeck(currentPlaylistId);
      if (!deck || deck.allTracks.size === 0) {
        sendResponse({ ok: false, reason: 'empty_playlist' });
        return true;
      }
      deck.reshuffleAll(currentVideoId);
      saveActiveDeck().then(() => {
        showToast(tr('toastReshuffledTitle'), tr('toastReshuffledDetail', { total: deck.allTracks.size }), 'info');
        sendResponse({ ok: true, deckStats: deck.getStats() });
      });
      return true;
    }

    return false;
  });

  // ---------- Bootstrap ----------

  async function init() {
    await loadState();
    handleTrackChange();

    window.addEventListener('yt-navigate-finish', () => {
      handleTrackChange();
    });
    window.addEventListener('popstate', () => {
      handleTrackChange();
    });

    // Periodic fallback watcher for YouTube Music / dynamic playlist loading
    setInterval(() => {
      bindVideoElement();
      const vid = Engine.extractVideoId(location.href);
      const list = Engine.extractPlaylistId(location.href);
      if (vid && `${vid}::${list || ''}` !== lastHandledVideoKey) {
        handleTrackChange();
      } else if (list && activeDeck) {
        const scraped = scrapePlaylistTracks();
        if (scraped.length > activeDeck.allTracks.size) {
          const added = activeDeck.syncTracks(scraped);
          if (added > 0) saveActiveDeck();
        }
      }
    }, 1000);
  }

  init();
})();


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

    makeGlassBtn(tr('usCheckUpdate', { version: '1.1.0' }), 'secondary', async () => {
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
        if (latest && Engine.compareVersions(latest, '1.1.0') > 0) {
          if (confirm(tr('usConfirmUpdate', { latest, current: '1.1.0' }))) {
            window.open('https://github.com/MasonKLiu/youtube-shuffle-fix/releases/latest/download/youtube-anti-repeat.user.js', '_blank');
          }
        } else {
          alert(tr('usAlreadyLatest', { current: '1.1.0' }));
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
