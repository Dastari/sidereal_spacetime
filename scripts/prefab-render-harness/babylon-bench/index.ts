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
const panel = document.querySelector<HTMLTemplateElement>("#results")!;
function show(value: unknown, failed: boolean) {
  document.body.replaceChildren(panel.content.cloneNode(true));
  const text = JSON.stringify(value, null, 2);
  const result = document.querySelector("pre")!;
  const message = document.querySelector("p")!;
  const copy = document.querySelector("button")!;
  const download = document.querySelector("a")!;
  if (failed) {
    document.title = "Benchmark incomplete";
    document.querySelector("h1")!.textContent = document.title;
    message.textContent = "A run failed. Share the report to help diagnose it.";
  }
  result.textContent = text;
  download.href = URL.createObjectURL(
    new Blob([text], { type: "application/json" }),
  );
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(text);
      message.textContent = "Copied. Paste the report into the chat.";
    } catch {
      const selection = window.getSelection();
      selection?.selectAllChildren(result);
      message.textContent =
        "Copy the selected text manually or download the report.";
    }
  };
  window.__bench = value;
}
function foreground() {
  return !document.hidden && document.hasFocus();
}
async function sample(params: URLSearchParams, interrupted: () => boolean) {
  // A fresh realm for each arm, including module globals, shaders and pipeline caches.
  const frame = document.createElement("iframe");
  frame.src = "?" + params;
  document.body.replaceChildren(frame);
  const until = performance.now() + 420000;
  try {
    while (performance.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      if (interrupted()) throw Error("Benchmark interrupted");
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
  // The top-level page owns focus. The two measurement frames never need it.
  const listeners = new AbortController();
  let lostFocus = !foreground();
  const stop = () => {
    lostFocus = true;
  };
  window.addEventListener("blur", stop, { signal: listeners.signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) stop();
    },
    { signal: listeners.signal },
  );
  const interrupted = () => (lostFocus ||= !foreground());
  const results = [];
  try {
    for (const [i, params] of runs.entries()) {
      if (interrupted()) break;
      document.title = `Babylon ${i + 1}/${runs.length} · ${params.get("scene")} · ${params.get("backend")}`;
      const request = Object.fromEntries(params);
      try {
        results.push({ request, ...(await sample(params, interrupted)) });
      } catch (error) {
        results.push({ request, error: String(error) });
      }
    }
  } finally {
    listeners.abort();
  }
  if (interrupted()) {
    window.__error =
      "Reload this page and keep the tab visible and focused until the benchmark finishes.";
    document.title = "Benchmark interrupted";
    const notice = document.createElement("p");
    notice.textContent = window.__error;
    document.body.replaceChildren(notice);
    return;
  }
  document.title = "Babylon benchmark complete";
  show(
    { head: __PREFAB_SOURCE__.head, results },
    results.some((run) => "error" in run),
  );
}
main().catch((error) => {
  window.__error = String(error);
  show({ error: window.__error }, true);
});
