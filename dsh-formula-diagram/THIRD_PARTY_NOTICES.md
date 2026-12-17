# Third-party notices

The plugin's own source code is MIT licensed (see `LICENSE`).

## Comic Neue font (reference / hand-drawn style)

- Files: `assets/fonts/ComicNeue-Bold.ttf` (Latin subset), font metrics and
  embedded font data in `lib/hand-font.mjs`, glyph outlines in
  `lib/hand-paths.mjs` and `assets/fonts/OFL.txt`.
- Copyright 2014 The Comic Neue Project Authors
  (https://github.com/crozynski/comicneue).
- License: SIL Open Font License, Version 1.1. The full license text is in
  `assets/fonts/OFL.txt`.
- The font is embedded into generated SVGs as a data URI and its glyph
  outlines are used for insertable TikZ fragments; it is not sold separately.
- The standalone TikZ export for `@style reference` loads the Comic Neue
  package (`\usepackage[sfdefault]{comicneue}`) from the user's TeX
  distribution (Tectonic fetches it on demand); that package's fonts are not
  bundled by this plugin beyond the files above.

## Build-only tool (not bundled, not a runtime dependency)

`assets/fonts/build-hand-paths.mjs` regenerates `lib/hand-paths.mjs` from the
bundled TTF using **opentype.js** (MIT, https://github.com/opentypejs/opentype.js),
which is not distributed with the plugin and is not needed to install, preview,
render, export, or insert diagrams. Only running that optional generator requires
a local copy of opentype.js.

## TeX tooling (not bundled)

TikZ, TikZ `arrows.meta`, `standalone`, `comicneue` (for `@style reference`)
and Tectonic are loaded from the user's TeX installation and are not part of
this package.
