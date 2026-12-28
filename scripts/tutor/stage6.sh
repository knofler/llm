# shellcheck shell=bash disable=SC2034
# Stage 6. Plain names only until the test passes (names come last).
PLAIN="Stack it, practise, let it write"
FILE=crates/engine/src/gpt.rs
TEST=gpt
STEPS=1

IDEA="Writing is a loop: look at the last few letters, score every possible next letter,
divide the scores by a boldness setting, turn them into shares, roll the die, add
the letter, repeat. The model can only look back as far as its window."

EARNED="The stacked model is what engineers call a GPT. The boldness setting is its
temperature. The dials are its parameters."

HINTS=(
  "The die roll is your stage 2 idea again. The new parts are the boldness setting and keeping the list the model sees short."
  "Look up slice indexing from the end and usize::saturating_sub."
  "Think about the very first letter, when you have fewer letters than the window allows."
)

step_1() {
  say "" "$IDEA"
  ask "Boldness goes down. Is the favourite picked more often or less often?" "more|moreoften" "Scores are divided by a small number, so the gaps grow."
}
