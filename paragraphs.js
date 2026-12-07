globalThis.YTA = globalThis.YTA || {};

// Pure and DOM-free: runs in content scripts and Node tests. Segments -> sections of paragraphs.
// Pipeline: clean words -> sentence units (punctuation, or pause/marker pseudo-sentences for ASR)
// -> boundary scores (TextTiling depth + pause + discourse marker + speaker cue)
// -> DP choosing paragraph breaks against a length prior. Breaks only ever fall between sentence units.
globalThis.YTA.paragraphs = (() => {
  const DEFAULTS = {
    target: 90,
    softMin: 40,
    hardMin: 20,
    softMax: 160,
    hardMax: 220,
    lengthWeight: 1.4,
    boundaryOffset: 0.85,
    boundaryScale: 1,
    weights: { depth: 1.0, pause: 0.7, marker: 0.6, speaker: 1.2 },
    blockWords: 60,
    unpunctuatedPer100: 1.5,
    pseudoMin: 6,
    pseudoMax: 38,
    runOnWords: 70
  };

  const NEVER_END = new Set(['mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'mt', 'vs', 'gen', 'col', 'sgt',
    'lt', 'capt', 'rev', 'hon', 'gov', 'sen', 'rep', 'fig', 'approx', 'dept', 'vol', 'cf', 'ca', 'e.g', 'i.e']);
  const SENTENCE_STARTERS = new Set(['the', 'we', 'it', 'he', 'she', 'they', 'but', 'and', 'so', 'in', 'this',
    'that', 'i', 'a', 'there', 'then', 'now', 'if', 'as', 'when', 'what', 'how', 'why', 'you', 'our', 'my']);

  const DANGLING = new Set(('and or but the a an to of in on at for with from by as is are was were be that this ' +
    'these those my your our their his her its i you we they he she it if when while because than not very just ' +
    "really can will would could should must have has had do does did i'm i'll i've i'd it's that's you're we're " +
    "they're he's she's there's what's don't can't won't isn't about into over like").split(' '));

  const MARKERS = new Map();
  const addMarkers = (weight, list) => list.forEach((p) => MARKERS.set(p, weight));
  addMarkers(1, ['okay so', 'ok so', 'alright so', 'all right', 'alright', 'anyway', 'anyways', 'so anyway',
    'moving on', 'next up', 'next', 'first of all', 'firstly', 'secondly', 'thirdly', 'finally', 'lastly',
    'in conclusion', 'to sum up', 'the thing is', "here's the thing", "so here's", "but here's", "now here's",
    "so let's", "now let's", "let's talk", "let's look", "let's move", "let's start", "let's begin", "let's get",
    'another thing', 'another example', 'another', 'the first', 'the second', 'the third', 'the next',
    'number one', 'number two', 'number three', 'so what', 'so why', 'so how', 'but what', 'but why', 'but how',
    'what about', 'the question is', 'so basically', 'so today', 'today we', 'welcome back', 'by the way',
    'speaking of', 'on the other hand', 'so first', 'so second', 'so the']);
  addMarkers(0.5, ['so', 'now', 'okay', 'ok', 'well', 'but', 'and then', 'then', 'however', 'meanwhile',
    'today', 'look', 'imagine', 'think about', 'right', 'suppose', 'consider', "let's", 'later', 'earlier',
    'one', 'two', 'three', 'at the same time', 'in fact', 'of course']);
  addMarkers(0.3, ['why', 'how', 'what', 'where', 'when', 'who', 'here', 'there']);
  addMarkers(-0.4, ['and', 'or', 'which', 'who', 'because', 'it', "it's", 'they', 'he', 'she', 'them', 'than',
    'that', 'those', 'these', 'its', 'their', 'his', 'her']);

  const STOP = new Set(('a an the and or but if of to in on at by for with from as is are was were be been being ' +
    'am do does did have has had i you he she it we they me him her us them my your his its our their this that ' +
    'these those there here then than so not no yes just like really very kind sort know yeah okay ok well oh um ' +
    'uh gonna going gotta can could would should will shall may might must about into over out up down off all ' +
    'any some more most much many such only also even still too what which who whom whose when where why how ' +
    'thing things got get go goes went one lot bit say said says').split(' '));

  function fallbackStem(w) {
    if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
    if (w.length > 4 && /(sses|ches|shes|xes)$/.test(w)) return w.slice(0, -2);
    if (w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
    if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
    else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
    else if (w.length > 5 && w.endsWith('ly')) w = w.slice(0, -2);
    return w;
  }

  function fallbackTokenize(text) {
    const out = [];
    const raw = String(text).toLowerCase().replace(/['’`]/g, '').match(/[\p{L}\p{N}]+/gu) || [];
    for (const w of raw) if (w.length > 2 && !STOP.has(w)) out.push(fallbackStem(w));
    return out;
  }

  function getTokenizer(opts) {
    if (opts && typeof opts.tokenize === 'function') return opts.tokenize;
    const c = globalThis.YTA && globalThis.YTA.classifier;
    return c && typeof c.tokenize === 'function' ? c.tokenize : fallbackTokenize;
  }

  function percentile(sorted, p) {
    if (!sorted.length) return 0;
    return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  }

  const TERMINATOR = /[.!?…。！？]$/;
  const CLOSERS = /["'”’)\]]+$/;

  function stripClosers(tok) {
    return tok.replace(CLOSERS, '');
  }

  function startsUpper(tok) {
    const m = tok.replace(/^["'“‘(\[¿¡-]+/, '').match(/[\p{L}\p{N}]/u);
    if (!m) return false;
    const c = m[0];
    return /\p{N}/u.test(c) || (c !== c.toLowerCase() && c === c.toUpperCase());
  }

  // True when tok ends a sentence given the following token (null = end of text).
  function endsSentence(tok, next) {
    const core = stripClosers(tok);
    if (!TERMINATOR.test(core)) return false;
    if (next === null) return true;
    if (/[!?。！？]$/.test(core)) return true;
    const bare = core.replace(/[.…]+$/, '');
    if (core.endsWith('...') || core.endsWith('…')) return startsUpper(next);
    if (NEVER_END.has(bare.toLowerCase())) return false;
    if (/^[A-Z]$/.test(bare)) return false;
    if (/^(?:[A-Za-z]\.)+[A-Za-z]$/.test(bare)) {
      return startsUpper(next) && SENTENCE_STARTERS.has(next.toLowerCase().replace(/[^a-z']/g, ''));
    }
    return startsUpper(next);
  }

  function isTerminalToken(tok) {
    const core = stripClosers(tok);
    if (!/[.!?…]$/.test(core)) return false;
    const bare = core.replace(/[.…]+$/, '').toLowerCase();
    return !NEVER_END.has(bare) && !/^[a-z]$/.test(bare) && !/^(?:[a-z]\.)+[a-z]$/.test(bare);
  }

  // Sentence ranges [start, end) over a token array.
  function sentenceRanges(tokens) {
    const ranges = [];
    let start = 0;
    for (let i = 0; i < tokens.length; i++) {
      const next = i + 1 < tokens.length ? tokens[i + 1] : null;
      if (endsSentence(tokens[i], next)) {
        ranges.push([start, i + 1]);
        start = i + 1;
      }
    }
    if (start < tokens.length) ranges.push([start, tokens.length]);
    return ranges;
  }

  function splitSentences(text) {
    const tokens = String(text || '').split(/\s+/).filter(Boolean);
    return sentenceRanges(tokens).map(([a, b]) => tokens.slice(a, b).join(' '));
  }

  function isUnpunctuated(input, threshold = DEFAULTS.unpunctuatedPer100) {
    const tokens = Array.isArray(input) ? input : String(input || '').split(/\s+/).filter(Boolean);
    if (!tokens.length) return false;
    let terminals = 0;
    for (const t of tokens) if (isTerminalToken(t)) terminals++;
    return (terminals / tokens.length) * 100 < threshold;
  }

  function norm(tok) {
    return tok.toLowerCase().replace(/’/g, "'").replace(/[^a-z']/g, '');
  }

  // Marker weight for a sentence/phrase starting at words[i] (words are {w}).
  function markerAt(words, i, end) {
    const a = norm(words[i].w);
    const b = i + 1 < end ? norm(words[i + 1].w) : '';
    const c = i + 2 < end ? norm(words[i + 2].w) : '';
    const tries = [b && c ? a + ' ' + b + ' ' + c : '', b ? a + ' ' + b : '', a];
    for (const t of tries) if (t && MARKERS.has(t)) return MARKERS.get(t);
    return 0;
  }

  function cleanSegments(segments) {
    const words = [];
    let prevEnd = null;
    let pendingCue = false;
    for (let si = 0; si < segments.length; si++) {
      const seg = segments[si];
      let t = seg && seg.text ? String(seg.text).replace(/\s+/g, ' ').trim() : '';
      if (!t) continue;
      if (/^[♪♫\s]+$/.test(t) || /^[[(][^\])]{1,40}[\])]$/.test(t)) {
        pendingCue = true;
        continue;
      }
      let cue = pendingCue;
      pendingCue = false;
      const lead = t.match(/^(?:>>+\s*|>\s+|[-–—]\s+|\[[^\]]{1,30}\]:?\s*|[A-Z][A-Z .'-]{1,24}:\s+)/);
      if (lead) {
        cue = true;
        t = t.slice(lead[0].length);
      }
      t = t.replace(/[♪♫]/g, ' ').replace(/\[[^\]]{0,30}\]/g, ' ')
        .replace(/\((?:applause|laughter|music|laughs|cheering)[^)]*\)/gi, ' ');
      const toks = t.split(' ').filter(Boolean);
      if (!toks.length) continue;
      const offset = Number(seg.offset) || 0;
      const duration = Number(seg.duration) || 0;
      const gap = prevEnd === null ? 0 : Math.max(0, offset - prevEnd);
      let first = true;
      const kept = [];
      for (const tok of toks) if (/^>>+$/.test(tok)) cue = true; else kept.push(tok.replace(/^>>+/, ''));
      kept.forEach((tok, k) => {
        if (!tok) return;
        words.push({
          w: tok,
          seg: si,
          t: offset + (duration * k) / kept.length,
          gap: first ? gap : 0,
          cue: first && cue
        });
        first = false;
        cue = false;
      });
      prevEnd = offset + duration;
    }
    return words;
  }

  function gapStats(words) {
    const gaps = [];
    for (const w of words) if (w.gap > 0.05) gaps.push(w.gap);
    gaps.sort((a, b) => a - b);
    const thr = Math.min(1.5, Math.max(0.3, percentile(gaps, 0.65)));
    const ref = Math.min(2.5, Math.max(0.6, percentile(gaps, 0.9)));
    return { threshold: thr, reference: ref };
  }

  // Splits words[a,b) into pseudo-sentence ranges using pauses, discourse markers and length bounds.
  function pseudoRanges(words, a, b, threshold, opts, forced) {
    const minW = opts.pseudoMin;
    const maxW = opts.pseudoMax;
    const out = [];
    let start = a;
    let best = -1;
    let bestScore = 0;
    let i = a + 1;
    while (i < b) {
      const cur = i - start;
      const w = words[i];
      let brk = false;
      const mk = markerAt(words, i, b);
      const dangling = DANGLING.has(norm(words[i - 1].w));
      if (forced && forced.has(i)) brk = true;
      else if (dangling && cur < maxW + 12) {
        i++;
        continue;
      }
      else if (w.cue && cur >= 3) brk = true;
      else if (w.gap >= threshold && cur >= minW) brk = true;
      else if (mk >= 1 && cur >= minW + 2) brk = true;
      else if (mk >= 0.5 && cur >= 16 && w.gap >= threshold * 0.4) brk = true;
      else if (mk >= 0.5 && cur >= 26) brk = true;
      if (!brk && cur >= minW) {
        const s = w.gap / threshold + Math.max(0, mk) * 0.8 + (w.cue ? 1 : 0);
        if (s > 0 && s >= bestScore) {
          best = i;
          bestScore = s;
        }
      }
      if (!brk && cur >= maxW) {
        brk = true;
        if (best > start) i = best;
      }
      if (brk) {
        out.push([start, i]);
        start = i;
        best = -1;
        bestScore = 0;
      }
      i++;
    }
    if (start < b) {
      const last = b - start;
      const isForced = forced && forced.has(start);
      if (last < minW && out.length && !isForced) out[out.length - 1][1] = b;
      else out.push([start, b]);
    }
    return out;
  }

  function pseudoText(parts) {
    let t = parts.join(' ').replace(/\s+([,.!?])/g, '$1').replace(/[,;:\s]+$/, '');
    t = t.replace(/\b(i)(?=\s|'|$)/g, 'I');
    if (!t) return t;
    t = t.charAt(0).toUpperCase() + t.slice(1);
    const first = norm(parts[0] || '');
    const last = t.slice(-1);
    if (!/[.!?…]/.test(last)) {
      const question = /^(what|why|how|who|when|where|is|are|do|does|did|can|could|would|should|will)$/.test(first) &&
        parts.length <= 14;
      t += question ? '?' : '.';
    }
    return t;
  }

  function wordsOf(words, a, b) {
    const out = [];
    for (let i = a; i < b; i++) out.push(words[i].w);
    return out;
  }

  // Returns [{ a, b, text }] word ranges with display text.
  function buildSentences(words, opts, stats, forced) {
    const toks = words.map((w) => w.w);
    const unpunct = isUnpunctuated(toks, opts.unpunctuatedPer100);
    const sentences = [];
    if (unpunct) {
      for (const [a, b] of pseudoRanges(words, 0, words.length, stats.threshold, opts, forced)) {
        sentences.push({ a, b, text: pseudoText(wordsOf(words, a, b)) });
      }
      return { sentences, unpunctuated: true };
    }
    for (const [a, b] of sentenceRanges(toks)) {
      const cuts = new Set(forced || []);
      let ranges = [[a, b]];
      if (b - a > opts.runOnWords) {
        ranges = pseudoRanges(words, a, b, stats.threshold, opts, cuts);
        ranges = ranges.length ? ranges : [[a, b]];
      } else if (forced) {
        const inner = [];
        for (let i = a + 1; i < b; i++) if (forced.has(i)) inner.push(i);
        if (inner.length) {
          ranges = [];
          let s = a;
          for (const c of inner) { ranges.push([s, c]); s = c; }
          ranges.push([s, b]);
        }
      }
      const split = ranges.length > 1;
      for (const [x, y] of ranges) {
        const parts = wordsOf(words, x, y);
        sentences.push({ a: x, b: y, text: split ? pseudoText(parts) : parts.join(' ') });
      }
    }
    return { sentences, unpunctuated: false };
  }

  function cosine(m1, m2) {
    let dot = 0;
    let n1 = 0;
    let n2 = 0;
    for (const [k, v] of m1) {
      n1 += v * v;
      const u = m2.get(k);
      if (u) dot += v * u;
    }
    for (const v of m2.values()) n2 += v * v;
    return n1 && n2 ? dot / Math.sqrt(n1 * n2) : 0;
  }

  // Hearst (1997) TextTiling depth scores. tokenLists[i] = content-word stems of sentence i.
  // Returns array length n+1; depth[g] scores the gap before sentence g (0 at the ends).
  function depthScores(tokenLists, opts = {}) {
    const n = tokenLists.length;
    const depth = new Array(n + 1).fill(0);
    if (n < 3) return depth;
    const k = Math.max(2, Math.min(opts.k || 4, Math.floor(n / 2)));
    const df = new Map();
    const tfs = tokenLists.map((toks) => {
      const m = new Map();
      for (const t of toks) m.set(t, (m.get(t) || 0) + 1);
      for (const t of m.keys()) df.set(t, (df.get(t) || 0) + 1);
      return m;
    });
    const idf = (t) => Math.log(1 + n / df.get(t));
    const block = (from, to) => {
      const m = new Map();
      for (let i = Math.max(0, from); i < Math.min(n, to); i++) {
        for (const [t, c] of tfs[i]) m.set(t, (m.get(t) || 0) + c * idf(t));
      }
      return m;
    };
    const raw = new Array(n + 1).fill(0);
    for (let g = 1; g < n; g++) raw[g] = cosine(block(g - k, g), block(g, g + k));
    const s = raw.slice();
    for (let g = 1; g < n; g++) {
      const lo = g > 1 ? raw[g - 1] : raw[g];
      const hi = g < n - 1 ? raw[g + 1] : raw[g];
      s[g] = (lo + raw[g] + hi) / 3;
    }
    for (let g = 1; g < n; g++) {
      let l = g;
      while (l > 1 && s[l - 1] >= s[l]) l--;
      let r = g;
      while (r < n - 1 && s[r + 1] >= s[r]) r++;
      depth[g] = (s[l] - s[g]) + (s[r] - s[g]);
    }
    return depth;
  }

  // Optimal paragraph breaks over one run of sentences. scores[g] = value of breaking before sentence g.
  // Returns sorted sentence indices (1..n-1) that start a new paragraph.
  function chooseBoundaries(wordCounts, scores, options = {}) {
    const o = { ...DEFAULTS, ...options };
    const n = wordCounts.length;
    if (n < 2) return [];
    const P = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) P[i + 1] = P[i] + wordCounts[i];
    const lenCost = (W, whole) => {
      let c = o.lengthWeight * Math.pow(Math.log(Math.max(W, 1) / o.target), 2);
      if (W < o.softMin) c += 3 * Math.pow((o.softMin - W) / o.softMin, 2);
      if (W < o.hardMin && !whole) c += 4;
      if (W > o.softMax) c += 3 * Math.pow((W - o.softMax) / (o.hardMax - o.softMax), 2);
      if (W > o.hardMax) c += 1000;
      return c;
    };
    const dp = new Float64Array(n + 1).fill(-Infinity);
    const prev = new Int32Array(n + 1);
    dp[0] = 0;
    for (let j = 1; j <= n; j++) {
      for (let i = j - 1; i >= 0; i--) {
        const W = P[j] - P[i];
        if (W > o.hardMax && i < j - 1) break;
        const bonus = j < n ? o.boundaryScale * (scores[j] - o.boundaryOffset) : 0;
        const v = dp[i] - lenCost(W, i === 0 && j === n) + bonus;
        if (v > dp[j]) {
          dp[j] = v;
          prev[j] = i;
        }
      }
    }
    const cuts = [];
    for (let j = n; j > 0; j = prev[j]) if (prev[j] > 0) cuts.push(prev[j]);
    return cuts.reverse();
  }

  function segment(segments, options = {}) {
    if (!Array.isArray(segments) || !segments.length) return [];
    const opts = { ...DEFAULTS, ...options, weights: { ...DEFAULTS.weights, ...(options.weights || {}) } };
    const words = cleanSegments(segments);
    if (!words.length) return [];
    let chars = 0;
    for (const w of words) chars += w.w.length;
    if (chars / words.length > 14) return [];

    const stats = gapStats(words);

    const chapterAt = new Map();
    const chapters = Array.isArray(options.chapters) ? options.chapters : [];
    const firstWordOfSeg = new Map();
    for (let i = 0; i < words.length; i++) if (!firstWordOfSeg.has(words[i].seg)) firstWordOfSeg.set(words[i].seg, i);
    const segWordIndex = (si) => {
      for (let s = si; s < segments.length; s++) if (firstWordOfSeg.has(s)) return firstWordOfSeg.get(s);
      return -1;
    };
    for (const ch of chapters) {
      const si = segments.findIndex((s) => (s.offset || 0) >= ch.timeInSeconds);
      if (si === -1) continue;
      const wi = segWordIndex(si);
      if (wi >= 0) chapterAt.set(wi, ch);
    }
    const forced = chapterAt.size ? new Set(chapterAt.keys()) : null;

    const { sentences, unpunctuated } = buildSentences(words, opts, stats, forced);
    const n = sentences.length;
    if (!n) return [];

    const tokenize = getTokenizer(opts);
    const tokenLists = sentences.map((s) => tokenize(wordsOf(words, s.a, s.b).join(' ')));
    const counts = sentences.map((s) => s.b - s.a);
    const avg = counts.reduce((x, y) => x + y, 0) / n;
    const k = Math.max(3, Math.min(6, Math.round(opts.blockWords / Math.max(avg, 1))));
    const depth = depthScores(tokenLists, { k });
    const posDepth = depth.filter((d) => d > 0).sort((x, y) => x - y);
    const depthRef = Math.max(0.15, percentile(posDepth, 0.9));

    const W = opts.weights;
    const scores = new Array(n + 1).fill(0);
    for (let g = 1; g < n; g++) {
      const first = words[sentences[g].a];
      const mk = markerAt(words, sentences[g].a, sentences[g].b);
      scores[g] = W.depth * Math.min(1, depth[g] / depthRef) +
        W.pause * Math.min(1, first.gap / stats.reference) +
        W.marker * mk +
        (first.cue ? W.speaker : 0);
    }

    const starts = [];
    for (const [wi, ch] of chapterAt) {
      let si = sentences.findIndex((s) => wi >= s.a && wi < s.b);
      if (si === -1) continue;
      const s = sentences[si];
      if (s.a !== wi && (s.b - wi) * 2 <= s.b - s.a) si += 1;
      starts.push({ si, ch });
    }
    starts.sort((x, y) => x.si - y.si);
    const uniq = [];
    for (const st of starts) {
      if (uniq.length && uniq[uniq.length - 1].si === st.si) uniq[uniq.length - 1] = st;
      else uniq.push(st);
    }

    const runs = [];
    let cur = { type: 'intro', from: 0 };
    for (const st of uniq) {
      if (st.si >= n) break;
      runs.push({ ...cur, to: st.si });
      cur = { type: 'section', from: st.si, title: st.ch.title, timeInSeconds: st.ch.timeInSeconds };
    }
    runs.push({ ...cur, to: n });

    const content = [];
    for (const run of runs) {
      if (run.to <= run.from) continue;
      const wc = counts.slice(run.from, run.to);
      const sc = scores.slice(run.from, run.to).map((v, idx) => (idx === 0 ? 0 : v));
      const cuts = chooseBoundaries(wc, sc, opts);
      const paragraphs = [];
      let from = run.from;
      for (const c of [...cuts.map((x) => x + run.from), run.to]) {
        paragraphs.push(sentences.slice(from, c).map((s) => s.text).join(' '));
        from = c;
      }
      const section = { type: run.type };
      if (run.type === 'section') {
        section.title = run.title;
        section.timeInSeconds = run.timeInSeconds;
      }
      section.paragraphs = paragraphs;
      content.push(section);
    }
    if (typeof console !== 'undefined' && options.debug) {
      console.log('[Paragraphs]', unpunctuated ? 'unpunctuated' : 'punctuated', n, 'sentences,', content.length, 'sections');
    }
    return content;
  }

  return { DEFAULTS, segment, splitSentences, isUnpunctuated, depthScores, chooseBoundaries, buildSentences, cleanSegments, markerAt };
})();

if (typeof module !== 'undefined') module.exports = globalThis.YTA.paragraphs;
