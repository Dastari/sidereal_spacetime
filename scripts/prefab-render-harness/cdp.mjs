/**
 * Shared helpers for the render-harness capture scripts (capture.mjs, crew-capture.mjs): the harness
 * Vite server on 127.0.0.1, the Playwright-cached chrome-headless-shell with SwiftShader WebGL, and a
 * minimal raw Chrome DevTools Protocol session. No new dependencies.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const repo = realpathSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "../.."),
);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function chromium() {
  const base = join(process.env.HOME ?? "/root", ".cache/ms-playwright");
  for (const dir of readdirSync(base)
    .filter((d) => d.startsWith("chromium_headless_shell"))
    .sort()
    .reverse()) {
    const bin = join(
      base,
      dir,
      "chrome-headless-shell-linux64/chrome-headless-shell",
    );
    if (existsSync(bin)) return bin;
  }
  throw Error("No Playwright chrome-headless-shell in ~/.cache/ms-playwright");
}

export async function up(url) {
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
}

function canonicalRepoPath(folder) {
  try {
    return realpathSync(folder);
  } catch {
    return resolve(folder);
  }
}

export async function serverCheckout(baseUrl) {
  try {
    const endpoint = new URL("/__sidereal-checkout", baseUrl);
    const res = await fetch(endpoint);
    if (!res.ok) return null;
    const body = await res.json();
    if (
      body &&
      typeof body.repo === "string" &&
      typeof body.kind === "string"
    ) {
      return { kind: body.kind, repo: canonicalRepoPath(body.repo) };
    }
    return null;
  } catch {
    return null;
  }
}

export async function assertServerCheckout(
  baseUrl,
  expectedKind,
  expectedRepo = repo,
) {
  const expected = canonicalRepoPath(expectedRepo);
  const actual = await serverCheckout(baseUrl);
  const origin = new URL(baseUrl).origin;
  if (!actual) {
    throw Error(
      `Refusing to use server on ${origin}: it did not report a checkout identity at /__sidereal-checkout (expected ${expectedKind} for ${expected}). Stop the other server or pass a free --port.`,
    );
  }
  if (actual.kind !== expectedKind || actual.repo !== expected) {
    throw Error(
      `Refusing to use server on ${origin}: it serves ${actual.kind} from ${actual.repo}, not ${expectedKind} from ${expected}. Stop the other checkout's server or pass a free --port.`,
    );
  }
  return actual;
}

/** Stop a child when this process ends for any reason, including a kill it cannot catch.
 * With `folder`, a new one of its own such as a browser profile, that goes too once the child has stopped. */
export function endWithUs(child, marker, folder) {
  // The watcher reads a pipe only we hold open, so our death is its end of file.
  const watcher = spawn(
    "/bin/sh",
    [
      "-c",
      'ours() { grep -qaF -- "$2" "/proc/$1/cmdline" 2>/dev/null; }; cat >/dev/null; ours "$1" "$2" && kill "$1"; ' +
        'for i in 1 2 3 4 5 6; do ours "$1" "$2" || break; sleep 0.5; done; ours "$1" "$2" && kill -9 "$1"; ' +
        // The browser's helpers may still write for a moment after it has gone.
        '[ -z "$3" ] || for i in 1 2 3; do rm -rf -- "$3"; sleep 1; done; :',
      "watcher",
      String(child.pid),
      marker,
      folder ?? "",
    ],
    { stdio: ["pipe", "ignore", "ignore"], detached: true },
  );
  watcher.unref();
  watcher.stdin.unref();
  // The child ended before us: the watcher only has the folder left to remove.
  child.once("exit", () => (folder ? watcher.stdin.end() : watcher.kill()));
}

export async function startHarness(port) {
  const base = `http://127.0.0.1:${port}/`;
  if (await up(base)) {
    await assertServerCheckout(base, "prefab-harness");
    return null;
  }
  const vite = spawn(
    process.execPath,
    [
      join(repo, "node_modules/vite/bin/vite.js"),
      "--config",
      "scripts/prefab-render-harness/vite.config.ts",
      "--port",
      String(port),
      "--strictPort",
    ],
    {
      cwd: repo,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  endWithUs(vite, "prefab-render-harness/vite.config.ts");
  vite.stderr.on("data", (d) => process.stderr.write(d));
  for (let i = 0; i < 120; i++) {
    if (vite.exitCode !== null) break;
    if (await up(base)) {
      try {
        await assertServerCheckout(base, "prefab-harness");
      } catch (error) {
        vite.kill();
        throw error;
      }
      return vite;
    }
    await sleep(250);
  }
  vite.kill();
  throw Error("Harness did not start on " + base);
}

/** WebGPU on the processor, for `launchChrome`. */
export const WEBGPU_FLAGS = [
  "--enable-unsafe-webgpu",
  "--use-webgpu-adapter=swiftshader",
  "--enable-features=Vulkan",
];

export async function launchChrome(width, height, flags = []) {
  const profile = mkdtempSync(join(tmpdir(), "prefab-capture-"));
  const chrome = spawn(
    chromium(),
    [
      "--headless",
      "--no-sandbox",
      "--hide-scrollbars",
      "--disable-dev-shm-usage",
      "--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
      `--window-size=${width},${height}`,
      `--user-data-dir=${profile}`,
      ...flags,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  endWithUs(chrome, profile, profile);
  const endpoint = await new Promise((ok, fail) => {
    let buf = "";
    const timer = setTimeout(
      () => fail(Error("chrome did not report a DevTools endpoint")),
      20000,
    );
    chrome.stderr.on("data", (d) => {
      buf += d;
      const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(buf);
      if (m) {
        clearTimeout(timer);
        ok(m[1]);
      }
    });
    chrome.on("exit", () => fail(Error("chrome exited: " + buf.slice(-500))));
  });
  return { chrome, endpoint, profile };
}

/** Minimal CDP session over the browser WebSocket with flattened page sessions. */
export async function cdp(endpoint) {
  const ws = new WebSocket(endpoint);
  await new Promise((ok, fail) => {
    ws.onopen = ok;
    ws.onerror = fail;
  });
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { ok, fail } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) fail(Error(JSON.stringify(msg.error)));
      else ok(msg.result);
    } else for (const l of listeners) l(msg);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((ok, fail) => {
      const mid = ++id;
      pending.set(mid, { ok, fail });
      ws.send(JSON.stringify({ id: mid, method, params, sessionId }));
    });
  return { send, on: (l) => listeners.push(l), close: () => ws.close() };
}
