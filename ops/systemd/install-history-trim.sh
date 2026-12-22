#!/usr/bin/env bash
# Install, or with --uninstall remove, the daily trim of old database history on CT107.
#
#   ops/systemd/install-history-trim.sh --root DIR [--dry-run]
#
# DIR is the checkout that owns the live .spacetime-data. The script is copied to
# /usr/local/lib/sidereal because that checkout may be older than this one.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
LIB=/usr/local/lib/sidereal
UNITS=/etc/systemd/system
ROOT_DIR= DRY_RUN=0 UNINSTALL=0
while [ $# -gt 0 ]; do
  case "$1" in
    --root) ROOT_DIR=${2:?--root needs a directory}; shift ;;
    --dry-run) DRY_RUN=1 ;;
    --uninstall) UNINSTALL=1 ;;
    *) sed -n '2,8p' "$0"; exit 1 ;;
  esac
  shift
done

if [ "$UNINSTALL" = 1 ]; then
  systemctl disable --now sidereal-database-history.timer || true
  rm -f "$UNITS"/sidereal-database-history.{service,timer} "$LIB/database_history.py"
  systemctl daemon-reload
  exit 0
fi

ROOT_DIR=$(cd "${ROOT_DIR:?--root is required}" && pwd -P)
[ -d "$ROOT_DIR/.spacetime-data/replicas" ] || { echo "no database in $ROOT_DIR" >&2; exit 1; }
case "$ROOT_DIR" in *[[:space:]%\|\&\\]*) echo "unsupported characters in $ROOT_DIR" >&2; exit 1 ;; esac
PYTHON=$(command -v python3)
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
sed -e "s|@ROOT@|$ROOT_DIR|g" -e "s|@PYTHON@|$PYTHON|g" -e "s|@LIB@|$LIB|g" \
  "$HERE/sidereal-database-history.service.in" > "$tmp/sidereal-database-history.service"
cp "$HERE/sidereal-database-history.timer" "$tmp/"
systemd-analyze verify --man=no "$tmp"/sidereal-database-history.{service,timer}
if [ "$DRY_RUN" = 1 ]; then cat "$tmp"/sidereal-database-history.*; exit 0; fi
install -d -m 0755 "$LIB"
install -m 0755 "$HERE/../../scripts/database_history.py" "$LIB/"
install -m 0644 "$tmp"/sidereal-database-history.{service,timer} "$UNITS/"
systemctl daemon-reload
systemctl enable --now sidereal-database-history.timer
systemctl list-timers --no-pager sidereal-database-history.timer
