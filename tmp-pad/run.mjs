// One page with the game's own scene that stays open; runs cmd/*.js until cmd/stop or the limit.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
const repo = process.env.REPO;
const { cdp, launchChrome, sleep, startHarness } = await import(repo + "/scripts/prefab-render-harness/cdp.mjs");
const [name = "a", port = "5561", query = "prefab=fed.s.wren&interior=1", size = "1280x720", minutes = "50"] = process.argv.slice(2);
const T = process.env.WORK ?? "/mnt/bulk/renders/landing-pads/film", cmd = `${T}/cmd`, out = `${T}/out`, log = `${T}/${name}.log`;
mkdirSync(cmd, { recursive: true }); rmSync(cmd + "/stop", { force: true }); writeFileSync(log, "");
const t0 = Date.now(), say = (...v) => appendFileSync(log, ((Date.now() - t0) / 1000).toFixed(1) + " " + v.map((x) => typeof x === "string" ? x : JSON.stringify(x)).join(" ") + "\n");
const [W, H] = size.split("x").map(Number);
const vite = await startHarness(Number(port)); const { chrome, endpoint, profile } = await launchChrome(W, H);
try {
  const s = await cdp(endpoint), { targetId } = await s.send("Target.createTarget", { url: "about:blank" }), { sessionId } = await s.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (m, p) => s.send(m, p, sessionId);
  s.on((m) => { if (m.method === "Runtime.exceptionThrown") say("EXCEPTION", String(m.params.exceptionDetails.exception?.description).slice(0, 600)); if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") say("console", m.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 900)); });
  const ev = async (expression) => { const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
  await send("Runtime.enable"); await send("Page.enable"); await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  // Changed files must not reload the page while it is in use.
  await send("Page.addScriptToEvaluateOnNewDocument", { source: "window.WebSocket = class extends EventTarget { constructor() { super(); this.readyState = 0; } send() {} close() {} };" });
  const load = async (query) => { const t1 = Date.now();
    // The first visit may find packages that vite still has to prepare, and then two copies meet: come again.
    for (let visit = 1; ; visit++) { await send("Page.navigate", { url: `http://127.0.0.1:${port}/pad-film.html?${query}` }); await sleep(1500); let r; const t2 = Date.now();
      for (;;) { r = await ev("window.__error ? 'ERR ' + __error : !!window.__ready").catch(() => false); if (r === true) return; if (typeof r === "string") break; if (Date.now() - t2 > 150000) { r = "slow"; break; } await sleep(500); }
      say("visit", visit, r.slice(0, 200)); if (visit === 7) throw Error(r); await sleep(3000); } };
  await load(query);
  const shot = async (n, q = 92) => { const png = n.endsWith(".png"); mkdirSync((out + "/" + n).replace(/\/[^/]*$/, ""), { recursive: true }); writeFileSync(`${out}/${n}`, Buffer.from((await send("Page.captureScreenshot", png ? { format: "png" } : { format: "jpeg", quality: q })).data, "base64")); };
  say("READY"); const Fn = Object.getPrototypeOf(async () => {}).constructor;
  while (Date.now() - t0 < Number(minutes) * 60000 && !existsSync(cmd + "/stop")) { const next = readdirSync(cmd).filter((f) => f.endsWith(".js")).sort()[0]; if (!next) { await sleep(250); continue; }
    try { const r = await new Fn("ev", "shot", "sleep", "say", "send", "readFileSync", "load", readFileSync(cmd + "/" + next, "utf8"))(ev, shot, sleep, say, send, readFileSync, load); say("DONE", next, r ?? ""); } catch (e) { say("FAILED", next, String(e.stack ?? e).slice(0, 900)); }
    renameSync(cmd + "/" + next, cmd + "/" + next + ".done"); }
} catch (e) { say("FAILED", String(e.stack ?? e).slice(0, 900)); process.exitCode = 1; }
finally { chrome.kill(); vite?.kill(); await sleep(300); rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); say("closed"); }
