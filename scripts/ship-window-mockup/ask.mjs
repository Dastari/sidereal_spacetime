/** node ask.mjs NAME [WIDTH HEIGHT] < script : runs a script in the open page, prints what it returns. */
import { readFileSync, writeFileSync } from "node:fs";
import { cdp, sleep } from "../prefab-render-harness/cdp.mjs";
const [, , name, width, height] = process.argv;
const { endpoint, targetId } = JSON.parse(
  readFileSync(`/tmp/shipwindow-${name}.json`),
);
const s = await cdp(endpoint);
const { sessionId } = await s.send("Target.attachToTarget", {
  targetId,
  flatten: true,
});
const run = async (expression) => {
  const r = await s.send(
    "Runtime.evaluate",
    { expression, awaitPromise: true, returnByValue: true },
    sessionId,
  );
  if (r.exceptionDetails)
    throw Error(
      r.exceptionDetails.exception?.description ?? r.exceptionDetails.text,
    );
  return r.result.value;
};
if (width)
  await s.send(
    "Emulation.setDeviceMetricsOverride",
    { width: +width, height: +height, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
for (let i = 0; i < 400; i++) {
  if (await run("window.__prefabReady===true").catch(() => false)) break;
  await sleep(250);
}
globalThis.shoot = async (file) =>
  writeFileSync(
    file,
    Buffer.from(
      (await s.send("Page.captureScreenshot", { format: "png" }, sessionId))
        .data,
      "base64",
    ),
  );
const code = readFileSync(0, "utf8");
const steps = code.split(/^---shot (.*)$/m);
for (let i = 0; i < steps.length; i += 2) {
  if (steps[i].trim()) {
    const v = await run(`(async()=>{${steps[i]}})()`);
    if (v !== undefined)
      console.log(typeof v === "string" ? v : JSON.stringify(v));
  }
  if (steps[i + 1]) await shoot(steps[i + 1].trim());
}
s.close();
process.exit(0);
