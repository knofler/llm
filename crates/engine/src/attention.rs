//! Stage 5: who listens to whom.
//!
//! Every letter has a question, a label and a message. A letter scores itself
//! and every letter before it (question against label, divided by the square
//! root of their length), turns the scores into shares, and blends their
//! messages by those shares. It never looks ahead.
//!
//! Left for the operator to write by hand. Change the shape freely: these
//! signatures exist only so the stage-5 test has something to call.

/// What each letter heard, and from whom.
pub struct Heard {
    /// `shares[t][i]`: how much letter `t` listens to letter `i`.
    pub shares: Vec<Vec<f32>>,
    /// `blend[t]`: the messages letter `t` heard, mixed by those shares.
    pub blend: Vec<Vec<f32>>,
}

pub fn listen(questions: &[Vec<f32>], labels: &[Vec<f32>], messages: &[Vec<f32>]) -> Heard {
    let _ = (questions, labels, messages);
    todo!("Stage 5: listening")
}
