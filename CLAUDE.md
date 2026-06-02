# YT as Article - Design Documentation

Browser extension that transforms YouTube videos into literary magazine-style articles. Cross-browser (Chrome MV3 + Firefox MV2) with transcript formatting, chapter extraction, and reader comments.

## Project Overview

**Purpose**: Create a text-first reading experience for educational video content. Enables hands-free consumption (read while listening) with a classical magazine aesthetic.

**Status**: Functional with all major features complete (transcript, chapters, comments, metadata, styling)

**Tech Stack**:
- Vanilla JavaScript (no frameworks)
- CSS for styling with CSS variables
- Browser extension APIs (Chrome & Firefox)
- YouTube's Innertube API (internal, quota-free)

---

## Architecture

### Component Structure

```
content.js          Main content script (entry point, orchestrates all flows)
├─ Page Detection   getPageType(), determines watch vs browse pages
├─ Data Extraction
│  ├─ Transcript    fetchTranscript() → YouTube Innertube API
│  ├─ Metadata      ytInitialPlayerResponse parsing
│  ├─ Chapters      extractChapters() from description text
│  ├─ Comments      extractCommentsFromFrameworkUpdates() + Innertube API
│  └─ Description   getVideoDescription() from ytInitialPlayerResponse
├─ Data Processing
│  ├─ formatTranscriptAsArticle() groups segments by silence, inserts chapters
│  └─ hasMultipleSentences() filters for substantive comments
└─ Rendering
   ├─ createArticleElement() builds DOM
   └─ createPubHeader() builds publication header

popup.js            Toolbar button state toggle (minimal)
background.js       Service worker, manages extension state
styles.css          All styling (literary magazine theme)
manifest.json       Chrome MV3 config
manifest.firefox.json Firefox MV2 config
```

### Data Flow

1. **Page Load** → content.js loads, checks extension state
2. **User Toggles Extension** → background.js broadcasts state, content.js receives via chrome.runtime.onMessage
3. **applyTransform()** → calls transformWatchPage() if enabled, undoTransform() if disabled
4. **transformWatchPage()** → orchestrates all data extraction and rendering
5. **Render** → DOM inserted, YouTube hidden, favicon/title set

### Key Async Flows

#### Transcript Loading
```
waitForPageData()
  ↓ (polls for ytInitialPlayerResponse)
getVideoId() + injectBridgeScript()
  ↓ (extracts INNERTUBE_API_KEY and calls YouTube API)
fetchTranscript() + parseXML
  ↓
formatTranscriptAsArticle() (groups by silence, inserts chapter headings)
```

#### Comment Loading
```
ytInitialData extraction
  ↓
extractCommentsFromFrameworkUpdates() (pre-loaded comments on page)
  ↓ (if empty, fallback to)
Innertube API call with continuation token
  ↓
filterComments (hasMultipleSentences)
  ↓
render
```

---

## Critical Design Decisions & Trade-offs

### 1. **Event-Driven Data Waiting (vs Arbitrary Timeouts)**
**Decision**: `waitForPageData()` polls for ytInitialPlayerResponse presence instead of fixed 5s wait.

**Why**: 
- Faster on quick loads (100ms vs 5000ms)
- Timeouts on slow loads (graceful 10s fallback)
- User experience: responsive, not brittle

**How to Apply**: Whenever waiting for page state, poll for actual presence rather than time.

---

### 2. **Comment Extraction via frameworkUpdates + Innertube API Fallback**
**Decision**: Extract comments from initial `ytInitialData.frameworkUpdates` first, fall back to API.

**Why**:
- Most comments are pre-loaded on page (fast, no API call)
- Innertube API is quota-free (unlike official YouTube API)
- Reuses same API key we already get for transcript
- API response also has frameworkUpdates (consistent structure)

**Implementation**:
- `extractCommentsFromFrameworkUpdates()` parses mutations[].payload.commentEntityPayload
- Filters for multi-sentence comments (heuristic: 2+ periods, 1+ with space after)
- If no comments on page, makes Innertube API call to /youtubei/v1/next with continuation token

**Gotchas**:
- Continuation token is in `engagementPanels[0].engagementPanelSectionListRenderer.content.sectionListRenderer.contents[0].itemSectionRenderer.contents[*].continuationItemRenderer`
- API response has frameworkUpdates at root level, extract same way as initial page

---

### 3. **CSS-First Hiding of YouTube (vs JavaScript)**
**Decision**: `ytd-app { display: none; }` in styles.css, explicitly show on undo.

**Why**:
- Prevents flash of YouTube UI before JS runs
- CSS applies immediately on script load
- No layout shift, no FOUC (Flash of Unstyled Content)

**How to Apply**: When hiding page elements, use CSS defaults + JS overrides, not the reverse.

---

### 4. **Literary Magazine Aesthetic (Specific Color Palette)**
**Decision**: Palatino serif, `#FDF6EC` ivory bg, `#2D2012` dark text, `#8B4513` sienna accents.

**Why**:
- Evokes printed magazines/newspapers
- Accessible contrast ratios
- Warm but professional (approachable, not cold tech)
- Consistent with video about phone addiction (nostalgic medium)

**CSS Variables** (defined in :root):
```css
--yta-bg: #FDF6EC;        /* page background */
--yta-text: #2D2012;      /* primary text */
--yta-accent: #8B4513;    /* headings, borders, highlights */
--yta-font: 'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif;
--yta-max-width: 680px;   /* typographic measure (60-80 chars) */
```

---

### 5. **Title from Metadata, Not document.title**
**Decision**: Extract title from `ytInitialPlayerResponse.videoDetails.title`, override document.title.

**Why**:
- `document.title` includes notification count badges `(5)`, breaks article presentation
- Metadata has clean title
- Formatted as "Title - by Author" for byline style

**Gotcha**: Title variable is `let` not `const` (reassignment after metadata extraction).

---

### 6. **Video Metadata from ytInitialPlayerResponse, Not DOM**
**Decision**: Extract title, author, viewCount, publishDate from ytInitialPlayerResponse JSON.

**Why**:
- Reliable (single source of truth)
- Avoids brittle DOM selectors
- Reduces extraction errors
- Already parsing this for transcript anyway

**Paths**:
- `videoDetails.title`, `.author`, `.viewCount`
- `microformat.playerMicroformatRenderer.publishDate`

---

### 7. **Fixed 16:9 Thumbnail with aspect-ratio CSS**
**Decision**: `aspect-ratio: 16/9` + `object-fit: cover` on thumbnail img.

**Why**:
- Prevents layout shift (CLS) while image loads
- Thumbnail URL is always available (no API needed)
- Proper aspect ratio without distortion

**Implementation**: 
```html
<img class="yta-thumbnail" src="https://img.youtube.com/vi/{videoId}/maxresdefault.jpg" />
```

```css
.yta-thumbnail {
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: cover;
  filter: grayscale(100%) contrast(1.15) sepia(15%);
}
```

---

### 8. **Transcript Grouping by Silence (Not Sentiment/Length)**
**Decision**: Group segments into paragraphs on silence gaps > 1500ms.

**Why**:
- Natural pauses in speech = natural paragraph boundaries
- Aligns with how humans edit transcripts
- No NLP needed, deterministic

**Gotcha**: Chapter insertion logic must reset `lastEndTime = startTime` (not 0) to avoid false silence-gap detection.

---

### 9. **Chapter Headers as Sections (Not Separate Articles)**
**Decision**: Chapters become `<h2>` headers with accent border-top, content flows after.

**Why**:
- Maintains reading continuity
- Skimmable (visual hierarchy)
- Not fragmentary (no page breaks)

**Data Structure** (after formatting):
```javascript
[
  { type: 'intro', paragraphs: [...] },
  { type: 'section', title: 'Chapter 1', timeInSeconds: 60, paragraphs: [...] },
  ...
]
```

---

### 10. **Newline After First Sentence Bug (Subtle Chapter Boundary Issue)**
**Decision**: When inserting chapter heading mid-stream, carry over partial sentence with `lastEndTime = startTime`.

**Why**:
- Previous code: `lastEndTime = 0` caused silence-gap check to fire immediately, splitting carried-over text into its own paragraph
- Fix: `lastEndTime = startTime` makes gap = 0, keeping sentence intact under heading

**Lesson**: Subtle state bugs in loop logic. Always check what downstream logic expects.

---

## Best Practices for This Codebase

### 1. **Async/Await Everything Async**
All external data fetching uses async/await. `transformWatchPage()` is async, caller is event-driven.

```javascript
async function transformWatchPage() {
  await waitForPageData();
  const transcript = await fetchTranscript(videoId);
  // ...
}
```

### 2. **Parsing JSON from Script Tags (Repeated Pattern)**
We parse ytInitialData and ytInitialPlayerResponse multiple times. This pattern is used:

```javascript
const scripts = document.querySelectorAll('script');
for (const script of scripts) {
  if (script.textContent.includes('var ytInitialData = ')) {
    const jsonString = extractJSON(script.textContent);
    const data = JSON.parse(jsonString);
    // use data
    break;
  }
}
```

**Extracting JSON**: Manual brace-counting to find matching `}`. Use this when `JSON.parse(script.textContent)` fails (no clean boundaries).

### 3. **Responsive Design via CSS Media Queries**
- Desktop (800px+): full width, large fonts
- Tablet (600-800px): centered max-width, adjusted spacing
- Mobile (<600px): full bleed images, smaller fonts, tighter margins

Key: `--yta-max-width` changes at breakpoints.

### 4. **No Comments Without Substantial Content**
Filter: `hasMultipleSentences()` checks for 2+ periods with at least one followed by space.

```javascript
function hasMultipleSentences(text) {
  const sentencesWithSpace = (text.match(/\.\s/g) || []).length;
  const totalPeriods = (text.match(/\./g) || []).length;
  return sentencesWithSpace > 0 && totalPeriods > 1;
}
```

**Rationale**: Filters out low-effort comments (single sentence, emoji-only, etc).

### 5. **Console Logging for Debugging**
Add `console.log()` with prefixes like `[Comments]`, `[Bridge]` for searchable logs.

```javascript
console.log('[Comments] Found', items.length, 'items');
console.log('[Transcript] Parsed', segments.length, 'segments');
```

### 6. **CSS Comments for Section Boundaries**
Major sections have CSS comments:

```css
/* Transcript section */
.yta-transcript { ... }

/* Comments/Reader Responses section */
.yta-comments { ... }
```

---

## Styling System

### Color & Typography Hierarchy

| Element | Font Size | Weight | Color | Purpose |
|---------|-----------|--------|-------|---------|
| `h1` (title) | 2.5rem | 700 | text | Main headline |
| `h2` (section/about) | 1.3rem | 700 | accent | Section headers |
| `.yta-category` | 12px | 700 | accent | "VIDEO" label |
| `.yta-byline` | 14px | 500 | accent | "By Author · Views · Date" |
| `.yta-deck` | 1.1rem | — | text | Subtitle (italic) |
| `p` (body) | 16px | — | text | Transcript paragraphs |
| `.yta-comment-author` | 14px | 700 | accent | Comment author (uppercase) |
| `.yta-comment-text` | 15px | — | text | Comment text |

### Spacing Conventions

- **Header**: 2-3rem margins
- **Section**: 3rem top, 1.5rem bottom
- **Paragraph**: 1.5em bottom margin
- **Comment**: 2.5em between comments, 1.5em padding inside
- **Reply**: 1.5em left indent, 1.25em padding

### Filters & Effects

**Thumbnail**: `grayscale(100%) contrast(1.15) sepia(15%)` — vintage newsprint look
**Links**: Accent color, underlined, visited state darker

---

## Extension Structure (Chrome MV3 + Firefox MV2)

### Manifest Differences

**Chrome (MV3)** - manifest.json:
- `"action"` (modern toolbar button)
- `"host_permissions"` for YouTube
- Service worker (`background.service_worker`)

**Firefox (MV2)** - manifest.firefox.json:
- `"browser_action"` (legacy toolbar button)
- `"permissions"` for YouTube + tabs API
- Background script (`background.js`)

### Build Process

```bash
npm run build
# → rm -rf dist
# → build:chrome (copy files, zip)
# → build:firefox (copy files, zip, use manifest.firefox.json)
```

Both end up in `dist/{chrome,firefox}/` with zips for distribution.

---

## External APIs & Integrations

### YouTube Innertube API (Internal, Quota-Free)

**Used for**:
1. **Transcript**: `/youtubei/v1/player` → extract captions baseUrl → fetch XML
2. **Comments**: `/youtubei/v1/next` → continuation token → parse frameworkUpdates

**Key**: Same `INNERTUBE_API_KEY` from page, no official registration needed, no quota.

**Pattern**:
```javascript
const apiKey = document.documentElement.innerHTML.match(/"INNERTUBE_API_KEY":"([^"]+)"/)[1];
const response = await fetch(`https://www.youtube.com/youtubei/v1/player?key=${apiKey}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ context: {...}, videoId })
});
```

### YouTube's XML Transcript Format

Format: `<p t="0" d="3560"><s>text</s><s t="440"> more</s></p>`
- `t` = start time (ms)
- `d` = duration (ms)
- `<s>` = segment with optional offset

Parsed into segments: `{ text, offset (s), duration (s) }`

---

## How to Add Features

### Adding a New Data Field (e.g., video length)

1. Extract from `ytInitialPlayerResponse` (add to metadata extraction in `transformWatchPage()`)
2. Pass to `createArticleElement()` via data object
3. Render in article (add to template in `createArticleElement()`)
4. Style in `styles.css`
5. Build: `npm run build`

### Adding a New Comment Filter

1. Update `hasMultipleSentences()` or create new function
2. Call in `extractCommentsFromFrameworkUpdates()` before `comments.push()`
3. Test manually (reload extension, check console)

### Changing Styling

1. Edit `styles.css` (global, or media-query scoped)
2. CSS variables at `:root` for theme consistency
3. No CSS framework, just vanilla (keep it light)
4. Build: `npm run build`

### Debugging a Feature

1. Open YouTube in browser
2. F12 → Console
3. Look for logs with `[FeatureName]` prefix
4. Check Network tab for API calls
5. Check Elements tab for rendered DOM

---

## Common Patterns

### Extracting Data from Page JSON

All extraction follows this pattern:
1. Find script tag containing variable assignment
2. Manually parse JSON (if needed)
3. Navigate object paths (safe with `?.` chaining)
4. Provide fallback values

```javascript
const author = playerResponse?.videoDetails?.author || 'Unknown';
```

### Async Data Processing

```javascript
async function transformWatchPage() {
  // 1. Wait for page readiness
  await waitForPageData();
  
  // 2. Extract synchronous data
  const title = getVideoTitle();
  
  // 3. Extract async data (in parallel if possible)
  const transcript = await fetchTranscript(videoId);
  
  // 4. Process data
  const formatted = formatTranscriptAsArticle(transcript);
  
  // 5. Render
  const article = createArticleElement({ title, transcript: formatted, ... });
}
```

### Rendering HTML Safely

No HTML injection risk (no `innerHTML`). Use `textContent` for user data:

```javascript
const p = document.createElement('p');
p.textContent = para;  // safe (no HTML interpreted)
transcriptSection.appendChild(p);
```

---

## Known Limitations & Future Work

### Limitations

1. **No Comments on Some Videos**: If frameworkUpdates empty AND API fails, no comments shown. Graceful degradation (article still readable).
2. **No Replied-To Comment Display**: We parse replies but don't currently show them. Data structure supports it.
3. **No Offline Mode**: Extension requires live YouTube connection.
4. **No Custom Styling**: User can't customize colors/fonts.

### Potential Improvements

1. **Cache Transcripts**: Store locally so users can re-read offline
2. **Dark Mode**: Add theme toggle via popup
3. **Export as PDF**: Download article as document
4. **Subtitles Toggle**: Show/hide in sidebar
5. **Text Size Control**: Let user adjust font size in popup
6. **Reading Progress Indicator**: Show % through article

---

## Testing & Debugging Checklist

- [ ] **Transcript**: Load video → check segments grouped correctly by silence
- [ ] **Chapters**: Verify chapter headings inserted at right positions
- [ ] **Comments**: Check frameworkUpdates populated, then API fallback
- [ ] **Metadata**: Title from videoDetails, author from videoDetails, date parsed
- [ ] **Favicon**: SVG "yt" renders correctly, restored on disable
- [ ] **Title Override**: Document title is clean (no notification count)
- [ ] **Responsive**: Test mobile (600px), tablet (800px), desktop (1200px)
- [ ] **Performance**: No janky scrolling, loads in <5s
- [ ] **Browser Compat**: Test on Chrome and Firefox
- [ ] **Disable/Enable**: Toggle extension multiple times, state persists

---

## Development Workflow

1. **Edit code** in `content.js`, `styles.css`, etc.
2. **Build**: `npm run build` (creates dist/)
3. **Reload Extension**: 
   - Chrome: chrome://extensions → reload
   - Firefox: about:debugging → reload
4. **Test**: Open YouTube video, toggle extension
5. **Debug**: F12 → Console for logs, Network for API calls
6. **Commit**: `git add . && git commit -m "message"`

---

## Context Management Notes

This document captures:
- **Architecture**: Data flow, component structure, async patterns
- **Decisions**: Why things work the way they do (tradeoffs, rationale)
- **Patterns**: Repeated code idioms (JSON extraction, async flows, rendering)
- **Styling**: Theme, hierarchy, responsive breakpoints
- **APIs**: Innertube, ytInitialData/ytInitialPlayerResponse structure
- **Procedural Knowledge**: Common tasks (adding features, debugging, testing)

**For Future Sessions**: Start with this document to understand context, then dive into specific files.
