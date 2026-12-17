#!/bin/sh
# build.sh — TikZ 图件构建：src/<name>.tex → build/<name>.{pdf,svg,png} + 自检
#
# 用法：
#   sh build.sh            # 构建 src/arch.tex
#   sh build.sh <name>     # 构建 src/<name>.tex
#
# 管线：tectonic(xelatex) 编译 PDF → dvisvgm 转自包含 SVG（字形转路径）
#      → postprocess_svg.py 注入 role/aria/title/desc → diagram-design self_check
#      → pdftoppm 出 PNG 预览（供人工过目）
set -eu
cd "$(dirname "$0")"

NAME=${1:-arch}
SRC=src/$NAME.tex
B=build
CHK=$B/check

# ── 工具位置（本机约定，见 README「环境准备」）──
TECTONIC=${TECTONIC:-/opt/eda/envs/textools/bin/tectonic}
DVISVGM=${DVISVGM:-/opt/eda/texlive/2026/bin/x86_64-linux/dvisvgm}
PDFTOPPM=${PDFTOPPM:-pdftoppm}
PY=${PY:-python3}
SELF_CHECK=${SELF_CHECK:-/root/.dsh/skills/diagram-design/scripts/self_check.py}

export TECTONIC_CACHE_DIR=${TECTONIC_CACHE_DIR:-/opt/eda/texlive-cache/tectonic}
export XDG_CONFIG_HOME=$TECTONIC_CACHE_DIR/config
export XDG_CACHE_HOME=$TECTONIC_CACHE_DIR/xdg

[ -f "$SRC" ] || { echo "ERR: 缺少源文件 $SRC"; exit 2; }
[ -x "$TECTONIC" ] || { echo "ERR: 找不到 tectonic ($TECTONIC)；见 README「环境准备」"; exit 2; }
[ -x "$DVISVGM" ] || { echo "ERR: 找不到 dvisvgm ($DVISVGM)"; exit 2; }

mkdir -p "$B" "$CHK"

echo "== [1/5] 编译  $SRC"
( cd src && "$TECTONIC" -X compile --outdir ../"$B" --keep-logs "$NAME.tex" ) >"$B/.tectonic.log" 2>&1 || {
  echo "ERR: tectonic 编译失败，日志尾："; tail -25 "$B/.tectonic.log"; exit 1; }
PDF="$B/$NAME.pdf"
[ -f "$PDF" ] || { echo "ERR: 未生成 $PDF"; exit 1; }

echo "== [2/5] 转 SVG（字形转路径，自包含）"
"$DVISVGM" --pdf --no-fonts --optimize -o "$B/$NAME.svg" "$PDF" 2>"$B/.dvisvgm.log" || {
  echo "ERR: dvisvgm 失败"; tail -20 "$B/.dvisvgm.log"; exit 1; }

echo "== [3/5] 注入无障碍元数据（%!TITLE / %!DESC / %!PREFIX）"
TITLE=$(sed -n 's/^%!TITLE: //p' "$SRC" | head -1)
DESC=$(sed -n 's/^%!DESC: //p'  "$SRC" | head -1)
PREFIX=$(sed -n 's/^%!PREFIX: //p' "$SRC" | head -1)
[ -n "$TITLE" ] && [ -n "$DESC" ] && [ -n "$PREFIX" ] || {
  echo "ERR: $SRC 头部缺少 %!TITLE: / %!DESC: / %!PREFIX: 注释"; exit 1; }
"$PY" postprocess_svg.py "$B/$NAME.svg" --title "$TITLE" --desc "$DESC" --prefix "$PREFIX" >/dev/null

echo "== [4/5] 圆整：HTML 包裹 + self_check"
"$PY" - "$B/$NAME.svg" "$CHK/$NAME.html" <<'PY'
import html, pathlib, sys
svg = pathlib.Path(sys.argv[1]).read_text(encoding='utf-8')
out = ("<!DOCTYPE html><html lang='zh-CN'><head><meta charset='UTF-8'>"
       f"<title>{pathlib.Path(sys.argv[1]).stem}</title>"
       "<style>body{background:#f5f5f5;margin:0;padding:16px}"
       "svg{width:100%;height:auto;display:block}</style></head><body>"
       + svg + "</body></html>")
pathlib.Path(sys.argv[2]).write_text(out, encoding='utf-8')
PY
if [ -f "$SELF_CHECK" ]; then
  "$PY" "$SELF_CHECK" "$CHK/$NAME.html" || { echo "ERR: self_check 未通过"; exit 1; }
else
  echo "WARN: 未找到 self_check.py（$SELF_CHECK），跳过无障碍自检"
fi

echo "== [5/5] PNG 预览（150 dpi）"
"$PDFTOPPM" -r 150 -png -singlefile "$PDF" "$B/$NAME" >/dev/null 2>&1

echo "OK: $B/$NAME.pdf  $B/$NAME.svg  $B/$NAME.png"
ls -lh "$B/$NAME".pdf "$B/$NAME".svg "$B/$NAME".png 2>/dev/null | awk '{print "   ", $5, $9}'
