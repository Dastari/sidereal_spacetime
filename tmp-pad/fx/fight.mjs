/** The load of a whole fight by kind of effect: draws, triangles, layers, bytes, shaders, script time.
 *   node fight.mjs OUT_DIR --only helm,close,core --size 960x540 [--query "&quality=low"] [--pictures] */
import { mkdirSync, writeFileSync } from "node:fs";
import { cdp, launchChrome, sleep, startHarness } from "../../scripts/prefab-render-harness/cdp.mjs";
const [out, ...rest] = process.argv.slice(2),
  option = (n, f) => (rest.includes(`--${n}`) ? rest[rest.indexOf(`--${n}`) + 1] : f),
  port = Number(option("port", 5463)), only = option("only", "helm").split(","),
  [width, height] = option("size", "960x540").split("x").map(Number);
mkdirSync(out, { recursive: true });
process.env.NO_HMR = "1";
const vite = await startHarness(port), { chrome, endpoint } = await launchChrome(width, height);
try {
  const client = await cdp(endpoint),
    { targetId } = await client.send("Target.createTarget", { url: "about:blank" }),
    { sessionId } = await client.send("Target.attachToTarget", { targetId, flatten: true }),
    send = (m, p) => client.send(m, p, sessionId),
    run = async (expression) => {
      const r = await Promise.race([send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }), sleep(240_000).then(() => { throw Error("No picture after: " + expression.slice(0, 90)); })]);
      if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description);
      return r.result.value;
    };
  client.on((m) => { if (m.method === "Runtime.exceptionThrown") console.log(m.params.exceptionDetails.exception?.description); if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") console.log("ERR", m.params.args.map((a) => a.value).join(" ").slice(0, 300)); });
  await send("Runtime.enable"); await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: `http://127.0.0.1:${port}/effects.html?w=${width}&h=${height}${option("query", "")}` });
  for (let i = 0; !(await run("!!window.__ready || !!window.__error")); i++) { if (i > 1200) throw Error("Never ready"); await sleep(500); }
  console.log("ready", (await run("window.__error")) ?? "");
  await run(`(() => {
    const engine = __scene.getEngine(), gl = engine._gl, real = Performance.prototype.now.bind(performance);
    const M = window.__m = { on: false }; let cur = null, passes = [];
    M.clear = () => { M.draws = {}; M.list = {}; M.bytes = {}; M.gl = {}; M.linked = 0; passes = M.passes = {}; };
    M.clear();
    let P = Object.getPrototypeOf(__scene.meshes.find((m) => m.getClassName() === "Mesh"));
    while (P && !Object.hasOwn(P, "render")) P = Object.getPrototypeOf(P);
    const old = P.render; P.render = function (...x) { const was = cur; cur = this; try { return old.apply(this, x); } finally { cur = was; } };
    M.kind = (m) => {
      if (!m) return "whole picture";
      const n = m.name, role = m.metadata?.role ?? "", up = []; for (let p = m; p; p = p.parent) up.push(p.name);
      const all = up.join(" ");
      if (n === "ship-salvos") return "fight batch";
      if (/shield|bubble/.test(n)) return "shield " + n.replace(/[0-9a-f-]{6,}/g, "").slice(0, 24);
      if (/torn/.test(n)) return "torn hull";
      if (/ship-bones|litter|floor-/.test(all)) return "wreck inside";
      if (/wound|hole|stump|soot|scorch|torn-metal/.test(all)) return "holes and stumps";
      if (/piece|drift|debris/.test(all)) return "pieces that fly off";
      if (/exhaust|plume|flame|jet|wake/.test(all)) return "engine flames";
      if (/rock|asteroid/.test(all)) return "asteroids";
      if (/lamp|light|glow|halo/.test(n)) return "ship lamps";
      if (/sky|star|dust|fog|nebula|sun|planet|galaxy/.test(all)) return "sky: " + n.slice(0, 20);
      if (/tube|missile/.test(n)) return "tubes";
      if (role === "remote" || /formation|relief|proxy|compact|fed\\.|rj\\.|au\\.|cw\\.|ind\\.|cry\\./.test(all)) return "ships";
      return "other: " + n.replace(/[0-9a-f-]{8,}/g, "#").slice(0, 34);
    };
    const add = (o, k, ...v) => { const a = (o[k] ??= v.map(() => 0)); v.forEach((x, i) => (a[i] += x)); };
    const tri = (mode, count) => mode === 4 ? count / 3 : mode === 5 || mode === 6 ? Math.max(0, count - 2) : 0;
    const blend = () => gl.isEnabled(gl.BLEND);
    for (const [f, at, many] of [["drawElements", 1], ["drawArrays", 2], ["drawElementsInstanced", 1, 4], ["drawArraysInstanced", 2, 3]]) {
      const fn = gl[f]; gl[f] = function (...x) { if (M.on) { const t = tri(x[0], x[at]) * (many ? x[many] : 1), k = M.kind(cur); add(M.draws, k, 1, t, blend() ? 1 : 0); if (cur) { const up = []; for (let p = cur.parent; p; p = p.parent) up.unshift(p.name); add(M.list, k + ' || ' + (up.join(' > ') || '-') + ' || ' + cur.name + ' || ' + (cur.material?.name ?? ''), 1, t); } add(M.passes, engine._currentRenderTarget?.label ?? engine._currentRenderTarget?.texture?.label ?? (engine._currentRenderTarget ? "target " + engine._currentRenderTarget.width : "screen"), 1, t); } return fn.apply(this, x); };
    }
    const from = () => { const l = new Error().stack.split("\\n").slice(3).filter((x) => !/node_modules|\\.vite|babylon/.test(x)); return (l[0] ?? "babylon").trim().replace(/^at /, "").replace(/http[^ ]*src\\//, "").replace(/\\?[^:)]*/, "").replace(/:\\d+\\)?$/, "").slice(0, 70); };
    for (const f of ["bufferData", "bufferSubData", "texSubImage2D", "texImage2D", "texSubImage3D"]) {
      const fn = gl[f]; gl[f] = function (...x) { if (M.on) { let n = 0; const d = x.find((y) => ArrayBuffer.isView(y) || y instanceof ArrayBuffer); if (d) n = f === "bufferSubData" && x[4] !== undefined ? x[4] * d.BYTES_PER_ELEMENT : d.byteLength; else if (f === "bufferData" && typeof x[1] === "number") n = 0; if (n > 0) add(M.bytes, f.slice(0, 9) + " " + from(), 1, n); } return fn.apply(this, x); };
    }
    const link = gl.linkProgram; gl.linkProgram = function (p) { M.linked++; M.names?.push(M.kind(cur) + "/" + (cur?.material?.name ?? "")); return link.call(this, p); };
    // The see-through pieces of the shared batch: whose they are, how many, and over how much of the picture.
    const GX = 96, GY = 54, SHAPES = "Tracer Flash Beam Missile Trail Shell Shield Shock Wake Smoke ShieldSurface Fire Chip Burn Gas Billow Wash".split(" ");
    M.batch = () => {
      const mesh = __scene.getMeshByName("ship-salvos"); if (!mesh || !mesh.isEnabled()) return { strips: 0, layers: 0, most: 0, kinds: {} };
      const data = window.__vertices, n = mesh.subMeshes[0].indexCount / 6, w = mesh.computeWorldMatrix(true).multiply(__scene.getTransformMatrix()).m;
      const grid = new Uint16Array(GX * GY), kinds = {};
      let sum = 0, tiny = 0, faint = 0, outside = 0;
      for (let i = 0; i < n; i++) {
        const q = [], strength = Math.max(...[0, 1, 2, 3].map((k) => data[i * 40 + k * 10 + 8])), shape = data[i * 40 + 9];
        for (let k = 0; k < 4; k++) { const o = i * 40 + k * 10, [x, y, z] = [data[o], data[o + 1], data[o + 2]], W = x * w[3] + y * w[7] + z * w[11] + w[15]; q.push([((x * w[0] + y * w[4] + z * w[8] + w[12]) / W * .5 + .5) * GX, (.5 - (x * w[1] + y * w[5] + z * w[9] + w[13]) / W * .5) * GY]); }
        let covered = 0; const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
        const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(GX - 1, Math.ceil(Math.max(...xs))), y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(GY - 1, Math.ceil(Math.max(...ys)));
        let area = 0; for (let k = 0; k < 4; k++) { const a = q[k], b = q[(k + 1) % 4]; area += a[0] * b[1] - b[0] * a[1]; } const sign = Math.sign(area) || 1; area = Math.abs(area) / 2;
        for (let gy = y0; gy <= y1; gy++) for (let gx = x0; gx <= x1; gx++) { let inside = true; for (let k = 0; k < 4 && inside; k++) { const a = q[k], b = q[(k + 1) % 4]; inside = sign * ((b[0] - a[0]) * (gy + .5 - a[1]) - (b[1] - a[1]) * (gx + .5 - a[0])) >= 0; } if (inside) { covered++; grid[gy * GX + gx]++; } }
        if (x0 > x1 || y0 > y1) outside++;
        // Smaller than a cell: its true area, when it is in the picture.
        const share = (area < 4 ? (x0 <= x1 && y0 <= y1 ? area : 0) : covered) / (GX * GY), px = area * (${width} / GX) * (${height} / GY);
        const name = SHAPES[shape < 10.7 ? Math.round(shape) : Math.floor(shape + 1e-4)]; const [stack, hit] = window.__why?.[i] ?? ["", ""];
        const who = String(stack).split("\\n").slice(2).map((l) => (/at (?:Object\\.)?([\\w$.]+)/.exec(l)?.[1] ?? "") + "@" + (/([\\w-]+)\\.ts/.exec(l)?.[1] ?? "")).filter((x) => !/ship-activation-batch/.test(x))[0] ?? "?";
        const key = (/ship-impacts/.test(who) ? "hit " + hit : who.replace(/@ship-/, " of ")) + " " + name;
        add(kinds, key, 1, share, px < 4 ? 1 : 0, px);
        sum += share; if (px < 4) tiny++;
      }
      return { strips: n, layers: +sum.toFixed(2), most: Math.max(...grid), tiny, outside, over8: +(grid.filter((v) => v > 8).length / grid.length).toFixed(3), kinds };
    };
    __scene.onBeforeRenderObservable.add(() => { M.clear(); M.on = true; }, undefined, true);
    __scene.onAfterRenderObservable.add(() => { M.on = false; });
  })()`);
  // The fight. The same dice every time.
  const ships = [
    ["own-side-l", "fed.l.bastion-plan", -52, -14, -1.2], ["own-side-m", "fed.m.wayfarer-plan", -20, -30, -0.6], ["own-side-s", "fed.s.wren-plan", -12, 8, -1.5], ["own-side-c", "cw.m.cutter-plan", -48, 26, -1.9],
    ["foe-l", "rj.l.maw-plan", 50, 12, 1.4], ["foe-m", "rj.m.marauder-plan", 26, -20, 1.0], ["foe-s", "rj.s.jackal-plan", 14, 30, 2.2], ["foe-c", "au.m.crescent-plan", 60, -34, 1.1],
  ].map(([id, prefab, x, y, heading]) => ({ id, prefab, x, y, heading, main: 0.7, steer: 0.3 }));
  const mounts = JSON.parse(await run(`JSON.stringify(Object.fromEntries(${JSON.stringify(ships.map((s) => s.prefab))}.map((p) => [p, __fx.mounts(p)])))`));
  console.log("mounts", JSON.stringify(mounts));
  const dice = (n) => { const s = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return s - Math.floor(s); };
  const acts = []; let d = 1;
  for (const [i, s] of ships.entries()) for (const [j, mount] of mounts[s.prefab].entries()) for (let t = 200 + 300 * dice(++d); t < 7600; t += 700 + 900 * dice(++d)) {
    const to = ships[(i + 4 + (j % 3 ? 0 : 1)) % 8 ^ (i < 4 ? 0 : 0)], foe = i < 4 ? ships[4 + ((i + j) % 4)] : ships[(i + j) % 4];
    if (foe.id === "own-side-m" && t > 2400) continue;
    acts.push({ t: Math.round(t), kind: "gun", from: s.id, mount, to: foe.id, off: [6 * dice(++d) - 3, 6 * dice(++d) - 3], ...(j % 2 && t < 5200 ? { shield: +(0.9 - 0.11 * (t / 800)).toFixed(2) } : {}) });
  }
  const PAY = ["he", "cluster", "he", "emp", "he", "torpedo"];
  for (let k = 0; k < 14; k++) { const a = ships[k % 8], foe = k % 8 < 4 ? ships[4 + (k % 4)] : ships[k % 4], t = 250 + 520 * k; acts.push({ t, kind: "missile", payload: PAY[k % 6], from: [a.x, a.y], to: [foe.x + 3 * dice(k + 90), foe.y + 3 * dice(k + 70)], lasts: 1500, count: PAY[k % 6] === "torpedo" ? 1 : 6, radius: PAY[k % 6] === "torpedo" ? 14 : 6, ...(k % 5 === 4 ? { down: true } : {}) }); }
  acts.push({ t: 900, kind: "wounds", ship: "foe-l", text: "-20,20 -20,30 -20,-30|turret" }, { t: 1500, kind: "wounds", ship: "own-side-l", text: "20,20 20,34 -30,20|" }, { t: 2600, kind: "wounds", ship: "own-side-m", text: "11,12 11,35 -11,35|turret|x" });
  acts.sort((a, b) => a.t - b.t);
  const rocks = [[-70, 40, 9], [4, -48, 6], [78, 36, 11], [30, 46, 4], [-30, 44, 5]].map(([x, y, radius], i) => ({ id: "rock-" + i, x, y, radius, seed: 11 + i })),
    base = { ships, rocks, acts, step: 33, at: [0, 0] },
    loss = (x, y, prefab, t) => ({ ships: [{ id: "the-one", prefab, x, y, heading: 0.4, main: 0.4 }], acts: [{ t, kind: "wounds", ship: "the-one", text: "||x" }] });
  const SHOTS = {
    quiet: { ...base, acts: [], half: 55, frames: [2000, 6000] },
    helm: { ...base, half: 55, frames: [1500, 3000, 4200, 4900, 5600, 7000] },
    close: { ...base, half: 20, at: [20, -14], frames: [1500, 3000, 4200, 5600, 7000] },
    wreck: { ...base, half: 20, at: [-20, -30], frames: [3000, 4200, 4600, 5000, 5600, 7000] },
    coreL: { ...loss(80, 60, "rj.l.maw-plan", 100), rocks, step: 33, half: 55, at: [20, 15], frames: [1500, 3000, 3300, 3600, 3900, 4400, 5200, 6500] },
    coreFar: { ...loss(0, 0, "fed.l.albatross-plan", 100), step: 33, half: 100, at: [0, 0], frames: [1500, 3000, 3300, 3600, 3900, 4400, 5200, 6500] },
  };
  const table = (o, by = 0, n = 14) => Object.entries(o).sort((a, b) => b[1][by] - a[1][by]).slice(0, n);
  for (const [name, { frames: usual, ...shot }] of Object.entries(SHOTS)) {
    if (!only.includes(name)) continue;
    const frames = rest.includes("--frames") ? rest[rest.indexOf("--frames") + 1].split(",").map(Number) : usual;
    await run(`(async () => { const shot = ${JSON.stringify(shot)}; __fx.play({ ...shot, acts: [] });
      for (let i = 0; i < 250 && !__fx.ready(); i++) { await __fx.frames(1); await new Promise((r) => setTimeout(r, 20)); }
      await __fx.at(3000); for (let i = 0; i < 30; i++) { await __fx.frames(1); await new Promise((r) => setTimeout(r, 25)); }
      __m.names = []; __fx.play(shot); await __fx.frames(2); })()`);
    console.log("BUILT before the fight", name, await run("__m.names.length")); await run("__m.names.length = 0");
    if (rest.includes("--profile")) { await send("Profiler.enable"); await send("Profiler.setSamplingInterval", { interval: 500 }); await send("Profiler.start"); }
    const all = [];
    for (const ms of frames) {
      await run(`__fx.at(${ms - 34})`);
      const f = JSON.parse(await run(`(async () => { window.__why = ${rest.includes("--profile") ? "undefined" : "[]"}; await __fx.at(${ms}); const m = __m, r = JSON.stringify({ draws: m.draws, list: m.list, passes: m.passes, bytes: m.bytes, batch: m.batch(), active: __scene.getActiveMeshes().length }); window.__why = undefined; return r; })()`));
      f.ms = ms; all.push(f);
      const sum = (o, i) => Math.round(Object.values(o).reduce((a, v) => a + v[i], 0));
      console.log(`\n== ${name}@${ms} draws ${sum(f.draws, 0)} triangles ${sum(f.draws, 1)} see-through draws ${sum(f.draws, 2)} bytes ${sum(f.bytes, 1)} in ${sum(f.bytes, 0)} | pieces ${f.batch.strips} layers ${f.batch.layers} most ${f.batch.most} over8 ${f.batch.over8} tiny ${f.batch.tiny} outside ${f.batch.outside}`);
      for (const [k, v] of table(f.draws)) console.log("  DRAW", k, v.map(Math.round).join(" "));
      for (const [k, v] of table(f.bytes, 1, 8)) console.log("  SENT", k, v.join(" "));
      for (const [k, v] of table(f.batch.kinds, 1, 16)) console.log("  LAYER", k, v[0], v[1].toFixed(3), "tiny", v[2]);
      const { data } = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(`${out}/${name}@${String(ms).padStart(5, "0")}.png`, Buffer.from(data, "base64"));
    }
    if (rest.includes("--profile")) writeFileSync(`${out}/${name}.cpuprofile`, JSON.stringify((await send("Profiler.stop")).profile));
    writeFileSync(`${out}/${name}.json`, JSON.stringify(all));
    console.log("PASSES", JSON.stringify(all.at(-1).passes));
    console.log("BUILT in the fight", name, await run("__m.names.length + ' ' + JSON.stringify(__m.names).slice(0, 900)"));
  }
} finally { chrome.kill(); vite?.kill(); }
