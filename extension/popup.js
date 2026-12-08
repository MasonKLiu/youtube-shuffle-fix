(function () {
  'use strict';

  const Engine = window.YTShuffleEngine;
  const STORAGE_KEYS = {
    CONFIG: 'yt_ar_config',
    HISTORY: 'yt_ar_history',
    ANOMALIES: 'yt_ar_anomalies',
    DECKS: 'yt_ar_decks',
    UPDATE_CACHE: 'yt_ar_update_cache',
  };

  const GITHUB_REPO = 'MasonKLiu/youtube-shuffle-fix';
  const GITHUB_LATEST_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
  const GITHUB_RELEASES_URL = `https://github.com/${GITHUB_REPO}/releases`;
  const UPDATE_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
  const CURRENT_VERSION = chrome.runtime.getManifest().version || '1.0.0';
  let latestReleaseUrl = GITHUB_RELEASES_URL;

  const TYPE_LABELS = {
    immediate_repeat: '連續重播',
    ping_pong_loop: '雙曲來回循環',
    short_cycle_loop: '小範圍鬼打牆',
    shuffle_stagnation: '亂數洗牌停滯',
    cooldown_repeat: '冷卻期內重播',
    video_loop_flag: '單曲循環鎖定',
  };

  const ACTION_LABELS = {
    skipped_to_unplayed: '已改播未播清單曲',
    rerouted_autoplay: '已導向新鮮推薦',
    cleared_loop: '已解除單曲循環',
    detected_only: '僅偵測紀錄',
  };

  let currentConfig = { ...Engine.DEFAULT_CONFIG };
  let currentHistory = [];
  let currentAnomalies = [];
  let activeTabId = null;

  const $ = (id) => document.getElementById(id);

  function formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return d.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  async function saveConfig() {
    await chrome.storage.local.set({ [STORAGE_KEYS.CONFIG]: currentConfig });
    chrome.runtime.sendMessage({ type: 'UPDATE_BADGE' }).catch(() => {});
  }

  function renderSettings() {
    $('toggleEnabled').checked = Boolean(currentConfig.enabled);
    $('optDetectOnly').checked = Boolean(currentConfig.detectOnly);
    $('optTrueShuffle').checked = Boolean(currentConfig.trueShuffleEnabled);
    $('optAutoLoadLarge').checked = Boolean(currentConfig.autoLoadLargePlaylist);
    $('optAutoplayGuard').checked = Boolean(currentConfig.autoplayGuardEnabled);
    $('optClearLoop').checked = Boolean(currentConfig.clearAccidentalLoop);
    $('optShowToast').checked = Boolean(currentConfig.showToast);
    $('optCooldownTracks').value = currentConfig.cooldownTracks;
    $('optCooldownMinutes').value = currentConfig.cooldownMinutes;
  }

  function renderReport() {
    const report = Engine.buildDiagnosticReport(currentHistory, currentAnomalies);
    $('statTotalPlays').textContent = String(report.totalPlays);
    $('statRepeatRate').textContent = `${report.repeatRatePercent}%`;
    $('statAnomalies').textContent = String(report.totalAnomalies);
    $('statAutoFixed').textContent = String(report.autoFixedCount);

    const healthBadge = $('healthBadge');
    healthBadge.className = 'badge';
    if (report.healthStatus === 'looping_detected') {
      healthBadge.classList.add('danger');
      healthBadge.textContent = '偵測到高頻循環';
    } else if (report.healthStatus === 'minor_repeats') {
      healthBadge.classList.add('warn');
      healthBadge.textContent = '有零星重複';
    } else {
      healthBadge.classList.add('good');
      healthBadge.textContent = '播放健康正常';
    }

    // Anomalies list
    const anomaliesList = $('anomaliesList');
    anomaliesList.textContent = '';
    if (currentAnomalies.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = '尚未偵測到重複或鬼打牆異常。';
      anomaliesList.appendChild(empty);
    } else {
      const recent = currentAnomalies.slice().reverse().slice(0, 40);
      for (const a of recent) {
        const item = document.createElement('div');
        item.className = 'list-item';

        const titleEl = document.createElement('div');
        titleEl.className = 'list-item-title';
        titleEl.textContent = a.title || a.videoId;

        const metaEl = document.createElement('div');
        metaEl.className = 'list-item-meta';

        const typeTag = document.createElement('span');
        typeTag.className = 'list-item-tag';
        typeTag.textContent = TYPE_LABELS[a.type] || a.type;
        metaEl.appendChild(typeTag);

        if (a.actionTaken) {
          const actTag = document.createElement('span');
          actTag.className =
            a.actionTaken === 'detected_only' ? 'list-item-tag' : 'list-item-tag fixed';
          actTag.textContent = ACTION_LABELS[a.actionTaken] || a.actionTaken;
          metaEl.appendChild(actTag);
        }

        const reasonText = document.createElement('div');
        reasonText.className = 'list-item-meta';
        reasonText.textContent = `${formatTime(a.timestamp)} · ${a.reason || ''}`;

        item.appendChild(titleEl);
        item.appendChild(metaEl);
        item.appendChild(reasonText);
        anomaliesList.appendChild(item);
      }
    }

    // Top repeated songs
    const topBox = $('topRepeatedBox');
    const topList = $('topRepeatedList');
    topList.textContent = '';
    if (report.topRepeated.length > 0) {
      topBox.classList.remove('hidden');
      for (const r of report.topRepeated.slice(0, 5)) {
        const row = document.createElement('div');
        row.className = 'mini-item';
        row.textContent = `(${r.count} 次) ${r.title}`;
        topList.appendChild(row);
      }
    } else {
      topBox.classList.add('hidden');
    }

    // History list
    const historyList = $('historyList');
    historyList.textContent = '';
    if (currentHistory.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = '尚無播放紀錄。';
      historyList.appendChild(empty);
    } else {
      const recentH = currentHistory.slice().reverse().slice(0, 50);
      for (const h of recentH) {
        const item = document.createElement('div');
        item.className = 'list-item';

        const titleEl = document.createElement('div');
        titleEl.className = 'list-item-title';
        titleEl.textContent = h.title || h.videoId;

        const metaEl = document.createElement('div');
        metaEl.className = 'list-item-meta';
        metaEl.textContent = `${formatTime(h.timestamp)} · ${h.source === 'youtube_music' ? 'YT Music' : 'YouTube'}${h.playlistId ? ' · 清單模式' : ' · 自動播放'}`;

        item.appendChild(titleEl);
        item.appendChild(metaEl);
        historyList.appendChild(item);
      }
    }
  }

  async function refreshLiveTabStatus() {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const tab = tabs[0];
      if (!tab || !tab.id || !tab.url || !/youtube\.com/.test(tab.url)) {
        $('statusSubtitle').textContent = '請開啟 YouTube 或 YouTube Music 分頁';
        $('liveDeckCard').classList.add('hidden');
        return;
      }

      activeTabId = tab.id;
      const res = await chrome.tabs.sendMessage(tab.id, { type: 'GET_LIVE_STATUS' });
      if (!res || !res.ok) {
        $('statusSubtitle').textContent = '等待頁面播放影片…';
        return;
      }

      $('statusSubtitle').textContent = res.currentTitle
        ? `播放中：${res.currentTitle}`
        : 'YouTube 分頁監控中';

      if (res.deckStats && res.deckStats.total > 0) {
        const ds = res.deckStats;
        $('liveDeckCard').classList.remove('hidden');
        $('deckRoundBadge').textContent = `第 ${ds.round} 輪`;
        $('deckProgressText').textContent = `已播 ${ds.playedCount} / ${ds.total} 首`;
        $('deckRemainingText').textContent = `剩餘 ${ds.remaining} 首未播`;
        const pct = Math.round((ds.playedCount / ds.total) * 100);
        $('deckProgressBar').style.width = `${pct}%`;

        const loadNotice = $('deckLoadNotice');
        const loadBtn = $('btnLoadFullPlaylist');
        if (res.playlistLoadState && res.playlistLoadState.inProgress) {
          loadNotice.classList.remove('hidden');
          loadNotice.textContent = res.playlistLoadState.expected
            ? `⏳ 正在自動捲動載入清單：${res.playlistLoadState.loaded} / ${res.playlistLoadState.expected} 首…`
            : `⏳ 正在自動捲動載入清單：已抓取 ${res.playlistLoadState.loaded} 首…`;
          loadBtn.disabled = true;
          loadBtn.textContent = '清單載入中…';
        } else if (res.isInfiniteMix) {
          loadNotice.classList.add('hidden');
          loadBtn.classList.add('hidden');
        } else {
          loadBtn.classList.remove('hidden');
          loadBtn.disabled = false;
          if (res.expectedPlaylistTotal && ds.total < res.expectedPlaylistTotal) {
            loadNotice.classList.remove('hidden');
            loadNotice.textContent = `目前僅載入 ${ds.total} / ${res.expectedPlaylistTotal} 首，可點下方按鈕載入完整清單`;
            loadBtn.textContent = `載入完整清單 (${ds.total}/${res.expectedPlaylistTotal})`;
          } else {
            loadNotice.classList.add('hidden');
            loadBtn.textContent = '完整載入大型清單並真洗牌';
          }
        }

        const nextList = $('deckNextList');
        nextList.textContent = '';
        if (ds.nextPreview && ds.nextPreview.length > 0) {
          ds.nextPreview.slice(0, 3).forEach((t, idx) => {
            const row = document.createElement('div');
            row.className = 'mini-item';
            row.textContent = `接下來 #${idx + 1}：${t.title}`;
            nextList.appendChild(row);
          });
        }
      } else {
        $('liveDeckCard').classList.add('hidden');
      }
    } catch {
      $('statusSubtitle').textContent = '請重新整理 YouTube 分頁以啟用監控';
      $('liveDeckCard').classList.add('hidden');
    }
  }

  async function loadAll() {
    const data = await chrome.storage.local.get([
      STORAGE_KEYS.CONFIG,
      STORAGE_KEYS.HISTORY,
      STORAGE_KEYS.ANOMALIES,
    ]);
    currentConfig = { ...Engine.DEFAULT_CONFIG, ...(data[STORAGE_KEYS.CONFIG] || {}) };
    currentHistory = Array.isArray(data[STORAGE_KEYS.HISTORY]) ? data[STORAGE_KEYS.HISTORY] : [];
    currentAnomalies = Array.isArray(data[STORAGE_KEYS.ANOMALIES]) ? data[STORAGE_KEYS.ANOMALIES] : [];

    renderSettings();
    renderReport();
    await refreshLiveTabStatus();
    checkForUpdates(false);
  }

  function renderUpdateState(info) {
    const statusEl = $('versionStatusText');
    const banner = $('updateBanner');
    if (!info) {
      statusEl.textContent = `目前版本：v${CURRENT_VERSION}`;
      banner.classList.add('hidden');
      return;
    }

    const latest = info.tagName || '';
    const hasUpdate = latest && Engine.compareVersions(latest, CURRENT_VERSION) > 0;
    latestReleaseUrl = info.downloadUrl || info.htmlUrl || GITHUB_RELEASES_URL;

    if (hasUpdate) {
      statusEl.textContent = `目前 v${CURRENT_VERSION} → 最新 ${latest}（可更新）`;
      banner.classList.remove('hidden');
      $('updateVersionBadge').textContent = latest;
      $('updateBannerDesc').textContent = `目前版本 v${CURRENT_VERSION}，GitHub 已發布 ${latest}，點擊下載最新擴充功能套件。`;
    } else {
      statusEl.textContent = `目前已是最新版本 (v${CURRENT_VERSION})`;
      banner.classList.add('hidden');
    }
  }

  async function checkForUpdates(force = false) {
    const statusEl = $('versionStatusText');
    const btn = $('btnCheckUpdate');
    try {
      const cachedData = await chrome.storage.local.get([STORAGE_KEYS.UPDATE_CACHE]);
      const cached = cachedData[STORAGE_KEYS.UPDATE_CACHE];
      if (!force && cached && Date.now() - (cached.checkedAt || 0) < UPDATE_CACHE_TTL_MS) {
        renderUpdateState(cached);
        return;
      }

      if (force) {
        btn.disabled = true;
        btn.textContent = '檢查中…';
        statusEl.textContent = `正在連線 GitHub 檢查版本（目前 v${CURRENT_VERSION}）…`;
      }

      const resp = await fetch(GITHUB_LATEST_API, {
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (!resp.ok) {
        if (force) {
          statusEl.textContent =
            resp.status === 404
              ? `目前版本 v${CURRENT_VERSION}（GitHub 尚無正式 Release）`
              : `檢查失敗 (HTTP ${resp.status})`;
        }
        return;
      }

      const rel = await resp.json();
      const zipAsset = Array.isArray(rel.assets)
        ? rel.assets.find((a) => a && /\.zip$/i.test(a.name || ''))
        : null;
      const info = {
        tagName: rel.tag_name || '',
        htmlUrl: rel.html_url || GITHUB_RELEASES_URL,
        downloadUrl: zipAsset ? zipAsset.browser_download_url : rel.html_url || GITHUB_RELEASES_URL,
        checkedAt: Date.now(),
      };
      await chrome.storage.local.set({ [STORAGE_KEYS.UPDATE_CACHE]: info });
      renderUpdateState(info);
    } catch {
      if (force) {
        statusEl.textContent = `目前 v${CURRENT_VERSION}（無法連線至 GitHub）`;
      }
    } finally {
      if (force) {
        btn.disabled = false;
        btn.textContent = '檢查更新';
      }
    }
  }

  // ---------- Event Listeners ----------

  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      const target = document.getElementById(`tab-${btn.dataset.tab}`);
      if (target) target.classList.add('active');
    });
  });

  $('toggleEnabled').addEventListener('change', (e) => {
    currentConfig.enabled = e.target.checked;
    saveConfig();
  });
  $('optDetectOnly').addEventListener('change', (e) => {
    currentConfig.detectOnly = e.target.checked;
    saveConfig();
  });
  $('optTrueShuffle').addEventListener('change', (e) => {
    currentConfig.trueShuffleEnabled = e.target.checked;
    saveConfig();
  });
  $('optAutoLoadLarge').addEventListener('change', (e) => {
    currentConfig.autoLoadLargePlaylist = e.target.checked;
    saveConfig();
  });
  $('optAutoplayGuard').addEventListener('change', (e) => {
    currentConfig.autoplayGuardEnabled = e.target.checked;
    saveConfig();
  });
  $('optClearLoop').addEventListener('change', (e) => {
    currentConfig.clearAccidentalLoop = e.target.checked;
    saveConfig();
  });
  $('optShowToast').addEventListener('change', (e) => {
    currentConfig.showToast = e.target.checked;
    saveConfig();
  });
  $('optCooldownTracks').addEventListener('change', (e) => {
    const val = Math.max(1, Math.min(200, parseInt(e.target.value, 10) || 20));
    currentConfig.cooldownTracks = val;
    e.target.value = val;
    saveConfig();
  });
  $('optCooldownMinutes').addEventListener('change', (e) => {
    const val = Math.max(0, Math.min(1440, parseInt(e.target.value, 10) || 0));
    currentConfig.cooldownMinutes = val;
    e.target.value = val;
    saveConfig();
  });

  async function triggerSkipFresh() {
    if (!activeTabId) return;
    try {
      await chrome.tabs.sendMessage(activeTabId, { type: 'SKIP_TO_FRESH' });
      window.close();
    } catch {
      $('statusSubtitle').textContent = '無法連線到 YouTube 分頁，請重整頁面';
    }
  }

  $('btnSkipFresh').addEventListener('click', triggerSkipFresh);
  $('btnSkipFreshGlobal').addEventListener('click', triggerSkipFresh);

  $('btnReshuffle').addEventListener('click', async () => {
    if (!activeTabId) return;
    try {
      const res = await chrome.tabs.sendMessage(activeTabId, { type: 'RESHUFFLE_DECK' });
      if (res && res.ok) {
        await refreshLiveTabStatus();
      }
    } catch {
      $('statusSubtitle').textContent = '無法連線到 YouTube 分頁';
    }
  });

  $('btnLoadFullPlaylist').addEventListener('click', async () => {
    if (!activeTabId) return;
    const btn = $('btnLoadFullPlaylist');
    btn.disabled = true;
    btn.textContent = '正在捲動載入完整清單…';
    try {
      await chrome.tabs.sendMessage(activeTabId, { type: 'LOAD_FULL_PLAYLIST' });
      await refreshLiveTabStatus();
    } catch {
      $('statusSubtitle').textContent = '無法連線到 YouTube 分頁，請重整頁面';
      btn.disabled = false;
      btn.textContent = '完整載入大型清單並真洗牌';
    }
  });

  $('btnExportReport').addEventListener('click', () => {
    const report = {
      ...Engine.buildDiagnosticReport(currentHistory, currentAnomalies),
      config: currentConfig,
      recentAnomalies: currentAnomalies.slice(-50),
      recentHistory: currentHistory.slice(-100),
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `yt-anti-repeat-report-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  $('btnCheckUpdate').addEventListener('click', () => {
    checkForUpdates(true);
  });

  $('btnOpenRelease').addEventListener('click', () => {
    chrome.tabs.create({ url: latestReleaseUrl });
  });

  $('btnClearData').addEventListener('click', async () => {
    await chrome.storage.local.set({
      [STORAGE_KEYS.HISTORY]: [],
      [STORAGE_KEYS.ANOMALIES]: [],
      [STORAGE_KEYS.DECKS]: {},
    });
    currentHistory = [];
    currentAnomalies = [];
    renderReport();
    chrome.runtime.sendMessage({ type: 'UPDATE_BADGE' }).catch(() => {});
  });

  loadAll();
})();
