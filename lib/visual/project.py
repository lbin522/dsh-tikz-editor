#!/usr/bin/env python3
"""Project a skill figure into a self-contained TikZ Editor visual file.

Output = metadata comments + editor-only shim (colors / styles / layers /
macros extracted from the .sty files the figure loads, icwire omitted,
optional packages like lineart kept) + original tikzpicture body with only
syntax the editor does not accept rewritten to equivalent valid TikZ.

Usage: project.py SRC.tex OUT.tex [--no-foreach-braces] [--keep-icwire]
                              [--no-flatten-macros]

By default drawing-macro calls (lineart component macros and body-local
drawing macros) are flattened into explicit TikZ primitives in the editor
projection so that each gate/DFF/MUX is an ordinary editable, draggable canvas
element.  Pass --no-flatten-macros to keep the macro calls (the editor's macro
expansion and the editor-only overrides then still render them, read-only).
"""
import argparse, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from flatten import resolve_packages, extract_definitions, read_balanced
from flatten_macros import (parse_macro_defs, build_catalog, definition_spans,
                            expand_integer_ranges, evaluate_simple_ifnum,
                            bbox_macro_names, neutralize_bbox_calls,
                            convert_problematic_tabulars,
                            convert_coordinate_anchors)

# Packages whose TeX-programming macros are omitted from the shim. The current
# skill figures do not call these macros; keeping them would only add noise.
OMIT_PACKAGES = {"icwire"}

# Direct-coordinate replacements for the lineart.sty component macros used by
# the algorithm figures (the originals use \pgfmathparse/\let in ways the
# editor cannot evaluate reliably). Appended to the editor shim only when the
# figure loads lineart; the real source keeps its macro calls.
LINEART_OVERRIDES = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'lineart-visual.tex')

# Package drawing macros that are simple enough to flatten safely into
# explicit TikZ primitives (in addition to the lineart overrides and the
# figure's own body-local drawing macros).  Text-only macros are never
# flattened; icpatterns' \icstate/\icbitfield need counter/pgfmath state and
# are handled separately (see flatten_macros.py).
PACKAGE_FLATTEN_MACROS = {
    'icfig': {'\\iclegendline', '\\iclegendbox'},
    'icblocks': {'\\icblk', '\\icblkii', '\\icportin', '\\icportout', '\\iczone',
                 '\\iczonelabel', '\\icfigtitle', '\\icrightnote'},
}

# A trailing macro call without a semicolon (all skill figures end with
# \icpaperbackground[6mm]) makes the editor's source-edit statements think a
# newly inserted element belongs to that call: "Could not identify the inserted
# element" and the Shape tool appears to do nothing.  An explicit empty path
# after the body gives the editor a real last statement; the save path removes
# this sentinel so no editor artifact is committed.
EDITOR_SENTINEL = '% == tikz-editor: end sentinel (removed on save) ==\n\\path;'

def add_editor_sentinel(body):
    end = body.rfind('\\end{tikzpicture}')
    if end < 0:
        return body
    return body[:end] + EDITOR_SENTINEL + '\n' + body[end:]

def style_search_dirs(src):
    """Directories where a figure may find its `.sty` files.

    Old / other project layouts keep the skill styles in `figures/tikz/src` or
    `figures/tikz/style` instead of copying them next to each figure.  Walk up
    from the source and collect those conventional locations (nearest first),
    then fall back to the installed tikz-figures skill assets.  The source's own
    directory is still searched first by resolve_packages().
    """
    src_dir = os.path.dirname(os.path.abspath(src))
    dirs, seen = [], {os.path.realpath(src_dir)}
    def add(path):
        real = os.path.realpath(path)
        if os.path.isdir(real) and real not in seen:
            seen.add(real)
            dirs.append(real)
    parent = src_dir
    for _ in range(10):
        for rel in ('style', 'src', 'tikz', 'tikz/src', 'tikz/style',
                    'figures/tikz/src', 'figures/tikz/style',
                    'design_solution/figures/tikz/src', 'design_solution/figures/tikz/style'):
            add(os.path.join(parent, rel))
        up = os.path.dirname(parent)
        if up == parent:
            break
        parent = up
    add(os.path.expanduser('~/.dsh/skills/tikz-figures/assets'))
    # Last-resort fallback: the style libraries bundled with the plugin itself
    # (lib/styles in the repo/package). Keeps projection self-contained when the
    # recipient has neither the project styles nor the tikz-figures skill.
    add(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'styles'))
    return dirs

def split_top_level_items(text):
    """Split a \foreach list on top-level commas."""
    items, depth, start = [], 0, 0
    i = 0
    while i < len(text):
        c = text[i]
        if c == '\\':
            i += 2; continue
        if c == '{': depth += 1
        elif c == '}': depth -= 1
        elif c == ',' and depth == 0:
            items.append(text[start:i]); start = i + 1
        i += 1
    items.append(text[start:])
    return items

def wrap_foreach_values(body):
    """Wrap the non-first slash components of each \foreach list item in braces.

    `\foreach \n/\lab in {IDLE/!o\_accept（保持）, ...}` fails the editor's
    parser on full-width parentheses; `{IDLE/{!o\_accept（保持）}, ...}` is
    equivalent TikZ and parses. Only applied when an item contains a non-ASCII
    character, so ordinary numeric loops stay byte-identical.
    """
    out = []
    cursor = 0
    for m in re.finditer(r'\\foreach\s+((?:\\[A-Za-z@]+\s*/\s*)+\\[A-Za-z@]+)\s+in\s*\{', body):
        open_index = m.end() - 1
        inner, end = read_balanced(body, open_index)
        if inner is None:
            continue
        # Only transform lists whose values contain non-ASCII parentheses etc.
        if not any(ord(ch) > 127 for ch in inner):
            continue
        items = split_top_level_items(inner)
        new_items = []
        for item in items:
            if "/" in item:
                parts = item.split("/", 1)
                lead_ws = len(parts[0]) - len(parts[0].lstrip())
                lead = parts[0][:lead_ws]
                first = parts[0][lead_ws:]
                rest = parts[1]
                new_items.append(f"{lead}{first}/{{{rest.strip()}}}" if rest.strip() else item)
            else:
                new_items.append(item)
        new_inner = ",".join(new_items)
        out.append(body[cursor:m.start()])
        out.append(body[m.start():open_index+1] + new_inner + "}")
        cursor = end
    out.append(body[cursor:])
    return "".join(out)

def _split_perpendicular(inner):
    """Split coordinate content at its top-level |- or -| operator."""
    depth_brace = depth_bracket = depth_paren = depth_dollar = 0
    i = 0
    while i < len(inner) - 1:
        c = inner[i]
        if c == '\\':
            i += 2; continue
        if c == '{': depth_brace += 1
        elif c == '}': depth_brace -= 1
        elif c == '[': depth_bracket += 1
        elif c == ']': depth_bracket -= 1
        elif c == '(': depth_paren += 1
        elif c == ')': depth_paren -= 1
        elif c == '$': depth_dollar = 1 - depth_dollar
        elif c in '-|' and i + 1 < len(inner) and inner[i+1] in '-|':
            op = inner[i:i+2]
            if op in ('|-', '-|') and depth_brace == depth_bracket == depth_paren == depth_dollar == 0:
                return inner[:i], op, inner[i+2:]
            i += 1
        i += 1
    return None

def _has_top_level_comma(text):
    depth = 0
    i = 0
    while i < len(text):
        c = text[i]
        if c == '\\':
            i += 2; continue
        if c in '{([': depth += 1
        elif c in '})]': depth -= 1
        elif c == ',' and depth == 0:
            return True
        i += 1
    return False

def brace_perpendicular_coords(body):
    """Wrap comma-separated (numeric / macro) operands of |- and -| in braces.

    The editor only parses a perpendicular coordinate when a composite operand
    is braced: `(lut.west |- 0,22)` fails, `(lut.west |- {0,22})` works;
    `(0,22 -| lut.west)` fails, `({0,22} -| lut.west)` works. The rewritten
    form is valid TikZ and means the same thing.
    """
    out = []
    i = 0
    while i < len(body):
        c = body[i]
        if c == '\\':
            out.append(body[i:i+2]); i += 2; continue
        if c == '(':
            # find matching close paren, tracking braces/brackets/nested parens
            depth = 1; j = i + 1; depth_brace = depth_bracket = 0
            while j < len(body):
                cj = body[j]
                if cj == '\\':
                    j += 2; continue
                if cj == '{': depth_brace += 1
                elif cj == '}': depth_brace = max(0, depth_brace - 1)
                elif cj == '[': depth_bracket += 1
                elif cj == ']': depth_bracket = max(0, depth_bracket - 1)
                elif cj == '(' and depth_brace == 0 and depth_bracket == 0: depth += 1
                elif cj == ')' and depth_brace == 0 and depth_bracket == 0:
                    depth -= 1
                    if depth == 0: break
                j += 1
            if j >= len(body):
                out.append(c); i += 1; continue
            inner = body[i+1:j]
            split = None if inner.lstrip().startswith('$') else _split_perpendicular(inner)
            if split:
                left, op, right = split
                left = left.rstrip(); right = right.lstrip()
                changed = False
                if not left.startswith('{') and _has_top_level_comma(left):
                    left = '{' + left + '}'; changed = True
                if not right.startswith('{') and _has_top_level_comma(right):
                    right = '{' + right + '}'; changed = True
                if changed:
                    out.append('(' + left + ' ' + op + ' ' + right + ')')
                    i = j + 1; continue
            out.append(body[i:j+1]); i = j + 1; continue
        out.append(c); i += 1
    return ''.join(out)

def _split_slash_item(item, count):
    """Split one \foreach item into `count` values on top-level slashes."""
    parts, depth, start, i = [], 0, 0, 0
    while i < len(item):
        c = item[i]
        if c == '\\':
            i += 2; continue
        if c == '{': depth += 1
        elif c == '}': depth -= 1
        elif c == '/' and depth == 0:
            parts.append(item[start:i]); start = i + 1
        i += 1
    parts.append(item[start:])
    if len(parts) != count:
        return None
    return [p.strip() for p in parts]

def _strip_one_group(value):
    value = value.strip()
    if value.startswith('{') and value.endswith('}'):
        inner, end = read_balanced(value, 0)
        if inner is not None and end == len(value):
            return inner
    return value

def _substitute_foreach_vars(text, mapping):
    # Longest names first so \n does not eat \nm.
    for name in sorted(mapping, key=len, reverse=True):
        value = mapping[name]
        pattern = re.escape(name) + r'(?![A-Za-z@])'
        text = re.sub(pattern, lambda _m: value, text)
    return text

def expand_non_ascii_foreach(body, extra_expand=None, protected_spans=None):
    """Expand \foreach loops the editor's macro/loop interaction mishandles.

    Cases expanded into equivalent explicit statements:
      * lists containing non-ASCII characters — the editor grammar rejects CJK
        punctuation/characters inside a \foreach list;
      * loops with three or more variables (\dx/\dy/\nm) — after macro calls
        such as \ldffe the editor reports spurious option-list errors and can
        lose following statements;
      * loops whose body calls a macro that will be flattened into explicit
        primitives (``extra_expand``), so the call arguments become numeric and
        the flattened gates/DFFs inside the loop are ordinary editable elements
        too.

    The loop body itself renders fine once expanded. The expanded form is valid
    TikZ; a save from the editor therefore persists the expansion (documented
    limitation: the loop structure is not reconstructed).  Loops using the
    `...` range form are never expanded (the expansion only understands an
    explicit item list), and `extra_expand` is ignored inside macro definitions
    / style blocks (``protected_spans``) so definitions stay verbatim.
    """
    out, cursor = [], 0
    while True:
        m = re.search(r'\\foreach\s+((?:\\[A-Za-z@]+\s*/\s*)*\\[A-Za-z@]+)\s+in\s*\{', body[cursor:])
        if not m:
            out.append(body[cursor:]); break
        start = cursor + m.start()
        header = m.group(1)
        open_index = cursor + m.end() - 1
        inner, after_list = read_balanced(body, open_index)
        if inner is None:
            out.append(body[cursor:]); break
        variables = [v.strip() for v in header.split('/')]
        force = any(ord(ch) > 127 for ch in inner) or len(variables) >= 3
        # body: skip ws/comments then a balanced group
        j = after_list
        while j < len(body) and body[j] in ' \t\r\n': j += 1
        if j >= len(body) or body[j] != '{':
            out.append(body[cursor:after_list]); cursor = after_list
            continue
        loop_body, after_body = read_balanced(body, j)
        if loop_body is None:
            out.append(body[cursor:after_list]); cursor = after_list
            continue
        want_extra = False
        if (extra_expand is not None and not force and '...' not in inner
                and not _span_contains(protected_spans, start)
                and extra_expand(loop_body)):
            want_extra = True
        if not force and not want_extra:
            # Keep ordinary ASCII 1-2 variable loops as loops.
            out.append(body[cursor:after_list]); cursor = after_list
            continue
        if '...' in inner:
            # Range syntax ({1,...,5}): leave the loop untouched.
            out.append(body[cursor:after_list]); cursor = after_list
            continue
        items = split_top_level_items(inner)
        expanded = []
        for item in items:
            values = _split_slash_item(item, len(variables))
            if values is None:
                expanded = None; break
            mapping = {var: _strip_one_group(val) for var, val in zip(variables, values)}
            expanded.append(_substitute_foreach_vars(loop_body, mapping).strip('\n'))
        if expanded is None:
            out.append(body[cursor:after_list]); cursor = after_list
            continue
        out.append(body[cursor:start])
        out.append('\n'.join(expanded))
        cursor = after_body
    return ''.join(out)

def _span_contains(spans, pos):
    for start, end in spans or ():
        if start <= pos < end:
            return True
    return False

def separate_adjacent_math(body):
    """`$a$$b$` -> `$a${}$b$`; the editor's grammar reads the adjacent `$$` as a
    display-math delimiter and reports a parse error. The inserted empty group
    is a no-op in TeX and keeps both inline math groups intact."""
    out, i = [], 0
    while True:
        j = body.find('$$', i)
        if j < 0:
            out.append(body[i:]); break
        # leave genuine display math `$$...$$` alone when it starts at line start/space
        prev = body[j-1] if j > 0 else ' '
        nxt = body[j+2] if j+2 < len(body) else ' '
        if prev not in ('$', '\\') and nxt not in ('$',) and (prev.isspace() or prev == '}' or prev == ';' or prev == ']'):
            out.append(body[i:j+2]); i = j+2; continue
        out.append(body[i:j]); out.append('${}$'); i = j+2
    return ''.join(out)

def figure_uses_mm_units(body):
    """True when the tikzpicture options set x=1mm and y=1mm.

    The direct-coordinate lineart overrides and the normalized legacy macros
    emit bare numbers, which are only equivalent to the original `(x mm,y mm)`
    arithmetic when both unit vectors are 1mm.  All skill figures use this
    convention; the guard avoids changing semantics for any figure that does
    not.
    """
    m = re.search(r'\\begin\{tikzpicture\}\s*\[', body)
    if not m:
        return False
    start = m.end()
    depth = 0
    j = start
    while j < len(body):
        c = body[j]
        if c == '\\':
            j += 2
            continue
        if c == '{':
            depth += 1
        elif c == '}':
            depth = max(0, depth - 1)
        elif c == ']' and depth == 0:
            break
        j += 1
    if j >= len(body):
        return False
    opts = body[start:j]
    return bool(re.search(r'(?<![A-Za-z])x\s*=\s*1mm(?![A-Za-z])', opts)
                and re.search(r'(?<![A-Za-z])y\s*=\s*1mm(?![A-Za-z])', opts))


def extract_body(src):
    m = re.search(r'\\begin\{tikzpicture\}', src)
    if not m:
        raise SystemExit('no \\begin{tikzpicture} found')
    e = src.find('\\end{tikzpicture}', m.end())
    if e < 0:
        raise SystemExit('no \\end{tikzpicture} found')
    return src[m.start():e+len('\\end{tikzpicture}')]

def split_body_definitions(body):
    """Projection keeps local macro definitions in the body; they are valid and
    survive the round trip. (With the CJK text-engine patch no text macro has to
    be neutralized.)"""
    return body

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('src'); ap.add_argument('out')
    ap.add_argument('--no-foreach-braces', action='store_true')
    ap.add_argument('--keep-icwire', action='store_true')
    ap.add_argument('--body-only', action='store_true')
    ap.add_argument('--no-flatten-macros', action='store_true',
                    help='keep drawing-macro call sites (render read-only via the shim overrides)')
    args = ap.parse_args()
    src = open(args.src, encoding='utf-8').read()
    pkgs = [p for p in resolve_packages(args.src, search_dirs=style_search_dirs(args.src))
            if args.keep_icwire or p[0] not in OMIT_PACKAGES]
    shim_parts = []
    for name, text, path in pkgs:
        defs = extract_definitions(text)
        # The editor has no page bounds; a no-op keeps the original call in the
        # body so the final real build still draws the paper background.
        defs = re.sub(r'\\newcommand\s*\{\\icpaperbackground\}[\s\S]*?\n(?=\\newcommand|\\tikzset|\\definecolor|\\colorlet|\\pgfdeclare|\\colorlet|$)',
                      '', defs)
        if not defs.strip():
            continue
        shim_parts.append(f'%% ---- {name}.sty definitions (editor shim) ----')
        shim_parts.append(defs)
    override = ''
    if any(name == 'lineart' for name, _, _ in pkgs):
        try:
            override = open(LINEART_OVERRIDES, encoding='utf-8').read()
        except OSError:
            override = ''
        if override.strip():
            shim_parts.append('%% ---- editor-only line-art macro overrides (direct coordinates; no pgfmath) ----')
            shim_parts.append(override)
    shim = '\n'.join(shim_parts)
    body = extract_body(src)
    body = split_body_definitions(body)
    body = brace_perpendicular_coords(body)
    body = separate_adjacent_math(body)

    # Build the flattening catalog from the editor shim (which by now carries
    # the package definitions and the direct-coordinate lineart overrides), the
    # allowlisted package component macros, and the figure's own drawing macros.
    unit_mm = figure_uses_mm_units(body)
    flattener = None
    flatten_warnings = []
    if not args.no_flatten_macros:
        try:
            shim_defs = parse_macro_defs(shim)
            names = set(parse_macro_defs(override)) if override else set()
            for pkg_name, _, _ in pkgs:
                names |= PACKAGE_FLATTEN_MACROS.get(pkg_name, set())
            flattener = build_catalog(shim_defs, names, body, unit_mm=unit_mm,
                                      on_warn=flatten_warnings.append)
        except Exception as exc:  # never break projection because flattening failed
            print(f'project.py: flattening disabled ({exc})', file=sys.stderr)
            flattener = None
    protected = definition_spans(body)
    if not args.no_foreach_braces:
        body = expand_non_ascii_foreach(
            body,
            extra_expand=(flattener.contains_call if flattener is not None else None),
            protected_spans=protected)
        # Macro/foreach arguments can combine two inline math groups (`$a$` +
        # `$b$` -> `$a$$b$`); the editor misreads the adjacent `$$` as display
        # math.  Re-run the no-op `${}$` split after loop expansion.
        body = separate_adjacent_math(body)
    if flattener is not None:
        # Integer range loops in the body are expanded only when they contain
        # a flattenable macro call (definitions stay verbatim: see next pass).
        body = expand_integer_ranges(body, skip_definitions=True,
                                     predicate=flattener.contains_call)
    # Resolve simple numeric \ifnum conditionals (e.g. ones whose loop variable
    # was substituted by the expansion above).  Safe for the real build: a
    # constant numeric condition selects the same branch there.
    body = evaluate_simple_ifnum(body, skip_definitions=True)
    if flattener is not None:
        pre_flatten = body
        try:
            flat = flattener.flatten(body)
        except Exception as exc:
            print(f'project.py: flattening skipped ({exc})', file=sys.stderr)
            flat = pre_flatten
        if len(flat) > 2_000_000:
            print('project.py: flattened body too large; keeping macro calls', file=sys.stderr)
            flat = pre_flatten
        body = separate_adjacent_math(flat)
    # Hide calls to body-local current-bounding-box macros (e.g.
    # \whitebackground) from the editor expander.  The calls become
    # `\csname NAME\endcsname`, which the editor ignores and real TeX expands
    # back to the macro; the saved source still draws the paper background.
    bbox_names = bbox_macro_names(body)
    if bbox_names:
        body = neutralize_bbox_calls(body, bbox_names, skip_definitions=True)
    # Legacy tabular nodes with paragraph columns are rendered by the editor as
    # one enormous line (and array cells drop CJK).  Convert those tables into
    # a compact \parbox of plain lines; tables without paragraph columns are
    # left untouched.  The transformation persists on save and remains valid
    # real XeLaTeX (same cell text, box width close to the original table).
    tabular_warnings = []
    body = convert_problematic_tabulars(body, skip_definitions=True,
                                        warnings=tabular_warnings)
    flatten_warnings.extend(tabular_warnings)
    # Expose flattened-component anchors (and body coordinate anchors) to the
    # editor's nodeAnchorTargets as invisible coordinate nodes, so line
    # endpoints can snap to them and follow when a component scope is moved.
    # Macro definitions are never rewritten; duplicates/node collisions and
    # loop-local coordinates are left as plain \coordinate.
    coord_warnings = []
    body = convert_coordinate_anchors(body, skip_definitions=True,
                                      warnings=coord_warnings)
    flatten_warnings.extend(coord_warnings)
    for warning in flatten_warnings:
        print(f'project.py: {warning}', file=sys.stderr)
    body = add_editor_sentinel(body)
    if args.body_only:
        out = body + '\n'
    else:
        meta = '\n'.join(line for line in src.splitlines()[:5] if line.startswith('%!'))
        out = (meta + '\n' if meta else '') + '\\documentclass[border=0pt]{standalone}\n' + \
              '% ===== editor-only shim: generated by scripts/project.py; do not commit =====\n' + \
              shim + '\n' + \
              '\\renewcommand{\\icpaperbackground}[1][]{}% editor-only no-op; original macro lives in icfig.sty\n' + \
              '\\begin{document}\n' + body + '\n\\end{document}\n'
    open(args.out, 'w', encoding='utf-8').write(out)
    print(f'wrote {args.out}: packages={[p[0] for p in pkgs]} body={len(body)} chars shim={len(shim)} chars'
          f' flatten={"off" if args.no_flatten_macros else "on"}'
          + (f' flatten_macros={len(flattener.defs)}' if flattener is not None else ''))

if __name__ == '__main__':
    main()
