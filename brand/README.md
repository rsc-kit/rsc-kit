# rsc-kit brand

The mark, the wordmark lockup and the colours that the docs, the starter kits
and the GitHub org all use. Take files from here rather than redrawing them.

| File | Use |
|---|---|
| `mark-black.svg`, `mark-white.svg` | The mark on its own, on light or dark |
| `mark-adaptive.svg` | Favicons: black, white under `prefers-color-scheme: dark` |
| `lockup-black.svg`, `lockup-white.svg` | Mark and wordmark together. The text is outlined, so no font is needed |
| `mark-black.png`, `mark-white.png` | 1024 px, transparent |
| `icon.png` | 1024 px app icon and avatar: white mark on near-black |
| `social.png` | 1280 × 640 repository social preview |

## Rules

- **The wordmark is lowercase `rsc-kit`, set in JetBrains Mono.** Never use "RSC Kit" or "RSCKit".
- **Use the mark as drawn.** Don't rotate, outline, add a gradient or recolour it. It's black on light and white on dark. The welcome page's slow-turning background mark is the one decorative exception.
- **Clear space** around the mark is at least a quarter of its width.
- **The lockup's gap** between mark and word is fixed. Rebuild it from the SVGs here, not by placing the two side by side.

## Colours

| Token | Light | Dark |
|---|---|---|
| Ink | `oklch(0.17 0.005 95)` | `oklch(0.95 0.006 95)` |
| Paper | `oklch(0.985 0.004 95)` | `oklch(0.13 0.003 95)` |
| Highlighter | `oklch(0.9 0.17 105)` | `oklch(0.88 0.18 105)` |

The highlighter is the brand's only colour. Use it once per screen, for the
one thing to look at, with black text on it.

## Type

- Instrument Serif for display.
- Instrument Sans or Inter for text.
- JetBrains Mono for code and the wordmark.
