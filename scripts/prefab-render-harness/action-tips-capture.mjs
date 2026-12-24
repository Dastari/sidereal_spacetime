#!/usr/bin/env node
/**
 * Pictures of the actions beside an object (#864), with action-tips.ts.
 *   node action-tips-capture.mjs --out DIR [--port 5483] [--size 1280x720] [--only name,name]
 *   --shots FILE.json shows other pictures than the ones below, in the same form
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i < 0 ? fallback : args[i + 1];
};
const out = resolve(opt("--out")),
  port = Number(opt("--port", 5483)),
  [W, H] = opt("--size", "1280x720").split("x").map(Number),
  only = opt("--only")?.split(",");

const WATCH = "#eef3fb",
  ORION = "#37caff",
  RIFTJACK = "#ff5d4a";
const box = (x, y, half, z0, z1) => [
  x - half,
  y - half,
  z0,
  x + half,
  y + half,
  z1,
];
const act = (label, verb, reachM = 1.3, more) => ({
  label,
  verb,
  reachM,
  ...more,
});
const bench = {
  name: "Bench",
  box: [126.9, 73.9, 0, 128.3, 75.3, 0.45],
  offers: [act("Sit down", "sit"), act("Lie down", "lie")],
};
const furniture = (id) => `station:piece:${id}`,
  atBench = {
    at: [126.7, 73.8],
    from: [126.2, 73.2],
    selected: furniture("atrium/bench.2-1"),
  };
const locker = (n) => ({
  name: "Locker",
  box: [84.9 + n * 1.1, 33.2, 0, 86 + n * 1.1, 34.05, 1.25],
  offers: [act("Open", "rack", 1.8)],
});
const stool = {
  name: "Bar stool",
  box: box(111.05, 70.9, 0.25, 0, 0.6),
  offers: [act("Sit down", "sit")],
};
const counter = {
  name: "Noodle bar",
  box: [111.5, 71.2, 0, 112.3, 72.6, 1.1],
  offers: [act("Open the shop", "screen", 2)],
};
const hatch = (accent) => ({
  name: "Hatch button",
  accent,
  offers: [act("Open outer hatch", "button", 1.3, { outside: true })],
});

/** One page for the station, one for each ship, inside or outside. */
const PAGES = [
  {
    query: "",
    shots: {
      "01-default": {
        ...atBench,
        selected: undefined,
        tips: [{ ...bench, brief: true }],
      },
      "02-selected": { ...atBench, tips: [bench] },
      "03-too-far": {
        ...atBench,
        at: [125.2, 72.6],
        from: [124.8, 72.2],
        tips: [bench],
      },
      "05-seated-other-chair": {
        seat: "food/stool.bar-2/1",
        selected: furniture("food/stool.bar-3"),
        tips: [stool],
      },
      "06-seated-counter": { seat: "food/stool.bar-2/1", tips: [counter] },
      "08-lockers": {
        at: [87.65, 34.75],
        from: [87.65, 35.3],
        tips: [{ ...locker(2), brief: true }],
      },
      "09-lockers-next": {
        at: [87.65, 34.75],
        from: [87.65, 35.3],
        selected: furniture("armoury/island-1"),
        tips: [locker(4)],
      },
      "10-door": {
        at: [121.1, 103],
        from: [120.5, 103],
        selected: "station:door:security--interview",
        tips: [
          {
            name: "Security",
            accent: WATCH,
            box: [121.85, 102, 0, 122.15, 104, 2.2],
            offers: [
              act("Open door", "door", 2.2, { refusal: "Security staff only" }),
            ],
          },
        ],
      },
      "13-zoom-close": { ...atBench, zoom: 0.42, tips: [bench] },
      "14-zoom-far": { ...atBench, zoom: 1.5, tips: [bench] },
    },
  },
  {
    query: "ship=fed.m.wayfarer",
    shots: {
      "04-four-actions": {
        zoom: 0.7,
        at: [-3.05, -5.75],
        from: [-3.05, -6.2],
        selected: "prefab:socket:Hydroponics_hydro_locker",
        tips: [
          {
            name: "Wall locker",
            accent: ORION,
            box: [-2.4, -3.9, 0, -1.93, -3.4, 1.05],
            offers: [
              act("Open storage", "crate", 1.8),
              act("Move / rotate", "crate", 3, { clickOnly: true }),
              act("Delete", "crate", 3, {
                refusal: "Empty it first",
                clickOnly: true,
              }),
              act("Snapping: on", "crate", 3, { clickOnly: true }),
            ],
          },
        ],
      },
    },
  },
  {
    query: "ship=fed.s.wren",
    shots: {
      "07-seated-switch": {
        seat: "prefab:mount:bunk:edge-2",
        zoom: 0.6,
        selected: "prefab:mount:reactor",
        tips: [
          {
            name: "Reactor",
            accent: ORION,
            box: [-3.4, -5.9, 0, -0.6, -3.1, 2.4],
            offers: [act("Switch off", "switch", 2)],
          },
        ],
      },
    },
  },
  {
    query: "ship=fed.m.wayfarer&space=1",
    shots: { "11-space-hatch": { hatch: true, tips: [hatch(ORION)] } },
  },
  {
    query: "ship=rj.m.marauder&space=1",
    shots: { "12-space-riftjack": { hatch: true, tips: [hatch(RIFTJACK)] } },
  },
];

mkdirSync(out, { recursive: true });
const vite = await startHarness(port),
  { chrome, endpoint } = await launchChrome(W, H),
  session = await cdp(endpoint);
async function take({ query, shots }) {
  const names = Object.keys(shots).filter((n) => !only || only.includes(n));
  if (!names.length) return;
  const { targetId } = await session.send("Target.createTarget", {
      url: "about:blank",
      width: W,
      height: H,
    }),
    { sessionId } = await session.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    }),
    page = (m, p) => session.send(m, p, sessionId),
    js = async (expression, awaitPromise = false) => {
      const r = await page("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise,
      });
      if (r.exceptionDetails)
        throw Error(r.exceptionDetails.exception?.description ?? expression);
      return r.result.value;
    };
  await page("Emulation.setDeviceMetricsOverride", {
    width: W,
    height: H,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await page("Page.navigate", {
    url: `http://127.0.0.1:${port}/action-tips.html?${query}`,
  });
  for (
    let i = 0;
    i < 1200 &&
    !(await js("window.__ready || !!window.__error").catch(() => false));
    i++
  )
    await sleep(250);
  const error = await js("window.__error || ''");
  if (error) throw Error(`${query}: ${error}`);
  for (const [i, name] of names.entries()) {
    const { picture, drawn, time } = await js(
      `window.__tips.show(${JSON.stringify(shots[name])}, ${i ? 2500 : 12000})`,
      true,
    );
    writeFileSync(
      join(out, `${name}.png`),
      Buffer.from(picture.split(",")[1], "base64"),
    );
    console.log(name, JSON.stringify(time ?? drawn));
  }
  await session.send("Target.closeTarget", { targetId });
}
try {
  for (const p of args.includes("--shots")
    ? JSON.parse(readFileSync(opt("--shots"), "utf8"))
    : PAGES)
    await take(p).catch((e) => {
      process.exitCode = 1;
      console.error(e.message.slice(0, 900));
    });
} finally {
  session.close();
  chrome.kill();
  vite?.kill();
}
