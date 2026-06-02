---
name: project-architecture
description: Full data flow, component structure, and async patterns for YT as Article
---

# Project Architecture

## Component Structure

```
content.js (entry point)
├─ Page Detection
│  └─ getPageType() → watch vs browse pages
├─ Data Extraction Layer
│  ├─ waitForPageData() → polls for ytInitialPlayerResponse
│  ├─ fetchTranscript() → Innertube API → XML parsing → segments
│  ├─ getVideoMetadata() → ytInitialPlayerResponse parsing (title, author, viewCount, publishDate)
│  ├─ getVideoDescription() → ytInitialPlayerResponse
│  ├─ extractChapters() → regex on description text
│  └─ extractCommentsFromFrameworkUpdates() → mutations array parsing
├─ Data Processing Layer
│  ├─ formatTranscriptAsArticle() → group by silence, insert chapter headings
│  ├─ fetchCommentsViaAPI() → Innertube /next endpoint (fallback)
│  └─ hasMultipleSentences() → filter comments (2+ periods, 1+ with space)
└─ Rendering Layer
   ├─ createArticleElement() → builds DOM from data
   ├─ createPubHeader() → publication header with date
   ├─ setCustomFavicon() → SVG "yt" favicon
   └─ document.title override

popup.js
└─ Toolbar button state toggle (sends to background.js)

background.js
└─ Service worker, manages chrome.storage.local state

styles.css
└─ All styling (CSS variables, responsive, filters)
```

## Data Flow (Watch Page)

```
Page Load
  ↓
content.js loads
  ↓
chrome.runtime.sendMessage("getState") → background.js returns isEnabled
  ↓
[if enabled] applyTransform() → transformWatchPage()
  ↓
waitForPageData() (polls for ytInitialPlayerResponse)
  ↓
Extract in parallel:
  ├─ title (from ytInitialPlayerResponse.videoDetails)
  ├─ description (from ytInitialPlayerResponse)
  ├─ videoId (from URL params)
  ├─ INNERTUBE_API_KEY (from page HTML regex)
  └─ API key used for both transcript AND comments
  ↓
getVideoDescription() → extractChapters() (regex on description)
  ↓
fetchTranscript(videoId, apiKey)
  ├─ injectBridgeScript() (ANDROID client context)
  ├─ fetch XML from captions URL
  └─ parseXML → segments with text, offset, duration
  ↓
formatTranscriptAsArticle(segments, chapters)
  ├─ Group segments by silence (>1500ms gaps)
  └─ Insert chapter headings as sections
  ↓
extractCommentsFromFrameworkUpdates(ytInitialData)
  ├─ Try: parse mutations array from page
  └─ Fallback: fetchCommentsViaAPI() → Innertube /next endpoint
  ↓
createArticleElement(title, transcript, description, comments, metadata)
  ├─ Render header (category, title, deck, byline, ornament)
  ├─ Render transcript (sections with chapter headers, paragraphs)
  ├─ Render description section
  └─ Render comments section (filtered for >1 sentence)
  ↓
Hide YouTube (ytd-app { display: none; })
Insert article overlay into document.body
Set favicon (SVG "yt")
Set document.title ("title - by author")
```

## Async Patterns

### Pattern: Polling with Timeout
```javascript
async function waitForPageData(maxWaitMs = 10000) {
  const startTime = Date.now();
  while (Date.now() - startTime < maxWaitMs) {
    if (dataAvailable) return true;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return false;
}
```
Used for: waiting for page readiness, letting script tags load.

### Pattern: JSON Extraction from Script Tags
```javascript
const scripts = document.querySelectorAll('script');
for (const script of scripts) {
  if (script.textContent.includes('var ytInitialData = ')) {
    const jsonString = extractJSON(script.textContent); // manual brace-counting
    const data = JSON.parse(jsonString);
    return data;
  }
}
```
Used for: extracting ytInitialData, ytInitialPlayerResponse (no clean boundaries, need manual parsing).

### Pattern: Safe Navigation with Fallbacks
```javascript
const author = playerResponse?.videoDetails?.author || 'Unknown';
const viewCount = playerResponse?.videoDetails?.viewCount || null;
```
Used everywhere: prevents crashes on missing data.

### Pattern: Formatting Transcripts with State Machine
```javascript
for (let i = 0; i < segments.length; i++) {
  const segment = segments[i];
  const silenceGap = (segment.offset - lastEndTime) * 1000;
  
  // Check for chapter insertion
  if (chapterStartsHere) {
    currentParagraph = afterPeriod; // carry over
    lastEndTime = segment.offset;   // key: not 0
  }
  
  // Check for silence-induced paragraph break
  if (silenceGap > 1500 && currentParagraph.trim()) {
    saveCurrentParagraph();
    currentParagraph = '';
  }
  
  currentParagraph += segment.text;
  lastEndTime = segment.offset + segment.duration;
}
```
Key gotcha: `lastEndTime = segment.offset` (not 0) when resuming after chapter insertion, else silence-gap logic fires immediately.

## Innertube API Usage

Both transcript and comments use YouTube's internal Innertube API (quota-free):

**Transcript Flow:**
```
injectBridgeScript(videoId, apiKey)
  → POST /youtubei/v1/player
  → { context: { client: { clientName: 'ANDROID' } }, videoId }
  → response.captions.playerCaptionsTracklistRenderer.captionTracks[0].baseUrl
  → fetch baseUrl (XML)
  → parse <p t="0" d="3560"><s>text</s>...</p>
  → extract segments
```

**Comments Flow:**
```
extractCommentsFromFrameworkUpdates(ytInitialData)
  → try: ytInitialData.frameworkUpdates.entityBatchUpdate.mutations[].payload.commentEntityPayload
  → if empty:
    findContinuationToken(ytInitialData)
    → engagementPanels[0].engagementPanelSectionListRenderer.content.sectionListRenderer.contents[0].itemSectionRenderer.contents[*].continuationItemRenderer.continuationEndpoint.continuationCommand.token
    ↓
    POST /youtubei/v1/next?key=INNERTUBE_API_KEY
    → { context: { client: { clientName: 'WEB' } }, continuation: token }
    → response.frameworkUpdates.entityBatchUpdate.mutations[].payload.commentEntityPayload
    ↓
    extractCommentsFromFrameworkUpdates(response) (same function)
```

## Rendering Strategy

**Safe HTML rendering** — never use innerHTML:
```javascript
const p = document.createElement('p');
p.textContent = userText;  // safe, no HTML interpretation
section.appendChild(p);
```

**CSS for hiding** — set default in CSS, override in JS:
```css
ytd-app { display: none; } /* hidden by default */
```
```javascript
ytdApp.style.display = 'block'; /* shown on undo */
```
This prevents flash of YouTube before JS runs.

**Favicon as data URL** — SVG base64:
```javascript
const svg = `<svg>...</svg>`;
const dataUrl = 'data:image/svg+xml;base64,' + btoa(svg);
link.href = dataUrl;
```

## State Management

**Extension state** — stored in chrome.storage.local:
```javascript
chrome.runtime.onMessage.addListener((request) => {
  if (request.action === 'stateChanged') {
    isEnabled = request.enabled;
    applyTransform();
  }
});
```

**Popup toggles state** → background.js persists → all tabs receive message → content.js transforms.

## Error Handling

**Graceful degradation**:
- No transcript? Show "No transcript available."
- No comments? Skip comments section.
- No description? Skip description section.
- No chapters? Render all as one intro section.

**Logging for debugging**:
```javascript
console.log('[Comments] Found', items.length, 'items');
console.log('[Transcript] Parsed', segments.length, 'segments');
```
Use `[FeatureName]` prefix for grep-able logs.

## Performance Notes

- **5-second page load wait** → allows all scripts to execute, captions to load
- **Lazy comment loading** — frameworkUpdates often pre-loaded, API fallback only if needed
- **No heavy computation** — regex-based chapter extraction, no ML
- **CSS filters on images** — hardware-accelerated (grayscale, sepia, contrast)
- **Single CSS file** — no bundling needed

---

**Use this skill** when you need to understand how data flows through the extension, debug async issues, or add new features that touch multiple components.
