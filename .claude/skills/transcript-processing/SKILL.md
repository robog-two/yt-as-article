---
name: transcript-processing
description: How transcript XML is parsed, grouped by silence, and chapters are inserted
---

# Transcript Processing

## XML Format

YouTube's timedtext format:
```xml
<p t="0" d="3560">
  <s>First segment text</s>
  <s t="440"> more text after offset</s>
</p>
```

- `t` = start time in milliseconds
- `d` = duration in milliseconds  
- `<s>` = segment with optional `t` (offset within paragraph)

## Parsing Pipeline

### Step 1: Extract from XML
```javascript
const segments = [];
const pRegex = /<p\s+t="(\d+)"\s+d="(\d+)"[^>]*>([^<]*(?:<s[^>]*>[^<]*<\/s>[^<]*)*)<\/p>/g;

while ((pMatch = pRegex.exec(xmlText)) !== null) {
  const pStart = parseInt(pMatch[1]);      // paragraph start (ms)
  const pDuration = parseInt(pMatch[2]);   // duration (ms)
  const pContent = pMatch[3];               // content with <s> tags
  
  // Extract all <s> elements
  const sRegex = /<s(?:\s+t="(\d+)")?[^>]*>([^<]*)<\/s>/g;
  let pText = '';
  
  while ((sMatch = sRegex.exec(pContent)) !== null) {
    const text = sMatch[2];
    if (text.trim()) {
      pText += text;  // concatenate segments
    }
  }
  
  if (pText.trim()) {
    segments.push({
      text: pText.trim()
        .replace(/&#39;/g, "'")      // HTML entities
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, '&'),
      offset: pStart / 1000,          // convert to seconds
      duration: pDuration / 1000
    });
  }
}
```

Result: array of `{ text, offset (s), duration (s) }`

### Step 2: Format as Article with Silence-Based Grouping

```javascript
function formatTranscriptAsArticle(transcriptData, chapters = []) {
  const content = [];
  let currentSection = null;
  let currentParagraph = '';
  let lastEndTime = 0;
  
  for (let i = 0; i < transcriptData.segments.length; i++) {
    const segment = transcriptData.segments[i];
    const startTime = segment.offset;
    
    // Check if a chapter starts at this segment
    if (chaptersBySegmentIndex.has(i)) {
      const chapter = chaptersBySegmentIndex.get(i);
      
      // Split current paragraph at last period
      const lastPeriodIndex = currentParagraph.lastIndexOf('.');
      let beforePeriod = currentParagraph;
      let afterPeriod = '';
      
      if (lastPeriodIndex !== -1 && lastPeriodIndex !== currentParagraph.length - 1) {
        beforePeriod = currentParagraph.substring(0, lastPeriodIndex + 1).trim();
        afterPeriod = currentParagraph.substring(lastPeriodIndex + 1).trim();
      }
      
      // Save partial paragraph if substantial
      if (beforePeriod && beforePeriod.length > 20) {
        if (!currentSection) {
          currentSection = { type: 'intro', paragraphs: [] };
          content.push(currentSection);
        }
        currentSection.paragraphs.push(beforePeriod);
      }
      
      // Start new chapter section
      currentSection = {
        type: 'section',
        title: chapter.title,
        timeInSeconds: chapter.timeInSeconds,
        paragraphs: []
      };
      content.push(currentSection);
      
      // CRITICAL: Carry over partial sentence, anchor lastEndTime
      currentParagraph = afterPeriod;
      lastEndTime = startTime;  // NOT 0 (prevents false silence-gap detection)
    }
    
    // Break paragraph on silence gaps > 1.5s
    const silenceGap = (startTime - lastEndTime) * 1000;  // ms
    
    if (silenceGap > 1500 && currentParagraph.trim()) {
      if (!currentSection) {
        currentSection = { type: 'intro', paragraphs: [] };
        content.push(currentSection);
      }
      currentSection.paragraphs.push(currentParagraph.trim());
      currentParagraph = '';
    }
    
    // Accumulate text
    currentParagraph += (currentParagraph ? ' ' : '') + segment.text;
    lastEndTime = segment.offset + segment.duration;
  }
  
  // Add remaining paragraph
  if (currentParagraph.trim()) {
    if (!currentSection) {
      currentSection = { type: 'intro', paragraphs: [] };
      content.push(currentSection);
    }
    currentSection.paragraphs.push(currentParagraph.trim());
  }
  
  return content;
}
```

## Key Logic: Silence-Based Grouping

**Why 1500ms?**
- Conversational speech has natural ~800-1200ms pauses between phrases
- Silence >1500ms indicates intentional break (speaker paused, new thought, topic change)
- Threshold is configurable but 1500ms is natural-sounding

**State machine**:
- Accumulate segment text until silence gap detected
- On silence: save accumulated text as paragraph, reset
- Continue until all segments processed

## Key Logic: Chapter Insertion

**Problem**: Chapters can start mid-sentence. Simply breaking there creates awkward fragments.

**Solution**: 
1. Find last period in current paragraph (sentence boundary)
2. Split into `beforePeriod` (complete sentence) and `afterPeriod` (partial)
3. Save `beforePeriod` to previous section
4. Start new chapter section
5. Resume with `afterPeriod` (which becomes next paragraph's beginning)

**Critical**: When resuming after chapter insertion, set `lastEndTime = segment.offset` (not 0).
- If `lastEndTime = 0`: the gap calculation becomes `(segment.offset - 0) * 1000`, which almost always exceeds 1500ms, causing the `afterPeriod` to be saved as its own paragraph (unwanted break)
- If `lastEndTime = segment.offset`: the gap is 0, no break, `afterPeriod` flows naturally under the new chapter heading

## Chapter Extraction

Chapters are extracted from the video description using regex:

```javascript
function extractChapters(description) {
  const chapters = [];
  const regex = /(?:^|\n|\s)(?:\d+[\.\-\s]+)?[\[\(]?(\d{1,2}):(\d{2})(?::(\d{2}))?[\]\)]?[\s\-:]*(.+?)(?=\n|$)/gm;
  
  while ((match = regex.exec(description)) !== null) {
    let timeInSeconds;
    
    if (match[3] !== undefined) {
      // HH:MM:SS format
      timeInSeconds = parseInt(match[1]) * 3600 + parseInt(match[2]) * 60 + parseInt(match[3]);
    } else {
      // MM:SS format
      timeInSeconds = parseInt(match[1]) * 60 + parseInt(match[2]);
    }
    
    let title = match[4].trim()
      .replace(/^[\d\s\(\)\-:\[\]\.]+/, '')  // remove leading timestamp chars
      .replace(/[^\w\s]/g, (c) => /\p{L}|\p{N}|\s/.test(c) ? c : '')  // keep alphanumeric+spaces
      .trim();
    
    if (title && timeInSeconds >= 0) {
      chapters.push({ timeInSeconds, title });
    }
  }
  
  // Sort by time, remove duplicates
  chapters.sort((a, b) => a.timeInSeconds - b.timeInSeconds);
  return chapters.filter((ch, i, arr) => i === 0 || arr[i-1].timeInSeconds !== ch.timeInSeconds);
}
```

Supports formats:
- `[0:00] intro`
- `(0:00) intro`
- `00:00 intro` / `00:00 - intro`
- `0:00:00 intro` (HH:MM:SS)

## Output Format

Result is array of sections:
```javascript
[
  {
    type: 'intro',
    paragraphs: ['First paragraph...', 'Second paragraph...', ...]
  },
  {
    type: 'section',
    title: 'Chapter Name',
    timeInSeconds: 60,
    paragraphs: ['Chapter content...', ...]
  },
  ...
]
```

Rendered as:
```html
<section class="yta-transcript">
  <p>First paragraph...</p>
  <p>Second paragraph...</p>
  <h2 class="yta-section-header">Chapter Name</h2>
  <p>Chapter content...</p>
  ...
</section>
```

## Common Issues & Fixes

**Issue**: Silence gap threshold too low → oversegmented paragraphs
- **Fix**: Increase to 1500ms or detect natural speech patterns

**Issue**: Silence gap threshold too high → huge paragraphs, hard to read
- **Fix**: Decrease but stay above 1200ms to avoid breaking on sentence pauses

**Issue**: Chapter inserted creates orphan sentence fragment
- **Fix**: Ensure `lastEndTime = segment.offset` when resuming after chapter

**Issue**: Chapter title extracted with timestamps or emoji
- **Fix**: Regex cleans up leading timestamps and non-alphanumeric chars

---

**Use this skill** when debugging transcript formatting, adjusting silence-gap thresholds, or understanding how chapters are detected and inserted.

## Paragraph segmentation (current — paragraphs.js)

`formatTranscriptAsArticle` delegates to `YTA.paragraphs.segment(segments, { chapters })`; the silence-gap code below it is only a fallback (CJK/space-less text, or the module missing).

1. **Clean** — drop `[Music]`/♪/(applause); `>>`, `- `, `NAME:` become speaker-change cues.
2. **Sentences** — punctuated text is split with abbreviation/decimal/initials rules. Unpunctuated ASR (<1.5 terminators per 100 words) gets pseudo-sentences from an adaptive pause threshold (0.9 × p65 of this video's gaps, clamped 0.3–1.5s) and discourse markers, 6–38 words, never breaking after dangling function words; they are capitalised and given a period.
3. **Boundary score** before each sentence = TextTiling depth (Hearst 1997; tf-idf block cosine, k=3–6) ×1.0 + normalised pause ×0.7 + discourse marker ×0.6 + speaker cue ×1.2.
4. **Choose** — exact DP per chapter section maximising Σ(score − 0.85) minus a log-length cost around 90 words (soft 40–160, hard max 220). Chapter starts are forced boundaries; a straddling sentence is never split.

All knobs live in `YTA.paragraphs.DEFAULTS`. ~40ms for a 30k-word transcript. Output shape is unchanged: `[{ type, title?, timeInSeconds?, paragraphs }]`.
