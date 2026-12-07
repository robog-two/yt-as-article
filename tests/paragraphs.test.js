const test = require('node:test');
const assert = require('node:assert');
const P = require('../paragraphs.js');

const TOPICS = [
  ['The telescope mirror collects faint starlight and the astronomer calibrates the telescope mirror carefully',
    'Starlight from distant galaxies bends through the mirror and the sensor records every photon',
    'Calibrating the sensor removes noise so the astronomer can measure galaxies precisely'],
  ['The bakery oven needs flour and butter, and the baker folds the dough with butter and flour',
    'Dough rises slowly in the warm oven while the baker prepares more butter and sugar',
    'Sugar and flour combine so the baker can shape each loaf before the oven heats'],
  ['The river flooded the valley after the storm and the farmers moved their cattle uphill',
    'Cattle grazing uphill avoided the flood while the river carried storm water through the valley',
    'After the storm the farmers repaired the fences and the valley slowly recovered from the flood']
];

function makeSegments(sentences, { gap = 0.1, wps = 3, punctuate = true, chunk = 7 } = {}) {
  const segs = [];
  let t = 0;
  for (const s of sentences) {
    const text = punctuate ? s + '.' : s.toLowerCase();
    const w = text.split(' ');
    for (let i = 0; i < w.length; i += chunk) {
      const piece = w.slice(i, i + chunk).join(' ');
      const d = piece.split(' ').length / wps;
      segs.push({ text: piece, offset: t, duration: d });
      t += d + (i + chunk >= w.length ? gap : 0.02);
    }
  }
  return segs;
}

const topicSentences = () => TOPICS.flatMap((group) => group.flatMap((s) => [s, s + ' again', s.replace('the', 'a')]));
const wc = (p) => p.split(/\s+/).length;
const flat = (sections) => sections.flatMap((s) => s.paragraphs);

test('splitSentences handles abbreviations, decimals, ellipses and quotes', () => {
  assert.deepStrictEqual(P.splitSentences('Dr. Smith met Mr. Jones in the U.S. last week. They talked.'),
    ['Dr. Smith met Mr. Jones in the U.S. last week.', 'They talked.']);
  assert.deepStrictEqual(P.splitSentences('It costs 3.5 dollars, e.g. a coffee. Really? Yes!'),
    ['It costs 3.5 dollars, e.g. a coffee.', 'Really?', 'Yes!']);
  assert.deepStrictEqual(P.splitSentences('Well... maybe not. He said "stop." Then left.'),
    ['Well... maybe not.', 'He said "stop."', 'Then left.']);
  assert.deepStrictEqual(P.splitSentences('Wait... and then it ended. OK.'), ['Wait... and then it ended.', 'OK.']);
  assert.deepStrictEqual(P.splitSentences('J. K. Rowling wrote it. Fine.'), ['J. K. Rowling wrote it.', 'Fine.']);
});

test('isUnpunctuated distinguishes ASR text from prose', () => {
  assert.strictEqual(P.isUnpunctuated('so today we are going to talk about the thing and then we move on to the next one ' .repeat(10)), true);
  assert.strictEqual(P.isUnpunctuated('This is prose. It has sentences. They end properly. Really! Yes. ' .repeat(10)), false);
  assert.strictEqual(P.isUnpunctuated('Dr. Mr. Mrs. Prof. St. vs. a b c d e f g h i j k l m n o p q r s t u v'), true);
});

test('depthScores peaks at a topic change', () => {
  const lists = [];
  for (let i = 0; i < 6; i++) lists.push(['telescope', 'mirror', 'galaxi', 'sensor']);
  for (let i = 0; i < 6; i++) lists.push(['bread', 'flour', 'butter', 'oven']);
  const depth = P.depthScores(lists, { k: 4 });
  assert.strictEqual(depth.length, lists.length + 1);
  const max = Math.max(...depth);
  assert.strictEqual(depth.indexOf(max), 6);
  assert.ok(max > 0.5);
});

test('chooseBoundaries is globally balanced and respects the hard max', () => {
  const counts = new Array(40).fill(25);
  const scores = new Array(41).fill(0.5);
  const cuts = P.chooseBoundaries(counts, scores);
  let prev = 0;
  for (const c of [...cuts, 40]) {
    assert.ok((c - prev) * 25 <= P.DEFAULTS.hardMax);
    assert.ok((c - prev) * 25 >= 50);
    prev = c;
  }
  const strong = new Array(41).fill(0);
  strong[7] = 3;
  assert.ok(P.chooseBoundaries(counts, strong).includes(7));
});

test('punctuated input: no mid-sentence splits, sizes in range', () => {
  const sentences = topicSentences();
  const out = P.segment(makeSegments(sentences));
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].type, 'intro');
  const paras = flat(out);
  assert.ok(paras.length >= 2);
  for (const p of paras) assert.match(p, /[.!?]$/);
  assert.strictEqual(paras.join(' '), sentences.map((s) => s + '.').join(' '));
  for (const p of paras.slice(0, -1)) assert.ok(wc(p) >= 20 && wc(p) <= P.DEFAULTS.hardMax, String(wc(p)));
});

test('breaks follow topic changes in punctuated text', () => {
  const sentences = TOPICS.flatMap((g) => g.flatMap((s) => [s, s + ' again']));
  const out = flat(P.segment(makeSegments(sentences, { gap: 0.6 })));
  assert.ok(out.length >= 3);
  assert.ok(out.some((p) => p.startsWith('The bakery')) && out.some((p) => p.startsWith('The river')), out.map((p) => p.slice(0, 12)).join('|'));
  for (const p of out) {
    const topics = [/astronomer|telescope/, /baker/, /farmers|river/].filter((re) => re.test(p)).length;
    assert.strictEqual(topics, 1, p);
  }
});

test('unpunctuated input gains capitals and periods and never ends a paragraph mid-sentence', () => {
  const out = flat(P.segment(makeSegments(topicSentences(), { punctuate: false, gap: 0.9 })));
  assert.ok(out.length >= 2);
  for (const p of out) {
    assert.match(p, /^[A-Z]/);
    assert.match(p, /[.?]$/);
    assert.ok(wc(p) <= P.DEFAULTS.hardMax);
  }
  assert.ok(out.join(' ').includes('. '));
});

test('unpunctuated text uses adaptive pauses, not a fixed 1.5s threshold', () => {
  const words = 'we walk along the quiet river bank and watch small boats drift past slowly'.split(' ');
  const segs = [];
  let t = 0;
  for (let i = 0; i < 40; i++) {
    segs.push({ text: words.slice(0, 7).join(' '), offset: t, duration: 2 });
    t += 2 + (i % 2 === 0 ? 0.6 : 0.05);
  }
  const out = flat(P.segment(segs));
  const sentences = out.join(' ').split('. ').length;
  assert.ok(sentences > 20, 'sentence count ' + sentences);
});

test('max length guarantee on a long unbroken monologue', () => {
  const segs = [];
  const word = 'alpha beta gamma delta epsilon zeta theta iota kappa lambda'.split(' ');
  for (let i = 0; i < 400; i++) segs.push({ text: word.slice(0, 5 + (i % 5)).join(' '), offset: i * 2, duration: 2 });
  const out = flat(P.segment(segs));
  assert.ok(out.length > 10);
  for (const p of out) assert.ok(wc(p) <= P.DEFAULTS.hardMax);
});

test('very long punctuated sentence lists never exceed hard max', () => {
  const s = [];
  for (let i = 0; i < 300; i++) s.push('Sentence number ' + i + ' talks about telescopes and mirrors and light');
  for (const p of flat(P.segment(makeSegments(s)))) assert.ok(wc(p) <= P.DEFAULTS.hardMax);
});

test('chapters: forced section starts, no lost text, carried sentence stays whole', () => {
  const sentences = topicSentences();
  const segs = makeSegments(sentences);
  const chapterTime = segs[Math.floor(segs.length / 2)].offset + 0.01;
  const chapters = [{ title: 'Middle', timeInSeconds: chapterTime }, { title: 'End', timeInSeconds: segs[segs.length - 4].offset }];
  const out = P.segment(segs, { chapters });
  assert.deepStrictEqual(out.map((s) => s.type), ['intro', 'section', 'section']);
  assert.strictEqual(out[1].title, 'Middle');
  assert.strictEqual(out[1].timeInSeconds, chapterTime);
  assert.strictEqual(out[2].title, 'End');
  const joined = flat(out).join(' ');
  assert.strictEqual(joined, sentences.map((s) => s + '.').join(' '));
  for (const p of flat(out)) assert.match(p, /[.!?]$/);
});

test('chapter at the very first segment yields no intro; chapters in unpunctuated text split cleanly', () => {
  const segs = makeSegments(topicSentences(), { punctuate: false });
  const out = P.segment(segs, { chapters: [{ title: 'Start', timeInSeconds: 0 }, { title: 'Later', timeInSeconds: segs[20].offset }] });
  assert.strictEqual(out[0].type, 'section');
  assert.strictEqual(out[0].title, 'Start');
  assert.strictEqual(out.length, 2);
  for (const p of flat(out)) assert.match(p, /[.?]$/);
});

test('speaker-change cues start new paragraphs and are stripped', () => {
  const sentences = topicSentences().slice(0, 12);
  const segs = makeSegments(sentences);
  segs[Math.floor(segs.length / 2)].text = '>> ' + segs[Math.floor(segs.length / 2)].text;
  const out = flat(P.segment(segs));
  assert.ok(!out.join(' ').includes('>>'));
});

test('sound annotations are dropped', () => {
  const segs = [{ text: '[Music]', offset: 0, duration: 2 }, ...makeSegments(TOPICS[0]).map((s) => ({ ...s, offset: s.offset + 2 }))];
  const out = flat(P.segment(segs)).join(' ');
  assert.ok(!out.includes('[Music]'));
});

test('deterministic', () => {
  const segs = makeSegments(topicSentences(), { punctuate: false });
  assert.deepStrictEqual(P.segment(segs), P.segment(segs));
});

test('edge cases return empty or single paragraph', () => {
  assert.deepStrictEqual(P.segment([]), []);
  assert.deepStrictEqual(P.segment([{ text: '', offset: 0, duration: 1 }]), []);
  const one = P.segment([{ text: 'Hello there.', offset: 0, duration: 1 }]);
  assert.deepStrictEqual(one, [{ type: 'intro', paragraphs: ['Hello there.'] }]);
});

test('3 hour transcript is fast', () => {
  const sentences = [];
  for (let i = 0; i < 2500; i++) sentences.push(TOPICS[i % 3][i % 3] + ' number ' + i);
  const segs = makeSegments(sentences);
  P.segment(segs);
  const t0 = process.hrtime.bigint();
  const out = P.segment(segs);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(flat(out).length > 50);
  assert.ok(ms < 100, ms + 'ms');
});
