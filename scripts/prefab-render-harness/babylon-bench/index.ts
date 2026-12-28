import { plan } from "./plan";

declare const __PREFAB_SOURCE__: { head: string };
declare global {
  interface Window {
    __bench?: unknown;
    __error?: string;
    __ready?: boolean;
  }
}
const query = new URLSearchParams(location.search);
function show(value: unknown) {
  const result = document.createElement("pre");
  result.textContent = JSON.stringify(value, null, 2);
  document.body.replaceChildren(result);
  window.__bench = value;
}
async function sample(params: URLSearchParams) {
  // A fresh realm for each arm, including module globals, shaders and pipeline caches.
  const frame = document.createElement("iframe");
  frame.src = "?" + params;
  document.body.replaceChildren(frame);
  const until = performance.now() + 420000;
  try {
    while (performance.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      const page = frame.contentWindow!;
      if (page.__error) throw Error(page.__error);
      if (page.__bench) return page.__bench;
    }
    throw Error("Fixture timed out");
  } finally {
    frame.remove();
  }
}
async function main() {
  const runs = plan(query);
  if (query.has("rendererFallback"))
    throw Error("WebGPU failed. Refusing to substitute WebGL.");
  if (query.get("sample") === "1" || query.get("audit") === "1") {
    const { record } = await import("./record");
    window.__bench = await record(runs[1]!, query.get("audit") === "1");
    return;
  }
  const results = [];
  for (const [i, params] of runs.entries()) {
    document.title = `Babylon ${i + 1}/${runs.length} · ${params.get("scene")} · ${params.get("backend")}`;
    try {
      results.push({
        request: Object.fromEntries(params),
        ...(await sample(params)),
      });
    } catch (error) {
      results.push({
        request: Object.fromEntries(params),
        error: String(error),
      });
    }
  }
  document.title = "Babylon benchmark complete";
  show({ head: __PREFAB_SOURCE__.head, results });
}
main().catch((error) => {
  window.__error = String(error);
  show({ error: window.__error });
});
