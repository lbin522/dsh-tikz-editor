# Pitfall catalogue (TikZ / XeLaTeX technical figures)

Every entry below cost at least one build round in practice. Read this before debugging.

---

## Coordinates & placement

1. **Unit trap (most expensive).** TikZ's default unit is **1 cm**. Writing
   `\node at (12,-20)` means 12 cm right, 20 cm down — the figure becomes a giant canvas
   with a tiny drawing. Fix: `\begin{tikzpicture}[x=1mm, y=1mm]` or explicit `12mm`.
2. **Mixed units.** `right=9mm of` and `at (x,y)` coexist fine *if* x/y are mm-scaled; the
   moment you write `(2,0)` expecting cm you get a 2 mm jump. Choose one convention per
   figure and keep it.
3. **Row alignment.** `at (ref |- 0,-45mm)` aligns *centers* to a y-coordinate. Nodes of
   different heights then have different top/bottom edges — that is fine for arrows at
   `east/west`, but not for edges that attach to `.north`/`.south`.
4. **Node names cannot contain `-`.** `\node (A-8) ...` fails with `No shape named 'A-8'`.
   Generate names from an index (`A\idx`, `A0`) instead of pasting negative numbers.
5. **Self-loop geometry.** `to[out=125,in=55,looseness=4.5]` between a wide box's north-west
   and north-east explodes into a loop taller than the figure and overlaps the header. Use:
   `\draw ([xshift=-6mm]n.north) .. controls +(0,13mm) and +(0,13mm) .. ([xshift=6mm]n.north);`
6. **Ellipsis placement.** `$\cdots$` at the *end* of a chain reads as a dangling tail. Put it
   inside the chain: stop the wire, place the dots, resume the wire after the dots.

## Layers & background

7. **Layer order.** Anything in `[on background layer]` is painted in declaration order.
   A `\fill[paper]` background declared last covers earlier zones. `icfig.sty` declares
   `paperbg < background < main`; put the page background on `paperbg`.
8. **`fit` must be in the background scope** (otherwise the zone rectangle covers nodes).
   `fit` also needs `inner sep=` to give breathing room; the label should be placed at
   `([xshift=2.5mm, yshift=-2.5mm]zone.north west)`.
9. **White fill vs paper fill.** Nodes with `fill=white` on an `#F5F5F5` page look like
   patches. Editorial skin uses `icpaper` fills; line art legitimately uses `white`
   (it *is* black-on-white).

## Text & fonts

10. **Escapes.** `_ & % # $` are active in text mode: `i\_valid`, `\&`, `\%`, `\#`, `\$`.
    Forgetting one yields `Missing $ inserted` — seemingly at the end of the line, not where
    the typo is.
11. **`\textperiodcentered`** requires the `textcomp` package. Use `\icsep`
    (`\ensuremath{\cdot}`) instead — no extra package.
12. **Macro vs style.** `sname/.style={font=...}` is a node style, not a macro; calling
    `\sname{}` fails with `Undefined control sequence`. Text macros are `\newcommand`.
13. **CJK fallback.** If Noto OTFs are missing, Chinese silently renders in Fandol (or worse,
    a system fallback). Check `fc-list`/logs when the Chinese looks off; `icfig.sty` errors
    only when *no* CJK font is found.
14. **Math size warnings.** `LaTeX Font Warning: … size <5.5> not available, size <5>
    substituted` for 6.8 pt labels is harmless — do not chase it.

## Symbols & shapes

15. **`and gate US` is not resizable as expected.** Its `minimum width/height` do not map to
    the drawn body; hand-draw the gate (see `lineart.sty \lgand`). Same applies to other gate
    shapes if you need exact 11 mm geometry.
16. **OR gate via bezier** looks "curvy" if control points are not symmetric — use
    `\lgor` from `lineart.sty` or mirror the control offsets exactly.
17. **Adder plus sign**: draw the two strokes shorter than the circle (1.85 mm for a Ø 8.4 mm
    circle) or it will touch the rim.

## Arrows & labels

18. **Label over stroke.** An edge label without a mask (`fill=icpaper` / `fill=white`)
    lets the stroke strike through the text. Always mask.
19. **Arrowheads on every segment.** In a multi-segment path (`-- ++(0,-4mm) -| target`),
    the arrow lands on the last segment only — that is correct. Do not add arrowheads to
    tap wires (only to signal flow ends).
20. **Diagonal edges in block diagrams.** For a graph edge (FSM) a diagonal `to[bend left]`
    is fine; for a datapath it reads as sloppy — reroute orthogonally or move the node.
21. **Arrow-label collisions.** Increase the gap (9 → 12 mm) rather than shrinking the
    label font below 5 pt.

## Build & pipeline

22. **`icfig.sty` not found.** Tectonic searches CWD + bundle only; compile from `src/`
    (`build.sh` does `cd src && tectonic … name.tex`).
23. **Tectonic first run is slow, not hung.** Watch `TECTONIC_CACHE_DIR` grow. Never point
    the cache at a read-only dir.
24. **dvisvgm `--no-fonts` → paths.** Self-contained SVG (no font dependency) at the cost of
    size (CJK figures 0.3–0.7 MB). Embedding fonts does not help for CJK; keep paths.
25. **`self_check` failures** are usually: missing `%!TITLE/%!DESC/%!PREFIX` metadata,
    missing `role="img"`, or content outside the viewBox (add `\icpaperbackground` margin).
26. **SVG too big for your context** — never paste it into the model; inspect the PNG.

## Process

27. **Don't iterate one property at a time.** Each round costs a compile plus an image read;
    collect all visible defects first, fix in one edit.
28. **Don't hand-write a second similar figure.** If two figures share columns/zones, extract
    a component (style, macro, or a shared `\foreach` block) first.
29. **Double sources.** When a reviewed source (json5/dot/mmd) already exists, either
    regenerate from it or declare the .tex authoritative. Silent double-writing is a review
    hazard.

## Library / macro authoring

30. **Control sequences cannot end in a digit.** `\newcommand{\lmux2}[3]{...}` defines
    `\lmux` and leaves `2` as stray tokens; the reported error is
    `! LaTeX Error: Missing \begin{document}` **at the definition's closing `}`**, which
    points nowhere useful. Same for `\let\x\lart@y2` (becomes `\lart@y` + `2`).
    Use `\lmux`, `\lart@yb`, `\icblkii` (letters only).
31. **Macro arguments are expressions, not dimensions.** `\lgand{g}{\t+8}{-20}` is fine
    only because the macro runs `\pgfmathparse{#x}` first; writing `(#2mm-5.5mm)` with
    `#2 = \t+8` yields `-8+8mm` = `-8pt + 8mm` (unit trap, magnitude 5 mm instead of 0).
    Always pgfmath-evaluate before appending `mm`.
32. **`\node` and friends inside `\newcommand` are definitions, not drawings** — until the
    macro is called inside a `tikzpicture`. If a package load fails with "Missing
    \begin{document}", the cause is a malformed `\newcommand` (see 30), not a stray node.
33. **Gallery first, figure second.** Library changes propagate to every figure; verify in
    `gallery.tex` before rebuilding real figures, otherwise you debug five figures at once.
