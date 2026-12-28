# shellcheck shell=bash disable=SC2034
# Stage 2. Plain names only until the test passes (names come last).
PLAIN="What comes next: a tally and a dice roll"
FILE=crates/engine/src/bigram.rs
TEST=bigram
STEPS=6

IDEA="Count which letter came straight after which. Turn one row of counts into
shares that add up to 1. Lay the shares end to end from 0 to 1, in book order,
and a roll (a number from 0 up to, not including, 1) lands on one of them.
  new     fill in the tally
  probs   one row as shares
  sample  which number does this roll land on?"

EARNED="A pair of neighbours is what engineers call a bigram. Each share is a
probability, and rolling to pick the next one is sampling."

HINTS=(
  "Draw the tally on paper as a square: one row per 'letter before', one column
per 'letter after'. What shape of thing in Rust is a square of counts? How many
neighbouring pairs are there in a list of six?"
  "Look up slice::windows for walking neighbours, and Vec of Vec for the square.
Mind the types: counts are whole numbers, shares are f32, ids are u32 and places
in a Vec are usize."
  "For the roll, walk along the row keeping a running total of shares. Think hard
about the exact edges: what should a roll of 0.0 do when the first share is 0?"
)

step_1() {
  say "" "Text:  a b a c a b" "Count what comes straight after each letter."
  ask "Predict: how many times does b come right after a?" "2|two" "Twice. c follows a once."
}
step_2() {
  say "" "After a the row is:  a 0,  b 2,  c 1"
  ask "Turn it into shares. What share does b get? (a fraction)" "2/3|0\.67|0\.66+7?" "2 out of 3. So a 0, b 2/3, c 1/3: they add to 1."
}
step_3() {
  ask "What always comes after b in this text?" "a" "So the row after b is a 1, b 0, c 0."
}
step_4() {
  say "" "Lay the shares after a end to end, from 0 to 1:" "" \
    "   0.0 ───────── b ───────── 0.67 ── c ── 1.0" "" "(a has no width at all.)"
  ask "Predict: a roll of 0.5 lands on which letter?" "b" "0.5 is inside b's stretch."
}
step_5() {
  ask "On the same line, where does a roll of 0.9 land?" "c" "Past 0.67, so c."
}
step_6() {
  ask "Can a roll of exactly 0.0 ever pick a, whose share is 0? (yes or no)" "no|n" \
    "Never. A letter with no share must never be picked. The test checks this edge."
}
