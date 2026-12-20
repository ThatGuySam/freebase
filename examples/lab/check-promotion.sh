#!/bin/sh
# Exercise the writer against a private local mirror. No network pushes.
set -eu
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
git clone -q --bare --no-local . "$dir/mirror.git"
git clone -q "$dir/mirror.git" "$dir/checkout"
script="$PWD/examples/lab/promote.sh"
cd "$dir/checkout"
GITHUB_REF_NAME=$(git branch --show-current)
export GITHUB_REF_NAME
sh "$script"
first=$(git rev-parse origin/examples/verified)
sh "$script"
test "$first" = "$(git rev-parse origin/examples/verified)"
echo fixture > fixture
git add -- fixture
sh "$script"
second=$(git rev-parse origin/examples/verified)
test "$first" != "$second"
git merge-base --is-ancestor "$first" "$second"
test "$(git rev-parse "$second^{tree}")" = "$(git write-tree)"
test "$(git rev-parse HEAD)" = "$(git rev-parse "origin/$GITHUB_REF_NAME")"
echo fixture >> .github/workflows/examples.yml
git add -- .github/workflows/examples.yml
if sh "$script"; then exit 1; fi
test "$second" = "$(git rev-parse origin/examples/verified)"
