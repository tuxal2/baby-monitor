#!/usr/bin/env bash
# Baut das Container-Image neu und startet den Dienst baby-monitor neu.
#
#   deploy/build.sh                 Image bauen + Dienst neu starten
#   deploy/build.sh --pull          vorher "git pull" im Repo
#   deploy/build.sh --upstream      vorher Änderungen des Originals übernehmen
#   deploy/build.sh --no-restart    nur bauen
#
# Optionen:
#   --pull             vorher den aktuellen Stand per "git pull --ff-only" holen
#   --upstream         vorher felschatz/baby-monitor in den eigenen Stand mergen
#                      (bei Konflikten Abbruch, der alte Stand bleibt erhalten;
#                      danach mit "git push" in den Fork übernehmen)
#   --no-restart       Dienst nicht neu starten
#   --tag TAG          Image-Name (Default: localhost/baby-monitor:latest)
#   --rootless         Dienst des aktuellen Benutzers (systemctl --user)
#                      – Standard, wenn das Skript NICHT als root läuft
#   --system           systemweiter Dienst (systemctl) – Standard als root
#   -h, --help         diese Hilfe
#
# Der Quadlet wird NICHT installiert, siehe deploy/quadlets/baby-monitor.container.
set -euo pipefail

usage() { sed -n '2,/^set -euo/{/^set -euo/d;s/^# \{0,1\}//;p}' "$0"; }
die() { echo "Fehler: $*" >&2; exit 1; }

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
    *)            usage >&2; die "unbekannte Option: $1" ;;
  esac
done

here=$(cd "$(dirname "$0")" && pwd)
repo=$(dirname "$here")
command -v podman >/dev/null || die "podman nicht gefunden"

if [[ -z $rootless ]]; then
  if (( EUID == 0 )); then rootless=0; else rootless=1; fi
fi
if (( rootless )); then
  sysctl=(systemctl --user)
  export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
else
  (( EUID == 0 )) || die "--system braucht root – mit sudo starten oder --rootless nutzen"
  sysctl=(systemctl)
fi

# --- Quellstand ----------------------------------------------------------
if (( pull )); then
  echo "→ git pull in $repo"
  git -C "$repo" pull --ff-only
fi
if (( upstream )); then
  url=https://github.com/felschatz/baby-monitor.git
  git -C "$repo" diff --quiet HEAD || die "es gibt nicht committete Änderungen – zuerst committen"
  git -C "$repo" remote get-url upstream >/dev/null 2>&1 || git -C "$repo" remote add upstream "$url"
  echo "→ übernehme Änderungen aus $(git -C "$repo" remote get-url upstream)"
  git -C "$repo" fetch upstream
  if ! git -C "$repo" merge --no-edit upstream/main; then
    git -C "$repo" merge --abort 2>/dev/null || true
    die "Merge nicht möglich, nichts geändert – von Hand: git merge upstream/main"
  fi
fi
rev=$(git -C "$repo" rev-parse --short HEAD 2>/dev/null || echo unbekannt)

# --- Image ---------------------------------------------------------------
echo "→ baue $tag (Stand $rev)"
podman build --label "org.opencontainers.image.revision=$rev" \
  -t "$tag" -f "$repo/Containerfile" "$repo"

# --- Neustart ------------------------------------------------------------
if (( ! restart )); then
  echo "✔ Image gebaut – Dienst nicht neu gestartet"
  exit 0
fi

if (( rootless )) && [[ ! -d $XDG_RUNTIME_DIR ]]; then
  die "keine systemd-Benutzersession ($XDG_RUNTIME_DIR fehlt) – per SSH/Login als $(id -un) anmelden"
fi

if ! "${sysctl[@]}" cat "$unit" >/dev/null 2>&1; then
  echo "✔ Image gebaut – $unit ist noch nicht installiert, siehe deploy/quadlets/baby-monitor.container"
  exit 0
fi

printf '→ starte %s neu … ' "$unit"
if "${sysctl[@]}" restart "$unit"; then
  echo ok
else
  echo FEHLER
  die "Dienst ließ sich nicht starten – ${sysctl[*]} status $unit"
fi

# alte, nicht mehr benutzte Image-Schichten aufräumen
podman image prune -f >/dev/null 2>&1 || true

echo
"${sysctl[@]}" list-units --all --no-pager "$unit" || true
echo "✔ fertig (Stand $rev)"
