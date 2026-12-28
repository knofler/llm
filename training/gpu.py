"""./learn gpu: three short steps on this Mac's own GPU, with the CUDA name beside each idea.

The kernels here are Metal, run through torch.mps.compile_shader. The CUDA lines are
printed for comparison and are never run: there is no NVIDIA GPU in this Mac.

SPOILER: this file contains a working matrix multiply. If you want no spoilers,
write your own in engine stage 4 (./learn 4) before reading on or running step 3.
"""

import statistics
import sys
import time

import torch

NVIDIA = "https://docs.nvidia.com/cuda/cuda-programming-guide/"
MSL = "https://developer.apple.com/metal/Metal-Shading-Language-Specification.pdf"
APPLE = "https://developer.apple.com/documentation/metal/"

SHADER = """
#include <metal_stdlib>
using namespace metal;

kernel void who(device uint4* out,
                uint g      [[thread_position_in_grid]],
                uint group  [[threadgroup_position_in_grid]],
                uint local  [[thread_position_in_threadgroup]],
                uint lane   [[thread_index_in_simdgroup]]) {
    out[g] = uint4(group, local, lane, 0);
}

kernel void sizes(device uint2* out,
                  uint g     [[thread_position_in_grid]],
                  uint here  [[threads_per_threadgroup]],
                  uint width [[threads_per_simdgroup]]) {
    out[g] = uint2(here, width);
}

kernel void plain(device float* c, device const float* a, device const float* b,
                  constant uint& n, uint2 g [[thread_position_in_grid]]) {
    float s = 0;
    for (uint k = 0; k < n; k++) s += a[g.y * n + k] * b[k * n + g.x];
    c[g.y * n + g.x] = s;
}

kernel void tiled(device float* c, device const float* a, device const float* b,
                  constant uint& n, uint2 g [[thread_position_in_grid]],
                  uint2 l [[thread_position_in_threadgroup]]) {
    threadgroup float ta[16][16];
    threadgroup float tb[16][16];
    uint2 corner = g - l;
    float s = 0;
    for (uint k0 = 0; k0 < n; k0 += 16) {
        ta[l.y][l.x] = a[(corner.y + l.y) * n + k0 + l.x];
        tb[l.y][l.x] = b[(k0 + l.y) * n + corner.x + l.x];
        threadgroup_barrier(mem_flags::mem_threadgroup);
        for (uint k = 0; k < 16; k++) s += ta[l.y][k] * tb[k][l.x];
        threadgroup_barrier(mem_flags::mem_threadgroup);
    }
    c[g.y * n + g.x] = s;
}
"""


def ask(question, allowed=None):
    """Read one answer. q or end of input stops the lesson."""
    while True:
        try:
            reply = input(f"\n{question}\n> ").strip().lower()
        except EOFError:
            raise KeyboardInterrupt
        if reply == "q":
            raise KeyboardInterrupt
        if allowed is None or reply in allowed:
            return reply
        print(f"Type one of: {', '.join(allowed)} (q quits).")


def guess(question, answer):
    """Ask for a whole-number prediction and compare it with what the GPU said."""
    while True:
        reply = ask(question)
        if reply.isdigit():
            break
        print("Type a whole number (q quits).")
    print("Yes." if int(reply) == answer else f"Not quite: it is {answer}.")


def milliseconds(work, repeats=15):
    """Median time of work, after one warm-up run that is thrown away."""
    work()
    torch.mps.synchronize()
    times = []
    for _ in range(repeats):
        start = time.perf_counter()
        work()
        torch.mps.synchronize()  # without this we would time only the hand-off
        times.append((time.perf_counter() - start) * 1000)
    return statistics.median(times)


def which_thread(lib):
    print("""
STEP 1 of 3: which thread am I?

A kernel is one function that many threads run at once. Each thread asks where it
is, and picks its own piece of work from the answer.

  idea                        CUDA                     Metal
  all the threads             grid (of blocks)         grid (of threads)
  a team that can share       thread block             threadgroup
  my number in the team       threadIdx                thread_position_in_threadgroup
  my team's number            blockIdx                 threadgroup_position_in_grid
  the chip's own small group  warp, lane 0 to 31       SIMD-group, thread_index_in_simdgroup
  my number in the whole job  blockIdx.x * blockDim.x  thread_position_in_grid
                                + threadIdx.x            (given to you)

We start 200 threads in teams of 64. Count from 0.""")

    out = torch.zeros(200, 4, device="mps", dtype=torch.int32)
    lib.who(out, threads=200, group_size=64)
    shape = torch.zeros(200, 2, device="mps", dtype=torch.int32)
    lib.sizes(shape, threads=200, group_size=64)
    torch.mps.synchronize()
    rows, shape = out.cpu().tolist(), shape.cpu().tolist()

    guess("Which team is thread 150 in?", rows[150][0])
    guess("What is its number inside that team?", rows[150][1])
    guess("200 does not divide by 64. How many threads are in the last team?", shape[199][0])

    print("\nWhat the GPU reported:")
    print("  thread   team   number in team   lane   team size")
    for i in (0, 31, 32, 63, 64, 150, 199):
        team, local, lane, _ = rows[i]
        print(f"  {i:6}   {team:4}   {local:14}   {lane:4}   {shape[i][0]:9}")
    print(f"\nSIMD-group width reported by this Mac: {shape[0][1]}")

    print(f"""
WHERE THE MAC DIFFERS FROM NVIDIA
  * Here we asked for 200 threads and Metal made the last team smaller. In CUDA you
    ask for a number of blocks, and every block is the same size: you would start
    4 blocks of 64 (256 threads) and write `if (i < n)` so 56 of them do nothing.
    (Metal can also be asked for a number of threadgroups, the CUDA way.)
  * A CUDA warp is always 32 threads. Metal only promises a SIMD-group of some
    width: ask for threads_per_simdgroup, do not write 32 into Metal code.

Read more
  {NVIDIA}01-introduction/programming-model.html
  {MSL}  (section 5.2.3.6)
  {APPLE}calculating-threadgroup-and-grid-sizes""")


def add_arrays():
    print("""
STEP 2 of 3: add two lists. When is the GPU worth it?

The same job in CUDA, one thread per number (not run here):

  __global__ void add(float* c, const float* a, const float* b, int n) {
      int i = blockIdx.x * blockDim.x + threadIdx.x;
      if (i < n) c[i] = a[i] + b[i];
  }

We time c = a + b on the CPU and on the GPU, on this Mac, right now. Each GPU time
includes starting the job and waiting for it to finish.""")

    reply = ask(
        "From what length does the GPU beat the CPU by 2x or more?\n"
        "  a) 1,000   b) 100,000   c) 10,000,000   d) not even at 30,000,000",
        ("a", "b", "c", "d"),
    )
    print("\n  numbers        CPU ms     GPU ms")
    first = None
    for letter, n in (("a", 1_000), ("b", 100_000), ("c", 10_000_000), (None, 30_000_000)):
        x, y = torch.rand(n), torch.rand(n)
        gx, gy = x.to("mps"), y.to("mps")
        cpu = milliseconds(lambda: x + y)
        gpu = milliseconds(lambda: gx + gy)
        print(f"  {n:>10,}  {cpu:9.4f}  {gpu:9.4f}")
        if letter and first is None and cpu >= 2 * gpu:
            first = letter
    first = first or "d"
    print(f"This run says: {first}. " + ("You had it." if reply == first else f"You said {reply}."))
    print("""
A small job pays a fixed price to start on the GPU and wait for it, and that price
is most of its GPU time. A single add per number is also very little work to do for
each number fetched, so the GPU has little to speed up.""")

    reply = ask(
        "Next: g = x.to('mps') puts x on the GPU. Then we add 1 to x on the CPU.\n"
        "Does g change too? (y or n)",
        ("y", "n"),
    )
    x = torch.ones(3)
    g = x.to("mps")
    x += 1
    changed = g.cpu().tolist() != [1.0, 1.0, 1.0]
    print(f"x is now {x.tolist()} and g is {g.cpu().tolist()}.")
    print("You had it." if (reply == "y") == changed else "It is the other way.")

    print(f"""
WHERE THE MAC DIFFERS FROM NVIDIA
  * On Apple GPUs the CPU and GPU share one physical memory. A typical NVIDIA card
    has its own memory chips. Data is copied there by hand (cudaMemcpy), or CUDA's
    "unified memory" gives one pointer and usually moves the data for you. Either
    way the data crosses a link, so plan for that cost on NVIDIA.
  * One memory does not mean no copy: as you just saw, .to("mps") made a separate
    one.
  * These timings are about this Mac. They say nothing about an NVIDIA card.

Read more
  {NVIDIA}02-basics/intro-to-cuda-cpp.html
  {NVIDIA}02-basics/understanding-memory.html
  {APPLE}choosing-a-resource-storage-mode-for-apple-gpus""")


def shared_memory(lib):
    print("""
STEP 3 of 3: memory the team shares

Spoiler: training/gpu.py holds a working matrix multiply. Write yours in ./learn 4 first if you want none.

Each team has a small, fast scratch space. In a matrix multiply, neighbouring
threads need the same input numbers. So the team loads a 16 x 16 tile of each input
once, into the scratch space, and everyone reads it from there.

  idea                  CUDA                  Metal
  team scratch space    __shared__            threadgroup
  wait for the team     __syncthreads()       threadgroup_barrier(...)

  CUDA:   __shared__ float ta[16][16];
          ta[threadIdx.y][threadIdx.x] = a[...];    // I load one number
          __syncthreads();                          // wait, then read the others

  Metal:  threadgroup float ta[16][16];
          ta[l.y][l.x] = a[...];
          threadgroup_barrier(mem_flags::mem_threadgroup);

A team is 16 x 16 = 256 threads. After the barrier, each thread reads a row of 16
numbers from ta.""")

    guess("How many of those 16 did it load itself?", 1)
    print("The other 15 came from teammates. The barrier makes sure they have arrived.")
    reply = ask(
        "We multiply two 512 x 512 matrices both ways. With shared tiles, is it\n"
        "  a) faster   b) about the same   c) slower ?",
        ("a", "b", "c"),
    )

    n = 512
    a = torch.rand(n, n, device="mps")
    b = torch.rand(n, n, device="mps")
    want = a.cpu().double() @ b.cpu().double()
    took = {}
    for name in ("plain", "tiled"):
        out = torch.zeros(n, n, device="mps")
        kernel = getattr(lib, name)
        took[name] = milliseconds(lambda: kernel(out, a, b, n, threads=(n, n), group_size=(16, 16)))
        error = ((out.cpu().double() - want).abs() / want).max().item()
        label = "no sharing  " if name == "plain" else "shared tiles"
        print(f"  {label}  {took[name]:7.2f} ms   worst error {error:.1e}")
    ratio = took["plain"] / took["tiled"]
    result = "a" if ratio > 1.2 else "c" if ratio < 1 / 1.2 else "b"
    print(f"Shared tiles ran {ratio:.1f}x as fast. " + ("You had it." if reply == result else f"You said {reply}."))

    print(f"""
The team now reads about 16 times fewer numbers from main memory. The speed-up is
much smaller than 16: reads are only one part of the time, and the chip may already
be saving some repeats on its own.

WHERE THE MAC DIFFERS FROM NVIDIA
  * The idea carries over; the numbers do not. How much tiles help, the best tile
    size and how much scratch space there is all depend on the chip.
  * NVIDIA's shared memory sits on each streaming multiprocessor, and its size
    varies between cards. Check the card before choosing a tile.
  * Real code would call a tuned library (cuBLAS on NVIDIA, torch.mm here).

Read more
  {NVIDIA}02-basics/writing-cuda-kernels.html
  {MSL}  (sections 4.4 and 6.10.1)
  https://docs.pytorch.org/docs/2.15/generated/torch.mps.compile_shader.html""")


def main(args):
    if args and args[0] not in ("1", "2", "3"):
        sys.exit("usage: ./learn gpu [1|2|3]")
    if not torch.backends.mps.is_available():
        sys.exit("This lesson needs the Mac's GPU (MPS), and PyTorch cannot see one here.")
    lib = torch.mps.compile_shader(SHADER)
    steps = {"1": lambda: which_thread(lib), "2": add_arrays, "3": lambda: shared_memory(lib)}
    wanted = args[:1] or ["1", "2", "3"]
    try:
        for i, key in enumerate(wanted):
            if i:
                ask("Press Enter for the next step (q quits).")
            steps[key]()
    except KeyboardInterrupt:
        print("\nStopped. Run ./learn gpu 1, 2 or 3 to come back to a step.")


if __name__ == "__main__":
    main(sys.argv[1:])
