globalThis.YTA = globalThis.YTA || {};

YTA.classifier = (() => {
  const FALLBACK = { id: 'general', label: 'Features' };
  const TITLE_W = 3, DESC_W = 1, TRANS_W = 0.5, CHANNEL_W = 1;
  const PATTERN_BONUS = 3;
  const MIN_SCORE = 2;
  const MAX_VECTOR_TERMS = 80;
  const MAX_TRANSCRIPT_CHARS = 60000;
  // Narration is first-person and conversational in every genre, so these categories must come from title/description cues.
  const TRANSCRIPT_CATEGORY_MULT = { 'personal-essay': 0.12, opinion: 0.15, comedy: 0.5, 'education-how-to': 0.6 };
  const LYRICS_OTHER_MULT = 0.12;
  const LYRICS_MUSIC_BOOST = 8;

  const STOPWORDS = new Set((
    'a about above after again against all also am an and any are aren as at be because been before being below between both but by ' +
    'can cant cannot could couldnt did didnt do does doesnt doing dont down during each few for from further had hadnt has hasnt have havent ' +
    'having he her here hers herself him himself his how i id if ill im in into is isnt it its itself ive just let lets me more most my myself ' +
    'no nor not of off on once only or other our ours ourselves out over own same she should shouldnt so some such than that thats the their ' +
    'theirs them themselves then there theres these they theyre this those through to too under until up us very was wasnt we were werent ' +
    'what whats when where which while who whom whos why will with wont would wouldnt you youd youll youre youve your yours yourself ' +
    'yeah yes okay ok um uh gonna gotta wanna kinda sorta like really actually basically literally also still even ever much many ' +
    'now well oh hey hi hello im thing things stuff lot lots get gets got going go goes went come comes came say says said ' +
    'one two three first second new use used using make makes made know think want need take takes see look looks way back ' +
    'right good great little big best'
  ).split(/\s+/));

  const STEM_EXCEPTIONS = new Set(['news', 'series', 'species', 'physics', 'politics', 'economics', 'lens', 'gas', 'bus', 'class', 'business', 'chess', 'mass', 'always', 'perhaps', 'analysis', 'diabetes', 'lens', 'christmas', 'paris', 'texas', 'mathematics', 'athletics', 'genetics', 'ethics', 'dynamics', 'metaphysics', 'aesthetics', 'electronics', 'robotics', 'logistics']);

  function stem(w) {
    if (w.length <= 3 || STEM_EXCEPTIONS.has(w) || /^\d+$/.test(w)) return w;
    if (w.length > 4 && w.endsWith('ies')) w = w.slice(0, -3) + 'i';
    else if (w.endsWith('sses')) w = w.slice(0, -2);
    else if (w.length > 3 && w.endsWith('s') && !/(ss|us|is|ics)$/.test(w)) w = w.slice(0, -1);
    const undouble = (s) => (/([^aeioulsz])\1$/.test(s) ? s.slice(0, -1) : s);
    if (w.length > 5 && w.endsWith('ing')) w = undouble(w.slice(0, -3));
    else if (w.length > 4 && w.endsWith('ed')) w = undouble(w.slice(0, -2));
    else if (w.length > 5 && w.endsWith('ly')) w = w.slice(0, -2);
    if (w.length > 3 && w.endsWith('e')) w = w.slice(0, -1);
    if (w.length > 3 && w.endsWith('y')) w = w.slice(0, -1) + 'i';
    return w;
  }

  function rawWords(text) {
    if (!text) return [];
    return String(text).toLowerCase().replace(/['’`]/g, '').match(/[\p{L}\p{N}]+/gu) || [];
  }

  // Returns [{ s: stem, r: raw }] with stopwords removed.
  function analyze(text) {
    const out = [];
    for (const r of rawWords(text)) {
      if (STOPWORDS.has(r) || r.length < 2) continue;
      out.push({ s: stem(r), r });
    }
    return out;
  }

  function tokenize(text) {
    return analyze(text).map((t) => t.s);
  }

  // Term counts over unigrams and adjacent-pair bigrams; display map keeps one surface form per term.
  // sparse: bigrams that neither repeat nor can match a lexicon phrase are never read downstream, so skip building their strings.
  function countTerms(toks, surface, sparse) {
    const counts = new Map();
    const bump = (k, d) => {
      counts.set(k, (counts.get(k) || 0) + 1);
      if (surface && !surface.has(k)) surface.set(k, d);
    };
    if (sparse) {
      const ids = new Map();
      const pairs = new Map();
      let prev = -1;
      for (let i = 0; i < toks.length; i++) {
        const t = toks[i].s;
        let id = ids.get(t);
        if (id === undefined) { id = ids.size; ids.set(t, id); }
        bump(t, toks[i].r);
        if (prev >= 0) {
          const pk = prev * 1048576 + id;
          const e = pairs.get(pk);
          if (e) e.c++;
          else pairs.set(pk, { c: 1, i: i - 1 });
        }
        prev = id;
      }
      for (const { c, i } of pairs.values()) {
        const k = toks[i].s + ' ' + toks[i + 1].s;
        if (c < 2 && !index.has(k)) continue;
        counts.set(k, c);
        if (surface && !surface.has(k)) surface.set(k, toks[i].r + ' ' + toks[i + 1].r);
      }
      return counts;
    }
    for (let i = 0; i < toks.length; i++) {
      bump(toks[i].s, toks[i].r);
      if (i + 1 < toks.length) bump(toks[i].s + ' ' + toks[i + 1].s, toks[i].r + ' ' + toks[i + 1].r);
    }
    return counts;
  }

  // Lexicons: "term" weight 1, "term^2" weight 2; multi-word terms default to weight 2.
  const RAW = [
    ['technology', 'Technology', 'software, hardware, app, apps, smartphone, iphone, android, laptop, processor, chip, chips, gpu, cpu, pc^2, pc build^2, gaming pc, motherboard, graphics card, keyboard, monitor, raspberry pi, homelab, self-hosted, nvidia, intel, amd, apple, google, microsoft, samsung, tesla^0.5, startup, silicon valley, artificial intelligence^3, ai^2, machine learning^3, neural network, chatgpt^2, openai^2, llm^2, algorithm, robot, robotics, drone, gadget, gadgets, tech^2, cybersecurity, hacker, hacking, encryption, privacy, data, cloud, server, programming^2, coding, developer, javascript, python, linux, windows, macos, ios, operating system, browser, internet, wifi, 5g, semiconductor, quantum computing, blockchain, crypto^0.5, vr, virtual reality, augmented reality, headset, smartwatch, camera, firmware, github, open source, api, database, benchmark, specs, unboxing, review^0.5, social media, platform, big tech, tiktok, algorithmic, automation, chatbot, generative, gemini, claude, model, models, battery, neural^2, neuron^1.5, neurons, layer^1.5, weights^1.5, gradient^1.5, gradient descent^3, backpropagation^3, dataset^2, training data^2, deep learning^3, parameters, tensor, inference, computer^2, computing, compute, digital, electronics, circuit, circuits, sensor, sensors, signal, bluetooth, usb, hdmi, displayport, oled, lcd, display, refresh rate, resolution^1.5, pixel, pixels, bandwidth, cable, cables, ssd, ram, gpu^2, code, function, software^1.5, hardware^1.5, ipad, airpods, iphone^2, pro max, radar^2, stealth, aircraft, avionics, engineering, engineer, prototype, 4k, 8k, hz, nits, brightness, lag, latency, firmware, interface, system, systems, release, specs^1.5'],
    ['science', 'Science', 'science^2, scientist^2, research, study, experiment, physics^2, chemistry^2, biology^2, astronomy^2, astrophysics, cosmology, universe^1.5, galaxy, black hole^3, quantum^2, quantum mechanics, relativity, particle, atom, molecule, electron, proton, energy, dna^2, gene, genetics, genome, evolution, cell, protein, bacteria, virus, neuroscience, brain, neuron, laboratory, lab, telescope, nasa^2, spacex, rocket, space^1.5, planet, mars, moon, orbit, satellite, asteroid, mathematics, math, equation, theorem, proof, fossil, dinosaur, paleontology, geology, volcano, earthquake, hypothesis, peer review, data, discovery, nobel, james webb, big bang, dark matter^3, dark energy, string theory, entropy, thermodynamics, wavelength, spectrum, microscope, crispr, stem cell, scientific, theory, radiation, nuclear fusion, fusion, solar system, light year, gravity^2, magnet, superconductor, lecture, veritasium, kurzgesagt, neurons^1.5, synapse, cortex, physical, biological, organism^2, organisms, species^1.5, anatomy, bone, bones, tissue, specimen, specimens, taxidermy^2, preserved, preservation, mummy, mummies, force, velocity, momentum, acceleration, photon, photons, quark, wave, waves, frequency, temperature, pressure, density, molecular, molecules, chemical, chemicals, reaction, mathematical, probability, paradox, curious, curiosity, scientific method, physicists, physicist^2, biologist, chemist, astronomer, evidence, observations, measure, measurement, thought experiment, stealth, radar, infrared, thermal'],
    ['world-news', 'World News', 'protester, protesters^2, police^1.5, clash, clashes, riot, riots, crackdown, arrested, arrests, opposition, rally, government forces, killed, casualties, evacuation, war^2, ukraine^2, russia^2, israel, gaza^2, palestine, hamas, iran, china, taiwan, north korea, nato, un, united nations, refugee, refugees, conflict, invasion, ceasefire, peace talks, troops, military, missile, airstrike, attack, bombing, terrorism, terrorist, coup, protest, protests, uprising, crisis, humanitarian, hostage, sanctions, diplomacy, diplomat, embassy, border, migrants, migration, famine, earthquake, flood, disaster, breaking, breaking news^3, news^1.5, headlines, report, reporter, correspondent, journalist, foreign, global, international, middle east^2, africa, europe, asia, latin america, india, pakistan, syria, afghanistan, sudan, myanmar, venezuela, brexit, eu, european union, summit, g7, g20, election^0.5, regime, dictator, genocide, occupation, annexation, kremlin, putin, zelensky, netanyahu, xi jinping, world news, weather, hurricane, wildfire, press conference'],
    ['politics', 'Politics & Policy', 'budget^1.5, shutdown, debt ceiling, politics^2, political^2, politician, government^2, congress^2, senate^2, house of representatives, parliament, president^1.5, prime minister, white house, democrat, democrats, republican, republicans, gop, liberal, conservative, left wing, right wing, progressive, election^2, vote, voting, voters, ballot, campaign, candidate, primary, midterm, poll, polls, trump^2, biden^2, harris, obama, supreme court^3, constitution, amendment, law, legislation, bill, policy^2, regulation, lawmakers, senator, governor, mayor, immigration, abortion, gun control, healthcare, taxes, tax, welfare, filibuster, impeachment, lobbying, partisan, bipartisan, democracy, authoritarian, populism, nationalism, socialism, capitalism, fascism, communism, ideology, activism, reform, debate, administration, executive order, department, federal, state, ruling, court, judge, justice, civil rights, gerrymandering, electoral college, nonpartisan, maga, labour, tory, brexit'],
    ['business', 'Business & Economy', 'starbucks, mcdonalds, nike, disney, boeing, uber, netflix, meta, lost its way, brand strategy, turnaround, decline, failing, collapse, scandal, business^2, economy^2, economic^2, economics, company, companies, corporate, corporation, ceo^2, founder, entrepreneur^2, entrepreneurship, startup, venture capital, investor, investors, investment, stock market^3, stocks, shares, wall street^2, nasdaq, dow jones, s&p 500, earnings, revenue, profit, profits, loss, quarterly, merger, acquisition, ipo, bankruptcy, layoffs, supply chain, inflation^2, recession^2, interest rates, federal reserve^2, fed, central bank, gdp, unemployment, jobs report, trade, tariffs, tariff, exports, imports, market, markets, industry, brand, marketing, advertising, sales, retail, amazon, walmart, ecommerce, shopify, franchise, management, leadership, strategy, productivity, workplace, remote work, labor, union, strike, wages, housing market, real estate, commercial, antitrust, monopoly, case study, how it works, rise and fall, billion, billionaire, empire'],
    ['personal-essay', 'Personal Essay', 'my story^3, my journey^3, my experience^3, my life, i quit^3, i left, i moved, i lived, i spent, i tried, i survived, i learned, what i learned^3, story time^3, storytime^3, vlog^3, diary, journal, confession, honest, honestly, personal, grief, loss, mother, father, mom, dad, brother, sister, childhood, growing up, family, divorce, breakup, relationship, anxiety, depression, burnout, therapy, recovery, addiction, sober, trauma, coming out, memoir, reflection, reflections, reflect, lessons, a year, years later, update, life update, day in my life, journey, remember, nostalgia, healing, lonely, loneliness, identity, immigrant, mistake, regret, quitting, moving abroad, letter to, dear, confessions, truth about, vulnerable, hard truth, small town, hometown, ten years, grandmother, grandfather, funeral, wedding^0.5, miscarriage, pregnant, baby, parenting, motherhood, fatherhood'],
    ['opinion', 'Opinion & Commentary', 'opinion^2, commentary^2, rant^3, reaction^3, react^3, reacts^3, reacting, hot take^3, unpopular opinion^3, take, takes, response, responding, response to, critique, criticism, debunking, debunked, wrong, overrated^2, underrated^2, problem with^3, the problem, truth about, controversy, controversial, drama^2, cancel culture, cancelled, callout, exposed, exposing, apology, explained, rebuttal, discourse, argument, arguments, argue, why you should, why you shouldnt, we need to talk, lets talk, is dead, is over, is broken^2, is failing, is ruined, ruined, killing, stop, enough, ridiculous, outrage, outraged, angry, disappointed, disappointing, i disagree, disagree, my thoughts, thoughts on, thoughts, editorial, op ed, perspective, essay, video essay, analysis, breaking down, calls out, calling out, scam, lies, hypocrisy, hypocrite'],
    ['culture-arts', 'Culture & Arts', 'art^2, artist^2, artists, painting^2, painter, sculpture, sculptor, museum^2, gallery^2, exhibition^2, exhibit, curator, contemporary art, modern art, art history^3, renaissance, baroque, impressionism, impressionist, surrealism, abstract, drawing, illustration, illustrator, sketch, sketchbook, portrait, canvas, oil painting, watercolor, acrylic, street art, graffiti, mural, photography^2, photographer, photo, architecture^2, architect, building, cathedral, design history, fashion history, theatre, theater, broadway, play, playwright, opera^2, ballet^2, dance, dancer, choreography, poetry, poet, literature, culture^2, cultural, tradition, heritage, folklore, mythology, anthropology, archaeology, ancient, civilization, festival, craft, ceramics, pottery, textile, typography, graphic design, animation, anime, manga, comics, cartoon, auction, sotheby, louvre, van gogh^2, picasso^2, monet, da vinci, michelangelo, frida kahlo, banksy, modernism, aesthetic, aesthetics, critic'],
    ['film-tv', 'Film & Television', 'film^2, films, movie^2, movies, cinema^2, cinematic, cinematography, director^2, directed, actor, actress, cast, casting, screenplay, script, screenwriter, scene, scenes, trailer^2, teaser, sequel, prequel, remake, franchise, blockbuster, box office^3, oscar, oscars^2, academy awards, golden globes, emmy, cannes, sundance, hollywood^2, netflix^2, hbo, disney, pixar, marvel^2, mcu, dc, star wars^2, lord of the rings, harry potter, game of thrones, breaking bad, the office, series^1.5, season, seasons, episode^2, episodes, finale, show, tv show, television^2, sitcom, streaming, spoiler, spoilers, ending explained^3, ending, plot, plot hole, character, villain, hero, nolan, spielberg, scorsese, tarantino, kubrick, hitchcock, villeneuve, a24, criterion, documentary, thriller, horror, drama, animated, soundtrack, review^0.5, ranked, behind the scenes, filmmaking, filmmaker, editing, vfx, special effects, imdb, rotten tomatoes, anime, live action'],
    ['music', 'Music', 'music^2, song^2, songs, album^2, albums, single^0.5, lyrics^2, band^2, bands, singer, songwriter, musician^2, guitar^2, guitarist, bass, drums, drummer, piano^2, pianist, violin, cello, orchestra^2, symphony^2, concert^2, concerts, live performance, performance, festival, coachella, grammy, grammys, billboard, chart, charts, hit^0.5, hits, rapper, rap, hip hop^2, rock^1.5, metal, punk, jazz^2, blues, country, folk, pop, edm, techno, electronic, producer, beat, beats, remix, cover^0.5, acoustic, vocal, vocals, vocalist, melody, harmony, chord, chords, scale, rhythm, tempo, key^0.5, theory, music theory^3, composer, composition, classical, beethoven^2, mozart^2, bach, taylor swift, beatles, kanye, drake, radiohead, vinyl, record label, spotify, playlist, discography, deep dive, studio, mixing, mastering, ableton, synth, synthesizer, rehearsal, official video, music video, audio, ost, chord^2, improvise, improvisation^2, voicing, voicings, scales, tunes^2, lofi, instrumental^2, sheet music^3, notes, piano lesson^3, jazz piano^3, baroque^1.5, classical music^3, playlist^2, ballad, swing, bebop, arpeggio, left hand, right hand, hands'],
    ['books-ideas', 'Books & Ideas', 'book^2, books^2, novel^2, novels, author^2, writer, writing, literature, reading^1.5, read, library, bookshelf, bookstore, bookshop, bookclub, book review^3, book summary^3, philosophy^3, philosopher^2, philosophical, stoicism^2, stoic, existentialism, nietzsche^2, plato, aristotle^2, socrates, kant, hegel, marx, sartre, camus, kierkegaard, schopenhauer, ethics, morality, metaphysics, epistemology, consciousness, free will, meaning of life, absurdism, history^2, historian, historical, ancient rome, roman empire^3, ancient greece, medieval, middle ages, renaissance, world war, world war ii, cold war, empire, empires, dynasty, civilization, revolution, colonialism, industrial revolution, victorian, byzantine, viking, vikings, ottoman, napoleon, caesar, lecture, essay, theory, sociology, psychology, ideas, idea, thinkers, intellectual, great books, classic, classics, tolstoy, dostoevsky, orwell, shakespeare, homer, sapiens, explained, origins, rise and fall'],
    ['gaming', 'Gaming', 'game^1.5, games^1.5, gaming^3, gamer, gameplay^3, playthrough^3, walkthrough^2, lets play^3, speedrun^3, speedrunning, boss, boss fight, level, levels, quest, loot, rpg^2, mmo, fps, shooter, battle royale, multiplayer, singleplayer, co op, pvp, esports^2, tournament, twitch, streamer, streaming, console, playstation^2, ps5^2, xbox^2, nintendo^2, switch, steam^2, pc gaming, minecraft^3, fortnite^3, roblox, valorant, league of legends^3, dota, counter strike, call of duty, apex legends, overwatch, elden ring^3, dark souls, zelda^3, mario^2, pokemon^3, skyrim, fallout, gta, grand theft auto, witcher, baldurs gate, cyberpunk, starfield, diablo, world of warcraft, final fantasy, resident evil, indie game, indie, dlc, patch, update, nerf, buff, meta, tier list, build, builds, mod, mods, modding, controller, graphics card, fps, frame rate, ranked, rank, noob, gg, gamers, devs, game design, game dev, unity, unreal engine, godot, retro, arcade, emulator, review^0.5'],
    ['sports', 'Sports', 'sport, sports^2, football^2, soccer^2, basketball^2, baseball^2, hockey^2, tennis^2, golf^2, cricket^2, rugby^2, boxing^2, mma, ufc^3, wrestling, wwe, formula 1^2, f1^2, nascar, marathon, olympics^3, olympic^2, world cup^3, champions league^3, premier league^3, la liga, nba^3, nfl^3, mlb^3, nhl^3, fifa, uefa, super bowl^3, playoffs^2, playoff, finals, championship, tournament, league, season, match, matches, game highlights, highlights^2, goal, goals, touchdown, quarterback, striker, goalkeeper, midfielder, defender, coach, manager, referee, transfer, transfers, draft, trade, roster, athlete^2, athletes, player, players, team, teams, win, victory, defeat, score, scored, lebron, messi^2, ronaldo^2, curry, mahomes, federer, nadal, djokovic, serena, tyson, mcgregor, jordan, kobe, stadium, fans, training, workout, gym, fitness, crossfit, swimming, cycling, tour de france, athletics, track, sprint, gymnastics, skiing, skateboarding, surfing, climbing, press conference, postgame, recap, fantasy'],
    ['health', 'Health & Wellness', 'inflammation^2, foods that, superfoods, anti inflammatory, health^2, healthy, wellness^2, medicine, medical^2, doctor^2, physician, nurse, hospital, clinic, patient, patients, disease, illness, symptoms, diagnosis, treatment^2, therapy, cure, vaccine, vaccination, covid, pandemic, cancer^2, diabetes^2, heart disease, blood pressure, cholesterol, immune system, immunity, inflammation, hormones, testosterone, sleep^2, insomnia, stress, anxiety, depression, mental health^3, meditation^2, mindfulness, yoga^2, pilates, exercise, workout, fitness, strength training, cardio, weight loss^3, diet^2, nutrition^2, nutritionist, vitamins, supplements, protein, calories, keto, fasting, intermittent fasting, gut health, microbiome, longevity^2, aging, anti aging, biohacking, skin care, dermatologist, chronic, pain, back pain, injury, physical therapy, rehab, recovery, surgery, fda, who, clinical trial, side effects, dosage, drug, drugs, pharmaceutical, medication, doctors, self care, burnout, habits, morning routine, wellbeing, hydration, yoga^3, stretch^2, stretching^2, pose^2, poses^2, posture, breathe^2, breathing^2, inhale, exhale, spine, muscles, flexibility, namaste, yoga mat, gentle, relax^1.5, relaxation, flow, balance, hips, shoulders, knees, core, mobility, soreness, tension'],
    ['food', 'Food & Drink', 'cheeseburger^2, hamburger, hot dog, fries, bacon, eggs, chicken^1.5, beef, pork, fish tacos, shrimp, lamb, tofu, mushroom, tomato, potato, garlic, onion, lemon, apple pie, pie, brownie, donut, pancake, waffle, smoothie, juice, homemade, food^1.5, recipe^3, recipes^3, cook^2, cooking^2, cooks, chef^2, kitchen^2, bake^2, baking^2, baker, bakery, bread, sourdough^2, pasta^2, pizza^2, burger, burgers, steak, bbq, barbecue, grill, grilling, smoker, sandwich, soup, salad, curry, ramen, sushi^2, taco, tacos, noodles, rice, dumpling, dumplings, cheese, butter, chocolate, dessert^2, cake, cookies, cookie, pastry, croissant, ice cream, breakfast, lunch, dinner, brunch, snack, snacks, meal, meals, meal prep, ingredient, ingredients, flavor, flavour, taste, tasting, delicious, spicy, vegan, vegetarian, gluten free, restaurant^2, michelin, street food^2, food tour, mukbang, eating, eat, foodie, cuisine^2, italian, french, japanese, mexican, thai, korean, indian, chinese food, wine^2, beer^2, cocktail^2, cocktails, whiskey^2, bourbon, coffee^2, espresso, barista, tea, brewing, brewery, distillery, bartender, sommelier, mixology, oven, skillet, air fryer, instant pot, knife, knives, cast iron, marinade, sauce, spices, seasoning, fermentation, kimchi, gordon ramsay, bon appetit, test kitchen, taste test, cake^2, frosting^2, buttercream^2, sieve, sift, mixer, bowl, whisk, dough^2, batter^2, flour^1.5, sugar^1.5, tablespoon, teaspoon, tbsp, tsp, cup, cups, bake^2, wedding cake^3, layers, layer cake^3, chef^2, kitchen^2, dish, dishes, plate, sauteed, simmer, roast, roasting, fry, frying, boil, sear, season, taste, texture, savory, sweet, flavors, develops recipe, recipe development, babish'],
    ['travel', 'Travel', 'travel^3, traveling, traveler, travelling, trip^2, trips, vacation^2, holiday, holidays, tour, tourist, tourists, tourism, destination, destinations, itinerary^2, backpacking^2, backpacker, hostel, hotel^2, hotels, resort, airbnb, flight^2, flights, airline, airlines, airport, business class, first class, layover, passport, visa, cruise^2, road trip^3, train, rail, railway, sleeper train, bus, ferry, adventure, explore, exploring, exploration, wanderlust, nomad, digital nomad, expat, abroad, island, islands, beach, beaches, mountain, mountains, hiking, trek, trekking, camping, safari, city guide, travel guide^3, things to do, hidden gems, bucket list, budget travel, solo travel, luxury, japan^1.5, tokyo, kyoto, paris, london, rome, italy, spain, barcelona, greece, santorini, iceland, thailand, bali, vietnam, mexico, peru, patagonia, morocco, egypt, dubai, istanbul, new york, nyc, hawaii, alaska, switzerland, norway, scotland, australia, new zealand, canada, 24 hours in, days in, week in, weekend in, local food, culture shock, souvenir, landmarks, sightseeing'],
    ['home-design', 'Home & Design', 'diy^3, do it yourself, woodworking^3, woodworker, woodwork, carpentry, carpenter, workshop, furniture^2, table, chair, desk, shelf, shelves, cabinet, cabinets, build^1, building, built, renovation^3, renovate, remodel^3, remodeling, makeover, flip, house flip, fixer upper, home improvement^2, repair, fix, fixing, plumbing, plumber, electrician, wiring, drywall, paint, painting, wallpaper, tile, tiling, flooring, hardwood, deck, patio, fence, roof, roofing, insulation, windows, doors, kitchen remodel, bathroom, bedroom, living room, interior design^3, interior, decor^2, decorating, decorate, home decor^3, minimalist, minimalism, organize, organizing, declutter, declutter, storage, apartment, apartment tour^2, house tour^2, tiny house^3, tiny home, cabin, small space, landscaping, garden^2, gardening^2, raised bed, backyard, lawn, plants, houseplants, tools^1.5, power tools, table saw, router, chisel, hand plane, joinery, dovetail, lumber, plywood, epoxy, resin, welding, metalworking, blacksmith, leather, leatherwork, sewing, knitting, crochet, quilting, embroidery, crafts, craft, handmade, upcycle, thrift flip, 3d printing, 3d printer, maker, workbench, project, ikea hack, house, door^1.5, doors^1.5, door jamb^3, jamb^2, trim^1.5, molding, moulding, caulk, sanding, sandpaper, screws, screw, hammer, drill, studs, putty, primer, nail gun, hardware, install^1.5, installation, finish, stain, varnish, saw, framing, frame, hinge, hinges, wall, walls, ceiling, old house^3, handyman, contractor, repairs^1.5, mortise, shim'],
    ['style-beauty', 'Style & Beauty', 'fashion^3, style^2, outfit^3, outfits^3, ootd, lookbook, haul^2, clothing, clothes, wardrobe^2, closet, capsule wardrobe, streetwear, sneakers^2, shoes, boots, jacket, jeans, dress, dresses, suit, tailoring, menswear^2, womenswear, designer, luxury, gucci, prada, chanel, louis vuitton, nike, adidas, runway, fashion week^3, model, models, trend, trends, trending, thrift, thrifting, vintage, accessories, jewelry, watch, handbag, bag, makeup^4, look, looks, make up, beauty^3, skincare^3, skin care, cosmetics, foundation, lipstick, mascara, eyeshadow, concealer, blush, contour, tutorial^0.5, get ready with me^3, grwm, glam, glow up, routine, morning routine, night routine, moisturizer, serum, sunscreen, retinol, acne, hair^2, haircut, hairstyle, hair color, hair care, curly hair, braids, wig, nails, nail art, manicure, fragrance, perfume, cologne, grooming, barber, beard, shave, sephora, ulta, drugstore, dupe, dupes, aesthetic, glamour, red carpet, met gala, stylist'],
    ['education-how-to', 'Education & How-To', 'how to^3, tutorial^1, guide^2, beginner, beginners, learn^2, learning, lesson^2, lessons, course^2, class, classes, teach, teacher, teaching, tutor, tutoring, student, students, school, college, university, exam, exams, test prep, sat, gre, homework, study, studying, study tips^3, note taking, productivity, memory, memorize, speed reading, language learning^3, learn spanish, learn english, grammar, vocabulary, pronunciation, fluent, fluency, ielts, toefl, step by step^3, steps, tips, tricks, hacks, tip, trick, basics^2, basic, fundamentals, introduction, intro, crash course^3, masterclass, workshop, walkthrough, explained simply, explained, explainer, cheat sheet, mistakes, common mistakes, dos and donts, checklist, setup, install, configure, troubleshoot, troubleshooting, fix, solve, solution, calculus, algebra, geometry, statistics, excel, spreadsheet, powerpoint, photoshop, premiere, figma, coding tutorial, career, resume, interview, interview tips, job interview, skill, skills, practice, improve, master, mastering, khan academy, ted ed, curriculum, scholarship, admissions, degree'],
    ['automotive', 'Automotive', 'car^2, cars^2, automotive^3, automobile, vehicle, vehicles, truck, trucks, suv, sedan, coupe, hatchback, pickup, van, minivan, motorcycle^2, motorbike, bike, scooter, engine^2, motor, horsepower^2, torque, turbo, supercharged, transmission, manual, automatic, gearbox, brakes, suspension, tires, tire, wheels, exhaust, drivetrain, awd, rwd, fwd, v8^2, v6, diesel, hybrid, electric vehicle^3, ev^2, evs, tesla^2, rivian, lucid, charging, charger, range, battery, ford^2, chevrolet, toyota^2, honda, nissan, subaru, mazda, bmw^2, mercedes^2, audi^2, porsche^3, ferrari^3, lamborghini^3, mclaren, bugatti, aston martin, volkswagen, volvo, jeep, dodge, mustang, corvette, camaro, supra, gtr, miata, civic, test drive^3, road test, car review^3, 0 60, track day, drag race, drifting, racing, rally, formula 1, motorsport, dyno, tuning, modified, restoration, classic car^3, muscle car, barn find, junkyard, mechanic, repair, maintenance, oil change, dealership, used car, car buying, lease, towing, off road, offroad, 4x4, overlanding, camper, rv, top gear, doug demuro, regular car reviews'],
    ['nature-environment', 'Nature & Environment', 'nature^3, environment^2, environmental^2, climate^2, climate change^3, global warming^3, carbon, carbon emissions, emissions^2, greenhouse gas, fossil fuels^2, renewable^2, renewable energy^3, solar^2, wind power, wind turbine, hydropower, geothermal, nuclear power, energy transition, net zero, sustainability^2, sustainable, recycling, plastic, plastic pollution, pollution^2, waste, landfill, ocean^2, oceans, sea, marine, coral reef, whale, whales, shark, sharks, dolphin, fish, fishing, wildlife^3, animal^1.5, animals, bird, birds, birdwatching, bear, bears, wolf, wolves, lion, lions, elephant, elephants, tiger, tigers, gorilla, penguin, insects, bees, butterfly, endangered, endangered species, extinction^2, conservation^3, biodiversity, ecosystem^2, habitat, rainforest^2, amazon rainforest, forest, forests, deforestation^2, jungle, wilderness, national park, glacier, glaciers, arctic, antarctica, ice cap, sea level, drought, wildfire, flood, river, rivers, lake, desert, savanna, tundra, reef, planet, earth, natural world, david attenborough^3, bbc earth, planet earth, documentary, ecology, ecologist, geology, weather, storm, hurricane, tornado, farming, agriculture, regenerative, organic, permaculture, composting'],
    ['comedy', 'Comedy & Satire', 'comedy^3, comedian^3, comedians, funny^3, humor^2, humour, hilarious^2, joke^2, jokes^2, punchline, stand up^3, standup^3, stand-up, sketch^3, sketches, skit^2, parody^3, satire^3, satirical, spoof, roast^2, roasts, impressions, impression, improv^2, snl, saturday night live^3, late night, talk show, monologue, the daily show, last week tonight, colbert, jimmy fallon, kimmel, conan, trevor noah, john oliver^2, jon stewart, dave chappelle, bo burnham, kevin hart, nate bargatze, netflix special, comedy special^3, laugh, laughing, laughs, lol, memes, meme^2, prank^2, pranks, pranking, fail, fails, bloopers, blooper, bloopers, gag, gags, absurd, absurdist, ridiculous, silly, cringe, awkward, try not to laugh, offensive, dark humor, deadpan, sarcasm, satirist, onion, the onion, babylon bee, clown, funniest, try not to, vine, shorts, challenge, reaction, mock, mocking, spoofing, tweets, cursed'],
    ['personal-finance', 'Personal Finance', 'personal finance^3, money^2, budget^1.5, budgeting^1.5, budget planner^3, saving^2, savings^2, save money^3, spend, spending, frugal^2, frugality, debt^3, debt free, student loans, credit card^3, credit cards, credit score^3, loan, loans, mortgage^3, rent, renting, retire, retirement^3, 401k^3, ira, roth ira^3, pension, social security, index fund^3, index funds, etf, etfs, vanguard, fidelity, schwab, investing^2, invest^2, investor, stocks, bonds, dividend, dividends, portfolio, compound interest^3, compound, net worth^2, passive income^3, side hustle^3, side income, financial independence^3, fire movement, early retirement, millionaire^2, wealth^2, wealthy, rich, poor, paycheck, salary, raise, negotiate, taxes, tax return, tax refund, tax deduction, deductible, emergency fund^3, insurance, health insurance, life insurance, estate, will, trust, bank, banking, high yield savings, apy, interest rate, crypto, bitcoin, ethereum, financial advice, financial literacy, financial advisor, real estate investing, rental property, landlord, house hacking, down payment, first time homebuyer, afford, cost of living, inflation, paycheck to paycheck, ramit sethi, dave ramsey, graham stephan'],
    ['religion', 'Religion & Spirituality', 'religion^3, religious^2, spirituality^3, spiritual^2, faith^2, god^2, jesus^3, christ^2, christian^2, christianity^3, christians, bible^3, biblical, scripture^2, gospel^2, church^2, churches, pastor^2, priest, bishop, pope^2, vatican, catholic^2, catholicism, protestant, orthodox, evangelical, mormon, lds, baptist, sermon^3, preach, preaching, prayer^2, pray, praying, worship^2, hymn, psalm, psalms, testimony, salvation, sin, heaven, hell, angel, angels, demon, devil, satan, resurrection, easter, christmas, apostle, paul, moses, abraham, genesis, revelation, apocalypse, theology^3, theologian, apologetics, atheism, atheist, agnostic, islam^3, muslim^2, muslims, quran^3, allah, prophet, mosque, ramadan, hajj, sharia, judaism^3, jewish, jews, torah^2, talmud, rabbi, synagogue, hebrew, hinduism^3, hindu, krishna, vedas, buddhism^3, buddhist, buddha^2, zen, dharma, karma, nirvana, monk, monastery, meditation, mysticism, mystic, soul, afterlife, divine, sacred, holy, miracle, miracles, cult, ritual, pilgrimage, tarot, astrology, horoscope, manifesting, spirit, paganism, shamanism'],
  ];

  // Title cues: [category id, regex, bonus]
  const TITLE_PATTERNS = [
    ['personal-essay', /^why i\b/i, 3], ['personal-essay', /\bmy (story|journey|experience|life|year|week|first)\b/i, 3],
    ['personal-essay', /\bi (quit|left|tried|spent|lived|moved|survived|stopped|gave up|lost|miss|regret)\b/i, 2.5],
    ['personal-essay', /\bwhat i (learned|wish)\b/i, 3], ['personal-essay', /\b(story ?time|vlog|life update|day in my life)\b/i, 3],
    ['opinion', /\breact(s|ion|ing)?\b/i, 3], ['opinion', /\bhot take\b|\bunpopular opinion\b|\bmy (take|thoughts|opinion)\b/i, 3],
    ['opinion', /\bwhy .{2,50} (is|are) (wrong|overrated|underrated|broken|dead|failing|a (scam|lie|joke))\b/i, 3],
    ['opinion', /\bthe problem with\b|\bwe need to talk\b|\b(rant|callout|call out)\b/i, 3],
    ['education-how-to', /\bhow to\b/i, 3], ['education-how-to', /\b(tutorial|beginner'?s? guide|for beginners|crash course|step[- ]by[- ]step)\b/i, 3],
    ['education-how-to', /\b(\d+|\w+) (tips|tricks|mistakes|steps) (for|to|you)\b/i, 1.5],
    ['comedy', /\b(parody|sketch|stand-?up|roast|spoof|try not to laugh)\b/i, 3],
    ['world-news', /\bbreaking( news)?\b|\blive updates\b|\bwhat'?s happening in\b/i, 3],
    ['film-tv', /\b(official )?(trailer|teaser)\b/i, 2], ['film-tv', /\bending explained\b|\bseason \d+\b|\bepisode \d+\b|\bs\d+e\d+\b/i, 2.5],
    ['music', /\b(official (music )?video|official audio|lyric video|live (at|from|in)|full album)\b/i, 3],
    ['gaming', /\b(let'?s play|gameplay|walkthrough|speedrun|playthrough)\b/i, 3],
    ['automotive', /\b(test drive|first drive|car review)\b/i, 3],
    ['personal-finance', /\b(retire|retirement|index funds?|passive income|side hustle|credit score)\b/i, 1.5],
    ['sports', /\b(highlights|full match|post[- ]?game|vs\.?)\b/i, 1.5],
    ['travel', /\b(travel (guide|vlog)|\d+ (days|hours) in|things to do in|road trip)\b/i, 3],
    ['food', /\b(recipe|taste test|what i eat)\b/i, 2.5],
    ['style-beauty', /\b(get ready with me|grwm|outfit|haul|skincare routine)\b/i, 3],
  ];

  const compiled = [];
  const index = new Map();
  const CATEGORIES = RAW.map(([id, label, spec], ci) => {
    const keywords = {};
    const stemmed = new Map();
    for (const part of spec.split(',')) {
      const m = part.trim().match(/^(.+?)(?:\^([\d.]+))?$/);
      if (!m || !m[1]) continue;
      const phrase = m[1].trim();
      const words = analyze(phrase.replace(/[^\p{L}\p{N}\s'’-]/gu, ' ').replace(/-/g, ' ')).map((t) => t.s);
      if (!words.length || words.length > 2) continue;
      const key = words.join(' ');
      const w = m[2] ? parseFloat(m[2]) : (words.length > 1 ? 2 : 1);
      keywords[phrase] = w;
      if (!stemmed.has(key) || stemmed.get(key) < w) stemmed.set(key, w);
    }
    compiled.push(stemmed);
    for (const [k, w] of stemmed) {
      if (!index.has(k)) index.set(k, []);
      index.get(k).push([ci, w]);
    }
    return Object.freeze({ id, label, keywords: Object.freeze(keywords) });
  });
  Object.freeze(CATEGORIES);

  const MUSIC_INDEX = CATEGORIES.findIndex((c) => c.id === 'music');
  const TRANSCRIPT_MULT = CATEGORIES.map((c) => TRANSCRIPT_CATEGORY_MULT[c.id] ?? 1);
  const PATTERNS = TITLE_PATTERNS.map(([id, re, b]) => [CATEGORIES.findIndex((c) => c.id === id), re, b]);

  function lengthNorm(n) {
    return 1 / (1 + Math.log(1 + n / 100));
  }

  // Tokenising and bigram counting dominate the cost on long transcripts, so classify() shares one pass with buildVector().
  function prepare(text, surface, sparse) {
    const toks = analyze(text);
    return { n: toks.length, counts: toks.length ? countTerms(toks, surface, sparse) : null };
  }

  function fieldScores(prep, weight, normalise, scores, mult) {
    if (!prep.n) return;
    const norm = normalise ? lengthNorm(prep.n) : 1;
    for (const [term, c] of prep.counts) {
      const hits = index.get(term);
      if (!hits) continue;
      const tf = 1 + Math.log(c);
      for (const [ci, w] of hits) scores[ci] += w * tf * weight * norm * (mult ? mult[ci] : 1);
    }
  }

  // Repeated 4-grams and music cues separate lyrics from speech; topical words in a song ("game", "play") are noise.
  function lyricsSignal(text) {
    const words = (text.toLowerCase().replace(/['’`]/g, '').match(/[\p{L}\p{N}]+/gu) || []).slice(0, 8000);
    if (words.length < 40) return false;
    const grams = new Map();
    for (let i = 0; i + 3 < words.length; i++) {
      const k = words[i] + ' ' + words[i + 1] + ' ' + words[i + 2] + ' ' + words[i + 3];
      grams.set(k, (grams.get(k) || 0) + 1);
    }
    let rep = 0, n = 0;
    for (const c of grams.values()) { n += c; if (c > 1) rep += c; }
    const repRatio = rep / Math.max(1, n);
    const cues = (text.match(/[♪♫]|\[(?:music|singing|chorus)\]/gi) || []).length;
    const ttr = new Set(words).size / words.length;
    return repRatio >= 0.28 || (cues / words.length >= 0.008 && repRatio >= 0.1) || (words.length < 600 && ttr < 0.3 && repRatio >= 0.15);
  }

  function classify({ title = '', description = '', transcriptText = '', channel = '' } = {}) {
    const scores = new Array(CATEGORIES.length).fill(0);
    const surface = new Map();
    const pTitle = prepare(title, surface), pDesc = prepare(description, surface, true);
    fieldScores(pTitle, TITLE_W, false, scores);
    fieldScores(pDesc, DESC_W, true, scores);
    const transcript = String(transcriptText || '').slice(0, MAX_TRANSCRIPT_CHARS);
    const lyrics = transcript.length > 0 && lyricsSignal(transcript);
    const tScores = new Array(CATEGORIES.length).fill(0);
    const pTrans = prepare(transcript, surface, true);
    fieldScores(pTrans, TRANS_W, true, tScores, TRANSCRIPT_MULT);
    tScores.forEach((v, i) => { scores[i] += lyrics ? (i === MUSIC_INDEX ? v : v * LYRICS_OTHER_MULT) : v; });
    if (lyrics) scores[MUSIC_INDEX] += LYRICS_MUSIC_BOOST;
    fieldScores(prepare(channel, surface), CHANNEL_W, false, scores);
    for (const [ci, re, bonus] of PATTERNS) if (re.test(title)) scores[ci] += bonus;

    let best = -1, second = -1;
    for (let i = 0; i < scores.length; i++) {
      if (best < 0 || scores[i] > scores[best]) { second = best; best = i; }
      else if (second < 0 || scores[i] > scores[second]) second = i;
    }
    const top = scores[best], runner = second >= 0 ? scores[second] : 0;
    const out = {};
    CATEGORIES.forEach((c, i) => { out[c.id] = Math.round(scores[i] * 1000) / 1000; });

    const vec = vectorFrom(pTitle, pDesc, pTrans);
    const winner = top >= MIN_SCORE ? best : -1;
    const keywords = [];
    const seen = new Set();
    const pick = (term) => {
      const shown = surface.get(term) || term;
      if (!seen.has(shown)) { seen.add(shown); keywords.push(shown); }
    };
    if (winner >= 0) {
      const inCat = Object.keys(vec).filter((t) => compiled[winner].has(t));
      inCat.sort((a, b) => vec[b] - vec[a] || (a < b ? -1 : 1));
      inCat.slice(0, 4).forEach(pick);
    }
    Object.keys(vec).sort((a, b) => vec[b] - vec[a] || (a < b ? -1 : 1)).forEach((t) => {
      if (keywords.length >= 8) return;
      if (t.includes(' ') || !keywords.some((k) => k.split(' ').includes(surface.get(t) || t))) pick(t);
    });
    keywords.length = Math.min(keywords.length, 8);

    if (winner < 0) {
      return { category: FALLBACK.id, label: FALLBACK.label, confidence: 0.1, scores: out, keywords };
    }
    const margin = (top - runner) / (top + 1);
    const strength = top / (top + 4);
    const confidence = Math.round(Math.min(1, Math.max(0, 0.6 * margin + 0.4 * strength)) * 1000) / 1000;
    return { category: CATEGORIES[best].id, label: CATEGORIES[best].label, confidence, scores: out, keywords };
  }

  const COMMON = new Set((
    'video videos people time year years day days thing today thanks thank watch channel subscribe friends guys work working works ' +
    'life world lot lots point part place case fact kind sort long different important able every always never maybe probably ' +
    'something someone everything anything nothing today tonight tomorrow yesterday question questions answer talk talking ' +
    'start started starting end ended give find found feel tell told ask try tried call called keep put show shown mean means ' +
    'bit pretty quite around another real actual people man woman guy company number problem system able high low old young ' +
    'next last later early late sure true false enough far home help change play played live lives run running ran turn ' +
    'happen happened happens seem seems become became little left away'
  ).split(/\s+/).map(stem));

  // Topical vocabulary is what makes two videos about the same subject overlap; names and filler overlap by accident.
  const LEXICON_VECTOR_BOOST = 1.7;

  function idf(term) {
    if (term.includes(' ')) {
      const [a, b] = term.split(' ');
      return 1.3 * Math.min(idf(a), idf(b)) + (index.has(term) ? 0.5 : 0.1);
    }
    if (COMMON.has(term)) return 0.3;
    const base = 0.8 + 0.05 * Math.min(term.length, 12);
    return index.has(term) ? (base + 0.5) * LEXICON_VECTOR_BOOST : base;
  }

  function vectorFrom(pTitle, pDesc, pTrans) {
    const tf = new Map();
    const add = (prep, weight, normalise) => {
      if (!prep.n) return;
      const norm = normalise ? lengthNorm(prep.n) * 1.5 : 1;
      for (const [t, c] of prep.counts) {
        if (t.includes(' ')) {
          const [a, b] = t.split(' ');
          if (COMMON.has(a) || COMMON.has(b)) continue;
          if (c < 2 && weight < TITLE_W && !index.has(t)) continue;
        }
        if (c < 2 && weight <= TRANS_W && !index.has(t)) continue;
        tf.set(t, (tf.get(t) || 0) + weight * norm * c);
      }
    };
    add(pTitle, TITLE_W, false);
    add(pDesc, DESC_W, true);
    add(pTrans, TRANS_W, true);
    const weighted = [];
    for (const [t, v] of tf) {
      if (/^\d+$/.test(t)) continue;
      weighted.push([t, Math.log(1 + v) * idf(t)]);
    }
    weighted.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    const top = weighted.slice(0, MAX_VECTOR_TERMS);
    let sq = 0;
    for (const [, v] of top) sq += v * v;
    const len = Math.sqrt(sq) || 1;
    const vec = {};
    for (const [t, v] of top) {
      const r = Math.round((v / len) * 1000) / 1000;
      if (r > 0) vec[t] = r;
    }
    return vec;
  }

  function buildVector({ title = '', description = '', transcriptText = '' } = {}) {
    return vectorFrom(prepare(title), prepare(description, null, true), prepare(String(transcriptText || '').slice(0, MAX_TRANSCRIPT_CHARS), null, true));
  }

  function similarity(a, b) {
    if (!a || !b) return 0;
    let dot = 0, na = 0, nb = 0;
    for (const k in a) { na += a[k] * a[k]; if (b[k]) dot += a[k] * b[k]; }
    for (const k in b) nb += b[k] * b[k];
    if (!na || !nb) return 0;
    return Math.max(0, Math.min(1, dot / Math.sqrt(na * nb)));
  }

  // Below this, shared vocabulary is incidental; callers fill the remainder from other sources.
  const MIN_COSINE = 0.08;
  const MIN_COSINE_CROSS_CATEGORY = 0.12;
  const SAME_CATEGORY_BONUS = 0.15;
  const TARGET_CHANNEL_PENALTY = 0.1;
  const PICKED_CHANNEL_PENALTY = 0.12;

  function findSimilar(target, candidates, { limit = 3 } = {}) {
    if (!target || !Array.isArray(candidates) || limit <= 0) return [];
    const pool = [];
    candidates.forEach((c, idx) => {
      if (!c || !c.vector || c.videoId === target.videoId) return;
      const cos = similarity(target.vector, c.vector);
      const sameCat = !!c.category && c.category !== FALLBACK.id && c.category === target.category;
      if (cos < (sameCat ? MIN_COSINE : MIN_COSINE_CROSS_CATEGORY)) return;
      pool.push({ c, idx, base: cos + (sameCat ? SAME_CATEGORY_BONUS : 0) });
    });
    const picked = [];
    const pickedChannels = new Map();
    while (picked.length < limit && pool.length) {
      let bi = -1, bs = -Infinity;
      for (let i = 0; i < pool.length; i++) {
        const { c, idx, base } = pool[i];
        let s = base;
        if (c.channel) {
          if (c.channel === target.channel) s -= TARGET_CHANNEL_PENALTY;
          s -= PICKED_CHANNEL_PENALTY * (pickedChannels.get(c.channel) || 0);
        }
        pool[i].s = s;
        if (s > bs + 1e-12 || (Math.abs(s - bs) <= 1e-12 && idx < pool[bi].idx)) { bs = s; bi = i; }
      }
      const [chosen] = pool.splice(bi, 1);
      picked.push(chosen.c);
      if (chosen.c.channel) pickedChannels.set(chosen.c.channel, (pickedChannels.get(chosen.c.channel) || 0) + 1);
    }
    return picked;
  }

  const BOILERPLATE_LINE = /\b(subscribe|sponsor(ed|ship)?|patreon|ko-?fi|merch|follow me|follow us|link in (the )?(description|bio)|business inquir|use code|promo code|discount|affiliate|instagram|twitter|tiktok|facebook|discord|newsletter|all rights reserved|copyright|check out my|thanks for watching|smash (the )?like|hit the bell|notification)/i;
  const FILLER_PHRASES = /\b(?:hey|hi|hello)\s+(?:guys|everyone|everybody|friends|folks)\b[,.!]?\s*(?:welcome\s+back\s+(?:to\s+(?:the|my|our)\s+channel)?[,.!]?)?|\bwelcome\s+(?:back\s+)?to\s+(?:the|my|our)\s+channel\b[,.!]?|\b(?:please\s+|dont\s+forget\s+to\s+|don't\s+forget\s+to\s+)?(?:like|smash\s+the\s+like\s+button)?,?\s*(?:and\s+)?subscribe(?:\s+to\s+(?:the|my|our)\s+channel)?\b[,.!]?/gi;

  // Manual captions and ASR often have no terminators for thousands of characters, so fall back to clauses, then word windows.
  function splitChunks(t, maxChars) {
    const limit = Math.max(120, maxChars * 1.5);
    const out = [];
    for (const sentence of t.split(/(?<=[.!?])\s+/)) {
      if (sentence.length <= limit) { out.push(sentence); continue; }
      for (const clause of sentence.split(/(?<=[,;:])\s+/)) {
        if (clause.length <= limit) { out.push(clause); continue; }
        const words = clause.split(' ');
        let cur = '';
        for (const w of words) {
          if (cur && cur.length + w.length + 1 > limit / 1.5) { out.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w;
        }
        if (cur) out.push(cur);
      }
    }
    return out;
  }

  function makeSnippet(text, maxChars = 220) {
    if (!text) return '';
    const CHAPTER_LINE = /^\s*[(\[]?\d{1,2}:\d{2}(?::\d{2})?[)\]]?[\s\-–—:]+\S+(?:\s+\S+){0,5}\s*$/;
    // Long lines are whole transcripts with no newlines; dropping one for a single "patreon" would erase everything.
    const lines = String(text).slice(0, 30000).split(/\r?\n+/).filter((l) => (l.length > 400 || !BOILERPLATE_LINE.test(l)) && !CHAPTER_LINE.test(l));
    let t = lines.join(' ')
      .replace(/https?:\/\/\S+|www\.\S+/gi, ' ')
      .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, ' ')
      .replace(/\[[^\]]{0,60}\]|\((?:music|applause|laughter|laughs|inaudible|silence)\)|[♪♫]+/gi, ' ')
      .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ')
      .replace(/\s+/g, ' ');
    t = t.replace(/(^|\s)>>\s*/g, '$1').replace(/(^|\s)-\s+(?=\S)/g, '$1').replace(/\s+/g, ' ').trim();
    t = splitChunks(t, maxChars).filter((c) => !BOILERPLATE_LINE.test(c)).join(' ');
    t = t.replace(FILLER_PHRASES, ' ').replace(/\s+/g, ' ').replace(/^[\s,.\-–—:;!?]+/, '').trim();
    if (!t) return '';
    if (t.length <= maxChars) return t;
    const window = t.slice(0, maxChars);
    let end = -1;
    const re = /[.!?]["')\]]?(?=\s|$)/g;
    let m;
    while ((m = re.exec(window))) end = m.index + m[0].length;
    if (end >= maxChars * 0.5) return window.slice(0, end).trim();
    let cut = window.lastIndexOf(' ');
    if (t[maxChars] === ' ') cut = maxChars;
    if (cut < maxChars * 0.5) cut = maxChars;
    return window.slice(0, cut).replace(/[\s,;:\-–—]+$/, '') + '…';
  }

  return { CATEGORIES, FALLBACK, tokenize, classify, buildVector, similarity, findSimilar, makeSnippet };
})();

if (typeof module !== 'undefined') module.exports = YTA.classifier;
