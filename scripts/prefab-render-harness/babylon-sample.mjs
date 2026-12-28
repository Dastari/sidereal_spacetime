// One software-rendered record, for counts only. Each invocation must own its
// Vite process so the paired arm can never reuse the other Babylon installation.
import {
  cdp,
  launchChrome,
  sleep,
  startHarness,
  WEBGPU_FLAGS,
} from "./cdp.mjs";
import { existsSync } from "node:fs";
if (!existsSync(new URL("./babylon-bench/index.html", import.meta.url)))
  throw Error("This checkout needs the Babylon benchmark page");
const query = new URLSearchParams(
  process.argv[2] ?? "scene=D&quality=low&backend=webgl",
);
if (
  !/^[A-D]$/i.test(query.get("scene")) ||
  !["webgl", "webgpu"].includes(query.get("backend"))
)
  throw Error("Choose one scene and one backend");
query.set("sample", "1");
query.delete("audit");
const port = Number(process.env.BABYLON_BENCH_PORT ?? 5718);
if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === 3100)
  throw Error("Choose a free harness port");
process.env.NO_HMR = "1";
const vite = await startHarness(port);
if (!vite) throw Error("Choose a free BABYLON_BENCH_PORT");
let chrome, client;
try {
  const browser = await launchChrome(320, 180, [
    ...WEBGPU_FLAGS,
    "--use-vulkan=swiftshader",
    "--use-angle=vulkan",
    "--disable-vulkan-surface",
    "--disable-gpu-watchdog",
  ]);
  chrome = browser.chrome;
  client = await cdp(browser.endpoint);
  const { targetId } = await client.send("Target.createTarget", {
    url: "about:blank",
  });
  const { sessionId } = await client.send("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  const send = (method, params) => client.send(method, params, sessionId);
  // A shader failure can still leave a running scene with a deceptively low
  // draw count. Reject the record even if the renderer reaches first frame.
  let failure;
  client.on(({ method, params }) => {
    if (method === "Runtime.exceptionThrown")
      failure ??=
        params.exceptionDetails.exception?.description ??
        params.exceptionDetails.text;
    if (method === "Runtime.consoleAPICalled" && params.type === "error")
      failure ??= params.args
        .map((arg) => arg.value ?? arg.description)
        .join(" ")
        .slice(0, 500);
  });
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Page.navigate", {
    url: `http://127.0.0.1:${port}/babylon-bench/?${query}`,
  });
  const until = Date.now() + 420000;
  while (true) {
    if (Date.now() > until || chrome.exitCode !== null)
      throw Error("Benchmark stopped or timed out");
    await sleep(500);
    const { result } = await send("Runtime.evaluate", {
      expression: "window.__error || window.__bench",
      returnByValue: true,
    });
    if (failure) throw Error(failure);
    if (!result.value) continue;
    if (!result.value.frames) throw Error(String(result.value));
    console.log(
      JSON.stringify({
        candidate: process.env.SIDEREAL_BABYLON_CANDIDATE ?? "pinned",
        query: String(query),
        ...result.value,
      }),
    );
    break;
  }
} finally {
  client?.close();
  chrome?.kill();
  vite.kill();
}
