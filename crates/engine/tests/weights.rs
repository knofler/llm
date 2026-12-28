//! Stage 7 target: a file that gives back exactly what went in.
//! `#[ignore]`d until written by hand. When it passes, delete that line.

use engine::weights::{pack, unpack, Table};

#[test]
#[ignore = "Stage 7: the operator writes the file format by hand"]
fn pack_and_unpack() {
    let tables = vec![
        Table { name: "spots".into(), shape: vec![2, 2], values: vec![1.0, -2.5, 0.0, 3.25] },
        Table { name: "bias".into(), shape: vec![2], values: vec![0.5, -0.5] },
    ];
    let file = pack(&tables);

    // 8 bytes of length, the header, then six numbers of 4 bytes each.
    let head = u64::from_le_bytes(file[..8].try_into().unwrap()) as usize;
    assert_eq!(file.len(), 8 + head + 6 * 4);
    let header = std::str::from_utf8(&file[8..8 + head]).unwrap();
    assert!(header.starts_with('{') && header.contains("spots") && header.contains("bias"), "{header}");
    assert_eq!(file[file.len() - 4..], (-0.5_f32).to_le_bytes());

    assert_eq!(unpack(&file), tables);
}
