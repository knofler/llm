"""20-step tiny-transformer smoke run. Prints backend, device and steps/s.

  uv run python smoke.py              # torch on the best device (cuda > mps > cpu)
  uv run python smoke.py --mlx        # MLX (Apple silicon only)
  uv run python smoke.py --device cpu # force a torch device
"""
import argparse, time

V, D, L, H, T, B, STEPS, WARM = 256, 256, 4, 4, 128, 16, 20, 3


def pick_device(want=None):
    import torch
    if want:
        return want
    if torch.cuda.is_available():
        return "cuda"
    if torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def run_torch(want):
    import torch, torch.nn as nn
    dev = pick_device(want)
    torch.manual_seed(0)

    class Tiny(nn.Module):
        def __init__(s):
            super().__init__()
            s.tok, s.pos = nn.Embedding(V, D), nn.Embedding(T, D)
            layer = nn.TransformerEncoderLayer(D, H, 4 * D, 0.0, batch_first=True, norm_first=True)
            s.body = nn.TransformerEncoder(layer, L, enable_nested_tensor=False)
            s.head = nn.Linear(D, V)
            s.register_buffer("mask", nn.Transformer.generate_square_subsequent_mask(T))

        def forward(s, x):
            h = s.tok(x) + s.pos(torch.arange(x.shape[1], device=x.device))
            return s.head(s.body(h, mask=s.mask, is_causal=True))

    m = Tiny().to(dev)
    opt = torch.optim.AdamW(m.parameters(), lr=3e-4)
    x = torch.randint(0, V, (B, T), device=dev)
    y = torch.roll(x, -1, 1)
    sync = {"cuda": torch.cuda.synchronize, "mps": torch.mps.synchronize}.get(dev, lambda: None)

    def step():
        opt.zero_grad(set_to_none=True)
        loss = nn.functional.cross_entropy(m(x).reshape(-1, V), y.reshape(-1))
        loss.backward()
        opt.step()
        return loss

    for _ in range(WARM):
        step()
    sync()
    t = time.perf_counter()
    for _ in range(STEPS):
        loss = step()
    sync()
    return "torch", dev, STEPS / (time.perf_counter() - t), float(loss)


def run_mlx():
    import mlx.core as mx, mlx.nn as nn, mlx.optimizers as optim
    mx.random.seed(0)

    class Tiny(nn.Module):
        def __init__(s):
            super().__init__()
            s.tok, s.pos = nn.Embedding(V, D), nn.Embedding(T, D)
            s.body = nn.TransformerEncoder(L, D, H, 4 * D, norm_first=True)
            s.head = nn.Linear(D, V)

        def __call__(s, x):
            h = s.tok(x) + s.pos(mx.arange(x.shape[1]))
            return s.head(s.body(h, nn.MultiHeadAttention.create_additive_causal_mask(x.shape[1])))

    m = Tiny()
    opt = optim.AdamW(learning_rate=3e-4)
    x = mx.random.randint(0, V, (B, T))
    y = mx.roll(x, -1, 1)
    loss_grad = nn.value_and_grad(m, lambda mod, a, b: nn.losses.cross_entropy(mod(a), b, reduction="mean"))

    def step():
        loss, g = loss_grad(m, x, y)
        opt.update(m, g)
        mx.eval(m.parameters(), opt.state, loss)
        return loss

    for _ in range(WARM):
        step()
    t = time.perf_counter()
    for _ in range(STEPS):
        loss = step()
    return "mlx", str(mx.default_device()), STEPS / (time.perf_counter() - t), loss.item()


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--mlx", action="store_true")
    ap.add_argument("--device", choices=["cuda", "mps", "cpu"])
    a = ap.parse_args()
    backend, dev, sps, loss = run_mlx() if a.mlx else run_torch(a.device)
    print(f"backend={backend} device={dev} steps={STEPS} steps/s={sps:.2f} loss={loss:.3f}")
