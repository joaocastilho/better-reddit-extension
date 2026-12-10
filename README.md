# Reddit Focus — Fullscreen Reader

A distraction-free Chromium extension (Manifest V3) for browsing Reddit posts full screen using the Left and Right arrow keys with a customizable auto-next timer.

## Features

- **Full-screen, zero-distraction layout**: Displays only the post content alongside the title, poster (`u/...`), date, and subreddit (`r/...`). Promoted posts, sidebars, and vote/comment clutter are hidden.
- **Keyboard navigation**: Browse posts instantly with `ArrowLeft` and `ArrowRight` with upcoming image preloading and automatic infinite pagination.
- **Auto-next timer**: Smooth top-edge progress bar with configurable interval (`3s`–`60s`), `Space` to pause/resume, `[` / `]` to adjust speed on the fly, automatic pause when switching tabs, and optional **Wait for videos to finish**.
- **All Reddit post formats supported**:
  - Single images & high-res previews
  - Multi-image galleries (`ArrowUp` / `ArrowDown` for slides)
  - Reddit native videos with synchronized audio tracks (`M` to mute/unmute)
  - Crossposts, external links, and cleanly typeset self/text posts with sanitized HTML
- **Two ways to launch**:
  1. Directly over any Reddit page via the bottom-right **Focus mode** button, toolbar popup, or `Alt+Shift+F`.
  2. Standalone fullscreen viewer from the toolbar popup for any subreddit or Reddit URL.

## Installation (Chrome, Edge, Brave, Arc, Vivaldi)

1. Clone or download this repository:
   ```bash
   git clone https://github.com/joaocastilho/better-reddit-extension.git
   ```
2. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
3. Enable **Developer mode** in the top right.
4. Click **Load unpacked** and select the `better-reddit-extension` folder.
5. Visit any Reddit page and click **Focus mode** (or click the extension icon in your browser toolbar).

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `←` / `→` | Previous / next post |
| `↑` / `↓` | Previous / next slide in gallery posts |
| `Space` | Pause / resume auto-next timer |
| `[` / `]` | Decrease / increase timer interval by 2s |
| `F` | Toggle browser fullscreen |
| `M` | Mute / unmute video audio |
| `O` | Open original post on Reddit |
| `H` | Show / hide controls |
| `Esc` | Exit fullscreen focus mode |
| `Alt+Shift+F` | Global shortcut to toggle focus mode |

## Permissions

- `storage` — Saves your auto-next timer and viewing preferences locally/via browser sync.
- `tabs` — Detects whether the active tab is a Reddit page to toggle fullscreen focus mode directly on that tab.
- `https://*.reddit.com/*` & `https://*.redd.it/*` — Loads Reddit posts and synchronized Reddit media tracks. No data is collected or sent to any third-party server.

## Project Structure

```text
better-reddit-extension/
├── manifest.json             # Manifest V3 extension configuration
├── icons/                    # Extension icons (16, 48, 128 px)
├── background/
│   └── service-worker.js     # Keyboard command handler & tab coordination
├── content/
│   └── content.js            # Reddit page launcher, fullscreen overlay, same-origin fetch & DOM fallback
├── viewer/
│   ├── viewer.html           # Fullscreen post reader UI
│   ├── viewer.css            # Gallery-dark layout & auto-hiding HUD styles
│   └── viewer.js             # Keyboard nav, media/text renderers, rAF auto-next timer
├── popup/
│   ├── popup.html            # Extension toolbar popup
│   ├── popup.css             # Popup styles
│   └── popup.js              # Launch controls & synced settings
└── lib/
    ├── reddit-api.js         # Reddit URL parser, JSON fetcher & post normalizer
    ├── sanitizer.js          # Native Sanitizer API + safe allowlist fallback
    ├── origin-utils.js       # Strict cross-frame origin validation
    ├── date-format.js        # Date and relative timestamp formatting
    └── storage.js            # Settings defaults & chrome.storage wrapper
```
