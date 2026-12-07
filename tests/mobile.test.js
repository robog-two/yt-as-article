const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

globalThis.YTA = globalThis.YTA || {};
const transcript = require('../transcript.js');
const feed = require('../feed.js');
const related = require('../related.js');

const FIX = path.join(__dirname, 'fixtures', 'mobile');
const text = (f) => fs.readFileSync(path.join(FIX, f), 'utf8');
const json = (f) => JSON.parse(text(f));
const plain = (x) => JSON.parse(JSON.stringify(x)); // values from the vm context have a foreign Array prototype
const fixtureText = (f) => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');

// content.js has no exports and touches chrome/document at load, so evaluate it against stubs.
function loadContent(scripts = [], loc = {}) {
  const listeners = {};
  const classes = new Set();
  const document = {
    documentElement: { classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) } },
    querySelectorAll: (sel) => (sel === 'script' ? scripts.map((t) => ({ textContent: t })) : []),
    querySelector: () => null,
    addEventListener: (n, fn) => { listeners[n] = fn; },
    title: '',
  };
  const ctx = vm.createContext({
    YTA: globalThis.YTA,
    chrome: { runtime: { sendMessage() {}, onMessage: { addListener() {} } } },
    document,
    window: { addEventListener() {} },
    location: { hostname: 'm.youtube.com', href: 'https://m.youtube.com/', origin: 'https://m.youtube.com', pathname: '/', search: '', ...loc },
    console: { log() {}, warn() {}, error() {} },
    setInterval() {},
    setTimeout,
    navigator: { languages: ['en'] },
    URLSearchParams,
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8'), ctx);
  return { ctx, classes, listeners, call: (name, ...args) => ctx[name](...args) };
}

test('extractJsonVar decodes the hex-escaped ytInitialData string from real mobile pages', () => {
  for (const f of ['home-script.js', 'search-script.js', 'subs-script.js']) {
    const data = transcript.extractJsonVar(text(f), 'ytInitialData');
    assert.ok(data && typeof data === 'object', f);
    assert.ok(data.contents || data.responseContext, f);
  }
  const home = transcript.extractJsonVar(text('home-script.js'), 'ytInitialData');
  assert.ok(home.contents.singleColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.richGridRenderer);
});

test('extractJsonVar ignores `= null` and window[...] = JSON.parse(...) on mobile', () => {
  const page = "ytInitialPlayerResponse = null;//# sourceURL=yt-mweb-ini\nwindow['ytInitialData'] = JSON.parse(window['ytInitialData']);";
  assert.strictEqual(transcript.extractJsonVar(page, 'ytInitialPlayerResponse'), null);
  assert.strictEqual(transcript.extractJsonVar(page, 'ytInitialData'), null);
});

test('extractJsonVar handles \\xNN, \\uNNNN, \\\\, \\\' and quote-escape sequences in string form', () => {
  const lit = "var ytInitialData = '\\x7b\\x22t\\x22:\\x22caf\\u00e9 \\\\\\x22q\\\\\\x22 it\\x27s \\ud83d\\ude00 \\/ \\x5c\\x22\\x22\\x2c\\x22n\\x22:1\\x7d';";
  // decodes to {"t":"café \"q\" it's 😀 / \"","n":1}
  assert.deepStrictEqual(transcript.extractJsonVar(lit, 'ytInitialData'), { t: 'café "q" it\'s 😀 / "', n: 1 });
  assert.deepStrictEqual(transcript.extractJsonVar("var x = '{\\'a\\':1}';", 'x'), null);
  assert.strictEqual(transcript.extractJsonVar("var ytInitialData = '\\x7b\\x22a", 'ytInitialData'), null);
});

test('extractJsonVar still parses object literals and double-quoted strings', () => {
  assert.deepStrictEqual(transcript.extractJsonVar('var ytInitialData = {"a":{"b":"}"}};', 'ytInitialData'), { a: { b: '}' } });
  assert.deepStrictEqual(transcript.extractJsonVar('var ytInitialData = "{\\"a\\":1}";', 'ytInitialData'), { a: 1 });
});

test('content.js extractYtInitialData reads the mobile script via the shared parser', () => {
  const { call, classes } = loadContent([text('search-script.js')]);
  assert.ok(classes.has('yta-mobile'));
  const data = call('extractYtInitialData');
  assert.ok(data?.contents?.sectionListRenderer);
});

test('mobile search results: videoWithContextRenderer rows are extracted', () => {
  const { call } = loadContent();
  const data = transcript.extractJsonVar(text('search-script.js'), 'ytInitialData');
  const videos = call('extractSearchVideos', data);
  assert.strictEqual(videos.length, 10);
  const first = videos[0];
  assert.match(first.videoId, /^[\w-]{11}$/);
  assert.ok(first.title.length > 3);
  assert.ok(first.channel);
  assert.match(first.viewCount, /views?$/);
  assert.match(first.publishedTime, /ago$/);
  assert.strictEqual(new Set(videos.map((v) => v.videoId)).size, videos.length);
});

test('desktop search shapes still extract (videoRenderer, shelf, richGrid)', () => {
  const { call } = loadContent();
  const vr = (id) => ({
    videoRenderer: { videoId: id, title: { runs: [{ text: 'T' + id }] }, ownerText: { runs: [{ text: 'Chan' }] },
      viewCountText: { simpleText: '5 views' }, publishedTimeText: { simpleText: '1 day ago' },
      detailedMetadataSnippets: [{ snippetText: { runs: [{ text: 'snippet' }] } }] },
  });
  const data = { contents: { twoColumnSearchResultsRenderer: { primaryContents: { sectionListRenderer: { contents: [
    { itemSectionRenderer: { contents: [vr('aaaaaaaaaaa'), { shelfRenderer: { content: { verticalListRenderer: { items: [vr('bbbbbbbbbbb')] } } } }] } },
  ] } } } } };
  const out = call('extractSearchVideos', data);
  assert.deepStrictEqual(plain(out).map((v) => v.videoId), ['aaaaaaaaaaa', 'bbbbbbbbbbb']);
  assert.strictEqual(out[0].excerpt, 'snippet');
  assert.strictEqual(out[0].viewCount, '5 views');
  const grid = { contents: { twoColumnSearchResultsRenderer: { primaryContents: { richGridRenderer: { contents: [{ richItemRenderer: { content: vr('ccccccccccc') } }] } } } } };
  assert.strictEqual(call('extractSearchVideos', grid).length, 1);
});

// Real MWEB rows reshaped into a logged-in browse feed (the logged-out fixtures carry no videos).
function mobileFeed() {
  const search = transcript.extractJsonVar(text('search-script.js'), 'ytInitialData');
  const rows = search.contents.sectionListRenderer.contents[0].itemSectionRenderer.contents
    .filter((i) => i.videoWithContextRenderer).map((i) => i.videoWithContextRenderer);
  const item = (v) => ({ richItemRenderer: { content: { videoWithContextRenderer: v } } });
  const cont = { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'TOK1' } } } };
  const initial = { contents: { singleColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { selected: true, content: { richGridRenderer: { contents: [...rows.slice(0, 6).map(item), cont] } } } }] } } };
  const next = { onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: rows.slice(6).map(item) } }] };
  return { rows, initial, next };
}

test('mobile feed (singleColumnBrowseResultsRenderer + videoWithContextRenderer) extracts videos and token', () => {
  const { initial } = mobileFeed();
  const { videos, token } = feed.extractVideos(initial);
  assert.strictEqual(videos.length, 6);
  assert.strictEqual(token, 'TOK1');
  const v = videos[0];
  assert.ok(v.title && v.channel);
  assert.ok(v.duration > 0, 'length parsed');
  assert.ok(v.viewCount > 0, 'short view count parsed');
  assert.strictEqual(typeof v.ageMs, 'number');
  assert.match(v.thumbnail, /^https:\/\/i\.ytimg\.com\//);
});

test('mobile feed continuation response parses', () => {
  const { next } = mobileFeed();
  const { videos, token } = feed.extractVideos(next);
  assert.ok(videos.length >= 4);
  assert.strictEqual(token, '');
});

test('logged-out mobile subscriptions/home fixtures yield no videos without throwing', () => {
  for (const f of ['home-script.js', 'subs-script.js']) {
    const data = transcript.extractJsonVar(text(f), 'ytInitialData');
    assert.deepStrictEqual(feed.extractVideos(data).videos, []);
  }
});

test('readInnertubeConfig reuses the page client context and falls back to MWEB on m.youtube.com', () => {
  const scripts = ['ytcfg.set({"INNERTUBE_API_KEY":"KEY123","INNERTUBE_CONTEXT":{"client":{"clientName":"MWEB","clientVersion":"2.20261207.00.00","hl":"en"}}});'];
  const saved = { document: globalThis.document, location: globalThis.location };
  try {
    globalThis.document = { querySelectorAll: () => scripts.map((t) => ({ textContent: t })) };
    globalThis.location = { hostname: 'm.youtube.com' };
    const cfg = feed.readInnertubeConfig();
    assert.strictEqual(cfg.apiKey, 'KEY123');
    assert.strictEqual(cfg.context.client.clientName, 'MWEB');
    scripts[0] = 'var x = {"INNERTUBE_API_KEY":"K2"};';
    assert.strictEqual(feed.readInnertubeConfig().context.client.clientName, 'MWEB');
    globalThis.location = { hostname: 'www.youtube.com' };
    assert.strictEqual(feed.readInnertubeConfig().context.client.clientName, 'WEB');
  } finally {
    globalThis.document = saved.document;
    globalThis.location = saved.location;
  }
});

test('mobile watch-next (/next MWEB): related videos come from singleColumnWatchNextResults', () => {
  const next = json('next-mweb.json');
  const out = related.extractRelatedVideos(next);
  assert.ok(out.length >= 5);
  for (const v of out) {
    assert.match(v.videoId, /^[\w-]{11}$/);
    assert.ok(v.title);
    assert.ok(v.channel);
  }
});

test('desktop related fixtures still extract', () => {
  const lockup = JSON.parse(fixtureText('related-lockup.json'));
  assert.ok(related.extractRelatedVideos(lockup).length > 0);
});

test('mobile comments: continuation token found in the comments engagement panel', () => {
  const { call } = loadContent();
  const token = call('findCommentsContinuationToken', json('next-mweb.json'));
  assert.ok(token && token.length > 20);
  assert.strictEqual(call('findCommentsContinuationToken', { contents: {} }), null);
});

test('mobile comments: reloadContinuationItemsCommand + authorText threads parse; short ones are filtered', () => {
  const { call } = loadContent();
  const data = json('comments-mweb.json');
  const out = call('commentsFromResponse', data);
  assert.ok(Array.isArray(out));
  for (const c of out) assert.ok(c.author && c.text);
  const long = 'First. Second. Third. Fourth. Done.';
  const synthetic = { onResponseReceivedEndpoints: [{ reloadContinuationItemsCommand: { continuationItems: [
    { commentThreadRenderer: { comment: { commentRenderer: { authorText: { runs: [{ text: '@a' }] }, contentText: { runs: [{ text: long }] } } } } },
    { commentThreadRenderer: { comment: { commentRenderer: { authorText: { runs: [{ text: '@b' }] }, contentText: { runs: [{ text: 'nice' }] } } } } },
  ] } }] };
  assert.deepStrictEqual(plain(call('commentsFromResponse', synthetic)).map((c) => c.author), ['@a']);
});

test('desktop comment responses (appendContinuationItemsAction + authorName) still parse', () => {
  const { call } = loadContent();
  const long = 'First. Second. Third. Fourth. Done.';
  const data = { onResponseReceivedEndpoints: [{ appendContinuationItemsAction: { continuationItems: [
    { commentThreadRenderer: { comment: { commentRenderer: { authorName: { simpleText: 'Zed' }, contentText: { runs: [{ text: long }] } } } } },
  ] } }] };
  assert.deepStrictEqual(plain(call('commentsFromResponse', data)), [{ author: 'Zed', text: long, replies: [] }]);
});

test('mobile /player fixture feeds description extraction', () => {
  const { call } = loadContent();
  const pr = json('player-mweb.json');
  const d = call('getVideoDescription', pr);
  assert.strictEqual(typeof d, 'string');
  assert.ok(d.length > 0);
});

test('loadWatchData keeps inline data (object literal and mobile string form) when it matches the video', async () => {
  const pr = { videoDetails: { videoId: 'dQw4w9WgXcQ', title: 'T', author: 'A' } };
  const data = { currentVideoEndpoint: { watchEndpoint: { videoId: 'dQw4w9WgXcQ' } }, contents: {} };
  const hex = (o) => "'" + [...JSON.stringify(o)].map((c) => (/[A-Za-z0-9 ]/.test(c) ? c : '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0'))).join('') + "'";
  for (const scripts of [
    ['var ytInitialPlayerResponse = ' + JSON.stringify(pr) + ';', 'var ytInitialData = ' + JSON.stringify(data) + ';'],
    ['var ytInitialPlayerResponse = ' + hex(pr) + ';', 'var ytInitialData = ' + hex(data) + ';'],
  ]) {
    const { call } = loadContent(scripts);
    const out = await call('loadWatchData', 'dQw4w9WgXcQ');
    assert.strictEqual(out.playerResponse.videoDetails.title, 'T');
    assert.strictEqual(out.initialData.currentVideoEndpoint.watchEndpoint.videoId, 'dQw4w9WgXcQ');
  }
});
