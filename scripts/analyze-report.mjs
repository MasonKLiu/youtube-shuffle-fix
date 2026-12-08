#!/usr/bin/env node
/**
 * Diagnostic Report CLI Analyzer for youtube-shuffle-fix
 * Reads one or more exported `yt-anti-repeat-report-*.json` files (or directories)
 * and prints a summary of looping songs, anomaly breakdown, and recommendations.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const Engine = require('../extension/core/engine.js');

const TYPE_LABELS = {
  zh: {
    immediate_repeat: '連續重播 (A → A)',
    ping_pong_loop: '雙曲來回循環 (A → B → A)',
    short_cycle_loop: '小範圍鬼打牆',
    shuffle_stagnation: '播放清單亂數停滯',
    cooldown_repeat: '冷卻期內重播',
    video_loop_flag: '單曲循環鎖定 (loop)',
  },
  en: {
    immediate_repeat: 'Immediate Repeat (A -> A)',
    ping_pong_loop: 'Ping-Pong Loop (A -> B -> A)',
    short_cycle_loop: 'Short-Cycle Small Pool',
    shuffle_stagnation: 'Playlist Shuffle Stagnation',
    cooldown_repeat: 'Cooldown Repeat',
    video_loop_flag: 'Video Loop Flag Stuck',
  },
};

const HEALTH_LABELS = {
  zh: {
    healthy: '播放健康正常',
    minor_repeats: '有零星重複',
    looping_detected: '偵測到高頻鬼打牆循環',
  },
  en: {
    healthy: 'Healthy',
    minor_repeats: 'Minor Repeats',
    looping_detected: 'Frequent Looping Detected',
  },
};

/**
 * Expand file/directory arguments into a list of JSON report file paths.
 * @param {string[]} inputs
 * @returns {string[]}
 */
export function resolveReportPaths(inputs) {
  const files = [];
  for (const input of inputs) {
    const resolved = path.resolve(input);
    if (!fs.existsSync(resolved)) {
      throw new Error(`File or directory not found: ${input}`);
    }
    const stat = fs.statSync(resolved);
    if (stat.isDirectory()) {
      const entries = fs
        .readdirSync(resolved)
        .filter((f) => f.endsWith('.json'))
        .sort();
      for (const f of entries) {
        files.push(path.join(resolved, f));
      }
    } else {
      files.push(resolved);
    }
  }
  return files;
}

/**
 * Merge one or more exported JSON report objects, deduplicating overlapping history
 * and anomaly records across multi-day exports.
 * @param {Array<{ filePath?: string, data: object }>} reports
 * @param {{ topN?: number }} [options]
 */
export function mergeReports(reports, { topN = 10 } = {}) {
  const historyMap = new Map();
  const anomalyMap = new Map();
  const topRepeatedFallback = new Map();

  let fallbackTotalPlays = 0;
  let fallbackUniqueTracks = 0;
  let fallbackAutoFixed = 0;
  let hasDetailedHistory = false;
  let hasDetailedAnomalies = false;

  for (const item of reports) {
    const data = item && item.data ? item.data : item;
    if (!data || typeof data !== 'object') continue;

    const hist = Array.isArray(data.recentHistory)
      ? data.recentHistory
      : Array.isArray(data.history)
        ? data.history
        : [];
    if (hist.length > 0) {
      hasDetailedHistory = true;
      for (const h of hist) {
        if (!h || !h.videoId) continue;
        const key = `${h.videoId}::${h.timestamp || 0}`;
        if (!historyMap.has(key)) historyMap.set(key, h);
      }
    } else if (typeof data.totalPlays === 'number') {
      fallbackTotalPlays += data.totalPlays;
      fallbackUniqueTracks = Math.max(fallbackUniqueTracks, data.uniqueTracks || 0);
      if (Array.isArray(data.topRepeated)) {
        for (const r of data.topRepeated) {
          if (!r || !r.videoId) continue;
          const prev = topRepeatedFallback.get(r.videoId) || {
            videoId: r.videoId,
            title: r.title || r.videoId,
            count: 0,
            lastPlayed: 0,
          };
          prev.count += r.count || 0;
          prev.lastPlayed = Math.max(prev.lastPlayed, r.lastPlayed || 0);
          topRepeatedFallback.set(r.videoId, prev);
        }
      }
    }

    const anoms = Array.isArray(data.recentAnomalies)
      ? data.recentAnomalies
      : Array.isArray(data.anomalies)
        ? data.anomalies
        : [];
    if (anoms.length > 0) {
      hasDetailedAnomalies = true;
      for (const a of anoms) {
        if (!a || !a.type) continue;
        const key = a.id || `${a.type}::${a.videoId || ''}::${a.timestamp || 0}`;
        if (!anomalyMap.has(key)) anomalyMap.set(key, a);
      }
    } else if (typeof data.autoFixedCount === 'number') {
      fallbackAutoFixed += data.autoFixedCount;
    }
  }

  const mergedHistory = Array.from(historyMap.values()).sort(
    (a, b) => (a.timestamp || 0) - (b.timestamp || 0)
  );
  const mergedAnomalies = Array.from(anomalyMap.values()).sort(
    (a, b) => (a.timestamp || 0) - (b.timestamp || 0)
  );

  const baseReport = Engine.buildDiagnosticReport(mergedHistory, mergedAnomalies);

  // Count anomaly hits per track to rank "looping culprits"
  const anomalyHitsByVideo = new Map();
  for (const a of mergedAnomalies) {
    if (!a.videoId) continue;
    const prev = anomalyHitsByVideo.get(a.videoId) || {
      videoId: a.videoId,
      title: a.title || a.videoId,
      anomalyHits: 0,
    };
    prev.anomalyHits += 1;
    if (a.title && prev.title === prev.videoId) prev.title = a.title;
    anomalyHitsByVideo.set(a.videoId, prev);
  }

  // Combine play count + anomaly hits for top looping tracks
  const trackMap = new Map();
  const sourceTop = hasDetailedHistory
    ? Array.from(
        mergedHistory.reduce((acc, h) => {
          const prev = acc.get(h.videoId) || {
            videoId: h.videoId,
            title: h.title || h.videoId,
            count: 0,
            lastPlayed: 0,
          };
          prev.count += 1;
          prev.lastPlayed = Math.max(prev.lastPlayed, h.timestamp || 0);
          if (h.title && prev.title === prev.videoId) prev.title = h.title;
          acc.set(h.videoId, prev);
          return acc;
        }, new Map()).values()
      )
    : Array.from(topRepeatedFallback.values());

  for (const t of sourceTop) {
    trackMap.set(t.videoId, {
      videoId: t.videoId,
      title: t.title,
      playCount: t.count,
      anomalyHits: anomalyHitsByVideo.get(t.videoId)?.anomalyHits || 0,
      lastPlayed: t.lastPlayed,
    });
  }
  for (const [vid, info] of anomalyHitsByVideo.entries()) {
    if (!trackMap.has(vid)) {
      trackMap.set(vid, {
        videoId: vid,
        title: info.title,
        playCount: 0,
        anomalyHits: info.anomalyHits,
        lastPlayed: 0,
      });
    }
  }

  const topLoopingTracks = Array.from(trackMap.values())
    .filter((t) => t.playCount > 1 || t.anomalyHits > 0)
    .sort(
      (a, b) =>
        b.anomalyHits - a.anomalyHits ||
        b.playCount - a.playCount ||
        b.lastPlayed - a.lastPlayed
    )
    .slice(0, Math.max(1, topN));

  // Source & mode breakdown
  const sources = { youtube: 0, youtube_music: 0, playlist: 0, autoplay: 0 };
  for (const h of mergedHistory) {
    if (h.source === 'youtube_music') sources.youtube_music += 1;
    else sources.youtube += 1;
    if (h.playlistId) sources.playlist += 1;
    else sources.autoplay += 1;
  }

  const timestamps = mergedHistory
    .map((h) => h.timestamp)
    .concat(mergedAnomalies.map((a) => a.timestamp))
    .filter((ts) => typeof ts === 'number' && ts > 0);
  const timeRange =
    timestamps.length > 0
      ? {
          from: new Date(Math.min(...timestamps)).toISOString(),
          to: new Date(Math.max(...timestamps)).toISOString(),
        }
      : null;

  const totalPlays = hasDetailedHistory ? baseReport.totalPlays : fallbackTotalPlays;
  const uniqueTracks = hasDetailedHistory ? baseReport.uniqueTracks : fallbackUniqueTracks;
  const repeatPlays = Math.max(0, totalPlays - uniqueTracks);
  const repeatRatePercent =
    totalPlays > 0 ? Math.round((repeatPlays / totalPlays) * 1000) / 10 : 0;
  const autoFixedCount = hasDetailedAnomalies
    ? baseReport.autoFixedCount
    : fallbackAutoFixed;

  return {
    filesAnalyzed: reports.length,
    timeRange,
    healthStatus: baseReport.healthStatus,
    totalPlays,
    uniqueTracks,
    repeatPlays,
    repeatRatePercent,
    totalAnomalies: baseReport.totalAnomalies,
    autoFixedCount,
    fixRatePercent:
      baseReport.totalAnomalies > 0
        ? Math.round((autoFixedCount / baseReport.totalAnomalies) * 1000) / 10
        : 0,
    anomalyCounts: baseReport.anomalyCounts,
    sources,
    topLoopingTracks,
  };
}

function makeBar(value, maxValue, width = 18) {
  if (maxValue <= 0 || value <= 0) return '';
  const len = Math.max(1, Math.round((value / maxValue) * width));
  return '█'.repeat(len);
}

/**
 * Format merged analysis into a readable terminal report.
 * @param {object} summary
 * @param {{ lang?: 'zh' | 'en' }} [options]
 * @returns {string}
 */
export function formatTerminalReport(summary, { lang = 'zh' } = {}) {
  const isEn = lang === 'en';
  const labels = isEn ? TYPE_LABELS.en : TYPE_LABELS.zh;
  const healthLabel = (isEn ? HEALTH_LABELS.en : HEALTH_LABELS.zh)[summary.healthStatus] || summary.healthStatus;

  const lines = [];
  const hr = '═'.repeat(62);
  const subHr = '─'.repeat(62);

  lines.push(hr);
  lines.push(
    isEn
      ? '  YouTube Anti-Repeat Diagnostic Report Summary'
      : '  YouTube 防重複與真亂數播放 — 診斷報告分析摘要'
  );
  lines.push(hr);

  lines.push(
    isEn
      ? `  Files Analyzed : ${summary.filesAnalyzed}`
      : `  分析報告檔數   : ${summary.filesAnalyzed} 份`
  );
  if (summary.timeRange) {
    lines.push(
      isEn
        ? `  Time Range     : ${summary.timeRange.from.slice(0, 19).replace('T', ' ')} ~ ${summary.timeRange.to.slice(0, 19).replace('T', ' ')}`
        : `  紀錄時間區間   : ${summary.timeRange.from.slice(0, 19).replace('T', ' ')} ~ ${summary.timeRange.to.slice(0, 19).replace('T', ' ')}`
    );
  }
  lines.push(
    isEn
      ? `  Health Status  : ${healthLabel}`
      : `  整體健康狀態   : ${healthLabel}`
  );
  lines.push(
    isEn
      ? `  Playback Stats : ${summary.totalPlays} plays | ${summary.uniqueTracks} unique | ${summary.repeatPlays} repeats (${summary.repeatRatePercent}%)`
      : `  播放統計       : 共 ${summary.totalPlays} 次 ｜ 不重複 ${summary.uniqueTracks} 首 ｜ 重複 ${summary.repeatPlays} 次 (${summary.repeatRatePercent}%)`
  );
  lines.push(
    isEn
      ? `  Anomalies      : ${summary.totalAnomalies} detected | ${summary.autoFixedCount} auto-fixed (${summary.fixRatePercent}%)`
      : `  異常攔截       : 偵測 ${summary.totalAnomalies} 次 ｜ 自動修正 ${summary.autoFixedCount} 次 (${summary.fixRatePercent}%)`
  );
  if (summary.totalPlays > 0) {
    lines.push(
      isEn
        ? `  Sources / Mode : YouTube ${summary.sources.youtube} / YT Music ${summary.sources.youtube_music} | Playlist ${summary.sources.playlist} / Autoplay ${summary.sources.autoplay}`
        : `  來源與模式     : YouTube ${summary.sources.youtube} / YT Music ${summary.sources.youtube_music} ｜ 清單 ${summary.sources.playlist} / 自動播放 ${summary.sources.autoplay}`
    );
  }

  lines.push('');
  lines.push(isEn ? '[ Anomaly Breakdown ]' : '【異常類型統計】');
  lines.push(subHr);
  const entries = Object.entries(summary.anomalyCounts).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) {
    lines.push(isEn ? '  No repeat or loop anomalies recorded.' : '  無重複或鬼打牆異常紀錄。');
  } else {
    const maxCount = Math.max(...entries.map(([, c]) => c));
    for (const [type, count] of entries) {
      const label = labels[type] || type;
      const bar = makeBar(count, maxCount);
      lines.push(`  ${label.padEnd(28)} ${String(count).padStart(4)}  ${bar}`);
    }
  }

  lines.push('');
  lines.push(isEn ? '[ Top Repeating / Looping Tracks ]' : '【鬼打牆 / 最常重複歌曲排行】');
  lines.push(subHr);
  if (summary.topLoopingTracks.length === 0) {
    lines.push(isEn ? '  No repeated tracks found.' : '  目前沒有重複播放的歌曲。');
  } else {
    summary.topLoopingTracks.forEach((t, idx) => {
      const rank = String(idx + 1).padStart(2, ' ');
      const meta = isEn
        ? `plays=${t.playCount}, anomalies=${t.anomalyHits}`
        : `播放 ${t.playCount} 次, 異常 ${t.anomalyHits} 次`;
      lines.push(`  #${rank} [${meta}] ${t.title}`);
      lines.push(`      https://youtu.be/${t.videoId}`);
    });
  }

  // Actionable suggestions
  const tips = [];
  if ((summary.anomalyCounts.shuffle_stagnation || 0) > 0) {
    tips.push(
      isEn
        ? 'Playlist shuffle stagnation detected: ensure "Playlist True Shuffle" and "Auto-Load Large Playlists (>100)" are enabled.'
        : '偵測到播放清單亂數停滯：建議保持開啟「播放清單真亂數洗牌」與「自動載入大型清單（>100 首）」。'
    );
  }
  if ((summary.anomalyCounts.ping_pong_loop || 0) + (summary.anomalyCounts.short_cycle_loop || 0) > 0) {
    tips.push(
      isEn
        ? 'Frequent short-cycle loops detected: consider increasing Cooldown Tracks to 30+ in Settings.'
        : '偵測到頻繁來回或小範圍鬼打牆：建議在設定中將「防重複冷卻首數」提高至 30 首以上。'
    );
  }
  if ((summary.anomalyCounts.video_loop_flag || 0) > 0) {
    tips.push(
      isEn
        ? 'Stuck <video loop> flags detected: keep "Auto-Clear Video Loop" enabled.'
        : '偵測到單曲循環鎖定：建議保持開啟「自動解除單曲循環 (loop)」。'
    );
  }
  if (tips.length > 0) {
    lines.push('');
    lines.push(isEn ? '[ Recommendations ]' : '【改善建議】');
    lines.push(subHr);
    for (const tip of tips) {
      lines.push(`  • ${tip}`);
    }
  }

  lines.push(hr);
  return lines.join('\n');
}

function printHelp() {
  console.log(`Usage:
  node scripts/analyze-report.mjs <report.json|directory> [more-reports...] [options]

Options:
  --top <N>        Number of top looping tracks to display (default: 10)
  --lang <zh|en>   Output language: zh (Traditional Chinese, default) or en (English)
  --json           Output merged analysis as JSON
  -h, --help       Show this help message

Examples:
  node scripts/analyze-report.mjs yt-anti-repeat-report-2026-12-08.json
  node scripts/analyze-report.mjs ./reports --top 15 --lang en`);
}

function parseCliArgs(argv) {
  const inputs = [];
  let topN = 10;
  let lang = 'zh';
  let asJson = false;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      help = true;
    } else if (arg === '--json') {
      asJson = true;
    } else if (arg === '--top' && argv[i + 1]) {
      topN = Math.max(1, parseInt(argv[++i], 10) || 10);
    } else if (arg === '--lang' && argv[i + 1]) {
      const val = argv[++i].toLowerCase();
      lang = val === 'en' ? 'en' : 'zh';
    } else if (!arg.startsWith('-')) {
      inputs.push(arg);
    }
  }
  return { inputs, topN, lang, asJson, help };
}

function runCli() {
  const { inputs, topN, lang, asJson, help } = parseCliArgs(process.argv.slice(2));
  if (help || inputs.length === 0) {
    printHelp();
    process.exit(help ? 0 : 1);
  }

  try {
    const files = resolveReportPaths(inputs);
    if (files.length === 0) {
      console.error('No JSON report files found.');
      process.exit(1);
    }
    const reports = files.map((filePath) => ({
      filePath,
      data: JSON.parse(fs.readFileSync(filePath, 'utf8')),
    }));
    const summary = mergeReports(reports, { topN });
    if (asJson) {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      console.log(formatTerminalReport(summary, { lang }));
    }
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runCli();
}
