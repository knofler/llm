//! Stage 2 target: count what comes next, then roll for it.
//!
//! This test FAILS until the operator writes the tally by hand. It is
//! `#[ignore]`d so CI stays green meanwhile; run it with:
//!   docker compose run --rm rust cargo test -- --ignored
//! When it passes, delete the `#[ignore]` line.

use engine::bigram::Bigram;

#[test]
#[ignore = "Stage 2: the operator writes the tally by hand"]
fn tally_and_roll() {
    // "abacab" as numbers: a=0, b=1, c=2.
    let ids = [0, 1, 0, 2, 0, 1];
    let t = Bigram::new(&ids, 3);

    // After "a" came b, c, b, so the shares are 0 a, 2/3 b, 1/3 c.
    let p = t.probs(0);
    assert_eq!(p.len(), 3);
    assert!((p[0] - 0.0).abs() < 1e-6);
    assert!((p[1] - 2.0 / 3.0).abs() < 1e-6);
    assert!((p[2] - 1.0 / 3.0).abs() < 1e-6);

    // After "b" and after "c", only "a" ever came.
    assert_eq!(t.probs(1), vec![1.0, 0.0, 0.0]);
    assert_eq!(t.probs(2), vec![1.0, 0.0, 0.0]);

    // A fixed roll always gives the same letter: low rolls land on "b",
    // high rolls on "c", and a letter with no share is never picked.
    assert_eq!(t.sample(0, 0.0), 1);
    assert_eq!(t.sample(0, 0.5), 1);
    assert_eq!(t.sample(0, 0.9), 2);
    assert_eq!(t.sample(1, 0.99), 0);
}
