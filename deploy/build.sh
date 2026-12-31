#!/usr/bin/env bash
# Rebuilds the container image and restarts the baby-monitor service.
#
#   deploy/build.sh                 build image + restart service
#   deploy/build.sh --pull          run "git pull" in the repo first
#   deploy/build.sh --upstream      merge changes of the original project first
#   deploy/build.sh --no-restart    build only
#
# Options:
#   --pull             get the latest state with "git pull --ff-only" first
#   --upstream         merge felschatz/baby-monitor first (aborts on conflicts and
#                      leaves everything unchanged; run "git push" afterwards
#                      to update the fork)
#   --no-restart       do not restart the service
#   --tag TAG          image name (default: localhost/baby-monitor:latest)
#   --rootless         service of the current user (systemctl --user)
#                      - default unless the script runs as root
#   --system           system-wide service (systemctl) - default as root
#   -h, --help         this help
#
# The quadlet is NOT installed, see deploy/quadlets/baby-monitor.container.
set -euo pipefail

usage() { sed -n '2,/^set -euo/{/^set -euo/d;s/^# \{0,1\}//;p}' "$0"; }
die() { echo "Error: $*" >&2; exit 1; }

pull=0 upstream=0 restart=1 tag="localhost/baby-monitor:latest" rootless="${ROOTLESS:-}"
unit=baby-monitor.service

while [[ $# -gt 0 ]]; do
  case $1 in
    --pull)       pull=1; shift ;;
    --upstream)   upstream=1; shift ;;
    --no-restart) restart=0; shift ;;
    --tag)        tag=${2:?}; shift 2 ;;
    --rootless)   rootless=1; shift ;;
    --system)     rootless=0; shift ;;
    -h|--help)    usage; exit 0 ;;
    *)            usage >&2; die "unknown option: $1" ;;
  esac
done

here=$(cd "$(dirname "$0")" && pwd)
repo=$(dirname "$here")
command -v podman >/dev/null || die "podman not found"

if [[ -z $rootless ]]; then
  if (( EUID == 0 )); then rootless=0; else rootless=1; fi
fi
if (( rootless )); then
  sysctl=(systemctl --user)
  export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
else
  (( EUID == 0 )) || die "--system needs root - use sudo or --rootless"
  sysctl=(systemctl)
fi

# --- Source ----------------------------------------------------------
if (( pull )); then
  echo "→ git pull in $repo"
  git -C "$repo" pull --ff-only
fi
if (( upstream )); then
  url=https://github.com/felschatz/baby-monitor.git
  git -C "$repo" diff --quiet HEAD || die "there are uncommitted changes - commit them first"
  git -C "$repo" remote get-url upstream >/dev/null 2>&1 || git -C "$repo" remote add upstream "$url"
  echo "→ merging changes from $(git -C "$repo" remote get-url upstream)"
  git -C "$repo" fetch upstream
  if ! git -C "$repo" merge --no-edit upstream/main; then
    git -C "$repo" merge --abort 2>/dev/null || true
    die "merge failed, nothing changed - do it manually: git merge upstream/main"
  fi
fi
rev=$(git -C "$repo" rev-parse --short HEAD 2>/dev/null || echo unknown)

# --- Image ---------------------------------------------------------------
echo "→ building $tag ($rev)"
podman build --label "org.opencontainers.image.revision=$rev" \
  -t "$tag" -f "$repo/Containerfile" "$repo"

# Podman copies the image for the UserNS of the quadlet on its first start, which
# can take minutes. Do that while the old container is still running.
if (( rootless )); then
  echo "→ preparing the image for a quick start"
  podman run --rm --network none --userns keep-id:uid=1000,gid=1000 --entrypoint node "$tag" -e 0
fi

# --- Restart ------------------------------------------------------------
if (( ! restart )); then
  echo "✔ image built - service not restarted"
  exit 0
fi

if (( rootless )) && [[ ! -d $XDG_RUNTIME_DIR ]]; then
  die "no systemd user session ($XDG_RUNTIME_DIR missing) - log in as $(id -un)"
fi

if ! "${sysctl[@]}" cat "$unit" >/dev/null 2>&1; then
  echo "✔ image built - $unit is not installed yet, see deploy/quadlets/baby-monitor.container"
  exit 0
fi

printf '→ restarting %s … ' "$unit"
if "${sysctl[@]}" restart "$unit"; then
  echo ok
else
  echo FAILED
  die "service did not start - ${sysctl[*]} status $unit"
fi

# remove old, unused image layers
podman image prune -f >/dev/null 2>&1 || true

echo
"${sysctl[@]}" list-units --all --no-pager "$unit" || true
echo "✔ done ($rev)"
