/**
 * The fog that moves with ships, missiles, blasts and lightning, as numbered pictures, fifteen a second.
 *   node scripts/prefab-render-harness/living-fog.mjs OUT_DIR [--motion full|low|off] [--port 5463]
 *     [--size 640x360] [--seconds 13] [--style smoke|streaks] [--only 40,90,150] [--view flight|helm] [--quiet [--speed 5]] [--half 66]
 *     [--looks dark-field,plasma-storm] [--from 60]   one folder for each kind of field, from this picture on
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const [out, ...rest] = process.argv.slice(2),
  option = (name, fallback) =>
    rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : fallback,
  port = Number(option("port", 5463)),
  frames = Math.round(Number(option("seconds", 13)) * 15),
  looks = option("looks", "dark-field").split(","),
  from = Number(option("from", 0)),
  only = option("only", "").split(",").filter(Boolean).map(Number),
  [width, height] = option("size", "640x360").split("x").map(Number);
mkdirSync(out, { recursive: true });
process.env.NO_HMR = "1";
const vite = await startHarness(port),
  { chrome, endpoint } = await launchChrome(width, height);
const problems = [];
try {
  const client = await cdp(endpoint),
    { targetId } = await client.send("Target.createTarget", {
      url: "about:blank",
    }),
    { sessionId } = await client.send("Target.attachToTarget", {
      ...{ targetId, flatten: true },
    }),
    send = (method, params) => client.send(method, params, sessionId),
    run = async (expression) => {
      // A page that has crashed never answers.
      const r = await Promise.race([
        send("Runtime.evaluate", {
          ...{ expression, returnByValue: true, awaitPromise: true },
        }),
        gone,
        sleep(600_000).then(() => {
          throw Error("No answer in ten minutes");
        }),
      ]);
      if (r.exceptionDetails)
        throw Error(r.exceptionDetails.exception?.description);
      return r.result.value;
    };
  let crashed;
  const gone = new Promise((_, no) => (crashed = no));
  gone.catch(() => {});
  client.on((m) => {
    if (/targetCrashed/.test(m.method)) crashed(Error("The page crashed"));
    if (m.method === "Runtime.consoleAPICalled" && m.params.type !== "log")
      problems.push(
        m.params.args
          .map((a) => a.value ?? a.description)
          .join(" ")
          .slice(0, 600),
      );
    if (m.method === "Runtime.exceptionThrown")
      problems.push(m.params.exceptionDetails.exception?.description);
  });
  await send("Runtime.enable");
  await send("Inspector.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    ...{ width, height, deviceScaleFactor: 1, mobile: false },
  });
  const opened = Date.now();
  await send("Page.navigate", {
    url: `http://127.0.0.1:${port}/ambience.html?w=${width}&h=${height}&fogMotion=${option("motion", "full")}`,
  });
  for (let i = 0; !(await run("!!window.__ready || !!window.__error")); i++) {
    // The server packed a file anew while the page loaded: once more, then it has them all.
    if (problems.some((p) => /dynamically imported/.test(p))) {
      problems.length = 0;
      await sleep(3000);
      await send("Page.reload");
      await sleep(2000);
    }
    if (i % 120 === 119)
      console.log(
        "waits",
        await run(`JSON.stringify({ error: window.__error, areas: !!window.__areas, files: performance.getEntriesByType("resource").length,
          items: window.__scene?.getWaitingItemsCount(),
          meshes: window.__scene?.meshes.filter((m) => m.isEnabled() && m.subMeshes?.length && !m.isReady(true)).slice(0, 6).map((m) => m.name + " " + m.material?.name),
          textures: window.__scene?.textures.filter((t) => !t.isReady()).slice(0, 6).map((t) => t.name) })`),
      );
    if (i > 1400) throw Error("Never ready");
    await sleep(500);
  }
  for (const look of looks) {
    const folder = looks.length > 1 ? `${out}/${look}` : out;
    mkdirSync(folder, { recursive: true });
    await run(`(async () => { __areas.look = ${JSON.stringify(look)};
    const style = ${JSON.stringify(option("style", ""))};
    if(style)__areas.change={fog:{smoke:style==="smoke"?1:0}};
    if (!window.__next) {
      // One real draw per clock tick. Waiting for a compositor screenshot while
      // the game runs would render several extra frames at the same instant.
      let pending = [];
      window.requestAnimationFrame = cb => pending.push(cb);
      while(!pending.length) await new Promise(r => setTimeout(r,10));
      window.__next = ms => {
        const callbacks = pending;
        pending=[];
        for(const cb of callbacks)cb(ms);
      };
    }
    const HIT = 7.4, quiet = ${rest.includes("--quiet")};
    let start = 0;
    // The way of the ship, a step at a time: straight on, a hard turn, then it glides.
    const way = [{ x: 1480, y: -180, heading: 0 }];
    for (let i = 1; i < 400; i++) {
      const t = i / 15, a = way[i - 1];
      const speed = quiet ? ${Number(option("speed", 5))} : t < 3 ? 48 : t < 7 ? 62 : Math.max(14, 62 - (t - 7) * 16);
      const turn = quiet ? 0 : t > 3 && t < 6.4 ? -0.62 * Math.min(1, (t - 3) * 2, (6.4 - t) * 2) : 0;
      const heading = a.heading + turn / 15;
      way.push({ heading, x: a.x - Math.sin(heading) * speed / 15, y: a.y + Math.cos(heading) * speed / 15 });
    }
    const hit = { x: way[111].x + 6, y: way[111].y + 44 };
    window.__at = async (i, ms = start + i * 1000 / 15) => {
      const t = i / 15;
      __areas.hold(window.__clock = ms);
      const left = HIT - t;
      Object.assign(__areas, { at: way[Math.max(0, i)], view: ${JSON.stringify(option("view", "flight"))}, half: ${Number(option("half", 66))},
        thrust: quiet ? 0 : t < 7 ? 0.9 : 0,
        missiles: !quiet && t > 5.6 && left > 0 ? [{ id: "m1", x: hit.x - 118 * left, y: hit.y - 16 * left, vx: 118, vy: 16 }] : [],
        bursts: !quiet && left <= 0 && left > -1 ? [{ id: "m1", x: hit.x, y: hit.y, at: 1_800_000_000_000 + start + HIT * 1000 }] : [] });
      __areas.show();
      __next(ms);
    };
    // The shaders come first, then the fog stands for a while, until a strike is ten seconds away. The clock only
    // ever goes on, and each film gets the same strike: whatever moves would have to catch up with a leap.
    window.__clock ??= 4_000_000;
    const still = async (ms) => { await __at(${from}, ms); await new Promise((r) => setTimeout(r, 10)); };
    const off = ${option("motion", "full") === "off"};
    for (let i = 0; i < 400 && (i < ${look === looks[0] ? 45 : 20} || !(off || __scene.getMeshByName("fog-stream")?.isEnabled())); i++) await still(__clock + 66);
    // Pictures that end before the strike need not wait for one.
    start = ${only.length && Math.max(...only) < 148}
      ? __clock + 600 - ${from} * 66
      : __areas.nearStrike(Math.ceil(__clock / 60_000) * 60_000 + 13_000) - 10_000;
    while (__clock < start + ${from} * 66 - 600) await still(Math.min(__clock + 500, start + ${from} * 66 - 600));
    for (let i = 0; i < 8; i++) await still(__clock + 66);
    })()`);
    console.log(
      `${look}: ${Math.round((Date.now() - opened) / 1000)} s to the first picture`,
    );
    const began = Date.now();
    for (let i = from; i < frames; i++) {
      const save = !only.length || only.includes(i);
      const data = await run(`(async()=>{
        await __at(${i});
        return ${save} && document.querySelector("canvas").toDataURL("image/jpeg",.92).split(",")[1];
      })()`);
      if (!save) continue;
      writeFileSync(
        `${folder}/${String(i).padStart(4, "0")}.jpg`,
        Buffer.from(data, "base64"),
      );
      if (only.length && i >= Math.max(...only)) break;
    }
    console.log(
      `${Math.round((Date.now() - began) / 1000)} s of pictures, ${look}`,
    );
  }
} finally {
  if (problems.length)
    console.log([...new Set(problems)].slice(0, 12).join("\n"));
  chrome.kill();
  vite?.kill();
}
// The time limits of the last answers would keep it alive.
process.exit();
