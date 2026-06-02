---
name: styling-system
description: Color palette, typography hierarchy, spacing, and filters for the literary magazine aesthetic
---

# Styling System

## Color Palette

Defined as CSS variables in `:root`:

```css
:root {
  --yta-bg: #FDF6EC;        /* ivory background (warm, off-white) */
  --yta-text: #2D2012;      /* dark brown text (readable, not pure black) */
  --yta-accent: #8B4513;    /* sienna brown (headings, borders, accents) */
  --yta-font: 'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif;
  --yta-max-width: 680px;   /* typographic measure (60-80 chars per line) */
}
```

**Rationale**:
- Palette evokes **printed magazines and newspapers** (nostalgia, literary)
- Warm tones (ivory + brown) are easier on eyes than cold tech colors
- Sufficient contrast for accessibility (WCAG AA)
- Fits the video's subject (phone addiction, offline mindfulness)

## Typography Hierarchy

| Element | Size | Weight | Color | Purpose | CSS Class |
|---------|------|--------|-------|---------|-----------|
| `h1` | 2.5rem | 700 | text | Main article title | none (direct) |
| `h2` (section) | 1.5rem | 700 | accent | Chapter/section headers | `.yta-section-header` |
| `.yta-category` | 12px | 700 | accent | "VIDEO" label above title | `.yta-category` |
| `.yta-byline` | 14px | 500 | accent | "By Author · Views · Date" | `.yta-byline` |
| `.yta-deck` | 1.1rem | — | text | Subtitle (description excerpt, italic) | `.yta-deck` |
| `p` (body) | 16px | — | text | Transcript paragraphs | `.yta-transcript p` |
| `.yta-comment-author` | 14px | 700 | accent | Comment author (uppercase) | `.yta-comment-author` |
| `.yta-comment-text` | 15px | — | text | Comment body | `.yta-comment-text` |

**Line height**: 1.8 for body (generous spacing), 1.2 for headings (tighter)

## Spacing Convention

All margins/padding use em or rem for consistency with typography scale:

### Header Sections
- `.yta-article-header`: 3rem bottom margin
- `h1`: 1.5rem bottom margin
- `.yta-deck`: 1.5rem margins
- `.yta-byline`: 1.5rem margins
- `.yta-ornament` (diamond): 2rem margins

### Transcript Section
- `.yta-transcript`: 3rem top, 0 bottom
- `.yta-transcript p`: 1.5em bottom margin (em, not rem, so scales with line height)
- `.yta-section-header`: 2.5rem top, 1.5rem bottom (with border-top separator)
- `.yta-section-header:first-of-type`: no border-top

### Comments Section
- `.yta-comments`: 3rem top margin
- `.yta-comment`: 2.5em top, 1.5em padding
- `.yta-comment-reply`: 1.5em top, 1.25em padding

### Description Section
- `.yta-about`: 4rem top, 3rem bottom, 2rem padding (top/bottom), border-top/bottom

## Visual Filters

### Thumbnail Image
```css
.yta-thumbnail {
  filter: grayscale(100%) contrast(1.15) sepia(15%);
  aspect-ratio: 16 / 9;
  object-fit: cover;
}
```

**Why this filter**:
- `grayscale(100%)` → black & white (timeless, like old newspapers)
- `contrast(1.15)` → increase contrast (more striking, helps readability)
- `sepia(15%)` → subtle warm tone (vintage newsprint aesthetic)
- Combined effect: looks like a mid-century magazine photograph

## Responsive Breakpoints

### Desktop (800px+)
- `--yta-max-width: 680px` (centered, leaves margins)
- Font size: 16px
- Full spacing (2.5rem, 3rem margins)
- Thumbnail with full border

### Tablet (600-800px)
- `--yta-max-width: 100%` (adjusts to screen)
- Font size: 15px (slightly smaller)
- Paragraph margins: 1.2em (tighter)
- Adjusted spacing

### Mobile (<600px)
- `--yta-max-width: 100%`
- Font size: base (no additional shrink, rely on responsive font)
- Full-bleed images (margin: -1rem to extend edges)
- Tighter spacing (1em padding)
- `.yta-comment-reply`: 1.5em left indent (less than desktop)

**Media query breakpoints** in CSS:
```css
@media (max-width: 800px) { /* tablet and below */ }
@media (max-width: 600px) { /* mobile */ }
```

## CSS Classes & Semantic Structure

### Layout Classes
- `#yta-wrapper` — fixed overlay, full viewport, scrollable
- `#yta-article` — centered container, max-width
- `.yta-article-header` — semantic header section
- `.yta-transcript` — section with paragraphs
- `.yta-about` — "About This Video" section
- `.yta-comments` — "Reader Responses" section

### Typography Classes
- `.yta-category` — "VIDEO" label
- `.yta-deck` — description excerpt (italicized)
- `.yta-byline` — metadata line
- `.yta-ornament` — decorative element (◆)
- `.yta-section-header` — chapter heading
- `.yta-comment-author` — comment author name
- `.yta-comment-text` — comment body

### State Classes
- `.yta-comment:last-child` — no border-bottom
- `.yta-section-header:first-of-type` — no border-top

## Design Principles

1. **Literary magazine aesthetic** — serif font, warm colors, generous whitespace
2. **Readability first** — adequate contrast, large text, generous line-height
3. **Minimal hierarchy** — few font sizes, clear distinction via size + color
4. **Responsive by default** — CSS Grid not used (simplicity), media queries for major breakpoints
5. **No dark mode** — brand is light/warm (fits content about mindfulness)
6. **Filter over re-photograph** — apply CSS filters to existing images rather than generating new assets

## Common Styling Gotchas

**Gotcha 1**: Don't use `display: none;` in CSS for interactive elements, use `visibility: hidden;` or set to empty `display`.

**Gotcha 2**: Margin collapse — nested margins can collapse unexpectedly. Use padding on containers to force spacing.

**Gotcha 3**: `max-width: 100%` on images with `aspect-ratio` — the aspect ratio reserve applies, even if image doesn't load.

**Gotcha 4**: Relative font sizes (`em`) vs absolute (`rem`) — use `em` for paragraph margins (scales with text), `rem` for overall spacing (independent of font size).

---

**Use this skill** when adjusting the aesthetic, changing the color palette, adding new sections, or debugging responsive layout.
