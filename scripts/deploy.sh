#!/usr/bin/env bash
# scripts/deploy.sh -- Phase 13 / OPS-13-02
# One-stop pre-deploy automation. Replaces the manual checklist in RUNBOOK.md.
#
# Usage:
#   ./scripts/deploy.sh                       # stamp + mirror + deploy (no CACHE bump)
#   ./scripts/deploy.sh <tag>                 # stamp + bump sw.js CACHE to couch-v<tag> + mirror + deploy
#   ./scripts/deploy.sh --allow-dirty <tag>   # skip dirty-tree abort (Pitfall 7 escape hatch)
#
# Environment variables (review fix HIGH-4):
#   COUCH_DEPLOY_PATH  Path to the deploy-mirror sibling repo. Default: ../couch-deploy
#                      Set this in your shell profile if your deploy mirror lives elsewhere.
#                      Example (git-bash):  export COUCH_DEPLOY_PATH="/c/path/to/couch-deploy"
#                      (Legacy QUEUENIGHT_PATH is still accepted with a deprecation warning.)
#
# Review fixes applied:
#   HIGH-4   No hardcoded user-specific path literal -- resolved via $COUCH_DEPLOY_PATH env var.
#   MEDIUM-5 Production deploys abort if app.html/landing.html still contain a literal
#            Sentry DSN placeholder (catches Plan 13-02 placeholder-leak at deploy boundary).
#   MEDIUM-8 BUILD_DATE auto-stamp targets the deploy mirror (couch-deploy/public/js/constants.js)
#            ONLY -- source tree js/constants.js is never mutated by deploy.sh, eliminating
#            the dirty-tree-after-deploy failure mode.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# Review fix HIGH-4 + 2026-12-09 _Side_Projects/Couch consolidation:
# Set COUCH_DEPLOY_PATH in your shell profile if your deploy-mirror clone lives outside
# the consolidated ../couch-deploy sibling folder.
# Legacy QUEUENIGHT_PATH is still accepted with a deprecation warning.
if [ -n "${QUEUENIGHT_PATH:-}" ] && [ -z "${COUCH_DEPLOY_PATH:-}" ]; then
  echo "WARN: QUEUENIGHT_PATH is deprecated -- rename to COUCH_DEPLOY_PATH in your shell profile." >&2
  COUCH_DEPLOY_PATH="${QUEUENIGHT_PATH}"
fi
if [ -n "${COUCH_DEPLOY_PATH:-}" ]; then
  if [ ! -d "${COUCH_DEPLOY_PATH}/public" ] || [ ! -d "${COUCH_DEPLOY_PATH}/functions" ]; then
    echo "ERROR: explicit COUCH_DEPLOY_PATH/QUEUENIGHT_PATH must contain public/ and functions/: ${COUCH_DEPLOY_PATH}" >&2
    exit 1
  fi
  COUCH_DEPLOY_ROOT_RAW="${COUCH_DEPLOY_PATH}"
else
  COUCH_DEPLOY_ROOT_RAW=""
  for CAND in \
    "${REPO_ROOT}/../couch-deploy" \
    "${REPO_ROOT}/../queuenight" \
    "${REPO_ROOT}/../../couch-deploy" \
    "${REPO_ROOT}/../../queuenight" \
    "${HOME}/couch-deploy" \
    "${HOME}/queuenight"; do
    if [ -d "${CAND}/public" ] && [ -d "${CAND}/functions" ]; then
      COUCH_DEPLOY_ROOT_RAW="${CAND}"
      break
    fi
  done
  if [ -z "${COUCH_DEPLOY_ROOT_RAW}" ]; then
    echo "ERROR: deploy-mirror repo (with public/ and functions/) not found (checked ../couch-deploy, ../../couch-deploy, ~/couch-deploy, and legacy queuenight paths)." >&2
    echo "       Either place couch-deploy beside this repo at ../couch-deploy or set COUCH_DEPLOY_PATH." >&2
    exit 1
  fi
fi
COUCH_DEPLOY_ROOT="$(cd "${COUCH_DEPLOY_ROOT_RAW}" && pwd)"
# Export a Windows-native path when running in Git Bash on Windows so all Node smoke
# contracts inspect the exact mirror being deployed (and never silently skip).
COUCH_DEPLOY_WIN="$(cd "${COUCH_DEPLOY_ROOT}" && (pwd -W 2>/dev/null || pwd))"
export COUCH_DEPLOY_PATH="${COUCH_DEPLOY_WIN}"
export COUCH_DEPLOY_STRICT=1

cd "$REPO_ROOT"

# 0. Flag parsing -- accepts --allow-dirty and --sync-rules in any order, before <tag>
ALLOW_DIRTY=0
SYNC_RULES=0
while true; do
  case "${1:-}" in
    --allow-dirty) ALLOW_DIRTY=1; shift;;
    --sync-rules)  SYNC_RULES=1;  shift;;
    *) break;;
  esac
done

# Pitfall 7 -- abort on dirty tree unless --allow-dirty
if [ "$ALLOW_DIRTY" -eq 0 ]; then
  if [ -n "$(git status --porcelain 2>/dev/null)" ]; then
    echo "ERROR: working tree is dirty. Commit or stash before deploy.sh." >&2
    echo "       (Or pass --allow-dirty before <tag> to skip this check.)" >&2
    exit 1
  fi
fi

TAG="${1:-}"

# 0.6. Wave 4 / CR-12 -- firestore.rules mirror sync gate.
#      Source-of-truth lives in this repo at firestore.rules; queuenight repo holds
#      the deploy mirror because Firebase rules are deployed from there. Pre-Wave-4,
#      drift between the two was silent: today's deploy reported "released rules"
#      while shipping a stale mirror, leaving CR-05 / CR-06 / CDX-1 / CDX-4
#      protections unenforced for ~24h despite a successful-looking deploy. This
#      block fails the deploy when the two files diverge, OR (with --sync-rules)
#      mirrors + commits the new file in queuenight + runs the rules deploy from
#      there before continuing the hosting deploy.
REPO_RULES="${REPO_ROOT}/firestore.rules"
MIRROR_RULES="${COUCH_DEPLOY_ROOT}/firestore.rules"
if [ ! -f "$REPO_RULES" ] || [ ! -f "$MIRROR_RULES" ]; then
  echo "ERROR: firestore.rules missing on source ($REPO_RULES) or deploy mirror ($MIRROR_RULES)." >&2
  exit 1
fi
DIFF_STRIP_FLAG=""
if diff --strip-trailing-cr "$REPO_RULES" "$REPO_RULES" >/dev/null 2>&1; then
  DIFF_STRIP_FLAG="--strip-trailing-cr"
fi
RULES_DIFFER=0
if ! diff -q $DIFF_STRIP_FLAG "$REPO_RULES" "$MIRROR_RULES" >/dev/null 2>&1; then
  RULES_DIFFER=1
fi
if [ "$RULES_DIFFER" -eq 1 ] && [ "$SYNC_RULES" -eq 0 ]; then
  echo "ERROR: couch/firestore.rules differs from ${MIRROR_RULES}" >&2
  echo "       The source-of-truth (this repo) is ahead of the deploy mirror." >&2
  echo "       Diff (mirror -> source-of-truth):" >&2
  { diff -u $DIFF_STRIP_FLAG "$MIRROR_RULES" "$REPO_RULES" || true; } | head -40 | sed 's/^/         /' >&2 || true
  echo "" >&2
  echo "       Re-run with --sync-rules to auto-mirror + deploy rules + continue:" >&2
  echo "         bash scripts/deploy.sh --sync-rules ${TAG:-<tag>}" >&2
  echo "" >&2
  echo "       OR manually mirror, commit, deploy rules, then re-run this script:" >&2
  echo "         cp '$REPO_RULES' '$MIRROR_RULES'" >&2
  echo "         (cd '$COUCH_DEPLOY_ROOT' && git add firestore.rules && \\" >&2
  echo "          git commit -m 'chore(rules): mirror couch')" >&2
  echo "         (cd '$COUCH_DEPLOY_ROOT' && firebase deploy --only firestore:rules --project queuenight-84044)" >&2
  echo "" >&2
  echo "       (Wave 4 / CR-12 — closes the v44 deploy-mirror gap. See RUNBOOK §H.)" >&2
  exit 1
elif [ "$SYNC_RULES" -eq 1 ]; then
  if [ "$RULES_DIFFER" -eq 1 ]; then
    echo "Rules-mirror drift detected — mirroring couch/firestore.rules -> ${MIRROR_RULES} ..."
    cp "$REPO_RULES" "$MIRROR_RULES"
  fi
  if [ -n "$(cd "$COUCH_DEPLOY_ROOT" && git status --porcelain firestore.rules 2>/dev/null)" ]; then
    (cd "$COUCH_DEPLOY_ROOT" && git add firestore.rules && \
      git commit -m "chore(rules): auto-mirror couch firestore.rules ($(date -u +%Y-%m-%dT%H:%M:%SZ))" >/dev/null) \
      || { echo "ERROR: failed to commit mirror in $COUCH_DEPLOY_ROOT" >&2; exit 1; }
    echo "Mirror updated in git."
  fi
  echo "Deploying firestore.rules from $COUCH_DEPLOY_ROOT ..."
  (cd "$COUCH_DEPLOY_ROOT" && firebase deploy --only firestore:rules --project queuenight-84044) \
    || { echo "ERROR: rules deploy failed" >&2; exit 1; }
  echo "Rules deploy complete. Continuing with hosting deploy..."
else
  echo "Rules-mirror in sync."
fi

# 0.5. Pre-flight: ensure port 8080 (Firestore emulator) is free.
# Without this, the rules-tests step fails opaquely with "Could not start
# Firestore Emulator, port taken" and the actual fix (kill the orphan Java
# process) is buried under the firebase-tools output. Added 2026-05-02 after
# a stuck emulator from a prior session blocked a couch-v40 deploy.
node -e "
const net = require('net');
const s = net.createServer();
s.once('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error('ERROR: port 8080 is in use; Firestore emulator cannot start.');
    console.error('       Likely culprit: an orphan emulator from a prior session.');
    console.error('       Find:   netstat -ano | findstr :8080      (Windows / git-bash)');
    console.error('       Find:   lsof -ti:8080                     (Mac / Linux)');
    console.error('       Kill:   taskkill /F /PID <pid>            (Windows)');
    console.error('       Kill:   kill -9 <pid>                     (Mac / Linux)');
    console.error('       Or close any local Firebase emulator UI / Java process and retry.');
    process.exit(1);
  }
});
s.once('listening', () => s.close());
s.listen(8080, '127.0.0.1');
" || exit 1

# 1. Tests must pass (if a tests/ directory exists)
if [ -d tests ]; then
  ( cd tests && npm test ) || { echo "ERROR: tests failed; aborting deploy." >&2; exit 1; }
fi

# 2. node --check on every shipping JS file
for f in js/*.js sw.js scripts/stamp-build-date.cjs; do
  [ -f "$f" ] || continue
  node --check "$f" || { echo "ERROR: node --check failed on $f" >&2; exit 1; }
done

# 2.5. Pure-function smoke gate -- contract tests for matches/considerable filters
# (Phase 15.5.5+), positionToSeconds transform (Phase 15.5-02), and provider-diff
# + push-body builders (Phase 18-03). Fast (~50-100ms total) and runs without
# Firestore/auth/browser. Catches regressions in core matching / push-voice logic
# before they reach production -- introduced after the v35.5.1->v35.5.5 deploy
# ping-pong on the same surface.
if [ -f scripts/smoke-position-transform.cjs ]; then
  node scripts/smoke-position-transform.cjs > /dev/null \
    || { echo "ERROR: smoke-position-transform failed -- aborting deploy." >&2; exit 1; }
fi
if [ -f scripts/smoke-tonight-matches.cjs ]; then
  node scripts/smoke-tonight-matches.cjs > /dev/null \
    || { echo "ERROR: smoke-tonight-matches failed -- aborting deploy." >&2; exit 1; }
fi
if [ -f scripts/smoke-availability.cjs ]; then
  node scripts/smoke-availability.cjs > /dev/null \
    || { echo "ERROR: smoke-availability failed -- aborting deploy." >&2; exit 1; }
fi
if [ -f scripts/smoke-kid-mode.cjs ]; then
  node scripts/smoke-kid-mode.cjs > /dev/null \
    || { echo "ERROR: smoke-kid-mode failed -- aborting deploy." >&2; exit 1; }
fi
if [ -f scripts/smoke-decision-explanation.cjs ]; then
  node scripts/smoke-decision-explanation.cjs > /dev/null \
    || { echo "ERROR: smoke-decision-explanation failed -- aborting deploy." >&2; exit 1; }
fi
if [ -f scripts/smoke-conflict-aware-empty.cjs ]; then
  node scripts/smoke-conflict-aware-empty.cjs > /dev/null \
    || { echo "ERROR: smoke-conflict-aware-empty failed -- aborting deploy." >&2; exit 1; }
fi
if [ -f scripts/smoke-sports-feed.cjs ]; then
  node scripts/smoke-sports-feed.cjs > /dev/null \
    || { echo "ERROR: smoke-sports-feed failed -- aborting deploy." >&2; exit 1; }
fi
if [ -f scripts/smoke-native-video-player.cjs ]; then
  node scripts/smoke-native-video-player.cjs > /dev/null \
    || { echo "ERROR: smoke-native-video-player failed -- aborting deploy." >&2; exit 1; }
fi
if [ -f scripts/smoke-position-anchored-reactions.cjs ]; then
  node scripts/smoke-position-anchored-reactions.cjs > /dev/null \
    || { echo "ERROR: smoke-position-anchored-reactions failed -- aborting deploy." >&2; exit 1; }
fi
if [ -f scripts/smoke-guest-rsvp.cjs ]; then
  node scripts/smoke-guest-rsvp.cjs > /dev/null \
    || { echo "ERROR: smoke-guest-rsvp failed -- aborting deploy." >&2; exit 1; }
fi
if [ -f scripts/smoke-pickem.cjs ]; then
  node scripts/smoke-pickem.cjs > /dev/null \
    || { echo "ERROR: smoke-pickem failed -- aborting deploy." >&2; exit 1; }
fi
if [ -f scripts/smoke-couch-groups.cjs ]; then
  node scripts/smoke-couch-groups.cjs > /dev/null \
    || { echo "ERROR: smoke-couch-groups failed -- aborting deploy." >&2; exit 1; }
fi
if [ -f scripts/smoke-kickoff-autostart.cjs ]; then
  node scripts/smoke-kickoff-autostart.cjs > /dev/null \
    || { echo "ERROR: smoke-kickoff-autostart failed -- aborting deploy." >&2; exit 1; }
fi
# Phase 16 / CAL-16 -- Calendar Layer smoke contracts (Plan 16-02 cadence helper +
# Plan 16-03 materializer CF + Plan 16-04 reminder branch / DR-3 lockstep).
# Register all 3 sequentially; deploy aborts on any failure.
if [ -f scripts/smoke-series-cadence-compute.cjs ]; then
  node scripts/smoke-series-cadence-compute.cjs > /dev/null \
    || { echo "ERROR: smoke-series-cadence-compute failed -- aborting deploy." >&2; exit 1; }
fi
if [ -f scripts/smoke-series-materializer.cjs ]; then
  node scripts/smoke-series-materializer.cjs > /dev/null \
    || { echo "ERROR: smoke-series-materializer failed -- aborting deploy." >&2; exit 1; }
fi
if [ -f scripts/smoke-series-idempotency.cjs ]; then
  node scripts/smoke-series-idempotency.cjs > /dev/null \
    || { echo "ERROR: smoke-series-idempotency failed -- aborting deploy." >&2; exit 1; }
fi
if [ -f scripts/smoke-family-planner.cjs ]; then
  node scripts/smoke-family-planner.cjs > /dev/null \
    || { echo "ERROR: smoke-family-planner failed -- aborting deploy." >&2; exit 1; }
fi
# smoke-app-parse runs LAST in §2.5 because it's the foundation gate: any ES
# module syntax error here means the app shell can't boot in the browser.
# Added 2026-05-02 after a 1-paren mismatch in js/app.js shipped silently for
# 3 days through 2 phase deploys (couch-v38, couch-v39).
if [ -f scripts/smoke-app-parse.cjs ]; then
  node scripts/smoke-app-parse.cjs > /dev/null \
    || { echo "ERROR: smoke-app-parse failed -- aborting deploy." >&2; exit 1; }
fi
echo "Smoke contracts pass (all 16 pure-function & cross-repo contracts green)."

# 3. Verify couch-deploy mirror exists (deploy target)
if [ ! -d "${COUCH_DEPLOY_ROOT}/public" ]; then
  echo "ERROR: ${COUCH_DEPLOY_ROOT}/public missing -- is the sibling repo at the right path?" >&2
  echo "       COUCH_DEPLOY_PATH=${COUCH_DEPLOY_PATH:-(unset; using default)}" >&2
  exit 1
fi

# 4. Optional sw.js CACHE bump (caller passes a short-tag like "33.5-fix")
#    Bump in source so node --check coverage stays consistent + commit captures it.
if [ -n "$TAG" ]; then
  CACHE_NEW="couch-v${TAG}"
  if grep -q "const CACHE = '${CACHE_NEW}';" sw.js; then
    echo "sw.js CACHE already at ${CACHE_NEW}; skipping bump."
  else
    sed -i.bak -E "s|const CACHE = '[^']+';|const CACHE = '${CACHE_NEW}';|" sw.js
    rm -f sw.js.bak
    echo "Bumped sw.js CACHE -> ${CACHE_NEW}"
  fi
fi

# 5. Mirror to couch-deploy/public/ (file set per CLAUDE.md + PATTERNS.md)
for f in app.html landing.html changelog.html rsvp.html 404.html sw.js sitemap.xml robots.txt manifest.json privacy.html terms.html support.html; do
  if [ -f "$f" ]; then
    cp -v "$f" "${COUCH_DEPLOY_ROOT}/public/"
  else
    echo "WARN: $f missing in repo root; skipping" >&2
  fi
done

# Phase 31 / D-19 — extended mirror loop: og.png at repo root + marketing/ tree + brand/ tree.
# Pre-Phase-31 these lived only in the deploy mirror (longstanding gap). Phase 31 brings
# them into the source repo as canonical sources, so deploy.sh now mirrors them to
# couch-deploy/public/ on every deploy.
if [ -f og.png ]; then
  cp -v og.png "${COUCH_DEPLOY_ROOT}/public/"
fi
if [ -d marketing ]; then
  mkdir -p "${COUCH_DEPLOY_ROOT}/public/marketing"
  # -r preserves marketing/archive-phase-9/ subfolder; -v echoes each file copied for the deploy log.
  cp -rv marketing/. "${COUCH_DEPLOY_ROOT}/public/marketing/"
fi
if [ -d brand ]; then
  # brand/ holds og-source.svg and any future App-Store source assets (Phase 17).
  # Mirror so couch-deploy/public/brand/ exists, but DO NOT publish these as live URLs;
  # the SVG source is reference material, not a public asset. (firebase.json on the
  # mirror side controls which paths are actually served.)
  mkdir -p "${COUCH_DEPLOY_ROOT}/public/brand"
  cp -rv brand/. "${COUCH_DEPLOY_ROOT}/public/brand/"
fi

mkdir -p "${COUCH_DEPLOY_ROOT}/public/css" "${COUCH_DEPLOY_ROOT}/public/js"
cp -v css/*.css "${COUCH_DEPLOY_ROOT}/public/css/"
cp -v js/*.js "${COUCH_DEPLOY_ROOT}/public/js/"
# Mirror all root-level icon PNGs (mark-*, favicon-*, logo-h*, notification-icon-*, mark-adaptive-*, mark-maskable-*).
# Phase 15.3 added new variants (maskable + adaptive + 1024) that were silently 404'ing in production.
cp -v *.png "${COUCH_DEPLOY_ROOT}/public/" 2>/dev/null || true
# Mirror .well-known/ for TWA Digital Asset Links (assetlinks.json — required for the
# Android TWA wrapper to render without browser chrome) + future protocol files (acme-challenge, etc.).
if [ -d ".well-known" ]; then
  mkdir -p "${COUCH_DEPLOY_ROOT}/public/.well-known"
  cp -v .well-known/* "${COUCH_DEPLOY_ROOT}/public/.well-known/" 2>/dev/null || true
fi

# 6. Auto-stamp BUILD_DATE -- review fix MEDIUM-8: target the MIRROR copy of
#    js/constants.js, NOT the source. stamp-build-date.cjs resolves its target
#    path using __dirname (hardcoded to REPO_ROOT/js/constants.js). To stamp
#    the mirror instead without modifying the existing script, we apply an
#    equivalent in-place sed directly on the mirror's constants.js.
#    This is functionally identical to what stamp-build-date.cjs does internally:
#    it finds the BUILD_DATE export line and replaces the date string with today.
MIRROR_CONSTANTS="${COUCH_DEPLOY_ROOT}/public/js/constants.js"
TODAY="$(date -u +%Y-%m-%d)"
if [ ! -f "${MIRROR_CONSTANTS}" ]; then
  echo "ERROR: Mirror constants.js not found at: ${MIRROR_CONSTANTS}" >&2
  exit 1
fi
if grep -q "export const BUILD_DATE = '${TODAY}';" "${MIRROR_CONSTANTS}"; then
  echo "BUILD_DATE already current (${TODAY}) in deploy mirror -- no change."
else
  sed -i.bak -E "s|export const BUILD_DATE = '[0-9]{4}-[0-9]{2}-[0-9]{2}';|export const BUILD_DATE = '${TODAY}';|" "${MIRROR_CONSTANTS}"
  rm -f "${MIRROR_CONSTANTS}.bak"
  echo "Stamped BUILD_DATE -> ${TODAY} in deploy mirror only (source tree untouched -- review fix MEDIUM-8)."
fi

# 7. Sentry DSN placeholder guard -- review fix MEDIUM-5.
#    If the shipping HTML still contains a literal Sentry placeholder, abort.
#    This catches the case where Plan 13-02 lands placeholders in version control
#    but the operator forgot to substitute the real DSN before deploy.
SENTRY_PLACEHOLDERS_REGEX='<SENTRY_PUBLIC_KEY>|<SENTRY_ORGID>|<SENTRY_PROJECTID>'
SENTRY_VIOLATIONS=0
for f in "${COUCH_DEPLOY_ROOT}/public/app.html" "${COUCH_DEPLOY_ROOT}/public/landing.html"; do
  if [ -f "$f" ]; then
    if grep -qE "${SENTRY_PLACEHOLDERS_REGEX}" "$f"; then
      echo "ERROR: ${f} still contains a Sentry DSN placeholder." >&2
      echo "       Substitute the real DSN before deploying to production. (Review fix MEDIUM-5.)" >&2
      SENTRY_VIOLATIONS=$((SENTRY_VIOLATIONS + 1))
    fi
  fi
done
if [ "$SENTRY_VIOLATIONS" -gt 0 ]; then
  echo "ABORT: ${SENTRY_VIOLATIONS} file(s) contain unresolved Sentry DSN placeholders." >&2
  exit 1
fi

# 8. Deploy hosting
cd "${COUCH_DEPLOY_ROOT}"
firebase deploy --only hosting --project queuenight-84044

# 9. Smoke tests
echo ""
echo "=== Post-deploy smoke tests ==="
curl -sI https://couchtonight.app/ | head -3
echo ""
curl -s https://couchtonight.app/sw.js | grep "const CACHE" || echo "WARN: could not read CACHE line from prod sw.js"
echo ""
echo "=== deploy.sh complete ==="
