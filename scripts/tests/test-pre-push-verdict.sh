#!/usr/bin/env bash
#
# The pre-push hook, seen to accept AND to refuse.
#
#   bash scripts/tests/test-pre-push-verdict.sh
#
# The tag path lets a release out without running anything on this machine. A mistake in it that
# accepts too much is invisible: the push succeeds, as it does when everything is right. So each reason
# to refuse has its own case here, and each kind of verdict that must pass has one too, or every refusal
# could be a hook that refuses everything.
#
# Every case runs in a throwaway repository, driven as git drives the hook: remote name and URL as
# arguments, one line per ref on stdin. Remotes are bare repositories beside it: nothing goes over the
# network. Run it on the test server.

set -u

# Started from inside a hook, git's own variables point at the real repository.
# shellcheck disable=SC2046
unset $(git rev-parse --local-env-vars)
unset RIG_VERDICT RIG_GATE_RUNS RIG_REMOTE_SECONDS GATE_DEPS_ROOT

HOOK="$(cd "$(dirname "$0")/../.." && pwd)/.githooks/pre-push"
[ -r "$HOOK" ] || { echo "no hook at $HOOK" >&2; exit 2; }
WORK="$(mktemp -d "${TMPDIR:-/tmp}/pre-push-verdict.XXXXXX")" || exit 2
trap 'rm -rf "$WORK"' EXIT

ZERO=0000000000000000000000000000000000000000
INSTRUCTION="gate both pairs, then RIG_VERDICT=<file> git push origin <tag>"
OS="VERDICT GREEN (installs 249 248)"
EE="VERDICT GREEN (installs 249c 248c)"
pass=0
fail=0
n=0

# check <label> <want-exit> <want-text> <got-exit> <output>
check() {
    if [ "$4" = "$2" ] && { [ -z "$3" ] || printf '%s' "$5" | grep -qF -- "$3"; }; then
        printf '  ok    %s\n' "$1"
        pass=$((pass + 1))
    else
        printf '  FAIL  %s\n        wanted exit %s containing [%s]\n        got exit %s: %s\n' \
            "$1" "$2" "$3" "$4" "$(printf '%s' "$5" | tr '\n' ' ' | cut -c1-300)"
        fail=$((fail + 1))
    fi
}

# An address nobody answers at. A case that must not ask the remote has it.
NO_REMOTE=git@example.invalid:x/y.git

# new_repo: makes $REPO, an empty repository with no hooks of its own, and goes no further unless git
# agrees that it is the one it would write to. $REMOTE is where its pushes go.
new_repo() {
    n=$((n + 1))
    REPO="$WORK/repo-$n"
    REMOTE="$NO_REMOTE"
    mkdir -p "$REPO" "$WORK/no-hooks"
    git -C "$REPO" init -q
    REPO="$(cd "$REPO" && pwd -P)"
    [ "$(git -C "$REPO" rev-parse --show-toplevel)" = "$REPO" ] || { echo "git does not resolve to $REPO" >&2; exit 2; }
    git -C "$REPO" config user.email gate@example.invalid
    git -C "$REPO" config user.name gate
    git -C "$REPO" config commit.gpgsign false
    git -C "$REPO" config tag.gpgsign false
    git -C "$REPO" config core.hooksPath "$WORK/no-hooks"
}

# put <file>...: adds a line to each and commits them together.
put() {
    local f
    for f in "$@"; do
        mkdir -p "$(dirname "$REPO/$f")"
        echo "line $n" >> "$REPO/$f"
    done
    git -C "$REPO" add -A
    git -C "$REPO" commit -q -m "change $*"
}

sha_of() { git -C "$REPO" rev-parse "$1"; }

# hook <stdin> [NAME=value...]: runs the hook in $REPO; sets OUT and RC.
hook() {
    local input="$1"
    shift
    OUT=$(cd "$REPO" && printf '%s\n' "$input" | env "$@" bash "$HOOK" origin "$REMOTE" 2>&1)
    RC=$?
}

# --- TAGS ---------------------------------------------------------------------------------------------

# asks_for <constraint>: the composer.json of $REPO, with the version of Order Comments it needs.
asks_for() {
    printf '{\n    "require": {\n        "bluefairy/module-order-comments": "%s"\n    }\n}\n' "$1" > "$REPO/composer.json"
}

# core_repo <folder> <folder of the module> <tag>...: Order Comments, with these releases.
core_repo() {
    local at="$1" module="$2" tag
    shift 2
    new_repo
    mkdir -p "$at" "$REPO/$module/etc"
    printf '{\n    "name": "bluefairy/module-order-comments"\n}\n' > "$REPO/$module/composer.json"
    printf '<config>\n    <module name="BlueFairy_OrderComments">\n    </module>\n</config>\n' > "$REPO/$module/etc/module.xml"
    put README.md
    for tag in "$@"; do git -C "$REPO" tag "$tag"; done
    mv "$REPO" "$at/module-order-comments"
}
# Beside the repositories of these cases, where the hook looks without being told.
core_repo "$WORK" OrderComments v1.2.1 v1.2.10 v2.0.0

# release_repo: a released version, a later commit that was gated, and a branch beside it.
release_repo() {
    new_repo
    printf 'Test/ export-ignore\n.gitattributes export-ignore\n' > "$REPO/.gitattributes"
    asks_for '^1.2.1'
    put src/a.php README.md CHANGELOG.md docs/a.md Test/t.php view/logo.png
    git -C "$REPO" tag v1.0.0
    put src/a.php
    git -C "$REPO" tag certified
    git -C "$REPO" branch side
}

# tag_head: the annotated tag the release tool makes, on HEAD; sets TAG and TREE.
tag_head() {
    git -C "$REPO" tag -a v9.9.9 -m release
    TAG="$(sha_of v9.9.9)"
    TREE="$(sha_of 'HEAD^{tree}')"
    ONE_TAG="refs/tags/v9.9.9 $TAG refs/tags/v9.9.9 $ZERO"
}

# verdict <file> <tree> <line>...: a verdict file as the release tool writes it.
verdict() {
    local file="$1" tree="$2" line
    shift 2
    {
        echo "rig-verdict 1"
        echo "tree $tree"
        echo "repo module-order-comments-hyva"
        echo "version 9.9.9"
        for line in "$@"; do echo "$line"; done
    } > "$file"
}

# refused <label> <reason> <stdin> [NAME=value...]: the hook must refuse for that reason and say what to do.
refused() {
    local label="$1" reason="$2"
    shift 2
    hook "$@"
    printf '%s' "$OUT" | grep -qF -- "$INSTRUCTION" || OUT="(no instruction) ${OUT//$reason/}"
    check "$label" 1 "$reason" "$RC" "$OUT"
}

accepted() {
    local label="$1"
    shift
    hook "$@"
    check "$label" 0 "recorded verdict accepted for tree $TREE" "$RC" "$OUT"
}

release_repo
tag_head
V="$WORK/verdict"
GOOD="$WORK/good"
verdict "$GOOD" "$TREE" "verdict $OS" "run 20261226-000000-1" "verdict $EE" "run 20261226-000000-2"

echo "tags"
accepted "A1 this tree, both pairs GREEN" "$ONE_TAG" RIG_VERDICT="$GOOD"
refused "A2 no verdict" "RIG_VERDICT is not set" "$ONE_TAG"
refused "A3 a verdict file that is not there" "cannot be read" "$ONE_TAG" RIG_VERDICT="$WORK/nope"

verdict "$V" "$(sha_of 'v1.0.0^{tree}')" "verdict $OS" "verdict $EE"
refused "A4 a verdict for another tree" "does not vouch for what is being pushed" "$ONE_TAG" RIG_VERDICT="$V"

verdict "$V" "$TREE" "verdict $OS"
refused "A5 the Open Source pair only" "no GREEN pair (installs 249c 248c)" "$ONE_TAG" RIG_VERDICT="$V"
verdict "$V" "$TREE" "verdict $EE"
refused "A6 the Commerce pair only" "no GREEN pair (installs 249 248)" "$ONE_TAG" RIG_VERDICT="$V"
verdict "$V" "$TREE"
refused "A7 the right tree and no pair" "no GREEN pair" "$ONE_TAG" RIG_VERDICT="$V"

verdict "$V" "$TREE" "verdict $OS" "verdict $EE" "verdict VERDICT RED (installs 249c 248c)"
refused "A8 a RED line beside two GREEN ones" "1 line(s) that are not GREEN" "$ONE_TAG" RIG_VERDICT="$V"

refused "A9 two tags in one push" "2 tags are being pushed" "$ONE_TAG
refs/tags/v9.9.8 $TAG refs/tags/v9.9.8 $ZERO" RIG_VERDICT="$GOOD"
refused "A10 a tag that is not a version" "is not a version" \
    "refs/tags/latest $TAG refs/tags/latest $ZERO" RIG_VERDICT="$GOOD"
refused "A11 a local Magento and GATE_LOCAL replace no verdict" "RIG_VERDICT is not set" "$ONE_TAG" \
    GATE_LOCAL=1 MAGENTO_ROOT=/var/www/m249
refused "A12 HEAD:refs/tags/v9.9.9 is a tag, not a branch" "RIG_VERDICT is not set" \
    "HEAD $(sha_of HEAD) refs/tags/v9.9.9 $ZERO"

verdict "$V" "$TREE" "tree $(sha_of 'v1.0.0^{tree}')" "verdict $OS" "verdict $EE"
refused "A13 a verdict that names a second tree" "names 2 trees" "$ONE_TAG" RIG_VERDICT="$V"
verdict "$V" "$TREE" "verdict VERDICT GREEN (installs 249 248; removed hyva-themes/*)" "verdict $EE"
refused "A14 a pair gated with packages removed" "no GREEN pair (installs 249 248)" "$ONE_TAG" RIG_VERDICT="$V"

verdict "$V" "$TREE" "verdict VERDICT GREEN (installs 249 248; 1 cases with 0 assertions)" "verdict $EE"
accepted "A15 a GREEN pair that counts cases with 0 assertions" "$ONE_TAG" RIG_VERDICT="$V"

mkdir -p "$WORK/record"
SKIPPED="VERDICT GREEN (installs 249c 248c; 2 skipped allow-listed)"
verdict "$V" "$TREE" "verdict $OS" "verdict $SKIPPED" "release-record $WORK/record"
echo "info release repo x" > "$WORK/record/summary"
refused "A16 skipped tests with no approval on record" "holds no approval" "$ONE_TAG" RIG_VERDICT="$V"
echo "info release skips-approved Jennifer 2026-12-26: 9.9.9 may skip the two" >> "$WORK/record/summary"
accepted "A17 skipped tests with her approval on record" "$ONE_TAG" RIG_VERDICT="$V"

refused "A18 a tag on something that has no tree" "the tree of the tag cannot be read" \
    "refs/tags/v9.9.9 $(sha_of HEAD:src/a.php) refs/tags/v9.9.9 $ZERO" RIG_VERDICT="$GOOD"

SPACED="main@{1 day ago} $TAG refs/tags/v9.9.9 $ZERO"
refused "A19 a source with spaces, no verdict" "RIG_VERDICT is not set" "$SPACED"
refused "A20 a source that is the text of a commit message, no verdict" "RIG_VERDICT is not set" \
    ":/change src/a.php $TAG refs/tags/v9.9.9 $ZERO"
accepted "A21 a source with spaces, both pairs GREEN" "$SPACED" RIG_VERDICT="$GOOD"
UNREADABLE="this hook cannot read what git says is being pushed"
hook "refs/tags/v9.9.9 ${TAG%????} refs/tags/v9.9.9 $ZERO" RIG_VERDICT="$GOOD"
check "A22 a tag line without a full object name" 1 "$UNREADABLE" "$RC" "$OUT"
refused "A23 a verdict for another version" "the verdict is for version 9.9.9, but the tag is v9.9.8" \
    "refs/tags/v9.9.9 $TAG refs/tags/v9.9.8 $ZERO" RIG_VERDICT="$GOOD"
refused "A24 a published tag that would move" "v9.9.9 is on the remote already" \
    "refs/tags/v9.9.9 $TAG refs/tags/v9.9.9 $(sha_of v1.0.0)" RIG_VERDICT="$GOOD"
verdict "$V" "$(sha_of 'v1.0.0^{tree}')" "verdict $OS" "verdict $EE"
git -C "$REPO" replace HEAD v1.0.0
refused "A25 a commit that git replace gives a gated tree" "does not vouch for what is being pushed" "$ONE_TAG" RIG_VERDICT="$V"
refused "A26 a version without the v" "9.9.9 is not a version with a v before it" \
    "refs/tags/v9.9.9 $TAG refs/tags/9.9.9 $ZERO" RIG_VERDICT="$GOOD"

# --- THE MODULE THIS ONE EXTENDS ------------------------------------------------------------------------

echo "the release of Order Comments"
release_repo; tag_head; verdict "$V" "$TREE" "verdict $OS" "verdict $EE"
accepted "C1 git's own variables name this repository" "$ONE_TAG" RIG_VERDICT="$V" GIT_DIR="$REPO/.git"
git -C "$REPO" worktree add -q --detach "$WORK/elsewhere/tag"; MAIN="$REPO"; REPO="$WORK/elsewhere/tag"
accepted "C2 a tag pushed from a linked worktree in another folder" "$ONE_TAG" RIG_VERDICT="$V"
REPO="$MAIN"
refused "C3 no checkout of it" "no release tag v1.* in $WORK/nowhere/module-order-comments" "$ONE_TAG" RIG_VERDICT="$V" \
    GATE_DEPS_ROOT="$WORK/nowhere"
core_repo "$WORK/next" OrderComments v2.0.0; REPO="$MAIN"
refused "C4 only another major version" "no release tag v1.* in" "$ONE_TAG" RIG_VERDICT="$V" GATE_DEPS_ROOT="$WORK/next"
core_repo "$WORK/old" OrderComments v1.1.9 v1.2.0; REPO="$MAIN"
refused "C5 only older releases" "the newest release in $WORK/old/module-order-comments is v1.2.0" "$ONE_TAG" \
    RIG_VERDICT="$V" GATE_DEPS_ROOT="$WORK/old"
core_repo "$WORK/root" . v1.2.1; REPO="$MAIN"
refused "C6 the module is not in the folder OrderComments" "has no module BlueFairy_OrderComments in its folder" "$ONE_TAG" \
    RIG_VERDICT="$V" GATE_DEPS_ROOT="$WORK/root"
release_repo; asks_for '>=1.0'; put README.md; tag_head; verdict "$V" "$TREE" "verdict $OS" "verdict $EE"
refused "C7 a constraint this check cannot read" 'asks for bluefairy/module-order-comments ">=1.0"' "$ONE_TAG" RIG_VERDICT="$V"

# --- DOCUMENTATION-ONLY RELEASES ----------------------------------------------------------------------

RUNS="$WORK/runs"
RUN_OS=20261226-000000-1
RUN_EE=20261226-000000-2

# record <run> <gated-commit> <lint> <last-line>: a gate run's record, as the gate writes it.
record() {
    mkdir -p "$RUNS/$1"
    printf 'info tree module-x HEAD %s dirty=0 manifest x\ninfo lint mode: %s\n%s\n' "$2" "$3" "$4" > "$RUNS/$1/summary"
}

# since_tag [<base>]: tags HEAD, with the claim that only documentation changed since the last release.
since_tag() {
    tag_head
    verdict "$V" "$TREE" "docs-only 1" "docs-only-base ${1:-v1.0.0}" "verdict VERDICT GREEN (docs-only)"
}

# since_gated [<base>]: tags HEAD, with the claim that what ships is as it was in the gated commit.
since_gated() {
    local base
    base="$(sha_of "${1:-certified}")"
    tag_head
    verdict "$V" "$TREE" "docs-only 1" "docs-only-base $base" "docs-only-scope shipped" \
        "docs-only-runs $RUN_OS $RUN_EE" "verdict VERDICT GREEN (docs-only)"
    record $RUN_OS "$base" block "$OS"
    record $RUN_EE "$base" block "$EE"
}

# publish <refspec>...: pushes to $REMOTE, a bare repository that is made the first time.
publish() {
    if [ "$REMOTE" = "$NO_REMOTE" ]; then
        REMOTE="$WORK/remote-$n.git"
        git init -q --bare "$REMOTE"
    fi
    git -C "$REPO" push -q --force "$REMOTE" "$@" || { echo "could not publish $* to $REMOTE" >&2; exit 2; }
}

# docs_repo: as release_repo, but with nothing after the release, so v1.0.0 is a base for documentation. The
# remote has the release.
docs_repo() {
    release_repo
    git -C "$REPO" reset -q --hard v1.0.0
    publish v1.0.0
}

NOT_DOCS="files other than documentation changed"

echo "documentation-only, since the last release"
docs_repo; put CHANGELOG.md README.md LICENSE.txt docs/guide.pdf docs/images/page.png; since_tag
accepted "D1 only documentation changed" "$ONE_TAG" RIG_VERDICT="$V"
docs_repo; put README.md src/a.php; since_tag
refused "D2 a class changed too" "$NOT_DOCS since v1.0.0: src/a.php" "$ONE_TAG" RIG_VERDICT="$V"
docs_repo; put Model/Docs/X.php docs/X.php; since_tag
refused "D3 a class in a folder called docs" "$NOT_DOCS since v1.0.0: Model/Docs/X.php docs/X.php" "$ONE_TAG" RIG_VERDICT="$V"
docs_repo; put view/logo.png; since_tag
refused "D4 a picture that is part of a page" "$NOT_DOCS since v1.0.0: view/logo.png" "$ONE_TAG" RIG_VERDICT="$V"
docs_repo; git -C "$REPO" mv src/a.php docs/a.txt; git -C "$REPO" commit -q -m move; since_tag
refused "D5 a class moved into docs/" "$NOT_DOCS since v1.0.0: src/a.php" "$ONE_TAG" RIG_VERDICT="$V"
docs_repo; since_tag
refused "D6 nothing changed since the release" "nothing changed since v1.0.0" "$ONE_TAG" RIG_VERDICT="$V"
release_repo; publish v1.0.0 certified; put README.md; since_tag certified
refused "D7 a base that is no release" "certified is not a release tag" "$ONE_TAG" RIG_VERDICT="$V"
docs_repo; put README.md; since_tag v0.0.1
refused "D8 a base that is not there" "its base v0.0.1 cannot be read" "$ONE_TAG" RIG_VERDICT="$V"
docs_repo; put README.md; since_tag; verdict "$V" "$TREE" "docs-only 1" "verdict VERDICT GREEN (docs-only)"
refused "D9 no base" "it names no base" "$ONE_TAG" RIG_VERDICT="$V"
docs_repo; put README.md; since_tag; echo "docs-only-scope everything" >> "$V"
refused "D10 an unknown scope" "unknown scope, everything" "$ONE_TAG" RIG_VERDICT="$V"

NO_LIST="its base v1.0.0 cannot be checked: origin gave no list of its tags within"
docs_repo; put README.md; since_tag; git -C "$REMOTE" update-ref -d refs/tags/v1.0.0
refused "D23 a release tag that is only here" "its base v1.0.0 is not a release tag on origin" "$ONE_TAG" RIG_VERDICT="$V"
docs_repo; put README.md; since_tag; publish 'certified^{commit}:refs/tags/v1.0.0'
refused "D24 the remote has that tag at another commit" "its base v1.0.0 is not a release tag on origin" "$ONE_TAG" \
    RIG_VERDICT="$V"
docs_repo; git -C "$REPO" tag -f -a v1.0.0 -m release 'v1.0.0^{commit}' >/dev/null; publish v1.0.0; put README.md; since_tag
accepted "D25 the release tag on the remote is an annotated one" "$ONE_TAG" RIG_VERDICT="$V"
# In the place of ssh: says nothing, and ends when git does.
printf '#!/bin/sh\nexec cat >/dev/null\n' > "$WORK/silent-ssh"
docs_repo; put README.md; since_tag; REMOTE="$NO_REMOTE"
refused "D26 a remote that does not answer" "$NO_LIST 1 seconds" "$ONE_TAG" RIG_VERDICT="$V" RIG_REMOTE_SECONDS=1 \
    GIT_SSH_VARIANT=ssh GIT_SSH_COMMAND="sh $WORK/silent-ssh"
docs_repo; put README.md; since_tag; REMOTE="$WORK/nowhere.git"
refused "D27 a remote that is not there" "$NO_LIST 20 seconds" "$ONE_TAG" RIG_VERDICT="$V" RIG_REMOTE_SECONDS=0
# Every program the hook needs, but not perl.
mkdir -p "$WORK/no-perl"
for tool in awk bash comm git grep head sed sort tail tar tr; do ln -s "$(command -v "$tool")" "$WORK/no-perl/$tool"; done
docs_repo; put README.md; since_tag
refused "D28 perl is not installed" "its base v1.0.0 cannot be checked: perl is not installed" "$ONE_TAG" RIG_VERDICT="$V" \
    PATH="$WORK/no-perl"
docs_repo; put README.md; since_tag; REMOTE=""
refused "D29 git names no remote" "its base v1.0.0 cannot be checked: git named no remote" "$ONE_TAG" RIG_VERDICT="$V"

echo "documentation-only, since a gated commit"
release_repo; put README.md Test/t.php; since_gated
accepted "D11 documentation and a test changed" "$ONE_TAG" RIG_VERDICT="$V" RIG_GATE_RUNS="$RUNS"
release_repo; since_gated
accepted "D12 the tag is on the gated commit" "$ONE_TAG" RIG_VERDICT="$V" RIG_GATE_RUNS="$RUNS"
release_repo; put src/a.php; since_gated
refused "D13 a class that ships changed" "$NOT_DOCS" "$ONE_TAG" RIG_VERDICT="$V" RIG_GATE_RUNS="$RUNS"
release_repo; echo "docs/ export-ignore" >> "$REPO/.gitattributes"; git -C "$REPO" commit -qam attributes; since_gated
refused "D14 what ships is decided anew" ": .gitattributes" "$ONE_TAG" RIG_VERDICT="$V" RIG_GATE_RUNS="$RUNS"
release_repo; git -C "$REPO" checkout -q side; put docs/side.md; git -C "$REPO" checkout -q -; put README.md; since_gated side
refused "D15 a gated commit that is not in the tag's history" "is not an ancestor of the tag" "$ONE_TAG" \
    RIG_VERDICT="$V" RIG_GATE_RUNS="$RUNS"
release_repo; echo "* export-ignore" > "$REPO/.gitattributes"; git -C "$REPO" commit -qam empty; since_gated HEAD
refused "D16 a tag that ships no files" "the tag ships no files" "$ONE_TAG" RIG_VERDICT="$V" RIG_GATE_RUNS="$RUNS"

release_repo; put README.md; since_gated
GATED="$(sha_of certified)"
refused "D17 the run records are not handed over" "RIG_GATE_RUNS is not set" "$ONE_TAG" RIG_VERDICT="$V"
rm -rf "${RUNS:?}/$RUN_EE"
refused "D18 a run without a record" "no record for run $RUN_EE" "$ONE_TAG" RIG_VERDICT="$V" RIG_GATE_RUNS="$RUNS"
record $RUN_EE "$GATED" block "VERDICT RED (installs 249c 248c)"
refused "D19 the Commerce run was RED" "is not GREEN on 249c 248c" "$ONE_TAG" RIG_VERDICT="$V" RIG_GATE_RUNS="$RUNS"
record $RUN_EE "$GATED" advisory "$EE"
refused "D20 a run whose lint only advised" "did not block on lint" "$ONE_TAG" RIG_VERDICT="$V" RIG_GATE_RUNS="$RUNS"
record $RUN_EE "$(sha_of v1.0.0)" block "$EE"
refused "D21 a run that gated another commit" "did not gate $GATED clean" "$ONE_TAG" RIG_VERDICT="$V" RIG_GATE_RUNS="$RUNS"
record $RUN_EE "$GATED" block "$SKIPPED"
refused "D22 a run that skipped tests, not approved" "no approval is on record" "$ONE_TAG" RIG_VERDICT="$V" RIG_GATE_RUNS="$RUNS"
CLAIM=("docs-only 1" "docs-only-base $GATED" "docs-only-scope shipped" "verdict VERDICT GREEN (docs-only)")
verdict "$V" "$TREE" "${CLAIM[@]}"
refused "D30 no gate runs are named" "the verdict names no two runs" "$ONE_TAG" RIG_VERDICT="$V" RIG_GATE_RUNS="$RUNS"
verdict "$V" "$TREE" "${CLAIM[@]}" "docs-only-runs ../$RUN_OS $RUN_EE"
refused "D31 a run name that is a path" "run name ../$RUN_OS is not a run" "$ONE_TAG" RIG_VERDICT="$V" RIG_GATE_RUNS="$RUNS"

# hide_class: rules of this clone alone, which keep a class out of every archive made here.
hide_class() {
    mkdir -p "$REPO/.git/info"
    echo "src/a.php export-ignore" > "$REPO/.git/info/attributes"
}
HIDDEN="info/attributes has rules of this clone alone"
release_repo; put src/a.php; since_gated; hide_class
refused "D32 rules of this clone hide a class that changed" "$HIDDEN" "$ONE_TAG" RIG_VERDICT="$V" RIG_GATE_RUNS="$RUNS"
git -C "$REPO" worktree add -q --detach "$WORK/linked"; REPO="$WORK/linked"
refused "D33 the same from a linked worktree" "$HIDDEN" "$ONE_TAG" RIG_VERDICT="$V" RIG_GATE_RUNS="$RUNS"
echo "src/a.php export-ignore" > "$WORK/own-attributes"
release_repo; put src/a.php; since_gated; git -C "$REPO" config core.attributesFile "$WORK/own-attributes"
refused "D34 a person's own rules hide a class that changed" "$NOT_DOCS" "$ONE_TAG" RIG_VERDICT="$V" RIG_GATE_RUNS="$RUNS"

# --- BRANCHES -----------------------------------------------------------------------------------------

CHANGELOG="CHANGELOG.md has not been updated"

echo "branches"
new_repo; put src/a.php; put CHANGELOG.md; put src/b.php
hook "refs/heads/main $(sha_of HEAD) refs/heads/main $ZERO"
check "B1 a new branch, the changelog in the middle one of three commits" 0 "" "$RC" "$OUT"
new_repo; put src/a.php; put docs/CHANGELOG.md; put src/b.php
hook "refs/heads/main $(sha_of HEAD) refs/heads/main $ZERO"
check "B2 a new branch, only another file of that name" 1 "$CHANGELOG" "$RC" "$OUT"

new_repo; put CHANGELOG.md; OLD="$(sha_of HEAD)"; put src/a.php
hook "refs/heads/main $(sha_of HEAD) refs/heads/main $OLD"
check "B3 more commits on a branch, no changelog in them" 1 "$CHANGELOG" "$RC" "$OUT"
put CHANGELOG.md
hook "refs/heads/main $(sha_of HEAD) refs/heads/main $OLD"
check "B4 the same with the changelog" 0 "" "$RC" "$OUT"

git -C "$REPO" update-ref refs/remotes/origin/main HEAD
hook "refs/heads/next $(sha_of HEAD) refs/heads/next $ZERO"
check "B5 a new branch of commits the remote has" 0 "" "$RC" "$OUT"
put src/b.php
hook "refs/heads/next $(sha_of HEAD) refs/heads/next $ZERO"
check "B6 the same with one new commit" 1 "$CHANGELOG" "$RC" "$OUT"
hook "refs/heads/next $(sha_of HEAD) refs/heads/next 1111111111111111111111111111111111111111"
check "B7 the remote is at a commit this clone does not have" 1 "$CHANGELOG" "$RC" "$OUT"
hook "(delete) $ZERO refs/tags/v1.0.0 $OLD"
check "B8 a tag that is deleted is no release" 0 "" "$RC" "$OUT"

new_repo; put src/a.php
hook "main@{1 day ago} $(sha_of HEAD) refs/heads/main $ZERO"
check "B9 a source with spaces, no changelog" 1 "$CHANGELOG" "$RC" "$OUT"
hook ":/change src/a.php $(sha_of HEAD) refs/heads/main $ZERO"
check "B10 a source that is the text of a commit message, no changelog" 1 "$CHANGELOG" "$RC" "$OUT"
hook "refs/heads/main not-an-object refs/heads/main $ZERO"
check "B11 a branch line without a full object name" 1 "$UNREADABLE" "$RC" "$OUT"

# merge_repo: the remote has a commit and a branch beside it that changed the changelog. HEAD is on that
# commit, one new commit further.
merge_repo() {
    new_repo; put src/a.php; git -C "$REPO" branch beside
    git -C "$REPO" checkout -q beside; put CHANGELOG.md
    git -C "$REPO" update-ref refs/remotes/origin/beside HEAD
    git -C "$REPO" checkout -q -; put src/b.php
}
merge_repo; git -C "$REPO" merge -q --no-ff --no-commit beside >/dev/null; put CHANGELOG.md
hook "refs/heads/next $(sha_of HEAD) refs/heads/next $ZERO"
check "B12 a new branch, the changelog changed in the merge itself" 0 "" "$RC" "$OUT"
merge_repo; git -C "$REPO" merge -q --no-ff --no-edit beside
hook "refs/heads/next $(sha_of HEAD) refs/heads/next $ZERO"
check "B13 a merge that only brought in a changelog the remote has" 1 "$CHANGELOG" "$RC" "$OUT"
merge_repo; git -C "$REPO" update-ref refs/remotes/origin/main HEAD; git -C "$REPO" merge -q --no-ff --no-edit beside
hook "refs/heads/next $(sha_of HEAD) refs/heads/next $ZERO"
check "B14 a clean merge of two branches the remote has" 0 "" "$RC" "$OUT"

# known_repo: the remote has main, with a changelog. $OLD is that commit.
known_repo() {
    new_repo; put src/a.php CHANGELOG.md; OLD="$(sha_of HEAD)"
    git -C "$REPO" update-ref refs/remotes/origin/main HEAD
}
known_repo; git -C "$REPO" checkout -q -b logged; put src/b.php CHANGELOG.md
git -C "$REPO" checkout -q -b silent "$OLD"; put src/c.php
LOGGED="refs/heads/logged $(sha_of logged) refs/heads/logged $ZERO"
SILENT="refs/heads/silent $(sha_of silent) refs/heads/silent $ZERO"
hook "$LOGGED
$SILENT"
check "B15 two branches, and only the first has an entry" 1 "no entry: silent" "$RC" "$OUT"
hook "$SILENT
$LOGGED"
check "B16 two branches, and only the second has an entry" 1 "no entry: silent" "$RC" "$OUT"

known_repo; put src/b.php; put CHANGELOG.md; git -C "$REPO" revert --no-edit HEAD >/dev/null
hook "refs/heads/next $(sha_of HEAD) refs/heads/next $ZERO"
check "B17 a new branch, the entry was taken out again" 1 "$CHANGELOG" "$RC" "$OUT"
hook "refs/heads/main $(sha_of HEAD) refs/heads/main $OLD"
check "B18 more commits on a branch, the entry was taken out again" 1 "$CHANGELOG" "$RC" "$OUT"
known_repo; put src/b.php; git -C "$REPO" revert --no-edit HEAD >/dev/null
hook "refs/heads/main $(sha_of HEAD) refs/heads/main $OLD"
check "B19 a commit and its revert are two commits without an entry" 1 "$CHANGELOG" "$RC" "$OUT"
known_repo; git -C "$REPO" rm -q CHANGELOG.md; git -C "$REPO" commit -q -m gone
hook "refs/heads/main $(sha_of HEAD) refs/heads/main $OLD"
check "B20 a changelog that is gone" 1 "$CHANGELOG" "$RC" "$OUT"

# The branch is on the remote, and so is a newer main with an entry of its own, which is merged into it.
known_repo; git -C "$REPO" checkout -q -b topic; git -C "$REPO" checkout -q -; put CHANGELOG.md
git -C "$REPO" update-ref refs/remotes/origin/main HEAD
git -C "$REPO" update-ref refs/remotes/origin/topic "$OLD"
git -C "$REPO" checkout -q topic; put src/b.php; git -C "$REPO" merge -q --no-edit refs/remotes/origin/main
hook "refs/heads/topic $(sha_of HEAD) refs/heads/topic $OLD"
check "B21 more commits on a branch, and the entry of another one merged in" 1 "$CHANGELOG" "$RC" "$OUT"

known_repo; put src/b.php CHANGELOG.md; PUSHED="$(sha_of HEAD)"
git -C "$REPO" update-ref refs/remotes/origin/next HEAD; git -C "$REPO" commit -q --amend -m again
hook "refs/heads/next $(sha_of HEAD) refs/heads/next $PUSHED"
check "B22 a commit written again, with the entry it had" 0 "" "$RC" "$OUT"
hook "refs/heads/next 2222222222222222222222222222222222222222 refs/heads/next $ZERO"
check "B23 a commit git cannot read" 1 "git could not list its new commits" "$RC" "$OUT"

echo
echo "  $pass passed, $fail failed, $((pass + fail)) cases"
[ "$fail" = 0 ]
