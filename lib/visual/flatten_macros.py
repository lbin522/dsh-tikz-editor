#!/usr/bin/env python3
"""Flatten drawing-macro call sites in the editor projection.

The real skill figures are written with component macros (``\\lgand``, ``\\ldffe``,
``\\muxtwo`` ...).  TikZ Editor expands macros textually; the resulting scene
elements all share the macro-call source span, so they render but cannot be
moved/edited.  This module rewrites call sites in the *editor projection* into
explicit TikZ primitives.  The original figure source keeps its macro calls; a
save from the editor persists the flattened body, which is still valid TikZ and
builds with the real style package (the styles such as ``lw``/``llabel`` come
from the package the figure loads).

Definitions used for flattening:
  * the editor-only direct-coordinate overrides (``lineart-visual.tex``),
  * the figure's body-local drawing macros (``\\newcommand`` with drawing
    commands in the body; text-only macros are never flattened),
  * a small allowlist of package drawing macros (icfig/icblocks components).

Calls whose arguments still contain unresolved control sequences in a
coordinate/name position (e.g. a loop variable of a loop that could not be
expanded) are left untouched: the editor's normal macro expansion (plus the
override shim) then still renders them, just without dragging.

Safety model: a macro is only flattened when its body (a) contains at least one
drawing command, and (b) contains no TeX programming the flattener cannot
evaluate (``\\pgfmath*``, ``\\foreach``, ``\\xdef``/``\\def``, counters, ...).
Macro definitions and ``\\tikzset`` blocks in the body are copied verbatim and
never rewritten.  Macro calls inside comments are ignored.
"""
import ast
import math
import re

from flatten import read_balanced, keep_extract_block

CONTROL_RE = re.compile(r'\\(?:[A-Za-z@]+|.)')
DRAWING_RE = re.compile(
    r'\\(?:draw|node|fill|filldraw|shade|shadedraw|path|coordinate|clip|pic|matrix)\b'
    r'|\\begin\s*\{scope\}'
)
# TeX programming / stateful constructs the textual flattener cannot evaluate.
UNSAFE_RE = re.compile(
    r'\\pgfmath|\\pgfkeys|\\xdef|\\edef|\\gdef|\\def(?![A-Za-z@])|\\let(?![A-Za-z@])'
    r'|\\foreach|\\stepcounter|\\setcounter|\\addtocounter|\\value(?![A-Za-z@])'
    r'|\\newcounter|\\newif|\\setlength|\\addtolength|\\newlength|\\newdimen'
    r'|\\if[a-zA-Z@]*|\\else(?![A-Za-z@])|\\fi(?![A-Za-z@])|\\csname|\\expandafter'
    r'|\\makeatletter|\\newcommand|\\renewcommand|\\providecommand|\\DeclareRobustCommand'
    r'|\\tikzset|\\definecolor|\\colorlet|\\pgfdeclarelayer|\\pgfsetlayers'
    r'|\\usetikzlibrary|\\RequirePackage|\\usepackage|\\input(?![A-Za-z@])|\\include(?![A-Za-z@])'
    r'|\\addplot|\\pgfplot|current bounding box'
)

DEF_COMMANDS = (
    '\\newcommand', '\\renewcommand', '\\providecommand', '\\DeclareRobustCommand',
    '\\def', '\\gdef', '\\edef', '\\xdef', '\\let', '\\tikzset', '\\pgfkeys',
    '\\newcounter', '\\newif', '\\newlength', '\\newdimen', '\\definecolor', '\\colorlet',
    '\\pgfdeclarelayer', '\\pgfsetlayers',
)


def strip_comments(text):
    """Remove unescaped ``%...`` comments, preserving newlines."""
    out, i, n = [], 0, len(text)
    while i < n:
        c = text[i]
        if c == '\\':
            out.append(text[i:i + 2])
            i += 2
            continue
        if c == '%':
            j = text.find('\n', i)
            if j < 0:
                break
            out.append('\n')
            i = j + 1
            continue
        out.append(c)
        i += 1
    return ''.join(out)


def definition_spans(text):
    """Spans of definition / style blocks that must be copied verbatim.

    ``\\newcommand`` bodies, ``\\def``/``\\let``, ``\\tikzset`` blocks and
    ``\\colorlet`` etc. are never flattened: rewriting calls inside a macro
    definition would bake its ``#1`` placeholders into the figure body.
    """
    spans = []
    i, n = 0, len(text)
    while i < n:
        c = text[i]
        if c == '\\':
            # ignore escaped characters / control symbols like \%
            m = CONTROL_RE.match(text, i)
            if not m:
                i += 2
                continue
            # comment right before this command? handled by caller scan
            name = m.group(0)
            if name in DEF_COMMANDS:
                blk = keep_extract_block(text, i, name)
                if blk:
                    spans.append((i, i + len(blk)))
                    i += len(blk)
                    continue
            i = m.end()
            continue
        if c == '%':
            j = text.find('\n', i)
            i = n if j < 0 else j + 1
            continue
        i += 1
    return spans


def _skip_ws_comments(text, i):
    n = len(text)
    while i < n:
        c = text[i]
        if c in ' \t\r\n':
            i += 1
            continue
        if c == '%':
            j = text.find('\n', i)
            i = n if j < 0 else j + 1
            continue
        break
    return i


class MacroDef:
    __slots__ = ('name', 'nargs', 'default', 'body')

    def __init__(self, name, nargs, default, body):
        self.name = name
        self.nargs = nargs
        self.default = default
        self.body = body

    def __repr__(self):
        return f'MacroDef({self.name}, nargs={self.nargs}, default={self.default!r})'


def parse_macro_defs(text):
    """Return {name: MacroDef} for every ``\\newcommand``-style definition."""
    text = strip_comments(text)
    defs = {}
    head = re.compile(r'\\(?:newcommand|renewcommand|providecommand|DeclareRobustCommand)\*?\s*')
    for m in head.finditer(text):
        i = m.end()
        # macro name: {\foo} or \foo
        if i < len(text) and text[i] == '{':
            inner, j = read_balanced(text, i)
            if inner is None:
                continue
            name = inner.strip()
            i = j
        elif i < len(text) and text[i] == '\\':
            nm = CONTROL_RE.match(text, i)
            if not nm:
                continue
            name = nm.group(0)
            i = nm.end()
        else:
            continue
        if not re.match(r'^\\[A-Za-z@]+$', name):
            continue
        i = _skip_ws_comments(text, i)
        nargs = 0
        default = None
        if i < len(text) and text[i] == '[':
            j = text.find(']', i)
            if j < 0:
                continue
            try:
                nargs = int(text[i + 1:j].strip())
            except ValueError:
                continue
            i = _skip_ws_comments(text, j + 1)
            default = None
            if i < len(text) and text[i] == '[':
                # optional first argument default
                depth = 0
                j = i
                while j < len(text):
                    c = text[j]
                    if c == '\\':
                        j += 2
                        continue
                    if c == '[':
                        depth += 1
                    elif c == ']':
                        depth -= 1
                        if depth == 0:
                            break
                    j += 1
                if j >= len(text):
                    continue
                default = text[i + 1:j]
                i = _skip_ws_comments(text, j + 1)
        if i >= len(text) or text[i] != '{':
            continue
        body, end = read_balanced(text, i)
        if body is None:
            continue
        if default is None:
            defs[name] = MacroDef(name, nargs, None, body)
        else:
            # \\newcommand{\\foo}[n][default]: n includes the optional arg.
            defs[name] = MacroDef(name, nargs, default, body)
    return defs


def is_flattenable_def(mdef):
    """True when the macro draws something and is safe to inline textually."""
    body = strip_comments(mdef.body)
    if not body.strip():
        return False
    if not DRAWING_RE.search(body):
        return False
    if UNSAFE_RE.search(body):
        return False
    if re.search(r'#[1-9][0-9]', body):
        return False
    return True


# ---------------------------------------------------------------------------
# Legacy body-local macro normalisation (catalog copies only; the figure body
# keeps its original definitions so the saved real source is unchanged).
# ---------------------------------------------------------------------------

PGFMATH_START_RE = re.compile(r'\\pgfmathparse(?![A-Za-z@])')
PGFMATH_ASSIGN_RE = re.compile(
    r'\\pgfmathparse\s*\{([^{}]*)\}\s*\\let\s*(\\[A-Za-z@]+)\s*\\pgfmathresult\s*')
SCOPE_SHIFT_RE = re.compile(
    r'\\begin\s*\{scope\}\s*\[\s*shift\s*=\s*\{\s*\(([^()]*)\)\s*\}\s*\]')
MM_SUFFIX_RE = re.compile(r'^(.*?)\s*mm\s*$', re.S)
SIMPLE_PARAM_RE = re.compile(r'^\s*#([1-9])\s*$')


def normalize_pgfmath_shift(body):
    """Rewrite a simple pgfmath variable-shift preamble to direct coordinates.

    ``\\pgfmathparse{#2}\\let\\dpx\\pgfmathresult
      \\pgfmathparse{#3}\\let\\dpy\\pgfmathresult
      \\begin{scope}[shift={(\\dpx mm,\\dpy mm)}]``
    becomes ``\\begin{scope}[shift={(#2,#3)}]``.  Only the exact pattern is
    touched: each temp variable must be a plain ``#n`` parameter, must only be
    used inside the shift coordinate (with an ``mm`` suffix), and must not be
    used later in the body.  Bare coordinates assume x=1mm,y=1mm; callers must
    only enable this for figures with those units.
    """
    out = []
    i, n = 0, len(body)
    while i < n:
        m = PGFMATH_START_RE.search(body, i)
        if not m:
            out.append(body[i:])
            break
        start = m.start()
        pos = start
        env = {}
        ok = True
        while True:
            a = PGFMATH_ASSIGN_RE.match(body, pos)
            if not a:
                break
            expr = a.group(1).strip()
            var = a.group(2)
            if not ok or not SIMPLE_PARAM_RE.match(expr) or var in env:
                # A malformed assignment invalidates the whole run; keep
                # consuming the consecutive assignments so a later one is not
                # mistaken for a fresh preamble (partial normalisation would
                # leave an undefined temp variable in the shift).
                ok = False
                pos = a.end()
            else:
                env[var] = expr
                pos = a.end()
            k = pos
            while k < n and body[k] in ' \t\r\n':
                k += 1
            if PGFMATH_ASSIGN_RE.match(body, k):
                pos = k
            else:
                pos = k
                break
        if not env or not ok:
            out.append(body[i:pos])
            i = pos
            continue
        sm = SCOPE_SHIFT_RE.match(body, pos)
        if not sm:
            out.append(body[i:pos])
            i = pos
            continue
        comps = _split_top_level(sm.group(1))
        if len(comps) != 2:
            out.append(body[i:pos])
            i = pos
            continue
        new_comps = []
        used = set()
        for comp in comps:
            c = comp.strip()
            used_here = [v for v in env if re.search(re.escape(v) + r'(?![A-Za-z@])', c)]
            if not used_here:
                new_comps.append(c)
                continue
            mm = MM_SUFFIX_RE.match(c)
            if not mm:
                ok = False
                break
            expr = mm.group(1).strip()
            for v in used_here:
                expr = re.sub(re.escape(v) + r'(?![A-Za-z@])', lambda _m, val=env[v]: val, expr)
                used.add(v)
            new_comps.append(expr)
        tail = body[sm.end():]
        if (not ok or used != set(env)
                or any(re.search(re.escape(v) + r'(?![A-Za-z@])', tail) for v in env)):
            out.append(body[i:pos])
            i = pos
            continue
        out.append(body[i:start])
        out.append('\\begin{scope}[shift={(' + ','.join(new_comps) + ')}]')
        i = sm.end()
    return ''.join(out)


SINGLE_FOREACH_RE = re.compile(r'\\foreach\s+(\\[A-Za-z@]+)\s+in\s*\{')
INT_ITEM_RE = re.compile(r'^\s*([+-]?\d+)\s*$')
RANGE_DOTS = '...'
MAX_RANGE_ITEMS = 64


def _foreach_var_subst(text, var, value):
    return re.sub(re.escape(var) + r'(?![A-Za-z@])', lambda _m: value, text)


def _range_values(inner, max_items=MAX_RANGE_ITEMS):
    """Integers of a simple `{a,...,b}` / `{a,...,b,...,c}` range, else None."""
    items = [x.strip() for x in _split_top_level(inner)]
    nums = None
    if len(items) == 3 and items[1] == RANGE_DOTS:
        a = INT_ITEM_RE.match(items[0])
        b = INT_ITEM_RE.match(items[2])
        if a and b:
            start, end = int(a.group(1)), int(b.group(1))
            step = 1 if end >= start else -1
            nums = list(range(start, end + step, step))
    elif len(items) == 4 and items[2] == RANGE_DOTS:
        # TeX's stepped form is {a,b,...,c}: step = b - a.
        a = INT_ITEM_RE.match(items[0])
        b = INT_ITEM_RE.match(items[1])
        c = INT_ITEM_RE.match(items[3])
        if a and b and c:
            start, second, end = int(a.group(1)), int(b.group(1)), int(c.group(1))
            step = second - start
            if step != 0:
                nums = []
                v = start
                if step > 0:
                    while v <= end:
                        nums.append(v)
                        v += step
                else:
                    while v >= end:
                        nums.append(v)
                        v += step
    if nums is None or not nums or len(nums) > max_items:
        return None
    return nums


def expand_integer_ranges(text, skip_definitions=False, predicate=None,
                          max_items=MAX_RANGE_ITEMS):
    """Expand simple single-variable integer range ``\\foreach`` loops.

    ``\\foreach \\k in {0,...,7} { ... }`` (and the ``{a,...,b,...,c}``
    step form) is expanded into explicit statements with the loop variable
    substituted, when the range is numeric and at most ``max_items`` long.
    Multi-variable/range lists that are not an integer range are left alone.
    With ``skip_definitions`` the macro definitions and ``\\tikzset`` blocks
    of the current text are left verbatim (recomputed after each expansion).
    ``predicate(loop_body)`` optionally restricts expansion (used for the
    figure body: only loops containing a flattenable call).
    """
    for _pass in range(8):
        spans = definition_spans(text) if skip_definitions else []
        out = []
        cursor = 0
        changed = False
        while True:
            m = SINGLE_FOREACH_RE.search(text, cursor)
            if not m:
                out.append(text[cursor:])
                break
            start = m.start()
            var = m.group(1)
            inner, after_list = read_balanced(text, m.end() - 1)
            if inner is None:
                out.append(text[cursor:])
                break
            if any(s <= start < e for s, e in spans):
                out.append(text[cursor:after_list])
                cursor = after_list
                continue
            j = after_list
            while j < len(text) and text[j] in ' \t\r\n':
                j += 1
            if j >= len(text) or text[j] != '{':
                out.append(text[cursor:after_list])
                cursor = after_list
                continue
            loop_body, after_body = read_balanced(text, j)
            if loop_body is None:
                out.append(text[cursor:after_list])
                cursor = after_list
                continue
            nums = _range_values(inner, max_items)
            if nums is None or (predicate is not None and not predicate(loop_body)):
                out.append(text[cursor:after_list])
                cursor = after_list
                continue
            expanded = [_foreach_var_subst(loop_body, var, str(v)).strip('\n') for v in nums]
            out.append(text[cursor:start])
            out.append('\n'.join(expanded))
            cursor = after_body
            changed = True
        text = ''.join(out)
        if not changed:
            break
    return text


IFNUM_COND_RE = re.compile(
    r'\\ifnum\s*([+-]?\d+)\s*([<>=])\s*([+-]?\d+)\s*(?:\\relax(?![A-Za-z@])\s*)?')


def _next_ifnum(text, start, spans):
    """Index of the next ``\\ifnum`` outside comments/protected spans, or None."""
    i, n = start, len(text)
    si = 0
    while si < len(spans) and spans[si][1] <= i:
        si += 1
    while i < n:
        while si < len(spans) and spans[si][1] <= i:
            si += 1
        if si < len(spans) and spans[si][0] <= i < spans[si][1]:
            i = spans[si][1]
            continue
        c = text[i]
        if c == '%':
            j = text.find('\n', i)
            i = n if j < 0 else j + 1
            continue
        if c == '\\':
            m = CONTROL_RE.match(text, i)
            if not m:
                i += 2
                continue
            if m.group(0) == '\\ifnum':
                return i
            i = m.end()
            continue
        i += 1
    return None


def _evaluate_one_ifnum(text, spans):
    """Resolve the first simple numeric ``\\ifnum`` outside spans; return new text or None."""
    n = len(text)
    start = _next_ifnum(text, 0, spans)
    while start is not None:
        cond = IFNUM_COND_RE.match(text, start)
        if cond is not None:
            break
        start = _next_ifnum(text, start + len('\\ifnum'), spans)
    if start is None:
        return None
    cond = IFNUM_COND_RE.match(text, start)
    lhs, op, rhs = int(cond.group(1)), cond.group(2), int(cond.group(3))
    truth = lhs < rhs if op == '<' else lhs > rhs if op == '>' else lhs == rhs
    cur = cond.end()
    depth = 1
    else_pos = else_end = None
    fi_pos = fi_end = None
    j = cur
    while j < n:
        c = text[j]
        if c == '%':
            k = text.find('\n', j)
            j = n if k < 0 else k + 1
            continue
        if c == '\\':
            m = CONTROL_RE.match(text, j)
            if not m:
                j += 2
                continue
            name = m.group(0)
            if name == '\\else':
                if depth == 1 and else_pos is None:
                    else_pos = j
                    else_end = m.end()
            elif name == '\\fi':
                depth -= 1
                if depth == 0:
                    fi_pos = j
                    fi_end = m.end()
                    break
            elif name.startswith('\\if') and name != '\\ifthenelse':
                depth += 1
            j = m.end()
            continue
        j += 1
    if fi_pos is None:
        return None
    if truth:
        chosen = text[cur:else_pos] if else_pos is not None else text[cur:fi_pos]
    else:
        chosen = text[else_end:fi_pos] if else_pos is not None else ''
    return text[:start] + chosen + text[fi_end:]


def evaluate_simple_ifnum(text, skip_definitions=False, max_steps=64):
    """Resolve simple numeric ``\\ifnum <int> <op> <int> ... \\else ... \\fi``.

    Only conditionals whose two operands parse as integers are evaluated; the
    marker commands are removed and the selected branch is kept.  Nested
    conditionals are balanced.  With ``skip_definitions`` the macro definitions
    / style blocks are left untouched.  Non-numeric conditions (e.g. still
    containing a loop variable) are left for the editor.
    """
    for _step in range(max_steps):
        spans = definition_spans(text) if skip_definitions else []
        result = _evaluate_one_ifnum(text, spans)
        if result is None:
            return text
        text = result
    return text


def bbox_macro_names(body):
    """Body-local macros whose definition reads ``current bounding box``."""
    names = set()
    for name, mdef in parse_macro_defs(body).items():
        if 'current bounding box' in mdef.body and re.match(r'^\\[A-Za-z]+$', name):
            names.add(name)
    return names


def neutralize_bbox_calls(text, names, skip_definitions=True):
    """Hide calls to current-bounding-box macros from the editor's expander.

    ``\\whitebackground[6mm]`` becomes ``\\csname whitebackground\\endcsname[6mm]``.
    The editor treats ``\\csname`` as an unknown statement and ignores it (no
    current-bounding-box coordinate explosion); real TeX expands ``\\csname``
    back to the macro and keeps drawing the paper background.  The body
    definition is left untouched, so a save keeps the background and the real
    build stays valid (verified byte-identical output).
    """
    if not names:
        return text
    spans = definition_spans(text) if skip_definitions else []
    out = []
    i, n = 0, len(text)
    si = 0
    while i < n:
        while si < len(spans) and spans[si][1] <= i:
            si += 1
        if si < len(spans) and spans[si][0] <= i < spans[si][1]:
            end = spans[si][1]
            out.append(text[i:end])
            i = end
            continue
        c = text[i]
        if c == '%':
            j = text.find('\n', i)
            end = n if j < 0 else j
            out.append(text[i:end])
            i = end
            continue
        if c == '\\':
            m = CONTROL_RE.match(text, i)
            if not m:
                out.append(text[i:i + 2])
                i += 2
                continue
            name = m.group(0)
            if name in names:
                out.append('\\csname ' + name[1:] + '\\endcsname')
                i = m.end()
                continue
            out.append(name)
            i = m.end()
            continue
        out.append(c)
        i += 1
    return ''.join(out)


def prepare_definition_body(body, unit_mm=False):
    """Preprocess a catalog copy of a body-local macro definition."""
    out = strip_comments(body)
    if unit_mm:
        out = normalize_pgfmath_shift(out)
        out = expand_integer_ranges(out)
        out = normalize_pgfmath_shift(out)
    else:
        out = expand_integer_ranges(out)
    return out


def local_drawing_defs(body, unit_mm=False):
    """Flattenable macros defined in the figure body itself."""
    out = {}
    for name, mdef in parse_macro_defs(body).items():
        if name.startswith('\\lart@') or name.startswith('\\icb@') or name.startswith('\\icp@'):
            continue
        prepared = prepare_definition_body(mdef.body, unit_mm=unit_mm)
        if prepared != mdef.body:
            mdef = MacroDef(mdef.name, mdef.nargs, mdef.default, prepared)
        if is_flattenable_def(mdef):
            out[name] = mdef
    return out


def _arg_contexts(body, nargs):
    """For each parameter, the set of syntactic contexts it appears in.

    Contexts: ``coord`` (parentheses), ``opt`` (brackets), ``text`` (anything
    else, i.e. node text).  An argument may only contain a control sequence
    (other than plain text macros) when every use is in ``text`` context.
    """
    contexts = {}
    stack = []
    i, n = 0, len(body)
    while i < n:
        c = body[i]
        if c == '\\':
            m = CONTROL_RE.match(body, i)
            i = m.end() if m else i + 2
            continue
        if c == '%':
            j = body.find('\n', i)
            i = n if j < 0 else j + 1
            continue
        if c in '{([':
            stack.append(c)
            i += 1
            continue
        if c in '})]':
            want = {'}': '{', ')': '(', ']': '['}[c]
            if stack and stack[-1] == want:
                stack.pop()
            elif want in stack:
                while stack and stack[-1] != want:
                    stack.pop()
                if stack:
                    stack.pop()
            i += 1
            continue
        if c == '#' and i + 1 < n and body[i + 1] in '123456789':
            k = int(body[i + 1])
            enclosing = None
            for b in reversed(stack):
                if b in '([':
                    enclosing = b
                    break
            ctx = 'coord' if enclosing == '(' else 'opt' if enclosing == '[' else 'text'
            contexts.setdefault(k, set()).add(ctx)
            i += 2
            continue
        i += 1
    return contexts


# Package component macros that need counter / pgfmath / list state; they are
# flattened by dedicated handlers rather than the generic text substitution.
# `\vwire{x}{y_start}{y_end}{hop-y-list}`: vertical wire with right-bulging
# jump arcs.  Legacy figures define it with \xdef/\foreach/\pgfmathsetmacro,
# which the generic flattener cannot evaluate; when the body-local definition
# matches this exact shape we emulate it directly (see MacroFlattener._vwire).
VWIRE_XDEF_START_RE = re.compile(r'\\xdef\s*\\vwprev\s*\{\s*#2\s*\}')
VWIRE_FOREACH_RE = re.compile(r'\\foreach\s+\\vwy\s+in\s*\{\s*#4\s*\}')
VWIRE_PLUS_RE = re.compile(
    r'\\pgfmathsetmacro\s*\{\s*\\vwa\s*\}\s*\{\s*\\vwy\s*\+\s*([\d.]+)\s*\}')
VWIRE_MINUS_RE = re.compile(
    r'\\pgfmathsetmacro\s*\{\s*\\vwb\s*\}\s*\{\s*\\vwy\s*-\s*([\d.]+)\s*\}')
VWIRE_XDEF_STEP_RE = re.compile(r'\\xdef\s*\\vwprev\s*\{\s*\\vwb\s*\}')
VWIRE_ARC_RE = re.compile(
    r'arc\s*\[\s*start angle\s*=\s*90\s*,\s*end angle\s*=\s*-90\s*,\s*radius\s*=\s*([\d.]+)\s*\]')
VWIRE_SEG_RE = re.compile(
    r'\\draw\s*\[\s*lwire\s*\]\s*\(\s*#1\s*,\s*\\vwprev\s*\)\s*--\s*\(\s*#1\s*,\s*#3\s*\)')


def parse_vwire_radius(body):
    """Radius of a body-local \\vwire definition matching the legacy pattern, else None."""
    if not (VWIRE_XDEF_START_RE.search(body)
            and VWIRE_FOREACH_RE.search(body)
            and VWIRE_XDEF_STEP_RE.search(body)
            and VWIRE_SEG_RE.search(body)):
        return None
    plus = VWIRE_PLUS_RE.search(body)
    minus = VWIRE_MINUS_RE.search(body)
    arc = VWIRE_ARC_RE.search(body)
    if not (plus and minus and arc):
        return None
    try:
        values = [float(plus.group(1)), float(minus.group(1)), float(arc.group(1))]
    except ValueError:
        return None
    if max(values) - min(values) > 1e-9:
        return None
    # the draw calls that form the hop must be present too
    if not re.search(r'\\draw\s*\[\s*lwire\s*\]\s*\(\s*#1\s*,\s*\\vwa\s*\)', body):
        return None
    return values[2]


SPECIAL_NAMES = ('\\icstate', '\\icbitfield', '\\icbusout')


def _split_top_level(text, sep=','):
    parts, depth, start, i = [], 0, 0, 0
    while i < len(text):
        c = text[i]
        if c == '\\':
            i += 2
            continue
        if c in '{[(':
            depth += 1
        elif c in '}])':
            depth = max(0, depth - 1)
        elif c == sep and depth == 0:
            parts.append(text[start:i])
            start = i + 1
        i += 1
    parts.append(text[start:])
    return parts


def eval_number(expr):
    """Evaluate a small arithmetic expression (mm suffix allowed); None if unsafe."""
    if expr is None:
        return None
    e = expr.strip()
    if e.endswith('mm'):
        e = e[:-2].strip()
    if not e or '\\' in e:
        return None
    try:
        tree = ast.parse(e, mode='eval')
    except SyntaxError:
        return None

    def ev(node):
        if isinstance(node, ast.Expression):
            return ev(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
            return float(node.value)
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
            v = ev(node.operand)
            return v if isinstance(node.op, ast.UAdd) else -v
        if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Sub, ast.Mult, ast.Div)):
            a, b = ev(node.left), ev(node.right)
            if isinstance(node.op, ast.Add):
                return a + b
            if isinstance(node.op, ast.Sub):
                return a - b
            if isinstance(node.op, ast.Mult):
                return a * b
            if b == 0:
                raise ValueError('division by zero')
            return a / b
        raise ValueError('unsupported expression')

    try:
        value = ev(tree)
    except (ValueError, TypeError, OverflowError):
        return None
    if not math.isfinite(value):
        return None
    return value


def fmt_number(value):
    rounded = round(value, 4)
    if abs(rounded - round(rounded)) < 1e-9:
        return str(int(round(rounded)))
    return f'{rounded:.4f}'.rstrip('0').rstrip('.')


MOD_ENTRY_RE = re.compile(r'^\s*(xshift|yshift)\s*=\s*(.+?)\s*$')


def rewrite_modifier_coordinates(text):
    """Rewrite ``([xshift=X,yshift=Y]target)`` to ``($(target)+(X,Y)$)``.

    The editor ignores ``xshift``/``yshift`` modifiers on named coordinates
    (they render as plain ``target``), which misplaces labels such as the
    icfig title/zone label and the icportin/icportout ports.  The calc form is
    equivalent TikZ (icfig loads the ``calc`` library) and the editor does
    evaluate it.  Only pure xshift/yshift modifier lists are rewritten; any
    other modifier or a perpendicular target is left untouched.
    """
    out = []
    i, n = 0, len(text)
    while i < n:
        j = text.find('([', i)
        if j < 0:
            out.append(text[i:])
            break
        # ignore escaped bracket
        if j > 0 and text[j - 1] == '\\':
            out.append(text[i:j + 2])
            i = j + 2
            continue
        close = text.find(']', j + 2)
        if close < 0:
            out.append(text[i:])
            break
        spec = text[j + 2:close]
        entries = [e.strip() for e in _split_top_level(spec) if e.strip()]
        shifts = {}
        ok = bool(entries)
        for entry in entries:
            m = MOD_ENTRY_RE.match(entry)
            if not m or m.group(1) in shifts:
                ok = False
                break
            shifts[m.group(1)] = m.group(2).strip()
        if not ok:
            out.append(text[i:j + 2])
            i = j + 2
            continue
        k = close + 1
        while k < n and text[k] in ' \t':
            k += 1
        # target runs to the matching ')' (no nested parens in anchors/coords)
        end = k
        while end < n and text[end] not in '()':
            end += 1
        if end >= n or text[end] != ')':
            out.append(text[i:j + 2])
            i = j + 2
            continue
        target = text[k:end].strip()
        if not target or '-|' in target or '|-' in target:
            out.append(text[i:j + 2])
            i = j + 2
            continue
        dx = shifts.get('xshift', '0')
        dy = shifts.get('yshift', '0')
        out.append(text[i:j])
        out.append('($(' + target + ')+(' + dx + ',' + dy + ')$)')
        i = end + 1
    return ''.join(out)


class MacroFlattener:
    def __init__(self, defs, max_depth=8, on_warn=None, special_names=(),
                 vwire_specs=None):
        self.defs = dict(defs)
        self.max_depth = max_depth
        self.on_warn = on_warn or (lambda msg: None)
        self.special_names = set(special_names)
        self.vwire_specs = dict(vwire_specs or {})
        # call detection regex for loops (names longest first)
        names = sorted(self.defs, key=len, reverse=True)
        self.call_re = (re.compile('(?:' + '|'.join(re.escape(n) for n in names) + r')(?![A-Za-z@])')
                        if names else None)
        self._contexts = {}

    def _contexts_for(self, mdef):
        key = mdef.name
        if key not in self._contexts:
            self._contexts[key] = _arg_contexts(mdef.body, mdef.nargs)
        return self._contexts[key]

    def _parse_call(self, text, i, mdef):
        """Parse one macro invocation.  Returns (args, end_index) or None."""
        nargs = mdef.nargs
        if nargs <= 0:
            return [], i
        args = []
        cursor = i
        required = nargs
        if mdef.default is not None:
            cursor = _skip_ws_comments(text, cursor)
            if cursor < len(text) and text[cursor] == '[':
                opt = self._read_optional(text, cursor)
                if opt is None:
                    return None
                value, cursor = opt
                args.append(value)
            else:
                args.append(mdef.default)
            required -= 1
        for _ in range(required):
            cursor = _skip_ws_comments(text, cursor)
            if cursor >= len(text):
                return None
            c = text[cursor]
            if c == '{':
                inner, end = read_balanced(text, cursor)
                if inner is None:
                    return None
                args.append(inner)
                cursor = end
            elif c == '\\':
                m = CONTROL_RE.match(text, cursor)
                if not m:
                    return None
                args.append(m.group(0))
                cursor = m.end()
            else:
                args.append(c)
                cursor += 1
        return args, cursor

    @staticmethod
    def _read_optional(text, i):
        # text[i] == '['; brackets inside braces do not close the optional arg.
        depth_brace = 0
        depth_bracket = 1
        j = i + 1
        n = len(text)
        while j < n:
            c = text[j]
            if c == '\\':
                j += 2
                continue
            if c == '%':
                k = text.find('\n', j)
                j = n if k < 0 else k + 1
                continue
            if c == '{':
                depth_brace += 1
            elif c == '}':
                depth_brace = max(0, depth_brace - 1)
            elif c == '[' and depth_brace == 0:
                depth_bracket += 1
            elif c == ']' and depth_brace == 0:
                depth_bracket -= 1
                if depth_bracket == 0:
                    return text[i + 1:j], j + 1
            j += 1
        return None

    def _args_safe(self, mdef, args):
        contexts = self._contexts_for(mdef)
        for idx, arg in enumerate(args, start=1):
            if '\\' not in arg:
                continue
            used = contexts.get(idx, set())
            if not used or any(ctx != 'text' for ctx in used):
                return False
        return True

    def _substitute(self, mdef, args):
        body = strip_comments(mdef.body)

        def repl(m):
            k = int(m.group(1))
            return args[k - 1] if k <= len(args) else m.group(0)

        out = re.sub(r'#([1-9])(?![0-9])', repl, body)
        if re.search(r'#([1-9])(?![0-9])', out):
            return None
        return out

    @staticmethod
    def _is_single_scope(text):
        t = text.strip()
        if not t.startswith('\\begin{scope}'):
            return False
        depth = 0
        i = 0
        while i < len(t):
            if t.startswith('\\begin{scope}', i):
                depth += 1
                i += len('\\begin{scope}')
                continue
            if t.startswith('\\end{scope}', i):
                depth -= 1
                i += len('\\end{scope}')
                if depth == 0:
                    return t[i:].strip() == ''
                continue
            i += 1
        return False

    @staticmethod
    def _statement_count(text):
        return len(re.findall(
            r'\\(?:draw|node|fill|filldraw|shade|shadedraw|path|coordinate|clip|pic|matrix)\b', text))

    def _wrap(self, expanded):
        t = expanded.strip()
        if not t:
            return expanded
        if self._is_single_scope(t):
            return expanded
        if self._statement_count(t) > 1:
            return '\n\\begin{scope}\n' + expanded.strip('\n') + '\n\\end{scope}\n'
        return expanded

    def _expand(self, mdef, args, depth, active):
        if depth > self.max_depth or mdef.name in active:
            self.on_warn(f'flatten: recursion limit for {mdef.name}')
            return None
        expanded = self._substitute(mdef, args)
        if expanded is None:
            self.on_warn(f'flatten: could not substitute {mdef.name}')
            return None
        # Recursively flatten nested component calls inside the expansion.
        expanded = self._flatten_text(expanded, depth + 1, active | {mdef.name})
        expanded = rewrite_modifier_coordinates(expanded)
        return self._wrap(expanded)

    def flatten(self, body):
        spans = definition_spans(body)
        out = self._flatten_text(body, 0, frozenset(), spans=spans)
        out = self._flatten_specials(out, definition_spans(out))
        return out

    @staticmethod
    def _self_terminated(expanded):
        t = expanded.rstrip()
        return t.endswith(';') or t.endswith('\\end{scope}')

    @staticmethod
    def _consume_semicolon(text, end):
        """If the source wrote ``\macro{...};`` and the expansion already ends
        with ``;`` / ``\end{scope}``, drop the now-redundant semicolon(s).  The
        editor reports a stray ``;`` after ``\end{scope}`` as a parse error."""
        j = end
        n = len(text)
        while j < n:
            k = j
            while k < n and text[k] in ' \t':
                k += 1
            if k < n and text[k] == ';':
                j = k + 1
            else:
                break
        return j

    def _flatten_text(self, text, depth, active, spans=None):
        spans = spans or []
        span_index = 0
        out = []
        i, n = 0, len(text)
        while i < n:
            while span_index < len(spans) and spans[span_index][1] <= i:
                span_index += 1
            if span_index < len(spans) and spans[span_index][0] == i:
                end = spans[span_index][1]
                out.append(text[i:end])
                i = end
                continue
            c = text[i]
            if c == '%':
                j = text.find('\n', i)
                end = n if j < 0 else j
                out.append(text[i:end])
                i = end
                continue
            if c == '\\':
                m = CONTROL_RE.match(text, i)
                if not m:
                    out.append(text[i:i + 2])
                    i += 2
                    continue
                name = m.group(0)
                mdef = self.defs.get(name)
                if mdef is not None and name not in active and depth <= self.max_depth:
                    parsed = self._parse_call(text, m.end(), mdef)
                    if parsed is not None:
                        args, end = parsed
                        if self._args_safe(mdef, args):
                            expanded = self._expand(mdef, args, depth, active)
                            if expanded is not None:
                                out.append(expanded)
                                i = self._consume_semicolon(text, end) if self._self_terminated(expanded) else end
                                continue
                out.append(name)
                i = m.end()
                continue
            out.append(c)
            i += 1
        return ''.join(out)

    def contains_call(self, text):
        """True when text contains a call to a flattenable macro (outside comments)."""
        if self.call_re is None:
            return False
        i, n = 0, len(text)
        while i < n:
            c = text[i]
            if c == '%':
                j = text.find('\n', i)
                i = n if j < 0 else j + 1
                continue
            if c == '\\':
                m = CONTROL_RE.match(text, i)
                if not m:
                    i += 2
                    continue
                if m.group(0) in self.defs or m.group(0) in self.special_names:
                    return True
                i = m.end()
                continue
            i += 1
        return False


    # ----- special handlers (stateful package macros) -------------------
    def _read_args(self, text, i, nargs, optional_default=None):
        """Parse invocation arguments at ``i`` (after the macro name)."""
        args = []
        cursor = i
        required = nargs
        if optional_default is not None:
            cursor = _skip_ws_comments(text, cursor)
            if cursor < len(text) and text[cursor] == '[':
                opt = self._read_optional(text, cursor)
                if opt is None:
                    return None
                value, cursor = opt
                args.append(value)
            else:
                args.append(optional_default)
            required -= 1
        for _ in range(required):
            cursor = _skip_ws_comments(text, cursor)
            if cursor >= len(text):
                return None
            c = text[cursor]
            if c == '{':
                inner, end = read_balanced(text, cursor)
                if inner is None:
                    return None
                args.append(inner)
                cursor = end
            elif c == '\\':
                m = CONTROL_RE.match(text, cursor)
                if not m:
                    return None
                args.append(m.group(0))
                cursor = m.end()
            else:
                args.append(c)
                cursor += 1
        return args, cursor

    def _all_calls_parse(self, text, name, nargs, optional_default, spans):
        """Check every top-level call of ``name`` parses and has literal names."""
        i, n = 0, len(text)
        spans = spans or []
        si = 0
        while i < n:
            while si < len(spans) and spans[si][1] <= i:
                si += 1
            if si < len(spans) and spans[si][0] == i:
                i = spans[si][1]
                continue
            c = text[i]
            if c == '%':
                j = text.find('\n', i)
                i = n if j < 0 else j + 1
                continue
            if c == '\\':
                m = CONTROL_RE.match(text, i)
                if not m:
                    i += 2
                    continue
                if m.group(0) == name:
                    parsed = self._read_args(text, m.end(), nargs, optional_default)
                    if parsed is None:
                        return False
                    args, end = parsed
                    if '\\' in args[1 if optional_default is not None else 0]:
                        return False  # node name with unresolved variable
                    i = end
                    continue
                i = m.end()
                continue
            i += 1
        return True

    def _flatten_specials(self, text, spans):
        if not self.special_names:
            return text
        spans = spans or []
        has_state = re.search(r'\\icstate(?![A-Za-z@])', text) is not None
        state_ok = has_state and self._all_calls_parse(text, '\\icstate', 3, 'st', spans)
        out = []
        i, n = 0, len(text)
        si = 0
        count = 0
        while i < n:
            while si < len(spans) and spans[si][1] <= i:
                si += 1
            if si < len(spans) and spans[si][0] == i:
                end = spans[si][1]
                out.append(text[i:end])
                i = end
                continue
            c = text[i]
            if c == '%':
                j = text.find('\n', i)
                end = n if j < 0 else j
                out.append(text[i:end])
                i = end
                continue
            if c == '\\':
                m = CONTROL_RE.match(text, i)
                if not m:
                    out.append(text[i:i + 2])
                    i += 2
                    continue
                name = m.group(0)
                if name in self.vwire_specs:
                    parsed = self._read_args(text, m.end(), 4)
                    if parsed is not None:
                        expanded = self._vwire(parsed[0], self.vwire_specs[name])
                        if expanded is not None:
                            out.append(expanded)
                            i = (self._consume_semicolon(text, parsed[1])
                                 if self._self_terminated(expanded) else parsed[1])
                            continue
                if name == '\\icstatesreset' and state_ok:
                    count = 0
                    out.append('')  # counter reset no longer needed once states are explicit
                    i = m.end()
                    continue
                if name == '\\icstate' and state_ok:
                    parsed = self._read_args(text, m.end(), 3, 'st')
                    if parsed is not None:
                        args, end = parsed
                        style, node_id, body = args
                        x = fmt_number(count * 62)
                        count += 1
                        out.append(f'\\node[{style}] ({node_id}) at ({x}mm,0) {{{body}}};')
                        i = self._consume_semicolon(text, end)
                        continue
                if name == '\\icbitfield':
                    parsed = self._read_args(text, m.end(), 3)
                    if parsed is not None:
                        expanded = self._icbitfield(parsed[0])
                        if expanded is not None:
                            out.append(expanded)
                            i = self._consume_semicolon(text, parsed[1])
                            continue
                if name == '\\icbusout':
                    parsed = self._read_args(text, m.end(), 2)
                    if parsed is not None:
                        expanded = self._icbusout(parsed[0])
                        if expanded is not None:
                            out.append(expanded)
                            i = self._consume_semicolon(text, parsed[1])
                            continue
                out.append(name)
                i = m.end()
                continue
            out.append(c)
            i += 1
        return ''.join(out)

    @staticmethod
    def _vwire(args, radius):
        """Emulate legacy \\vwire{x}{start}{end}{hop-y,...}.

        Vertical line from start to end; at every hop y the line stops at
        y+radius, draws a right-bulging semicircular arc
        (start angle 90 -> end angle -90) and resumes at y-radius.  Geometry is
        identical to the real macro (same coordinates, same arc command).
        """
        x = eval_number(args[0])
        y_start = eval_number(args[1])
        y_end = eval_number(args[2])
        if x is None or y_start is None or y_end is None:
            return None
        hops = []
        for raw in _split_top_level(args[3]):
            raw = raw.strip()
            if not raw:
                continue
            value = eval_number(raw)
            if value is None:
                return None
            hops.append(value)
        rows = ['\\begin{scope}']
        prev = y_start
        for y in hops:
            a = y + radius
            b = y - radius
            rows.append(
                f'\\draw[lwire] ({fmt_number(x)},{fmt_number(prev)}) -- ({fmt_number(x)},{fmt_number(a)});')
            rows.append(
                f'\\draw[lwire] ({fmt_number(x)},{fmt_number(a)})'
                f' arc[start angle=90, end angle=-90, radius={fmt_number(radius)}];')
            prev = b
        rows.append(
            f'\\draw[lwire] ({fmt_number(x)},{fmt_number(prev)}) -- ({fmt_number(x)},{fmt_number(y_end)});')
        rows.append('\\end{scope}')
        return '\n'.join(rows)

    @staticmethod
    def _icbitfield(args):
        x0, y0, items = args
        bx = eval_number(x0)
        by = eval_number(y0)
        if bx is None or by is None:
            return None
        rows = []
        for raw in _split_top_level(items):
            item = raw.strip()
            if not item:
                continue
            parts = [p.strip() for p in _split_top_level(item, '/')]
            if len(parts) != 3:
                return None
            msb, lsb, label = parts
            m = eval_number(msb)
            l = eval_number(lsb)
            if m is None or l is None or m < l:
                return None
            width = (m - l + 1) * 2.4
            xr = bx + width
            xm = (bx + xr) / 2.0
            ym = by + 4
            rows.append(
                '\\begin{scope}\n'
                f'  \\draw[draw=icmuted, line width=0.65pt, fill=icpaperii]'
                f' ({fmt_number(bx)}mm,{fmt_number(by)}mm) rectangle ({fmt_number(xr)}mm,{fmt_number(by + 8)}mm);\n'
                f'  \\node[font=\\fontsize{{6.8}}{{8}}\\selectfont, text=icink] at ({fmt_number(xm)}mm,{fmt_number(ym)}mm) {{{label}}};\n'
                f'  \\node[font=\\ttfamily\\fontsize{{5.4}}{{6.4}}\\selectfont, text=icsoft] at ({fmt_number(xm)}mm,{fmt_number(by - 2.2)}mm) {{{msb}:{lsb}}};\n'
                '\\end{scope}'
            )
            bx = xr
        if not rows:
            return None
        return '\n'.join(rows)

    @staticmethod
    def _icbusout(args):
        node_id, labels_raw = args
        if '\\' in node_id:
            return None
        labels = [lab.strip() for lab in _split_top_level(labels_raw) if lab.strip()]
        if not labels:
            return None
        rows = [
            '\\begin{scope}',
            f'\\coordinate ({node_id}-bus) at ([xshift=9mm, yshift=-3mm]{node_id}.east);',
            f'\\draw[ic-bus] ($({node_id}.east)+(0,-3mm)$) -- ({node_id}-bus);',
        ]
        for index, label in enumerate(labels, start=1):
            dy = -3.2 * (index - 1)
            rows.append(
                f'\\draw[draw=icmuted, line width=0.45pt] ($({node_id}-bus)+(0,{fmt_number(dy)}mm)$) -- ++(3mm,0);'
            )
            rows.append(
                f'\\node[ic-port, anchor=west] at ($({node_id}-bus)+(3mm,{fmt_number(dy)}mm)$) {{{label}}};'
            )
        last = -3.2 * (len(labels) - 1)
        rows.append(
            f'\\draw[draw=icmuted, line width=0.45pt] ({node_id}-bus) -- ++(0,{fmt_number(last)}mm);'
        )
        rows.append('\\end{scope}')
        return '\n'.join(rows)


# ---------------------------------------------------------------------------
# Legacy tabular nodes (old bch15_5-1214 syn figures)
#
# The editor renders a `tabular` inside node text as a single line and does not
# wrap paragraph (`p{...}`) cells, so a table with a long paragraph row makes
# its node box thousands of points wide.  For such tables the projection
# replaces the tabular environment with a `\parbox{width}{...}` of plain
# lines (`\\` separated, cells joined by `\quad`): the editor wraps/renders it
# compactly (and shows CJK fallback text, which array cells drop), and the real
# XeLaTeX build still typesets the same cell text in a box of the same width.
# The transformation is persisted on save (valid, readable source; only the
# table's column alignment is lost).  Tables without paragraph columns are
# left untouched because the editor already renders them acceptably.
# ---------------------------------------------------------------------------

TABULAR_BEGIN_RE = re.compile(r'\\begin\s*\{tabular\}')
TABULAR_END_RE = re.compile(r'\\end\s*\{tabular\}')
PCOL_RE = re.compile(r'[pmb]\s*\{([^{}]*)\}')
FONTSIZE_ONLY_RE = re.compile(
    r'^\s*(\\fontsize\s*\{\s*([\d.]+)\s*\}\s*\{\s*([\d.]+)\s*\}\s*\\selectfont\s*)?$')

_CMD_EM = {
    'alpha': 0.6, 'beta': 0.5, 'gamma': 0.5, 'delta': 0.5, 'epsilon': 0.5,
    'cdot': 0.3, 'otimes': 0.75, 'oplus': 0.75, 'sum': 0.75, 'times': 0.6,
    'rightarrow': 1.0, 'leftarrow': 1.0, 'quad': 1.0, 'qquad': 2.0,
    'mathrm': 0.0, 'textbf': 0.0, 'emph': 0.0, 'texttt': 0.0, 'textsf': 0.0,
    'ttfamily': 0.0, 'bfseries': 0.0, 'fontsize': 0.0, 'selectfont': 0.0,
    'relax': 0.0, 'bar': 0.0, 'overline': 0.0,
    '_': 0.5, '&': 0.6, '%': 0.6, '$': 0.5, '{': 0.4, '}': 0.4,
    ',': 0.2, ';': 0.25, ':': 0.2, '!': 0.2, ' ': 0.33, '\\': 0.0,
}


def _char_em(c):
    if c.isspace():
        return 0.33
    o = ord(c)
    if o > 0x2E7F:
        return 1.0  # CJK / fullwidth
    if o > 127:
        return 0.6
    if c.isdigit():
        return 0.5
    if c.islower():
        return 0.46
    if c.isupper():
        return 0.62
    return {
        '.': 0.28, ',': 0.28, ':': 0.28, ';': 0.28, '-': 0.35, '/': 0.35,
        '_': 0.5, '(': 0.35, ')': 0.35, '[': 0.35, ']': 0.35, '=': 0.62,
        '+': 0.62, '*': 0.5, '|': 0.28, '<': 0.55, '>': 0.55, "'": 0.2,
        '"': 0.4, '!': 0.3, '?': 0.45, '&': 0.7, '@': 0.6, '#': 0.6,
        '~': 0.33,
    }.get(c, 0.5)


def estimate_tex_width_pt(text, font_pt):
    """Rough width estimate (pt) for plain table text at ``font_pt``."""
    total = 0.0
    i, n = 0, len(text)
    while i < n:
        c = text[i]
        if c == '\\':
            m = CONTROL_RE.match(text, i)
            if not m:
                i += 1
                continue
            name = m.group(0)[1:]
            if name in _CMD_EM:
                total += _CMD_EM[name]
            elif len(name) == 1:
                total += _CMD_EM.get(name, 0.4)
            i = m.end()
            continue
        if c in '{}^_$':
            i += 1
            continue
        total += _char_em(c)
        i += 1
    return total * font_pt


def _parse_dim_pt(dim, font_pt=10.0):
    m = re.match(r'^\s*([+-]?[\d.]+)\s*(mm|cm|in|pt|em|ex)\s*$', dim or '')
    if not m:
        return None
    try:
        value = float(m.group(1))
    except ValueError:
        return None
    unit = m.group(2)
    factor = {
        'mm': 72.27 / 25.4, 'cm': 72.27 / 2.54, 'in': 72.27, 'pt': 1.0,
        'em': font_pt, 'ex': font_pt * 0.43,
    }[unit]
    return value * factor


def _split_top_level_math_punct(text, puncts):
    """Split at top-level punctuation outside braces/math, keeping punctuation."""
    parts, depth, in_math, start, i = [], 0, False, 0, 0
    n = len(text)
    while i < n:
        c = text[i]
        if c == '\\':
            m = CONTROL_RE.match(text, i)
            i = m.end() if m else i + 2
            continue
        if c == '$':
            in_math = not in_math
            i += 1
            continue
        if c == '{':
            depth += 1
        elif c == '}':
            depth = max(0, depth - 1)
        elif c in puncts and depth == 0 and not in_math:
            parts.append(text[start:i + 1])
            start = i + 1
        i += 1
    if start < len(text):
        parts.append(text[start:])
    return [p for p in parts if p]


def _tex_atoms(text):
    atoms = []
    i, n = 0, len(text)
    while i < n:
        c = text[i]
        if c == '$':
            j = i + 1
            while j < n:
                if text[j] == '\\':
                    j += 2
                    continue
                if text[j] == '$':
                    j += 1
                    break
                j += 1
            atoms.append(text[i:j])
            i = j
            continue
        if c == '\\':
            m = CONTROL_RE.match(text, i)
            j = m.end() if m else i + 2
            while j < n:
                if text[j] == '{':
                    _, j = read_balanced(text, j)
                elif text[j] in '^_' and j + 1 < n:
                    j += 1
                    if text[j] == '{':
                        _, j = read_balanced(text, j)
                    else:
                        j += 1
                else:
                    break
            atoms.append(text[i:j])
            i = j
            continue
        if c == '{':
            _, end = read_balanced(text, i)
            atoms.append(text[i:end])
            i = end
            continue
        if c.isspace():
            j = i
            while j < n and text[j].isspace():
                j += 1
            atoms.append(text[i:j])
            i = j
            continue
        atoms.append(c)
        i += 1
    return atoms


def _split_long_line(line, width_pt, font_pt):
    atoms = _tex_atoms(line)
    lines, cur = [], ''
    for atom in atoms:
        if cur and estimate_tex_width_pt(cur + atom, font_pt) > width_pt:
            lines.append(cur.rstrip())
            cur = atom.lstrip()
        else:
            cur += atom
    if cur.strip():
        lines.append(cur.rstrip())
    return lines or [line]


def wrap_tex_lines(text, width_pt, font_pt):
    """Split plain table paragraph text into lines that fit ``width_pt``."""
    clauses = _split_top_level_math_punct(text, '，；。')
    lines, cur = [], ''
    for clause in clauses:
        if not clause.strip():
            if cur:
                cur += clause
            continue
        candidate = cur + clause
        if cur and estimate_tex_width_pt(candidate, font_pt) > width_pt:
            lines.append(cur.rstrip())
            cur = clause.lstrip()
        else:
            cur = candidate
    if cur.strip():
        lines.append(cur.rstrip())
    out = []
    for line in lines:
        if estimate_tex_width_pt(line, font_pt) <= width_pt * 1.03:
            out.append(line)
        else:
            out.extend(_split_long_line(line, width_pt, font_pt))
    return out


def _split_tabular_rows(content):
    """Split tabular body at top-level ``\\\\``; return [(row_text, separator)]."""
    rows, start, i, depth, in_math = [], 0, 0, 0, False
    n = len(content)
    while i < n:
        c = content[i]
        if c == '$':
            in_math = not in_math
            i += 1
            continue
        if c == '\\':
            if i + 1 < n and content[i + 1] == '\\' and depth == 0 and not in_math:
                row = content[start:i]
                j = i + 2
                sep = '\\\\'
                if j < n and content[j] == '[':
                    close = content.find(']', j)
                    if close >= 0:
                        sep += content[j:close + 1]
                        j = close + 1
                rows.append((row, sep))
                i = j
                start = j
                continue
            m = CONTROL_RE.match(content, i)
            i = m.end() if m else i + 2
            continue
        if c == '{':
            depth += 1
        elif c == '}':
            depth = max(0, depth - 1)
        i += 1
    rows.append((content[start:], ''))
    return rows


def _split_top_level_cells(text):
    """Split a tabular row at top-level ``&`` (separator removed)."""
    parts, depth, in_math, start, i = [], 0, False, 0, 0
    n = len(text)
    while i < n:
        c = text[i]
        if c == '\\':
            m = CONTROL_RE.match(text, i)
            i = m.end() if m else i + 2
            continue
        if c == '$':
            in_math = not in_math
            i += 1
            continue
        if c == '{':
            depth += 1
        elif c == '}':
            depth = max(0, depth - 1)
        elif c == '&' and depth == 0 and not in_math:
            parts.append(text[start:i])
            start = i + 1
        i += 1
    parts.append(text[start:])
    return parts


def _parse_multicolumn(cell):
    """If cell is \\multicolumn{n}{spec}{content}, return (spec, content)."""
    if not cell.startswith('\\multicolumn'):
        return None
    i = len('\\multicolumn')
    args = []
    for _ in range(3):
        while i < len(cell) and cell[i] in ' \t\r\n':
            i += 1
        if i >= len(cell) or cell[i] != '{':
            return None
        inner, i = read_balanced(cell, i)
        if inner is None:
            return None
        args.append(inner)
    if cell[i:].strip():
        return None
    return args[1], args[2]


def convert_tabular_to_parbox(node_text):
    """Replace a whole-node paragraph-column tabular with a readable parbox.

    Returns the new node text, or None when the node does not match the safe
    pattern (no paragraph column, tables not the whole node text, extra font
    setup we cannot move, comments inside, ...).
    """
    begin = TABULAR_BEGIN_RE.search(node_text)
    if not begin:
        return None
    if len(TABULAR_BEGIN_RE.findall(node_text)) != 1:
        return None
    end = TABULAR_END_RE.search(node_text, begin.end())
    if not end:
        return None
    prefix = node_text[:begin.start()]
    suffix = node_text[end.end():]
    if strip_comments(suffix).strip():
        return None
    prem = FONTSIZE_ONLY_RE.match(strip_comments(prefix))
    if not prem:
        return None
    # Prefix/suffix comments are dropped with the rebuilt parbox node text;
    # comments *inside* the table are rejected below (they would swallow rows).
    fontcmd = (prem.group(1) or '').strip()
    font_pt = float(prem.group(2)) if prem.group(2) else 10.0
    # tabular column specification
    i = begin.end()
    while i < len(node_text) and node_text[i] in ' \t\r\n':
        i += 1
    if i < len(node_text) and node_text[i] == '[':
        close = node_text.find(']', i)
        if close < 0:
            return None
        i = close + 1
        while i < len(node_text) and node_text[i] in ' \t\r\n':
            i += 1
    if i >= len(node_text) or node_text[i] != '{':
        return None
    colspec, content_start = read_balanced(node_text, i)
    if colspec is None:
        return None
    content = node_text[content_start:end.start()]
    if '%' in content:
        return None
    p_dims = PCOL_RE.findall(colspec or '')
    p_widths = []
    for dim in p_dims:
        pt = _parse_dim_pt(dim, font_pt)
        if pt is not None:
            p_widths.append(pt)
    # paragraph widths can also live in multicolumn specs
    for m in re.finditer(r'\\multicolumn(?![A-Za-z@])', content):
        i = m.end()
        args = []
        ok = True
        for _ in range(3):
            while i < len(content) and content[i] in ' \t\r\n':
                i += 1
            if i >= len(content) or content[i] != '{':
                ok = False
                break
            inner, i = read_balanced(content, i)
            if inner is None:
                ok = False
                break
            args.append(inner)
        if not ok:
            continue
        for dim in PCOL_RE.findall(args[1] if len(args) > 1 else ''):
            pt = _parse_dim_pt(dim, font_pt)
            if pt is not None:
                p_widths.append(pt)
    if not p_widths:
        return None  # not a paragraph-column table: leave it alone
    p_width = max(p_widths)
    # rows -> lines
    row_specs = []
    max_row_pt = 0.0
    for raw_row, sep in _split_tabular_rows(content):
        cells = [c.strip() for c in _split_top_level_cells(raw_row)]
        cells = [c for c in cells if c != '']
        if not cells:
            continue
        row_lines = None
        if len(cells) == 1:
            mc = _parse_multicolumn(cells[0])
            if mc is not None and PCOL_RE.search(mc[0]):
                row_lines = wrap_tex_lines(mc[1], p_width, font_pt)
        if row_lines is None:
            joined = []
            for cell in cells:
                mc = _parse_multicolumn(cell)
                joined.append(mc[1].strip() if mc is not None else cell)
            text = '\\quad '.join(joined)
            row_lines = [text]
            max_row_pt = max(max_row_pt, estimate_tex_width_pt(text, font_pt))
        else:
            for line in row_lines:
                max_row_pt = max(max_row_pt, estimate_tex_width_pt(line, font_pt))
        row_specs.append((row_lines, sep))
    if not row_specs:
        return None
    parbox_pt = max(p_width, max_row_pt + 1.0)
    pieces = []
    for row_lines, sep in row_specs:
        for idx, line in enumerate(row_lines):
            pieces.append(line)
            pieces.append(sep if idx == len(row_lines) - 1 else '\\\\')
    # trailing empty separator at the very end is fine (last row of a tabular
    # normally has sep == ''); drop a dangling empty piece
    body = ''
    for idx, piece in enumerate(pieces):
        if piece == '' and idx == len(pieces) - 1:
            continue
        body += piece
    width = fmt_number(parbox_pt) + 'pt'
    font_part = (fontcmd + '\n') if fontcmd else ''
    return '\\parbox{' + width + '}{' + font_part + body + '}'


def _prev_code_char(text, pos):
    seg = text[:pos]
    while True:
        seg = seg.rstrip()
        m = re.search(r'(?:^|\n)[ \t]*%[^\n]*$', seg)
        if m:
            seg = seg[:m.start()]
            continue
        break
    seg = seg.rstrip()
    return seg[-1] if seg else ''


def convert_problematic_tabulars(text, skip_definitions=True, warnings=None):
    """Convert legacy paragraph-column tabular nodes to compact parboxes.

    Only standalone ``\\node ... { ... tabular ... };`` statements whose node
    text is the table (plus optional font setup) and whose table has a
    ``p{}``/``m{}``/``b{}`` column are converted.  Other tables (e.g. the
    plain row tables in old syn/uarch.tex) are left as tabular because the
    editor already renders them compactly.
    """
    spans = definition_spans(text) if skip_definitions else []
    repls = []
    i, n = 0, len(text)
    while i < n:
        m = re.search(r'\\node(?![A-Za-z@])', text[i:])
        if not m:
            break
        st = i + m.start()
        if _prev_code_char(text, st) not in (';', '}', '', ']'):
            i = st + len('\\node')
            continue
        # statement end: ';' at brace/bracket depth 0
        j = st
        depth_b = depth_k = 0
        end = None
        while j < n:
            c = text[j]
            if c == '\\':
                j += 2
                continue
            if c == '%':
                k = text.find('\n', j)
                j = n if k < 0 else k + 1
                continue
            if c == '{':
                depth_b += 1
            elif c == '}':
                depth_b = max(0, depth_b - 1)
            elif c == '[':
                depth_k += 1
            elif c == ']':
                depth_k = max(0, depth_k - 1)
            elif c == ';' and depth_b == 0 and depth_k == 0:
                end = j + 1
                break
            j += 1
        if end is None:
            break
        # node text: first '{' group at depth 0 inside this statement
        k = st
        depth_b = depth_k = depth_p = 0
        text_start = text_end = None
        while k < end:
            c = text[k]
            if c == '\\':
                k += 2
                continue
            if c == '%':
                q = text.find('\n', k)
                k = end if q < 0 else q + 1
                continue
            if c == '{' and depth_b == depth_k == depth_p == 0:
                text_start = k
                inner, text_end = read_balanced(text, k)
                node_text = inner
                break
            if c == '{':
                depth_b += 1
            elif c == '}':
                depth_b = max(0, depth_b - 1)
            elif c == '[':
                depth_k += 1
            elif c == ']':
                depth_k = max(0, depth_k - 1)
            elif c == '(':
                depth_p += 1
            elif c == ')':
                depth_p = max(0, depth_p - 1)
            k += 1
        if text_start is None or text_end is None:
            i = end
            continue
        if '\\begin{tabular}' not in node_text:
            i = end
            continue
        if not PCOL_RE.search(node_text):
            i = end
            continue
        if any(s <= st < e for s, e in spans):
            i = end
            continue
        converted = convert_tabular_to_parbox(node_text)
        if converted is not None:
            repls.append((text_start, text_end, '{' + converted + '}'))
        elif warnings is not None:
            warnings.append('tabular node at %d not converted (unsupported content/columns)' % st)
        i = end
    if not repls:
        return text
    out = text
    for start, end, new in reversed(repls):
        out = out[:start] + new + out[end:]
    return out


# ---------------------------------------------------------------------------
# Coordinate anchors -> invisible coordinate nodes (connector snapping)
#
# Plain `\coordinate (name) at (x,y);` definitions are not exposed by the
# editor's nodeAnchorTargets, so wires cannot snap to component anchors such as
# `ga-in1` / `t1q-q` produced by flattened macros.  In the projection body
# (never in macro definitions) standalone coordinate definitions are rewritten
# to `\node[coordinate, inner sep=0pt] (name) at (x,y) {};`: real TikZ treats
# both as a coordinate node at the same point, while the editor sees a node and
# exposes all its anchors as snap targets.  Definitions are skipped; duplicate
# names, names colliding with an existing node, unresolved `#`/`\` names and
# coordinates inside unexpanded \foreach bodies are left as `\coordinate`.
# ---------------------------------------------------------------------------

COORD_NAME_RE = re.compile(r'^[A-Za-z_][A-Za-z0-9_@-]*$')


def _foreach_body_spans(text):
    """Spans of every \\foreach body group (including nested/inside defs)."""
    spans = []
    i, n = 0, len(text)
    while i < n:
        m = re.search(r'\\foreach(?![A-Za-z@])', text[i:])
        if not m:
            break
        st = i + m.start()
        j = st + len('\\foreach')
        m2 = re.search(r'\bin\s*\{', text[j:])
        if not m2:
            i = j
            continue
        open_index = j + m2.end() - 1
        inner, after = read_balanced(text, open_index)
        if inner is None:
            i = j
            continue
        k = after
        while k < n and text[k] in ' \t\r\n':
            k += 1
        if k < n and text[k] == '{':
            body_inner, end = read_balanced(text, k)
            if body_inner is not None:
                spans.append((k, end))
                i = k + 1
                continue
        i = after
    return spans


def _skip_options(text, i):
    """Skip a `[ ... ]` option list starting at i; returns index after `]`."""
    n = len(text)
    j = i + 1
    depth_brace = 0
    depth_bracket = 1
    while j < n:
        c = text[j]
        if c == '\\':
            j += 2
            continue
        if c == '%':
            k = text.find('\n', j)
            j = n if k < 0 else k + 1
            continue
        if c == '{':
            depth_brace += 1
        elif c == '}':
            depth_brace = max(0, depth_brace - 1)
        elif c == '[' and depth_brace == 0:
            depth_bracket += 1
        elif c == ']' and depth_brace == 0:
            depth_bracket -= 1
            if depth_bracket == 0:
                return j + 1
        j += 1
    return None


def _node_names_in_body(text, spans):
    """Names of ``\\node ... (name) ...`` statements outside protected spans."""
    names = set()
    i, n = 0, len(text)
    si = 0
    while i < n:
        while si < len(spans) and spans[si][1] <= i:
            si += 1
        if si < len(spans) and spans[si][0] <= i < spans[si][1]:
            i = spans[si][1]
            continue
        c = text[i]
        if c == '%':
            j = text.find('\n', i)
            i = n if j < 0 else j + 1
            continue
        if c != '\\':
            i += 1
            continue
        m = CONTROL_RE.match(text, i)
        if not m:
            i += 2
            continue
        if m.group(0) != '\\node':
            i = m.end()
            continue
        j = _skip_ws_comments(text, m.end())
        if j < n and text[j] == '[':
            after = _skip_options(text, j)
            if after is None:
                i = m.end()
                continue
            j = _skip_ws_comments(text, after)
        if j < n and text[j] == '(':
            inner, after = read_balanced(text, j, '(', ')')
            if inner is not None:
                name = inner.strip()
                if COORD_NAME_RE.match(name):
                    names.add(name)
                i = after
                continue
        i = m.end()
    return names


def convert_coordinate_anchors(text, skip_definitions=True, warnings=None):
    """Rewrite body-level coordinate definitions to invisible coordinate nodes."""
    spans = definition_spans(text) if skip_definitions else []
    foreach_spans = _foreach_body_spans(text)
    candidates = []
    i, n = 0, len(text)
    si = 0
    while i < n:
        while si < len(spans) and spans[si][1] <= i:
            si += 1
        if si < len(spans) and spans[si][0] <= i < spans[si][1]:
            i = spans[si][1]
            continue
        c = text[i]
        if c == '%':
            j = text.find('\n', i)
            i = n if j < 0 else j + 1
            continue
        if c != '\\':
            i += 1
            continue
        m = CONTROL_RE.match(text, i)
        if not m:
            i += 2
            continue
        if m.group(0) != '\\coordinate':
            i = m.end()
            continue
        start = i
        j = _skip_ws_comments(text, m.end())
        if j >= n or text[j] != '(':
            i = m.end()
            continue
        name_inner, after_name = read_balanced(text, j, '(', ')')
        if name_inner is None:
            i = m.end()
            continue
        name = name_inner.strip()
        if not COORD_NAME_RE.match(name):
            i = m.end()
            continue
        j = _skip_ws_comments(text, after_name)
        if not text.startswith('at', j) or (j + 2 < n and (text[j + 2].isalpha() or text[j + 2] == '@')):
            i = m.end()
            continue
        j = _skip_ws_comments(text, j + 2)
        if j >= n or text[j] != '(':
            i = m.end()
            continue
        coord_inner, after_coord = read_balanced(text, j, '(', ')')
        if coord_inner is None:
            i = m.end()
            continue
        j = _skip_ws_comments(text, after_coord)
        if j >= n or text[j] != ';':
            i = m.end()
            continue
        candidates.append((start, j + 1, name, coord_inner.strip()))
        i = j + 1
    if not candidates:
        return text
    node_names = _node_names_in_body(text, spans)
    counts = {}
    for _, _, name, _ in candidates:
        counts[name] = counts.get(name, 0) + 1
    repls = []
    for start, end, name, coord in candidates:
        if any(a <= start < b for a, b in foreach_spans):
            if warnings is not None:
                warnings.append('coordinate (%s) inside a foreach loop left as \\coordinate' % name)
            continue
        if counts[name] > 1 or name in node_names:
            if warnings is not None:
                warnings.append('coordinate (%s) duplicated/node-colliding; left as \\coordinate' % name)
            continue
        repls.append((start, end,
                      '\\node[coordinate, inner sep=0pt] (' + name + ') at (' + coord + ') {};'))
    out = text
    for start, end, new in reversed(repls):
        out = out[:start] + new + out[end:]
    return out


def build_catalog(shim_defs, flatten_names, body, extra_defs=None, on_warn=None,
                  unit_mm=False):
    """Build the MacroDef catalog for one figure.

    ``shim_defs``       all macro definitions extracted from the editor shim
    ``flatten_names``   package/override macro names that may be flattened
    ``body``            the figure body (for body-local drawing macros)
    ``unit_mm``         the figure uses x=1mm,y=1mm, so bare direct coordinates
                        are equivalent to the pgfmath ``* mm`` shifts
    """
    defs = {}
    for name in flatten_names:
        mdef = shim_defs.get(name)
        if mdef is not None and is_flattenable_def(mdef):
            defs[name] = mdef
    for name, mdef in local_drawing_defs(body, unit_mm=unit_mm).items():
        defs[name] = mdef  # body-local definitions win over shim definitions
    for name, mdef in (extra_defs or {}).items():
        defs[name] = mdef
    vwire_specs = {}
    for name, mdef in parse_macro_defs(body).items():
        radius = parse_vwire_radius(mdef.body)
        if radius is not None:
            vwire_specs[name] = radius
    special_names = set(SPECIAL_NAMES) | set(vwire_specs)
    return MacroFlattener(defs, on_warn=on_warn, special_names=special_names,
                          vwire_specs=vwire_specs)
