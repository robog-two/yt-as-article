const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

globalThis.YTA = globalThis.YTA || {};
try {
  require('../classifier.js');
} catch (e) {
  // classifier may be absent; rankFallback must degrade
}
const related = require('../related.js');

const lockup = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'related-lockup.json'), 'utf8'));

const compact = {
  contents: {
    twoColumnWatchNextResults: {
      secondaryResults: {
        secondaryResults: {
          results: [
            {
              compactAutoplayRenderer: {
                contents: [
                  {
                    compactVideoRenderer: {
                      videoId: 'aaaaaaaaaaa',
                      title: { simpleText: 'How Sourdough Starters Work' },
                      longBylineText: { runs: [{ text: 'Bread Lab' }] },
                      publishedTimeText: { simpleText: '2 years ago' },
                    },
                  },
                ],
              },
            },
            {
              compactVideoRenderer: {
                videoId: 'bbbbbbbbbbb',
                title: { runs: [{ text: 'Fermentation ' }, { text: 'Basics' }] },
                shortBylineText: { runs: [{ text: 'Kitchen Science' }] },
              },
            },
            { compactVideoRenderer: { videoId: 'aaaaaaaaaaa', title: { simpleText: 'dup' } } },
            { compactPlaylistRenderer: { playlistId: 'PL1' } },
            { continuationItemRenderer: {} },
          ],
        },
      },
    },
  },
};

test('extracts lockupViewModel videos from real-shape data, skipping playlists', () => {
  const out = related.extractRelatedVideos(lockup);
  assert.deepStrictEqual(
    out.map((v) => v.videoId),
    ['zpzdgmqIHOQ', 'LjmOX9jGoR4', 'xl2ezRtFV5Q', 'btPJPFnesV4']
  );
  assert.strictEqual(out[0].channel, 'Madonna');
  assert.strictEqual(out[0].title, 'Madonna - La Isla Bonita (Official Video)');
  assert.strictEqual(out[1].publishedText, '7mo ago');
});

test('extracts compactVideoRenderer (incl. autoplay wrapper), dedupes', () => {
  const out = related.extractRelatedVideos(compact);
  assert.deepStrictEqual(out.map((v) => v.videoId), ['aaaaaaaaaaa', 'bbbbbbbbbbb']);
  assert.strictEqual(out[0].channel, 'Bread Lab');
  assert.strictEqual(out[1].title, 'Fermentation Basics');
  assert.strictEqual(out[1].channel, 'Kitchen Science');
});

test('extractRelatedVideos tolerates junk', () => {
  assert.deepStrictEqual(related.extractRelatedVideos(null), []);
  assert.deepStrictEqual(related.extractRelatedVideos({}), []);
});

test('rankFallback excludes current, respects limit, prefers channel diversity', () => {
  const current = {
    videoId: 'cur00000000',
    title: 'Baking sourdough bread at home',
    channel: 'Bread Lab',
    transcriptText: 'flour water yeast dough bread baking oven crust starter ferment',
  };
  const rel = [
    { videoId: 'cur00000000', title: 'Baking sourdough bread at home', channel: 'Bread Lab' },
    { videoId: 'aaaaaaaaaaa', title: 'Sourdough starter bread dough', channel: 'Bread Lab' },
    { videoId: 'bbbbbbbbbbb', title: 'Bread dough fermentation baking', channel: 'Kitchen Science' },
    { videoId: 'ccccccccccc', title: 'Madonna greatest hits', channel: 'Madonna' },
    { videoId: 'ddddddddddd', title: 'Crust and oven bread baking tips', channel: 'Kitchen Science' },
  ];
  const out = related.rankFallback(current, rel, 3);
  assert.strictEqual(out.length, 3);
  assert.ok(!out.some((o) => o.videoId === 'cur00000000'));
  assert.strictEqual(new Set(out.map((o) => o.videoId)).size, 3);
  assert.strictEqual(out[0].videoId === 'ccccccccccc', false);
  for (const o of out) assert.ok('categoryLabel' in o && o.channel);
});

test('rankFallback with fewer candidates than limit and empty input', () => {
  assert.deepStrictEqual(related.rankFallback({ videoId: 'x' }, [], 3), []);
  const out = related.rankFallback({ videoId: 'x', title: 'T' }, [{ videoId: 'y', title: 'Y', channel: 'C' }], 3);
  assert.strictEqual(out.length, 1);
});

test('rankFallback degrades without classifier', () => {
  const saved = globalThis.YTA.classifier;
  delete globalThis.YTA.classifier;
  try {
    const out = related.rankFallback(
      { videoId: 'x', title: 'T', channel: 'A' },
      [
        { videoId: 'y', title: 'Y', channel: 'A' },
        { videoId: 'z', title: 'Z', channel: 'B' },
      ],
      2
    );
    assert.deepStrictEqual(out.map((o) => o.videoId), ['z', 'y']);
  } finally {
    globalThis.YTA.classifier = saved;
  }
});
