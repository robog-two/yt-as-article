const test = require('node:test');
const assert = require('node:assert');
const feed = require('../feed.js');

const H = 3600000;
const D = 24 * H;

function vid(id, channel, ageMs, extra = {}) {
  return { videoId: id, title: 'T ' + id, channel, channelId: channel, ageMs, viewCount: 1000, ...extra };
}

test('parseRelativeTime handles long, short and prefixed forms', () => {
  assert.strictEqual(feed.parseRelativeTime('3 days ago'), 3 * D);
  assert.strictEqual(feed.parseRelativeTime('1 week ago'), 7 * D);
  assert.strictEqual(feed.parseRelativeTime('Streamed 2 hours ago'), 2 * H);
  assert.strictEqual(feed.parseRelativeTime('Premiered 5 minutes ago'), 5 * 60000);
  assert.strictEqual(feed.parseRelativeTime('3d ago'), 3 * D);
  assert.strictEqual(feed.parseRelativeTime('2w ago'), 14 * D);
  assert.strictEqual(feed.parseRelativeTime('2mo ago'), 60 * D);
  assert.strictEqual(feed.parseRelativeTime('5m ago'), 5 * 60000);
  assert.strictEqual(feed.parseRelativeTime('1 year ago'), 365 * D);
  assert.strictEqual(feed.parseRelativeTime('yesterday'), D);
  assert.strictEqual(feed.parseRelativeTime('gibberish'), null);
  assert.strictEqual(feed.parseRelativeTime(''), null);
});

test('parseViewCount and parseDuration', () => {
  assert.strictEqual(feed.parseViewCount('1.2M views'), 1200000);
  assert.strictEqual(feed.parseViewCount('12,345 views'), 12345);
  assert.strictEqual(feed.parseViewCount('971 thousand views'), 971000);
  assert.strictEqual(feed.parseViewCount('No views'), 0);
  assert.strictEqual(feed.parseViewCount('hello'), null);
  assert.strictEqual(feed.parseDuration('1:02:47'), 3767);
  assert.strictEqual(feed.parseDuration('12:34'), 754);
  assert.strictEqual(feed.parseDuration('LIVE'), null);
});

test('extractVideos reads lockupViewModel and videoRenderer, skips shorts/live, finds token', () => {
  const lockup = (id, type, rows, badge) => ({
    richItemRenderer: { content: { lockupViewModel: {
      contentId: id, contentType: type,
      contentImage: { thumbnailViewModel: { image: { sources: [{ url: 'u1', width: 100 }, { url: 'u2', width: 400 }] },
        overlays: [{ thumbnailBottomOverlayViewModel: { badges: [{ thumbnailBadgeViewModel: { text: badge } }] } }] } },
      metadata: { lockupMetadataViewModel: { title: { content: 'Title ' + id },
        metadata: { contentMetadataViewModel: { metadataRows: rows } } } },
    } } },
  });
  const rows = [
    { metadataParts: [{ text: { content: 'Chan A' } }] },
    { metadataParts: [{ text: { content: '1.2M views' } }, { text: { content: '3 days ago' } }] },
  ];
  const data = { contents: { twoColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { selected: true, content: { richGridRenderer: { contents: [
    lockup('a1', 'LOCKUP_CONTENT_TYPE_VIDEO', rows, '12:34'),
    lockup('s1', 'LOCKUP_CONTENT_TYPE_SHORTS', rows, ''),
    lockup('l1', 'LOCKUP_CONTENT_TYPE_VIDEO', rows, 'LIVE'),
    lockup('bare', 'LOCKUP_CONTENT_TYPE_VIDEO', [{ metadataParts: [
      { text: { content: '971K' }, accessibilityLabel: '971 thousand views' },
      { text: { content: '3d ago' }, accessibilityLabel: '3 days ago' }] }], '1:00'),
    { richItemRenderer: { content: { videoRenderer: {
      videoId: 'v1', title: { runs: [{ text: 'Old shape' }] },
      shortBylineText: { runs: [{ text: 'Chan B', navigationEndpoint: { browseEndpoint: { browseId: 'UCb' } } }] },
      publishedTimeText: { simpleText: 'Streamed 2 hours ago' }, viewCountText: { simpleText: '5,000 views' },
      lengthText: { simpleText: '10:00' }, descriptionSnippet: { runs: [{ text: 'A snippet.' }] },
      thumbnail: { thumbnails: [{ url: 't', width: 10 }] },
    } } } },
    { richItemRenderer: { content: { videoRenderer: {
      videoId: 'v2', title: { simpleText: 'Upcoming' }, upcomingEventData: {},
    } } } },
    { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'TOK' } } } },
  ] } } } }] } } };
  const { videos, token } = feed.extractVideos(data);
  assert.deepStrictEqual(videos.map(v => v.videoId), ['a1', 'bare', 'v1']);
  assert.strictEqual(token, 'TOK');
  const a = videos[0];
  assert.strictEqual(a.channel, 'Chan A');
  assert.strictEqual(a.viewCount, 1200000);
  assert.strictEqual(a.ageMs, 3 * D);
  assert.strictEqual(a.duration, 754);
  assert.strictEqual(a.thumbnail, 'u2');
  assert.strictEqual(videos[1].viewCount, 971000);
  assert.strictEqual(videos[1].ageMs, 3 * D);
  const v1 = videos[2];
  assert.strictEqual(v1.channelId, 'UCb');
  assert.strictEqual(v1.description, 'A snippet.');
  assert.strictEqual(v1.ageMs, 2 * H);
});

function makeFeed() {
  const vids = [];
  for (let i = 0; i < 12; i++) vids.push(vid('big' + i, 'Big', i * 10 * H, { viewCount: 1e6 }));
  for (const c of ['A', 'B', 'C', 'D', 'E', 'F', 'G']) {
    vids.push(vid(c + '1', c, 2 * D));
    vids.push(vid(c + '2', c, 4 * D));
  }
  return vids;
}

test('selectFairly: prolific channel cannot dominate', () => {
  const out = feed.selectFairly(makeFeed(), { limit: 16 });
  const counts = {};
  out.forEach(v => { counts[v.channel] = (counts[v.channel] || 0) + 1; });
  assert.strictEqual(Object.keys(counts).length, 8);
  assert.ok(counts.Big <= 2, 'Big had ' + counts.Big);
});

test('selectFairly: nobody gets a 2nd story before everyone has one', () => {
  const out = feed.selectFairly(makeFeed(), { limit: 30 });
  const seen = new Set();
  let firstRepeat = -1;
  out.forEach((v, i) => {
    if (seen.has(v.channel) && firstRepeat < 0) firstRepeat = i;
    seen.add(v.channel);
  });
  assert.ok(firstRepeat >= 8, 'first repeat at ' + firstRepeat);
  const big = out.filter(v => v.channel === 'Big').length;
  assert.ok(big <= 4);
});

test('selectFairly: drops items older than 7 days, keeps unknown dates', () => {
  const out = feed.selectFairly([vid('old', 'X', 8 * D), vid('new', 'X', D), vid('unk', 'Y', null)]);
  assert.deepStrictEqual(out.map(v => v.videoId).sort(), ['new', 'unk']);
});

test('ranking is relative to channel own median views', () => {
  const scored = feed.scoreWithinChannels([
    vid('s1', 'Small', D, { viewCount: 100 }), vid('s2', 'Small', D, { viewCount: 10 }), vid('s3', 'Small', D, { viewCount: 10 }),
    vid('b1', 'Big', D, { viewCount: 1e7 }), vid('b2', 'Big', D, { viewCount: 1e7 }), vid('b3', 'Big', D, { viewCount: 1e7 }),
  ]);
  const s = Object.fromEntries(scored.map(v => [v.videoId, v.score]));
  assert.ok(s.s1 > s.b1);
});

test('groupIntoSections orders by size and merges singletons into brief', () => {
  const mk = (id, ch, cat) => vid(id, ch, D, { category: cat, categoryLabel: cat.toUpperCase(), score: 0.5 });
  const { sections, brief } = feed.groupIntoSections([
    mk('1', 'a', 'sci'), mk('2', 'b', 'sci'), mk('3', 'c', 'sci'),
    mk('4', 'a', 'fin'), mk('5', 'b', 'fin'),
    mk('6', 'c', 'art'), mk('7', 'd', 'food'),
  ]);
  assert.deepStrictEqual(sections.map(s => s.id), ['sci', 'fin']);
  assert.deepStrictEqual(brief.map(v => v.videoId).sort(), ['6', '7']);
});

test('composePage works without classifier/store and lead differs from side', () => {
  const page = feed.composePage(makeFeed(), {});
  assert.ok(page.lead);
  assert.ok(!page.side.includes(page.lead));
  assert.ok(page.side.length <= 4);
  assert.strictEqual(page.channels, 8);
});

test('composePage uses cached record category and snippet', () => {
  const page = feed.composePage([vid('x', 'A', D)], { x: { category: 'science', categoryLabel: 'Science', snippet: 'Cached.' } });
  assert.strictEqual(page.lead.categoryLabel, 'Science');
  assert.strictEqual(page.lead.snippet, 'Cached.');
});
