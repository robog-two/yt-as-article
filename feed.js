globalThis.YTA = globalThis.YTA || {};

YTA.feed = (() => {
  const DAY = 86400000;
  const WEEK = 7 * DAY;
  const UNIT_MS = {
    second: 1000, minute: 60000, hour: 3600000, day: DAY, week: 7 * DAY,
    month: 30 * DAY, year: 365 * DAY,
  };

  // ---------- parsing helpers (pure) ----------

  // Returns the age in ms, or null when the text is not a recognisable relative date.
  function parseRelativeTime(text) {
    if (!text || typeof text !== 'string') return null;
    const t = text.toLowerCase();
    if (/\b(just now|moments? ago)\b/.test(t)) return 0;
    if (/\byesterday\b/.test(t)) return DAY;
    if (/\btoday\b/.test(t)) return 0;
    const m = t.match(/(\d+)\s*(seconds?|secs?|s|minutes?|mins?|mo|months?|m|hours?|hrs?|h|days?|d|weeks?|wks?|w|years?|yrs?|y)\s+ago/);
    if (!m) return null;
    const u = m[2];
    const key = u.startsWith('mo') ? 'month' : u.startsWith('m') ? 'minute'
      : u.startsWith('s') ? 'second' : u.startsWith('h') ? 'hour' : u.startsWith('d') ? 'day'
      : u.startsWith('w') ? 'week' : 'year';
    return parseInt(m[1], 10) * UNIT_MS[key];
  }

  function parseViewCount(text) {
    if (typeof text === 'number') return text;
    if (!text || typeof text !== 'string') return null;
    if (/no views/i.test(text)) return 0;
    const m = text.replace(/,/g, '').match(/([\d.]+)\s*(thousand|million|billion|[KMB])?\s*views?/i);
    if (!m) return null;
    const mult = { K: 1e3, THOUSAND: 1e3, M: 1e6, MILLION: 1e6, B: 1e9, BILLION: 1e9 }[(m[2] || '').toUpperCase()] || 1;
    const n = parseFloat(m[1]) * mult;
    return Number.isFinite(n) ? Math.round(n) : null;
  }

  function parseDuration(text) {
    if (!text || typeof text !== 'string') return null;
    const m = text.trim().match(/^(\d+):(\d{2})(?::(\d{2}))?$/);
    if (!m) return null;
    return m[3] !== undefined
      ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3])
      : (+m[1]) * 60 + (+m[2]);
  }

  function formatViews(n) {
    if (n == null) return '';
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M reads';
    if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'K reads';
    return n + (n === 1 ? ' read' : ' reads');
  }

  function textOf(node) {
    if (!node) return '';
    if (typeof node === 'string') return node;
    if (node.simpleText) return node.simpleText;
    if (node.content) return node.content;
    if (Array.isArray(node.runs)) return node.runs.map(r => r.text || '').join('');
    return '';
  }

  function isNonVod(text) {
    return /\b(watching|waiting|scheduled for|upcoming|premieres?\b|live)\b/i.test(text || '')
      && !/streamed|premiered/i.test(text || '');
  }

  function findFirst(node, pred, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 14) return undefined;
    if (pred(node)) return node;
    const kids = Array.isArray(node) ? node : Object.values(node);
    for (const k of kids) {
      const r = findFirst(k, pred, depth + 1);
      if (r !== undefined) return r;
    }
    return undefined;
  }

  function findChannelId(node) {
    const be = findFirst(node, o => typeof o.browseId === 'string' && /^UC/.test(o.browseId));
    return be ? be.browseId : '';
  }

  function bestThumb(thumbs) {
    if (!Array.isArray(thumbs) || !thumbs.length) return '';
    return thumbs.reduce((a, b) => ((b.width || 0) > (a.width || 0) ? b : a)).url || '';
  }

  function normalize(v) {
    const ageMs = parseRelativeTime(v.publishedText);
    v.ageMs = ageMs;
    v.viewCount = v.viewCount != null ? v.viewCount : parseViewCount(v.viewText);
    return v;
  }

  function fromLockup(lvm) {
    const type = lvm.contentType || '';
    if (type && !/VIDEO/.test(type)) return null;
    if (/SHORT/.test(type) || findFirst(lvm, o => o.reelWatchEndpoint)) return null;
    const lmvm = lvm.metadata?.lockupMetadataViewModel;
    if (!lmvm || !lvm.contentId) return null;

    const rows = lmvm.metadata?.contentMetadataViewModel?.metadataRows || [];
    let channel = '';
    let viewText = '';
    let publishedText = '';
    let nonVod = false;
    rows.forEach((row, i) => {
      const parts = row.metadataParts || [];
      for (const p of parts) {
        const c = p?.text?.content || '';
        if (!c) continue;
        const label = p.accessibilityLabel || '';
        // Channel pages show bare "971K" with the word "views" only in the accessibility label.
        if (/\bviews?\b/i.test(c) || /\bviews?\b/i.test(label)) viewText = /\bviews?\b/i.test(c) ? c : c + ' views';
        else if (/\bago\b/i.test(c) || /\bago\b/i.test(label)) publishedText = /\bago\b/i.test(label) ? label : c;
        else if (isNonVod(c)) nonVod = true;
        else if (i === 0 && !channel) channel = c;
      }
    });

    const badges = [];
    findFirst(lvm.contentImage, o => {
      if (typeof o.text === 'string' && o !== lvm) badges.push(o.text);
      return false;
    });
    const durationText = badges.find(b => parseDuration(b) != null) || '';
    if (badges.some(b => /^(live|upcoming)$/i.test(b.trim())) || nonVod) return null;

    const sources = lvm.contentImage?.thumbnailViewModel?.image?.sources
      || lvm.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel?.image?.sources;

    return normalize({
      videoId: lvm.contentId,
      title: lmvm.title?.content || '',
      channel,
      channelId: findChannelId(lmvm) || findChannelId(lvm.metadata),
      publishedText,
      viewText,
      viewCount: null,
      duration: parseDuration(durationText),
      lengthText: durationText,
      description: '',
      thumbnail: bestThumb(sources),
    });
  }

  function fromRenderer(r) {
    if (!r.videoId) return null;
    const overlays = r.thumbnailOverlays || [];
    for (const o of overlays) {
      const style = o.thumbnailOverlayTimeStatusRenderer?.style;
      if (style === 'SHORTS' || style === 'LIVE' || style === 'UPCOMING') return null;
      if (o.thumbnailOverlayTimeStatusRenderer && /^(shorts)$/i.test(textOf(o.thumbnailOverlayTimeStatusRenderer.text))) return null;
    }
    if (r.upcomingEventData) return null;
    if ((r.badges || []).some(b => /LIVE/.test(b.metadataBadgeRenderer?.style || ''))) return null;
    if (r.navigationEndpoint?.reelWatchEndpoint) return null;

    const viewText = textOf(r.viewCountText) || textOf(r.shortViewCountText);
    if (isNonVod(viewText)) return null;
    const byline = r.shortBylineText || r.longBylineText || r.ownerText;
    const desc = textOf(r.descriptionSnippet)
      || textOf(r.detailedMetadataSnippets?.[0]?.snippetText);
    const lengthText = textOf(r.lengthText)
      || textOf(overlays.find(o => o.thumbnailOverlayTimeStatusRenderer)?.thumbnailOverlayTimeStatusRenderer?.text);

    return normalize({
      videoId: r.videoId,
      title: textOf(r.title) || textOf(r.headline),
      channel: textOf(byline),
      channelId: byline?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId || findChannelId(r),
      publishedText: textOf(r.publishedTimeText),
      viewText,
      viewCount: null,
      duration: parseDuration(lengthText.trim()),
      lengthText: lengthText.trim(),
      description: desc,
      thumbnail: bestThumb(r.thumbnail?.thumbnails),
    });
  }

  // Works on both ytInitialData and /browse continuation responses.
  function extractVideos(json) {
    const out = [];
    const seen = new Set();
    let token = '';
    if (!json || typeof json !== 'object') return { videos: out, token };

    const tabs = json?.contents?.twoColumnBrowseResultsRenderer?.tabs
      || json?.contents?.singleColumnBrowseResultsRenderer?.tabs;
    const tab = tabs?.find(t => t.tabRenderer?.selected) || tabs?.[0];
    const root = tab?.tabRenderer?.content || json.onResponseReceivedActions || json.onResponseReceivedEndpoints || json;

    const add = (v) => {
      if (v && v.videoId && v.title && !seen.has(v.videoId)) {
        seen.add(v.videoId);
        out.push(v);
      }
    };
    const walk = (node, depth) => {
      if (!node || typeof node !== 'object' || depth > 24) return;
      if (Array.isArray(node)) { node.forEach(n => walk(n, depth + 1)); return; }
      if (node.lockupViewModel) { add(fromLockup(node.lockupViewModel)); return; }
      for (const key of ['gridVideoRenderer', 'videoRenderer', 'videoWithContextRenderer', 'compactVideoRenderer']) {
        if (node[key]) { add(fromRenderer(node[key])); return; }
      }
      const tok = node.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
      if (tok) { token = tok; return; }
      for (const k of Object.keys(node)) walk(node[k], depth + 1);
    };
    try {
      walk(root, 0);
    } catch (e) {
      console.error('[Feed] extract error:', e);
    }
    return { videos: out, token };
  }

  // ---------- fairness (pure) ----------

  function channelKey(v) {
    return v.channelId || v.channel || '?';
  }

  function median(nums) {
    if (!nums.length) return null;
    const s = nums.slice().sort((a, b) => a - b);
    const mid = s.length >> 1;
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  // Score 0..1: half recency, half views relative to the channel's own median, so a
  // small channel's best video can outrank a huge channel's average one.
  function scoreWithinChannels(videos) {
    const byChannel = new Map();
    for (const v of videos) {
      const k = channelKey(v);
      if (!byChannel.has(k)) byChannel.set(k, []);
      byChannel.get(k).push(v);
    }
    const scored = [];
    for (const list of byChannel.values()) {
      const med = median(list.map(v => v.viewCount).filter(n => n != null && n > 0));
      for (const v of list) {
        const age = v.ageMs == null ? 0 : v.ageMs;
        const recency = Math.max(0, 1 - age / WEEK);
        let rel = 0.5;
        if (med && v.viewCount != null) {
          const r = v.viewCount / med;
          rel = r / (r + 1);
        }
        scored.push({ ...v, score: 0.5 * recency + 0.5 * rel });
      }
    }
    return scored;
  }

  function groupByChannel(videos) {
    const groups = new Map();
    for (const v of videos) {
      const k = channelKey(v);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(v);
    }
    for (const list of groups.values()) list.sort((a, b) => (b.score || 0) - (a.score || 0));
    return [...groups.values()].sort((a, b) => (b[0].score || 0) - (a[0].score || 0));
  }

  // Round-robin across channels; each round is ordered by score so strong items lead.
  function interleave(videos, { limit = Infinity, maxPerChannel = Infinity } = {}) {
    const groups = groupByChannel(videos);
    const out = [];
    for (let round = 0; out.length < limit && round < maxPerChannel; round++) {
      const batch = groups.map(g => g[round]).filter(Boolean);
      if (!batch.length) break;
      batch.sort((a, b) => (b.score || 0) - (a.score || 0));
      for (const v of batch) {
        if (out.length >= limit) break;
        out.push(v);
      }
    }
    return out;
  }

  // Keeps only the last week, scores, and fills `limit` slots round-robin by channel.
  // Because every round gives each channel one story before anyone gets a second, no channel
  // can appear twice while another with eligible content has not appeared once.
  function selectFairly(videos, { limit = 40, maxPerChannel = 4, maxAgeMs = WEEK } = {}) {
    const eligible = videos.filter(v => v.ageMs == null || v.ageMs <= maxAgeMs);
    return interleave(scoreWithinChannels(eligible), { limit, maxPerChannel });
  }

  function leadScore(v) {
    let s = v.score || 0;
    if (v.thumbnail || v.videoId) s += 0.1;
    if (v.snippet) s += 0.1;
    if (v.duration) s += 0.3 * Math.min(1, v.duration / 1200);
    return s;
  }

  function pickDistinctChannels(items, n, excludeKeys = []) {
    const used = new Set(excludeKeys);
    const picked = [];
    for (const v of items) {
      if (picked.length >= n) break;
      const k = channelKey(v);
      if (used.has(k)) continue;
      used.add(k);
      picked.push(v);
    }
    for (const v of items) {
      if (picked.length >= n) break;
      if (!picked.includes(v)) picked.push(v);
    }
    return picked;
  }

  // items need {category, categoryLabel}. Sections ordered by story count; singletons -> Briefly.
  function groupIntoSections(items, { minSection = 2 } = {}) {
    const map = new Map();
    for (const v of items) {
      const id = v.category || 'general';
      if (!map.has(id)) map.set(id, { id, label: v.categoryLabel || id, items: [] });
      map.get(id).items.push(v);
    }
    const sections = [];
    const brief = [];
    for (const s of map.values()) {
      if (s.items.length >= minSection) {
        s.items = interleave(s.items);
        sections.push(s);
      } else {
        brief.push(...s.items);
      }
    }
    sections.sort((a, b) => b.items.length - a.items.length
      || (b.items[0].score || 0) - (a.items[0].score || 0));
    brief.sort((a, b) => (b.score || 0) - (a.score || 0));
    return { sections, brief };
  }

  function classifyItem(v, record) {
    const r = record || {};
    if (r.category && r.categoryLabel) return { category: r.category, categoryLabel: r.categoryLabel };
    const fn = globalThis.YTA?.classifier?.classify;
    if (fn) {
      try {
        const c = fn({
          title: v.title,
          description: v.description || r.description || '',
          transcriptText: r.transcriptText || '',
          channel: v.channel,
        });
        if (c?.category) return { category: c.category, categoryLabel: c.label || c.category };
      } catch (e) {
        console.error('[Feed] classify failed:', e);
      }
    }
    return { category: 'general', categoryLabel: 'General' };
  }

  function snippetFor(v, record, maxChars) {
    if (record?.snippet) return record.snippet;
    const mk = globalThis.YTA?.classifier?.makeSnippet;
    if (mk && v.description) {
      try { return mk(v.description, maxChars) || ''; } catch (e) { /* fall through */ }
    }
    return '';
  }

  // Pure page composition: everything but the DOM.
  function composePage(videos, records = {}, { limit = 40 } = {}) {
    const picked = selectFairly(videos, { limit }).map(v => {
      const rec = records[v.videoId];
      const cat = classifyItem(v, rec);
      return { ...v, ...cat, snippet: snippetFor(v, rec, 220) };
    });
    if (!picked.length) return { lead: null, side: [], sections: [], brief: [], total: 0, channels: 0 };

    const lead = picked.slice().sort((a, b) => leadScore(b) - leadScore(a))[0];
    const rest = picked.filter(v => v !== lead);
    const side = pickDistinctChannels(rest, 4, [channelKey(lead)]);
    const remaining = rest.filter(v => !side.includes(v));
    const { sections, brief } = groupIntoSections(remaining);
    return {
      lead, side, sections, brief,
      total: picked.length,
      channels: new Set(picked.map(channelKey)).size,
    };
  }

  // ---------- DOM ----------

  function el(tag, className, text) {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text) e.textContent = text;
    return e;
  }

  function thumbUrl(v, size) {
    return v.thumbnail || `https://i.ytimg.com/vi/${v.videoId}/${size}.jpg`;
  }

  function displayWording(text) {
    return (text || '')
      .replace(/\b(streamed|premiered)\b/i, 'Published')
      .replace(/\bviews\b/i, 'reads')
      .replace(/\bview\b/i, 'read');
  }

  function byline(v) {
    const parts = [];
    if (v.channel) parts.push('By ' + v.channel);
    const reads = v.viewCount != null ? formatViews(v.viewCount) : displayWording(v.viewText);
    if (reads) parts.push(reads);
    const published = displayWording(v.publishedText);
    if (published) parts.push(published);
    return parts.join(' · ');
  }

  function headline(v, tag, cls) {
    const h = el(tag, cls);
    const a = document.createElement('a');
    a.href = `/watch?v=${v.videoId}`;
    a.textContent = v.title;
    h.appendChild(a);
    return h;
  }

  function thumb(v, cls, size) {
    const a = document.createElement('a');
    a.href = `/watch?v=${v.videoId}`;
    a.className = 'yta-fp-thumb-link ' + (cls || '');
    a.tabIndex = -1;
    const img = document.createElement('img');
    img.className = 'yta-fp-thumb';
    img.loading = 'lazy';
    img.alt = '';
    img.src = thumbUrl(v, size);
    a.appendChild(img);
    return a;
  }

  function storyBlock(v, { kicker = false, snippet = true } = {}) {
    const art = el('article', 'yta-fp-story');
    if (kicker && v.categoryLabel) art.appendChild(el('div', 'yta-fp-kicker', v.categoryLabel));
    art.appendChild(headline(v, 'h3', 'yta-fp-headline'));
    art.appendChild(el('p', 'yta-fp-byline', byline(v)));
    if (snippet && v.snippet) art.appendChild(el('p', 'yta-fp-snippet', v.snippet));
    return art;
  }

  function renderLead(v) {
    const art = el('article', 'yta-fp-lead');
    art.appendChild(thumb(v, 'yta-fp-lead-thumb', 'maxresdefault'));
    const body = el('div', 'yta-fp-lead-body');
    if (v.categoryLabel) body.appendChild(el('div', 'yta-fp-kicker', v.categoryLabel));
    body.appendChild(headline(v, 'h2', 'yta-fp-lead-headline'));
    body.appendChild(el('p', 'yta-fp-byline', byline(v)));
    if (v.snippet) body.appendChild(el('p', 'yta-fp-lead-snippet', v.snippet));
    art.appendChild(body);
    return art;
  }

  function renderSide(items) {
    const aside = el('aside', 'yta-fp-side');
    aside.appendChild(el('h2', 'yta-fp-rule-title', 'Also in the News'));
    for (const v of items) {
      const item = el('article', 'yta-fp-side-item');
      if (v.categoryLabel) item.appendChild(el('div', 'yta-fp-kicker', v.categoryLabel));
      item.appendChild(headline(v, 'h3', 'yta-fp-side-headline'));
      item.appendChild(el('p', 'yta-fp-byline', byline(v)));
      aside.appendChild(item);
    }
    return aside;
  }

  function renderSection(s) {
    const sec = el('section', 'yta-fp-section');
    sec.id = 'yta-sec-' + s.id;
    sec.appendChild(el('h2', 'yta-fp-section-title', s.label));
    const body = el('div', 'yta-fp-section-body');
    const [feat, ...rest] = s.items;
    const featured = el('div', 'yta-fp-featured');
    if (feat.snippet || feat.thumbnail) {
      featured.appendChild(thumb(feat, 'yta-fp-feat-thumb', 'mqdefault'));
    }
    featured.appendChild(storyBlock(feat));
    body.appendChild(featured);
    if (rest.length) {
      const list = el('div', 'yta-fp-section-list');
      for (const v of rest) list.appendChild(storyBlock(v));
      body.appendChild(list);
    }
    sec.appendChild(body);
    return sec;
  }

  function renderBrief(items) {
    const sec = el('section', 'yta-fp-section yta-fp-briefly');
    sec.id = 'yta-sec-briefly';
    sec.appendChild(el('h2', 'yta-fp-section-title', 'In Other News'));
    const list = el('ul', 'yta-fp-brief-list');
    for (const v of items) {
      const li = el('li', 'yta-fp-brief-item');
      li.appendChild(headline(v, 'h3', 'yta-fp-brief-headline'));
      li.appendChild(el('p', 'yta-fp-byline',
        [v.categoryLabel, byline(v)].filter(Boolean).join(' · ')));
      if (v.snippet) li.appendChild(el('p', 'yta-fp-snippet', v.snippet));
      list.appendChild(li);
    }
    sec.appendChild(list);
    return sec;
  }

  function renderFrontPage(videos, records = {}, now = new Date()) {
    const page = composePage(videos, records);
    const root = el('div');
    root.id = 'yta-front';

    const masthead = el('header', 'yta-fp-masthead');
    const dateline = el('div', 'yta-fp-dateline');
    dateline.appendChild(el('span', 'yta-fp-date', now.toLocaleDateString('en-US', {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    })));
    const weekStart = new Date(now.getTime() - 6 * DAY);
    const fmt = d => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const edition = page.total
      ? `Weekly Edition · ${fmt(weekStart)} – ${fmt(now)} · ${page.total} stories from ${page.channels} authors`
      : 'Weekly Edition';
    dateline.appendChild(el('span', 'yta-fp-edition', edition));
    masthead.appendChild(dateline);
    masthead.appendChild(el('h1', 'yta-fp-title', 'The Front Page'));
    root.appendChild(masthead);

    if (!page.lead) {
      root.appendChild(el('p', 'yta-fp-empty', 'No new stories in the last week.'));
      return root;
    }

    const navItems = [...page.sections.map(s => [s.id, s.label])];
    if (page.brief.length) navItems.push(['briefly', 'In Other News']);
    if (navItems.length > 1) {
      const nav = el('nav', 'yta-fp-index');
      navItems.forEach(([id, label]) => {
        const a = document.createElement('a');
        a.href = '#yta-sec-' + id;
        a.textContent = label;
        a.addEventListener('click', (e) => {
          e.preventDefault();
          document.getElementById('yta-sec-' + id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        nav.appendChild(a);
      });
      root.appendChild(nav);
    }

    const top = el('div', 'yta-fp-top');
    top.appendChild(renderLead(page.lead));
    if (page.side.length) top.appendChild(renderSide(page.side));
    root.appendChild(top);

    for (const s of page.sections) root.appendChild(renderSection(s));
    if (page.brief.length) root.appendChild(renderBrief(page.brief));
    return root;
  }

  // ---------- loading the full week ----------

  function parseJsonAt(text, start) {
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === '"') { inStr = !inStr; continue; }
      if (inStr) continue;
      if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        try { return JSON.parse(text.slice(start, i + 1)); } catch (e) { return null; }
      }
    }
    return null;
  }

  // ytcfg lives in the page world, so read the serialized config from script text instead.
  function readInnertubeConfig() {
    let apiKey = '', context = null, version = '';
    for (const s of document.querySelectorAll('script')) {
      const t = s.textContent;
      if (!t.includes('INNERTUBE_API_KEY')) continue;
      apiKey = apiKey || (t.match(/"INNERTUBE_API_KEY":"([^"]+)"/) || [])[1] || '';
      version = version || (t.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/) || [])[1] || '';
      if (!context) {
        const i = t.indexOf('"INNERTUBE_CONTEXT":');
        if (i !== -1) context = parseJsonAt(t, t.indexOf('{', i));
      }
      if (apiKey && context) break;
    }
    if (!context) {
      const mobile = /^m\./.test(globalThis.location?.hostname || '');
      context = { client: { clientName: mobile ? 'MWEB' : 'WEB', clientVersion: version || '2.20250101.00.00', hl: 'en' } };
    }
    return { apiKey, context };
  }

  async function authHeaders(origin) {
    const m = document.cookie.match(/(?:^|;\s*)(?:__Secure-3PAPISID|SAPISID)=([^;]+)/);
    if (!m || !globalThis.crypto?.subtle) return {};
    const ts = Math.floor(Date.now() / 1000);
    const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(`${ts} ${m[1]} ${origin}`));
    const hex = [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
    return { Authorization: `SAPISIDHASH ${ts}_${hex}`, 'X-Origin': origin, 'X-Goog-AuthUser': '0' };
  }

  async function fetchContinuation(token, cfg) {
    const url = `/youtubei/v1/browse?prettyPrint=false${cfg.apiKey ? '&key=' + encodeURIComponent(cfg.apiKey) : ''}`;
    const headers = { 'Content-Type': 'application/json', ...(await authHeaders(location.origin)) };
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify({ context: cfg.context, continuation: token }),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  function oldestAge(videos) {
    let max = null;
    for (const v of videos) if (v.ageMs != null && (max == null || v.ageMs > max)) max = v.ageMs;
    return max;
  }

  // Calls onUpdate(videos, records) once immediately with the initial page, then once more when
  // the continuation pages and cached records are in.
  async function loadFrontPage(initialData, onUpdate, { maxContinuations = 4, delayMs = 400 } = {}) {
    const first = extractVideos(initialData);
    let videos = first.videos;
    onUpdate(videos, {});

    let token = first.token;
    let fetched = 0;
    try {
      const cfg = readInnertubeConfig();
      while (token && fetched < maxContinuations) {
        const age = oldestAge(videos);
        if (age != null && age > WEEK) break;
        if (fetched) await new Promise(r => setTimeout(r, delayMs));
        const next = extractVideos(await fetchContinuation(token, cfg));
        fetched++;
        const have = new Set(videos.map(v => v.videoId));
        videos = videos.concat(next.videos.filter(v => !have.has(v.videoId)));
        token = next.token;
        if (!next.videos.length) break;
      }
    } catch (e) {
      console.warn('[Feed] continuation fetch failed:', e);
    }
    console.log('[Feed] loaded', videos.length, 'videos after', fetched, 'continuations');

    let records = {};
    const store = globalThis.YTA?.store;
    if (store) {
      try {
        const week = videos.filter(v => v.ageMs == null || v.ageMs <= WEEK);
        records = (await store.getArticles(week.map(v => v.videoId))) || {};
        store.queueForPrefetch(week.map(v => ({
          videoId: v.videoId, title: v.title, channel: v.channel, publishedText: v.publishedText,
        }))).catch(() => {});
      } catch (e) {
        console.warn('[Feed] store unavailable:', e);
      }
    }
    if (fetched || Object.keys(records).length) onUpdate(videos, records);
    return videos;
  }

  return {
    parseRelativeTime, parseViewCount, parseDuration, extractVideos,
    scoreWithinChannels, interleave, selectFairly, groupIntoSections, composePage,
    renderFrontPage, loadFrontPage, readInnertubeConfig, authHeaders,
  };
})();

if (typeof module !== 'undefined') module.exports = YTA.feed;
