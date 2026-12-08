/**
 * Background Service Worker for YouTube Anti-Repeat & True Shuffle
 * Maintains extension badge counters and coordinates storage cleanup.
 */

const STORAGE_KEYS = {
  CONFIG: 'yt_ar_config',
  HISTORY: 'yt_ar_history',
  ANOMALIES: 'yt_ar_anomalies',
  DECKS: 'yt_ar_decks',
};

async function updateBadge() {
  try {
    const data = await chrome.storage.local.get([STORAGE_KEYS.CONFIG, STORAGE_KEYS.ANOMALIES]);
    const config = data[STORAGE_KEYS.CONFIG] || { enabled: true };
    const anomalies = Array.isArray(data[STORAGE_KEYS.ANOMALIES]) ? data[STORAGE_KEYS.ANOMALIES] : [];

    if (config.enabled === false) {
      await chrome.action.setBadgeText({ text: 'OFF' });
      await chrome.action.setBadgeBackgroundColor({ color: '#6b7280' });
      return;
    }

    const fixedCount = anomalies.filter((a) => a.actionTaken && a.actionTaken !== 'detected_only').length;
    if (fixedCount > 0) {
      await chrome.action.setBadgeText({ text: fixedCount > 99 ? '99+' : String(fixedCount) });
      await chrome.action.setBadgeBackgroundColor({ color: '#10b981' });
    } else if (anomalies.length > 0) {
      await chrome.action.setBadgeText({ text: String(Math.min(anomalies.length, 99)) });
      await chrome.action.setBadgeBackgroundColor({ color: '#f59e0b' });
    } else {
      await chrome.action.setBadgeText({ text: '' });
    }
  } catch (err) {
    console.warn('[YT-AntiRepeat] updateBadge error:', err);
  }
}

chrome.runtime.onInstalled.addListener(() => {
  updateBadge();
});

chrome.runtime.onStartup.addListener(() => {
  updateBadge();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  if (changes[STORAGE_KEYS.ANOMALIES] || changes[STORAGE_KEYS.CONFIG]) {
    updateBadge();
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === 'UPDATE_BADGE') {
    updateBadge().then(() => sendResponse({ ok: true }));
    return true;
  }

  return false;
});
