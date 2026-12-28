//! Stage 3 target: score a guess, then nudge it to be less wrong.
//! `#[ignore]`d until written by hand. When it passes, delete that line.

use engine::gradient::{nudge, push, shares, wrongness};
use std::f32::consts::LN_2;

fn close(got: &[f32], want: &[f32]) {
    assert_eq!(got.len(), want.len());
    for (g, w) in got.iter().zip(want) {
        assert!((g - w).abs() < 1e-5, "got {got:?}, want {want:?}");
    }
}

#[test]
#[ignore = "Stage 3: the operator writes the nudger by hand"]
fn score_and_nudge() {
    // A dial of ln 2 counts twice as much as a dial of 0.
    let mut dials = vec![0.0, LN_2, 0.0];
    close(&shares(&dials), &[0.25, 0.5, 0.25]);

    // Very large dials must not turn into infinity.
    close(&shares(&[1000.0, 1000.0]), &[0.5, 0.5]);

    // Letter 0 really came next, and only got a quarter of the share.
    let before = wrongness(&dials, 0);
    assert!((before - 4.0_f32.ln()).abs() < 1e-5, "score was {before}");

    // Each push is the share, less 1 for the letter that really came.
    let p = push(&dials, 0);
    close(&p, &[-0.75, 0.5, 0.25]);

    nudge(&mut dials, &p, 1.0);
    close(&dials, &[0.75, LN_2 - 0.5, -0.25]);
    assert!(wrongness(&dials, 0) < before);
}
