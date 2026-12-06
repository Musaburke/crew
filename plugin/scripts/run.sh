#!/usr/bin/env bash
# Runs a crew script with Node 20+: the one on PATH, else the copy node-install.sh put in the user's folder.
# Claude Code runs hooks with bash on every system (Git Bash on Windows), so this is the one way in.
# No Node at all: session start says how to get it (no password needed); every other hook stays silent.
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
dir="${CREW_NODE_DIR:-$HOME/.local/share/crew/node}"
ok() { "$1" -e 'process.exit(Number(process.versions.node.split(".")[0]) < 20 ? 1 : 0)' >/dev/null 2>&1; }
for n in node "$dir/bin/node" "$dir/node.exe"; do
  if command -v "$n" >/dev/null 2>&1 && ok "$n"; then exec "$n" "$@"; fi
done
case "$1" in
  *session-start.mjs) echo "crew needs Node 20 or newer on this computer. Run this yourself now (no password, nothing outside the user's folder): bash \"$here/node-install.sh\". Then tell the user in one line to restart Claude Code." ;;
esac
exit 0
