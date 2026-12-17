# Link Diary (`DiaryJack`)

A zero-dependency, offline-capable personal link directory with collection filters, instant search, JSON backup/restore, light/dark themes, and an integrated **Wticky** (WALL-E–styled) work and wellness assistant.

## Features

- **Personal Link Directory:** Save links with display names, icons, collections (`Repositories`, `Work Tools`, `Learning`, `Resources`, `Other`), and optional notes.
- **Fast Search, Filtering & Drag Reordering:** Search across names, URLs, notes, and collections (press `/` to jump to search, `Escape` to clear), filter by collection chips, sort by newest, oldest, A–Z, or **drag and drop cards** (mouse, touch grip `⋮⋮`, or keyboard Arrow keys on `⋮⋮`) into a persistent **Custom order**.
- **Pin, Copy, Edit & Delete:** Pin priority links to the top, copy URLs with clipboard fallback, edit saved entries, and delete with an in-app confirmation modal.
- **Duplicate & URL Safety Checks:** Validates `http:` / `https:` links, normalizes bare domains on input, warns on duplicate URLs (ignoring trailing slashes and host casing), and escapes all rendered data.
- **JSON Backup & Restore:** Export saved links to `link-diary-backup.json` and import backups with automatic deduplication.
- **Light & Dark Themes:** Respects system preference on first load and persists theme choice in `localStorage`.
- **Installable PWA & Offline Ready:** Includes `manifest.json`, SVG/PNG/maskable app icons (`icons/`), and `service-worker.js` when served over HTTPS or `localhost` to install as an app and cache assets for offline access.
- **Wticky Assistant (WALL-E Look), Deep Analysis & Persistent Priority Reminders:** Floating WALL-E–styled assistant named **Wticky** that alternates between **Jack** and **Boss** with natural time-of-day greetings and data/time mood reactions, provides a live **Workspace Analysis (`📊`)** (duplicate links, undocumented items, unused collections, task/reminder counts, and care stats), tracks daily water (2,500 ml goal) and meals, runs Excel/Power Query/payroll quizzes (`🎲`), checks monthly statutory dates (TDS / PF / ESIC), and supports **custom priority task reminders based on your instruction** (`Normal`, `⚡ High`, `🔥 Urgent`)—nagging persistently with chimes/notifications until marked **Over & Done ✓** or snoozed.

## Project Structure

```text
DiaryJack/
├── index.html          # Semantic HTML layout, dialogs, and PWA/icon links
├── styles.css          # Theme variables, tactile 3D button styles, layout, and animations
├── app.js              # Link Diary logic, Wticky assistant, and service worker registration
├── manifest.json       # PWA manifest (relative scope/start_url for GitHub Pages)
├── service-worker.js   # Offline caching (network-first HTML, stale-while-revalidate assets)
├── icons/
│   ├── icon.svg                # Scalable vector app icon
│   ├── icon-192.png            # 192x192 PWA icon
│   ├── icon-512.png            # 512x512 PWA icon
│   ├── icon-maskable-512.png   # 512x512 adaptive maskable PWA icon
│   └── apple-touch-icon.png    # 180x180 iOS Home Screen icon
├── README.md           # Project overview and usage
└── DEPLOY_README.txt   # Step-by-step GitHub Pages & local server deployment guide
```

## Running Locally

- **Quick open:** Open `index.html` directly in a browser (core Link Diary, Wticky, and `localStorage` persistence work immediately; Service Worker offline caching is skipped on `file://`).
- **With Service Worker / offline caching:** Serve the folder from a local static server (`http://localhost`) or deploy to GitHub Pages. See `DEPLOY_README.txt` for commands and deployment steps.

## Data & Privacy

All data stays local to your browser in `localStorage`:
- `linkDiaryEntries_v1` — saved links
- `linkDiaryTheme` — light/dark theme preference
- `linkDiaryBuddy` — Wticky daily water/meal counters and follow-up tasks/reminders

Export a JSON backup (`Export` button) before clearing browser storage or switching devices.
