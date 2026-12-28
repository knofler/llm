//! Stage 4 target: letters as spots, read by a layer of dials.
//! `#[ignore]`d until written by hand. When it passes, delete that line.

use engine::embedding::{think, Map};

#[test]
#[ignore = "Stage 4: the operator writes the letter map by hand"]
fn spots_and_thinking() {
    let mut map = Map::new(vec![vec![1.0, 2.0], vec![3.0, 4.0], vec![5.0, 6.0]]);

    // Order matters: the spot of letter 2, then the spot of letter 0.
    assert_eq!(map.look(&[2, 0]), vec![5.0, 6.0, 1.0, 2.0]);

    // A spot moves against its push.
    map.nudge(2, &[1.0, -1.0], 0.5);
    assert_eq!(map.look(&[2]), vec![4.5, 6.5]);

    // Two inputs, two outputs. Output 0 is 1*1 + (-1)*1, output 1 is
    // 1*0.5 + (-1)*(-0.5); both then go through tanh.
    let out = think(&[1.0, -1.0], &[vec![1.0, 0.5], vec![1.0, -0.5]], &[0.0, 0.0]);
    assert_eq!(out.len(), 2);
    assert!(out[0].abs() < 1e-6, "got {out:?}");
    assert!((out[1] - 1.0_f32.tanh()).abs() < 1e-6, "got {out:?}");
}
