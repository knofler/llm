//! Stage 2: the "what comes next" tally, plus a dice roll.
//!
//! Count which number came straight after which, turn each row of counts
//! into shares that add up to one, then pick the next number by rolling a
//! die weighted by those shares.
//!
//! Left for the operator to write by hand. Change the shape freely: these
//! signatures exist only so the stage-2 test has something to call. It works
//! on plain numbers, so it doesn't wait on the Stage 1 tokenizer.

/// The tally of which number follows which, for a book of `vocab` numbers.
pub struct Bigram {}

impl Bigram {
    /// Count every neighbouring pair in `ids`. Numbers run from 0 to `vocab - 1`.
    pub fn new(ids: &[u32], vocab: usize) -> Self {
        let _ = (ids, vocab);
        todo!("Stage 2: fill in the tally")
    }

    /// The shares for what comes after `prev`: one per number, adding up to 1.
    pub fn probs(&self, prev: u32) -> Vec<f32> {
        let _ = prev;
        todo!("Stage 2: turn one row of counts into shares")
    }

    /// Roll the weighted die. `roll` is a number in [0, 1) that the caller
    /// supplies, so the same roll always gives the same answer.
    pub fn sample(&self, prev: u32, roll: f32) -> u32 {
        let _ = (prev, roll);
        todo!("Stage 2: pick the next number with a weighted die")
    }
}
