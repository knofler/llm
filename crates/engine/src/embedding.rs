//! Stage 4: every letter gets a spot on a map, and a small thinking layer
//! reads the spots.
//!
//! Left for the operator to write by hand. Change the shape freely: these
//! signatures exist only so the stage-4 test has something to call.

/// One spot (a short list of numbers) per letter.
pub struct Map {}

impl Map {
    pub fn new(spots: Vec<Vec<f32>>) -> Self {
        let _ = spots;
        todo!("Stage 4: keep the spots")
    }

    /// The spots of these letters, side by side in one list.
    pub fn look(&self, ids: &[u32]) -> Vec<f32> {
        let _ = ids;
        todo!("Stage 4: gather the spots")
    }

    /// Move one letter's spot against its push.
    pub fn nudge(&mut self, id: u32, push: &[f32], step: f32) {
        let _ = (id, push, step);
        todo!("Stage 4: move a spot")
    }
}

/// One layer of dials: `dials[i][o]` joins input `i` to output `o`. Each
/// output adds up its inputs and its bias, then is squashed with tanh.
pub fn think(input: &[f32], dials: &[Vec<f32>], bias: &[f32]) -> Vec<f32> {
    let _ = (input, dials, bias);
    todo!("Stage 4: the thinking layer")
}
