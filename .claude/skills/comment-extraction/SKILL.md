---
name: comment-extraction
description: How YouTube comments are extracted from frameworkUpdates and the Innertube API
---

# Comment Extraction

## Strategy: Two-Phase Fallback

YouTube pre-loads some comments in `ytInitialData.frameworkUpdates` on the page. If none are available, fall back to the Innertube API.

```javascript
// Phase 1: Try frameworkUpdates (fast, no API call)
let comments = extractCommentsFromFrameworkUpdates(ytInitialData);

// Phase 2: Fallback to API (if Phase 1 empty)
if (comments.length === 0 && apiKey && videoId) {
  comments = await fetchCommentsViaAPI(videoId, apiKey);
}
```

## Phase 1: Extract from frameworkUpdates

### Data Structure

YouTube stores comments as mutations:
```javascript
ytInitialData.frameworkUpdates.entityBatchUpdate.mutations[{
  payload: {
    commentEntityPayload: {
      properties: {
        authorButtonA11y: "Username",
        content: { content: "Comment text" },
        publishedTime: "1 day ago"
      },
      toolbar: {
        likeCountNotliked: "123",
        replyCount: "5"
      }
    }
  }
}]
```

### Extraction Code

```javascript
function extractCommentsFromFrameworkUpdates(ytInitialData) {
  const comments = [];
  const mutations = ytInitialData.frameworkUpdates?.entityBatchUpdate?.mutations || [];

  for (const mutation of mutations) {
    const payload = mutation.payload?.commentEntityPayload;
    if (!payload) continue;

    const author = payload.properties?.authorButtonA11y || 'Unknown';
    const text = payload.properties?.content?.content || '';

    // Filter for multi-sentence comments (see hasMultipleSentences)
    if (text && hasMultipleSentences(text)) {
      comments.push({
        author,
        text,
        replies: []  // data structure supports replies, not currently populated
      });
    }
  }

  return comments.length > 0 ? comments : null;
}
```

**Why this works**:
- Comments are already parsed as JSON in ytInitialData
- No API call needed (fast)
- Same extraction works on API responses (see Phase 2)

## Phase 2: Innertube API Fallback

### Finding the Continuation Token

If no comments in frameworkUpdates, fetch more via Innertube API. First, find the continuation token:

```javascript
function findContinuationToken(ytInitialData) {
  // Look in engagement panels for the comments panel
  for (const panel of ytInitialData.engagementPanels) {
    if (panel.engagementPanelSectionListRenderer?.panelIdentifier === 'engagement-panel-comments-section') {
      // Navigate into the section list
      const panelContent = panel.engagementPanelSectionListRenderer.content;
      const contents = panelContent?.sectionListRenderer?.contents || [];
      
      // Look for continuation item in the first item section
      for (const item of contents) {
        if (item.itemSectionRenderer?.contents) {
          for (const subItem of item.itemSectionRenderer.contents) {
            if (subItem.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token) {
              return subItem.continuationItemRenderer.continuationEndpoint.continuationCommand.token;
            }
          }
        }
      }
    }
  }
  return null;
}
```

**Path** (deep and nested):
```
engagementPanels[0]                          // "engagement-panel-comments-section"
  .engagementPanelSectionListRenderer.content
    .sectionListRenderer.contents[0]
      .itemSectionRenderer.contents[*]
        .continuationItemRenderer
          .continuationEndpoint
            .continuationCommand.token
```

### Making the API Call

```javascript
const response = await fetch(`https://www.youtube.com/youtubei/v1/next?key=${innertube_api_key}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    context: {
      client: {
        clientName: 'WEB',
        clientVersion: '2.20240101.08.00'
      }
    },
    continuation: continuationToken
  })
});

const data = await response.json();
```

**API response structure** is similar to ytInitialData:
```javascript
{
  responseContext: {...},
  trackingParams: [...],
  onResponseReceivedEndpoints: [...],
  frameworkUpdates: {  // <-- use same extraction function!
    entityBatchUpdate: {
      mutations: [...]
    }
  }
}
```

Extract comments from `response.frameworkUpdates` using the same `extractCommentsFromFrameworkUpdates()` function.

## Comment Filtering

### hasMultipleSentences()

Filters for substantive comments (not emoji-only, single-word, etc.):

```javascript
function hasMultipleSentences(text) {
  if (!text) return false;
  
  // Count periods followed by a space (proper sentence boundaries)
  const sentencesWithSpace = (text.match(/\.\s/g) || []).length;
  
  // Count total periods (includes sentences without trailing space, e.g., at EOF)
  const totalPeriods = (text.match(/\./g) || []).length;
  
  // More than one sentence: at least one period+space AND at least 2 total periods
  return sentencesWithSpace > 0 && totalPeriods > 1;
}
```

**Rationale**:
- Filters out: "LOL", "yes", emojis, hashtags, single words
- Keeps: "Great video! Really helpful.", "I disagree. Here's why..."
- Flexible: allows sentence-final punctuation without space

### Examples

✅ **Passes filter** (2+ periods, 1+ with space):
- "This is great. I learned so much."
- "I disagree. Here's why this won't work."
- "Love it! Can't wait for more content."

❌ **Filtered out** (don't meet criteria):
- "LOL" (0 periods)
- "Great video!" (1 period, no space after)
- "🔥🔥🔥" (0 periods)
- "Yes" (0 periods)

## Data Structure

Final comment object:
```javascript
{
  author: "Username",
  text: "Full comment text...",
  replies: []  // Currently unused; data structure supports populating this
}
```

Rendered as:
```html
<div class="yta-comment">
  <div class="yta-comment-author">Username</div>
  <div class="yta-comment-text">Full comment text...</div>
  <!-- replies not currently rendered -->
</div>
```

## Error Handling

**No comments in frameworkUpdates + API fails** → render article without comments section (graceful degradation).

**Continuation token not found** → skip API call, proceed with whatever comments are pre-loaded.

**API returns 404 or malformed response** → logged as `[Comments] Failed to fetch`, caught in try-catch, return empty array.

## Why This Approach

1. **Two-phase**: Fast path (pre-loaded) + fallback (API) covers most cases
2. **Reusable extraction**: Same function for initial page and API responses (DRY)
3. **No quota limits**: Innertube API is internal, unlimited (unlike official YouTube API which has strict quotas)
4. **Filtering**: Heuristic filter removes noise, keeps substantive discussions
5. **Graceful**: Missing comments don't break article rendering

---

**Use this skill** when debugging comment extraction, adjusting the multi-sentence filter, or understanding the continuation token structure.
