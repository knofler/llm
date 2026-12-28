//! Stage 6: stack it, practise, let it write.
//!
//! Writing is a loop: look at the last few letters, get a score for every
//! possible next letter, divide the scores by the boldness setting, turn them
//! into shares, roll, add the letter, repeat.
//!
//! Stacking the blocks and practising them are yours to design once stages 3
//! to 5 work. These signatures cover the writing loop only.

/// Scores as shares, after dividing by `boldness` (more than 0).
pub fn shares_at(scores: &[f32], boldness: f32) -> Vec<f32> {
    let _ = (scores, boldness);
    todo!("Stage 6: the boldness dial")
}

/// Write one new number per roll after `start`, and return `start` plus the
/// new ones. `guess` gets at most the last `window` numbers and returns a
/// score for every number in the book.
pub fn write(
    guess: impl Fn(&[u32]) -> Vec<f32>,
    start: &[u32],
    window: usize,
    boldness: f32,
    rolls: &[f32],
) -> Vec<u32> {
    let _ = (guess, start, window, boldness, rolls);
    todo!("Stage 6: the writing loop")
}
