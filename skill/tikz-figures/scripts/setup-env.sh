#!/bin/sh
# setup-env.sh — inspect (and optionally bootstrap) the TikZ figure pipeline.
#
#   sh setup-env.sh            # check everything, print fixes
#   sh setup-env.sh --install  # also create the Tectonic conda env via micromamba
#
# Defaults are this project's conventions; override with env vars:
#   TECTONIC, DVISVGM, TECTONIC_CACHE_DIR, NOTO_DIR
set -u

TECTONIC=${TECTONIC:-/opt/eda/envs/textools/bin/tectonic}
DVISVGM=${DVISVGM:-/opt/eda/texlive/2026/bin/x86_64-linux/dvisvgm}
TECTONIC_CACHE_DIR=${TECTONIC_CACHE_DIR:-/opt/eda/texlive-cache/tectonic}
NOTO_DIR=${NOTO_DIR:-/opt/eda/fonts/noto}
INSTALL=0
[ "${1:-}" = "--install" ] && INSTALL=1

ok()   { printf '  [ok]   %s\n' "$1"; }
bad()  { printf '  [miss] %s\n' "$1"; }
note() { printf '         %s\n' "$1"; }

echo "== TikZ figure pipeline =="

# --- engine ---
if [ -x "$TECTONIC" ] || command -v "$TECTONIC" >/dev/null 2>&1; then
  ok "$("$TECTONIC" --version 2>&1 | head -1)  ($TECTONIC)"
else
  bad "tectonic not found at $TECTONIC"
  if [ "$INSTALL" = 1 ]; then
    echo "         installing tectonic via micromamba ..."
    tmp=$(mktemp -d)
    curl -sL -o "$tmp/mm.tar.bz2" https://micro.mamba.pm/api/micromamba/linux-64/latest
    ( cd "$tmp" && tar xjf mm.tar.bz2 )
    MAMBA_ROOT_PREFIX=${MAMBA_ROOT_PREFIX:-/opt/eda/mamba} \
      "$tmp/bin/micromamba" create -y -p "$(dirname "$TECTONIC")/.." -c conda-forge tectonic || true
    rm -rf "$tmp"
  else
    note "fix: curl -sL -o /tmp/mm.tar.bz2 https://micro.mamba.pm/api/micromamba/linux-64/latest"
    note "     mkdir -p /tmp/mm && tar xjf /tmp/mm.tar.bz2 -C /tmp/mm"
    note "     MAMBA_ROOT_PREFIX=/opt/eda/mamba /tmp/mm/bin/micromamba create -y \\"
    note "       -p /opt/eda/envs/textools -c conda-forge tectonic"
    note "or: sh $(dirname "$0")/setup-env.sh --install"
  fi
fi

# --- svg converter ---
if [ -x "$DVISVGM" ] || command -v "$DVISVGM" >/dev/null 2>&1; then
  ok "$("$DVISVGM" --version 2>&1 | head -1)  ($DVISVGM)"
else
  bad "dvisvgm not found at $DVISVGM"
  note "fix: install TeX Live (dvisvgm ships with it) or: apt install dvisvgm"
  note "     then export DVISVGM=/path/to/dvisvgm"
fi

# --- png preview ---
if command -v pdftoppm >/dev/null 2>&1; then
  ok "pdftoppm: $(command -v pdftoppm)"
else
  bad "pdftoppm missing (poppler-utils) — PNG preview will be skipped"
fi

# --- chinese fonts ---
if [ -f "$NOTO_DIR/NotoSansCJKsc-Regular.otf" ]; then
  ok "Noto Sans CJK SC: $NOTO_DIR"
else
  bad "Noto Sans CJK SC not found in $NOTO_DIR (figures fall back to Fandol)"
  note "fix: see references/environment.md §4 (extract faces from Debian fonts-noto-cjk)"
fi

# --- cache dir ---
mkdir -p "$TECTONIC_CACHE_DIR" 2>/dev/null || true
if [ -w "$TECTONIC_CACHE_DIR" ]; then
  ok "Tectonic cache: $TECTONIC_CACHE_DIR"
else
  bad "Tectonic cache not writable: $TECTONIC_CACHE_DIR"
  note "fix: export TECTONIC_CACHE_DIR=/some/writable/dir"
fi

# --- checks ---
if command -v python3 >/dev/null 2>&1; then
  ok "python3: $(python3 --version 2>&1)"
else
  bad "python3 missing (postprocess_svg.py + build.sh wrapper need it)"
fi

echo "== done =="
