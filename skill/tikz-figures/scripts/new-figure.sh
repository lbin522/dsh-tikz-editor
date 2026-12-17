#!/bin/sh
# new-figure.sh — scaffold a TikZ figure workspace in a project (idempotent)
#
# Usage:
#   sh new-figure.sh [project-root]     # default: current directory
# creates:
#   <project>/figures/tikz/{src,build}
#   src/icfig.sty  src/lineart.sty  src/_template-{arch,fsm,lineart}.tex
#   build.sh  postprocess_svg.py  README.md
set -eu
SKILL_DIR=$(cd "$(dirname "$0")/.." && pwd)
TARGET=${1:-.}
TIKZ="$TARGET/figures/tikz"

mkdir -p "$TIKZ/src" "$TIKZ/build"

put() { # put <src> <dst>  (never overwrite)
  [ -f "$2" ] || cp "$1" "$2"
}
put "$SKILL_DIR/assets/icfig.sty"              "$TIKZ/src/icfig.sty"
put "$SKILL_DIR/assets/icblocks.sty"           "$TIKZ/src/icblocks.sty"
put "$SKILL_DIR/assets/lineart.sty"            "$TIKZ/src/lineart.sty"
put "$SKILL_DIR/assets/icpatterns.sty"         "$TIKZ/src/icpatterns.sty"
put "$SKILL_DIR/assets/template-arch.tex"      "$TIKZ/src/_template-arch.tex"
put "$SKILL_DIR/assets/template-fsm.tex"       "$TIKZ/src/_template-fsm.tex"
put "$SKILL_DIR/assets/template-lineart.tex"   "$TIKZ/src/_template-lineart.tex"
put "$SKILL_DIR/assets/template-gallery.tex"   "$TIKZ/src/_template-gallery.tex"
put "$SKILL_DIR/scripts/build.sh"              "$TIKZ/build.sh"
put "$SKILL_DIR/scripts/postprocess_svg.py"    "$TIKZ/postprocess_svg.py"
chmod +x "$TIKZ/build.sh"

[ -f "$TIKZ/README.md" ] || cat > "$TIKZ/README.md" <<'EOF'
# TikZ figures

Content-first figure pipeline. Sources live in `src/`, outputs in `build/`.

```bash
cp src/_template-arch.tex src/<name>.tex     # or -fsm / -lineart
$EDITOR src/<name>.tex                        # header + content only
sh build.sh <name>                            # PDF + SVG + PNG + self-check
```

Header contract (becomes SVG accessibility metadata):

    %!TITLE: short title
    %!DESC:  one-sentence description
    %!PREFIX: kebab-case-id

| style | use |
|---|---|
| `icfig.sty`  | editorial / architecture / state machines (colored, semantic tokens) |
| `lineart.sty`| textbook black-and-white schematics (gates, adders) |

Environment: Tectonic engine + dvisvgm (`TECTONIC=`, `DVISVGM=` override defaults).
EOF

echo "OK: $TIKZ"
echo "  next: cd $TIKZ && cp src/_template-arch.tex src/demo.tex && sh build.sh demo"
