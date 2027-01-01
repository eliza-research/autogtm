#!/bin/sh
set -eu

MARK='written by the install.sh of AutoGTM'

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

quote() {
  printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"
}

is_new_enough() {
  [ -x "$1" ] && [ "$("$1" -p 'Number(process.versions.node.split(".")[0]) >= 26' 2>/dev/null)" = true ]
}

find_node() {
  if [ -n "${AUTOGTM_NODE:-}" ]; then
    is_new_enough "$AUTOGTM_NODE" && printf '%s\n' "$AUTOGTM_NODE"
    return
  fi
  for candidate in "$(command -v node || true)" "${NVM_DIR:-$HOME/.nvm}"/versions/node/v*/bin/node; do
    if is_new_enough "$candidate"; then
      "$candidate" -p process.execPath
      return
    fi
  done
  return 1
}

is_ours() {
  [ -f "$1" ] && grep -qF "$MARK" "$1"
}

has_own_work() {
  [ -n "$(git -C "$home" status --porcelain)$(git -C "$home" stash list)$(git -C "$home" log HEAD --branches --not --remotes --oneline)" ] ||
    git -C "$home" status --porcelain --ignored | grep -qE '(\.env[^/]*|\.sqlite[^/]*|\.eml|\.operator-key|\.autogtm/|\.shared/|\.alchemy/)"?$'
}

install() {
  other=$(command -v gtm || true)
  command -v git >/dev/null || fail "AutoGTM needs git. Nothing was changed"
  node=$(find_node) || fail "AutoGTM needs Node.js 26 or newer, and none was found on the path or in nvm. Install one (nvm install 26), or name it with AUTOGTM_NODE=/path/to/node. Nothing was changed"
  node_dir=$(dirname "$node")
  pnpm=$(command -v pnpm) || pnpm=$node_dir/pnpm
  PATH="$node_dir:$PATH"
  export PATH
  pnpm_major=$("$pnpm" --version 2>/dev/null | cut -d. -f1) || true
  [ "${pnpm_major:-0}" -ge 10 ] || fail "AutoGTM needs pnpm 10 or newer. Install it with npm install --global pnpm. Nothing was changed"
  if [ -e "$launcher" ] && ! is_ours "$launcher"; then
    fail "$launcher is another program, so it was left alone. Choose another folder with AUTOGTM_BIN=/some/folder. Nothing was changed"
  fi

  if [ -e "$home/.git" ] && [ -f "$home/apps/cli/src/main.ts" ]; then
    git -C "$home" pull --quiet --ff-only || fail "$home cannot be updated without losing something in it. See git -C $home status. Nothing was changed"
  elif [ -e "$home" ] && [ -n "$(ls -A "$home")" ]; then
    fail "$home has something else in it. Choose another folder with AUTOGTM_HOME=/some/folder. Nothing was changed"
  else
    mkdir -p "$(dirname "$home")"
    git clone --quiet "${AUTOGTM_REPO:-https://github.com/eliza-research/autogtm.git}" "$home"
  fi
  (cd "$home" && CI=true "$pnpm" install --frozen-lockfile --prefer-offline </dev/null) || fail "pnpm install failed in $home. Run this again once the reason above is gone"

  mkdir -p "$bin"
  cat >"$launcher.new" <<LAUNCHER
#!/bin/sh
# $MARK
node=$(quote "$node")
[ -x "\$node" ] || { echo "The Node.js that AutoGTM was installed with is gone (\$node). Run the install line again" >&2; exit 1; }
PATH=$(quote "$node_dir"):"\$PATH" AUTOGTM_LAUNCHER=$(quote "$launcher") exec "\$node" $(quote "$home/apps/cli/src/main.ts") "\$@"
LAUNCHER
  chmod 755 "$launcher.new"
  mv "$launcher.new" "$launcher"

  printf '%s\n' "" "AutoGTM $(git -C "$home" rev-parse --short HEAD) is in $home" "The command gtm is $launcher, with Node.js $("$node" --version)"
  case ":$PATH:" in
    *":$bin:"*) [ -z "$other" ] || is_ours "$other" || printf '%s\n' "But gtm is another program on your path now: $other. Put this one first: export PATH=\"$bin:\$PATH\"" ;;
    *) printf '%s\n' "$bin is not on your path yet. Add it: export PATH=\"$bin:\$PATH\"" ;;
  esac
  # shellcheck disable=SC2016
  printf '%s\n' "" 'Next: gtm setup init --name "My Product" --preset product' 'Then, inside the repository of that product: gtm repo connect --workspace-id my-product'
}

uninstall() {
  if is_ours "$launcher"; then
    "$launcher" repo disconnect --all
    rm "$launcher"
    printf '%s\n' "Removed $launcher"
  fi
  if [ ! -e "$home/.git" ] || [ ! -f "$home/apps/cli/src/main.ts" ]; then
    printf '%s\n' "There is no AutoGTM in $home"
  elif has_own_work; then
    printf '%s\n' "Left $home: it has work that is saved nowhere else"
  else
    rm -rf "$home"
    printf '%s\n' "Removed $home"
  fi
  printf '%s\n' "Your projects stay in ~/.autogtm"
}

main() {
  home=${AUTOGTM_HOME:-$HOME/.local/share/autogtm}
  bin=${AUTOGTM_BIN:-$HOME/.local/bin}
  case "$home$bin" in *"
"*) fail "The folders cannot have a line break in their name" ;; esac
  case "$home" in /*) ;; *) home=$PWD/$home ;; esac
  case "$bin" in /*) ;; *) bin=$PWD/$bin ;; esac
  launcher=$bin/gtm
  case "${1:-install}" in
    install) install ;;
    uninstall) uninstall ;;
    *) fail "Usage: install.sh [install|uninstall]" ;;
  esac
}

main "$@"
exit
