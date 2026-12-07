globalThis.YTA = globalThis.YTA || {};

(function () {
  const LOG = '[Transcript]';
  const ORIGIN = 'https://www.youtube.com';
  const DEFAULT_API_KEY = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';
  const WEB_VERSION = '2.20260708.00.00';
  const SAFARI_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.5 Safari/605.1.15';

  // Versions/UAs mirror yt-dlp's INNERTUBE_CLIENTS. Order = cheapest-to-succeed first:
  // mobile clients hand out timedtext URLs without the PO-token experiment flag.
  const CLIENTS = [
    { id: 'android', name: 3, ua: 'com.google.android.youtube/21.26.364 (Linux; U; Android 11) gzip',
      client: { clientName: 'ANDROID', clientVersion: '21.26.364', androidSdkVersion: 30, osName: 'Android', osVersion: '11' } },
    { id: 'ios', name: 5, ua: 'com.google.ios.youtube/21.26.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
      client: { clientName: 'IOS', clientVersion: '21.26.4', deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iPhone', osVersion: '18.3.2.22D82' } },
    { id: 'android_vr', name: 28,
      ua: 'com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
      client: { clientName: 'ANDROID_VR', clientVersion: '1.65.10', deviceMake: 'Oculus', deviceModel: 'Quest 3', androidSdkVersion: 32, osName: 'Android', osVersion: '12L' } },
    { id: 'web_embedded', name: 56, ua: SAFARI_UA,
      client: { clientName: 'WEB_EMBEDDED_PLAYER', clientVersion: WEB_VERSION }, embed: true },
    { id: 'mweb', name: 2,
      ua: 'Mozilla/5.0 (iPad; CPU OS 16_7_10 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
      client: { clientName: 'MWEB', clientVersion: '2.20260708.05.00' } },
    { id: 'web', name: 1, client: { clientName: 'WEB', clientVersion: WEB_VERSION } },
    { id: 'tv_simply', name: 75, client: { clientName: 'TVHTML5_SIMPLY', clientVersion: '1.0' } },
  ];

  const MAX_REQUESTS = 14;

  const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

  const NAMED_ENTITIES = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
    hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«',
    raquo: '»', copy: '©', reg: '®', trade: '™', deg: '°', middot: '·',
    bull: '•', euro: '€', pound: '£', yen: '¥', cent: '¢', times: '×',
    eacute: 'é', egrave: 'è', agrave: 'à', aacute: 'á', ntilde: 'ñ',
    uuml: 'ü', ouml: 'ö', auml: 'ä', szlig: 'ß', ccedil: 'ç', iacute: 'í',
    oacute: 'ó', uacute: 'ú', iexcl: '¡', iquest: '¿', shy: '',
  };

  function decodeOnce(s) {
    return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, body) => {
      if (body[0] === '#') {
        const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
        if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return m;
        try { return String.fromCodePoint(code); } catch { return m; }
      }
      const v = NAMED_ENTITIES[body] ?? NAMED_ENTITIES[body.toLowerCase()];
      return v === undefined ? m : v;
    });
  }

  // YouTube sometimes double-encodes (&amp;#39;), so decode a second time only when a pattern remains.
  function decodeEntities(s) {
    let out = decodeOnce(String(s ?? ''));
    if (/&(#x?[0-9a-f]+|amp|quot|lt|gt|apos|nbsp);/i.test(out)) out = decodeOnce(out);
    return out;
  }

  const SOUND_CUES = 'music|applause|laughter|laughs|cheering|cheers|silence|inaudible|singing|upbeat music|' +
    'soft music|background music|dramatic music|intro|outro|music playing|crowd cheering|audience laughing|' +
    'audience applauding|clapping|sighs|coughs|cough|laughing|applauding|beep|bleep|noise|static|foreign|' +
    'musique|música|musik|aplausos|risas|applaus';
  const CUE_INLINE = new RegExp('[\\[(]\\s*(?:' + SOUND_CUES + ')\\s*[\\])]', 'gi');
  const CUE_WHOLE = /^[\[(][^\])]{1,40}[\])]$/;

  function cleanText(raw) {
    let t = String(raw ?? '').replace(/​|﻿/g, '').replace(/\s*\n\s*/g, ' ');
    t = t.replace(CUE_INLINE, ' ').replace(/[♪♫♬]+/g, ' ');
    t = t.replace(/^\s*>>+\s*/, '').replace(/\s+/g, ' ').trim();
    if (CUE_WHOLE.test(t)) return '';
    return t;
  }

  // Overlapping rollup windows (ASR) repeat the previous line; keep only what is new.
  function finalizeSegments(items) {
    const out = [];
    for (const it of items) {
      let text = it.text;
      const prev = out[out.length - 1];
      if (prev) {
        if (text === prev.text) continue;
        if (text.length > prev.text.length && text.startsWith(prev.text + ' ')) text = text.slice(prev.text.length).trim();
        if (!text) continue;
        if (prev.offset + prev.duration > it.offset) prev.duration = Math.max(0, it.offset - prev.offset);
      }
      out.push({ text, offset: it.offset, duration: it.duration });
    }
    return out;
  }

  function parseJson3(body) {
    let data;
    try { data = JSON.parse(body); } catch { return []; }
    const items = [];
    for (const ev of data?.events || []) {
      if (!Array.isArray(ev.segs)) continue;
      const text = cleanText(decodeEntities(ev.segs.map((s) => s.utf8 || '').join('')));
      if (!text) continue;
      items.push({
        text,
        offset: (ev.tStartMs || 0) / 1000,
        duration: (ev.dDurationMs || 0) / 1000,
      });
    }
    return finalizeSegments(items);
  }

  function attr(attrs, name) {
    const m = new RegExp('(?:^|\\s)' + name + '="([^"]*)"').exec(attrs);
    return m ? m[1] : null;
  }

  // Handles srv3 (<p t d><s>..</s></p>, ms) and legacy srv1/default (<text start dur>..</text>, seconds).
  function parseTimedTextXml(body) {
    const items = [];
    const pRe = /<p\b([^>]*?)(?:\/>|>([\s\S]*?)<\/p>)/g;
    let m;
    let sawP = false;
    while ((m = pRe.exec(body)) !== null) {
      sawP = true;
      const t = attr(m[1], 't');
      if (t === null || !m[2]) continue;
      const inner = m[2].replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '');
      const text = cleanText(decodeEntities(inner));
      if (!text) continue;
      items.push({ text, offset: parseInt(t, 10) / 1000, duration: parseInt(attr(m[1], 'd') || '0', 10) / 1000 });
    }
    if (!sawP) {
      const tRe = /<text\b([^>]*?)(?:\/>|>([\s\S]*?)<\/text>)/g;
      while ((m = tRe.exec(body)) !== null) {
        if (!m[2]) continue;
        const text = cleanText(decodeEntities(m[2].replace(/<[^>]+>/g, '')));
        if (!text) continue;
        items.push({
          text,
          offset: parseFloat(attr(m[1], 'start') || '0'),
          duration: parseFloat(attr(m[1], 'dur') || '0'),
        });
      }
    }
    return finalizeSegments(items);
  }

  function parseTimedText(body) {
    const b = String(body || '').trim();
    if (!b) return [];
    if (b[0] === '{') return parseJson3(b);
    if (b[0] === '<') return parseTimedTextXml(b);
    return [];
  }

  function segmentsToText(segments) {
    return (segments || [])
      .map((s) => String(s?.text ?? '').trim())
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .replace(/\s+([,.;:!?])/g, '$1')
      .trim();
  }

  const JS_SIMPLE_ESC = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' };

  // m.youtube.com ships ytInitialData as a quoted JS string ('\x7b\x22...'), not an object literal.
  // Returns { value, end } or null when the literal is unterminated or has a malformed escape.
  function decodeJsString(text, quoteAt) {
    const quote = text[quoteAt];
    let out = '';
    for (let i = quoteAt + 1; i < text.length; i++) {
      const c = text[i];
      if (c === quote) return { value: out, end: i };
      if (c !== '\\') { out += c; continue; }
      const n = text[++i];
      if (n === 'x') {
        const h = text.substr(i + 1, 2);
        if (!/^[0-9a-fA-F]{2}$/.test(h)) return null;
        out += String.fromCharCode(parseInt(h, 16));
        i += 2;
      } else if (n === 'u') {
        if (text[i + 1] === '{') {
          const close = text.indexOf('}', i);
          const cp = close === -1 ? NaN : parseInt(text.slice(i + 2, close), 16);
          if (!Number.isFinite(cp) || cp > 0x10ffff) return null;
          out += String.fromCodePoint(cp);
          i = close;
        } else {
          const h = text.substr(i + 1, 4);
          if (!/^[0-9a-fA-F]{4}$/.test(h)) return null;
          out += String.fromCharCode(parseInt(h, 16));
          i += 4;
        }
      } else if (n === '\r') {
        if (text[i + 1] === '\n') i++;
      } else if (n === '\n') {
        // line continuation
      } else if (n === undefined) {
        return null;
      } else {
        out += Object.prototype.hasOwnProperty.call(JS_SIMPLE_ESC, n) ? JS_SIMPLE_ESC[n] : n;
      }
    }
    return null;
  }

  function scanObjectEnd(text, start) {
    let depth = 0;
    let inString = false;
    let esc = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === '"') { inString = !inString; continue; }
      if (inString) continue;
      if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) return i;
      }
    }
    return -1;
  }

  // Handles `var X = {...}` / `window["X"] = {...}` (desktop) and `var X = '\x7b...'` (mobile).
  function extractJsonVar(text, varName) {
    if (!text || !varName) return null;
    const re = new RegExp('(?:var\\s+|window\\[["\']|window\\.)?' + varName.replace(/[$]/g, '\\$') + '(?:["\']\\])?\\s*=\\s*(?=[{\'"])', 'g');
    let m;
    while ((m = re.exec(text)) !== null) {
      const start = m.index + m[0].length;
      if (text[start] === '{') {
        const end = scanObjectEnd(text, start);
        if (end === -1) return null;
        try { return JSON.parse(text.slice(start, end + 1)); } catch { re.lastIndex = end + 1; }
      } else {
        const lit = decodeJsString(text, start);
        if (!lit) continue;
        try {
          const parsed = JSON.parse(lit.value);
          if (parsed && typeof parsed === 'object') return parsed;
        } catch { /* not JSON; keep scanning */ }
        re.lastIndex = lit.end + 1;
      }
    }
    return null;
  }

  const normLang = (c) => String(c || '').toLowerCase().replace(/_/g, '-');
  const baseLang = (c) => normLang(c).split('-')[0];

  function trackLang(t) {
    const fromVss = t.vssId ? String(t.vssId).replace(/^a?[.-]/, '') : '';
    return normLang(t.languageCode || fromVss);
  }
  const isAsr = (t) => t.kind === 'asr' || /^a[.-]/.test(String(t.vssId || ''));
  const trackUrl = (t) => t.baseUrl || t.url || '';

  function pickCaptionTrack(tracks, languages, opts = {}) {
    const usable = (Array.isArray(tracks) ? tracks : []).filter((t) => t && trackUrl(t));
    if (!usable.length) return null;
    const wanted = [];
    for (const l of Array.isArray(languages) && languages.length ? languages : ['en']) {
      const n = normLang(l);
      if (n && !wanted.includes(n)) wanted.push(n);
    }
    const manual = usable.filter((t) => !isAsr(t));
    const asr = usable.filter(isAsr);

    for (const want of wanted) {
      const base = baseLang(want);
      const tiers = [
        manual.filter((t) => trackLang(t) === want),
        manual.filter((t) => baseLang(trackLang(t)) === base),
        asr.filter((t) => trackLang(t) === want),
        asr.filter((t) => baseLang(trackLang(t)) === base),
      ];
      for (const tier of tiers) if (tier.length) return { track: tier[0] };
    }

    const idx = opts.defaultTrackIndex;
    const original =
      (Number.isInteger(idx) && opts.tracksForIndex?.[idx] && usable.includes(opts.tracksForIndex[idx]) && opts.tracksForIndex[idx]) ||
      usable.find((t) => t.isDefault) ||
      asr[0] ||
      manual[0];

    const target = wanted[0];
    if (original.isTranslatable && target && target !== 'und') {
      const tl = opts.translationLanguages;
      let code = target;
      // android/ios return a stub list (often just the original language); only web-ish clients return the full one.
      if (Array.isArray(tl) && tl.length >= 10) {
        const codes = tl.map((x) => (typeof x === 'string' ? x : x?.languageCode)).filter(Boolean);
        const hit = codes.find((c) => normLang(c) === target) || codes.find((c) => baseLang(c) === baseLang(target));
        code = hit || null;
      } else {
        const zh = { 'zh-tw': 'zh-Hant', 'zh-hk': 'zh-Hant', 'zh-cn': 'zh-Hans', 'zh-sg': 'zh-Hans' };
        code = zh[target] || baseLang(target);
      }
      if (code && baseLang(code) !== baseLang(trackLang(original))) return { track: original, translateTo: code };
    }
    return { track: original };
  }

  function buildTimedTextUrl(track, fmt, translateTo) {
    let url = trackUrl(track);
    if (url.startsWith('/')) url = ORIGIN + url;
    const qi = url.indexOf('?');
    if (qi !== -1) {
      const kept = url.slice(qi + 1).split('&').filter((kv) => kv && !/^(fmt|xosf|tlang)=/.test(kv));
      url = url.slice(0, qi) + (kept.length ? '?' + kept.join('&') : '');
    }
    url += (url.includes('?') ? '&' : '?');
    if (fmt) url += 'fmt=' + fmt;
    if (translateTo) url += (fmt ? '&' : '') + 'tlang=' + encodeURIComponent(translateTo);
    return url.replace(/[?&]$/, '');
  }

  function trackName(track) {
    const n = track.name;
    return n?.simpleText || n?.runs?.map((r) => r.text).join('') || '';
  }

  function requiresPoToken(url) {
    return /[?&]exp=[^&]*\b(xpe|xpv)\b/.test(url) || /[?&]exp=(xpe|xpv)/.test(url);
  }

  function makeHttp(opts) {
    const wrap = (f) => async (url, init) => {
      const r = await f(url, init);
      if (r && typeof r.text === 'function') return { ok: r.ok, status: r.status, text: await r.text(), url: r.url };
      return r;
    };
    const base = opts.fetchImpl || globalThis.fetch?.bind(globalThis);
    const primary = opts.pageContextFetch || (base && wrap(base));
    return { primary, raw: base };
  }

  function playerResponseFor(videoId, pr) {
    if (!pr || typeof pr !== 'object') return null;
    const id = pr.videoDetails?.videoId;
    return id && id !== videoId ? null : pr;
  }

  function tracklistOf(pr) {
    return pr?.captions?.playerCaptionsTracklistRenderer || pr?.playerCaptionsTracklistRenderer || null;
  }

  function defaultTrackIndexOf(tl) {
    const at = tl?.audioTracks;
    if (Array.isArray(at) && at.length) {
      const i = tl.defaultAudioTrackIndex ?? 0;
      const idx = at[i]?.defaultCaptionTrackIndex ?? at[0]?.defaultCaptionTrackIndex;
      if (Number.isInteger(idx)) return idx;
    }
    return undefined;
  }

  function findKey(obj, key, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 25) return null;
    if (key in obj) return obj[key];
    for (const v of Array.isArray(obj) ? obj : Object.values(obj)) {
      const r = findKey(v, key, depth + 1);
      if (r) return r;
    }
    return null;
  }

  async function getSegmentsFromTrack(track, translateTo, ctx, label) {
    const asrSameLang = translateTo && baseLang(translateTo) === baseLang(trackLang(track)) ? null : translateTo;
    const formats = ['json3', 'srv3'];
    for (const fmt of formats) {
      if (ctx.requests >= ctx.maxRequests) return null;
      const url = buildTimedTextUrl(track, fmt, asrSameLang);
      ctx.requests++;
      let res;
      try {
        res = await ctx.http.primary(url, { credentials: 'include' });
      } catch (e) {
        console.warn(LOG, label, 'timedtext fetch failed:', e.message);
        return null;
      }
      const body = res?.text ?? '';
      if (res?.ok && !String(body).trim()) {
        console.warn(LOG, label, 'empty timedtext body (PO token likely required)', requiresPoToken(url) ? '[exp=xpe]' : '');
        ctx.poSeen.add(url);
        return null;
      }
      if (!res?.ok) {
        console.warn(LOG, label, 'timedtext HTTP', res?.status);
        if (res?.status === 429 || res?.status === 403) { ctx.stop = true; return null; }
        continue;
      }
      const segments = parseTimedText(body);
      if (segments.length) return { segments, fmt };
      console.warn(LOG, label, fmt, 'parsed 0 segments');
    }
    return null;
  }

  function buildTranscript(track, translateTo, segments, source) {
    const asr = isAsr(track);
    const lang = translateTo || trackLang(track).replace(/^a[.-]/, '');
    return {
      segments,
      language: lang,
      languageName: translateTo ? (trackName(track).replace(/\s*\(auto-generated\)/i, '') || lang) + ' → ' + translateTo : trackName(track).replace(/\s*\(auto-generated\)/i, '') || lang,
      isAutoGenerated: asr,
      isTranslated: !!translateTo,
      source,
    };
  }

  async function tryTracklist(tl, label, ctx, languages) {
    const tracks = tl?.captionTracks;
    if (!Array.isArray(tracks) || !tracks.length) return null;
    const pick = pickCaptionTrack(tracks, languages, {
      translationLanguages: tl.translationLanguages,
      defaultTrackIndex: defaultTrackIndexOf(tl),
      tracksForIndex: tracks,
    });
    if (!pick) return null;
    console.log(LOG, label, tracks.length, 'tracks,', (tl.translationLanguages || []).length, 'translation langs; picked', trackLang(pick.track), isAsr(pick.track) ? '(asr)' : '(manual)', pick.translateTo ? 'translate->' + pick.translateTo : '');
    let r = await getSegmentsFromTrack(pick.track, pick.translateTo, ctx, label);
    if (r) return buildTranscript(pick.track, pick.translateTo, r.segments, label + ':' + r.fmt);
    if (pick.translateTo && !ctx.stop) {
      console.log(LOG, label, 'translation failed; retrying untranslated original');
      r = await getSegmentsFromTrack(pick.track, null, ctx, label);
      if (r) return buildTranscript(pick.track, null, r.segments, label + ':' + r.fmt);
    }
    return null;
  }

  async function fetchTranscriptViaGetTranscript(videoId, initialData, ctx, apiKey, visitorData, languages) {
    const params = findKey(initialData?.engagementPanels, 'getTranscriptEndpoint')?.params;
    if (!params) { console.log(LOG, 'get_transcript: no transcript params in ytInitialData'); return null; }
    if (ctx.requests >= ctx.maxRequests) return null;
    ctx.requests++;
    const web = CLIENTS.find((c) => c.id === 'web');
    const res = await ctx.http.primary(`${ORIGIN}/youtubei/v1/get_transcript?prettyPrint=false&key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'X-YouTube-Client-Name': String(web.name), 'X-YouTube-Client-Version': web.client.clientVersion },
      body: JSON.stringify({ context: { client: { ...web.client, hl: baseLang(languages[0] || 'en'), visitorData: visitorData || undefined } }, params }),
    });
    if (!res?.ok) { console.warn(LOG, 'get_transcript HTTP', res?.status); return null; }
    let json;
    try { json = JSON.parse(res.text); } catch { return null; }
    const panel = findKey(json, 'transcriptSegmentListRenderer');
    const segs = panel?.initialSegments || [];
    const items = [];
    for (const s of segs) {
      const r = s.transcriptSegmentRenderer;
      if (!r) continue;
      const text = cleanText(decodeEntities((r.snippet?.runs || []).map((x) => x.text).join('') || r.snippet?.simpleText || ''));
      if (!text) continue;
      const start = parseInt(r.startMs, 10) || 0;
      const end = parseInt(r.endMs, 10) || start;
      items.push({ text, offset: start / 1000, duration: Math.max(0, end - start) / 1000 });
    }
    const segments = finalizeSegments(items);
    if (!segments.length) return null;
    const menu = findKey(json, 'footer')?.transcriptFooterRenderer?.languageMenu?.sortFilterSubMenuRenderer?.subMenuItems;
    const sel = Array.isArray(menu) ? menu.find((m) => m.selected) : null;
    return {
      segments,
      language: normLang(languages[0] || ''),
      languageName: sel?.title || '',
      isAutoGenerated: /auto-generated/i.test(sel?.title || ''),
      isTranslated: false,
      source: 'get_transcript',
    };
  }

  function parseWatchHtml(html) {
    return {
      playerResponse: extractJsonVar(html, 'ytInitialPlayerResponse'),
      initialData: extractJsonVar(html, 'ytInitialData'),
      apiKey: /"INNERTUBE_API_KEY":"([^"]+)"/.exec(html)?.[1] || null,
      visitorData: /"VISITOR_DATA":"([^"]+)"/.exec(html)?.[1] || null,
    };
  }

  function detectBlockedPage(html, finalUrl) {
    if (/consent\.youtube\.com|consent\.google\.com/.test(finalUrl || '') || html.includes('action="https://consent.youtube.com/s"') || html.includes('action="https://consent.google.com/')) return 'consent';
    if (/\/sorry\/|google\.com\/sorry/.test(finalUrl || '') || html.includes('class="g-recaptcha"') || /unusual traffic/i.test(html)) return 'captcha';
    return null;
  }

  function collectRelated(initialData, selfId) {
    const results = initialData?.contents?.twoColumnWatchNextResults?.secondaryResults?.secondaryResults
      || initialData?.contents?.singleColumnWatchNextResults?.results?.results?.contents;
    const ids = [];
    const walk = (node, depth) => {
      if (!node || typeof node !== 'object' || depth > 12) return;
      if (Array.isArray(node)) { node.forEach((n) => walk(n, depth + 1)); return; }
      if (node.compactVideoRenderer?.videoId) ids.push(node.compactVideoRenderer.videoId);
      else if (node.videoWithContextRenderer?.videoId) ids.push(node.videoWithContextRenderer.videoId);
      else if (node.lockupViewModel?.contentId && /VIDEO/.test(node.lockupViewModel.contentType || 'VIDEO')) ids.push(node.lockupViewModel.contentId);
      else for (const v of Object.values(node)) walk(v, depth + 1);
    };
    walk(results, 0);
    return [...new Set(ids)].filter((id) => /^[\w-]{11}$/.test(id) && id !== selfId);
  }

  function buildMetadata(videoId, pr, initialData) {
    const vd = pr?.videoDetails || {};
    const mf = pr?.microformat?.playerMicroformatRenderer || {};
    const views = parseInt(vd.viewCount ?? mf.viewCount, 10);
    return {
      videoId,
      title: vd.title || mf.title?.simpleText || '',
      channel: vd.author || mf.ownerChannelName || '',
      channelId: vd.channelId || mf.externalChannelId || '',
      description: vd.shortDescription || mf.description?.simpleText || '',
      publishDate: mf.publishDate || mf.uploadDate || '',
      viewCount: Number.isFinite(views) ? views : null,
      lengthSeconds: parseInt(vd.lengthSeconds ?? mf.lengthSeconds, 10) || 0,
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      relatedVideoIds: collectRelated(initialData, videoId),
    };
  }

  function setPageError(videoId, reason) {
    if (YTA.transcript) YTA.transcript.lastPageError = reason ? { videoId, reason } : null;
    return null;
  }

  function titleFromHtml(html) {
    const og = /<meta\s+(?:property|name)="(?:og:title|title)"\s+content="([^"]*)"/i.exec(html)?.[1];
    const t = og || /<title>([^<]*)<\/title>/i.exec(html)?.[1]?.replace(/\s*-\s*YouTube\s*$/, '');
    return t ? decodeEntities(t).trim() : '';
  }

  async function fetchVideoPage(videoId, fetchImpl) {
    const f = fetchImpl || globalThis.fetch?.bind(globalThis);
    if (!f || !/^[\w-]{11}$/.test(String(videoId || ''))) return setPageError(videoId, 'network');
    const hl = baseLang(globalThis.navigator?.languages?.[0] || 'en') || 'en';
    const url = `${ORIGIN}/watch?v=${encodeURIComponent(videoId)}&hl=${hl}&bpctr=9999999999&has_verified=1`;
    try {
      const res = await f(url, { credentials: 'include', headers: { 'Accept-Language': hl } });
      const html = await res.text();
      const blocked = detectBlockedPage(html, res.url);
      if (blocked) { console.warn(LOG, 'watch page blocked: [flag:' + blocked + ']'); return setPageError(videoId, 'blocked'); }
      if (res.status === 429 || res.status === 403) { console.warn(LOG, 'watch page HTTP', res.status, '[flag:blocked]'); return setPageError(videoId, 'blocked'); }
      if (res.status === 404 || res.status === 410) return setPageError(videoId, 'unavailable');
      if (!res.ok) { console.warn(LOG, 'watch page HTTP', res.status); return setPageError(videoId, 'network'); }
      const parsed = parseWatchHtml(html);
      const pr = parsed.playerResponse;
      if (!pr) { console.warn(LOG, 'watch page had no ytInitialPlayerResponse'); return setPageError(videoId, 'network'); }
      const status = pr.playabilityStatus?.status;
      if (status && status !== 'OK' && status !== 'LIVE_STREAM_OFFLINE') {
        const why = pr.playabilityStatus?.reason || '';
        console.warn(LOG, 'video not playable:', status, why);
        return setPageError(videoId, /not a bot|unusual traffic|too many requests/i.test(why) ? 'blocked' : 'unavailable');
      }
      const metadata = buildMetadata(videoId, pr, parsed.initialData);
      metadata.title = metadata.title || titleFromHtml(html) || videoId;
      setPageError(videoId, null);
      return {
        html,
        playerResponse: pr,
        initialData: parsed.initialData,
        apiKey: parsed.apiKey,
        visitorData: parsed.visitorData || pr.responseContext?.visitorData || null,
        metadata,
      };
    } catch (e) {
      console.warn(LOG, 'watch page fetch failed:', e.message);
      return setPageError(videoId, 'network');
    }
  }

  async function fetchPlayerViaClient(videoId, c, ctx, apiKey, visitorData, languages) {
    const hl = baseLang(languages[0] || 'en') || 'en';
    const client = { ...c.client, hl, gl: 'US' };
    if (visitorData) client.visitorData = visitorData;
    if (c.ua) client.userAgent = c.ua;
    const headers = {
      'Content-Type': 'application/json',
      'X-YouTube-Client-Name': String(c.name),
      'X-YouTube-Client-Version': c.client.clientVersion,
    };
    if (visitorData) headers['X-Goog-Visitor-Id'] = visitorData;
    if (c.ua) headers['User-Agent'] = c.ua;
    const context = { client };
    if (c.embed) context.thirdParty = { embedUrl: ORIGIN + '/' };
    ctx.requests++;
    const res = await ctx.http.primary(`${ORIGIN}/youtubei/v1/player?prettyPrint=false&key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({ context, videoId, contentCheckOk: true, racyCheckOk: true }),
    });
    if (!res?.ok) {
      console.warn(LOG, c.id, 'player HTTP', res?.status);
      if (res?.status === 429) ctx.stop = true;
      return null;
    }
    try { return JSON.parse(res.text); } catch { return null; }
  }

  async function fetchTranscript(videoId, opts = {}) {
    if (!videoId) return null;
    const languages = (opts.languages && opts.languages.length ? opts.languages : globalThis.navigator?.languages && [...globalThis.navigator.languages]) || ['en'];
    const http = makeHttp(opts);
    if (!http.primary) { console.warn(LOG, 'no fetch available'); return null; }
    const ctx = { http, requests: 0, maxRequests: opts.maxRequests || MAX_REQUESTS, poSeen: new Set() };
    const delayMs = opts.delayMs ?? 400;

    let pr = playerResponseFor(videoId, opts.playerResponse);
    let initialData = opts.initialData || null;
    let apiKey = opts.apiKey || null;
    let visitorData = null;
    if (opts.html) {
      const parsed = parseWatchHtml(opts.html);
      pr = pr || playerResponseFor(videoId, parsed.playerResponse);
      initialData = initialData || parsed.initialData;
      apiKey = apiKey || parsed.apiKey;
      visitorData = parsed.visitorData;
    }
    let pageFetched = false;
    const ensurePage = async () => {
      if (pageFetched) return;
      pageFetched = true;
      const page = await fetchVideoPage(videoId, http.raw);
      if (!page) return;
      pr = pr || page.playerResponse;
      initialData = initialData || page.initialData;
      apiKey = apiKey || page.apiKey;
      visitorData = visitorData || page.visitorData;
    };
    if (!pr) await ensurePage();
    visitorData = visitorData || pr?.responseContext?.visitorData || null;
    apiKey = apiKey || DEFAULT_API_KEY;

    try {
      const pageTl = tracklistOf(pr);
      if (pageTl?.captionTracks?.length) {
        const t = await tryTracklist(pageTl, 'page', ctx, languages);
        if (t) { console.log(LOG, 'success via', t.source); return t; }
      }

      const status = pr?.playabilityStatus?.status;
      const noCaptionsHint = !!pr && status === 'OK' && !pageTl?.captionTracks?.length;
      const clients = noCaptionsHint ? CLIENTS.slice(0, 2) : CLIENTS.slice(0, 6);
      if (noCaptionsHint) console.log(LOG, 'page reports no captions; probing only', clients.map((c) => c.id).join(','));

      for (const c of clients) {
        if (ctx.requests >= ctx.maxRequests || ctx.stop) break;
        await sleep(delayMs);
        let json;
        try { json = await fetchPlayerViaClient(videoId, c, ctx, apiKey, visitorData, languages); } catch (e) {
          console.warn(LOG, c.id, 'player request failed:', e.message);
          continue;
        }
        visitorData = json?.responseContext?.visitorData || visitorData;
        const tl = tracklistOf(json);
        if (!tl?.captionTracks?.length) {
          console.log(LOG, c.id, 'returned no caption tracks', json?.playabilityStatus?.status || '');
          continue;
        }
        const t = await tryTracklist(tl, 'innertube:' + c.id, ctx, languages);
        if (t) { console.log(LOG, 'success via', t.source); return t; }
      }

      if (!noCaptionsHint && !ctx.stop) {
        if (!initialData) await ensurePage();
        if (initialData) {
          await sleep(delayMs);
          const t = await fetchTranscriptViaGetTranscript(videoId, initialData, ctx, apiKey, visitorData, languages);
          if (t) { console.log(LOG, 'success via', t.source); return t; }
        }
      }
    } catch (e) {
      console.warn(LOG, 'unexpected error:', e.message);
    }
    console.log(LOG, 'no transcript obtained for', videoId, 'after', ctx.requests, 'requests');
    return null;
  }

  YTA.transcript = {
    fetchTranscript,
    fetchVideoPage,
    extractJsonVar,
    decodeJsString,
    pickCaptionTrack,
    segmentsToText,
    parseTimedText,
    parseJson3,
    parseTimedTextXml,
    decodeEntities,
    buildTimedTextUrl,
    detectBlockedPage,
    CLIENTS,
    lastPageError: null,
  };
})();

if (typeof module !== 'undefined') module.exports = YTA.transcript;
