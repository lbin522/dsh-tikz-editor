#!/bin/sh
# Build one standalone figure outside the skill tree: src.tex -> OUTDIR/{name.pdf,svg,png}
# Mimics design_solution/figures/tikz/build_fig.sh (tectonic XeLaTeX + dvisvgm + pdftoppm).
set -eu
SRC=$(readlink -f "$1")
OUTDIR=$(readlink -m "$2")
NAME=$(basename "$SRC" .tex)
TECTONIC=${TECTONIC:-/opt/eda/envs/textools/bin/tectonic}
DVISVGM=${DVISVGM:-/opt/eda/texlive/2026/bin/x86_64-linux/dvisvgm}
export TECTONIC_CACHE_DIR=${TECTONIC_CACHE_DIR:-/opt/eda/texlive-cache/tectonic}
export XDG_CONFIG_HOME=$TECTONIC_CACHE_DIR/config
export XDG_CACHE_HOME=$TECTONIC_CACHE_DIR/xdg
mkdir -p "$OUTDIR"
DIR=$(dirname "$SRC")
( cd "$DIR" && "$TECTONIC" -X compile --outdir "$OUTDIR" --keep-logs "$NAME.tex" ) >"$OUTDIR/.tectonic.log" 2>&1 || { echo "ERR tectonic"; tail -20 "$OUTDIR/.tectonic.log"; exit 1; }
"$DVISVGM" --pdf --no-fonts --optimize -o "$OUTDIR/$NAME.svg" "$OUTDIR/$NAME.pdf" 2>"$OUTDIR/.dvisvgm.log" || { echo "ERR dvisvgm"; tail -10 "$OUTDIR/.dvisvgm.log"; exit 1; }
pdftoppm -r 150 -png -singlefile "$OUTDIR/$NAME.pdf" "$OUTDIR/$NAME" >/dev/null 2>&1 || true
echo "OK: $OUTDIR/$NAME.pdf $OUTDIR/$NAME.svg $OUTDIR/$NAME.png"
