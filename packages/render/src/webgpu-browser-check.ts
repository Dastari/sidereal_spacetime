/**
 * Test-only: gives WebGPU shaders to a real browser, which is stricter than the compilers inside Babylon
 * (#1688). Always on GitHub. Here: `BROWSER_SHADERS=1 npx vitest run packages/render/src/webgpu-shaders.test.ts`.
 * Needs Chrome, or the browser of `npx playwright install chromium-headless-shell`; no graphics card.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

export const browserWanted = !!(process.env.CI || process.env.BROWSER_SHADERS);

function browser() {
  const cache = join(homedir(), ".cache/ms-playwright"),
    found = [
      process.env.CHROME,
      "/usr/bin/google-chrome",
      ...(existsSync(cache) ? readdirSync(cache) : []).map((dir) =>
        join(cache, dir, "chrome-headless-shell-linux64/chrome-headless-shell"),
      ),
    ].find((path) => path && existsSync(path));
  if (!found) throw Error("No Chrome found to check the shaders with");
  return found;
}

/** Runs in the page. The first answer is of a shader that is wrong on purpose. */
const page = `<script type=module>
const answer = async () => {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw Error("this browser has no WebGPU adapter");
  const device = await adapter.requestDevice({ requiredFeatures: [...adapter.features] });
  device.onuncapturederror = () => {};
  const refused = async (code) => {
    const { messages } = await device.createShaderModule({ code }).getCompilationInfo(),
      bad = messages.find((m) => m.type === "error");
    return bad ? bad.message + "\\n" + (code.split("\\n")[bad.lineNum - 1] ?? "").slice(0, 300) : "";
  };
  return Promise.all(["fn wrong( {", ...(await (await fetch("/modules")).json())].map(refused));
};
fetch("/answer", { method: "POST", body: JSON.stringify(await answer().catch((e) => String(e))) });
</script>`;

/** What the browser says of each shader; empty when it takes it. */
export async function askBrowser(modules: readonly string[]) {
  const profile = mkdtempSync(join(tmpdir(), "browser-shaders-"));
  let tell!: (answer: string) => void;
  const told = new Promise<string>((done) => (tell = done));
  const server = createServer((request, response) => {
    if (request.url === "/modules") response.end(JSON.stringify(modules));
    else if (request.url === "/answer") {
      let body = "";
      request.on("data", (part) => (body += part));
      request.on("end", () => (response.end(), tell(body)));
    } else response.setHeader("content-type", "text/html").end(page);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const child = spawn(
    browser(),
    [
      ...["--headless", "--no-sandbox", "--no-first-run"],
      ...["--disable-dev-shm-usage", `--user-data-dir=${profile}`],
      ...["--enable-unsafe-webgpu", "--use-webgpu-adapter=swiftshader"],
      ...["--enable-unsafe-swiftshader", "--enable-features=Vulkan"],
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    ],
    { stdio: "ignore" },
  );
  const gone = new Promise<void>((done) => child.once("close", () => done()));
  try {
    const answer: unknown = JSON.parse(
      await Promise.race([
        told,
        gone.then(() => '"the browser ended without an answer"'),
      ]),
    );
    if (!Array.isArray(answer)) throw Error(String(answer));
    const [control, ...rest] = answer as string[];
    if (!control) throw Error("The browser took a shader that is wrong");
    return rest;
  } finally {
    child.kill("SIGKILL");
    await gone;
    server.close();
    server.closeAllConnections();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}
