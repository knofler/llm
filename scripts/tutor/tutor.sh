#!/usr/bin/env bash
# The tutor behind ./learn. Runs inside the rust container.
# It teaches, runs the stage test and explains failures. It never writes engine
# code, and nothing here may contain any (README: "The engine is hand-written").
set -uo pipefail
cd "$(dirname "$0")/../.."

DIR=scripts/tutor
SAVE=.learn-progress
LOG=/tmp/learn-test.log

if [ -t 1 ]; then B=$'\e[1m'; D=$'\e[2m'; G=$'\e[32m'; Y=$'\e[33m'; N=$'\e[0m'; else B= D= G= Y= N=; fi

get() { local v; v=$(sed -n "s/^$1=//p" "$SAVE" 2>/dev/null | tail -1); echo "${v:-$2}"; }
put() { { grep -v "^$1=" "$SAVE" 2>/dev/null; echo "$1=$2"; } > "$SAVE.tmp"; mv "$SAVE.tmp" "$SAVE"; }

say() { printf '%s\n' "$@"; }
bye() { say "" "Saved. Run ./learn to carry on from here."; exit 0; }
prompt() { REPLY=; read -r -e -p "$1" REPLY || bye; case "$REPLY" in q|Q|quit|Quit|QUIT) bye ;; esac; }

# Compare answers ignoring case, spaces and punctuation between items.
norm() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | tr -d " ,\"'\`"; }

# ask "question" "accepted|other" "why"
ask() {
  local tries=0
  say "" "${B}$1${N}"
  while true; do
    prompt "> "
    if [[ "$(norm "$REPLY")" =~ ^($2)$ ]]; then say "${G}Yes.${N} $3"; return; fi
    tries=$((tries + 1))
    if [ "$tries" -ge 2 ] && [ "$(norm "$REPLY")" = show ]; then say "$3"; return; fi
    if [ "$tries" -ge 2 ]; then say "Not yet. Try again, or type ${B}show${N}."; else say "Not yet. Look again."; fi
  done
}

pause() { prompt "${D}[Enter to go on, q to stop]${N} "; }

stages() { ls "$DIR"/stage*.sh | sed 's/.*stage\([0-9]*\)\.sh/\1/' | sort -n; }

status() {
  say "" "${B}Your stages${N}"
  local n mark
  for n in $(stages); do
    # shellcheck disable=SC1090
    . "$DIR/stage$n.sh"
    mark="  "
    [ "$(get "done_$n" 0)" = 1 ] && mark="${G}✓ ${N}"
    [ "$n" = "$STAGE" ] && [ "$(get "done_$n" 0)" != 1 ] && mark="${Y}▶ ${N}"
    say "  $mark$n. $PLAIN"
  done
}

# Show the line a panic points at, plus the comment just above it.
show_at() {
  local file=${1%%:*} line=${1#*:}
  line=${line%%:*}
  [ -f "$file" ] || return 0
  awk -v n="$line" 'NR<n && /^ *\/\// {c = c $0 "\n"; next} NR<n {c=""} NR==n {printf "%s%s\n", c, $0; exit}' "$file"
}

run_test() {
  say "" "${D}Running the test…${N}"
  if cargo test -q --test "$TEST" -- --include-ignored >"$LOG" 2>&1; then return 0; fi

  if grep -qE '^error(\[E[0-9]+\])?:' "$LOG" && ! grep -q 'panicked at' "$LOG"; then
    say "${Y}Rust could not build your code yet.${N} Fix the first problem only, then run again:" ""
    awk '/^error/ {p=1} p {print; if (++n >= 14 || /^$/) exit}' "$LOG"
    local code
    code=$(grep -oE '^error\[E[0-9]+\]' "$LOG" | head -1 | grep -oE 'E[0-9]+')
    [ -n "$code" ] && say "For the long explanation, type e."
    LAST_CODE=$code
    return 1
  fi

  local at
  at=$(grep -oE 'panicked at [^ ]+:[0-9]+:[0-9]+' "$LOG" | head -1 | awk '{print $3}')
  if grep -q 'not yet implemented' "$LOG"; then
    say "${Y}You still have a todo!() on the path the test takes:${N} $at"
    grep -m1 'not yet implemented' "$LOG"
  elif [[ "$at" == crates/engine/tests/* ]]; then
    say "${Y}Your code ran, but one check did not hold:${N}" ""
    show_at "$at"
    say ""
    grep -A3 -m1 -E "^assertion|panicked at" "$LOG" | grep -vE 'panicked at|RUST_BACKTRACE'
    say "" "${D}left is what your code gave; right is what the test expected (where both are shown).${N}"
  elif [ -n "$at" ]; then
    say "${Y}Your code stopped itself part way, at $at:${N}" ""
    show_at "$at"
    say ""
    grep -A2 -m1 'panicked at' "$LOG" | tail -n +2
    if grep -q 'index out of bounds' "$LOG"; then say "In plain words: you asked for a place past the end of a list."
    elif grep -q 'on a `None` value' "$LOG"; then say "In plain words: you looked something up, it was not there, and the code assumed it would be."
    elif grep -q 'overflow' "$LOG"; then say "In plain words: a whole number went below zero or grew too big."
    fi
  else
    tail -20 "$LOG"
  fi
  return 1
}

workshop() {
  say "" "${B}Now write it.${N}" "Open ${B}$FILE${N} in your editor, fill in the todo!() lines, save." \
    "The one test: $TEST (crates/engine/tests/$TEST.rs)"
  local used
  while true; do
    say "" "[t] run the test  [h] hint  [i] the idea again  [v] full test output  [e] explain the error  [q] stop"
    prompt "> "
    case "$REPLY" in
      t) if run_test; then passed; return; fi ;;
      h)
        used=$(get "hints_$STAGE" 0)
        if [ "$used" -ge "${#HINTS[@]}" ]; then
          say "No more hints. Ask your tutor in the Claude tab: paste what you have and what you expected."
          used=${#HINTS[@]}
        else
          used=$((used + 1)); put "hints_$STAGE" "$used"
        fi
        local i
        for ((i = 0; i < used; i++)); do say "" "${B}Hint $((i + 1))${N} ${HINTS[$i]}"; done ;;
      i) say "" "$IDEA" ;;
      v) if [ -f "$LOG" ]; then cat "$LOG"; else say "Run the test first."; fi ;;
      e) if [ -n "${LAST_CODE:-}" ]; then rustc --explain "$LAST_CODE" | head -60; else say "No error to explain."; fi ;;
      "") ;;
      *) say "Type t, h, i, v or q." ;;
    esac
  done
}

passed() {
  put "done_$STAGE" 1
  say "" "${G}${B}It passes. You built it.${N}" "" "$EARNED" "" \
    "Last job: delete the #[ignore = …] line in crates/engine/tests/$TEST.rs." \
    "Then ask your tutor in the Claude tab to review your code."
}

case "${1:-}" in
  reset) rm -f "$SAVE"; say "Progress cleared. Your code is untouched."; exit 0 ;;
  status) STAGE=$(get stage 1); status; exit 0 ;;
  "") STAGE=$(get stage 1)
      # Finished the saved stage? Move to the next one that exists.
      while [ "$(get "done_$STAGE" 0)" = 1 ] && [ -f "$DIR/stage$((STAGE + 1)).sh" ]; do STAGE=$((STAGE + 1)); done ;;
  *) STAGE=$1 ;;
esac

if [ ! -f "$DIR/stage$STAGE.sh" ]; then
  say "There is no stage '$STAGE' yet. Stages ready: $(stages | tr '\n' ' ')"
  exit 1
fi

put stage "$STAGE"
status
# shellcheck disable=SC1090
. "$DIR/stage$STAGE.sh"
say "" "${B}Stage $STAGE: $PLAIN${N}  ${D}(q stops at any prompt)${N}"

step=$(get "step_$STAGE" 1)
while [ "$step" -le "$STEPS" ]; do
  "step_$step"
  step=$((step + 1))
  put "step_$STAGE" "$step"
done

if [ "$(get "done_$STAGE" 0)" = 1 ]; then
  if [ -f "$DIR/stage$((STAGE + 1)).sh" ]; then
    say "" "You have finished this stage. ./learn $((STAGE + 1)) goes on, or keep tinkering here."
  else
    say "" "You have finished the last stage. Try ./learn train, or keep tinkering here."
  fi
fi
workshop
