/** Real client, throwaway database: create, switch, customise, reconnect, enter. */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { execFile, execFileSync } from "node:child_process";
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

  // A film of a fight on a computer without a graphics card: from a moment on the page lives in its own time, one
  // step for each picture. What the server says is kept with the moment it came, and told when the page is there.
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
    const RP = performance.now.bind(performance), RD = Date.now.bind(Date), raf = window.requestAnimationFrame.bind(window), wall = RD() - RP();
    const S = window.__slow = { on: false, step: 40, v: 0, queue: [], film: null, shots: [], done: 0 };
    S.lag = 0; const now = () => (S.on ? S.v : RP() - S.lag); const at = () => RP() - S.lag;
    performance.now = now; Date.now = () => Math.round(wall + now() + S.lag); S.real = RP;
    const RWS = window.WebSocket;
    window.WebSocket = class extends RWS {
      set onmessage(f) { super.onmessage = f && ((e) => { if (S.on && S.hold) S.queue.push([at(), () => f.call(this, e)]); else f.call(this, e); }); }
      addEventListener(t, f, o) { super.addEventListener(t, t === "message" ? (e) => { if (S.on && S.hold) S.queue.push([at(), () => f.call(this, e)]); else f.call(this, e); } : f, o); }
    };
    let calls = [], n = 0, asked = false;
    window.requestAnimationFrame = (f) => { calls.push([++n, f]); if (!asked) { asked = true; raf(tick); } return n; };
    window.cancelAnimationFrame = (id) => { calls = calls.filter(([k]) => k !== id); };
    const tick = () => { asked = false;
      // First the fight itself, as fast as the server runs it; then its pictures, however long they take.
      if (S.on && S.hold && at() < S.until + 200) { asked = true; raf(tick); return; }
      if (S.on) { S.v += S.step; while (S.queue.length && S.queue[0][0] <= S.v) S.queue.shift()[1](); if (S.v >= S.until) { S.on = false; S.film = null; S.lag = RP() - S.v; while (S.queue.length) S.queue.shift()[1](); } }
      const run = calls; calls = []; const t = now(); for (const [, f] of run) try { f(t); } catch (e) { console.error(String(e && e.stack || e)); } };
    const c = document.createElement("canvas");
    window.__shot = (from) => { if (!S.on || !S.film || S.v < S.next) return; S.next = S.v + S.every - 1; c.width = from.width; c.height = from.height; c.getContext("2d").drawImage(from, 0, 0);
      const o = { data: null }; S.shots.push(o); S.open = (S.open || 0) + 1; c.toBlob((b) => b.arrayBuffer().then((a) => { let t = ""; const u = new Uint8Array(a); for (let k = 0; k < u.length; k += 32768) t += String.fromCharCode(...u.subarray(k, k + 32768)); o.data = btoa(t); S.open--; }), "image/jpeg", 0.92); };
    /** Seconds of the game, milliseconds between two steps and between two pictures. */
    window.__roll = (seconds, step = 40, every = step, hold = true) => { const v = at(); Object.assign(S, { v, step, every, hold, next: 0, shots: [], film: true, until: v + seconds * 1000, on: true }); };
  })()` });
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
  await ev(`(async () => { const q = await import("/@fs${root}/packages/render/src/quality-presets.ts"), r = await import("/@fs${root}/packages/render/src/render-quality.ts");
    r.writeRenderQuality(localStorage, { ...q.QUALITY.medium, renderScale: 1, scrap: true, shadows: 1, fogMotion: q.QUALITY.low.fogMotion, cameras: 0, screens: 0 }); return localStorage.getItem(r.RENDER_QUALITY_STORAGE_KEY); })()`).then((v) => say("quality", v));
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
  for (let i = 0; i < 6; i++) { const v = await until("page", (v) => has("background-next")(v) || has("confirm-character")(v), 40); const last = has("confirm-character")(v); try { await press(last ? "confirm-character" : "background-next"); } catch (e) { if (last) throw e; continue; } await sleep(700); if (last) break; }
  await until("first character", (s) => s.mode === "select" && has("enter-world")(s));
  await until("play is ready", has("enter-world"));
  await sleep(6000);
  await shot("roster");
  // A small ship with missiles, given before the first entry, so only it is built.
  const op = (...a) => execFileSync("npx", ["tsx", "__REPO__/tmp-pad/play/op.mts", ...a.map(String)], { encoding: "utf8" });
  /** Without holding up the film. */
  const opx = (...a) => new Promise((done) => execFile("npx", ["tsx", "__REPO__/tmp-pad/play/op.mts", ...a.map(String)], (e, o) => { if (e) say("ERR op", a[0], String(e).slice(0, 300)); done(o); }));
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

  /** Films so many seconds of the game while `during` acts in real time; the pictures go to shots/NAME-0001.jpg. */
  const film = async (name, seconds, during, step = 40, every = step, hold = true) => {
    await ev("window.gl3d = true"); await sleep(1500);
    const t0 = Date.now(); await ev(`__roll(${seconds}, ${step}, ${every}, ${hold})`);
    const acts = Promise.resolve(during?.((ms) => sleep(Math.max(0, t0 + ms - Date.now())))).catch((e) => say("ERR during", String(e)));
    let n = 0, fresh = Date.now(); mkdirSync(out + "/" + name, { recursive: true });
    for (;;) { await sleep(1500); const [got, on, open] = await J("(() => { const S = __slow, k = S.shots.findIndex((x) => !x.data), m = Math.min(12, k < 0 ? S.shots.length : k); return [S.shots.splice(0, m).map((x) => x.data), S.on, S.open || 0]; })()");
      for (const b of got) writeFileSync(out + "/" + name + "/" + String(n++).padStart(4, "0") + ".jpg", Buffer.from(b, "base64"));
      if (got.length) fresh = Date.now(); if (Date.now() - fresh > 90000) { say("ERR film stands still", JSON.stringify(await J("({ on: __slow.on, v: __slow.v, until: __slow.until, open: __slow.open, left: __slow.shots.length, queue: __slow.queue.length })"))); await ev("__slow.on = false"); break; }
      if (n % 60 < 12) say(name, n, "pictures"); if (!on && !open && !got.length) break; }
    await acts; await ev("window.gl3d = false"); say(name, n, "pictures,", Math.round((Date.now() - t0) / Math.max(1, n)), "ms each");
  };
  const dir = "__REPO__/tmp-pad/play/cmd"; mkdirSync(dir, { recursive: true });
  const AsyncFunction = (async () => {}).constructor;
  for (let last = Date.now(); Date.now() - last < 1500000; await sleep(300)) {
    const f = readdirSync(dir).filter((f) => f.endsWith(".js")).sort()[0];
    if (!f) continue;
    const code = readFileSync(dir + "/" + f, "utf8"); renameSync(dir + "/" + f, dir + "/" + f + ".done");
    say("==", f);
    try { await new AsyncFunction("ev", "send", "size", "hits", "key", "mouse", "click", "ids", "shot", "say", "sleep", "call", "sql", "wait", "draw3d", "see", "place", "me", "down", "up", "J", "op", "press", "film", "opx", code)(ev, send, size, hits, key, mouse, click, ids, shot, say, sleep, call, sql, wait, draw3d, see, place, me, down, up, J, op, press, film, opx); } catch (e) { say("ERR", String(e)); await shot("error"); break; }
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
