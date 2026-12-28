#!/usr/bin/env bash
#
# box.sh <run> <install> <break|-> <themes> - one walkthrough, on the test rig. walk.sh starts it.
#
# Everything is under ~/uat-order-comments-hyva/<run>: repo/ (the commit, from GitHub), package/ (its `git archive`, what a
# merchant gets), revision, shotstore/ (the rig's own scripts), and run/, the run folder that is copied back. The store is
# a throwaway copy made by host-rig-shotstore.sh; the base install is only read.
#
# Whatever happens, the server and the store of this run are gone when it ends, and nothing else is touched. UAT_KEEP=1
# keeps them for a look, and says how to remove them.
#
# Exit status: that of Playwright, or 1 when it passed but the record has a gap, or when it did not get that far. With a
# break: 0 when exactly the tests it has to fail did fail, else 1. A store that could not be removed is never a 0.
set -uo pipefail
umask 077
RUN_NAME=${1:?run} INSTALL=${2:?install} BREAK=${3:?break or -} THEMES=${4:?themes}
WORK=$HOME/uat-order-comments-hyva/$RUN_NAME
# With the cron lines of every base store paused and the queue lock held, from here to the end: beside their cron jobs a
# browser and a store take the rig to its memory limit.
[ -n "${RIG_WALK_HOLDER:-}" ] ||
    exec bash "$WORK/shotstore/host-rig-walk.sh" order-comments-hyva bash "$0" "$@"

REPO=$WORK/repo
TESTS=$REPO/Test/Playwright
RUN=$WORK/run
SHOTSTORE=$WORK/shotstore/host-rig-shotstore.sh
STORE=ochuat_$(date -u +%y%m%d_%H%M%S)
STORE_DIR=$HOME/shots/$STORE
PHP=php$(cat "$HOME/.config/bluefairy/php-m$INSTALL") || exit 1
STARTED=$(date -u +%Y-%m-%dT%H:%M:%SZ)
DOING='start' SUITE='not started' PACKAGE_TEXT='nothing yet' FINISHED=0 MADE_STORE=0
export UAT_RIG=$WORK/rig.json E2E_RUN_DIR=$RUN UAT_THEMES=$THEMES
mkdir -p "$RUN"

say() { echo "$(date -u +%H:%M:%S) $*"; }
revision() { sed -n "s/^$1=//p" "$WORK/revision"; }

write_summary() {
    {
        echo "Verdict:        $1"
        echo "Command:        $(revision command)"
        echo "Repository:     module-order-comments-hyva"
        echo "Commit:         $(revision commit)"
        echo "Git tree:       $(revision tree)"
        echo "Tested:         $PACKAGE_TEXT"
        echo "Store:          ${STORE_TEXT:-none}"
        echo "Themes:         $THEMES (one after the other in the store view \"default\"; -cached: with the full page and block caches on)"
        echo "Runner:         ${RUNNER_TEXT:-none}"
        echo "Started (UTC):  $STARTED"
        echo "Finished (UTC): $(date -u +%Y-%m-%dT%H:%M:%SZ)"
        echo "Suite status:   $SUITE (Playwright's own exit status)"
        echo "Exit status:    $2 (of this command)"
        [ -f "$WORK/totals" ] && sed 's/^/  /' "$WORK/totals"
    } > "$RUN/summary.txt"
    echo "----- summary.txt"
    cat "$RUN/summary.txt"
}

# How many databases have the name of this store's: 0 or 1, and nothing when the server does not answer.
databases() {
    sudo -n mariadb -N -e "SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name = 'shot_$STORE'" < /dev/null
}
# Stops the server, drops the database and the search indexes, and removes the folder. Then sees that they are gone.
drop_store() {
    bash "$SHOTSTORE" drop "$STORE" && [ ! -e "$STORE_DIR" ] && [ "$(databases)" = 0 ]
}

finish() {
    local status=$?
    trap - EXIT
    # Not from inside the store, which is about to go.
    cd "$WORK" || status=1
    if [ "$FINISHED" = 0 ]; then
        [ "$status" = 0 ] && status=1
        VERDICT="RED (stopped while doing: $DOING)"
        write_summary "$VERDICT" "$status"
    fi
    if [ "$MADE_STORE" = 0 ]; then
        say 'no store was made'
    elif [ "${UAT_KEEP:-0}" = 1 ]; then
        say "kept: $STORE_DIR. To remove: bash $SHOTSTORE drop $STORE"
    elif ! drop_store; then
        [ "$status" = 0 ] && status=1
        write_summary "$VERDICT; NOT REMOVED: $STORE_DIR or the database shot_$STORE" "$status"
    fi
    exit "$status"
}
trap finish EXIT
trap 'exit 130' INT TERM HUP

must() { DOING=$1; shift; say "$DOING"; "$@" || exit 1; }

# --- the package -----------------------------------------------------------------------------------------------------
package() {
    local version
    [ "$(git -C "$REPO" rev-parse HEAD)" = "$(revision commit)" ] || { echo "repo/ is not the commit"; return 1; }
    git -C "$REPO" archive --format=tar -o "$WORK/package.tar" HEAD || return 1
    mkdir "$WORK/package" && tar -xf "$WORK/package.tar" -C "$WORK/package" || return 1
    [ ! -e "$WORK/package/Test" ] || { echo "the package has a Test directory"; return 1; }
    PACKAGE_TEXT="git archive of the commit, SHA-256 $(sha256sum < "$WORK/package.tar" | cut -d' ' -f1)"
    [ "$BREAK" = - ] || break_it || return 1
    # composer.json names no version, and Composer reads that of a directory from its Git tag.
    version=$(sed -n 's/^## \[\{0,1\}\([0-9][0-9.]*\).*/\1/p' "$WORK/package/CHANGELOG.md" | head -n 1)
    [ -n "$version" ] || { echo "no version in CHANGELOG.md"; return 1; }
    (
        cd "$WORK/package" && git init -q && git add -A -f &&
            git -c user.name=walkthrough -c user.email=walkthrough@example.com -c commit.gpgsign=false \
                commit -q -m 'The package under test' &&
            git tag "$version" && git checkout -q --detach
    )
}
# The templates as they were before they were written for a strict policy.
OLD_TEMPLATES=c2eeb739acb4a44c79bbcf67189658ed972df019
break_it() {
    local name file
    cp -R "$WORK/package/view" "$WORK/before" || return 1
    for name in cart checkout; do
        file=view/frontend/templates/$name/order-comment.phtml
        case $BREAK in
            old-templates) git -C "$REPO" show "$OLD_TEMPLATES:$file" > "$WORK/package/$file" || return 1 ;;
            unregistered) sed -i '/registerInlineScript/d' "$WORK/package/$file" || return 1 ;;
            *) echo "unknown break $BREAK"; return 1 ;;
        esac
        if diff -q "$WORK/before/${file#view/}" "$WORK/package/$file"; then
            echo "the break $BREAK changed nothing in $file"
            return 1
        fi
    done
    PACKAGE_TEXT="$PACKAGE_TEXT, BROKEN ON PURPOSE ($BREAK)"
}
must 'unpack the package' package

# --- Playwright and its browser ----------------------------------------------------------------------------------------
# First, before a store is copied for nothing: the first installed Playwright that can show a page.
browser() {
    local folder browsers found places
    places=$(find "$HOME" /opt /root /ms-playwright -maxdepth 4 -type d -name ms-playwright 2> /dev/null)
    while read -r folder; do
        [ -f "$folder/cli.js" ] && [ -f "$folder/test.js" ] || continue
        # The place the rig's own settings lead to ("-"), then every other one.
        for browsers in - $places; do
            found=$(
                [ "$browsers" = - ] || export PLAYWRIGHT_BROWSERS_PATH=$browsers
                timeout 60 node "$TESTS/rig/browser-check.js" "$folder" < /dev/null 2>> "$WORK/browser.log"
            ) || continue
            [ "$browsers" = - ] || export PLAYWRIGHT_BROWSERS_PATH=$browsers
            PLAYWRIGHT=$(realpath "$folder")
            # The specs ask for @playwright/test, which is another name for playwright/test.
            mkdir -p "$TESTS/node_modules/@playwright/test" || return 1
            echo "module.exports = require('$PLAYWRIGHT/test');" > "$TESTS/node_modules/@playwright/test/index.js"
            RUNNER_TEXT="$found, node $(node --version), $PLAYWRIGHT"
            say "$RUNNER_TEXT"
            return 0
        done
    done < <(
        [ -z "${UAT_PLAYWRIGHT:-}" ] || echo "$UAT_PLAYWRIGHT"
        find "$HOME" /opt /usr/lib /usr/local/lib -maxdepth 6 -path "$HOME/uat-*" -prune -o \
            -type d -path '*/node_modules/playwright' -print 2> /dev/null
    )
    echo 'No installed Playwright can show a page. Set UAT_PLAYWRIGHT to a node_modules/playwright folder on the rig.'
    [ ! -s "$WORK/browser.log" ] || tail -n 40 "$WORK/browser.log"
    return 1
}
must 'find Playwright and its browser' browser

# --- the store -------------------------------------------------------------------------------------------------------
make_store() {
    if [ -e "$STORE_DIR" ] || [ "$(databases)" != 0 ]; then
        echo "$STORE_DIR or the database shot_$STORE is there already, or the database server does not answer"
        return 1
    fi
    # From here on they are this run's own, also when the copy stops halfway.
    MADE_STORE=1
    bash "$SHOTSTORE" make "$INSTALL" "$STORE" --module "$WORK/package" --module "$TESTS/rig/stand-in"
}
must "copy install $INSTALL to the store $STORE" make_store

prepare() {
    local made
    diff -r -x .git "$WORK/package" "$STORE_DIR/www/vendor/bluefairy/module-order-comments-hyva" ||
        { echo "the store does not have the package"; return 1; }
    printf '{"root": "%s"}\n' "$STORE_DIR/www" > "$UAT_RIG"
    made=$("$PHP" -d memory_limit=2G -d display_errors=stderr "$TESTS/rig/store.php" "$UAT_RIG" prepare < /dev/null) || return 1
    MADE=$(tail -n 1 <<< "$made") python3 - "$UAT_RIG" "$PHP" "$(cat "$STORE_DIR/port")" <<'PY' || return 1
import json, os, sys
target, php, port = sys.argv[1:]
rig = json.load(open(target))
rig.update(json.loads(os.environ["MADE"]), php=php, base="http://127.0.0.1:" + port)
json.dump(rig, open(target, "w"), indent=1)
PY
    cd "$STORE_DIR/www" || return 1
    STORE_TEXT="copy of m$INSTALL, $(python3 -c 'import json,sys; r=json.load(open(sys.argv[1])); print("Magento", r["version"], r["edition"], "with", ", ".join(r["with"]))' "$UAT_RIG"), PHP $("$PHP" -r 'echo PHP_VERSION;')"
}
must 'prepare the store' prepare

# The port follows from the name of the store, so another server can have it. Then the walkthrough would be of that one.
serve() {
    local n port mark
    port=$(cat "$STORE_DIR/port") || return 1
    python3 - "$port" <<'PY' || { echo "port $port is not free"; return 1; }
import socket, sys
probe = socket.socket()
probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
probe.bind(("127.0.0.1", int(sys.argv[1])))
PY
    # Only this store has this file. Magento's router for PHP's own server sends files from pub/opt as they are.
    mark=$STORE-$(od -An -N 16 -tx1 /dev/urandom | tr -d ' \n')
    mkdir -p "$STORE_DIR/www/pub/opt" && echo "$mark" > "$STORE_DIR/www/pub/opt/$STORE.txt" || return 1
    PHP_CLI_SERVER_WORKERS=4 bash "$SHOTSTORE" serve "$STORE" || return 1
    for n in 1 2 3 4 5 6; do
        if [ "$(curl -sf --max-time 30 "http://127.0.0.1:$port/opt/$STORE.txt")" = "$mark" ]; then
            curl -sf -o /dev/null --max-time 180 "http://127.0.0.1:$port/checkout/cart/" && return 0
        else
            echo "what answers on port $port is not the store $STORE"
        fi
        sleep 5
    done
    tail -n 20 "$STORE_DIR/server.log"
    return 1
}
must 'serve the store' serve

# --- the walkthrough -------------------------------------------------------------------------------------------------
DOING='run the walkthrough'
say "$DOING (log.txt)"
cd "$TESTS" || exit 1
node "$PLAYWRIGHT/cli.js" test > "$RUN/log.txt" 2>&1
SUITE=$?
cat "$RUN/log.txt"

DOING='write the run folder'
node "$TESTS/rig/run-folder.js" "$RUN" > "$WORK/totals" 2>&1
RECORD=$?
rm -rf "$RUN/test-results"
# What each break has to do, and nothing else. In both, the last test of a Hyvä theme passes: it tests the watching itself.
#   old-templates  in the strict store no field is on the page; in the permissive one every page has errors
#   unregistered   in the strict store the script of the fields never starts; the permissive one is as it should be
caught() {
    local permissive reason strict
    case $BREAK in
        old-templates) permissive='passed=1 failed=15' reason='the comment fields are on the page' ;;
        unregistered) permissive='passed=16 failed=0' reason='the script of the comment fields has started' ;;
    esac
    strict=$(grep '^not_passed=hyva-strict: ' "$WORK/totals")
    [ "$SUITE" = 1 ] && [ "$RECORD" = 0 ] &&
        grep -qx 'hyva-strict: passed=1 failed=15 skipped=0 of total=16' "$WORK/totals" &&
        grep -qx "hyva-permissive: $permissive skipped=0 of total=16" "$WORK/totals" &&
        [ "$(grep -c "$reason" <<< "$strict")" = 15 ] && ! grep -q '^not_passed=[a-z-]*: watching ' "$WORK/totals"
}
if [ "$BREAK" = - ]; then
    STATUS=$SUITE
    [ "$STATUS" = 0 ] && [ "$RECORD" != 0 ] && STATUS=1
    if [ "$STATUS" = 0 ]; then VERDICT=GREEN; else VERDICT=RED; fi
elif caught; then
    STATUS=0 VERDICT="BREAK CAUGHT ($BREAK): exactly the tests failed that have to (README.md)"
else
    STATUS=1 VERDICT="BREAK NOT PROVEN ($BREAK): not exactly the tests failed that have to (README.md)"
fi
FINISHED=1
write_summary "$VERDICT" "$STATUS"
exit "$STATUS"
