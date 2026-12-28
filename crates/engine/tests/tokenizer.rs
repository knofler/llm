//! Stage 1 target: text → numbers → the same text.
//!
//! This test FAILS until the operator writes the tokenizer by hand. It is
//! `#[ignore]`d so CI stays green meanwhile; run it with:
//!   docker compose run --rm rust cargo test -- --ignored
//! When it passes, delete the `#[ignore]` line.

use engine::tokenizer::Tokenizer;

#[test]
#[ignore = "Stage 1: the operator writes the tokenizer by hand"]
fn round_trip() {
    let text = "hello world";
    let book = Tokenizer::new(text);
    let ids = book.encode(text);
    assert_eq!(ids.len(), text.chars().count());
    assert_eq!(book.decode(&ids), text);

    // The book only numbers the letters it has seen: "hello world" uses 8
    // different ones, so every number is below 8. Stage 2 relies on this.
    assert!(ids.iter().all(|&id| id < 8), "numbers should run 0 to 7: {ids:?}");
}
