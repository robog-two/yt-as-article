const test = require('node:test');
const assert = require('node:assert');
const T = require('../transcript.js');

const quiet = () => {
  const orig = { log: console.log, warn: console.warn };
  console.log = () => {};
  console.warn = () => {};
  return () => Object.assign(console, orig);
};

const track = (languageCode, extra = {}) => ({
  baseUrl: `https://www.youtube.com/api/timedtext?v=abc&lang=${languageCode}&sig=S&fmt=srv3${extra.kind ? '&kind=asr' : ''}`,
  languageCode,
  vssId: (extra.kind === 'asr' ? 'a.' : '.') + languageCode,
  name: { simpleText: languageCode },
  isTranslatable: false,
  ...extra,
});

const JSON3 = JSON.stringify({
  events: [
    { tStartMs: 0, dDurationMs: 1500, segs: [{ utf8: '[Music]' }] },
    { tStartMs: 1500, dDurationMs: 2500, segs: [{ utf8: 'It&#39;s a ' }, { utf8: 'dog &amp; cat', tOffsetMs: 400 }] },
    { tStartMs: 4000, dDurationMs: 100, segs: [{ utf8: '\n' }] },
    { tStartMs: 4100, dDurationMs: 2000, segs: [{ utf8: 'Second\nline' }] },
    { tStartMs: 6000 },
  ],
});

const SRV3 = `<?xml version="1.0" encoding="utf-8" ?><timedtext format="3"><body>
<p t="0" d="2000">&amp;#39;Hello&amp;#39; &lt;b&gt;world&lt;/b&gt; caf&eacute; &#x2014; ok</p>
<p t="2000" d="1500"><s>First </s><s t="300">half</s><br/><s> second</s></p>
<p t="4000" d="1000">[Applause]</p>
<p t="5000" d="1000">&#9834;</p>
</body></timedtext>`;

test('decodeEntities handles numeric, hex, named, double-encoded', () => {
  assert.strictEqual(T.decodeEntities('It&#39;s &quot;x&quot; &amp; &#x41; &hellip; &rsquo;'), 'It\'s "x" & A … ’');
  assert.strictEqual(T.decodeEntities('&amp;#39;hi&amp;#39;'), "'hi'");
  assert.strictEqual(T.decodeEntities('&unknown; &#99999999;'), '&unknown; &#99999999;');
});

test('parseJson3 decodes entities, drops cues and newline events, joins fragments', () => {
  const segs = T.parseTimedText(JSON3);
  assert.deepStrictEqual(segs.map((s) => s.text), ["It's a dog & cat", 'Second line']);
  assert.strictEqual(segs[0].offset, 1.5);
  assert.strictEqual(segs[0].duration, 2.5);
});

test('parseTimedText handles srv3 xml with entities and cues', () => {
  const segs = T.parseTimedText(SRV3);
  assert.deepStrictEqual(segs.map((s) => s.text), ["'Hello' <b>world</b> café — ok", 'First half second']);
  assert.strictEqual(segs[1].offset, 2);
});

test('parseTimedText handles legacy <text start dur> xml', () => {
  const segs = T.parseTimedText('<transcript><text start="1.5" dur="2">Hi &amp;amp; bye</text></transcript>');
  assert.deepStrictEqual(segs, [{ text: 'Hi & bye', offset: 1.5, duration: 2 }]);
});

test('ASR word fragments are joined without doubled spaces', () => {
  const body = JSON.stringify({ events: [
    { tStartMs: 0, dDurationMs: 3000, segs: [{ utf8: 'so' }, { utf8: ' today', tOffsetMs: 300 }, { utf8: ' we', tOffsetMs: 700 }, { utf8: ' ship', tOffsetMs: 900 }] },
    { tStartMs: 3000, dDurationMs: 1000, segs: [{ utf8: 'it' }, { utf8: ' now', tOffsetMs: 200 }] },
  ] });
  const segs = T.parseTimedText(body);
  assert.strictEqual(segs[0].text, 'so today we ship');
  assert.strictEqual(T.segmentsToText(segs), 'so today we ship it now');
});

test('rollup overlap: repeated prefix is removed and duration clamped', () => {
  const xml = '<body><p t="0" d="4000">hello there</p><p t="2000" d="3000">hello there my friend</p></body>';
  const segs = T.parseTimedText(xml);
  assert.deepStrictEqual(segs.map((s) => s.text), ['hello there', 'my friend']);
  assert.strictEqual(segs[0].duration, 2);
});

test('parseTimedText returns [] for empty / garbage bodies', () => {
  assert.deepStrictEqual(T.parseTimedText(''), []);
  assert.deepStrictEqual(T.parseTimedText('   '), []);
  assert.deepStrictEqual(T.parseTimedText('<html>nope</html>'), []);
  assert.deepStrictEqual(T.parseTimedText('{not json'), []);
});

test('extractJsonVar brace-counts through strings containing braces', () => {
  const html = '<script>var ytInitialPlayerResponse = {"a":"}{ \\" }","b":{"c":1}};var x=1;</script>';
  assert.deepStrictEqual(T.extractJsonVar(html, 'ytInitialPlayerResponse'), { a: '}{ " }', b: { c: 1 } });
  assert.strictEqual(T.extractJsonVar(html, 'ytInitialData'), null);
  assert.deepStrictEqual(T.extractJsonVar('window["ytInitialData"] = {"z":2};', 'ytInitialData'), { z: 2 });
});

test('segmentsToText collapses whitespace', () => {
  assert.strictEqual(T.segmentsToText([{ text: ' a  b ' }, { text: '' }, { text: 'c' }]), 'a b c');
});

test('buildTimedTextUrl swaps fmt, drops xosf, adds tlang', () => {
  const t = track('es', { baseUrl: '/api/timedtext?v=1&xosf=1&fmt=srv3&lang=es&sig=a%2Cb' });
  const u = T.buildTimedTextUrl(t, 'json3', 'en');
  assert.strictEqual(u, 'https://www.youtube.com/api/timedtext?v=1&lang=es&sig=a%2Cb&fmt=json3&tlang=en');
});

test('pickCaptionTrack: exact manual beats asr', () => {
  const tracks = [track('en', { kind: 'asr' }), track('en'), track('de')];
  assert.strictEqual(T.pickCaptionTrack(tracks, ['en-US', 'en']).track, tracks[1]);
});

test('pickCaptionTrack: regional variants and base matching', () => {
  const tracks = [track('en-GB'), track('fr')];
  assert.strictEqual(T.pickCaptionTrack(tracks, ['en-US']).track, tracks[0]);
  const t2 = [track('en'), track('en-US')];
  assert.strictEqual(T.pickCaptionTrack(t2, ['en-US']).track, t2[1]);
  assert.strictEqual(T.pickCaptionTrack(t2, ['en_us']).track, t2[1]);
});

test('pickCaptionTrack: manual in other region beats asr in exact region (same language)', () => {
  const tracks = [track('en-US', { kind: 'asr' }), track('en-GB')];
  assert.strictEqual(T.pickCaptionTrack(tracks, ['en-US']).track, tracks[1]);
});

test('pickCaptionTrack: asr in user language beats manual in other language', () => {
  const tracks = [track('de'), track('en', { kind: 'asr' })];
  assert.strictEqual(T.pickCaptionTrack(tracks, ['en']).track, tracks[1]);
});

test('pickCaptionTrack: user language order wins over manual/asr quality', () => {
  const tracks = [track('fr'), track('es', { kind: 'asr' })];
  assert.strictEqual(T.pickCaptionTrack(tracks, ['es', 'fr']).track, tracks[1]);
});

test('pickCaptionTrack: translatable original -> translateTo user language', () => {
  const tracks = [track('es', { kind: 'asr', isTranslatable: true })];
  const r = T.pickCaptionTrack(tracks, ['en-US', 'en'], { translationLanguages: [{ languageCode: 'en' }, { languageCode: 'fr' }] });
  assert.strictEqual(r.track, tracks[0]);
  assert.strictEqual(r.translateTo, 'en');
});

test('pickCaptionTrack: translation skipped if target not offered or not translatable', () => {
  const tracks = [track('es', { isTranslatable: true })];
  const big = 'fr de it pt ja ko ru ar hi nl sv'.split(' ').map((languageCode) => ({ languageCode }));
  assert.strictEqual(T.pickCaptionTrack(tracks, ['en'], { translationLanguages: big }).translateTo, undefined);
  assert.strictEqual(T.pickCaptionTrack(tracks, ['en'], { translationLanguages: [{ languageCode: 'es' }] }).translateTo, 'en');
  const nt = [track('es')];
  const r = T.pickCaptionTrack(nt, ['en']);
  assert.strictEqual(r.track, nt[0]);
  assert.strictEqual(r.translateTo, undefined);
});

test('pickCaptionTrack: no list -> base language translation, zh mapping', () => {
  const tracks = [track('ja', { isTranslatable: true })];
  assert.strictEqual(T.pickCaptionTrack(tracks, ['en-US']).translateTo, 'en');
  assert.strictEqual(T.pickCaptionTrack(tracks, ['zh-TW']).translateTo, 'zh-Hant');
});

test('pickCaptionTrack: original picked via defaultTrackIndex, isDefault, then asr', () => {
  const tracks = [track('de'), track('ja'), track('ko', { kind: 'asr' })];
  assert.strictEqual(T.pickCaptionTrack(tracks, ['en'], { defaultTrackIndex: 1, tracksForIndex: tracks }).track, tracks[1]);
  const withDef = [track('de'), track('ja', { isDefault: true })];
  assert.strictEqual(T.pickCaptionTrack(withDef, ['en']).track, withDef[1]);
  assert.strictEqual(T.pickCaptionTrack(tracks, ['en']).track, tracks[2]);
});

test('pickCaptionTrack: empty / url-less tracks -> null', () => {
  assert.strictEqual(T.pickCaptionTrack([], ['en']), null);
  assert.strictEqual(T.pickCaptionTrack(null, ['en']), null);
  assert.strictEqual(T.pickCaptionTrack([{ languageCode: 'en' }], ['en']), null);
});

const playerWith = (id, tracks, extra = {}) => ({
  videoDetails: { videoId: id },
  playabilityStatus: { status: 'OK' },
  captions: { playerCaptionsTracklistRenderer: { captionTracks: tracks, ...extra } },
});

function mockFetch(handler) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, init });
    const r = await handler(String(url), init);
    return { ok: r.status >= 200 && r.status < 300, status: r.status, url: r.url || url, text: async () => r.body ?? '' };
  };
  f.calls = calls;
  return f;
}

test('fetchTranscript: page track success (json3)', async () => {
  const restore = quiet();
  try {
    const tracks = [track('en')];
    const f = mockFetch(() => ({ status: 200, body: JSON3 }));
    const r = await T.fetchTranscript('abc', { languages: ['en-US'], playerResponse: playerWith('abc', tracks), fetchImpl: f, delayMs: 0 });
    assert.strictEqual(r.segments.length, 2);
    assert.strictEqual(r.language, 'en');
    assert.strictEqual(r.isAutoGenerated, false);
    assert.strictEqual(r.isTranslated, false);
    assert.match(r.source, /^page:json3/);
    assert.match(f.calls[0].url, /fmt=json3/);
    assert.strictEqual(f.calls.length, 1);
  } finally { restore(); }
});

test('fetchTranscript: empty body (PO token) falls back to innertube android', async () => {
  const restore = quiet();
  try {
    const pageTracks = [track('en', { baseUrl: 'https://www.youtube.com/api/timedtext?v=abc&lang=en&exp=xpe' })];
    const apiTracks = [track('en', { baseUrl: 'https://www.youtube.com/api/timedtext?v=abc&lang=en&c=ANDROID' })];
    const f = mockFetch((url, init) => {
      if (url.includes('/youtubei/v1/player')) {
        const body = JSON.parse(init.body);
        assert.strictEqual(body.context.client.clientName, 'ANDROID');
        assert.strictEqual(init.headers['X-YouTube-Client-Name'], '3');
        return { status: 200, body: JSON.stringify(playerWith('abc', apiTracks)) };
      }
      if (url.includes('exp=xpe')) return { status: 200, body: '' };
      return { status: 200, body: JSON3 };
    });
    const r = await T.fetchTranscript('abc', { languages: ['en'], playerResponse: playerWith('abc', pageTracks), fetchImpl: f, delayMs: 0 });
    assert.strictEqual(r.source, 'innertube:android:json3');
    assert.strictEqual(r.segments.length, 2);
    assert.strictEqual(f.calls.filter((c) => c.url.includes('exp=xpe')).length, 1);
  } finally { restore(); }
});

test('fetchTranscript: json3 unparsable -> srv3 fallback', async () => {
  const restore = quiet();
  try {
    const f = mockFetch((url) => ({ status: 200, body: url.includes('fmt=json3') ? 'garbage' : SRV3 }));
    const r = await T.fetchTranscript('abc', { playerResponse: playerWith('abc', [track('en')]), fetchImpl: f, delayMs: 0 });
    assert.match(r.source, /srv3$/);
    assert.strictEqual(r.segments.length, 2);
  } finally { restore(); }
});

test('fetchTranscript: translation requests tlang and flags isTranslated', async () => {
  const restore = quiet();
  try {
    const tracks = [track('es', { kind: 'asr', isTranslatable: true })];
    const f = mockFetch(() => ({ status: 200, body: JSON3 }));
    const r = await T.fetchTranscript('abc', {
      languages: ['en-US'],
      playerResponse: playerWith('abc', tracks, { translationLanguages: [{ languageCode: 'en' }] }),
      fetchImpl: f, delayMs: 0,
    });
    assert.strictEqual(r.isTranslated, true);
    assert.strictEqual(r.isAutoGenerated, true);
    assert.strictEqual(r.language, 'en');
    assert.match(f.calls[0].url, /tlang=en/);
  } finally { restore(); }
});

test('fetchTranscript: stale page player response (other video) is ignored', async () => {
  const restore = quiet();
  try {
    const f = mockFetch((url) => {
      if (url.includes('/watch?')) return { status: 200, body: '<html>no data</html>' };
      return { status: 200, body: '{}' };
    });
    const r = await T.fetchTranscript('abc', { playerResponse: playerWith('OTHER', [track('en')]), fetchImpl: f, delayMs: 0 });
    assert.strictEqual(r, null);
    assert.ok(!f.calls.some((c) => c.url.includes('lang=en')));
  } finally { restore(); }
});

test('fetchTranscript: get_transcript last resort', async () => {
  const restore = quiet();
  try {
    const initialData = { engagementPanels: [{ x: { content: { continuationItemRenderer: { continuationEndpoint: { getTranscriptEndpoint: { params: 'PARAMS' } } } } } }] };
    const f = mockFetch((url, init) => {
      if (url.includes('/youtubei/v1/get_transcript')) {
        assert.strictEqual(JSON.parse(init.body).params, 'PARAMS');
        return { status: 200, body: JSON.stringify({ actions: [{ updateEngagementPanelAction: { content: { transcriptSearchPanelRenderer: { body: { transcriptSegmentListRenderer: { initialSegments: [
          { transcriptSegmentRenderer: { startMs: '1000', endMs: '3000', snippet: { runs: [{ text: 'Hi &amp; bye' }] } } },
        ] } } } } } }] }) };
      }
      return { status: 200, body: JSON.stringify({ playabilityStatus: { status: 'UNPLAYABLE' } }) };
    });
    const pr = { videoDetails: { videoId: 'abc' }, playabilityStatus: { status: 'LOGIN_REQUIRED' } };
    const r = await T.fetchTranscript('abc', { playerResponse: pr, initialData, fetchImpl: f, delayMs: 0 });
    assert.strictEqual(r.source, 'get_transcript');
    assert.deepStrictEqual(r.segments, [{ text: 'Hi & bye', offset: 1, duration: 2 }]);
  } finally { restore(); }
});

test('fetchTranscript: 429 stops further attempts (bounded, no hammering)', async () => {
  const restore = quiet();
  try {
    const f = mockFetch(() => ({ status: 429, body: '' }));
    const r = await T.fetchTranscript('abc', { playerResponse: playerWith('abc', [track('en')]), fetchImpl: f, delayMs: 0 });
    assert.strictEqual(r, null);
    assert.ok(f.calls.length <= 2, 'calls: ' + f.calls.length);
  } finally { restore(); }
});

test('fetchTranscript: prefers pageContextFetch when supplied', async () => {
  const restore = quiet();
  try {
    const f = mockFetch(() => { throw new Error('should not be used'); });
    const pf = async () => ({ ok: true, status: 200, text: JSON3 });
    const r = await T.fetchTranscript('abc', { playerResponse: playerWith('abc', [track('en')]), fetchImpl: f, pageContextFetch: pf, delayMs: 0 });
    assert.strictEqual(r.segments.length, 2);
  } finally { restore(); }
});

const WATCH_HTML = (pr, data) => `<html><head><title>X - YouTube</title></head><body><script>var ytInitialPlayerResponse = ${JSON.stringify(pr)};</script><script>var ytInitialData = ${JSON.stringify(data)};</script><script>ytcfg.set({"INNERTUBE_API_KEY":"KEY123","VISITOR_DATA":"VD1"});</script></body></html>`;
const VID = 'AAAAAAAAAAA';

test('fetchVideoPage: parses metadata, related (compactVideoRenderer + lockupViewModel)', async () => {
  const restore = quiet();
  try {
    const pr = {
      playabilityStatus: { status: 'OK' },
      videoDetails: { videoId: VID, title: 'My Title', author: 'Chan', channelId: 'UC1', shortDescription: 'desc', lengthSeconds: '61', viewCount: '1234' },
      microformat: { playerMicroformatRenderer: { publishDate: '2024-05-01' } },
    };
    const data = { contents: { twoColumnWatchNextResults: { secondaryResults: { secondaryResults: { results: [
      { compactVideoRenderer: { videoId: 'BBBBBBBBBBB' } },
      { lockupViewModel: { contentId: 'CCCCCCCCCCC', contentType: 'LOCKUP_CONTENT_TYPE_VIDEO' } },
      { itemSectionRenderer: { contents: [{ compactVideoRenderer: { videoId: 'DDDDDDDDDDD' } }] } },
      { compactVideoRenderer: { videoId: 'BBBBBBBBBBB' } },
      { compactVideoRenderer: { videoId: VID } },
    ] } } } } };
    const f = mockFetch(() => ({ status: 200, body: WATCH_HTML(pr, data) }));
    const page = await T.fetchVideoPage(VID, f);
    assert.ok(page);
    assert.strictEqual(page.apiKey, 'KEY123');
    assert.strictEqual(page.metadata.title, 'My Title');
    assert.strictEqual(page.metadata.viewCount, 1234);
    assert.strictEqual(page.metadata.lengthSeconds, 61);
    assert.strictEqual(page.metadata.publishDate, '2024-05-01');
    assert.deepStrictEqual(page.metadata.relatedVideoIds, ['BBBBBBBBBBB', 'CCCCCCCCCCC', 'DDDDDDDDDDD']);
    assert.strictEqual(T.lastPageError, null);
    assert.match(f.calls[0].url, /watch\?v=AAAAAAAAAAA&hl=/);
    assert.strictEqual(f.calls[0].init.credentials, 'include');
  } finally { restore(); }
});

test('fetchVideoPage: title falls back to <title> when player response lacks it', async () => {
  const restore = quiet();
  try {
    const pr = { playabilityStatus: { status: 'OK' }, videoDetails: { videoId: VID } };
    const f = mockFetch(() => ({ status: 200, body: WATCH_HTML(pr, {}) }));
    const page = await T.fetchVideoPage(VID, f);
    assert.strictEqual(page.metadata.title, 'X');
  } finally { restore(); }
});

test('fetchVideoPage lastPageError: blocked (consent, captcha, 429, bot check)', async () => {
  const restore = quiet();
  try {
    const consent = '<form action="https://consent.youtube.com/s" method="POST"></form>';
    assert.strictEqual(await T.fetchVideoPage(VID, mockFetch(() => ({ status: 200, body: consent }))), null);
    assert.deepStrictEqual(T.lastPageError, { videoId: VID, reason: 'blocked' });
    T.lastPageError = null;
    await T.fetchVideoPage(VID, mockFetch(() => ({ status: 200, body: 'Our systems have detected unusual traffic from your computer network' })));
    assert.strictEqual(T.lastPageError.reason, 'blocked');
    T.lastPageError = null;
    await T.fetchVideoPage(VID, mockFetch(() => ({ status: 429, body: '' })));
    assert.strictEqual(T.lastPageError.reason, 'blocked');
    T.lastPageError = null;
    await T.fetchVideoPage(VID, mockFetch(() => ({ status: 200, body: 'x', url: 'https://www.google.com/sorry/index?continue=...' })));
    assert.strictEqual(T.lastPageError.reason, 'blocked');
    const pr = { playabilityStatus: { status: 'LOGIN_REQUIRED', reason: "Sign in to confirm you’re not a bot" }, videoDetails: { videoId: VID } };
    await T.fetchVideoPage(VID, mockFetch(() => ({ status: 200, body: WATCH_HTML(pr, {}) })));
    assert.strictEqual(T.lastPageError.reason, 'blocked');
  } finally { restore(); }
});

test('fetchVideoPage lastPageError: unavailable (private/deleted)', async () => {
  const restore = quiet();
  try {
    const pr = { playabilityStatus: { status: 'ERROR', reason: 'Video unavailable' }, videoDetails: { videoId: VID } };
    assert.strictEqual(await T.fetchVideoPage(VID, mockFetch(() => ({ status: 200, body: WATCH_HTML(pr, {}) }))), null);
    assert.deepStrictEqual(T.lastPageError, { videoId: VID, reason: 'unavailable' });
    T.lastPageError = null;
    await T.fetchVideoPage(VID, mockFetch(() => ({ status: 404, body: '' })));
    assert.strictEqual(T.lastPageError.reason, 'unavailable');
  } finally { restore(); }
});

test('fetchVideoPage lastPageError: network', async () => {
  const restore = quiet();
  try {
    assert.strictEqual(await T.fetchVideoPage(VID, async () => { throw new TypeError('fetch failed'); }), null);
    assert.deepStrictEqual(T.lastPageError, { videoId: VID, reason: 'network' });
    T.lastPageError = null;
    await T.fetchVideoPage(VID, mockFetch(() => ({ status: 500, body: '' })));
    assert.strictEqual(T.lastPageError.reason, 'network');
  } finally { restore(); }
});

test('detectBlockedPage', () => {
  assert.strictEqual(T.detectBlockedPage('<form action="https://consent.youtube.com/s">', ''), 'consent');
  assert.strictEqual(T.detectBlockedPage('hi', 'https://consent.youtube.com/m?continue=x'), 'consent');
  assert.strictEqual(T.detectBlockedPage('<div class="g-recaptcha">', ''), 'captcha');
  assert.strictEqual(T.detectBlockedPage('<html>ok</html>', 'https://www.youtube.com/watch'), null);
});

test('fetchTranscript: failed translation falls back to untranslated original', async () => {
  const restore = quiet();
  try {
    const tracks = [track('es', { isTranslatable: true })];
    const f = mockFetch((url) => (url.includes('tlang=') ? { status: 200, body: '' } : { status: 200, body: JSON3 }));
    const r = await T.fetchTranscript('abc', { languages: ['en'], playerResponse: playerWith('abc', tracks), fetchImpl: f, delayMs: 0 });
    assert.strictEqual(r.isTranslated, false);
    assert.strictEqual(r.language, 'es');
  } finally { restore(); }
});
