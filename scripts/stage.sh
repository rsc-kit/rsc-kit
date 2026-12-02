#!/usr/bin/env bash
# `npm stage publish` for the package in the current directory, made safe to
# run again.
#
# Sigstore's transparency log is sometimes slow enough that npm's own retry
# meets its first attempt, and the stage fails with TLOG_CREATE_ENTRY_ERROR
# "an equivalent entry already exists" - nothing staged. That is retried here.
# And a package an earlier attempt of the run did stage answers "Cannot stage
# previously published version": done, not a failure, so re-running a failed
# job carries on from the package that failed rather than stopping at the
# first one, which is what turned v0.51.2 into v0.51.3.
set -uo pipefail

name=$(node -p 'require("./package.json").name + "@" + require("./package.json").version')

for attempt in 1 2 3; do
  out=$(npm stage publish --access public 2>&1)
  rc=$?
  printf '%s\n' "$out"

  [ $rc -eq 0 ] && exit 0

  if grep -q 'Cannot stage previously published version' <<<"$out"; then
    echo "::notice::$name is already staged, by an earlier attempt of this run."
    exit 0
  fi

  if grep -q 'TLOG_CREATE_ENTRY_ERROR' <<<"$out" && [ $attempt -lt 3 ]; then
    echo "::warning::$name: the transparency log was slow (attempt $attempt); staging again."
    continue
  fi

  exit $rc
done
