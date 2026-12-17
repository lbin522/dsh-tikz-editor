#!/usr/bin/env python3
"""Flatten a skill figure's \\usepackage{...} style files for tikz-editor.

Modes:
  full    - inline each required .sty verbatim (minus nothing)
  filter  - inline, dropping package plumbing lines
  extract - keep only colour/style/layer/macro definitions (default)

Usage: flatten.py SRC.tex OUT.tex [--mode extract|filter|full]
"""
import re, sys, os, argparse

def strip_comment(line):
    # naive: keep % escaped; enough for these style files (no \% in defs except comments)
    out=[]; i=0
    while i < len(line):
        c=line[i]
        if c=='%' and (i==0 or line[i-1]!='\\'):
            break
        out.append(c); i+=1
    return ''.join(out)

def read_balanced(text, i, open_ch='{', close_ch='}'):
    """text[i] == open_ch; return (inner, end_index_after_close)"""
    assert text[i]==open_ch
    depth=0; j=i
    while j < len(text):
        c=text[j]
        if c=='\\':
            j+=2; continue
        if c=='%':
            while j<len(text) and text[j]!='\n': j+=1
            continue
        if c==open_ch: depth+=1
        elif c==close_ch:
            depth-=1
            if depth==0: return text[i+1:j], j+1
        j+=1
    return None, len(text)

def resolve_packages(path, seen=None, stack=None, search_dirs=None):
    """Return list of (name, text, path) for recursively required packages.

    Packages are looked up next to the requiring file first, then in
    `search_dirs` (project style directories supplied by project.py).  This is
    what lets figures whose `.sty` files live in `figures/tikz/src/` (the old
    and the skill-asset layouts) project correctly.
    """
    seen = seen if seen is not None else set()
    stack = stack if stack is not None else []
    search_dirs = list(search_dirs or [])
    d = os.path.dirname(os.path.abspath(path))
    text = open(path, encoding='utf-8').read()
    result=[]
    for m in re.finditer(r'\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}', text):
        for name in [n.strip() for n in m.group(1).split(',')]:
            if not name or name in seen: continue
            cand = os.path.join(d, name + '.sty')
            if not os.path.exists(cand):
                for base in search_dirs:
                    probe = os.path.join(base, name + '.sty')
                    if os.path.exists(probe):
                        cand = probe
                        break
            if not os.path.exists(cand):
                continue
            seen.add(name)
            result += resolve_packages(cand, seen, stack+[name], search_dirs)
            result.append((name, open(cand, encoding='utf-8').read(), cand))
    return result

EXTRACT_CMDS = [r'\definecolor', r'\colorlet', r'\tikzset', r'\pgfdeclarelayer', r'\pgfsetlayers',
                r'\newcommand', r'\renewcommand', r'\providecommand', r'\DeclareRobustCommand', r'\def',
                r'\newcounter', r'\newif', r'\newdimen', r'\newlength', r'\let', r'\DeclareMathOperator']

def keep_extract_block(text, start, cmd):
    """Starting at match of a top-level command, return full definition raw, or None."""
    i=start+len(cmd)
    toks=[]
    # skip whitespace/comments
    while i < len(text) and text[i] in ' \t\r\n': i+=1
    # starred form
    if i < len(text) and text[i]=='*': i+=1
    if cmd in (r'\newcommand', r'\renewcommand', r'\providecommand', r'\DeclareRobustCommand'):
        # name may be {\foo} or \foo
        while i < len(text) and text[i] in ' \t\r\n': i+=1
        if text[i]=='{':
            _, i = read_balanced(text, i)
        elif text[i]=='\\':
            m=re.match(r'\\(?:[A-Za-z@]+|.)', text[i:]); i+=m.end()
        while i < len(text) and text[i] in ' \t\r\n': i+=1
        # optional [n] and [default]
        for _ in range(2):
            if i<len(text) and text[i]=='[':
                depth=0
                while i<len(text):
                    if text[i]=='[': depth+=1
                    elif text[i]==']':
                        depth-=1
                        if depth==0: i+=1; break
                    i+=1
                while i < len(text) and text[i] in ' \t\r\n': i+=1
        if i < len(text) and text[i]=='{':
            _, i = read_balanced(text, i)
        return text[start:i]
    if cmd==r'\tikzset':
        if i<len(text) and text[i]=='{':
            _, i = read_balanced(text, i)
        return text[start:i]
    if cmd in (r'\definecolor', r'\colorlet', r'\pgfdeclarelayer', r'\pgfsetlayers', r'\newcounter', r'\newlength', r'\newdimen'):
        groups = 3 if cmd == r'\definecolor' else 2 if cmd == r'\colorlet' else 1
        for _ in range(groups):
            while i<len(text) and text[i] in ' \t\r\n': i+=1
            if i<len(text) and text[i]=='{':
                _, i = read_balanced(text, i)
        return text[start:i]
    if cmd==r'\newif':
        m=re.match(r'\\(?:[A-Za-z@]+)', text[i:])
        if m: i+=m.end()
        return text[start:i]
    if cmd==r'\def':
        while i<len(text) and text[i] in ' \t\r\n': i+=1
        m=re.match(r'\\(?:[A-Za-z@]+|.)', text[i:])
        if not m: return None
        i+=m.end()
        # parameter text up to {
        while i<len(text) and text[i] != '{': i+=1
        if i<len(text) and text[i]=='{':
            _, i = read_balanced(text, i)
        return text[start:i]
    if cmd==r'\let':
        while i<len(text) and text[i] in ' \t\r\n': i+=1
        m=re.match(r'\\(?:[A-Za-z@]+|.)', text[i:])
        if not m: return None
        i+=m.end()
        # optional =
        j=i
        while j<len(text) and text[j] in ' \t\r\n': j+=1
        if j<len(text) and text[j]=='=':
            i=j+1
            while i<len(text) and text[i] in ' \t\r\n': i+=1
        m=re.match(r'\\(?:[A-Za-z@]+|.)', text[i:])
        if m: i+=m.end()
        return text[start:i]
    return None

def extract_definitions(text):
    """Keep top-level definition commands; drop everything else (incl. comments)."""
    chunks=[]
    i=0
    n=len(text)
    while i<n:
        # find next backslash
        j=text.find('\\', i)
        if j<0: break
        # skip escaped percent / comment
        if j>0 and text[j-1]=='%' and (j<2 or text[j-2]!='\\'):
            # inside comment; find newline
            k=text.find('\n', j)
            i = n if k<0 else k+1
            continue
        matched=None
        for cmd in EXTRACT_CMDS:
            if text.startswith(cmd, j) and (len(text)==j+len(cmd) or not (text[j+len(cmd)].isalpha() or text[j+len(cmd)]=='@')):
                matched=cmd; break
        if matched:
            blk=keep_extract_block(text, j, matched)
            if blk:
                chunks.append(blk.strip())
                i=j+len(blk)
                continue
        i=j+1
    return '\n'.join(chunks)

PLUMBING = [
    r'^\s*\\NeedsTeXFormat\b.*$', r'^\s*\\ProvidesPackage\b.*$', r'^\s*\\RequirePackage\b.*$',
    r'^\s*\\usetikzlibrary\b.*$', r'^\s*\\DeclareOption\b.*$', r'^\s*\\ProcessOptions\b.*$',
    r'^\s*\\renewcommand\{\\familydefault\}.*$', r'^\s*\\xeCJKsetup\b.*$',
    r'^\s*\\makeatletter\s*$', r'^\s*\\makeatother\s*$', r'^\s*\\usepackage\b.*$',
]

def filter_text(text):
    out=[]
    for line in text.splitlines():
        if any(re.match(p, line) for p in PLUMBING):
            continue
        out.append(line)
    return '\n'.join(out)

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('src'); ap.add_argument('out'); ap.add_argument('--mode', default='extract', choices=['extract','filter','full'])
    args=ap.parse_args()
    src=open(args.src, encoding='utf-8').read()
    pkgs=resolve_packages(args.src)
    pre=[]
    for name, text, path in pkgs:
        pre.append(f'%% ---- flattened from {name}.sty ----')
        if args.mode=='full': pre.append(text)
        elif args.mode=='filter': pre.append(filter_text(text))
        else: pre.append(extract_definitions(text))
    flat='\n'.join(pre)

    def repl(m):
        names=[n.strip() for n in m.group(1).split(',')]
        known={n for n,_,_ in pkgs}
        rest=[n for n in names if n not in known]
        prefix = ('\\usepackage' + ('['+m.group(2)+']' if m.group(2) else '')) if False else ''
        if rest:
            return '\\usepackage' + (('['+m.group(2)+']') if m.group(2) else '') + '{' + ','.join(rest) + '}'
        return ''
    out=re.sub(r'\\usepackage\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}', lambda m: repl2(m, pkgs), src)
    # put flattened preamble right after \documentclass line if present, else prepend
    m=re.search(r'\\documentclass[^\n]*\n', out)
    # replace the \usepackage line(s) with flat block at that position instead
    out=re.sub(r'\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\}\s*\n?', lambda m: '' if any(n in {p[0] for p in pkgs} for n in m.group(0).split('{')[1].split('}')[0].split(',')) else m.group(0), out)
    if m:
        pos=m.end()
        out=out[:pos]+flat+'\n'+out[pos:]
    else:
        out=flat+'\n'+out
    open(args.out,'w',encoding='utf-8').write(out)
    print('wrote', args.out, 'packages:', [p[0] for p in pkgs], 'mode:', args.mode, 'bytes:', len(out))

def repl2(m, pkgs):
    names=[n.strip() for n in m.group(2).split(',')]
    known={n for n,_,_ in pkgs}
    rest=[n for n in names if n not in known]
    if rest:
        return '\\usepackage' + (('['+m.group(1)+']') if m.group(1) else '') + '{' + ','.join(rest) + '}'
    return ''

if __name__=='__main__':
    main()
