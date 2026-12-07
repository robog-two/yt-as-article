# YT as Article - Core Project Guide

Browser extension: transforms YouTube videos into literary magazine-style articles.

## Build & Test

```bash
bun run build              # dist/{chrome,firefox}/ + dist/yt-as-article-chrome.zip
bun run build:chrome       # chrome only
bun run build:firefox      # firefox only
bun run lint:firefox       # web-ext lint on dist/firefox
bun run package:firefox    # build + lint + dist/yt-as-article-firefox-<version>.zip (AMO upload)
bun release                # alias for package:firefox (note: `bun build` is bun's bundler, not our script)
bun run package:source     # source zip for AMO review: dist/yt-as-article-source-<version>.zip
bun test tests/            # unit tests
```

scripts/build.js derives the file list from the manifests (fails if a referenced file is missing or the 3 versions disagree) and copies it plus fonts/ and icons/. Firefox build overwrites manifest.json with manifest.firefox.json. Test by loading unpacked extension from dist/{chrome,firefox}/.

## Code Style

- **Vanilla JS** — no frameworks, no jQuery
- **textContent only** — never innerHTML (safe HTML rendering)
- **Async/await** — all external data fetching is async
- **CSS variables** — theme colors in :root, responsive via media queries
- **No comments except WHY** — don't explain WHAT the code does, only non-obvious constraints

## Workflow

- **Console prefixes** — use `[FeatureName]` in console.log for searchable debugging
- **Variable scoping** — title is `let` not `const` (reassigned after metadata extraction)
- **Chapter insertion** — when inserting mid-stream, set `lastEndTime = startTime` (not 0) to avoid false silence-gap detection
- **Comment filtering** — requires 2+ periods with at least one followed by space (heuristic for substantive comments)

## Architecture

- **Entry point** — content.js, event-driven on page load
- **Page detection** — watch pages trigger transformWatchPage(), others hide YouTube entirely
- **Data flow** — extract metadata → transcript → chapters → comments → format → render
- **API** — YouTube's Innertube (internal, quota-free), same key used for transcript and comments

See @.claude/skills/project-architecture.md for full data flow and component structure.

## Styling

- **Theme**: Literata (bundled in fonts/, injected by fonts.js) with Charter/Georgia fallback; warm paper `--yta-bg` #F7F1E6, text #2A241D, one muted accent #7A4519; automatic dark theme via `prefers-color-scheme`
- **Reading**: ~65 character measure (`--yta-max-width: 58ch`), 1.1875rem body, line-height 1.6, left-aligned, rem units only
- **Tokens**: use the `--yta-*` variables (colour, spacing scale `--yta-space-1..6`, fonts); never hard-code colours in new CSS
- **Responsive**: breakpoints at 800px and 600px
- **Images**: subtle desaturation (`--yta-image-filter`), not grayscale

See @.claude/skills/styling-system.md for typography hierarchy and spacing conventions.

## Critical Gotchas

1. **ytInitialData vs ytInitialPlayerResponse** — different data at different places in page JSON
2. **Comments in frameworkUpdates** — initial page has pre-loaded comments, API response also has frameworkUpdates (extract same way)
3. **Continuation token buried** — lives at `engagementPanels[0]...itemSectionRenderer.contents[*].continuationItemRenderer`
4. **Silent thumbnail fails gracefully** — if maxresdefault.jpg 404s, img still loads (16:9 aspect-ratio reserves space)

5. **Mobile site (m.youtube.com, Firefox Android)** — `ytInitialData` is a hex-escaped string literal (`'\x7b\x22...'`), root is `<ytm-app>`, rows are `videoWithContextRenderer` (`headline`, `shortViewCountText`), watch data lives in `singleColumnWatchNextResults`, and there is often no inline watch data after SPA navigation (fetched via /player + /next with the page's own client context). Use `YTA.transcript.extractJsonVar`; `yt-navigate-finish` is not reliable there, so content.js also polls the URL. Site CSS styles bare `header`/`h1-h3`; keep the resets in styles.css. Fixtures: tests/fixtures/mobile/.

## Data Extraction Patterns

All external data comes from page JSON or YouTube Innertube API. See @.claude/skills/comment-extraction.md and @.claude/skills/transcript-processing.md for specifics.

Recurring pattern: find script tag → manually parse JSON (brace-counting) → navigate with safe chaining (`?.`) → fallback values.

## When to Use Skills

- **Architecture deep-dive**: @.claude/skills/project-architecture.md
- **Transcript grouping logic**: @.claude/skills/transcript-processing.md  
- **Comment extraction**: @.claude/skills/comment-extraction.md
- **Innertube API usage**: @.claude/skills/innertube-api.md
- **Styling details**: @.claude/skills/styling-system.md

## Related Files

- Package.json: build commands, dev dependency web-ext only (bun.lock)
- Manifest.json / manifest.firefox.json: browser extension config (MV3 vs MV2)
- popup.js: toolbar button, minimal state toggle
- background.js: service worker, manages extension state across pages

---

**Last updated**: Post-development consolidation. Full context originally captured in collapsed CLAUDE.md; now split into lean core + skills for context efficiency per Anthropic best practices.
