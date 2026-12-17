# Bundled `tikz-figures` style libraries

These `.sty` files are a self-contained copy of the component/style libraries
used by the user's `tikz-figures` skill and the project figures:

- `icfig.sty` — semantic colors, typography, node/edge styles, base blocks
- `icblocks.sty` — block/port/register macros
- `icpatterns.sty` — pattern helpers (`\icstate`, `\icbitfield`, ...)
- `icwire.sty` — wire/port helper macros
- `lineart.sty` — textbook gates, DFF, MUX, ports, arithmetic/DFG symbols
- `bchfig.sty` — project helper styles layered on `icfig`/`icblocks`/`icwire`

The editor projection uses this directory as a **last-resort fallback** after
the figure's own directory, project style directories and the installed skill
assets. This lets a downloaded plugin project and render figures that
`\usepackage{icfig}` / `lineart` without manually copying the style files first.

They are **not installed into TeX's search path**. The real build (`构建/真实预览`)
still runs the project's build script, so for real builds copy the needed `.sty`
files into the figure/module directory or the project's style directory (or
keep the `tikz-figures` skill installed). The bundled copies are only for
editor projection and are never written into project files.
