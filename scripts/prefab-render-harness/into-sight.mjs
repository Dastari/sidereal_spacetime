/**
 * What snaps into or out of the picture? (into-sight.ts, #1841)
 *   node scripts/prefab-render-harness/into-sight.mjs OUT_DIR [--only ship,rock] [--views 645,200,55,helm] [--port 5493]
 * Of each kind and view: the largest share of the thing that comes or goes in one picture of 40 ms, and how long
 * all of it takes. A fade of half a second gives about 0.1, a snap 1. `zoom` looks for the change of its models:
 * the camera goes from near to far, and one picture that differs much more than those beside it is a snap.
 * Writes OUT_DIR/into-sight.json and a strip of pictures of each.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const [out, ...rest] = process.argv.slice(2),
  option = (name, fallback) =>
    rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : fallback,
  port = Number(option("port", 5493)),
  [width, height] = option("size", "480x270").split("x").map(Number);
/** Metres across, and how far ahead it is at the helm. */
const SIZE = {
  ...{ ship: 25, "large-ship": 90, station: 220, gate: 90, ring: 260 },
  ...{ "wild-gate": 260, wreck: 6, piece: 4, crate: 2, ore: 2, "air-cache": 2 },
  ...{ rock: 12, planet: 64, ringed: 100, moon: 24, person: 2, drone: 3 },
  ...{
    missile: 3,
    "burning-ship": 30,
    docks: 220,
    tether: 16,
    wake: 40,
    buoys: 60,
  },
};
mkdirSync(out, { recursive: true });
process.env.NO_HMR = "1";
const vite = await startHarness(port),
  { chrome, endpoint } = await launchChrome(width, height);
const results = [];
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
      const r = await send("Runtime.evaluate", {
        ...{ expression, returnByValue: true, awaitPromise: true },
      });
      if (r.exceptionDetails)
        throw Error(r.exceptionDetails.exception?.description);
      return r.result.value;
    };
  const said = new Set();
  client.on((m) => {
    const words =
      m.method === "Runtime.exceptionThrown"
        ? m.params.exceptionDetails.exception?.description
        : m.method === "Runtime.consoleAPICalled" && m.params.type !== "log"
          ? m.params.args.map((a) => a.value ?? a.description).join(" ")
          : undefined;
    if (!words || said.has(words)) return;
    said.add(words);
    console.log(words.slice(0, 600));
  });
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    ...{ width, height, deviceScaleFactor: 1, mobile: false },
  });
  await send("Page.navigate", {
    url: `http://127.0.0.1:${port}/into-sight.html?w=${width}&h=${height}`,
  });
  for (let i = 0; !(await run("!!window.__ready")); i++) {
    const error = await run("window.__error");
    if (error) throw Error(error);
    if (i > 900) throw Error("Never ready");
    await sleep(200);
  }
  const kinds = option("only", Object.keys(SIZE).join(",")).split(","),
    views = option("views", "645,200,55,helm").split(",");
  for (const kind of kinds) {
    const size = SIZE[kind];
    let known = false;
    for (const view of views) {
      const helm = view === "helm",
        half = helm ? 55 : Number(view);
      // Smaller than a point of the picture, or larger than all of it: nothing to see.
      if (!helm && ((size / half) * height < 4 || size > half * 2.2)) continue;
      const ahead = helm ? Math.max(50, size * 1.4) : half * 0.3,
        aside = helm ? size * 0.2 : half * 0.35;
      const found = await run(`(async () => {
        const s = __sight, shown = () => s.show(${JSON.stringify(kind)}, ${aside}, ${ahead}), gone = () => s.show();
        Object.assign(s, { view: ${JSON.stringify(helm ? "helm" : "flight")}, half: ${half} });
        // Its files and shaders come first, so that only the change itself is measured.
        shown();
        await s.rest(4, ${known ? 1200 : 7000});
        const full = await s.look(40);
        gone();
        await s.rest(3);
        const empty = await s.look(40);
        const part = (picture, whole) => {
          let sum = 0, all = 0;
          for (let i = 0; i < full.length; i += 4) {
            const a = Math.abs(full[i] - empty[i]) + Math.abs(full[i + 1] - empty[i + 1]) + Math.abs(full[i + 2] - empty[i + 2]);
            if (a < 30) continue;
            all += a;
            const b = Math.abs(picture[i] - empty[i]) + Math.abs(picture[i + 1] - empty[i + 1]) + Math.abs(picture[i + 2] - empty[i + 2]);
            sum += Math.min(a, b);
          }
          return whole ? all : all ? sum / all : 0;
        };
        const pixels = part(full, true);
        const way = async (go) => {
          const shares = [], strip = [];
          go();
          // A planet comes when it is worked out. Then the measuring begins.
          if (go === shown)
            for (let i = 0; i < 120; i++) {
              const share = part(await s.look(40));
              if (share < 0.005) continue;
              shares.push(share);
              break;
            }
          for (let i = 0; i < 30; i++) {
            shares.push(part(await s.look(40)));
            if (i % 3 === 0 && i < 18) strip.push(__shot());
          }
          return { shares, strip };
        };
        const into = await way(shown);
        await s.rest(2);
        const out = await way(gone);
        return { pixels, into, out };
      })()`);
      known = true;
      const tell = ({ shares }, from) => {
        const steps = shares.map((v, i) =>
          Math.abs(v - (shares[i - 1] ?? from)),
        );
        const moved = shares.map((v) => Math.abs(v - from)),
          end = moved.at(-1);
        return {
          largest: +Math.max(...steps).toFixed(2),
          ms: 40 * (1 + moved.findIndex((v) => v >= end * 0.9)),
          end: +shares.at(-1).toFixed(2),
        };
      };
      const row = {
        ...{ kind, view, pixels: found.pixels },
        ...{ into: tell(found.into, 0), out: tell(found.out, 1) },
      };
      results.push(row);
      console.log(JSON.stringify(row));
      for (const way of ["into", "out"])
        for (const [i, data] of found[way].strip.entries())
          writeFileSync(
            `${out}/${kind}-${view}-${way}-${i * 120}.jpg`,
            Buffer.from(data.split(",")[1], "base64"),
          );
    }
    if (rest.includes("--no-zoom")) continue;
    // Near to far and back with the thing in the picture.
    const zoom = await run(`(async () => {
      const s = __sight, from = ${Math.max(20, size * 0.8)}, to = 645, n = 110;
      s.show(${JSON.stringify(kind)}, ${size * 0.1}, ${size * 0.15});
      Object.assign(s, { view: "flight", half: from });
      await s.rest(3, 1500);
      let last = await s.look(40);
      const diffs = [];
      for (let i = 1; i <= 2 * n; i++) {
        s.half = from * (to / from) ** ((i <= n ? i : 2 * n - i) / n);
        const now = await s.look(40);
        let sum = 0;
        for (let k = 0; k < now.length; k += 4) sum += Math.abs(now[k] - last[k]) + Math.abs(now[k + 1] - last[k + 1]) + Math.abs(now[k + 2] - last[k + 2]);
        diffs.push([Math.round(s.half), sum]);
        last = now;
      }
      return diffs;
    })()`);
    const peaks = zoom
      .map(([half, v], i) => {
        const beside = zoom
          .slice(Math.max(0, i - 6), i + 7)
          .map(([, w]) => w)
          .sort((a, b) => a - b);
        return {
          ...{ half, back: i >= 110 },
          times: +(v / Math.max(1, beside[beside.length >> 1])).toFixed(1),
        };
      })
      .filter(({ times }) => times > 1.6)
      .sort((a, b) => b.times - a.times)
      .slice(0, 5);
    results.push({ kind, zoom: peaks });
    console.log(kind, "zoom", JSON.stringify(peaks));
  }
  writeFileSync(`${out}/into-sight.json`, JSON.stringify(results, null, 1));
} finally {
  chrome.kill();
  vite?.kill();
}
