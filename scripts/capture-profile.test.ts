import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
// @ts-expect-error a plain script without types
import { endWithUs } from "./prefab-render-harness/cdp.mjs";

const profileFolder = () => {
  const folder = mkdtempSync(join(tmpdir(), "capture-profile-test-"));
  writeFileSync(join(folder, "data"), "x");
  return folder;
};
const gone = (folder: string) =>
  expect.poll(() => existsSync(folder), { timeout: 15000 }).toBe(false);
const sleeper = "setTimeout(() => {}, 60000)";

test("a browser that ends takes its profile with it", async () => {
  const folder = profileFolder();
  const child = spawn(process.execPath, ["-e", sleeper, folder]);
  endWithUs(child, folder, folder);
  expect(existsSync(folder)).toBe(true);
  child.kill();
  await gone(folder);
}, 20000);

test("a killed script leaves neither browser nor profile", async () => {
  const folder = profileFolder(),
    module = join(import.meta.dirname, "prefab-render-harness/cdp.mjs");
  const script = spawn(process.execPath, [
    "--input-type=module",
    "-e",
    `import { spawn } from "node:child_process";
     import { writeFileSync } from "node:fs";
     import { endWithUs } from ${JSON.stringify(module)};
     const folder = ${JSON.stringify(folder)};
     const child = spawn(process.execPath, ["-e", ${JSON.stringify(sleeper)}, folder], { stdio: "ignore" });
     endWithUs(child, folder, folder);
     writeFileSync(folder + "/pid", String(child.pid));
     setTimeout(() => {}, 60000);`,
  ]);
  await expect
    .poll(() => existsSync(join(folder, "pid")), { timeout: 15000 })
    .toBe(true);
  const pid = readFileSync(join(folder, "pid"), "utf8");
  script.kill("SIGKILL");
  await gone(folder);
  expect(existsSync(`/proc/${pid}`)).toBe(false);
}, 40000);
