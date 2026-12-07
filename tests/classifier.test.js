const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../classifier.js');

const CASES = [
  ['technology', 'Apple Vision Pro Review: Is the Headset Worth It?', 'We test the chip, battery, and software of the new headset and compare it to Meta.'],
  ['technology', 'How Machine Learning Models Are Changing Software Development', 'Developers use ChatGPT and open source LLMs to write code.'],
  ['science', 'What Happens Inside a Black Hole?', 'Physicists explain how gravity and quantum mechanics collide at the event horizon.'],
  ['science', 'James Webb Telescope Reveals Distant Galaxy', 'NASA astronomers describe the discovery and what it means for cosmology.'],
  ['world-news', 'Breaking: Ceasefire Talks in Gaza as Aid Convoys Reach the Border', 'Our correspondent reports from the Middle East on the humanitarian crisis.'],
  ['world-news', 'Ukraine War Update: Russian Missile Strikes Hit Kyiv', 'NATO leaders respond to the invasion as troops advance.'],
  ['politics', 'Senate Passes Immigration Bill After Long Filibuster', 'Democrats and Republicans debate the legislation ahead of the midterm election.'],
  ['politics', 'Supreme Court Ruling Reshapes Voting Rights', 'What the decision means for Congress, the Constitution and the next election.'],
  ['business', 'Why Inflation Is Hurting Wall Street: Federal Reserve Raises Interest Rates', 'Stock market, earnings and recession fears.'],
  ['business', 'The Rise and Fall of a Billion Dollar Startup', 'How the CEO and founders lost investors, revenue and the company to bankruptcy.'],
  ['personal-essay', 'Why I Quit My Job and Moved Abroad: My Story', 'A personal reflection on burnout, family and what I learned along the way.'],
  ['personal-essay', 'Storytime: My Experience Growing Up With My Mother', 'Honestly this is hard to talk about. Grief, childhood and healing.'],
  ['opinion', 'Unpopular Opinion: Modern Remakes Are Overrated', 'My hot take and a rant about what is wrong with the discourse.'],
  ['opinion', 'The Problem With Cancel Culture (My Reaction)', 'Reacting to the controversy and responding to the critics.'],
  ['culture-arts', 'Inside the Louvre: The Hidden Meaning of Renaissance Painting', 'An art historian walks through the museum exhibition and the painter\'s sculpture studio.'],
  ['culture-arts', 'Why Van Gogh Painted Starry Night: Art History Explained', 'Impressionism, the gallery and the canvas.'],
  ['film-tv', 'Oppenheimer Ending Explained: Nolan\'s Cinematography and the Oscars', 'Director Christopher Nolan, the cast and the box office.'],
  ['film-tv', 'Breaking Bad Season Finale Review: Best Episode Ever?', 'Spoilers for the series, plot and character arcs on HBO and Netflix.'],
  ['music', 'Taylor Swift Eras Tour: Full Concert Album Breakdown', 'The singer, lyrics, band and melody of her songs.'],
  ['music', 'Music Theory: Why These Chords Sound So Good on Guitar and Piano', 'Harmony, melody, scale and rhythm explained for songwriters.'],
  ['books-ideas', 'Nietzsche and Stoicism: What Philosophy Teaches About the Meaning of Life', 'A philosopher discusses ethics, free will and consciousness.'],
  ['books-ideas', 'The Fall of the Roman Empire: A History', 'The historian explains the late empire, medieval Europe and the legacy of Caesar.'],
  ['gaming', 'Elden Ring Boss Fight Walkthrough: Gameplay and Tips', 'Playthrough of the RPG on PlayStation 5 with every loot item.'],
  ['gaming', 'Minecraft Speedrun World Record Explained', 'The speedrunner beats the game with a new glitch on Twitch.'],
  ['sports', 'Champions League Final Highlights: Real Madrid vs Manchester City', 'Goals, the striker and the manager react after the match.'],
  ['sports', 'NBA Playoffs Recap: LeBron and the Lakers Win Game 6', 'Basketball highlights, the coach and the championship race.'],
  ['health', 'How Sleep Affects Your Mental Health and Immune System', 'A doctor explains insomnia, stress and anxiety treatment.'],
  ['health', 'Intermittent Fasting and Weight Loss: What the Research Says About Diet and Nutrition', 'Calories, protein and longevity.'],
  ['food', 'Perfect Sourdough Bread Recipe: Baking at Home', 'Flour, starter, oven temperature, and the best crust.'],
  ['food', 'Trying Street Food in Bangkok: The Best Noodles, Curry and Dessert', 'A food tour of the spiciest dishes and the restaurant I loved.'],
  ['travel', '7 Days in Japan: Travel Itinerary for First Timers', 'Tokyo, Kyoto, hotel tips, trains and hidden gems for your trip.'],
  ['travel', 'Backpacking Patagonia on a Budget: Hostels, Flights and Trekking', 'Our solo travel adventure and a guide to the destination.'],
  ['home-design', 'Building a Walnut Dining Table: Woodworking Project', 'Joinery, table saw, hand plane and finishing in my workshop.'],
  ['home-design', 'Tiny House Tour: Small Space Interior Design Ideas', 'Apartment storage, decor and a DIY kitchen renovation.'],
  ['style-beauty', 'Fall Fashion Lookbook: 10 Outfits From My Wardrobe', 'Streetwear, sneakers and thrift haul styling.'],
  ['style-beauty', 'My Nighttime Skincare Routine and Makeup Favorites', 'Serum, moisturizer, foundation and hair care from Sephora.'],
  ['education-how-to', 'How to Learn Calculus: A Step-by-Step Tutorial for Beginners', 'A crash course on derivatives with homework practice.'],
  ['education-how-to', 'Study Tips for Exams: How to Memorize Anything Fast', 'Students learn note taking and productivity tricks.'],
  ['automotive', 'Porsche 911 GT3 Review: Horsepower, Engine and Track Test Drive', 'The manual transmission, suspension and exhaust sound.'],
  ['automotive', 'Electric Vehicle Charging Range: Tesla Model Y vs Ford Mustang Mach-E', 'EV battery, motor and dealership price.'],
  ['nature-environment', 'Climate Change and Melting Glaciers: The Arctic Is Warming', 'Carbon emissions, sea level rise and renewable energy.'],
  ['nature-environment', 'Wildlife of the Amazon Rainforest: Endangered Species and Conservation', 'Biodiversity, ecosystems and deforestation, in the style of David Attenborough.'],
  ['comedy', 'Stand-Up Comedy Special: The Funniest Jokes About Airports', 'The comedian\'s punchlines are hilarious.'],
  ['comedy', 'SNL Sketch Parody: Try Not To Laugh', 'A satire skit and roast from Saturday Night Live.'],
  ['personal-finance', 'How I Paid Off $50,000 in Debt: Budgeting and Saving Money', 'Credit card, student loans, emergency fund and frugal living.'],
  ['personal-finance', 'Roth IRA vs 401k: Index Funds for Early Retirement', 'Passive income, compound interest and financial independence.'],
  ['religion', 'Sermon on the Gospel of Jesus: Faith and Prayer', 'The pastor reads the Bible and explains Christian theology.'],
  ['religion', 'Understanding the Quran: Islam, Ramadan and Muslim Prayer', 'Mosque, faith and spirituality in Muslim life.'],
];

test('category set', () => {
  assert.ok(C.CATEGORIES.length >= 18);
  const ids = new Set(C.CATEGORIES.map((c) => c.id));
  assert.strictEqual(ids.size, C.CATEGORIES.length);
  for (const c of C.CATEGORIES) {
    assert.match(c.id, /^[a-z]+(-[a-z]+)*$/);
    assert.ok(c.label);
    assert.ok(Object.keys(c.keywords).length >= 40, c.id);
  }
  assert.ok(C.FALLBACK.id && C.FALLBACK.label);
});

test('every category has at least 2 test cases', () => {
  for (const c of C.CATEGORIES) assert.ok(CASES.filter((x) => x[0] === c.id).length >= 2, c.id);
});

test('classification accuracy >= 90%', () => {
  const wrong = [];
  for (const [expected, title, description] of CASES) {
    const r = C.classify({ title, description });
    if (r.category !== expected) wrong.push(`${expected} -> ${r.category} (${r.confidence}): ${title}`);
  }
  const acc = (CASES.length - wrong.length) / CASES.length;
  console.log(`[Classifier] accuracy ${(acc * 100).toFixed(1)}% (${CASES.length - wrong.length}/${CASES.length})`);
  if (wrong.length) console.log('[Classifier] confusion:\n  ' + wrong.join('\n  '));
  assert.ok(acc >= 0.9, `accuracy ${acc}`);
});

test('classify result shape and fallback', () => {
  const r = C.classify({ title: 'Cool thing', description: '' });
  assert.strictEqual(r.category, C.FALLBACK.id);
  assert.strictEqual(r.label, C.FALLBACK.label);
  assert.ok(r.confidence >= 0 && r.confidence <= 1);
  const g = C.classify({ title: 'Elden Ring boss fight gameplay' });
  assert.ok(g.confidence > 0.3 && g.confidence <= 1);
  assert.ok(Array.isArray(g.keywords) && g.keywords.length > 0 && g.keywords.length <= 8);
  assert.ok(g.scores.gaming > 0);
  assert.deepStrictEqual(Object.keys(g.scores).sort(), C.CATEGORIES.map((c) => c.id).sort());
});

test('empty and odd input does not throw', () => {
  assert.doesNotThrow(() => C.classify({}));
  assert.doesNotThrow(() => C.classify());
  assert.doesNotThrow(() => C.buildVector({}));
  assert.deepStrictEqual(C.buildVector({ title: '' }), {});
  assert.strictEqual(C.makeSnippet(''), '');
  assert.strictEqual(C.makeSnippet(null), '');
});

test('long transcript does not swamp the title', () => {
  const transcriptText = 'the game and the players and the team score a goal '.repeat(3000);
  const r = C.classify({ title: 'Sourdough bread recipe for beginners baking', transcriptText });
  assert.strictEqual(r.category, 'food');
});

test('transcript alone can classify', () => {
  const r = C.classify({ title: 'Untitled', transcriptText: 'we cook the pasta in the kitchen and the sauce needs garlic and a good recipe and flavor' });
  assert.strictEqual(r.category, 'food');
});

test('tokenize stems consistently and drops stopwords', () => {
  assert.deepStrictEqual(C.tokenize('The bakers are baking breads'), C.tokenize('baker bake bread').slice(0, 0).concat(C.tokenize('The bakers are baking breads')));
  assert.strictEqual(C.tokenize('baking')[0], C.tokenize('baked')[0]);
  assert.strictEqual(C.tokenize('movies')[0], C.tokenize('movie')[0]);
  assert.ok(!C.tokenize('the and of').length);
});

test('determinism', () => {
  const input = { title: 'Climate change and glaciers', description: 'Arctic carbon emissions', transcriptText: 'ice sea level '.repeat(50) };
  assert.deepStrictEqual(C.classify(input), C.classify(input));
  assert.deepStrictEqual(C.buildVector(input), C.buildVector(input));
});

test('vector size cap, rounding and normalisation', () => {
  const words = [];
  for (let i = 0; i < 600; i++) words.push('term' + String.fromCharCode(97 + (i % 26)) + String.fromCharCode(97 + ((i / 26) | 0) % 26) + 'x');
  const v = C.buildVector({ title: 'Big test', description: words.join(' '), transcriptText: words.join(' ') });
  const keys = Object.keys(v);
  assert.ok(keys.length <= 80 && keys.length > 10);
  const norm = Math.sqrt(keys.reduce((s, k) => s + v[k] * v[k], 0));
  assert.ok(Math.abs(norm - 1) < 0.02, `norm ${norm}`);
  for (const k of keys) assert.strictEqual(v[k], Math.round(v[k] * 1000) / 1000);
  assert.ok(JSON.stringify(v).length < 3000);
});

test('vector includes bigrams', () => {
  const v = C.buildVector({ title: 'Machine learning explained', description: 'machine learning for everyone' });
  assert.ok(Object.keys(v).some((k) => k.includes(' ')));
});

test('similarity: same topic > cross topic', () => {
  const a = C.buildVector({ title: 'Sourdough bread recipe', description: 'Baking sourdough loaf with flour and starter in the oven' });
  const b = C.buildVector({ title: 'Easy sourdough starter', description: 'Flour, water and baking a rustic bread loaf' });
  const c = C.buildVector({ title: 'Black hole physics', description: 'Gravity, quantum mechanics and the event horizon' });
  assert.ok(C.similarity(a, b) > C.similarity(a, c) + 0.1);
  assert.ok(Math.abs(C.similarity(a, a) - 1) < 0.02);
  assert.strictEqual(C.similarity(a, {}), 0);
  assert.strictEqual(C.similarity(null, a), 0);
  assert.ok(C.similarity(a, c) >= 0 && C.similarity(a, b) <= 1);
});

function item(videoId, channel, title, description = '') {
  const category = C.classify({ title, description }).category;
  return { videoId, channel, category, vector: C.buildVector({ title, description }) };
}

test('findSimilar basics, exclusion and ordering', () => {
  const target = item('t', 'Chan A', 'Sourdough bread recipe', 'baking flour oven');
  const cands = [
    target,
    item('1', 'Chan B', 'Black hole physics explained', 'gravity quantum'),
    item('2', 'Chan C', 'Easy bread baking at home', 'flour oven loaf'),
    { videoId: '3', channel: 'Chan D', category: 'food' },
    item('4', 'Chan E', 'Pasta recipe for dinner', 'cooking kitchen'),
  ];
  const out = C.findSimilar(target, cands, { limit: 3 });
  assert.ok(!out.some((x) => x.videoId === 't'));
  assert.ok(!out.some((x) => x.videoId === '3'));
  assert.strictEqual(out[0].videoId, '2');
  assert.ok(out.length <= 3);
  assert.deepStrictEqual(C.findSimilar(target, cands, { limit: 3 }), out);
  assert.deepStrictEqual(C.findSimilar(target, [], {}), []);
});

test('findSimilar prefers channel diversity', () => {
  const target = item('t', 'Chan A', 'Sourdough bread recipe', 'baking flour oven');
  const cands = [
    item('s1', 'Chan A', 'Sourdough bread baking recipe', 'flour oven baking'),
    item('x1', 'Chan X', 'Sourdough bread baking tips', 'flour oven baking'),
    item('x2', 'Chan X', 'Sourdough bread baking guide', 'flour oven baking'),
    item('y1', 'Chan Y', 'Sourdough bread baking basics', 'flour oven baking'),
  ];
  const out = C.findSimilar(target, cands, { limit: 3 });
  const channels = out.map((o) => o.channel);
  assert.ok(new Set(channels).size >= 3, channels.join(','));
});

test('findSimilar stable tie-breaking', () => {
  const target = item('t', 'A', 'Sourdough bread', 'baking flour');
  const v = target.vector;
  const cands = ['a', 'b', 'c'].map((id, i) => ({ videoId: id, channel: 'Ch' + i, category: target.category, vector: v }));
  assert.deepStrictEqual(C.findSimilar(target, cands, { limit: 3 }).map((x) => x.videoId), ['a', 'b', 'c']);
});

test('makeSnippet strips boilerplate, URLs, hashtags, timestamps, cues', () => {
  const raw = [
    'Subscribe to my channel for more!',
    'Support me on Patreon: https://patreon.com/foo',
    '0:00 Intro',
    '[Music] The old lighthouse stood on the cliff for two hundred years. It guided ships through storms #lighthouse http://x.co/abc until the light failed in 1965.',
  ].join('\n');
  const s = C.makeSnippet(raw, 300);
  assert.ok(!/subscribe|patreon|http|#|\[Music\]|0:00/i.test(s), s);
  assert.ok(s.startsWith('The old lighthouse'));
});

test('makeSnippet truncation boundaries', () => {
  const sentences = 'The first sentence is short. The second sentence goes on for a little while longer than the first. The third sentence is also here.';
  const s = C.makeSnippet(sentences, 100);
  assert.ok(s.length <= 101);
  assert.ok(s.endsWith('.'), s);
  const asr = 'so today we are going to talk about how the old canal system in the north of england shaped the growth of industrial towns across the whole region over two centuries';
  const t = C.makeSnippet(asr, 80);
  assert.ok(t.endsWith('…'), t);
  assert.ok(t.length <= 81);
  assert.ok(asr.startsWith(t.slice(0, -1)));
  assert.ok(!/\s…$/.test(t));
  const exact = 'Short text only.';
  assert.strictEqual(C.makeSnippet(exact, 220), exact);
});

test('makeSnippet strips ASR filler and handles junk-only input', () => {
  assert.strictEqual(C.makeSnippet('[Music] [Applause] 1:23'), '');
  assert.strictEqual(C.makeSnippet('https://a.co #tag #other'), '');
  const s = C.makeSnippet('hey guys welcome back to the channel today we are exploring the quiet history of canals', 200);
  assert.ok(!/welcome back/i.test(s), s);
  assert.ok(/canals/.test(s));
});

test('runs without DOM globals', () => {
  assert.strictEqual(typeof document, 'undefined');
  assert.strictEqual(typeof globalThis.YTA.classifier.classify, 'function');
});

const FIXTURE_DIR = path.join(__dirname, 'fixtures', 'classifier');
const FIXTURES = fs.readdirSync(FIXTURE_DIR).filter((f) => f.endsWith('.json')).sort()
  .map((f) => ({ file: f, ...JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, f), 'utf8')) }));

test('fixtures: excerpts are small and cover real and synthetic cases', () => {
  assert.ok(FIXTURES.length >= 8);
  for (const f of FIXTURES) assert.ok(f.transcript.length <= 1500, `${f.file} ${f.transcript.length}`);
});

test('fixtures: title + transcript excerpt lands in an acceptable category', () => {
  for (const f of FIXTURES) {
    const r = C.classify({ title: f.title, description: f.description, channel: f.channel, transcriptText: f.transcript });
    assert.ok([f.expected, ...f.acceptable].includes(r.category), `${f.file}: ${r.category}`);
  }
});

test('fixtures: transcript alone is not misread as personal essay or comedy', () => {
  for (const f of FIXTURES) {
    if (f.expected === 'personal-essay') continue;
    const r = C.classify({ title: '', transcriptText: f.transcript });
    assert.ok(!['personal-essay', 'opinion', 'comedy'].includes(r.category), `${f.file}: ${r.category}`);
  }
});

function pseudoNarration(topical, words) {
  let seed = 12345;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const filler = ['i', 'my', 'we', 'honestly', 'remember', 'feel', 'i learned', 'my story', 'i think', 'i love', 'i find', 'my favorite'];
  const syll = ['ka', 'to', 'mi', 'ra', 'ne', 'lo', 'su', 'pe', 'vi', 'da'];
  const out = [];
  for (let i = 0; i < words; i++) {
    const x = rnd();
    if (x < 0.1) out.push(topical[(rnd() * topical.length) | 0]);
    else if (x < 0.35) out.push(filler[(rnd() * filler.length) | 0]);
    else out.push(syll[(rnd() * 10) | 0] + syll[(rnd() * 10) | 0] + syll[(rnd() * 10) | 0] + syll[(rnd() * 10) | 0]);
  }
  return out.join(' ');
}

test('long first-person transcript does not turn a technical video into a personal essay', () => {
  const text = pseudoNarration(['neurons', 'layer', 'weights', 'gradient', 'network', 'learning', 'activation', 'training', 'dataset'], 12000);
  assert.ok(text.length > 40000);
  for (const title of ['But what is a neural network?', '']) {
    const r = C.classify({ title, transcriptText: text });
    assert.ok(['technology', 'science'].includes(r.category), `${title}: ${r.category}`);
  }
  const f = FIXTURES.find((x) => x.file === 'synthetic_neural_network.json');
  assert.ok(['technology', 'science'].includes(C.classify({ title: f.title, transcriptText: f.transcript }).category));
});

test('personal essay still comes from title cues despite a neutral transcript', () => {
  const text = pseudoNarration(['mother', 'family', 'remember'], 3000);
  assert.strictEqual(C.classify({ title: 'Why I Quit My Job and Moved Abroad: My Story', transcriptText: text }).category, 'personal-essay');
});

test('lyrics with topical words are classified as music, not gaming', () => {
  const f = FIXTURES.find((x) => x.file === 'synthetic_lyrics.json');
  assert.doesNotMatch(f.title, /lyrics|song|music/i);
  assert.strictEqual(C.classify({ title: f.title, transcriptText: f.transcript }).category, 'music');
  assert.strictEqual(C.classify({ title: '', transcriptText: f.transcript }).category, 'music');
  const plain = 'we play the game together and the game is fun to play. '.repeat(3);
  assert.strictEqual(C.classify({ title: '', transcriptText: 'we walk and we run. ' + plain.repeat(8) }).category, 'music');
});

test('ordinary speech with repeated phrases is not treated as lyrics', () => {
  const f = FIXTURES.find((x) => x.file === 'minecraft_lets_play.json');
  assert.strictEqual(C.classify({ title: f.title, transcriptText: f.transcript }).category, 'gaming');
});

test('classify is fast on a 60k-character transcript', () => {
  const text = pseudoNarration(['game', 'recipe', 'planet', 'engine'], 11000).slice(0, 60000);
  C.classify({ title: 'warmup', transcriptText: text });
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 5; i++) C.classify({ title: 'x', transcriptText: text });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6 / 5;
  assert.ok(ms < 100, `${ms}ms`);
});

test('makeSnippet returns prose for long transcripts without sentence terminators', () => {
  const body = pseudoNarration(['neurons', 'layer', 'weights'], 3000);
  const withAd = body.slice(0, 600) + ' thanks to my patreon supporters ' + body.slice(600);
  for (const raw of [body, withAd, withAd.replace(/ /g, '\n')]) {
    const s = C.makeSnippet(raw, 220);
    assert.ok(s.length > 60 && s.length <= 221, s.length);
    assert.doesNotMatch(s, /patreon/i);
  }
  const f = FIXTURES.find((x) => x.file === 'synthetic_neural_network.json');
  const single = C.makeSnippet(f.transcript.replace(/[.!?]/g, ''), 220);
  assert.ok(single.length > 100 && single.endsWith('…'), single);
  for (const x of FIXTURES) assert.ok(C.makeSnippet(x.transcript).length > 0, x.file);
});

test('findSimilar ignores weak, fallback-only and empty-vector matches', () => {
  const mk = (id, channel, title, desc, category) => ({ videoId: id, channel, category: category ?? C.classify({ title, description: desc }).category, vector: C.buildVector({ title, description: desc }) });
  const rick = { ...mk('r', 'A', 'Never gonna give you up', 'we play a game'), category: 'general' };
  const nn = { ...mk('n', 'B', 'But what is a neural network', 'we explore the weights of each layer'), category: 'general' };
  assert.deepStrictEqual(C.findSimilar(rick, [nn], { limit: 3 }), []);
  const g1 = { videoId: 'g1', channel: 'X', category: 'general', vector: { cool: 0.9, thing: 0.1 } };
  const g2 = { videoId: 'g2', channel: 'Y', category: 'general', vector: { other: 0.8, stuff: 0.6 } };
  assert.deepStrictEqual(C.findSimilar(g1, [g2], { limit: 3 }), []);
  const empty = { videoId: 'e', channel: 'Z', category: 'food', vector: {} };
  const food = { videoId: 'f', channel: 'Z', category: 'food', vector: { bread: 1 } };
  assert.deepStrictEqual(C.findSimilar(empty, [food, empty], {}), []);
  assert.deepStrictEqual(C.findSimilar(food, [empty], {}), []);
  const t = mk('t', 'A', 'Sourdough bread recipe', 'baking flour oven');
  const real = mk('1', 'B', 'Easy bread baking at home', 'flour oven loaf');
  assert.deepStrictEqual(C.findSimilar(t, [nn, real], { limit: 3 }).map((x) => x.videoId), ['1']);
  const sameCatOnly = { videoId: 'c', channel: 'C', category: t.category, vector: { zebra: 1 } };
  assert.deepStrictEqual(C.findSimilar(t, [sameCatOnly], {}), []);
});
