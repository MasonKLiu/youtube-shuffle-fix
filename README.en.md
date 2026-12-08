# YouTube Anti-Repeat & True Shuffle (`youtube-shuffle-fix`)

**Language / 語言**: [繁體中文](README.md) | **English**

[![CI](https://github.com/MasonKLiu/youtube-shuffle-fix/actions/workflows/ci.yml/badge.svg)](https://github.com/MasonKLiu/youtube-shuffle-fix/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-blue.svg)](extension/manifest.json)
[![Userscript](https://img.shields.io/badge/Tampermonkey-Userscript-orange.svg)](userscript/youtube-anti-repeat.user.js)

A zero-dependency, open-source tool for **YouTube (`www.youtube.com`)** and **YouTube Music (`music.youtube.com`)** that **detects** and **automatically fixes** broken autoplay and shuffle loops. Available as both a **Chrome / Edge Manifest V3 Browser Extension** and a **Tampermonkey / Violentmonkey Userscript (`.user.js`)** sharing the exact same core engine.

---

## Why Does YouTube Keep Repeating the Same Few Songs?

1. **Small Playlist Shuffle Window & Seed Resets**: YouTube's built-in shuffle often only randomizes the first ~100 rendered DOM items and resets its internal order on page reloads or navigation, causing large playlists to replay the same small subset.
2. **Autoplay Recommendation Feedback Loops**: Up Next / Autoplay frequently gets trapped in tight `A → B → A` or 3–5 song cycles.
3. **Stuck `<video loop>` Flag**: The HTML5 video element occasionally retains `loop = true`, restarting the same track over and over.

---

## Key Features

### 1. Repeat & Loop Detection Engine
Tracks playback history locally (stored only in browser local storage—no external servers or telemetry) and detects 5 anomaly types in real time:

| Anomaly Type | Description |
| :--- | :--- |
| `immediate_repeat` | Same track played back-to-back (`A → A`) |
| `ping_pong_loop` | Two tracks alternating back and forth (`A → B → A`) |
| `short_cycle_loop` | Unique track ratio ≤ 50% across the last 10 plays (stuck in a small 3–4 song pool) |
| `shuffle_stagnation` | Playlist still has unplayed tracks, yet YouTube's native shuffle replays a recent track |
| `video_loop_flag` | `<video>.loop === true` detected during shuffle/autoplay |

### 2. Automatic Resolution Engine
- **True Fisher-Yates Bag Shuffle (`TrueShuffleDeck`)**:
  - Unbiased Fisher-Yates shuffle across your playlist with **zero repeats per full round**.
  - Persists progress locally so refreshing the page does not reset your shuffle round.
  - Automatically starts a fresh round once every track has been played, preventing the last track of Round N from being the first track of Round N+1.
- **Large Playlist Auto-Scroll Loader (>100 Songs)**:
  - Automatically detects playlists with >100 tracks that are only partially rendered in the DOM, scrolls the playlist panel to collect all tracks (up to 1,000 by default), restores your original scroll position, and shuffles the full playlist.
  - Automatically detects and skips infinite YouTube Mix / Radio queues (`RD...`, `RDAMVM...`) so it never scrolls forever.
- **Autoplay Anti-Repeat Guard**:
  - Intercepts before video end or upon repeat navigation, filters out recently played tracks (default cooldown: last 20 tracks or 120 minutes), and picks a fresh—preferably unwatched—candidate from Up Next recommendations.
- **Respects Manual Playback & Anti-Thrash Safety**:
  - Clicking a song manually within 2.5s is respected and will not be force-skipped.
  - Built-in rate guard (max 3 auto-skips in 15 seconds) prevents runaway redirect loops.
- **Liquid Glass UI & Instant Bilingual Switcher (`繁中 | EN`)**:
  - Frosted glass cards, specular glass buttons, and subtle spring micro-interactions across both the extension popup and Userscript floating panel, with a one-click **`繁中 | EN`** language switcher (also applied live to on-page toast alerts).
- **Detect-Only Mode & JSON Diagnostic Reports**:
  - Toggle **Detect-Only Mode** to observe and log YouTube's repeat behavior without auto-skipping, and export full JSON diagnostic reports (repeat rate, top repeated songs, anomaly log).

---

## Installation

### Option 1: Chrome / Edge / Brave Extension (Recommended)

No third-party tools or npm install required:

1. Download the latest `youtube-shuffle-fix-extension-*.zip` from [GitHub Releases](https://github.com/MasonKLiu/youtube-shuffle-fix/releases/latest) and extract it (or run `git clone https://github.com/MasonKLiu/youtube-shuffle-fix.git`).
2. Open your browser's Extensions page:
   - **Chrome**: `chrome://extensions/`
   - **Edge**: `edge://extensions/`
   - **Brave**: `brave://extensions/`
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the `extension` directory:
   ```text
   youtube-shuffle-fix/extension
   ```
5. Refresh any open YouTube or YouTube Music tabs, then click the extension icon in your toolbar to open the dashboard.

### Option 2: Tampermonkey / Violentmonkey Userscript (Firefox / Safari / Chrome / Edge)

Bundles the exact same detection, large-playlist loader, and true-shuffle engine:

1. Install **Tampermonkey** or **Violentmonkey** in your browser.
2. Create a new userscript and paste the contents of [`userscript/youtube-anti-repeat.user.js`](userscript/youtube-anti-repeat.user.js), then save.
3. Refresh YouTube or YouTube Music. Click the floating **`🔀`** button in the bottom-right corner (or use the Tampermonkey menu commands) to open the control panel.

---

## Usage & Settings

### Everyday Use
- **Playlist Mode (`?list=...`)**: Open any playlist as usual. The tool collects all playlist tracks (auto-scrolling for >100-song playlists) and seamlessly jumps to the next unplayed track as each song ends. Use the popup or floating panel anytime to **Skip to Next Unplayed**, **Reshuffle Deck**, or **Load Full Large Playlist**.
- **Autoplay Mode**: Watch normally. Whenever YouTube tries to loop back into a recently played track, the guard reroutes to a fresh recommendation and displays a brief bottom-left toast notification.
- **Diagnostics**: Open the dashboard to view **Total Plays**, **Repeat Rate**, **Detected Anomalies**, **Auto-Fixed Count**, and **Top Repeated Songs**, or click **Export Diagnostic Report** to save a JSON file.

### GitHub Version Check & Updates

- **Browser Extension**: Automatically checks GitHub Releases every 6 hours (with a manual **Check for Updates** button in Settings) and displays a one-click download banner whenever a newer version is released.
- **Tampermonkey Userscript**: Includes `@updateURL` and `@downloadURL` pointing to the latest GitHub Release so Tampermonkey/Violentmonkey auto-updates natively, plus an in-panel version check button.
- **CLI Self-Updater** (for `git clone` users):
  ```bash
  # Check latest GitHub Release vs local version
  npm run update:check

  # Pull latest commits (fast-forward) and rebuild the userscript
  npm run update
  ```

### Diagnostic Report CLI Analyzer

Analyze one or more exported `yt-anti-repeat-report-*.json` files (or an entire folder) in your terminal. The CLI automatically deduplicates overlapping exports and prints **Top Looping Tracks**, an **ASCII Anomaly Breakdown**, **Source/Mode Stats**, and **Actionable Recommendations**:

```bash
# Analyze a single report (English output)
node scripts/analyze-report.mjs yt-anti-repeat-report-2026-12-08.json --lang en

# Merge and analyze a folder of multi-day reports, showing top 15 looping tracks
node scripts/analyze-report.mjs ./reports --top 15 --lang en

# Output merged summary as JSON
node scripts/analyze-report.mjs report1.json report2.json --json
```

### Configurable Options

| Setting | Default | Description |
| :--- | :---: | :--- |
| Master Switch | On | Enable or pause all detection and auto-fix behavior |
| Detect-Only Mode | Off | Log and notify on repeat anomalies without auto-skipping |
| Playlist True Shuffle | On | Take over playlist next-track selection with zero-repeat Fisher-Yates shuffle |
| Auto-Load Large Playlists (>100) | On | Auto-scroll playlist panel to load all tracks before shuffling (skips infinite Mixes) |
| Autoplay Anti-Repeat Guard | On | Filter recently played tracks out of Up Next autoplay |
| Auto-Clear Video Loop | On | Automatically disable unexpected `<video loop>` flags |
| Show Toast Notifications | On | Show brief bottom-left notifications when repeats are blocked or playlists finish loading |
| Cooldown Tracks | `20` | Treat tracks played within the last N plays as repeats |
| Cooldown Minutes | `120` | Treat tracks played within the last N minutes as repeats (`0` = track count only) |

---

## Building & Testing

Pure JavaScript with **zero external npm dependencies**. Requires **Node.js ≥ 18** (uses built-in `node:test`).

```bash
# 1. Clone the repository
git clone https://github.com/MasonKLiu/youtube-shuffle-fix.git
cd youtube-shuffle-fix

# 2. Run all automated unit tests
npm test

# 3. Rebuild the single-file Tampermonkey userscript after editing extension/core/engine.js or extension/content.js
npm run build:userscript

# 4. Syntax-check all extension and userscript files
npm run check
```

Direct Node commands (without `npm`):
- `node scripts/build-userscript.mjs`
- `node --test tests/engine.test.mjs`

---

## Project Structure

```text
youtube-shuffle-fix/
├── README.md                          # Traditional Chinese documentation
├── README.en.md                       # English documentation
├── LICENSE                            # MIT License
├── package.json                       # Zero-dep build & test scripts
├── extension/                         # Chrome / Edge Manifest V3 extension
│   ├── manifest.json                  # Extension manifest
│   ├── core/
│   │   └── engine.js                  # Pure JS detection, True Shuffle & autoplay guard engine
│   ├── content.js                     # YouTube & YouTube Music page monitor & auto-fixer
│   ├── background.js                  # Service worker (badge counters)
│   ├── popup.html / .css / .js        # Popup dashboard UI, settings & report export
│   └── icons/                         # Extension icons (16 / 48 / 128 px)
├── userscript/
│   └── youtube-anti-repeat.user.js    # Bundled Tampermonkey / Violentmonkey userscript
├── scripts/
│   ├── build-userscript.mjs           # Builds the .user.js from extension core
│   ├── analyze-report.mjs             # Terminal CLI analyzer for exported JSON diagnostic reports
│   └── check-update.mjs               # GitHub version checker & self-updater CLI
└── tests/
    └── engine.test.mjs                # Node.js built-in unit tests
```

---

## License

Released under the [MIT License](LICENSE). Contributions and PRs are welcome!
