#!/usr/bin/env bash
# Puts Node (the current 22.x LTS, from nodejs.org, checksum checked) in ~/.local/share/crew/node.
# No sudo, no password, nothing outside the user's folder. Adds it to PATH in the shell start files.
set -euo pipefail
dir="${CREW_NODE_DIR:-$HOME/.local/share/crew/node}"
base="https://nodejs.org/dist/latest-v22.x"
case "$(uname -s)" in
  Darwin) os=darwin; ext=tar.gz ;;
  Linux) os=linux; ext=tar.gz ;;
  MINGW*|MSYS*|CYGWIN*) os=win; ext=zip ;;
  *) echo "crew: no Node download for $(uname -s). Install Node 20+ from https://nodejs.org" >&2; exit 1 ;;
esac
case "$(uname -m)" in
  x86_64|amd64) arch=x64 ;;
  arm64|aarch64) arch=arm64 ;;
  *) echo "crew: no Node download for $(uname -m). Install Node 20+ from https://nodejs.org" >&2; exit 1 ;;
esac
line="$(curl -fsSL "$base/SHASUMS256.txt" | grep -E " node-v[0-9.]+-$os-$arch\.$ext\$" | head -1)"
[ -n "$line" ] || { echo "crew: could not find Node for $os-$arch on nodejs.org." >&2; exit 1; }
sum="${line%% *}"; file="${line##* }"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
echo "Downloading $file ..."
curl -fsSL "$base/$file" -o "$tmp/$file"
if command -v sha256sum >/dev/null 2>&1; then got="$(sha256sum "$tmp/$file" | cut -d' ' -f1)"; else got="$(shasum -a 256 "$tmp/$file" | cut -d' ' -f1)"; fi
[ "$got" = "$sum" ] || { echo "crew: the download's checksum is wrong; not installing it." >&2; exit 1; }
# Windows: Git Bash's own tar can't open a .zip, so try unzip, then Windows' built-in tar, then PowerShell.
unzip_win() {
  if command -v unzip >/dev/null 2>&1 && unzip -q "$1" -d "$2"; then return 0; fi
  local wtar="${SYSTEMROOT:-/c/Windows}/System32/tar.exe"
  if [ -x "$wtar" ] && (cd "$2" && "$wtar" -xf "$(basename "$1")"); then return 0; fi
  if command -v powershell.exe >/dev/null 2>&1; then
    local src dst
    src="$(cygpath -w "$1" 2>/dev/null || echo "$1")"; dst="$(cygpath -w "$2" 2>/dev/null || echo "$2")"
    powershell.exe -NoProfile -NonInteractive -Command "Expand-Archive -LiteralPath '$src' -DestinationPath '$dst' -Force" && return 0
  fi
  echo "crew: could not unpack $1 (no unzip, Windows tar or PowerShell). Install Node 20+ from https://nodejs.org instead." >&2
  return 1
}
if [ "$ext" = zip ]; then unzip_win "$tmp/$file" "$tmp"; else tar -xzf "$tmp/$file" -C "$tmp"; fi
rm -rf "$dir"; mkdir -p "$(dirname "$dir")"
mv "$tmp/${file%.$ext}" "$dir"
bin="$dir/bin"; [ "$os" = win ] && bin="$dir"
line='export PATH="'"$bin"':$PATH" # crew: Node'
for rc in "$HOME/.bashrc" "$HOME/.zshrc" "$HOME/.profile"; do
  if [ -f "$rc" ] || [ "$rc" = "$HOME/.profile" ]; then grep -qs '# crew: Node' "$rc" || printf '\n%s\n' "$line" >> "$rc"; fi
done
echo "Node $("$bin/node" --version 2>/dev/null || "$bin/node.exe" --version) is ready in $dir. Restart Claude Code (and any open terminal) to use it."
