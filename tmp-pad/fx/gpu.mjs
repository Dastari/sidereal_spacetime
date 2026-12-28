/** The load of a whole fight by kind of effect: draws, triangles, layers, bytes, shaders, script time.
 *   node fight.mjs OUT_DIR --only helm,close,core --size 960x540 [--query "&quality=low"] [--pictures] */
import { mkdirSync, writeFileSync } from "node:fs";
import { cdp, launchChrome, WEBGPU_FLAGS, sleep, startHarness } from "../../scripts/prefab-render-harness/cdp.mjs";
const [out, ...rest] = process.argv.slice(2),
  option = (n, f) => (rest.includes(`--${n}`) ? rest[rest.indexOf(`--${n}`) + 1] : f),
  port = Number(option("port", 5463)), only = option("only", "helm").split(","),
  [width, height] = option("size", "960x540").split("x").map(Number);
mkdirSync(out, { recursive: true });
process.env.NO_HMR = "1";
const vite = await startHarness(port), { chrome, endpoint } = await launchChrome(width, height, rest.includes("--webgpu") ? [...WEBGPU_FLAGS, ...(rest.includes("--vulkan") ? ["--use-angle=vulkan", rest.includes("--native") ? "--use-vulkan=native" : "--use-vulkan=swiftshader", "--disable-vulkan-surface"] : [])] : []);
chrome.stderr?.on("data", (d) => { const t = String(d); if (/gpu|GPU|vulkan|memory/i.test(t) && !/INFO:CONSOLE|SharedMemory|shared memory/.test(t)) console.log("CHROME", t.slice(0, 400)); });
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
  if (rest.includes("--webgpu")) await send("Page.addScriptToEvaluateOnNewDocument", { source: `try { localStorage.setItem("sidereal.render-backend.v1", "webgpu"); } catch {}` });
  await send("Page.navigate", { url: `http://127.0.0.1:${port}/effects.html?w=${width}&h=${height}${option("query", "")}` });
  for (let i = 0; !(await run("!!window.__ready || !!window.__error")); i++) { if (i > 1200) throw Error("Never ready"); await sleep(500); }
  console.log("ready", (await run("window.__error")) ?? "");
  console.log("backend", await run("__scene.getEngine().name + " + JSON.stringify(" ") + " + __scene.getEngine().isWebGPU"));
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
    one: { ...loss(0, 0, "fed.m.wayfarer-plan", 2600), step: 33, half: 22, at: [0, 0], frames: [2000, 4000, 7600] },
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
      __fx.play(shot); await __fx.frames(2); })()`);
    const all = [];
    for (const ms of frames) {
      await run(`__fx.at(${ms - 34})`);
      await run(`__fx.at(${ms})`); await sleep(400); console.log(name, ms, "wreck meshes", await run(`JSON.stringify(__scene.meshes.filter((m) => m.name.startsWith("wreck-parts")).map((m) => [m.name, m.isEnabled()]).slice(0, 12))`), "flames", await run(`__scene.meshes.filter((m) => /^fleet-flames/.test(m.name) && m.isEnabled()).map((m) => m.name + "x" + m.thinInstanceCount).join(" ")`));
      const { data } = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(`${out}/${name}@${String(ms).padStart(5, "0")}.png`, Buffer.from(data, "base64"));
    }
  }
} finally { chrome.kill(); vite?.kill(); }
