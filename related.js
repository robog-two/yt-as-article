globalThis.YTA = globalThis.YTA || {};

YTA.related = (() => {
  const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
  const MAX_QUEUE = 15;

  function text(node) {
    if (!node) return '';
    if (typeof node === 'string') return node;
    if (typeof node.simpleText === 'string') return node.simpleText;
    if (typeof node.content === 'string') return node.content;
    if (Array.isArray(node.runs)) return node.runs.map((r) => r.text || '').join('');
    return '';
  }

  function fromCompact(r) {
    return {
      videoId: r.videoId,
      title: text(r.title).trim(),
      channel: text(r.longBylineText || r.shortBylineText || r.ownerText).trim(),
      publishedText: text(r.publishedTimeText).trim(),
    };
  }

  // m.youtube.com (MWEB) renders related and search rows as videoWithContextRenderer.
  function fromWithContext(r) {
    return {
      videoId: r.videoId,
      title: text(r.headline || r.title).trim(),
      channel: text(r.shortBylineText || r.longBylineText || r.ownerText).trim(),
      publishedText: text(r.publishedTimeText).trim(),
    };
  }

  function fromLockup(l) {
    if (l.contentType && l.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') return null;
    const meta = l.metadata?.lockupMetadataViewModel;
    const rows = meta?.metadata?.contentMetadataViewModel?.metadataRows || [];
    const channel = text(rows[0]?.metadataParts?.[0]?.text);
    const published = rows
      .flatMap((row) => row.metadataParts || [])
      .map((p) => text(p.text))
      .find((t) => /\bago\b/i.test(t));
    return {
      videoId: l.contentId,
      title: text(meta?.title).trim(),
      channel: channel.trim(),
      publishedText: (published || '').trim(),
    };
  }

  function collect(items, out) {
    for (const item of items || []) {
      if (!item || typeof item !== 'object') continue;
      if (item.compactVideoRenderer) out.push(fromCompact(item.compactVideoRenderer));
      else if (item.videoWithContextRenderer) out.push(fromWithContext(item.videoWithContextRenderer));
      else if (item.lockupViewModel) out.push(fromLockup(item.lockupViewModel));
      else if (item.itemSectionRenderer) collect(item.itemSectionRenderer.contents, out);
      else if (item.compactAutoplayRenderer) collect(item.compactAutoplayRenderer.contents, out);
    }
  }

  function extractRelatedVideos(ytInitialData) {
    const results = ytInitialData?.contents?.twoColumnWatchNextResults?.secondaryResults?.secondaryResults?.results
      || ytInitialData?.contents?.singleColumnWatchNextResults?.results?.results?.contents;
    const raw = [];
    try {
      collect(results, raw);
    } catch (e) {
      console.warn('[Related] extract failed:', e.message);
    }
    const seen = new Set();
    return raw.filter((v) => {
      if (!v || !VIDEO_ID.test(v.videoId || '') || !v.title || seen.has(v.videoId)) return false;
      seen.add(v.videoId);
      return true;
    });
  }

  function categoryOf(video) {
    try {
      const c = globalThis.YTA?.classifier?.classify?.({ title: video.title, channel: video.channel });
      return c ? { category: c.category, label: c.label } : { category: '', label: '' };
    } catch (e) {
      return { category: '', label: '' };
    }
  }

  function rankFallback(current, related, limit = 3) {
    const clf = globalThis.YTA?.classifier;
    const candidates = (related || []).filter((v) => v && v.videoId && v.videoId !== current?.videoId && v.title);
    if (candidates.length === 0) return [];

    let curVec = null;
    let curCat = '';
    try {
      if (clf?.buildVector) {
        curVec = clf.buildVector({
          title: current.title,
          description: current.description,
          transcriptText: current.transcriptText,
        });
      }
      if (clf?.classify) {
        curCat = clf.classify({
          title: current.title,
          description: current.description,
          transcriptText: current.transcriptText,
          channel: current.channel,
        }).category;
      }
    } catch (e) {
      console.warn('[Related] classify current failed:', e.message);
    }

    const scored = candidates.map((v, index) => {
      const cat = categoryOf(v);
      let sim = 0;
      try {
        if (curVec && clf?.buildVector && clf?.similarity) {
          sim = clf.similarity(curVec, clf.buildVector({ title: v.title }));
        }
      } catch (e) {
        sim = 0;
      }
      const score = sim + (curCat && cat.category === curCat ? 0.15 : 0) - index * 0.0005;
      return { video: v, label: cat.label, score };
    });

    const picked = [];
    const channels = new Set();
    if (current?.channel) channels.add(current.channel);
    const pool = scored.slice();
    while (picked.length < limit && pool.length) {
      let best = -1;
      let bestScore = -Infinity;
      pool.forEach((s, i) => {
        const adj = s.score - (channels.has(s.video.channel) ? 0.25 : 0);
        if (adj > bestScore) {
          bestScore = adj;
          best = i;
        }
      });
      const [s] = pool.splice(best, 1);
      channels.add(s.video.channel);
      picked.push({
        videoId: s.video.videoId,
        title: s.video.title,
        channel: s.video.channel,
        categoryLabel: s.label,
      });
    }
    return picked;
  }

  function renderFurtherReading(items) {
    if (!items || items.length === 0) return null;
    const list = document.createElement('ul');
    list.className = 'yta-further-list';

    for (const item of items) {
      const li = document.createElement('li');
      li.className = 'yta-further-item';

      if (item.categoryLabel) {
        const kicker = document.createElement('div');
        kicker.className = 'yta-further-kicker';
        kicker.textContent = item.categoryLabel;
        li.appendChild(kicker);
      }

      const head = document.createElement('h3');
      head.className = 'yta-further-headline';
      const link = document.createElement('a');
      link.href = `/watch?v=${encodeURIComponent(item.videoId)}`;
      link.textContent = item.title;
      head.appendChild(link);
      li.appendChild(head);

      if (item.channel) {
        const by = document.createElement('div');
        by.className = 'yta-further-byline';
        by.textContent = `By ${item.channel}`;
        li.appendChild(by);
      }
      list.appendChild(li);
    }
    return list;
  }

  function withTimeout(promise, ms) {
    return Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);
  }

  async function populate(container, ctx) {
    try {
      const { current, related = [], limit = 3 } = ctx;
      let items = [];
      try {
        const cached = await withTimeout(globalThis.YTA?.store?.findSimilar?.(current.videoId, limit), 4000);
        if (Array.isArray(cached)) items = cached.filter((c) => c && c.videoId && c.title && c.videoId !== current.videoId);
      } catch (e) {
        console.warn('[Related] store.findSimilar failed:', e.message);
      }

      if (items.length < limit) {
        const have = new Set(items.map((i) => i.videoId));
        const fill = rankFallback(
          current,
          related.filter((r) => !have.has(r.videoId)),
          limit - items.length
        );
        items = items.concat(fill);
      }

      const body = renderFurtherReading(items.slice(0, limit));
      if (!body || !container.isConnected) {
        container.hidden = true;
        container.removeAttribute('data-state');
        return;
      }
      const label = document.createElement('h2');
      label.className = 'yta-further-label';
      label.textContent = 'Further Reading';
      container.appendChild(label);
      container.appendChild(body);
      container.setAttribute('data-state', 'ready');
    } catch (e) {
      console.error('[Related] populate failed:', e);
      container.hidden = true;
    }
  }

  function createPlaceholder() {
    const section = document.createElement('section');
    section.className = 'yta-further';
    section.setAttribute('data-state', 'loading');
    return section;
  }

  function queueRelated(related) {
    try {
      const queue = globalThis.YTA?.store?.queueForPrefetch;
      if (!queue || !related?.length) return;
      Promise.resolve(queue.call(globalThis.YTA.store, related.slice(0, MAX_QUEUE))).catch((e) =>
        console.warn('[Related] queueForPrefetch failed:', e?.message)
      );
    } catch (e) {
      console.warn('[Related] queueForPrefetch failed:', e.message);
    }
  }

  function cacheViewed(record) {
    try {
      const put = globalThis.YTA?.store?.putArticle;
      if (!put) return;
      Promise.resolve(put.call(globalThis.YTA.store, record)).catch((e) =>
        console.warn('[Related] putArticle failed:', e?.message)
      );
    } catch (e) {
      console.warn('[Related] putArticle failed:', e.message);
    }
  }

  return { extractRelatedVideos, rankFallback, renderFurtherReading, populate, createPlaceholder, queueRelated, cacheViewed };
})();

if (typeof module !== 'undefined') module.exports = YTA.related;
