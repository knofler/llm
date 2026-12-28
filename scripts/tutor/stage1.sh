# shellcheck shell=bash disable=SC2034
# Stage 1. Plain names only until the test passes (names come last).
PLAIN="Letter-to-number book"
FILE=crates/engine/src/tokenizer.rs
TEST=tokenizer
STEPS=5

IDEA="A model can only do sums, so every letter needs a number, and you must be able
to get the letter back. Make a book: list each different letter of a text once,
and number the list from 0. Writing = look up each letter. Reading = look up
each number.
  new     build the book from a text
  encode  letters to numbers
  decode  numbers to letters"

EARNED="You have just built what engineers call a tokenizer.
The book is its vocabulary, and each number is a token."

HINTS=(
  "The book answers two questions. If the letters sit in a row and you count
places from 0, which question do you get for free? What must 'new' leave behind
in the struct so the other two can use it?"
  "Read up on str::chars, Vec, and std::collections. Some collections keep only
one of each thing; find one that also keeps them in a steady order.
https://doc.rust-lang.org/std/collections/index.html"
  "encode and decode are both: walk over the input, turn each item into one other
item, gather the results. Look up Iterator::map and Iterator::collect."
)

step_1() {
  say "" "A model can only do sums. It cannot read letters." \
    "So first, every letter gets a number." "" "Take the word:  banana"
  ask "Predict: how many DIFFERENT letters does the book need?" "3|three" "b, a and n. Each is listed once."
}
step_2() {
  say "" "Put them in alphabetical order and number them from 0:  a b n"
  ask "What number does n get?" "2|two" "a=0, b=1, n=2. Counting starts at 0."
  ask "Now write banana as numbers." "102020" "1 0 2 0 2 0. Six letters, six numbers."
}
step_3() {
  ask "Read back with the same book: what does 0 2 spell?" "an" "The book works both ways, and nothing is lost."
}
step_4() {
  say "" "Your turn with:  hello world   (the space is a letter too; it sorts first)"
  ask "How many entries are in this book?" "8|eight" "space d e h l o r w"
  ask "What number does h get?" "3|three" "space=0, d=1, e=2, h=3."
}
step_5() {
  say "" "Last one before code. Keep the letters in a numbered row:" "" \
    "   place:   0   1   2" "   letter:  a   b   n" "" \
    "Which lookup is free, just by going to a place?" \
    "  1) number to letter" "  2) letter to number"
  ask "1 or 2?" "1|one|numbertoletter" "Going to place 2 gives n at once. The other way round, you have to find it."
}
