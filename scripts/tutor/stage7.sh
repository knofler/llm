# shellcheck shell=bash disable=SC2034
# Stage 7. Plain names only until the test passes (names come last).
PLAIN="Pack it into a file"
FILE=crates/engine/src/weights.rs
TEST=weights
STEPS=1

IDEA="The finished model is only tables of numbers. A file needs a note up front saying
what the tables are and their shapes, then the raw numbers. 8 bytes say how long
the note is, so a reader knows where the numbers begin."

EARNED="Those numbers are the weights. This layout is very close to safetensors; GGUF is
a cousin. Using the saved model to guess is inference."

HINTS=(
  "Write pack first and print the bytes. unpack is the same walk in the same order."
  "Look up u64::to_le_bytes, f32::to_le_bytes, from_le_bytes, chunks_exact, and serde_json (adding it needs the network once)."
  "How does unpack know how many numbers belong to each table? Which part of the header tells you?"
)

step_1() {
  say "" "$IDEA"
  ask "Six numbers, 4 bytes each. How many bytes of numbers?" "24|24bytes" "6 x 4 = 24, after the length and the header."
}
