import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mergeReports, formatTerminalReport } from '../scripts/analyze-report.mjs';
import { evaluateUpdate } from '../scripts/check-update.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const Engine = require('../extension/core/engine.js');
const I18n = require('../extension/core/i18n.js');

function makeRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

test('extractVideoId and extractPlaylistId parse standard, music, short, and raw IDs', () => {
  assert.equal(Engine.extractVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL12345'), 'dQw4w9WgXcQ');
  assert.equal(Engine.extractVideoId('https://music.youtube.com/watch?v=abcDEF12345&list=RDAMVMabc'), 'abcDEF12345');
  assert.equal(Engine.extractVideoId('https://youtu.be/xyz12345678?t=30'), 'xyz12345678');
  assert.equal(Engine.extractVideoId('https://www.youtube.com/shorts/shortID1234'), 'shortID1234');
  assert.equal(Engine.extractVideoId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(Engine.extractPlaylistId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL12345'), 'PL12345');
  assert.equal(Engine.extractPlaylistId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), null);
});

test('detectAnomalies catches immediate back-to-back repeat (A -> A)', () => {
  const now = 1_700_000_000_000;
  const history = [{ videoId: 'trackAAAAAA', title: 'Song A', timestamp: now - 180_000 }];
  const res = Engine.detectAnomalies(
    { videoId: 'trackAAAAAA', title: 'Song A', timestamp: now },
    history
  );
  assert.equal(res.isRepeatAnomaly, true);
  assert.equal(res.shouldIntervene, true);
  assert.ok(res.anomalies.some((a) => a.type === 'immediate_repeat'));
});

test('detectAnomalies catches ping-pong loop (A -> B -> A)', () => {
  const now = 1_700_000_000_000;
  const history = [
    { videoId: 'trackAAAAAA', title: 'Song A', timestamp: now - 400_000 },
    { videoId: 'trackBBBBBB', title: 'Song B', timestamp: now - 200_000 },
  ];
  const res = Engine.detectAnomalies(
    { videoId: 'trackAAAAAA', title: 'Song A', timestamp: now },
    history
  );
  assert.equal(res.isRepeatAnomaly, true);
  assert.ok(res.anomalies.some((a) => a.type === 'ping_pong_loop'));
});

test('detectAnomalies catches short-cycle small-pool looping (3 songs repeating over 10 plays)', () => {
  const base = 1_700_000_000_000;
  const ids = ['song0000001', 'song0000002', 'song0000003'];
  const history = Array.from({ length: 9 }, (_, i) => ({
    videoId: ids[i % 3],
    title: `Song ${(i % 3) + 1}`,
    timestamp: base + i * 180_000,
  }));
  const res = Engine.detectAnomalies(
    { videoId: 'song0000001', title: 'Song 1', timestamp: base + 9 * 180_000 },
    history
  );
  assert.equal(res.isRepeatAnomaly, true);
  assert.ok(res.anomalies.some((a) => a.type === 'short_cycle_loop'));
});

test('detectAnomalies catches playlist shuffle stagnation when unplayed tracks remain', () => {
  const base = 1_700_000_000_000;
  const history = [
    { videoId: 'plTrack0001', title: 'T1', timestamp: base },
    { videoId: 'plTrack0002', title: 'T2', timestamp: base + 60_000 },
    { videoId: 'plTrack0003', title: 'T3', timestamp: base + 120_000 },
    { videoId: 'plTrack0004', title: 'T4', timestamp: base + 180_000 },
  ];
  const res = Engine.detectAnomalies(
    {
      videoId: 'plTrack0001',
      title: 'T1',
      playlistId: 'PL_BIG',
      playlistSize: 40,
      unplayedCount: 36,
      timestamp: base + 240_000,
    },
    history
  );
  assert.equal(res.isRepeatAnomaly, true);
  assert.ok(res.anomalies.some((a) => a.type === 'shuffle_stagnation'));
});

test('detectAnomalies respects detectOnly mode (logs anomaly without intervention)', () => {
  const now = 1_700_000_000_000;
  const history = [{ videoId: 'trackAAAAAA', title: 'Song A', timestamp: now - 100_000 }];
  const res = Engine.detectAnomalies(
    { videoId: 'trackAAAAAA', title: 'Song A', timestamp: now, videoLoopFlag: true },
    history,
    { detectOnly: true }
  );
  assert.equal(res.isRepeatAnomaly, true);
  assert.equal(res.shouldIntervene, false);
  assert.ok(res.anomalies.some((a) => a.type === 'video_loop_flag'));
});

test('TrueShuffleDeck plays all 25 tracks with zero repeats per round and avoids boundary repeat', () => {
  const rng = makeRng(12345);
  const deck = new Engine.TrueShuffleDeck('PL_TEST');
  const tracks = Array.from({ length: 25 }, (_, i) => ({
    videoId: `vid_${String(i).padStart(7, '0')}`,
    title: `Track ${i + 1}`,
    index: i,
  }));
  deck.syncTracks(tracks, rng);

  const round1 = [];
  for (let i = 0; i < 25; i++) {
    const pick = deck.nextTrack({ excludeId: deck.lastPlayedId, rng });
    assert.ok(pick);
    assert.equal(pick.round, 1);
    round1.push(pick.videoId);
    deck.markPlayed(pick.videoId);
  }
  assert.equal(new Set(round1).size, 25, 'All 25 tracks must be unique in Round 1');

  // Round 2 starts automatically and first song must not equal last song of Round 1
  const firstOfRound2 = deck.nextTrack({ excludeId: round1[round1.length - 1], rng });
  assert.ok(firstOfRound2);
  assert.equal(firstOfRound2.round, 2);
  assert.equal(firstOfRound2.restartedRound, true);
  assert.notEqual(firstOfRound2.videoId, round1[round1.length - 1]);
});

test('TrueShuffleDeck serialization preserves progress and merges newly discovered tracks', () => {
  const rng = makeRng(99);
  const deck = new Engine.TrueShuffleDeck('PL_PERSIST');
  deck.syncTracks(
    [
      { videoId: 'vid00000001', title: 'One' },
      { videoId: 'vid00000002', title: 'Two' },
      { videoId: 'vid00000003', title: 'Three' },
    ],
    rng
  );
  deck.markPlayed('vid00000001');

  const restored = new Engine.TrueShuffleDeck('PL_PERSIST', deck.serialize());
  const added = restored.syncTracks(
    [
      { videoId: 'vid00000001', title: 'One' },
      { videoId: 'vid00000004', title: 'Four' },
    ],
    rng
  );
  assert.equal(added, 1);
  assert.equal(restored.played.has('vid00000001'), true);
  assert.equal(restored.queue.includes('vid00000001'), false);
  assert.equal(restored.queue.includes('vid00000004'), true);
});

test('pickFreshAutoplayCandidate filters cooldown tracks and prefers unwatched candidates', () => {
  const now = 1_700_000_000_000;
  const history = [
    { videoId: 'played00001', timestamp: now - 10 * 60_000 },
    { videoId: 'played00002', timestamp: now - 5 * 60_000 },
  ];
  const candidates = [
    { videoId: 'played00001', title: 'Recent 1', watchedPercent: 100 },
    { videoId: 'played00002', title: 'Recent 2', watchedPercent: 95 },
    { videoId: 'fresh000003', title: 'Fresh Watched', watchedPercent: 90 },
    { videoId: 'fresh000004', title: 'Fresh Unwatched', watchedPercent: 0 },
  ];

  const res = Engine.pickFreshAutoplayCandidate(candidates, history, {
    currentVideoId: 'current0000',
    config: { autoplayPickStrategy: 'first_fresh', cooldownTracks: 10, cooldownMinutes: 60 },
    now,
  });

  assert.equal(res.filteredOutCount, 2);
  assert.equal(res.candidate.videoId, 'fresh000004');
});

test('pickFreshAutoplayCandidate falls back to least-recently-played when all are in cooldown', () => {
  const now = 1_700_000_000_000;
  const history = [
    { videoId: 'oldTrack001', timestamp: now - 50 * 60_000 },
    { videoId: 'midTrack002', timestamp: now - 20 * 60_000 },
    { videoId: 'curTrack003', timestamp: now - 1 * 60_000 },
  ];
  const candidates = [
    { videoId: 'curTrack003', title: 'Current' },
    { videoId: 'midTrack002', title: 'Mid' },
    { videoId: 'oldTrack001', title: 'Oldest' },
  ];

  const res = Engine.pickFreshAutoplayCandidate(candidates, history, {
    currentVideoId: 'curTrack003',
    now,
  });
  assert.equal(res.reason, 'fallback_least_recent');
  assert.equal(res.candidate.videoId, 'oldTrack001');
});

test('buildDiagnosticReport computes repeat rate, top repeated, and health status', () => {
  const history = [
    { videoId: 'a0000000001', title: 'A', timestamp: 1000 },
    { videoId: 'b0000000002', title: 'B', timestamp: 2000 },
    { videoId: 'a0000000001', title: 'A', timestamp: 3000 },
    { videoId: 'b0000000002', title: 'B', timestamp: 4000 },
    { videoId: 'a0000000001', title: 'A', timestamp: 5000 },
  ];
  const anomalies = [
    { type: 'ping_pong_loop', severity: 'high', actionTaken: 'rerouted_autoplay' },
    { type: 'ping_pong_loop', severity: 'high', actionTaken: 'skipped_to_unplayed' },
    { type: 'short_cycle_loop', severity: 'high', actionTaken: 'detected_only' },
  ];
  const report = Engine.buildDiagnosticReport(history, anomalies);
  assert.equal(report.totalPlays, 5);
  assert.equal(report.uniqueTracks, 2);
  assert.equal(report.repeatPlays, 3);
  assert.equal(report.repeatRatePercent, 60);
  assert.equal(report.autoFixedCount, 2);
  assert.equal(report.healthStatus, 'looping_detected');
  assert.equal(report.topRepeated[0].videoId, 'a0000000001');
  assert.equal(report.topRepeated[0].count, 3);
});

test('isInfiniteMixPlaylist distinguishes infinite mixes from finite playlists', () => {
  assert.equal(Engine.isInfiniteMixPlaylist('RDdQw4w9WgXcQ'), true);
  assert.equal(Engine.isInfiniteMixPlaylist('RDAMVMdQw4w9WgXcQ'), true);
  assert.equal(Engine.isInfiniteMixPlaylist('RDMM'), true);
  assert.equal(Engine.isInfiniteMixPlaylist('PL1234567890abcdef'), false);
  assert.equal(Engine.isInfiniteMixPlaylist('OLAK5uy_k12345'), false);
  assert.equal(Engine.isInfiniteMixPlaylist('RDCLAK5uy_curated123'), false);
  assert.equal(Engine.isInfiniteMixPlaylist('LL'), false);
});

test('parsePlaylistTotalCount parses watch panel and localized count formats', () => {
  assert.equal(Engine.parsePlaylistTotalCount('12 / 350'), 350);
  assert.equal(Engine.parsePlaylistTotalCount('1/1,200'), 1200);
  assert.equal(Engine.parsePlaylistTotalCount('245 部影片'), 245);
  assert.equal(Engine.parsePlaylistTotalCount('500 videos'), 500);
  assert.equal(Engine.parsePlaylistTotalCount('Mix - My Music'), null);
});

test('TrueShuffleDeck handles 300-track large playlist loaded in 3 scroll batches with zero repeats', () => {
  const rng = makeRng(2026);
  const deck = new Engine.TrueShuffleDeck('PL_LARGE_300');
  const makeBatch = (start, count) =>
    Array.from({ length: count }, (_, i) => ({
      videoId: `lg_${String(start + i).padStart(8, '0')}`,
      title: `Large Track ${start + i + 1}`,
      index: start + i,
    }));

  // Initial 100 tracks loaded by YouTube
  deck.syncTracks(makeBatch(0, 100), rng);
  deck.markPlayed('lg_00000000');

  // Auto-scroll loads remaining 200 tracks in 2 batches
  const added2 = deck.syncTracks(makeBatch(0, 200), rng);
  const added3 = deck.syncTracks(makeBatch(0, 300), rng);
  assert.equal(added2, 100);
  assert.equal(added3, 100);
  assert.equal(deck.allTracks.size, 300);

  deck.reshuffleAll('lg_00000000', rng);
  const playedOrder = ['lg_00000000'];
  for (let i = 0; i < 299; i++) {
    const next = deck.nextTrack({ excludeId: deck.lastPlayedId, rng });
    assert.ok(next);
    assert.equal(next.round, 1);
    playedOrder.push(next.videoId);
    deck.markPlayed(next.videoId);
  }
  assert.equal(new Set(playedOrder).size, 300, 'All 300 tracks must play once before Round 2');
});

test('Tampermonkey userscript exists with valid metadata and bundled engine/loader', () => {
  const usPath = path.resolve(__dirname, '..', 'userscript', 'youtube-anti-repeat.user.js');
  assert.ok(fs.existsSync(usPath), 'userscript/youtube-anti-repeat.user.js must exist');
  const src = fs.readFileSync(usPath, 'utf8');
  assert.match(src, /\/\/ ==UserScript==/);
  assert.match(src, /@match\s+https:\/\/www\.youtube\.com\/\*/);
  assert.match(src, /@match\s+https:\/\/music\.youtube\.com\/\*/);
  assert.match(src, /@updateURL\s+https:\/\/github\.com\/MasonKLiu\/youtube-shuffle-fix\/releases\/latest\/download\/youtube-anti-repeat\.user\.js/);
  assert.match(src, /@downloadURL\s+https:\/\/github\.com\/MasonKLiu\/youtube-shuffle-fix\/releases\/latest\/download\/youtube-anti-repeat\.user\.js/);
  assert.match(src, /class TrueShuffleDeck/);
  assert.match(src, /async function loadFullPlaylist/);
  assert.match(src, /function pickFreshAutoplayCandidate/);
});

test('CLI analyzer merges multi-day reports with deduplication and ranks top looping tracks', () => {
  const reportDay1 = {
    recentHistory: [
      { videoId: 'loopSong001', title: 'Loop Anthem', playlistId: 'PL1', source: 'youtube', timestamp: 1000 },
      { videoId: 'freshSong02', title: 'Fresh Track', playlistId: 'PL1', source: 'youtube', timestamp: 2000 },
      { videoId: 'loopSong001', title: 'Loop Anthem', playlistId: 'PL1', source: 'youtube', timestamp: 3000 },
    ],
    recentAnomalies: [
      { id: 'anom-1', type: 'ping_pong_loop', severity: 'high', videoId: 'loopSong001', title: 'Loop Anthem', timestamp: 3000, actionTaken: 'skipped_to_unplayed' },
    ],
  };
  const reportDay2 = {
    recentHistory: [
      // Duplicate of Day 1 entry (must be deduplicated)
      { videoId: 'loopSong001', title: 'Loop Anthem', playlistId: 'PL1', source: 'youtube', timestamp: 3000 },
      { videoId: 'loopSong001', title: 'Loop Anthem', playlistId: null, source: 'youtube_music', timestamp: 4000 },
    ],
    recentAnomalies: [
      // Duplicate anomaly ID (must be deduplicated)
      { id: 'anom-1', type: 'ping_pong_loop', severity: 'high', videoId: 'loopSong001', title: 'Loop Anthem', timestamp: 3000, actionTaken: 'skipped_to_unplayed' },
      { id: 'anom-2', type: 'shuffle_stagnation', severity: 'high', videoId: 'loopSong001', title: 'Loop Anthem', timestamp: 4000, actionTaken: 'rerouted_autoplay' },
    ],
  };

  const merged = mergeReports([{ data: reportDay1 }, { data: reportDay2 }], { topN: 5 });
  assert.equal(merged.filesAnalyzed, 2);
  assert.equal(merged.totalPlays, 4, 'Overlapping history entry must be deduplicated');
  assert.equal(merged.uniqueTracks, 2);
  assert.equal(merged.totalAnomalies, 2, 'Overlapping anomaly ID must be deduplicated');
  assert.equal(merged.autoFixedCount, 2);
  assert.equal(merged.fixRatePercent, 100);
  assert.equal(merged.sources.youtube, 3);
  assert.equal(merged.sources.youtube_music, 1);
  assert.equal(merged.topLoopingTracks[0].videoId, 'loopSong001');
  assert.equal(merged.topLoopingTracks[0].playCount, 3);
  assert.equal(merged.topLoopingTracks[0].anomalyHits, 2);

  const zhText = formatTerminalReport(merged, { lang: 'zh' });
  assert.match(zhText, /鬼打牆 \/ 最常重複歌曲排行/);
  assert.match(zhText, /Loop Anthem/);
  assert.match(zhText, /播放清單亂數停滯/);

  const enText = formatTerminalReport(merged, { lang: 'en' });
  assert.match(enText, /Top Repeating \/ Looping Tracks/);
  assert.match(enText, /Playlist Shuffle Stagnation/);
});

test('compareVersions and evaluateUpdate detect newer GitHub releases accurately', () => {
  assert.equal(Engine.compareVersions('v1.0.0', '1.0.0'), 0);
  assert.equal(Engine.compareVersions('v1.0.1', '1.0.0'), 1);
  assert.equal(Engine.compareVersions('v1.2.0', 'v1.10.0'), -1);
  assert.equal(Engine.compareVersions('2.0.0', 'v1.9.9'), 1);

  const up = evaluateUpdate('1.0.0', 'v1.1.0');
  assert.equal(up.updateAvailable, true);
  assert.equal(up.localVersion, 'v1.0.0');
  assert.equal(up.latestVersion, 'v1.1.0');

  const same = evaluateUpdate('1.0.0', 'v1.0.0');
  assert.equal(same.updateAvailable, false);
});

test('i18n module has full key parity between zh-TW and en and interpolates params', () => {
  const zhKeys = Object.keys(I18n.MESSAGES['zh-TW']).sort();
  const enKeys = Object.keys(I18n.MESSAGES.en).sort();
  assert.deepEqual(enKeys, zhKeys, 'zh-TW and en dictionaries must have identical keys');

  assert.equal(I18n.t('zh-TW', 'deckRound', { round: 2 }), '第 2 輪');
  assert.equal(I18n.t('en', 'deckRound', { round: 2 }), 'Round 2');
  assert.equal(I18n.normalizeLang('en-US'), 'en');
  assert.equal(I18n.normalizeLang('zh-Hant'), 'zh-TW');
});
