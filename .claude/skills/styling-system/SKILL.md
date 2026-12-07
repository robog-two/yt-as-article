---
name: styling-system
description: Colour tokens, typography, spacing scale, dark mode and accessibility rules for the calm reading-first article style
---

# Styling System

Goal: a quiet, readable page. Warm paper, charcoal-brown text, one restrained accent, a screen-designed reading serif. Few ornaments, thin rules, comments visually secondary.

## Font

Literata (OFL, variable, latin subset) is bundled in `fonts/` (`Literata-latin-var.woff2`, `Literata-Italic-latin-var.woff2`, `OFL.txt`, about 175 KB). `fonts.js` (first content script) injects the `@font-face` for family `'Literata YTA'` using `runtime.getURL`, because a content-script stylesheet has no portable extension-URL syntax across Chrome MV3 and Firefox MV2. Both manifests list `fonts/*` as web accessible; the build scripts copy `fonts.js` and `fonts/`.
Stack: `--yta-font` = Literata, 'Literata YTA', Charter, 'Iowan Old Style', 'Sitka Text', Georgia, serif. UI/secondary text uses `--yta-font-ui` (system sans).

## Tokens (`:root` in styles.css; reuse these in new sections)

| Group | Variables |
|---|---|
| Colour | `--yta-bg`, `--yta-surface`, `--yta-text`, `--yta-text-muted`, `--yta-accent`, `--yta-link`, `--yta-link-visited`, `--yta-rule`, `--yta-focus`, `--yta-image-filter` |
| Type | `--yta-font`, `--yta-font-ui`, `--yta-fs-body` (1.1875rem, 1.125rem under 800px), `--yta-fs-small`, `--yta-fs-label`, `--yta-lh-body` (1.6) |
| Layout | `--yta-max-width` (58ch container, about 65 characters of text after padding; 100% under 600px) |
| Spacing | `--yta-space-1` .25rem, `-2` .5, `-3` 1, `-4` 1.5, `-5` 2.5, `-6` 4 |

Light: bg #F7F1E6, text #2A241D (13.65:1), muted #5C5245 (6.80:1), accent/link #7A4519 (6.94:1), visited #5E3A62 (8.27:1).
Dark (`prefers-color-scheme: dark`): bg #1E1B18, text #E6DFD2 (12.94:1), muted #ADA394 (6.89:1), accent/link #E0AD7C (8.52:1), visited #C7A3CC (7.79:1).
`prefers-contrast: more` overrides text/bg/rules to near-black or white. Re-check ratios (WCAG AA 4.5:1 text, 3:1 large) whenever a colour changes.

## Hierarchy

- Headline h1 2.25rem/600 (2rem, 1.75rem on smaller screens), `text-wrap: balance`.
- Dek 1.25rem, muted, not italic. Byline 0.875rem sans, muted, one line. `.yta-ornament` is hidden.
- Category, About and Reader Responses headings: small uppercase label, 0.75rem sans, 0.12em letter-spacing, muted. Small caps/uppercase only for short labels.
- `.yta-section-header`: 1.375rem/600, text colour, no border, 2.5rem above.
- Body: left-aligned, no justification, no indents, 1.1em paragraph spacing, no drop cap, `hyphens: manual`.
- Comments: sans, 0.9375rem, muted, hairline separators, replies indented with a hairline left rule, no tinted boxes.
- Thumbnail: `saturate(.8) sepia(.12)` (light), plus `brightness(.88)` in dark. No grayscale.

## Accessibility rules

- Sizes in rem/em only so browser zoom and user font-size settings work.
- `:focus-visible` 3px outline in `--yta-focus`; body links always underlined with `text-underline-offset`; search button tap target at least 2.75rem.
- `prefers-reduced-motion` disables transitions; `prefers-contrast: more` strengthens colours.

## Breakpoints

`@media (max-width: 800px)`: body 1.125rem, smaller h1. `@media (max-width: 600px)`: container 100% width, full-bleed thumbnail, tighter padding.

## Sources behind the choices

WCAG 2.2 (1.4.3 contrast, 1.4.4 resize text, 1.4.12 text spacing, 1.4.8 visual presentation: 80 character lines, no justification, 1.5 line spacing, 1.5x paragraph spacing); British Dyslexia Association style guide (12-14pt or larger, 1.5 line spacing, left-aligned, avoid italics/all-caps runs, off-white background); Rello and Baeza-Yates (larger sizes and well-spaced fonts help readability); Dyson (line length around 55-75 characters); Butterick, Practical Typography (45-90 character lines, 120-145% line spacing, no justified text on the web).

Gotchas: margin collapse, `aspect-ratio` reserves space on failed images, use `visibility` over `display:none` for interactive elements.
