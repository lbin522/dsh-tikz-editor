# Environment: TikZ pipeline on Linux (incl. old glibc)

This file records what actually works on **CentOS 7 / glibc 2.17** and how to reproduce it.
On a modern distro most of it is one `apt install` away — see §6.

---

## 1. What works and what does not (measured, not guessed)

| Candidate | Result on glibc 2.17 | Why |
|---|---|---|
| TeX Live 2026 `pdflatex` | ✅ works | old ABI |
| TeX Live 2026 `xelatex` | ❌ `GLIBC_2.27' not found` (libm) | built for newer ABI |
| TeX Live 2026 `lualatex` | ❌ `GLIBC_2.28' not found` (libc) | built for newer ABI |
| TeX Live 2026 `dvisvgm` | ✅ works | old ABI; this is the piece we keep |
| TeX Live `x86_64-linuxmusl` platform binaries | ❌ `ld-musl-x86_64.so.1: bad ELF interpreter` | dynamically linked to musl; needs a musl `libfontconfig` too |
| conda-forge `texlive-core` | ⚠️ only `pdflatex`, no `xelatex` | reduced engine set |
| **conda-forge `tectonic`** | ✅ works | Rust, linked against glibc 2.17-compatible toolchain; bundles an XeTeX engine |
| `tectonic` default bundle download | ✅ but slow head-by-head on first run | cache after first compile |

**Conclusion:** use **Tectonic as the XeLaTeX engine** and **`dvisvgm` from TeX Live** as the
SVG converter. Nothing else from TeX Live is needed at runtime (no TeX install required on
a machine that can run Tectonic; the TL tree is only for dvisvgm).

---

## 2. Install Tectonic (conda-forge, no conda needed)

```bash
# 1) micromamba static binary (single ~7 MB tarball)
curl -sL -o /tmp/mm.tar.bz2 https://micro.mamba.pm/api/micromamba/linux-64/latest
mkdir -p /tmp/mm && tar xjf /tmp/mm.tar.bz2 -C /tmp/mm

# 2) create an isolated env with tectonic
export MAMBA_ROOT_PREFIX=/opt/eda/mamba
/tmp/mm/bin/micromamba create -y -p /opt/eda/envs/textools -c conda-forge tectonic

# 3) check
/opt/eda/envs/textools/bin/tectonic --version     # Tectonic 0.17.0
```

`TECTONIC` default in `build.sh` is `/opt/eda/envs/textools/bin/tectonic`; override with the
`TECTONIC=` env var.

### Cache location (important)

Tectonic downloads TeX bundle files on demand **and writes format caches**. Point all three
at a writable directory:

```bash
export TECTONIC_CACHE_DIR=/opt/eda/texlive-cache/tectonic
export XDG_CONFIG_HOME=$TECTONIC_CACHE_DIR/config
export XDG_CACHE_HOME=$TECTONIC_CACHE_DIR/xdg
```

`build.sh` does this automatically. First compile downloads ~50 MB (a few minutes);
afterwards ~2 s per figure.

> If you must run fully offline: warm the cache once while online (compile one representative
> figure using every package you need: `pgf`, `xeCJK`, `ctex`-free CJK setup, `helvet`,
> `inconsolata`, `standalone`), then reuse `TECTONIC_CACHE_DIR` on the target machine.

---

## 3. Get `dvisvgm` (PDF → SVG)

Option A — TeX Live already installed (any modern version):

```bash
dvisvgm --version          # 3.x expected
```

Option B — this machine: portable TeX Live install used only as a dvisvgm source:

```bash
cd /opt/eda/texsrc
curl -sL -O https://mirrors.tuna.tsinghua.edu.cn/CTAN/systems/texlive/tlnet/install-tl-unx.tar.gz
tar xzf install-tl-unx.tar.gz
cd install-tl-*/
./install-tl -no-interaction -no-gui -portable -scheme basic \
  -texdir /opt/eda/texlive/2026 -no-doc-install -no-src-install \
  -repository https://mirrors.tuna.tsinghua.edu.cn/CTAN/systems/texlive/tlnet/
# then: /opt/eda/texlive/2026/bin/x86_64-linux/dvisvgm --version
```

`build.sh` default: `/opt/eda/texlive/2026/bin/x86_64-linux/dvisvgm`; override with `DVISVGM=`.

---

## 4. Chinese fonts (Noto Sans CJK SC)

`icfig.sty` looks for `/opt/eda/fonts/noto/NotoSansCJKsc-Regular.otf` and falls back to
Fandol (shipped in the TeX bundle) if absent. Noto looks markedly better for diagrams.

Extract from Debian `fonts-noto-cjk` (contains TTC collections; XeTeX needs single faces):

```bash
# 1) download the deb (any Debian mirror; ~57 MB)
curl -sL -o /tmp/noto.deb \
  https://mirrors.tuna.tsinghua.edu.cn/debian/pool/main/f/fonts-noto-cjk/fonts-noto-cjk_20240730+repack1-1_all.deb

# 2) extract the data archive
cd /tmp && mkdir -p noto && cd noto && ar x ../noto.deb && tar xJf data.tar.xz

# 3) pull the SC faces out of the TTCs with fonttools
python3 -m pip install --target /opt/eda/pylib fonttools
PYTHONPATH=/opt/eda/pylib python3 - <<'PY'
from fontTools.ttLib import TTCollection
import os
base = '/tmp/noto/usr/share/fonts/opentype/noto'
out  = '/opt/eda/fonts/noto'
os.makedirs(out, exist_ok=True)
jobs = [('NotoSansCJK-Regular.ttc', 2, 'NotoSansCJKsc-Regular.otf'),
        ('NotoSansCJK-Bold.ttc',    2, 'NotoSansCJKsc-Bold.otf'),
        ('NotoSerifCJK-Regular.ttc',2, 'NotoSerifCJKsc-Regular.otf'),
        ('NotoSansCJK-Regular.ttc', 7, 'NotoSansMonoCJKsc-Regular.otf')]
for ttc, idx, name in jobs:
    dst = os.path.join(out, name)
    if not os.path.exists(dst):
        TTCollection(os.path.join(base, ttc)).fonts[idx].save(dst)
PY
```

Face indices for `NotoSansCJK-*.ttc`: `0=JP, 1=KR, 2=SC, 3=TC, 4=HK, 5..9 = Mono JP/KR/SC/TC/HK`.
`NotoSerifCJK-*.ttc` has 5 faces (JP/KR/SC/TC/HK).

Fonts are referenced via `Path=` in `icfig.sty`, so **no fontconfig changes** are needed
(important in sandboxes where `/etc/fonts` is read-only).

---

## 5. Sanity checks

```bash
TECTONIC=/opt/eda/envs/textools/bin/tectonic
DVISVGM=/opt/eda/texlive/2026/bin/x86_64-linux/dvisvgm

$TECTONIC --version          # Tectonic 0.17.0
$DVISVGM --version           # dvisvgm 3.x
ls /opt/eda/fonts/noto/      # *.otf
pdftoppm -v 2>&1 | head -1   # poppler (for PNG preview)

# smoke test (2 s once the cache is warm)
cd figures/tikz && sh build.sh smoke   # or any template figure
```

---

## 6. On a normal modern distro (Debian/Ubuntu/Fedora/Arch)

```bash
# Debian/Ubuntu
sudo apt install texlive-xetex texlive-lang-chinese texlive-latex-extra \
                 texlive-fonts-recommended texlive-fonts-extra dvisvgm poppler-utils \
                 fonts-noto-cjk
# Fedora/Arch: texlive-scheme-medium + dvisvgm + poppler + noto CJK (pkg names differ)

# optional modern engine alternative
# (tectonic packages exist on most distros; it will download the bundle on first run)
```

When TeX Live's own `xelatex` is available, `build.sh` can use it instead of Tectonic
(`TECTONIC=xelatex` is *not* valid — Tectonic's CLI differs; keep Tectonic unless you patch
the script to call `xelatex -interaction=nonstopmode`).

---

## 7. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `xelatex: /lib64/libm.so.6: version 'GLIBC_2.27' not found` | TL binary too new; use Tectonic |
| `bad ELF interpreter: /lib/ld-musl-x86_64.so.1` | TL musl platform binary; not usable without musl runtime + musl fontconfig |
| `tectonic` first run appears hung | it is downloading bundle files one by one; check cache dir growth |
| `File 'icfig.sty' not found` | compile from `src/` (Tectonic only searches CWD + bundle): `cd src && tectonic … name.tex` |
| `! LaTeX Error: Unicode character … not set up` | you are on `pdflatex`; CJK needs XeTeX/Tectonic |
| Chinese shows as fallback 文泉驿 | Noto OTFs missing → check `/opt/eda/fonts/noto/` |
| `No shape named 'A-8' is known` | node names may not contain `-`; use `A0`, `A1`, … (or `\idx`) |
| `Undefined control sequence \sname` | macro was defined as a TikZ `.style`; use `\newcommand` for text macros |
| Tectonic "would like to write to read-only" | cache dirs (`TECTONIC_CACHE_DIR`/`XDG_*`) point somewhere unwritable |
