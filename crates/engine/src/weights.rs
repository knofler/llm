//! Stage 7: pack the model into a file, and read it back.
//!
//! The layout: 8 bytes giving the header's length (smallest byte first), then
//! a text header in JSON naming each table and its shape, then every number as
//! 4 bytes (smallest byte first), table after table.
//!
//! Left for the operator to write by hand. You may add `serde_json` to the
//! crate for the header.

/// One named table of numbers, flattened row by row.
#[derive(Debug, Clone, PartialEq)]
pub struct Table {
    pub name: String,
    pub shape: Vec<usize>,
    pub values: Vec<f32>,
}

pub fn pack(tables: &[Table]) -> Vec<u8> {
    let _ = tables;
    todo!("Stage 7: tables to bytes")
}

pub fn unpack(file: &[u8]) -> Vec<Table> {
    let _ = file;
    todo!("Stage 7: bytes to tables")
}
