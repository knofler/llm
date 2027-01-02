// Python in the background, so the page never freezes. Stop = the page ends this worker.
const BASE = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";
const version = new URL(self.location.href).searchParams.get("v") || "dev";

const ready = (async () => {
  const { loadPyodide } = await import(BASE + "pyodide.mjs");
  const py = await loadPyodide({ indexURL: BASE });
  await py.loadPackage("numpy");
  const read = async (path) => {
    const res = await fetch(`${path}?v=${version}`);
    if (!res.ok) throw new Error(`${path}: ${res.status}`);
    return res.text();
  };
  py.FS.writeFile("harness.py", await read("/type/harness.py"));
  const harness = py.pyimport("harness");
  harness.start(await read("/type/corpus/pages.json"));
  return harness;
})();

ready.then(
  () => self.postMessage({ id: 0, ok: true }),
  (e) => self.postMessage({ id: 0, ok: false, error: String(e) }),
);

self.onmessage = async ({ data }) => {
  try {
    const h = await ready;
    if (data.op === "reset") {
      h.reset(data.given);
      self.postMessage({ id: data.id, ok: true });
    } else {
      const json = h.run(data.code, data.check || "", JSON.stringify(data.makes || []), data.keep !== false, Boolean(data.replay));
      self.postMessage({ id: data.id, ok: true, result: JSON.parse(json) });
    }
  } catch (e) {
    self.postMessage({ id: data.id, ok: false, error: String(e) });
  }
};
