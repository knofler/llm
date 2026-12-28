# shellcheck shell=bash disable=SC2034
# Stage 3. Plain names only until the test passes (names come last).
PLAIN="Wrongness score and nudging"
FILE=crates/engine/src/gradient.rs
TEST=gradient
STEPS=1

IDEA="Each possible next letter has a dial. A row of dials becomes shares that add to 1
(a bigger dial takes a bigger share). The score is how little share the real next
letter got: 0 is perfect. The push says which way each dial makes the score worse,
so a nudge moves a small step the other way."

EARNED="The score is what engineers call the loss. The pushes are the gradient, nudging
is gradient descent, and working the pushes out is backprop."

HINTS=(
  "Start with shares: every one must be above 0, even for a negative dial. Which maths function does that? The lesson page for stage 3 shows the picture."
  "Read about f32::exp and f32::ln. Then ask what exp(1000.0) is in an f32, and what you could subtract from every dial without changing the shares."
  "For each dial's push, compare two things: the share it got, and the share it should have had if you already knew the answer."
)

step_1() {
  say "" "$IDEA"
  ask "Three dials, all equal. What share does each get? (a fraction)" "1/3|0\\.33+" "Equal dials, equal shares."
  ask "The real letter's share goes up. Does the score go up or down?" "down|goesdown|itgoesdown|lower|goeslower|decreases" "Less wrong, lower score."
}
