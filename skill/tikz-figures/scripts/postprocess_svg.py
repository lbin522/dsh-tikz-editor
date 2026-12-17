#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""postprocess_svg.py — 为工具生成的 SVG（graphviz/wavedrom/verilog-fsm）注入无障碍 title/desc。

图件自检（diagram-design self_check.py）要求 SVG 具备 role="img"、
非空 <title>/<desc>、aria-labelledby 依次指向 title/desc。工具输出不满足，故渲染后统一注入。
用法：python3 postprocess_svg.py <svg> --title "..." --desc "..." --prefix <id-prefix>
脚本可重复执行（已有同 id 的 title/desc 先移除再注入）。
"""
import argparse
import html
import pathlib
import re

HEAD = re.compile(r"<svg\b[^>]*>", re.S)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("svg")
    ap.add_argument("--title", required=True)
    ap.add_argument("--desc", required=True)
    ap.add_argument("--prefix", required=True)
    a = ap.parse_args()
    p = pathlib.Path(a.svg)
    text = p.read_text(encoding="utf-8")
    text = re.sub(r'\s*<title\b[^>]*>.*?</title>', "", text, flags=re.S)
    text = re.sub(r'\s*<desc\b[^>]*>.*?</desc>', "", text, flags=re.S)
    m = HEAD.search(text)
    if not m:
        raise SystemExit(f"no <svg> tag in {a.svg}")
    tag = m.group(0)
    tid, did = f"{a.prefix}-title", f"{a.prefix}-desc"
    tag = re.sub(r'\s+role="[^"]*"', "", tag)
    tag = re.sub(r'\s+aria-label="[^"]*"', "", tag)
    tag = re.sub(r'\s+aria-labelledby="[^"]*"', "", tag)
    tag = tag[:-1].rstrip() + f' role="img" aria-labelledby="{tid} {did}">'
    inject = (f'<title id="{tid}">{html.escape(a.title, quote=False)}</title>'
              f'<desc id="{did}">{html.escape(a.desc, quote=False)}</desc>')
    out = text[:m.start()] + tag + inject + text[m.end():]
    p.write_text(out, encoding="utf-8")
    print(f"postprocessed {a.svg} (title/desc injected)")


if __name__ == "__main__":
    main()
