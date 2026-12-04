"""Weight files, written from scratch: safetensors and GGUF. numpy only, no torch.

A checkpoint (.pt) is a Python pickle: only Python can open it, and opening one
can run code. These two formats are plain bytes anyone can read:

safetensors   8-byte header length · JSON header (name → dtype, shape, byte range,
              plus free-text metadata) · raw little-endian tensor bytes.

GGUF (v3)     the llama.cpp format. "GGUF" · version · counts · typed key/value
              metadata · tensor table (name, dims, type, offset) · padding ·
              aligned tensor data. Its dims are listed fastest-varying first, the
              reverse of numpy's shape. It supports block quantisation; here:
                F32   4 bytes a number
                F16   2 bytes a number
                Q8_0  blocks of 32 numbers → one f16 scale + 32 int8s (34 bytes, ~8.5 bits)

    write_safetensors(path, {"w": arr}, {"note": "hi"})
    tensors, meta = read_safetensors(path)
    write_gguf(path, tensors, {"general.name": "x"}, quant="q8_0")
    tensors, meta = read_gguf(path)          # dequantised back to float32
"""

from __future__ import annotations

import json
import struct
from pathlib import Path

import numpy as np

# ── safetensors ──────────────────────────────────────────────────────────────
_ST_DTYPES = {"F32": np.float32, "F16": np.float16, "I64": np.int64}
_ST_NAMES = {np.dtype(v): k for k, v in _ST_DTYPES.items()}


def write_safetensors(path: Path, tensors: dict[str, np.ndarray], metadata: dict[str, str] | None = None) -> None:
    header, offset, blobs = {}, 0, []
    for name, arr in tensors.items():
        arr = np.ascontiguousarray(arr)
        blob = arr.astype(arr.dtype.newbyteorder("<"), copy=False).tobytes()
        header[name] = {"dtype": _ST_NAMES[arr.dtype], "shape": list(arr.shape), "data_offsets": [offset, offset + len(blob)]}
        offset += len(blob)
        blobs.append(blob)
    if metadata:
        header["__metadata__"] = {k: str(v) for k, v in metadata.items()}
    h = json.dumps(header, separators=(",", ":")).encode()
    h += b" " * (-len(h) % 8)  # the spec pads the header so tensor data starts 8-aligned
    with open(path, "wb") as f:
        f.write(struct.pack("<Q", len(h)) + h)
        for b in blobs:
            f.write(b)


def read_safetensors(path: Path) -> tuple[dict[str, np.ndarray], dict[str, str]]:
    raw = Path(path).read_bytes()
    (n,) = struct.unpack_from("<Q", raw, 0)
    header = json.loads(raw[8 : 8 + n])
    meta = header.pop("__metadata__", {})
    base = 8 + n
    out = {}
    for name, h in header.items():
        a, b = h["data_offsets"]
        out[name] = np.frombuffer(raw[base + a : base + b], dtype=np.dtype(_ST_DTYPES[h["dtype"]]).newbyteorder("<")).reshape(h["shape"])
    return out, meta


# ── GGUF ─────────────────────────────────────────────────────────────────────
GGUF_MAGIC, GGUF_VERSION, ALIGN = b"GGUF", 3, 32
F32, F16, Q8_0 = 0, 1, 8
TYPE_NAMES = {F32: "F32", F16: "F16", Q8_0: "Q8_0"}
QK = 32  # numbers per Q8_0 block
# metadata value types
_U32, _I32, _F32V, _BOOL, _STR, _ARR, _U64 = 4, 5, 6, 7, 8, 9, 10


def quantize_q8_0(x: np.ndarray) -> bytes:
    """Each run of 32 numbers → scale d = max|x|/127 (as f16) and round(x/d) as int8."""
    blocks = x.astype(np.float32).reshape(-1, QK)
    d = np.abs(blocks).max(axis=1) / 127.0
    d16 = d.astype(np.float16)
    inv = np.divide(1.0, d16.astype(np.float32), out=np.zeros_like(d), where=d16 != 0)
    q = np.clip(np.rint(blocks * inv[:, None]), -127, 127).astype(np.int8)
    rec = np.empty(len(blocks), dtype=[("d", "<f2"), ("q", "i1", QK)])
    rec["d"], rec["q"] = d16, q
    return rec.tobytes()


def dequantize_q8_0(buf: bytes, count: int) -> np.ndarray:
    rec = np.frombuffer(buf, dtype=[("d", "<f2"), ("q", "i1", QK)], count=count // QK)
    return (rec["q"].astype(np.float32) * rec["d"].astype(np.float32)[:, None]).reshape(-1)


def _nbytes(kind: int, count: int) -> int:
    return {F32: 4 * count, F16: 2 * count, Q8_0: count // QK * (2 + QK)}[kind]


def _s(s: str) -> bytes:
    b = s.encode()
    return struct.pack("<Q", len(b)) + b


def _value(v) -> bytes:
    if isinstance(v, bool):
        return struct.pack("<I?", _BOOL, v)
    if isinstance(v, int):
        return struct.pack("<IQ", _U64, v) if v >= 2**32 else struct.pack("<II", _U32, v)
    if isinstance(v, float):
        return struct.pack("<If", _F32V, v)
    if isinstance(v, str):
        return struct.pack("<I", _STR) + _s(v)
    raise TypeError(f"unsupported GGUF metadata value {v!r}")


def write_gguf(path: Path, tensors: dict[str, np.ndarray], metadata: dict, quant: str = "f32") -> None:
    """quant: f32 | f16 | q8_0. 1-D tensors (biases, norms) always stay F32, as in llama.cpp."""
    want = {"f32": F32, "f16": F16, "q8_0": Q8_0}[quant]
    meta = {"general.alignment": ALIGN, **metadata}
    infos, blobs, offset = [], [], 0
    for name, arr in tensors.items():
        arr = np.ascontiguousarray(arr, dtype=np.float32)
        kind = want if arr.ndim >= 2 else F32
        if kind == Q8_0 and arr.shape[-1] % QK:
            kind = F16
        blob = {F32: lambda: arr.astype("<f4").tobytes(), F16: lambda: arr.astype("<f2").tobytes(), Q8_0: lambda: quantize_q8_0(arr)}[kind]()
        ne = arr.shape[::-1]  # GGUF lists dims fastest-varying first
        infos.append(_s(name) + struct.pack("<I", len(ne)) + struct.pack(f"<{len(ne)}Q", *ne) + struct.pack("<IQ", kind, offset))
        blobs.append(blob + b"\0" * (-len(blob) % ALIGN))
        offset += len(blobs[-1])
    head = GGUF_MAGIC + struct.pack("<IQQ", GGUF_VERSION, len(tensors), len(meta))
    head += b"".join(_s(k) + _value(v) for k, v in meta.items()) + b"".join(infos)
    head += b"\0" * (-len(head) % ALIGN)
    with open(path, "wb") as f:
        f.write(head)
        for b in blobs:
            f.write(b)


class _Reader:
    def __init__(self, raw: bytes):
        self.raw, self.p = raw, 0

    def take(self, fmt: str):
        v = struct.unpack_from("<" + fmt, self.raw, self.p)
        self.p += struct.calcsize("<" + fmt)
        return v if len(v) > 1 else v[0]

    def string(self) -> str:
        n = self.take("Q")
        s = self.raw[self.p : self.p + n].decode()
        self.p += n
        return s

    def value(self, t: int):
        if t == _STR:
            return self.string()
        if t == _ARR:
            et, n = self.take("IQ")
            return [self.value(et) for _ in range(n)]
        fmt = {0: "B", 1: "b", 2: "H", 3: "h", _U32: "I", _I32: "i", _F32V: "f", _BOOL: "?", _U64: "Q", 11: "q", 12: "d"}[t]
        return self.take(fmt)


def read_gguf(path: Path, dequantize: bool = True) -> tuple[dict[str, np.ndarray], dict]:
    raw = Path(path).read_bytes()
    r = _Reader(raw)
    if raw[:4] != GGUF_MAGIC:
        raise ValueError("not a GGUF file")
    r.p = 4
    version, n_tensors, n_kv = r.take("IQQ")
    if version != GGUF_VERSION:
        raise ValueError(f"GGUF version {version}, expected {GGUF_VERSION}")
    meta = {}
    for _ in range(n_kv):
        k = r.string()
        meta[k] = r.value(r.take("I"))
    align = meta.get("general.alignment", ALIGN)
    infos = []
    for _ in range(n_tensors):
        name = r.string()
        nd = r.take("I")
        ne = [r.take("Q") for _ in range(nd)]
        kind, off = r.take("IQ")
        infos.append((name, ne, kind, off))
    base = r.p + (-r.p % align)
    out, kinds = {}, {}
    for name, ne, kind, off in infos:
        count = int(np.prod(ne))
        buf = raw[base + off : base + off + _nbytes(kind, count)]
        if kind == F32:
            a = np.frombuffer(buf, "<f4")
        elif kind == F16:
            a = np.frombuffer(buf, "<f2").astype(np.float32) if dequantize else np.frombuffer(buf, "<f2")
        elif kind == Q8_0:
            a = dequantize_q8_0(buf, count)
        else:
            raise ValueError(f"tensor {name}: GGUF type {kind} not supported here")
        out[name] = a.reshape(ne[::-1])
        kinds[name] = TYPE_NAMES[kind]
    meta["_tensor_types"] = kinds
    return out, meta
