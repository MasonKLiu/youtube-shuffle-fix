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
