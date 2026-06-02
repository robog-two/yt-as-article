---
name: innertube-api
description: YouTube's internal Innertube API, no quota limits, used for transcript and comments
---

# YouTube Innertube API

YouTube's frontend uses an internal API called Innertube. It's **not publicly documented** but is reverse-engineerable and **requires no official API key registration**. It has **no quota limits** (unlike the official YouTube API).

## Why Innertube vs Official YouTube API

| Aspect | Innertube | Official YouTube API |
|--------|-----------|----------------------|
| **Cost** | Free, no quota | 10,000 units/day quota |
| **Key** | Extract from page | Must register + configure OAuth |
| **Endpoints** | Many internal endpoints | Limited public endpoints |
| **Rate limits** | Reasonable use limits | Strict unit quotas |
| **Use in extension** | Straightforward | Requires OAuth flow |

**Decision**: Use Innertube for this extension (lightweight, no registration, no quotas).

## Getting the API Key

Extract from page HTML using regex:

```javascript
const apiKeyMatch = document.documentElement.innerHTML.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
const apiKey = apiKeyMatch[1];  // e.g., "AIzaSyC..."
```

The key is embedded in every YouTube page and valid for the user's current session. It's used for both `/player` (transcript) and `/next` (comments) endpoints.

## Endpoints Used

### /youtubei/v1/player
Fetches video metadata and caption tracks.

**Request**:
```javascript
POST https://www.youtube.com/youtubei/v1/player?key=INNERTUBE_API_KEY
Content-Type: application/json

{
  "context": {
    "client": {
      "clientName": "ANDROID",  // ANDROID client is more reliable for captions
      "clientVersion": "20.10.38"
    }
  },
  "videoId": "pguMgLYQBkc"
}
```

**Response** contains:
```javascript
{
  captions: {
    playerCaptionsTracklistRenderer: {
      captionTracks: [
        {
          baseUrl: "https://www.youtube.com/api/timedtext?v=pguMgLYQBkc&...",
          ...
        }
      ]
    }
  },
  videoDetails: {
    videoId: "...",
    title: "...",
    author: "...",
    viewCount: "...",
    ...
  },
  microformat: {
    playerMicroformatRenderer: {
      publishDate: "2025-12-01",
      ...
    }
  }
}
```

Extract the `baseUrl` from caption tracks, then fetch and parse the XML.

### /youtubei/v1/next
Fetches the next page of paginated results (comments, search results, etc.).

**Request**:
```javascript
POST https://www.youtube.com/youtubei/v1/next?key=INNERTUBE_API_KEY
Content-Type: application/json

{
  "context": {
    "client": {
      "clientName": "WEB",
      "clientVersion": "2.20240101.08.00"
    }
  },
  "continuation": "Eg0SC3BndU1nTFlRQkJrYzAAeA..."
}
```

**Response** contains:
```javascript
{
  responseContext: {...},
  onResponseReceivedEndpoints: [...],
  frameworkUpdates: {
    entityBatchUpdate: {
      mutations: [...]  // <-- parsed by extractCommentsFromFrameworkUpdates()
    }
  }
}
```

## Context Objects

The `context.client` object varies by endpoint and client type:

### ANDROID Client (for captions)
```javascript
{
  clientName: "ANDROID",
  clientVersion: "20.10.38"
}
```
More reliable for caption extraction, used in injectBridgeScript.

### WEB Client (for general requests)
```javascript
{
  clientName: "WEB",
  clientVersion: "2.20240101.08.00"
}
```
Standard for comment/content requests.

**Why client matters**: YouTube's backend routes requests differently based on client type. ANDROID client is more permissive for captions (likely because the Android app needs direct access).

## Continuation Tokens

Innertube uses **continuation tokens** for pagination. A token represents "give me the next batch of X":

```
token = "Eg0SC3BndU1nTFlRQkJrYzAAeA..." (opaque base64-encoded)
```

The token is obtained from:
1. Initial page response (in `engagementPanels` for comments, in `playerResponse` for other content)
2. Continuation response (in `frameworkUpdates`)

Each response contains the next continuation token to fetch further results.

**Lifecycle**:
```
Page Load
  ↓ (contains initial token in engagementPanels)
POST /next with initial token
  ↓ (response contains next token)
POST /next with next token
  ↓ (repeat until no more tokens)
```

## Error Handling

**404 response** — usually means:
- Invalid continuation token
- Token expired or doesn't match client
- Endpoint doesn't exist

**Malformed response** — usually means:
- API response format changed (YouTube updates)
- Request missing required fields

**Rate limiting** — YouTube throttles repeated requests from same IP:
- **Solution**: Respect backoff headers, wait between requests, use reasonable user agents
- **For extension**: Not typically an issue (one request per page load)

## Caching Considerations

The API key is valid for the current browser session. Caching:
- ✅ **Do**: Cache extracted data (title, chapters, etc.) in memory during a session
- ❌ **Don't**: Store API keys, cache by videoId across sessions (data may update)

## Testing API Calls

Debug with curl:
```bash
curl -X POST "https://www.youtube.com/youtubei/v1/player?key=YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "context": { "client": { "clientName": "WEB", "clientVersion": "2.20240101.08.00" } },
    "videoId": "pguMgLYQBkc"
  }' | jq '.'
```

In the extension, log request/response:
```javascript
console.log('[API] Posting to /next');
console.log('[API] Request:', JSON.stringify(requestBody, null, 2));
const response = await fetch(url, { method: 'POST', body: JSON.stringify(requestBody) });
const data = await response.json();
console.log('[API] Response keys:', Object.keys(data));
console.log('[API] Response:', data);
```

## Innertube Data Structures

### frameworkUpdates.entityBatchUpdate.mutations

Used by both `/player` and `/next` to deliver entity updates:

```javascript
{
  mutations: [
    {
      payload: {
        commentEntityPayload: {
          key: "comment_id_1",
          properties: {
            authorButtonA11y: "Username",
            content: { content: "Comment text..." },
            publishedTime: "1 day ago",
            ...
          },
          toolbar: {
            likeCountNotliked: "123",
            replyCount: "5"
          }
        }
      }
    },
    ...
  ]
}
```

Each mutation represents an update to an entity (comment, channel, video, etc.). Comments use `commentEntityPayload`.

## Why This Works

1. **No registration**: API key is embedded in page, no OAuth flow needed
2. **No quota**: Internal API has no public quota limits
3. **Reverse-engineerable**: Response structures are stable, rarely change
4. **Browser-friendly**: Designed for SPAs (single-page apps), works in extensions
5. **Lightweight**: No extra libraries needed, plain fetch + JSON

## Limitations

1. **Undocumented**: Response formats can change without warning (though rarely)
2. **Fragile selectors**: Finding continuation tokens requires navigating deep JSON paths
3. **No official support**: If YouTube changes something, no support channel
4. **Rate limiting**: Aggressive requests from same IP may be throttled
5. **IP-based gating**: Some endpoints may be restricted by geography/IP

---

**Use this skill** when debugging API calls, understanding continuation tokens, or adding new API endpoints.
