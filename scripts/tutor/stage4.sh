# shellcheck shell=bash disable=SC2034
# Stage 4. Plain names only until the test passes (names come last).
PLAIN="The letter map"
FILE=crates/engine/src/embedding.rs
TEST=embedding
STEPS=1

IDEA="Every letter gets a spot: a short list of numbers. Letters that behave alike can
end up close together. To guess the next letter, put the spots of the last few
letters side by side and feed them through a layer of dials, then squash each
result with tanh so it stays between -1 and 1."

EARNED="Your thinking layer is a small matrix multiply. ./learn gpu shows one on the GPU.
A letter's spot is what engineers call an embedding. A layer of dials with a
squash, stacked, is an MLP. Learning from a handful of examples at a time is a batch."

HINTS=(
  "'side by side' means one long list, not a list of lists. A spot nudge is the stage 3 nudge on a different set of numbers."
  "Look up Vec::extend_from_slice, Iterator::flat_map, and f32::tanh."
  "For think: read the doc comment on the function and work out output 0 of the test on paper before typing anything."
)

step_1() {
  say "" "$IDEA"
  ask "Spots: letter0=(1,2), letter1=(3,4), letter2=(5,6). Write the side-by-side list for letters 2 then 0." "5612" "5 6 1 2: order is kept."
}
