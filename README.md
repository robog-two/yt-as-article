# YT as Article

Transform YouTube videos into readable articles with a literary magazine aesthetic.

## Features

- **Article View**: Converts YouTube watch pages into clean article format
- **Smart Typography**: Uses Palatino serif fonts with warm, inviting colors
- **Transcript Display**: Automatically fetches and formats video transcripts as prose
- **Threaded Comments**: Displays comments in a clean, readable text format
- **Global Toggle**: Switch between article mode and normal YouTube with a toolbar button
- **Cross-browser**: Works on Chrome/Chromium and Firefox
- **Image Removal**: Strips thumbnails and images sitewide for a distraction-free reading experience

## Installation

### Chrome / Chromium

1. Clone or download this repository
2. Open `chrome://extensions/`
3. Enable "Developer mode" (top right)
4. Click "Load unpacked"
5. Select the `yt-as-article` directory
6. The extension icon should appear in your toolbar

### Firefox

1. Clone or download this repository
2. Open `about:debugging`
3. Click "This Firefox"
4. Click "Load Temporary Add-on"
5. Navigate to this directory and select `manifest.firefox.json`

## Usage

### Toggle Article Mode

Click the extension icon in your toolbar to toggle article mode on/off.

- **ON**: YouTube pages display as articles with serif fonts and warm colors
- **OFF**: YouTube displays normally

### On Video Pages (`/watch`)

When article mode is enabled:
- The video player is hidden
- The transcript is fetched from YouTube's captions API
- Content is displayed as: Title → Transcript → Description → Comments
- Transcript is auto-formatted into prose paragraphs based on silence gaps

### On Other YouTube Pages

- Thumbnails and images are hidden
- The page is re-styled with serif fonts and the literary magazine theme

## Styling

The extension uses a "literary magazine" color scheme:

- **Background**: `#FDF6EC` (warm ivory)
- **Text**: `#2D2012` (dark brown)
- **Accent**: `#8B4513` (sienna/rust)
- **Font**: Palatino, serif
- **Line height**: 1.8
- **Max width**: 680px

All values can be customized by editing `styles.css`.

## Technical Details

### Files

- `manifest.json` - Chrome MV3 manifest
- `manifest.firefox.json` - Firefox MV2 manifest
- `background.js` - Service worker for toggle state management
- `content.js` - Main transformation logic (transcript fetching, DOM manipulation)
- `styles.css` - Article styling and site-wide theme
- `popup.html` / `popup.js` - Toolbar popup UI
- `icons/` - Extension icons

### Data Sources

- **Transcript**: Fetched from YouTube's own captions API via `ytInitialPlayerResponse`
- **Description**: Extracted from YouTube's DOM
- **Comments**: Extracted from rendered comment elements (supports lazy-loading via MutationObserver)

### Browser Compatibility

- **Chrome**: Manifest Version 3 (MV3)
- **Firefox**: Manifest Version 2 (MV2)
- Uses `chrome.*` APIs, which Firefox aliases for compatibility

## Known Limitations

- Videos without captions show "No transcript available"
- Comment extraction depends on YouTube's rendered DOM (only shows comments that have loaded)
- Timestamps are not included in the transcript view
- The extension works best on desktop browsers

## Releasing to Firefox Add-ons

```bash
bun install
bun release              # same as: bun run package:firefox
```

This cleans and rebuilds `dist/firefox/`, runs `web-ext lint` (must report 0 errors), and writes `dist/yt-as-article-firefox-<version>.zip`. Bump the version in `manifest.json`, `manifest.firefox.json` and `package.json` first (the build fails if they disagree, and AMO needs a higher version than the published one). Keep the gecko id `yt-as-article@robog.net`.

Manual steps on addons.mozilla.org:

1. Developer Hub -> My Add-ons -> YT as Article -> Upload New Version
2. Upload the zip from `dist/`
3. When asked "Do you need to submit source code?", answer No (no minification, bundling or transpiling; the zip is the source)
4. Add release notes and submit

## Build

To prepare for distribution:

```bash
npm install
npm run build:chrome  # For Chrome distribution
npm run build:firefox # For Firefox distribution
```

This creates a `dist/` folder ready for packaging.

## Future Enhancements

Possible improvements for future versions:

- User settings/preferences UI
- Export to PDF/ePub
- Dark mode for the article
- Keyboard shortcuts
- Comment filtering/sorting
- Full comment thread expansion
- Custom color schemes

## License

MIT
