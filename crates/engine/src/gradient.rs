//! Stage 3: a wrongness score, and nudging the dials to lower it.
//!
//! A row of dials becomes shares that add up to 1. The score says how little
//! share the real next letter got. The push says which way each dial makes
//! the score worse, so a nudge moves the other way.
//!
//! Left for the operator to write by hand. Change the shape freely: these
//! signatures exist only so the stage-3 test has something to call.

/// One row of dials as shares that add up to 1.
pub fn shares(dials: &[f32]) -> Vec<f32> {
    let _ = dials;
    todo!("Stage 3: dials to shares")
}

/// How wrong the guess was when `target` is what really came next.
pub fn wrongness(dials: &[f32], target: usize) -> f32 {
    let _ = (dials, target);
    todo!("Stage 3: score one guess")
}

/// The push on every dial: positive means turning it up makes things worse.
pub fn push(dials: &[f32], target: usize) -> Vec<f32> {
    let _ = (dials, target);
    todo!("Stage 3: work out the pushes")
}

/// Move every dial a little against its push.
pub fn nudge(dials: &mut [f32], push: &[f32], step: f32) {
    let _ = (dials, push, step);
    todo!("Stage 3: one nudge")
}
