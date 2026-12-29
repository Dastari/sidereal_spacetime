/** Keeps one browser with the class L plan open; `ask.mjs` talks to it. Ends by itself after an hour. */
import { writeFileSync } from "node:fs";
import {
  cdp,
  launchChrome,
  sleep,
  startHarness,
} from "../prefab-render-harness/cdp.mjs";
const [, , name, query] = process.argv;
const port = name === "in" ? 5389 : 5388;
const vite = await startHarness(port);
const { chrome, endpoint } = await launchChrome(2400, 1200);
const s = await cdp(endpoint);
const { targetId } = await s.send("Target.createTarget", {
  url: "about:blank",
});
const { sessionId } = await s.send("Target.attachToTarget", {
  targetId,
  flatten: true,
});
await s.send(
  "Emulation.setDeviceMetricsOverride",
  { width: 2400, height: 1200, deviceScaleFactor: 1, mobile: false },
  sessionId,
);
await s.send(
  "Page.navigate",
  {
    url: `http://127.0.0.1:${port}/game.html?prefab=fed.l.bastion-plan&w=2400&h=1200&${query}`,
  },
  sessionId,
);
writeFileSync(
  `/tmp/shipwindow-${name}.json`,
  JSON.stringify({ endpoint, targetId }),
);
process.on("SIGTERM", () => {
  chrome.kill();
  vite?.kill();
  process.exit(0);
});
await sleep(3600_000);
chrome.kill();
vite?.kill();
process.exit(0);
