//! Stage 6 target: the boldness dial and the writing loop.
//! `#[ignore]`d until written by hand. When it passes, delete that line.

use engine::gpt::{shares_at, write};
use std::f32::consts::LN_2;

#[test]
#[ignore = "Stage 6: the operator writes the writing loop by hand"]
fn dial_and_write() {
    let plain = shares_at(&[0.0, LN_2], 1.0);
    assert!((plain[1] - 2.0 / 3.0).abs() < 1e-5, "got {plain:?}");
    // Low boldness leans harder on the favourite.
    let careful = shares_at(&[0.0, LN_2], 0.5);
    assert!((careful[1] - 0.8).abs() < 1e-5, "got {careful:?}");

    // A pretend model that is certain 0 is followed by 1, 1 by 2, 2 by 0.
    let guess = |seen: &[u32]| {
        assert!(!seen.is_empty() && seen.len() <= 2, "saw {seen:?}");
        let next = (seen[seen.len() - 1] as usize + 1) % 3;
        (0..3).map(|i| if i == next { 100.0 } else { 0.0 }).collect()
    };
    assert_eq!(write(guess, &[0], 2, 1.0, &[0.5, 0.5, 0.5, 0.5]), vec![0, 1, 2, 0, 1]);
}
