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
