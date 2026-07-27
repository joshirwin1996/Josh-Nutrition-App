# Aithereal Nutrition Command Center

A private, offline-first nutrition tracker built as a Progressive Web App for Android.

## Included

- Daily calories, protein, carbs, fat, fiber, water, caffeine, and food spending
- Full and quick food logging
- Planned versus impulse-purchase tracking
- Work-shift food tagging
- Favorites and recent-food shortcuts
- Daily check-ins for hunger, energy, focus, and digestion
- Searchable history and CSV export
- Multi-page PDF statements for printing and archiving
- Weekly/monthly-style insights and trend summaries
- JSON backup and restore
- Dark/light themes
- Offline support and Android home-screen installation

## PDF statements

The app builds a bank-statement style PDF of everything you have logged. It is laid out for reading and printing, and it happily runs to twenty or more pages.

Each statement contains:

1. A cover page with the period, a summary tile grid, and a contents list with page numbers
2. Period totals against your targets, including how many entries actually carried each value
3. Monthly and weekly cycle summaries
4. A daily ledger: every entry in date order, grouped by day, with per-day totals, water, and check-in scores
5. A water log and a check-in log
6. A food spending ledger with a running total, plus breakdowns by spending type and planning status
7. Food frequency rankings
8. Descriptive observations
9. An appendix of the targets in force and how complete the underlying data was

Every page carries a running header and a `Page X of Y` footer.

**Two ways to export:**

- **History → Export PDF** uses whatever filters are active on that screen (dates, search text, meal, planning type). The applied filter is printed on the cover.
- **Settings → PDF statement** offers a period selector (last 30 days, last 90 days, this month, this year, all records, or a custom range) and checkboxes to leave out sections you do not need.

The statement respects your display preferences. If calorie totals or food spending are hidden in Settings, those columns are left out of the PDF as well.

The file downloads to your device's Downloads folder. On Android you can then open it in any PDF viewer, print it, or share it.

### How PDF generation works

Generation happens entirely on your device. Nothing is uploaded.

The app uses [jsPDF](https://github.com/parallax/jsPDF) and [jsPDF-AutoTable](https://github.com/simonbengtsson/jsPDF-AutoTable), both MIT licensed. It first checks for optional local copies in `vendor/`; when those files are absent, it loads pinned CDN copies and stores them in the browser's Cache Storage. The first PDF export therefore needs an internet connection, while later exports can work offline on the same device.

A ninety-day dataset of roughly 370 entries produces a forty-page statement in under two seconds.

## Run locally

The service worker and installation features require `localhost` or HTTPS. Do not open `index.html` directly with `file://`.

From this folder, run one of these commands:

```bash
python -m http.server 8080
```

or

```bash
npx serve .
```

Then open `http://localhost:8080` in a browser.

## Host and install on Android

Upload all files to an HTTPS static host such as GitHub Pages, Netlify, Cloudflare Pages, or another static web host. Upload every file in this package. A `vendor/` folder is optional because the app now has a pinned CDN fallback and locally caches the libraries after the first successful export.

Open the hosted URL in Android Chrome. Use the browser menu and choose **Add to Home screen** or **Install app**. The in-app Install button becomes available when Chrome reports that the app is installable.

## File layout

```
index.html
app.js
pdf-report.js          statement generator
styles.css
service-worker.js
manifest.json
icon-192.png
icon-512.png
vendor/                  optional local PDF libraries
  jspdf.umd.min.js
  jspdf.plugin.autotable.min.js
```

## Updating an existing install

The service worker cache name was bumped to `aithereal-nutrition-v1.1.1`. Once the new files are live, close and reopen the installed app; the old cache is deleted automatically on activation. Your logged data is untouched by the update.

## Data safety

All records are stored in the browser's local storage. Export a JSON backup regularly. Clearing site data or uninstalling without a backup may erase records.

A PDF statement is a readable archive, not a restorable one. Keep JSON backups for restoring, and PDFs for reviewing.
