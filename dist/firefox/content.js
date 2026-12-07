let isEnabled = false;
let lastAppliedHref = '';
let sawYtNavigateFinish = false;

// ytd-app on desktop, ytm-app on m.youtube.com. Mobile chrome outside ytm-app is hidden by styles.css.
if (location.hostname === 'm.youtube.com') document.documentElement.classList.add('yta-mobile');

function setYouTubeRootDisplay(value) {
  for (const root of document.querySelectorAll('ytd-app, ytm-app')) root.style.display = value;
}

let transforming = false;

// Set once the inline bridge proves unusable (page/extension CSP), so later calls skip straight to content-script fetch.
let bridgeBlocked = false;

function injectBridgeScript() {
  // Page-context fetches carry YouTube's own cookies/headers; content-script fetches do not always.
  if (!document.documentElement.dataset.ytaFetchBridge) {
    document.documentElement.dataset.ytaFetchBridge = '1';
    const script = document.createElement('script');
    script.textContent = `
      document.addEventListener('__yta_fetch_req', async (event) => {
        let id = null;
        try {
          const req = JSON.parse(event.detail);
          id = req.id;
          const res = await fetch(req.url, req.init || {});
          const text = await res.text();
          document.dispatchEvent(new CustomEvent('__yta_fetch_res', { detail: JSON.stringify({ id, ok: res.ok, status: res.status, text, url: res.url }) }));
        } catch (e) {
          document.dispatchEvent(new CustomEvent('__yta_fetch_res', { detail: JSON.stringify({ id, ok: false, status: 0, text: '', error: String(e && e.message) }) }));
        }
      });
    `;
    document.documentElement.appendChild(script);
    script.remove();
  }

  async function contentScriptFetch(url, init) {
    const res = await fetch(url, init);
    return { ok: res.ok, status: res.status, text: await res.text(), url: res.url };
  }

  function bridgeFetch(url, init) {
    return new Promise((resolve, reject) => {
      const id = 'yta' + Date.now() + '_' + Math.random().toString(36).slice(2);
      const timer = setTimeout(() => {
        document.removeEventListener('__yta_fetch_res', onRes);
        bridgeBlocked = true;
        reject(new Error('page fetch timeout'));
      }, 4000);
      function onRes(event) {
        let msg;
        try { msg = JSON.parse(event.detail); } catch { return; }
        if (msg.id !== id) return;
        clearTimeout(timer);
        document.removeEventListener('__yta_fetch_res', onRes);
        if (msg.error) reject(new Error(msg.error));
        else resolve({ ok: msg.ok, status: msg.status, text: msg.text, url: msg.url });
      }
      document.addEventListener('__yta_fetch_res', onRes);
      document.dispatchEvent(new CustomEvent('__yta_fetch_req', { detail: JSON.stringify({ id, url, init }) }));
    });
  }

  return async function pageContextFetch(url, init) {
    await new Promise((r) => setTimeout(r, 0));
    if (!bridgeBlocked) {
      try { return await bridgeFetch(url, init); } catch (e) {
        console.warn('[Bridge] page fetch failed, using content-script fetch:', e.message);
      }
    }
    return contentScriptFetch(url, init);
  };
}

// Content scripts can't read window.ytInitialData, so parse it from the inline <script> text.
// Handles both desktop (object literal) and mobile (hex-escaped string literal).
function extractPageVar(varName) {
  const transcriptApi = globalThis.YTA?.transcript;
  if (!transcriptApi) return null;
  for (const script of document.querySelectorAll('script')) {
    const text = script.textContent;
    if (!text || !text.includes(varName)) continue;
    const parsed = transcriptApi.extractJsonVar(text, varName);
    if (parsed) return parsed;
  }
  return null;
}

function extractYtInitialData() {
  const data = extractPageVar('ytInitialData');
  if (!data) console.warn('[Page] ytInitialData not found');
  return data;
}

function getVideoId() {
  // Extract video ID from URL
  const urlParams = new URLSearchParams(window.location.search);
  return urlParams.get('v');
}

function extractChapters(description) {
  // Extract chapters from video description using regex
  // Supports formats like: "00:00 Introduction" or "(00:00) Introduction" or "00:00 - Introduction"
  if (!description) return [];

  const chapters = [];
  // More flexible regex that handles various formats
  const regex = /(?:^|\n|\s)(?:\d+[\.\-\s]+)?[\[\(]?(\d{1,2}):(\d{2})(?::(\d{2}))?[\]\)]?[\s\-:]*(.+?)(?=\n|$)/gm;
  let match;

  console.log('Extracting chapters from description, length:', description.length);

  while ((match = regex.exec(description)) !== null) {
    let timeInSeconds;

    // Determine if format is HH:MM:SS or MM:SS based on whether third group exists
    if (match[3] !== undefined) {
      // Format is HH:MM:SS
      const hours = parseInt(match[1]);
      const minutes = parseInt(match[2]);
      const seconds = parseInt(match[3]);
      timeInSeconds = hours * 3600 + minutes * 60 + seconds;
    } else {
      // Format is MM:SS (no hours)
      const minutes = parseInt(match[1]);
      const seconds = parseInt(match[2]);
      timeInSeconds = minutes * 60 + seconds;
    }

    let title = match[4].trim();

    // Clean up title - remove emoji, extra whitespace, etc
    title = title
      .replace(/^[\d\s\(\)\-:\[\]\.]+/, '') // Remove leading timestamp chars
      .replace(/[^\w\s]/g, (c) => /\p{L}|\p{N}|\s/.test(c) ? c : '') // Keep letters, numbers, spaces
      .trim();

    if (title && timeInSeconds >= 0) {
      chapters.push({
        timeInSeconds,
        title
      });
      console.log('Found chapter:', timeInSeconds, 's -', title);
    }
  }

  // Sort by time and remove duplicates
  chapters.sort((a, b) => a.timeInSeconds - b.timeInSeconds);
  const unique = chapters.filter((ch, i, arr) => i === 0 || arr[i-1].timeInSeconds !== ch.timeInSeconds);

  console.log('Extracted', unique.length, 'chapters total');
  return unique;
}

async function fetchTranscript(videoId, watchData = {}) {
  if (!videoId) {
    console.warn('No video ID provided');
    return null;
  }

  const transcriptApi = globalThis.YTA?.transcript;
  if (!transcriptApi) {
    console.error('[Transcript] YTA.transcript module missing');
    return null;
  }

  try {
    const transcript = await transcriptApi.fetchTranscript(videoId, {
      languages: [...(navigator.languages || [navigator.language || 'en'])],
      playerResponse: watchData.playerResponse || null,
      initialData: watchData.initialData || null,
      pageContextFetch: injectBridgeScript()
    });

    if (!transcript) {
      console.log('[Transcript] No transcript available for this video');
      return null;
    }
    console.log('[Transcript] Got', transcript.segments.length, 'segments via', transcript.source);
    return transcript;
  } catch (e) {
    console.error('Error fetching transcript:', e);
    return null;
  }
}

function formatTranscriptAsArticle(transcriptData, chapters = []) {
  if (!transcriptData?.segments || transcriptData.segments.length === 0) {
    return null;
  }

  const paragraphsApi = globalThis.YTA?.paragraphs;
  if (paragraphsApi?.segment) {
    try {
      const sections = paragraphsApi.segment(transcriptData.segments, { chapters });
      if (sections.length > 0) return sections;
    } catch (e) {
      console.error('[Paragraphs] Segmentation failed, using silence-gap fallback:', e);
    }
  }

  // Build a map of segment index to chapter (for segments that start a chapter)
  const chaptersBySegmentIndex = new Map();

  if (chapters.length > 0) {
    for (const chapter of chapters) {
      // Find the first segment that starts at or after this chapter's timestamp
      const segmentIndex = transcriptData.segments.findIndex(
        seg => (seg.offset || 0) >= chapter.timeInSeconds
      );
      if (segmentIndex !== -1) {
        chaptersBySegmentIndex.set(segmentIndex, chapter);
        console.log('Chapter "' + chapter.title + '" will start at segment', segmentIndex, '(time:', transcriptData.segments[segmentIndex].offset, 's)');
      }
    }
  }

  // Build content array with sections and paragraphs
  const content = [];
  let currentSection = null;
  let currentParagraph = '';
  let lastEndTime = 0;

  for (let i = 0; i < transcriptData.segments.length; i++) {
    const segment = transcriptData.segments[i];
    const text = segment.text;
    if (!text) continue;

    const startTime = segment.offset || 0;

    // Check if a chapter starts at this segment
    if (chaptersBySegmentIndex.has(i)) {
      const chapter = chaptersBySegmentIndex.get(i);

      // Find the last period in currentParagraph to split sentences properly
      const lastPeriodIndex = currentParagraph.lastIndexOf('.');
      let beforePeriod = currentParagraph;
      let afterPeriod = '';

      if (lastPeriodIndex !== -1 && lastPeriodIndex !== currentParagraph.length - 1) {
        // Found a period that's not at the end - split there
        beforePeriod = currentParagraph.substring(0, lastPeriodIndex + 1).trim();
        afterPeriod = currentParagraph.substring(lastPeriodIndex + 1).trim();
      }

      // Save paragraph before chapter heading if it's substantial
      if (beforePeriod && beforePeriod.length > 20) {
        if (!currentSection) {
          currentSection = { type: 'intro', paragraphs: [] };
          content.push(currentSection);
        }
        currentSection.paragraphs.push(beforePeriod);
      }

      // Start new section with chapter heading
      currentSection = {
        type: 'section',
        title: chapter.title,
        timeInSeconds: chapter.timeInSeconds,
        paragraphs: []
      };
      content.push(currentSection);

      // Start fresh with only the text after the period, don't accumulate old text.
      // Anchor lastEndTime to this segment's start so the silence-gap check below
      // doesn't see a huge (startTime - 0) gap and split the carried-over sentence
      // into its own paragraph right after the heading.
      currentParagraph = afterPeriod;
      lastEndTime = startTime;
    }

    // Accumulate paragraph text
    const silenceGap = (startTime - lastEndTime) * 1000; // convert to ms

    // Break paragraph on >1.5s silence
    if (silenceGap > 1500 && currentParagraph.trim()) {
      if (!currentSection) {
        currentSection = { type: 'intro', paragraphs: [] };
        content.push(currentSection);
      }
      currentSection.paragraphs.push(currentParagraph.trim());
      currentParagraph = '';
    }

    currentParagraph += (currentParagraph ? ' ' : '') + text;
    lastEndTime = (segment.offset || 0) + (segment.duration || 0);
  }

  // Add remaining paragraph
  if (currentParagraph.trim()) {
    if (!currentSection) {
      currentSection = { type: 'intro', paragraphs: [] };
      content.push(currentSection);
    }
    currentSection.paragraphs.push(currentParagraph.trim());
  }

  console.log('Inserted', chaptersBySegmentIndex.size, 'out of', chapters.length, 'chapters');
  return content.length > 0 ? content : null;
}

function formatViewCount(count) {
  if (!count) return '0 reads';
  const num = parseInt(count, 10);
  if (num >= 1e9) return (num / 1e9).toFixed(1).replace(/\.0$/, '') + 'B reads';
  if (num >= 1e6) return (num / 1e6).toFixed(1).replace(/\.0$/, '') + 'M reads';
  if (num >= 1e3) return (num / 1e3).toFixed(1).replace(/\.0$/, '') + 'K reads';
  return num + (num === 1 ? ' read' : ' reads');
}

function displayWording(text) {
  return (text || '')
    .replace(/\b(streamed|premiered)\b/i, 'Published')
    .replace(/\bviews\b/i, 'reads')
    .replace(/\bview\b/i, 'read');
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  try {
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return dateStr;
  }
}

function getVideoTitle() {
  // First try to extract from page title
  const match = document.title.match(/^(.+?)\s*(?:[-–]|\|)\s*YouTube$/);
  if (match) {
    return match[1].trim();
  }
  return document.title.replace(/ - YouTube$/, '').trim() || 'Untitled';
}

function getVideoDescription(playerResponse) {
  try {
    let description = playerResponse?.microformat?.playerMicroformatRenderer?.description;
    if (typeof description === 'object' && description !== null) {
      description = description.simpleText || description.text || '';
    }
    if (description && typeof description === 'string') return description;

    let shortDesc = playerResponse?.videoDetails?.shortDescription;
    if (shortDesc && typeof shortDesc === 'object') {
      shortDesc = shortDesc.simpleText || shortDesc.text || '';
    }
    if (shortDesc && typeof shortDesc === 'string') return shortDesc;
  } catch (e) {
    console.error('Error extracting description from player response:', e);
  }
  return '';
}

function getDescriptionDeck(description) {
  if (!description) return '';

  // Ensure it's a string
  let desc = description;
  if (typeof desc !== 'string') {
    desc = String(desc);
  }

  const truncated = desc.split('\n')[0];
  return truncated.length > 180 ? truncated.substring(0, 177) + '...' : truncated;
}

function hasMultipleSentences(text) {
  if (!text) return false;
  // Count periods followed by a space (proper sentence boundaries)
  const sentencesWithSpace = (text.match(/\.\s/g) || []).length;
  // Count total periods (includes sentences without trailing space)
  const totalPeriods = (text.match(/\./g) || []).length;
  // Require at least 4 sentences: at least 3 period+space AND at least 4 total periods
  return sentencesWithSpace >= 3 && totalPeriods >= 4;
}

function extractCommentsFromFrameworkUpdates(ytInitialData) {
  try {
    const comments = [];
    const mutations = ytInitialData.frameworkUpdates?.entityBatchUpdate?.mutations || [];

    console.log('[Comments] Found', mutations.length, 'mutations in frameworkUpdates');

    for (const mutation of mutations) {
      const payload = mutation.payload?.commentEntityPayload;
      if (!payload) continue;

      const author = payload.properties?.authorButtonA11y || 'Unknown';
      const text = payload.properties?.content?.content || '';

      console.log('[Comments] Found comment from', author, ':', text.substring(0, 50));

      if (text && hasMultipleSentences(text)) {
        comments.push({ author, text, replies: [] });
      }
    }

    console.log('[Comments] Extracted', comments.length, 'comments from frameworkUpdates');
    return comments.length > 0 ? comments : null;
  } catch (e) {
    console.error('[Comments] Error extracting from frameworkUpdates:', e);
    return null;
  }
}

function findDeep(node, pred, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 16) return undefined;
  if (pred(node)) return node;
  for (const child of Array.isArray(node) ? node : Object.values(node)) {
    const hit = findDeep(child, pred, depth + 1);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

// Desktop and mobile both expose the comments continuation inside the comments engagement panel;
// older mobile layouts inline it in the watch-next results as a 'comment-item-section'.
function findCommentsContinuationToken(data) {
  const isContinuation = (n) => !!n.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
  const tokenFrom = (root) => findDeep(root, isContinuation)?.continuationItemRenderer.continuationEndpoint.continuationCommand.token || null;

  const panel = (data?.engagementPanels || []).find(
    (p) => p.engagementPanelSectionListRenderer?.panelIdentifier === 'engagement-panel-comments-section'
      || p.engagementPanelSectionListRenderer?.targetId === 'engagement-panel-comments-section');
  const fromPanel = tokenFrom(panel);
  if (fromPanel) return fromPanel;

  const watchResults = data?.contents?.twoColumnWatchNextResults?.results?.results?.contents
    || data?.contents?.singleColumnWatchNextResults?.results?.results?.contents || [];
  const commentSection = watchResults.find((i) => i.itemSectionRenderer?.sectionIdentifier === 'comment-item-section');
  return tokenFrom(commentSection);
}

function commentsFromResponse(data) {
  const fromFramework = extractCommentsFromFrameworkUpdates(data);
  if (fromFramework?.length) return fromFramework;

  const comments = [];
  const actions = [...(data?.onResponseReceivedEndpoints || []), ...(data?.onResponseReceivedActions || [])];
  for (const action of actions) {
    // Desktop appends; mobile (MWEB) reloads the comments slot.
    const items = action.appendContinuationItemsAction?.continuationItems
      || action.reloadContinuationItemsCommand?.continuationItems || [];
    for (const item of items) {
      const c = item.commentThreadRenderer?.comment?.commentRenderer || item.commentRenderer;
      if (!c) continue;
      const author = textFromNode(c.authorName) || textFromNode(c.authorText) || 'Unknown';
      const text = textFromNode(c.contentText);
      if (text && hasMultipleSentences(text)) comments.push({ author, text, replies: [] });
    }
  }
  return comments;
}

function innertubeConfig() {
  return YTA.feed.readInnertubeConfig();
}

async function innertubePost(endpoint, body) {
  const cfg = innertubeConfig();
  const url = `${location.origin}/youtubei/v1/${endpoint}?prettyPrint=false${cfg.apiKey ? '&key=' + encodeURIComponent(cfg.apiKey) : ''}`;
  const res = await injectBridgeScript()(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ context: cfg.context, ...body }),
  });
  if (!res.ok) throw new Error(`${endpoint} HTTP ${res.status}`);
  return JSON.parse(res.text);
}

async function fetchCommentsViaAPI(initialData) {
  try {
    const token = findCommentsContinuationToken(initialData);
    if (!token) {
      console.log('[Comments] Could not find continuation token');
      return [];
    }
    // Must use the page's own client context: an MWEB token is rejected by a WEB context.
    const data = await innertubePost('next', { continuation: token });
    const comments = commentsFromResponse(data);
    console.log('[Comments] Total comments extracted via API:', comments.length);
    return comments;
  } catch (e) {
    console.error('[Comments] Error fetching comments via API:', e);
    return [];
  }
}

// After SPA navigation (always the case on mobile, which lands on a feed first) the inline page data
// describes another page, so fall back to the same /player and /next calls the page would make.
async function loadWatchData(videoId) {
  let playerResponse = extractPageVar('ytInitialPlayerResponse');
  let initialData = extractPageVar('ytInitialData');
  const playerFresh = playerResponse?.videoDetails?.videoId === videoId;
  const dataFresh = initialData?.currentVideoEndpoint?.watchEndpoint?.videoId === videoId;
  if (!playerFresh) playerResponse = null;
  if (!dataFresh) initialData = null;

  if (videoId && (!playerFresh || !dataFresh)) {
    const [player, next] = await Promise.all([
      playerFresh ? null : innertubePost('player', { videoId }).catch((e) => { console.warn('[Watch] /player failed:', e.message); return null; }),
      dataFresh ? null : innertubePost('next', { videoId }).catch((e) => { console.warn('[Watch] /next failed:', e.message); return null; }),
    ]);
    if (player?.videoDetails?.videoId === videoId) playerResponse = player;
    if (next) initialData = next;
    console.log('[Watch] page data stale; fetched player:', !!player, 'next:', !!next);
  }
  return { playerResponse, initialData };
}

function extractComments() {
  const comments = [];

  // Try multiple selector approaches for better compatibility
  const selectors = [
    // Current YouTube structure
    'ytd-comment-thread-renderer',
    // Alternative structure
    'ytd-comment-renderer[data-is-continuation]',
  ];

  for (const selector of selectors) {
    const commentElements = document.querySelectorAll(selector);
    if (commentElements.length > 0) {
      console.log(`Found ${commentElements.length} comments using selector: ${selector}`);

      commentElements.forEach((el) => {
        // Try different selectors for author and text
        let authorEl = el.querySelector('#author-text span');
        let textEl = el.querySelector('#content-text yt-formatted-string');

        // Fallback selectors
        if (!authorEl) {
          authorEl = el.querySelector('[class*="author"]');
        }
        if (!textEl) {
          textEl = el.querySelector('[class*="content"] yt-formatted-string, [class*="comment-text"]');
        }

        if (authorEl && textEl) {
          const author = authorEl.textContent.trim();
          let text = textEl.textContent.trim();

          // Clean up text (remove expand/collapse markers)
          text = text.replace(/\s*Show\s*less\s*$/, '').replace(/\s*Show\s*more\s*$/, '').trim();

          // Only include comments with more than one sentence
          if (hasMultipleSentences(text)) {
            const comment = {
              author,
              text,
              replies: [],
            };

            // Try to extract replies
            const replyContainers = el.querySelectorAll('ytd-comment-renderer[slot="replies"]');
            replyContainers.forEach((replyEl) => {
              const replyAuthor = replyEl.querySelector('#author-text span');
              const replyText = replyEl.querySelector('#content-text yt-formatted-string');

              if (replyAuthor && replyText) {
                comment.replies.push({
                  author: replyAuthor.textContent.trim(),
                  text: replyText.textContent.trim().replace(/\s*Show\s*less\s*$/, '').replace(/\s*Show\s*more\s*$/, '').trim(),
                });
              }
            });

            comments.push(comment);
          }
        }
      });

      if (comments.length > 0) {
        break; // Stop if we found comments
      }
    }
  }

  console.log(`Extracted ${comments.length} comments total`);
  return comments;
}

function createArticleElement(data) {
  const {
    title,
    transcriptParagraphs,
    description,
    comments,
    author,
    viewCount,
    publishDate,
    videoId,
  } = data;

  console.log('createArticleElement received:', {
    title,
    transcriptParagraphsLength: transcriptParagraphs?.length,
    transcriptParagraphsFirstItem: transcriptParagraphs?.[0],
    description,
    commentsLength: comments?.length
  });

  const article = document.createElement('article');
  article.id = 'yta-article';

  // Header section
  const header = document.createElement('header');
  header.className = 'yta-article-header';

  const category = document.createElement('div');
  category.className = 'yta-category';
  let kicker = '';
  try {
    kicker = globalThis.YTA?.classifier?.classify?.({ title, description })?.label || '';
  } catch (e) {
    console.warn('[Classifier] kicker failed:', e.message);
  }
  category.textContent = kicker || 'Feature';
  header.appendChild(category);

  if (videoId) {
    const thumbnail = document.createElement('img');
    thumbnail.className = 'yta-thumbnail';
    thumbnail.alt = title;

    // Use actual video frames (hq1, hq2, hq3) instead of custom thumbnail
    // These are extracted frames from the video, not the photoshopped thumbnail
    // Fallback to mq series if hq unavailable, then to custom thumbnail as last resort
    const frameUrls = [
      `https://img.youtube.com/vi/${videoId}/hq1.jpg`,
      `https://img.youtube.com/vi/${videoId}/hq2.jpg`,
      `https://img.youtube.com/vi/${videoId}/hq3.jpg`,
      `https://img.youtube.com/vi/${videoId}/mq1.jpg`,
      `https://img.youtube.com/vi/${videoId}/maxresdefault.jpg`,
    ];

    let frameIndex = 0;
    const tryNextFrame = () => {
      if (frameIndex < frameUrls.length) {
        thumbnail.src = frameUrls[frameIndex];
        frameIndex++;
      }
    };

    thumbnail.onerror = tryNextFrame;
    tryNextFrame();

    header.appendChild(thumbnail);
  }

  const titleEl = document.createElement('h1');
  titleEl.textContent = title;
  header.appendChild(titleEl);

  if (description) {
    const deck = document.createElement('p');
    deck.className = 'yta-deck';
    deck.textContent = getDescriptionDeck(description);
    header.appendChild(deck);
  }

  const bylineDiv = document.createElement('div');
  bylineDiv.className = 'yta-byline';
  const parts = [];
  if (author) parts.push(`By ${author}`);
  if (viewCount) parts.push(formatViewCount(viewCount));
  if (publishDate) parts.push(formatDate(publishDate));
  const wordCount = (transcriptParagraphs || [])
    .flatMap((section) => section.paragraphs || [])
    .reduce((n, p) => n + p.split(/\s+/).filter(Boolean).length, 0);
  // 230 wpm is the commonly cited adult silent-reading rate for non-fiction prose.
  if (wordCount > 0) parts.push(`${Math.max(1, Math.round(wordCount / 230))} min read`);
  bylineDiv.textContent = parts.join(' · ');
  header.appendChild(bylineDiv);

  const ornament = document.createElement('div');
  ornament.className = 'yta-ornament';
  ornament.textContent = '◆';
  header.appendChild(ornament);

  article.appendChild(header);

  // Transcript section
  if (transcriptParagraphs && transcriptParagraphs.length > 0) {
    const transcriptSection = document.createElement('section');
    transcriptSection.className = 'yta-transcript';

    // Check if this is the new section-based format (has type property)
    const isNewFormat = transcriptParagraphs[0]?.type !== undefined;

    if (isNewFormat) {
      // Render with sections (may include chapter headers or just intro)
      transcriptParagraphs.forEach((section) => {
        if (section.type === 'section') {
          // Add chapter section header
          const sectionHeader = document.createElement('h2');
          sectionHeader.className = 'yta-section-header';
          sectionHeader.textContent = section.title;
          transcriptSection.appendChild(sectionHeader);
        }

        // Add paragraphs in this section
        section.paragraphs.forEach((para) => {
          const p = document.createElement('p');
          p.textContent = para;
          transcriptSection.appendChild(p);
        });
      });
    } else {
      // Legacy: render flat array of strings
      transcriptParagraphs.forEach((para) => {
        const p = document.createElement('p');
        p.textContent = para;
        transcriptSection.appendChild(p);
      });
    }

    article.appendChild(transcriptSection);
  } else {
    const noTranscript = document.createElement('p');
    noTranscript.className = 'yta-no-transcript';
    noTranscript.textContent = 'No full text is available for this story.';
    article.appendChild(noTranscript);
  }

  // Description section
  if (description) {
    const descSection = document.createElement('section');
    descSection.className = 'yta-about';

    const descTitle = document.createElement('h2');
    descTitle.textContent = 'From the Author';
    descSection.appendChild(descTitle);

    const descText = document.createElement('p');
    descText.textContent = description;
    descSection.appendChild(descText);

    article.appendChild(descSection);
  }

  // Filled asynchronously by YTA.related.populate; sits above comments so they stay last
  if (videoId && globalThis.YTA?.related?.createPlaceholder) {
    article.appendChild(YTA.related.createPlaceholder());
  }

  // Comments section
  if (comments && comments.length > 0) {
    const commentsSection = document.createElement('section');
    commentsSection.className = 'yta-comments';

    const commentsTitle = document.createElement('h2');
    commentsTitle.textContent = `Reader Responses (${comments.length})`;
    commentsSection.appendChild(commentsTitle);

    comments.forEach((comment) => {
      const commentEl = document.createElement('div');
      commentEl.className = 'yta-comment';

      const authorEl = document.createElement('div');
      authorEl.className = 'yta-comment-author';
      authorEl.textContent = comment.author;
      commentEl.appendChild(authorEl);

      const textEl = document.createElement('div');
      textEl.className = 'yta-comment-text';
      textEl.textContent = comment.text;
      commentEl.appendChild(textEl);

      if (comment.replies && comment.replies.length > 0) {
        comment.replies.forEach((reply) => {
          const replyEl = document.createElement('div');
          replyEl.className = 'yta-comment-reply';

          const replyAuthor = document.createElement('div');
          replyAuthor.className = 'yta-comment-author';
          replyAuthor.textContent = reply.author;
          replyEl.appendChild(replyAuthor);

          const replyText = document.createElement('div');
          replyText.className = 'yta-comment-text';
          replyText.textContent = reply.text;
          replyEl.appendChild(replyText);

          commentEl.appendChild(replyEl);
        });
      }

      commentsSection.appendChild(commentEl);
    });

    article.appendChild(commentsSection);
  }

  return article;
}

function createPubHeader(publishDate) {
  const header = document.createElement('div');
  header.id = 'yta-pub-header';

  const name = document.createElement('span');
  name.className = 'yta-pub-name';
  name.textContent = 'YT AS ARTICLE';
  name.style.cursor = 'pointer';
  name.addEventListener('click', () => {
    window.location.href = '/feed/subscriptions';
  });
  header.appendChild(name);

  const searchBtn = document.createElement('button');
  searchBtn.className = 'yta-search-btn';
  searchBtn.innerHTML = '🔍';
  searchBtn.title = 'Search the Archive';
  searchBtn.addEventListener('click', (e) => {
    e.preventDefault();
    const modal = document.getElementById('yta-search-modal');
    if (modal) {
      modal.style.display = modal.style.display === 'none' ? 'flex' : 'none';
      const input = modal.querySelector('input');
      if (input && modal.style.display !== 'none') {
        input.focus();
      }
    }
  });
  header.appendChild(searchBtn);

  const date = document.createElement('span');
  date.className = 'yta-pub-date';
  const displayDate = publishDate ? formatDate(publishDate) : new Date().toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  date.textContent = '●  ' + displayDate;
  header.appendChild(date);

  return header;
}

function createSearchModal() {
  const modal = document.createElement('div');
  modal.id = 'yta-search-modal';

  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = 'Type and press enter...';
  input.className = 'yta-search-input';
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const query = input.value.trim();
      if (query) {
        window.location.href = `/results?search_query=${encodeURIComponent(query)}`;
      }
    }
    if (e.key === 'Escape') {
      modal.style.display = 'none';
    }
  });

  modal.appendChild(input);

  // Close modal when clicking outside
  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      modal.style.display = 'none';
    }
  });

  return modal;
}

function createOverlay(publishDate) {
  const wrapper = document.createElement('div');
  wrapper.id = 'yta-wrapper';

  wrapper.appendChild(createPubHeader(publishDate));
  wrapper.appendChild(createSearchModal());

  return wrapper;
}

async function waitForScriptVar(varName, maxWaitMs, acceptNull) {
  // Mobile non-watch pages assign `ytInitialPlayerResponse = null`; that is still "loaded".
  const re = new RegExp('\\b' + varName + '\\s*=\\s*(?:[{\'"]' + (acceptNull ? '|null' : '') + ')');
  const startTime = Date.now();
  while (Date.now() - startTime < maxWaitMs) {
    for (const script of document.querySelectorAll('script')) {
      if (re.test(script.textContent)) {
        console.log('Found', varName, ', page data is ready');
        return true;
      }
    }
    await new Promise(r => setTimeout(r, 100));
  }
  console.warn('Timeout waiting for', varName, ', proceeding anyway');
  return false;
}

function waitForPageData(maxWaitMs = 10000) {
  return waitForScriptVar('ytInitialPlayerResponse', maxWaitMs, true);
}

function waitForYtInitialData(maxWaitMs = 8000) {
  return waitForScriptVar('ytInitialData', maxWaitMs, false);
}

function setCustomFavicon() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
    <rect width="64" height="64" fill="white"/>
    <text x="32" y="44" font-family="Georgia, serif" font-size="36" font-weight="bold" text-anchor="middle" fill="black">yt</text>
  </svg>`;
  const dataUrl = 'data:image/svg+xml;base64,' + btoa(svg);

  let link = document.querySelector("link[rel*='icon']");
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  link.href = dataUrl;
  console.log('Custom favicon set');
}

function textFromNode(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (typeof node.simpleText === 'string') return node.simpleText;
  if (Array.isArray(node.runs)) return node.runs.map(r => r.text || '').join('');
  return '';
}

// Desktop videoRenderer and mobile videoWithContextRenderer (MWEB) share one output shape.
function searchVideoFromRenderer(v) {
  const title = textFromNode(v.title) || textFromNode(v.headline);
  if (!title || !v.videoId) return null;
  const byline = v.ownerText || v.shortBylineText || v.longBylineText;
  const excerpt = textFromNode(v.detailedMetadataSnippets?.[0]?.snippetText)
    || textFromNode(v.descriptionSnippet);
  return {
    videoId: v.videoId,
    title,
    channel: byline?.runs?.[0]?.text || '',
    excerpt: excerpt.length > 200 ? excerpt.substring(0, 197) + '…' : excerpt,
    viewCount: textFromNode(v.viewCountText) || textFromNode(v.shortViewCountText),
    publishedTime: textFromNode(v.publishedTimeText),
  };
}

function extractSearchVideos(ytInitialData) {
  const videos = [];
  if (!ytInitialData) return videos;
  const LIMIT = 10;

  const addRenderer = (r) => {
    if (!r || videos.length >= LIMIT) return;
    const video = searchVideoFromRenderer(r);
    if (video) videos.push(video);
  };

  try {
    const contents = ytInitialData?.contents;
    // Mobile puts sectionListRenderer directly under contents; desktop nests it under twoColumnSearchResultsRenderer.
    const primaryContents = contents?.twoColumnSearchResultsRenderer?.primaryContents;
    const sections = primaryContents?.sectionListRenderer?.contents
      || contents?.sectionListRenderer?.contents
      || contents?.singleColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents
      || [];

    for (const section of sections) {
      for (const item of (section.itemSectionRenderer?.contents || [])) {
        addRenderer(item.videoRenderer || item.videoWithContextRenderer);

        if (item.shelfRenderer) {
          for (const si of (item.shelfRenderer?.content?.verticalListRenderer?.items || [])) {
            addRenderer(si.videoRenderer || si.videoWithContextRenderer);
          }
        }
        if (videos.length >= LIMIT) break;
      }
      if (videos.length >= LIMIT) break;
    }

    if (videos.length === 0) {
      for (const item of (primaryContents?.richGridRenderer?.contents || [])) {
        addRenderer(item.richItemRenderer?.content?.videoRenderer || item.richItemRenderer?.content?.videoWithContextRenderer);
      }
    }
  } catch (e) {
    console.error('[Search] Error extracting videos:', e);
  }

  console.log('[Search] Extracted', videos.length, 'videos');
  return videos;
}

function extractSubscriptionsVideos(ytInitialData) {
  const videos = [];
  if (!ytInitialData) return videos;

  if (globalThis.YTA?.feed) {
    const extracted = YTA.feed.extractVideos(ytInitialData).videos;
    console.log('[Feed] Extracted', extracted.length, 'videos from initial data');
    return extracted;
  }

  try {
    const tabs = ytInitialData?.contents?.twoColumnBrowseResultsRenderer?.tabs;
    const tab = tabs?.find(t => t.tabRenderer?.selected) || tabs?.[0];
    const contents = tab?.tabRenderer?.content?.richGridRenderer?.contents || [];

    for (const item of contents) {
      // richItemRenderer with lockupViewModel (new YouTube layout)
      const lvm = item.richItemRenderer?.content?.lockupViewModel;
      if (lvm && lvm.contentId) {
        const videoId = lvm.contentId;
        const lmvm = lvm.metadata?.lockupMetadataViewModel;
        if (!lmvm) continue;

        const title = lmvm.title?.content || '';
        const cmvm = lmvm.metadata?.contentMetadataViewModel;
        let channel = '';
        let viewCount = '';
        let publishedTime = '';

        if (cmvm?.metadataRows?.length > 0) {
          // First row usually has channel name
          const row0Parts = cmvm.metadataRows[0]?.metadataParts || [];
          if (row0Parts.length > 0) {
            channel = row0Parts[0]?.text?.content || '';
          }
          // Second row usually has views and time
          if (cmvm.metadataRows.length > 1) {
            const row1Parts = cmvm.metadataRows[1]?.metadataParts || [];
            // Extract view count and published time from row parts
            for (const part of row1Parts) {
              const content = part?.text?.content || '';
              if (content.includes('view')) {
                viewCount = content;
              } else if (content.includes('ago') || content.includes('week') || content.includes('month') || content.includes('year')) {
                publishedTime = content;
              }
            }
          }
        }

        if (title && videoId) {
          videos.push({
            videoId: videoId,
            title: title,
            channel: channel,
            excerpt: '',
            viewCount: viewCount,
            publishedTime: publishedTime,
          });
        }
        if (videos.length >= 10) break;
      }

      // richSectionRenderer (date section headers like "Today", "Yesterday")
      if (item.richSectionRenderer && videos.length < 10) {
        const shelf = item.richSectionRenderer?.content?.richShelfRenderer;
        for (const si of (shelf?.contents || [])) {
          const lvm2 = si.richItemRenderer?.content?.lockupViewModel;
          if (lvm2 && lvm2.contentId) {
            const videoId = lvm2.contentId;
            const lmvm = lvm2.metadata?.lockupMetadataViewModel;
            if (!lmvm) continue;

            const title = lmvm.title?.content || '';
            const cmvm = lmvm.metadata?.contentMetadataViewModel;
            let channel = '';
            let viewCount = '';
            let publishedTime = '';

            if (cmvm?.metadataRows?.length > 0) {
              const row0Parts = cmvm.metadataRows[0]?.metadataParts || [];
              if (row0Parts.length > 0) {
                channel = row0Parts[0]?.text?.content || '';
              }
              if (cmvm.metadataRows.length > 1) {
                const row1Parts = cmvm.metadataRows[1]?.metadataParts || [];
                for (const part of row1Parts) {
                  const content = part?.text?.content || '';
                  if (content.includes('view')) {
                    viewCount = content;
                  } else if (content.includes('ago') || content.includes('week') || content.includes('month') || content.includes('year')) {
                    publishedTime = content;
                  }
                }
              }
            }

            if (title && videoId) {
              videos.push({
                videoId: videoId,
                title: title,
                channel: channel,
                excerpt: '',
                viewCount: viewCount,
                publishedTime: publishedTime,
              });
            }
            if (videos.length >= 10) break;
          }
        }
      }
      if (videos.length >= 10) break;
    }
  } catch (e) {
    console.error('[Subscriptions] Error extracting videos:', e);
  }

  console.log('[Subscriptions] Extracted', videos.length, 'videos');
  return videos;
}

function createListingElement(videos, label, heading) {
  const listing = document.createElement('div');
  listing.id = 'yta-listing';

  const headerDiv = document.createElement('div');
  headerDiv.className = 'yta-listing-header';

  const category = document.createElement('div');
  category.className = 'yta-category';
  category.textContent = label;
  headerDiv.appendChild(category);

  const h1 = document.createElement('h1');
  h1.textContent = heading;
  headerDiv.appendChild(h1);

  const ornament = document.createElement('div');
  ornament.className = 'yta-ornament';
  ornament.textContent = '◆';
  headerDiv.appendChild(ornament);

  listing.appendChild(headerDiv);

  const ol = document.createElement('ol');
  ol.className = 'yta-video-list';

  for (const video of videos) {
    const li = document.createElement('li');
    li.className = 'yta-video-item';

    const numDiv = document.createElement('div');
    numDiv.className = 'yta-video-number';
    li.appendChild(numDiv);

    const bodyDiv = document.createElement('div');
    bodyDiv.className = 'yta-video-body';

    const h2 = document.createElement('h2');
    h2.className = 'yta-video-title';
    const a = document.createElement('a');
    a.href = `/watch?v=${video.videoId}`;
    a.textContent = video.title;
    h2.appendChild(a);
    bodyDiv.appendChild(h2);

    const byline = document.createElement('p');
    byline.className = 'yta-video-byline';
    const bylineParts = [];
    if (video.channel) bylineParts.push(`By ${video.channel}`);
    if (video.viewCount) bylineParts.push(displayWording(video.viewCount));
    if (video.publishedTime) bylineParts.push(displayWording(video.publishedTime));
    byline.textContent = bylineParts.join(' · ');
    bodyDiv.appendChild(byline);

    if (video.excerpt) {
      const excerpt = document.createElement('p');
      excerpt.className = 'yta-video-excerpt';
      excerpt.textContent = video.excerpt;
      bodyDiv.appendChild(excerpt);
    }

    li.appendChild(bodyDiv);
    ol.appendChild(li);
  }

  listing.appendChild(ol);
  return listing;
}

async function transformSearchPage() {
  if (transforming) {
    console.log('transformSearchPage already running, skipping');
    return;
  }
  transforming = true;

  try {
    console.log('=== transformSearchPage started ===');
    await waitForYtInitialData(8000);

    const data = extractYtInitialData();
    if (!data) {
      console.error('Could not extract ytInitialData');
      transforming = false;
      return;
    }

    const videos = extractSearchVideos(data);
    const searchQuery = new URLSearchParams(window.location.search).get('search_query') || 'Results';

    setYouTubeRootDisplay('none');

    const existing = document.getElementById('yta-wrapper');
    if (existing) existing.remove();

    const listing = createListingElement(videos, 'FROM THE ARCHIVE', searchQuery);
    const overlay = createOverlay(null);
    overlay.appendChild(listing);

    if (document.body) {
      document.body.appendChild(overlay);
    } else {
      document.documentElement.appendChild(overlay);
    }

    setCustomFavicon();
    document.title = searchQuery + ' – YT as Article';
  } finally {
    transforming = false;
  }
}

async function transformSubscriptionsPage() {
  if (transforming) {
    console.log('transformSubscriptionsPage already running, skipping');
    return;
  }
  transforming = true;

  try {
    console.log('=== transformSubscriptionsPage started ===');
    await waitForYtInitialData(8000);

    const data = extractYtInitialData();
    if (!data) {
      console.error('Could not extract ytInitialData');
      transforming = false;
      return;
    }

    const videos = extractSubscriptionsVideos(data);

    setYouTubeRootDisplay('none');

    const existing = document.getElementById('yta-wrapper');
    if (existing) existing.remove();

    const overlay = createOverlay(null);
    if (!globalThis.YTA?.feed) {
      overlay.appendChild(createListingElement(videos, 'FOLLOWING', 'Your Authors'));
    }

    if (document.body) {
      document.body.appendChild(overlay);
    } else {
      document.documentElement.appendChild(overlay);
    }

    if (globalThis.YTA?.feed) {
      const mount = (vids, records) => {
        const page = YTA.feed.renderFrontPage(vids, records);
        const old = overlay.querySelector('#yta-front');
        if (old) old.replaceWith(page);
        else overlay.appendChild(page);
      };
      // Not awaited: continuation pages take seconds and must not hold the `transforming` lock.
      YTA.feed.loadFrontPage(data, mount).catch(e => console.error('[Feed] load failed:', e));
    }

    setCustomFavicon();
    document.title = 'Your Authors – YT as Article';
  } finally {
    transforming = false;
  }
}

async function transformWatchPage() {
  if (transforming) {
    console.log('transformWatchPage already running, skipping');
    return;
  }
  transforming = true;

  try {
    console.log('=== transformWatchPage started ===');
    await waitForPageData(10000);

  // Prepare data while YouTube UI is still visible
  let title = getVideoTitle();
  const videoId = getVideoId();
  const watchData = await loadWatchData(videoId);
  const description = getVideoDescription(watchData.playerResponse);

  // Comments are often pre-loaded in frameworkUpdates; otherwise follow the continuation via Innertube.
  let comments = extractCommentsFromFrameworkUpdates(watchData.initialData || {}) || [];
  if (comments.length === 0 && videoId && watchData.initialData) {
    console.log('[Comments] No comments in frameworkUpdates, trying Innertube API...');
    comments = await fetchCommentsViaAPI(watchData.initialData);
  }

  console.log('Basic data extracted: title =', title, ', description length =', description?.length, ', comments =', comments?.length);

  const videoMetadata = {
    title: watchData.playerResponse?.videoDetails?.title || null,
    author: watchData.playerResponse?.videoDetails?.author || 'Unknown',
    viewCount: watchData.playerResponse?.videoDetails?.viewCount || null,
    publishDate: watchData.playerResponse?.microformat?.playerMicroformatRenderer?.publishDate || null,
  };

  // Use metadata title if available (it's cleaner than document.title which includes notification counts)
  if (videoMetadata.title) {
    title = videoMetadata.title;
  }

  // Extract chapters from description
  const chapters = extractChapters(description);
  if (chapters.length > 0) {
    console.log('Found', chapters.length, 'chapters in description');
  }

  // Get and fetch transcript
  let transcriptParagraphs = null;
  let transcriptData = null;
  try {
    const videoId = getVideoId();
    if (videoId) {
      console.log('Fetching transcript for video:', videoId);
      transcriptData = await fetchTranscript(videoId, watchData);
      if (transcriptData) {
        console.log('Formatting transcript...');
        transcriptParagraphs = formatTranscriptAsArticle(transcriptData, chapters);
        console.log('Formatted sections:', transcriptParagraphs ? transcriptParagraphs.length : 'none');
      } else {
        console.log('No transcript available');
      }
    } else {
      console.warn('Could not extract video ID from URL');
    }
  } catch (e) {
    console.error('Error fetching transcript:', e);
  }

  let relatedVideos = [];
  let transcriptText = '';
  try {
    const segs = transcriptData?.segments || [];
    transcriptText = globalThis.YTA?.transcript?.segmentsToText?.(segs) || segs.map((s) => s.text).join(' ');
    const initialData = watchData.initialData;
    if (initialData) {
      relatedVideos = YTA.related.extractRelatedVideos(initialData).filter((v) => v.videoId !== videoId);
      YTA.related.queueRelated(relatedVideos);
    } else {
      console.log('[Related] no fresh page data; using cached articles only');
    }
    if (videoId && title) {
      YTA.related.cacheViewed({
        videoId,
        title,
        channel: videoMetadata.author,
        channelId: '',
        publishDate: videoMetadata.publishDate || '',
        viewCount: Number(videoMetadata.viewCount) || null,
        description,
        transcriptText,
        language: transcriptData?.language || '',
        isAutoGenerated: !!transcriptData?.isAutoGenerated,
        thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        source: 'viewed',
      });
    }
  } catch (e) {
    console.warn('[Related] caching/queueing skipped:', e);
  }

  // NOW hide YouTube and show article
  setYouTubeRootDisplay('none');

  // Remove old overlay if present
  const existing = document.getElementById('yta-wrapper');
  if (existing) existing.remove();

  // Create article
  const article = createArticleElement({
    title,
    transcriptParagraphs,
    description,
    comments,
    author: videoMetadata.author,
    viewCount: videoMetadata.viewCount,
    publishDate: videoMetadata.publishDate,
    videoId: getVideoId(),
  });

  // Create overlay
  const overlay = createOverlay(videoMetadata.publishDate);
  overlay.appendChild(article);

    // Insert overlay as direct body child
    if (document.body) {
      document.body.appendChild(overlay);
      console.log('Overlay inserted into document.body');
    } else {
      console.error('document.body is null, cannot insert overlay');
      document.documentElement.appendChild(overlay);
    }

    const furtherEl = article.querySelector('.yta-further');
    if (furtherEl && videoId) {
      YTA.related.populate(furtherEl, {
        current: { videoId, title, channel: videoMetadata.author, description, transcriptText },
        related: relatedVideos,
        limit: 3,
      });
    }

    // Customize favicon and document title
    setCustomFavicon();
    const author = videoMetadata.author && videoMetadata.author !== 'Unknown' ? videoMetadata.author : null;
    document.title = author ? `${title} - by ${author}` : title;
  } finally {
    transforming = false;
  }
}

function undoTransform() {
  // Remove overlay
  const wrapper = document.getElementById('yta-wrapper');
  if (wrapper) wrapper.remove();

  // Restore YouTube app shell
  document.documentElement.classList.remove('yta-active');
  setYouTubeRootDisplay('block');

  // Restore default YouTube favicon and title
  const link = document.querySelector("link[rel*='icon']");
  if (link) {
    link.href = '/favicon.ico';
  }
  document.title = getVideoTitle();
}

function getPageType() {
  const path = window.location.pathname;
  if (path === '/watch') return 'watch';
  if (path === '/results') return 'search';
  if (path === '/feed/subscriptions') return 'subscriptions';
  if (path === '/' || path === '') return 'home';
  return 'browse';
}

async function applyTransform() {
  if (!isEnabled) {
    undoTransform();
    return;
  }

  const pageType = getPageType();
  document.documentElement.classList.add('yta-active');

  if (pageType === 'home') {
    window.location.replace('/feed/subscriptions');
    return;
  }

  if (pageType === 'watch') {
    await transformWatchPage();
  } else if (pageType === 'search') {
    await transformSearchPage();
  } else if (pageType === 'subscriptions') {
    await transformSubscriptionsPage();
  }
}

// Listen for state changes from background
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'stateChanged') {
    isEnabled = request.enabled;
    applyTransform();
  }
});

// Listen for YouTube SPA navigation
async function onNavigated() {
  lastAppliedHref = location.href;
  await applyTransform();
}

document.addEventListener('yt-navigate-finish', () => {
  sawYtNavigateFinish = true;
  onNavigated();
});
document.addEventListener('state-navigateend', () => {
  if (location.href !== lastAppliedHref) onNavigated();
});
window.addEventListener('popstate', () => {
  setTimeout(() => { if (location.href !== lastAppliedHref && !sawYtNavigateFinish) onNavigated(); }, 300);
});

// m.youtube.com does not reliably emit yt-navigate-finish, so watch the URL. Disabled once the
// desktop event has been seen so desktop never runs the transform twice per navigation.
setInterval(() => {
  if (sawYtNavigateFinish || transforming || !lastAppliedHref) return;
  if (location.href !== lastAppliedHref) onNavigated();
}, 500);

// Initial load
chrome.runtime.sendMessage({ action: 'getState' }, (response) => {
  isEnabled = response.enabled;
  lastAppliedHref = location.href;
  applyTransform();
});
