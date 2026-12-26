/** Real client, throwaway database: create, switch, customise, reconnect, enter. */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { cdp, launchChrome, sleep } from "__REPO__/scripts/prefab-render-harness/cdp.mjs";
const out = "__REPO__/tmp-pad/play/shots";
mkdirSync(out, { recursive: true });
const { chrome, endpoint, profile } = await launchChrome(1280, 720);
const started = Date.now();
const say = (...v) => console.log(((Date.now() - started) / 1000).toFixed(1), ...v);
try {
  const client = await cdp(endpoint);
  const { targetId } = await client.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await client.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (m, p) => client.send(m, p, sessionId);
  client.on((msg) => {
    if (msg.method === "Runtime.exceptionThrown") say("EXCEPTION", msg.params.exceptionDetails.exception?.description?.slice(0, 500));
    if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") say("console", msg.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 300));
  });
  const ev = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  for (const d of ["Runtime", "Page", "Network"]) await send(d + ".enable");
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Emulation.setDeviceMetricsOverride", { width: 1024, height: 640, deviceScaleFactor: 1, mobile: false });
  await send("Network.setBlockedURLs", { urls: ["*/src/main.tsx*"] });
  // The software renderer stalls the page until the server drops it. Draw the 3D scene only on request.
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `for (const P of [WebGL2RenderingContext.prototype, WebGLRenderingContext.prototype]) { const v = P.viewport; P.viewport = function (x, y, w, h) { this.small = w * h <= 520 * 520; return v.call(this, x, y, w, h); }; } for (const P of [WebGL2RenderingContext.prototype, WebGLRenderingContext.prototype]) for (const m of ["drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced", "drawRangeElements"]) { const f = P[m]; if (f) P[m] = function (...a) { if (window.gl3d || this.small) return f.apply(this, a); }; }` });
  const root = process.cwd();
  const size = async (width, height) => { await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(900); };
  const open = async () => {
  await send("Page.navigate", { url: "http://[::1]:5817/" });
  await sleep(1500);
  await ev(`(async () => {
    const [{ startCanvasClient }, layout] = await Promise.all([import("/src/canvas-entry.ts"), import("/@fs${root}/packages/canvas-ui/src/entry-layout.ts")]);
    const { CanvasUI } = await import("/@fs${root}/packages/canvas-ui/src/toolkit.ts");
    const { DbConnection } = await import("/@fs${root}/packages/net/src/generated/index.ts"); const make = DbConnection.builder;
    DbConnection.builder = function (...a) { const b = make.apply(this, a), build = b.build; b.build = (...v) => (window.conn = build.apply(b, v)); return b; };
    window.uis = new Set(); const p = CanvasUI.prototype.paint;
    CanvasUI.prototype.paint = function (...a) { window.uis.add(this); return p.apply(this, a); };
    document.body.style.margin = "0";
    window.log = []; let lastB = "", lastT = "";
    window.onBubble = (b, r, lines, o) => { const t = window.tipRect && performance.now() - window.tipAt < 1500 ? window.tipRect : null; window.bub = { id: b.id, r, x: b.x, y: b.y, at: performance.now(), text: b.text, shown: b.shown }; const hit = r && t && r.x < t.x + t.w && t.x < r.x + r.w && r.y < t.y + t.h && t.y < r.y + r.h; const key = b.id + b.text + !!r + !!hit; if (key !== lastB) { lastB = key; window.log.push([Math.round(performance.now()), hit ? "OVERLAP" : r ? "says" : "HIDDEN", b.id, b.text, r && [r.x, r.y, r.w, r.h].map(Math.round), "head", Math.round(b.x), Math.round(b.y), "tip", t && [t.x, t.y, t.w, t.h].map(Math.round)]); } };
    window.onTip = (p, r) => { window.tipProps = p; window.tipRect = r; window.tipAt = performance.now(); window.tipName = p.name; const key = p.name + p.brief + (p.anchor ? "" : "dock"); if (key !== lastT) { lastT = key; window.log.push([Math.round(performance.now()), "tip", p.name, p.brief ? "brief" : "full", p.rows.map((q) => q.label).join("/"), r && [r.x, r.y, r.w, r.h].map(Math.round)]); } };
    window.k = layout.entryScale(innerWidth, innerHeight);
    window.client = startCanvasClient(document.getElementById("root")); window.siderealStarted?.();
  })()`);
  };
  // A cold dev server reloads while it finds packages: load the renderer until it holds.
  for (let i = 0; i < 12; i++) { await send("Page.navigate", { url: "http://[::1]:5817/" }); await sleep(2000);
    const r = await ev(`(async () => { window.siderealStarted?.(); for (const p of ["/src/canvas-entry.ts", "/src/game-root.ts", "/src/character-roster.ts", "/src/auth-session.ts", "/@fs${root}/packages/render/src/index.ts", "/@fs${root}/packages/net/src/generated/index.ts"]) await import(p); return "warm"; })()`).catch((e) => String(e).slice(0, 160)); say("warm-up", r); if (r === "warm") break; await sleep(4000); }
  await open();
  const snap = () => ev("client.snapshot()");
  const until = async (label, test, seconds = 90) => {
    for (const end = Date.now() + seconds * 1000; ; await sleep(150)) {
      const s = await snap();
      if (test(s)) { say("ok", label); return s; }
      if (Date.now() > end) { await shot("stuck"); throw Error("Timed out: " + label + " " + JSON.stringify({ ...s, controls: s.controls.map((c) => c.id + (c.disabled ? "!" : "")) })); }
    }
  };
  const shot = async (name) => writeFileSync(`${out}/${name}.png`, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
  const has = (id, on = true) => (s) => s.controls.some((c) => c.id === id && (!on || !c.disabled));
  const press = async (id) => {
    const s = await until(id, has(id), 40);
    const { rect: r } = s.controls.find((c) => c.id === id);
    const k = await ev("k");
    const at = { x: (r.x + r.w / 2) * k, y: (r.y + r.h / 2) * k, button: "left", clickCount: 1 };
    await send("Input.dispatchMouseEvent", { ...at, type: "mouseMoved", button: "none" });
    await send("Input.dispatchMouseEvent", { ...at, type: "mousePressed" });
    await send("Input.dispatchMouseEvent", { ...at, type: "mouseReleased" });
    await sleep(250);
  };
  const type = async (text) => {
    for (const key of text) {
      await send("Input.dispatchKeyEvent", { type: "keyDown", key, text: key, code: "Key" + key.toUpperCase() });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key });
    }
  };
  const slots = (n) => (s) => s.mode === "select" && s.controls.filter((c) => /^slot-(?!new)/.test(c.id)).length === n;
  await until("sign-in", (s) => s.state === "sign-in");
  await press("development");
  await until("empty account opens creation", (s) => s.state === "character" && s.mode === "create");
  await press("randomise");
  await press("character-name");
  await type("Fixture One");
  await press("create-character");
  await until("first character", slots(1));
  await until("play is ready", has("enter-world"));
  await sleep(6000);
  await shot("roster");
  // A small ship with missiles, given before the first entry, so only it is built.
  const op = (...a) => execFileSync("npx", ["tsx", "__REPO__/tmp-pad/play/op.mts", ...a.map(String)], { encoding: "utf8" });
  const sql = (q) => op("sql", q), call = (r, ...a) => op("call", r, ...a.map((v) => JSON.stringify(v))), place = (...a) => op("keystone", ...a);
  const me = /"([0-9a-f-]{36})"/.exec(sql("select id from character"))[1];
  await press("enter-world");
  await sleep(800);
  await shot("entering");
  await until("world", (v) => v.state === "world", 700);
  await sleep(4000);
  await shot("world");
  // Then follow command files put in __REPO__/tmp-pad/play/cmd, for as long as they keep coming.
  const hits = () => ev(`(() => { const u = [...uis].filter((u) => u.canvas?.isConnected).pop(); return u ? u.hits.map((h) => ({ id: h.id, label: h.label, disabled: !!h.disabled, ...h.rect })) : []; })()`);
  const down = (code) => send("Input.dispatchKeyEvent", { type: "keyDown", key: /^Key/.test(code) ? code[3].toLowerCase() : code, code }), up = (code) => send("Input.dispatchKeyEvent", { type: "keyUp", key: /^Key/.test(code) ? code[3].toLowerCase() : code, code });
  const J = (e) => ev(`JSON.stringify(${e}, (_, v) => typeof v === "bigint" ? Number(v) : v)`).then((s) => JSON.parse(s ?? "null"));
  const key = async (code, ms = 60) => { const key = /^Key/.test(code) ? code[3].toLowerCase() : code; await send("Input.dispatchKeyEvent", { type: "keyDown", key, code }); await sleep(ms); await send("Input.dispatchKeyEvent", { type: "keyUp", key, code }); await sleep(900); };
  const mouse = async (x, y, down = true) => { await send("Input.dispatchMouseEvent", { x, y, type: "mouseMoved", button: "none" }); await sleep(120); if (down) { await send("Input.dispatchMouseEvent", { x, y, type: "mousePressed", button: "left", clickCount: 1 }); await send("Input.dispatchMouseEvent", { x, y, type: "mouseReleased", button: "left", clickCount: 1 }); } await sleep(900); };
  const scale = () => ev("(() => { const u = [...uis].filter((u) => u.canvas?.isConnected).pop(); return u.canvas.clientWidth / u.width; })()");
  const click = async (id) => { const h = (await hits()).reverse().find((h) => h.id === id); if (!h) { say("no control", id); return false; } const f = await scale(); await mouse((h.x + h.w / 2) * f, (h.y + h.h / 2) * f); return true; };
  const ids = async () => say((await hits()).map((h) => h.id + (h.disabled ? "!" : "")).join(" "));
  const wait = async (what, test, seconds = 60) => { for (const end = Date.now() + seconds * 1000; ; await sleep(250)) { const h = await hits(); if (test(h)) { say("ok", what); return true; } if (Date.now() > end) { say("NOT", what); return false; } } };
  const draw3d = (on) => ev("window.gl3d = " + !!on);
  const see = async (re) => say((await hits()).filter((h) => re.test(h.id)).map((h) => h.id + "=" + h.label + (h.disabled ? "!" : "")).join(" | "));
  const dir = "__REPO__/tmp-pad/play/cmd"; mkdirSync(dir, { recursive: true });
  const AsyncFunction = (async () => {}).constructor;
  for (let last = Date.now(); Date.now() - last < 1500000; await sleep(300)) {
    const f = readdirSync(dir).filter((f) => f.endsWith(".js")).sort()[0];
    if (!f) continue;
    const code = readFileSync(dir + "/" + f, "utf8"); renameSync(dir + "/" + f, dir + "/" + f + ".done");
    say("==", f);
    try { await new AsyncFunction("ev", "send", "size", "hits", "key", "mouse", "click", "ids", "shot", "say", "sleep", "call", "sql", "wait", "draw3d", "see", "place", "me", "down", "up", "J", "op", code)(ev, send, size, hits, key, mouse, click, ids, shot, say, sleep, call, sql, wait, draw3d, see, place, me, down, up, J, op); } catch (e) { say("ERR", String(e)); }
    last = Date.now(); say("done", f); if (existsSync(dir + "/stop")) break;
  }
  await ev("client.dispose()");
} catch (e) {
  console.error(String(e));
  process.exitCode = 1;
} finally {
  chrome.kill();
  await sleep(200);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
