# BookMyShow Seat Monitor

A small personal Node.js app that monitors BookMyShow seat availability from the Accessibility dialog and sends Telegram alerts when more seats become available in configured rows and seat ranges.

This is not a SaaS app. It uses one Chromium browser, up to three monitors by default, JSON storage, and Telegram commands only.

## Install

```bash
npm install
```

Playwright may also need browser binaries:

```bash
npx playwright install chromium
```

## Configure

Copy `.env.example` to `.env` and fill in:

```env
BOT_TOKEN=your_telegram_bot_token
ALLOWED_USER_IDS=123456789,987654321
HEADLESS=true
MAX_MONITORS=3
```

`ALLOWED_USER_IDS` are Telegram numeric user ids. Only these users can run commands. Alerts go to all allowed users.

## Run

```bash
npm start
```

The app loads `storage/monitors.json`, starts one Chromium browser, launches the Telegram bot, and automatically resumes all monitors whose status is `RUNNING`.

## Docker

```bash
docker build -t bookmyshow-seat-monitor .
docker run --env-file .env -v "%cd%/storage:/app/storage" -v "%cd%/browser-profile:/app/browser-profile" bookmyshow-seat-monitor
```

On macOS/Linux, use `$(pwd)` instead of `%cd%`.

## Telegram Commands

`/new` creates and starts a monitor.

`/list` and `/status` show configured monitors.

`/edit` changes category, rows, seat range, and polling interval without stopping the monitor.

`/stop` stops polling and closes that monitor page.

`/resume` opens a new page and continues polling.

`/delete` closes the page and removes the monitor from JSON.

## How Monitoring Works

Each monitor owns one Playwright page. Polling reloads that page with `page.reload()`.

The scraper only reads:

- `select#category-select`
- `select#row-select`
- `tbody tr td`

It does not scrape the graphical seat map, use OCR, canvas, CSS classes, or BookMyShow APIs.

On every poll, the app compares current row counts with `previousCounts`. It sends an alert only when the current count for a row is greater than the previous count and greater than zero. Counts are saved after every poll using an atomic JSON write.

## Files

- `app.js` starts the app.
- `config.js` loads `.env`.
- `bot.js` handles Telegram commands.
- `browser.js` owns the single Chromium browser.
- `scraper.js` reads the Accessibility dialog.
- `monitor.js` schedules polling and sends alerts.
- `storage.js` reads and writes `storage/monitors.json`.

## Troubleshooting

If login/session expires, open with `HEADLESS=false`, complete the browser session manually once, then restart the app. The browser profile is stored in `browser-profile/`.

If the Accessibility dialog cannot be found, the app notifies all allowed Telegram users and retries on the next polling interval.
