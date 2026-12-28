# shellcheck shell=bash disable=SC2034
# Stage 5. Plain names only until the test passes (names come last).
PLAIN="Who listens to whom"
FILE=crates/engine/src/attention.rs
TEST=attention
STEPS=1

IDEA="Each letter has a question, a label and a message. A letter compares its question
with the label of itself and of every letter before it, turns the scores into
shares, and blends their messages by those shares. It never looks ahead.
Scores are divided by the square root of the list length so they stay gentle."

EARNED="This is what engineers call attention. One set of question, label and message
dials is a head, and listening plus thinking makes a transformer."

HINTS=(
  "You already have 'scores into shares' from stage 3. What is left is making the scores, and deciding who is allowed to be heard."
  "Look up Iterator::zip and sum, f32::sqrt, and slices: &list[..3] is the first three items."
  "Do the test by hand first. Which scores does letter 0 have, and how long is its list of shares meant to be in the answer?"
)

step_1() {
  say "" "$IDEA"
  ask "Can the first letter listen to the second? (yes or no)" "no|n" "No. The second has not happened yet."
  ask "Letter 1 scores ln 2 for itself and 0 for letter 0. Share it gives itself? (a fraction)" "2/3|0\\.67|0\\.66+7?" "exp gives 2 and 1, so 2 out of 3."
}
