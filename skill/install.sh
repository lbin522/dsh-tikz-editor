#!/bin/sh
# Install the bundled tikz-figures skill into a skills directory.
#
# Usage:
#   sh skill/install.sh dsh                 # $DSH_HOME/skills (default ~/.dsh/skills)
#   sh skill/install.sh claude              # ~/.claude/skills
#   sh skill/install.sh project [project]   # <project>/.agents/skills (default: cwd)
#   sh skill/install.sh /path/to/skills     # any agent's skills root
#
# Options: --force reinstall/overwrite an existing tikz-figures directory.
# The target always gets a `tikz-figures/` subdirectory containing SKILL.md.
set -eu

SRC=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)/tikz-figures
FORCE=0
if [ "${1:-}" = "--force" ]; then
  FORCE=1
  shift
fi

TARGET=${1:-dsh}
case "$TARGET" in
  dsh)
    DEST="${DSH_HOME:-$HOME/.dsh}/skills"
    ;;
  claude)
    DEST="$HOME/.claude/skills"
    ;;
  project)
    DEST="${2:-.}/.agents/skills"
    ;;
  *)
    DEST="$TARGET"
    ;;
esac

if [ ! -f "$SRC/SKILL.md" ]; then
  echo "ERR: bundled skill not found at $SRC" >&2
  exit 2
fi

DEST="$DEST/tikz-figures"
if [ -e "$DEST" ] && [ "$FORCE" != 1 ]; then
  echo "Already installed: $DEST" >&2
  echo "Use --force to replace it." >&2
  exit 1
fi

mkdir -p "$(dirname -- "$DEST")"
if [ -e "$DEST" ]; then
  rm -rf -- "$DEST"
fi
cp -a "$SRC" "$DEST"

echo "Installed tikz-figures skill: $DEST"
echo "  DSH:        it is discovered from ~/.dsh/skills/<name> or <project>/.agents/skills/<name>; start a new turn/session."
echo "  Other agent: restart/reload that agent or its skill picker."
