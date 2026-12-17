#!/bin/bash
cd "$(dirname "$0")"
: > mutation-results.txt
for m in mutants/*.js; do
  name=$(basename "$m" .js)
  out=$(TIKZ_CLIENT="$PWD/$m" timeout 90 node --test helpers.test.mjs panel.test.mjs 2>&1)
  pass=$(echo "$out" | grep -E '^ℹ pass' | tail -1)
  fail=$(echo "$out" | grep -E '^ℹ fail' | tail -1)
  echo "$name :: $pass / $fail" >> mutation-results.txt
  fails=$(echo "$out" | grep -E '^✖' | sed 's/ ([0-9.]*ms)//' | sort -u | grep -v 'failing tests' | sed 's/^/    /')
  echo "$fails" >> mutation-results.txt
done
echo DONE >> mutation-results.txt
