#!/usr/bin/env bash
# Deploy PVDP help pages to the production server with backup, hash checks,
# manifest rebuild and a rollback path. Run from Git Bash / Linux / macOS.
#
# Typical (after committing the help changes):
#   scripts/deploy_help.sh --label help_norm
#   # -> files = `git diff --name-only HEAD~1 HEAD -- src/web/site/help` (*.html)
# Or explicit:
#   scripts/deploy_help.sh --files api.html mcp.html --label myfix
# Or from a range:
#   scripts/deploy_help.sh --since 8f1b09dee0 --label followup
# Rollback to a previous backup directory:
#   scripts/deploy_help.sh --rollback /opt/plant_virus_db/deploy_backups/20261230_2126_help_norm
#
# Env overrides: PVDB_SERVER, PVDB_REMOTE_REPO, PVDB_REMOTE_BACKUP_ROOT
set -euo pipefail

SERVER="${PVDB_SERVER:-root@39.106.101.94}"
REMOTE_REPO="${PVDB_REMOTE_REPO:-/opt/plant_virus_db/plant_virus_db_pipeline}"
REMOTE_BACKUP_ROOT="${PVDB_REMOTE_BACKUP_ROOT:-/opt/plant_virus_db/deploy_backups}"
SITE_DIR="src/web/site/help"
LABEL="help_norm"
DRY_RUN=0
ROLLBACK=""
SINCE=""
FILES=()

usage() {
  sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --server) SERVER="$2"; shift 2 ;;
    --remote-repo) REMOTE_REPO="$2"; shift 2 ;;
    --label) LABEL="$2"; shift 2 ;;
    --since) SINCE="$2"; shift 2 ;;
    --rollback) ROLLBACK="$2"; shift 2 ;;
    --files)
      shift
      while [[ $# -gt 0 && "$1" != --* ]]; do FILES+=("$1"); shift; done
      ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown argument: $1" >&2; usage; exit 2 ;;
  esac
done

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOCAL_HELP="$REPO_ROOT/$SITE_DIR"

log() { printf '[deploy_help] %s\n' "$*"; }
run() { if [[ $DRY_RUN -eq 1 ]]; then printf '+ %s\n' "$*"; else "$@"; fi }

# ---------------------------------------------------------------- rollback mode
if [[ -n "$ROLLBACK" ]]; then
  log "rollback from remote backup: $ROLLBACK"
  if [[ $DRY_RUN -eq 1 ]]; then
    log "would restore $SITE_DIR/*.html from $ROLLBACK on $SERVER and rebuild manifest"
    exit 0
  fi
  ssh "$SERVER" "bash -s" <<REMOTE
set -euo pipefail
cd "$REMOTE_REPO"
BK="$ROLLBACK"
if [[ ! -d "\$BK/$SITE_DIR" ]]; then echo "backup dir missing: \$BK/$SITE_DIR" >&2; exit 1; fi
for f in \$BK/$SITE_DIR/*.html; do
  cp -p "\$f" "$SITE_DIR/\$(basename "\$f")"
done
python3 scripts/build_static_manifest.py
python3 scripts/build_static_manifest.py --check
REMOTE
  log "rollback done; verify live with: python scripts/verify_help_online.py"
  exit 0
fi

# ------------------------------------------------------- resolve the file list
if [[ ${#FILES[@]} -eq 0 ]]; then
  RANGE="${SINCE:-HEAD~1}"
  while IFS= read -r name; do
    [[ -n "$name" ]] && FILES+=("$name")
  done < <(git -C "$REPO_ROOT" diff --name-only "$RANGE" HEAD -- "$SITE_DIR" 2>/dev/null \
             | sed -n "s#^$SITE_DIR/##p" | grep -E '^[A-Za-z0-9._-]+\.html$' || true)
fi
if [[ ${#FILES[@]} -eq 0 ]]; then
  echo "no help .html files to deploy (use --files or --since)" >&2
  exit 2
fi
for f in "${FILES[@]}"; do
  if [[ ! "$f" =~ ^[A-Za-z0-9._-]+\.html$ ]]; then
    echo "invalid file name: $f (expected a basename like mcp.html)" >&2
    exit 2
  fi
  if [[ ! -f "$LOCAL_HELP/$f" ]]; then
    echo "missing local file: $LOCAL_HELP/$f" >&2
    exit 2
  fi
done
FILES_STR="${FILES[*]}"
log "target: $SERVER : $REMOTE_REPO/$SITE_DIR"
log "files : $FILES_STR"

TS="$(date +%Y%m%d_%H%M)"
BACKUP_DIR="$REMOTE_BACKUP_ROOT/${TS}_${LABEL}"
log "remote backup dir: $BACKUP_DIR"

if [[ $DRY_RUN -eq 1 ]]; then
  log "dry-run: would backup [$FILES_STR] -> $BACKUP_DIR, scp them to $REMOTE_REPO/$SITE_DIR,"
  log "dry-run: verify sha256, rebuild manifest-static.json and write $BACKUP_DIR/DEPLOY_MANIFEST.sha256"
  exit 0
fi

# ---------------------------------------------------------------- 1) backup old
ssh "$SERVER" "bash -s" <<REMOTE
set -euo pipefail
BK="$BACKUP_DIR"
cd "$REMOTE_REPO"
mkdir -p "\$BK/$SITE_DIR"
for f in $FILES_STR; do
  if [[ ! -f "$SITE_DIR/\$f" ]]; then echo "remote file missing: $SITE_DIR/\$f" >&2; exit 1; fi
  cp -p "$SITE_DIR/\$f" "\$BK/$SITE_DIR/\$f"
done
echo "backed up $(ls "\$BK/$SITE_DIR" | wc -l) file(s) -> \$BK"
REMOTE

# ------------------------------------------------------------------- 2) upload
SRCS=()
for f in "${FILES[@]}"; do SRCS+=("$LOCAL_HELP/$f"); done
run scp -q "${SRCS[@]}" "$SERVER:$REMOTE_REPO/$SITE_DIR/"

# --------------------------------------------- 3) verify hashes, manifest, log
for f in "${FILES[@]}"; do
  local_h="$(sha256sum "$LOCAL_HELP/$f" | awk '{print $1}')"
  remote_h="$(ssh "$SERVER" "sha256sum '$REMOTE_REPO/$SITE_DIR/$f'" | awk '{print $1}')"
  if [[ "$local_h" != "$remote_h" ]]; then
    echo "HASH MISMATCH after upload: $f (local $local_h remote $remote_h)" >&2
    echo "previous files remain in $BACKUP_DIR" >&2
    exit 1
  fi
  log "OK $f ${local_h:0:12}"
done

ssh "$SERVER" "bash -s" <<REMOTE
set -euo pipefail
BK="$BACKUP_DIR"
cd "$REMOTE_REPO"
python3 scripts/build_static_manifest.py
python3 scripts/build_static_manifest.py --check
: > "\$BK/DEPLOY_MANIFEST.sha256"
for f in $FILES_STR; do
  sha256sum "$SITE_DIR/\$f" >> "\$BK/DEPLOY_MANIFEST.sha256"
done
sha256sum src/web/site/manifest-static.json >> "\$BK/DEPLOY_MANIFEST.sha256"
echo "remote manifest rebuilt; DEPLOY_MANIFEST.sha256 written (\$BK)"
REMOTE

log "deploy done. Next: python scripts/verify_help_online.py --base https://plantvirusdb.top"
log "rollback if needed: scripts/deploy_help.sh --rollback $BACKUP_DIR"
