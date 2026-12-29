#!/usr/bin/env bash
#
# walk.sh [--install 249|248] [--base <checkout>] [--break old-templates|unregistered|unasked|unfocused] [--minify] - the
# walkthrough of the order comments on a Hyvä store, started on a developer machine: the rig gets the commit from GitHub
# and runs it, and the run folder comes back. Commit and push first. Nothing is tested on this machine.
#
#   RIG_HOME    a checkout of magento-rig (its bin/rig and infra/, with host-rig-walk.sh). Required.
#   E2E_RUNS    where run folders go. Required.
#   UAT_KEEP=1  leave the store on the rig for a look.
#   UAT_PLAYWRIGHT  a node_modules/playwright folder on the rig, to try before the usual places.
#
# --base is a checkout of the repository of the base module, with its commit pushed: the store gets that commit, and not
# the newest release.
# --break changes the package before it is installed, to see the walkthrough go red (README.md says which tests).
# --minify runs hyva-strict and luma with Magento's "Minify Html" on, in the default mode, where Magento uses it.
# The rig must be started. It is not stopped here. Exit status: box.sh's, or that of the step before it that stopped the
# run (6: no turn in the rig's queue), or 2 when this could not start or bring the folder back.
set -euo pipefail

COMMAND="walk.sh $*"
INSTALL=249 BREAK=- BASE='' MINIFY=0 THEMES=hyva-strict,hyva-permissive,hyva-strict-cached,hyva-permissive-cached,luma
while [ $# -gt 0 ]; do
    case $1 in
        --install) INSTALL=${2:?--install needs a value}; shift 2 ;;
        --base) BASE=$(git -C "${2:?--base needs a value}" rev-parse --show-toplevel) || exit 2; shift 2 ;;
        --minify) MINIFY=1; shift ;;
        --break) BREAK=${2:?--break needs a value}; shift 2 ;;
        *) sed -n '3,17p' "$0"; exit 2 ;;
    esac
done
case $INSTALL in 249 | 248) ;; *) echo "unknown install $INSTALL" >&2; exit 2 ;; esac
case $BREAK in - | old-templates | unregistered | unasked | unfocused) ;; *) echo "unknown break $BREAK" >&2; exit 2 ;; esac
[ "$BREAK" != unasked ] || [ -n "$BASE" ] || { echo "--break unasked needs --base" >&2; exit 2; }
[ "$BREAK" = - ] || [ "$MINIFY" = 0 ] || { echo "--break and --minify are two runs" >&2; exit 2; }
case ${UAT_KEEP:-0} in 0 | 1) ;; *) echo "UAT_KEEP is 0 or 1" >&2; exit 2 ;; esac
[ -x "${RIG_HOME:-}/bin/rig" ] || { echo "RIG_HOME must be a checkout of magento-rig (bin/rig)" >&2; exit 2; }
[ -n "${E2E_RUNS:-}" ] || { echo "E2E_RUNS must name the folder for the run folders" >&2; exit 2; }
rig() { "$RIG_HOME/bin/rig" --host ssh "$@"; }

cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
COMMIT=$(git rev-parse HEAD)
RUN=$(date -u +%Y%m%dT%H%M%SZ)-${COMMIT:0:7}
[ "$BREAK" = - ] || { RUN=$RUN-$BREAK; THEMES=hyva-strict,hyva-permissive; }
[ "$MINIFY" = 0 ] || { RUN=$RUN-minify; THEMES=hyva-strict,luma; }
DIR=uat-order-comments-hyva/$RUN
TARGET=$E2E_RUNS/$RUN

# Interrupted: the run on the rig is told to stop, has the time to remove its store, and then its folder goes too.
interrupted() {
    trap '' INT TERM HUP
    if [ "${UAT_KEEP:-0}" = 1 ]; then
        echo "interrupted; ~/$DIR stays on the rig" >&2
        exit 130
    fi
    echo 'interrupted; stopping the run on the rig and removing its folder, which can take some minutes' >&2
    # The brackets keep these two patterns from finding the command they are in.
    rig "pkill -TERM -f '[h]ost-rig-walk.sh order-comments-hyva .*$RUN'
        for n in \$(seq 120); do
            pgrep -f '[b]ox.sh $RUN' > /dev/null || { ended=1; break; }
            sleep 2
        done
        # The record names a store that could not be removed.
        [ \"\${ended:-}\" ] && ! grep -qs 'NOT REMOVED' $DIR/run/summary.txt && rm -rf $DIR" < /dev/null ||
        echo "~/$DIR is still on the rig; see run/summary.txt in it" >&2
    exit 130
}
trap interrupted INT TERM HUP

echo "run $RUN"
# The rig gets the commit from GitHub. It refuses a checkout with changes, and a commit that has not been pushed.
"$RIG_HOME/bin/rig" --host fetch "$PWD" "$DIR/repo" || exit 2
BASE_COMMIT=''
if [ -n "$BASE" ]; then
    BASE_COMMIT=$(git -C "$BASE" rev-parse HEAD)
    "$RIG_HOME/bin/rig" --host fetch "$BASE" "$DIR/base-repo" || {
        echo 'the base module could not be fetched' >&2
        rig "rm -rf $DIR" < /dev/null || echo "~/$DIR is still on the rig" >&2
        exit 2
    }
fi

# Beside it, the rig's own scripts for a throwaway store, and what this run is.
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir "$TMP/shotstore"
cp "$RIG_HOME/infra/host/host-rig-shotstore.sh" "$RIG_HOME/infra/host/host-rig-walk.sh" \
    "$RIG_HOME/infra/aws/rig-snapshot.sh" "$RIG_HOME/infra/aws/rig-lib.sh" "$TMP/shotstore/"
printf 'commit=%s\ntree=%s\ncommand=%s\nbase=%s\n' "$COMMIT" "$(git rev-parse "$COMMIT^{tree}")" "$COMMAND" \
    "$BASE_COMMIT" > "$TMP/revision"
STATUS=0
COPYFILE_DISABLE=1 tar --no-xattrs -C "$TMP" -cf - . | rig "tar -xf - -C $DIR" || STATUS=$?

[ "$STATUS" != 0 ] ||
    rig "UAT_KEEP=${UAT_KEEP:-0} UAT_MINIFY=$MINIFY UAT_PLAYWRIGHT=$(printf %q "${UAT_PLAYWRIGHT:-}") bash $DIR/repo/Test/Playwright/rig/box.sh $RUN $INSTALL $BREAK $THEMES" < /dev/null ||
    STATUS=$?

# box.sh makes run/ first of all. Without it nothing was tested, and there is no record to bring back.
if [ "$(rig "[ -d $DIR/run ] || echo none" < /dev/null)" = none ]; then
    [ "$STATUS" != 0 ] || STATUS=2
    echo "NOT RUN: it stopped before the walkthrough started, with exit status $STATUS" >&2
    rig "rm -rf $DIR" < /dev/null || echo "~/$DIR is still on the rig" >&2
    exit "$STATUS"
fi

# The record comes back whatever the result was.
mkdir -p "$TARGET"
if ! rig "tar -C $DIR/run -cf - ." | tar -xf - -C "$TARGET" || [ ! -s "$TARGET/summary.txt" ]; then
    echo "The run folder did not come back; it is in ~/$DIR/run on the rig" >&2
    exit 2
fi
[ "${UAT_KEEP:-0}" = 1 ] || rig "rm -rf $DIR" || echo "~/$DIR is still on the rig" >&2
echo "run folder: $TARGET"
exit "$STATUS"
