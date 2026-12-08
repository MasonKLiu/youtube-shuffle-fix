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
