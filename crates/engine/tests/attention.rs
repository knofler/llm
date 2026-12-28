//! Stage 5 target: listen only backwards, in proportion to the match.
//! `#[ignore]`d until written by hand. When it passes, delete that line.

use engine::attention::listen;
use std::f32::consts::LN_2;

fn close(got: &[Vec<f32>], want: &[[f32; 2]]) {
    assert_eq!(got.len(), want.len());
    for (g, w) in got.iter().zip(want) {
        assert_eq!(g.len(), 2);
        assert!((g[0] - w[0]).abs() < 1e-5 && (g[1] - w[1]).abs() < 1e-5, "got {got:?}, want {want:?}");
    }
}

#[test]
#[ignore = "Stage 5: the operator writes listening by hand"]
fn listen_backwards() {
    // Two letters. Letter 1's question matches its own label with 2 ln 2,
    // which is ln 2 after dividing by the square root of 4.
    let questions = vec![vec![0.0; 4], vec![2.0 * LN_2, 0.0, 0.0, 0.0]];
    let labels = vec![vec![0.0; 4], vec![1.0, 0.0, 0.0, 0.0]];
    let messages = vec![vec![3.0, 0.0], vec![6.0, 9.0]];

    let heard = listen(&questions, &labels, &messages);
    // Letter 0 can only hear itself. Letter 1 gives a third to letter 0.
    close(&heard.shares, &[[1.0, 0.0], [1.0 / 3.0, 2.0 / 3.0]]);
    close(&heard.blend, &[[3.0, 0.0], [5.0, 6.0]]);
}
