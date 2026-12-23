#!/usr/bin/env node
/**
 * Before/after travel clips from the real game renderer (crew.html: createWorld). The "before"
 * pass blocks the gait set, so the crew fall back to the first library's strides; everything else
 * (crew, outfit, deck, camera, speed and time step) is the same. Binds 127.0.0.1 only.
 *
 *   node scripts/prefab-render-harness/crew-travel-capture.mjs --out DIR [--port 5488]
 *     [--passes before,after] [--views side,quarter,rear,game] [--seconds 3.2] [--every 32] [--speed 4.8]
 *     [--prefab fed.l.bastion] [--start x,y] [--equip ids] [--body male] [--size 720x720] [--zoom 3.5]
 *     [--route start-walk-stop] [--hand definition-id] [--hand-scale 0.85] [--query mount=on&packwidth=20]
 * A route walks its own legs from a standstill; without one the crew travel straight ahead.
 * Writes DIR/<view>-<pass>/NNNN.png one frame per --every ms and DIR/<pass>.json.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const args = process.argv.slice(2);
const opt = (n, d) => {
  const i = args.indexOf(n);
  return i < 0 ? d : args[i + 1];
};
const out = resolve(opt("--out"));
const port = Number(opt("--port", 5488));
const speed = Number(opt("--speed", 4.8));
/** Milliseconds between kept frames (the game always steps 16 ms). */
const every = Number(opt("--every", 32));
const [W, H] = opt("--size", "720x720").split("x").map(Number);
const [X, Y] = opt("--start", "0,-8").split(",").map(Number);
// alpha, beta, radius, look-at height. The game view leaves the camera to the game.
const VIEWS = {
  side: [0, 1.5, 5.4, 0.72],
  quarter: [0.9 - Math.PI / 2, 1.25, 5.4, 0.72],
  rear: [1, 1.3, 5.4, 0.72],
  head: [0, 1.5, 2.7, 1.2],
  back: [0.3, 1.4, 3.2, 0.95],
  flank: [0, 1.48, 3.2, 0.95],
  behind: [1.3, 1.38, 3.2, 0.95],
  // From behind on the right, where a weapon beside the pack shows.
  hip: [0.72, 1.36, 3.2, 0.95],
  // From the front on the left, where the free hand works.
  hand: [-2.35, 1.4, 2.8, 1.08],
  // A production line in the hold of a ship (--query line=bastion-iron).
  line: [0.5, 0.95, 13, 0.6],
  game: undefined,
};
const W1 = 4.8,
  S1 = 6.72,
  D1 = 4.8 * Math.SQRT1_2,
  T1 = 1.8,
  C1 = 2.88;
const rest = {};
/** [seconds, leg] in ship-local metres per second; fore is +y. */
const ROUTES = {
  "start-stop": [
    [0.5, rest],
    [1.5, { vy: W1 }],
    [1.2, rest],
    [0.35, { vy: W1 }],
    [1, rest],
    [1.7, { vy: T1 }],
    [0.9, rest],
  ],
  turns: [
    [0.4, rest],
    [0.9, { vy: W1 }],
    [0.9, { vx: W1 }],
    [0.9, { vy: -W1 }],
    [0.9, { vx: -W1 }],
    [1.1, { vx: W1 }],
    [1.1, { vx: -W1 }],
    [0.8, rest],
  ],
  strafe: [
    [0.5, { aim: 0 }],
    [1.1, { vx: W1, aim: 0 }],
    [1.1, { vx: D1, vy: D1, aim: 0 }],
    [1.1, { vx: -D1, vy: D1, aim: 0 }],
    [1.1, { vx: -W1, aim: 0 }],
    [1.1, { vy: -W1, aim: 0 }],
    [0.8, { aim: 0 }],
  ],
  "look-level": [
    [0.6, { vy: W1 }],
    [1, { vy: S1, sprinting: true }],
    [0.6, { aim: 0 }],
    [0.6, { vy: W1, aim: 0 }],
  ],
  // Past a production line and back to its smelter (--query line=bastion-iron).
  line: [
    [1.5, rest],
    [2.5, { vy: T1 }],
    [2, rest],
    [2.5, { vy: -T1 }],
    [1.5, rest],
  ],
  // Up to 16 degrees above level, on the spot and then on the move.
  "aim-up": [
    [0.6, { aim: 0, pitch: 0 }],
    ...Array.from({ length: 16 }, (_, i) => [0.05, { aim: 0, pitch: i + 1 }]),
    [0.8, { aim: 0, pitch: 16 }],
    [1.3, { vy: W1, aim: 0, pitch: 16 }],
    ...Array.from({ length: 16 }, (_, i) => [0.05, { aim: 0, pitch: 15 - i }]),
    [0.5, { aim: 0, pitch: 0 }],
  ],
  slung: [
    [0.5, rest],
    [1.3, { vy: T1 }],
    [1.4, { vy: W1 }],
    [1.2, { vy: S1, sprinting: true }],
    [0.8, rest],
  ],
  // A long weapon rides on the pack until it is aimed, so both hands hold it only while aiming.
  armed: [
    [0.5, { aim: 0 }],
    [1.8, { vy: T1, aim: 0 }],
    [1.6, { vy: W1, aim: 0 }],
    [1, { vy: W1 }],
    [1.2, { vy: S1, sprinting: true }],
    [0.8, rest],
  ],
  back: [
    [0.4, { aim: 0 }],
    [1.9, { vy: -W1, aim: 0 }],
    [1.6, { vy: -T1, aim: 0 }],
    [0.7, { aim: 0 }],
  ],
  // Crouched and laden crew have no speed of their own in the game yet: 0.6 of the walk stands in.
  // Brought up out of a run three times, from different points of the arm swing.
  raise: [
    [0.6, { vy: S1, sprinting: true }],
    [0.7, { aim: 0 }],
    [0.7, { vy: S1, sprinting: true }],
    [0.7, { aim: 0 }],
    [0.8, { vy: S1, sprinting: true }],
    [0.9, { aim: 0 }],
  ],
  // Sent back the way it came at different points of the stride.
  reverse: [
    [0.4, { aim: 0 }],
    ...Array.from({ length: 8 }, (_, i) => [
      0.5 + 0.041 * i,
      { vx: i % 2 ? -W1 : W1, aim: 0 },
    ]),
    [0.7, { aim: 0 }],
  ],
  hold: [
    [4, { aim: 0 }],
    [0.9, { vx: W1, aim: 0 }],
    [0.9, { vx: -W1, aim: 0 }],
    [1.2, { aim: 0 }],
  ],
  crouch: [
    [0.6, { motion: { crouching: true } }],
    [1.6, { vy: C1, motion: { crouching: true } }],
    [1.1, { vx: C1, aim: 0, motion: { crouching: true } }],
    [1.1, { vy: -C1, aim: 0, motion: { crouching: true } }],
    [0.8, { motion: { crouching: true } }],
    [0.7, rest],
  ],
  carry: [
    [0.6, { motion: { carrying: true } }],
    [1.9, { vy: C1, motion: { carrying: true } }],
    [1.6, { vy: W1, motion: { carrying: true } }],
    [0.9, { motion: { carrying: true } }],
  ],
  spin: [
    [0.4, rest],
    [0.9, { vy: W1 }],
    [0.9, { vy: -W1 }],
    [0.8, { vy: W1 }],
    [0.9, { vy: -W1 }],
    [0.8, rest],
  ],
  idle: [[12, rest]],
  // A slung weapon at every pace: standing, walking, sprinting and crouched.
  mounted: [
    [0.5, rest],
    [1.2, { vy: W1 }],
    [1.2, { vy: S1, sprinting: true }],
    [0.3, rest],
    [1, { vy: C1, motion: { crouching: true } }],
  ],
  // Put away and drawn again, on the spot and on the move.
  holster: [
    [0.7, { aim: 0 }],
    [0.8, rest],
    [0.7, { aim: 0 }],
    [0.9, { vy: W1 }],
    [0.6, { vy: W1, aim: 0 }],
    [0.9, { vy: S1, sprinting: true }],
    [0.8, { aim: 0 }],
  ],
  // Reloaded on the spot and again on the move.
  reload: [
    [0.5, { aim: 0, reloads: 0 }],
    [1.7, { aim: 0, reloads: 1 }],
    [0.3, { vy: W1, aim: 0, reloads: 1 }],
    [1.7, { vy: W1, aim: 0, reloads: 2 }],
  ],
  // The review stages of crew.html: --query stage=stairs|counter|terminal|bench.
  stairs: [
    [0.3, rest],
    [2.4, { vy: W1 }],
    [0.4, rest],
  ],
  counter: [
    [0.5, rest],
    [2.4, { motion: { use: { kind: "counter", height: 0.9, ahead: 0.35 } } }],
    [0.9, rest],
  ],
  terminal: [
    [0.5, rest],
    [4.2, { motion: { use: { kind: "terminal", height: 1, ahead: 0.42 } } }],
    [0.9, rest],
  ],
  bench: [
    [0.5, rest],
    [2.4, { motion: { use: { kind: "bench", height: 0.42, behind: 0.3 } } }],
    [1.4, rest],
  ],
  tour: [
    [0.9, rest],
    [1, { vy: T1 }],
    [1.2, { vy: W1 }],
    [0.8, { vx: W1 }],
    [1.2, { vy: -S1, sprinting: true }],
    [0.8, { vx: -W1 }],
    [1.1, { vx: D1, vy: D1 }],
    [1.1, rest],
    [0.5, { aim: 0 }],
    [0.9, { vx: -W1, aim: 0 }],
    [1, { vx: W1, aim: 0 }],
    [0.7, { vy: -W1, aim: 0 }],
    [0.4, { aim: 0 }],
    [1.3, { vy: C1, motion: { crouching: true } }],
    [0.6, { motion: { crouching: true } }],
    [1.2, { vy: S1, sprinting: true }],
    [2.2, rest],
  ],
  sprint: [
    [0.4, rest],
    [1, { vy: W1 }],
    [1.8, { vy: S1, sprinting: true }],
    [1.1, { vy: W1 }],
    [0.9, rest],
  ],
};
// Using a medkit of each kind: standing, walking and broken off halfway.
for (const [kind, item, seconds] of [
  ["ampoule", "medkit-ampoule", 1],
  ["plate", "medkit", 2],
  ["cuff", "medkit-cuff", 3],
])
  for (const [name, move, share] of [
    ["", rest, 1],
    ["-walk", { vy: W1 }, 1],
    ["-cut", rest, 0.5],
  ])
    ROUTES[`${kind}${name}`] = [
      [0.5, move],
      [seconds * share, { ...move, hand: item, medkit: item }],
      [0.9, move],
    ];
const route = opt("--route") && ROUTES[opt("--route")];
const clock = route ? route.reduce((sum, [t]) => sum + t, 0) : 0;
const leg = (t) => {
  for (const [length, step] of route) {
    if (t < length) return step;
    t -= length;
  }
  return route.at(-1)[1];
};
const frames = Math.round(
  (Number(opt("--seconds", clock || 3.2)) * 1000) / every,
);
const equip = opt(
  "--equip",
  "crew-pilot-chest,crew-pilot-legs,crew-pilot-boots,crew-pilot-gloves,crew-pilot-belt",
);
const vite = await startHarness(port);
const { chrome, endpoint, profile } = await launchChrome(W, H);
const session = await cdp(endpoint);
try {
  const record = async (pass) => {
    const { targetId } = await session.send("Target.createTarget", {
      url: "about:blank",
    });
    const { sessionId } = await session.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const page = (m, p) => session.send(m, p, sessionId);
    const js = async (expression, awaitPromise = false) => {
      const r = await page("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise,
      });
      if (r.exceptionDetails)
        throw Error(r.exceptionDetails.exception?.description ?? expression);
      return r.result.value;
    };
    await page("Page.enable");
    await page("Emulation.setDeviceMetricsOverride", {
      width: W,
      height: H,
      deviceScaleFactor: 1,
      mobile: false,
    });
    if (pass === "before") {
      await page("Network.enable");
      await page("Network.setBlockedURLs", { urls: ["*/assets/crew/gait-*"] });
    }
    const url = new URL(`http://127.0.0.1:${port}/crew.html`);
    for (const [k, v] of Object.entries({
      prefab: opt("--prefab", "fed.l.bastion"),
      body: opt("--body", "male"),
      hand: opt("--hand", ""),
      handscale: opt("--hand-scale", ""),
      hair: opt("--hair", ""),
      equip,
      x: X,
      y: Y,
      w: W,
      h: H,
      clear: "stage",
    }))
      if (v !== "") url.searchParams.set(k, String(v));
    for (const [k, v] of new URLSearchParams(opt("--query", "")))
      url.searchParams.set(k, v);
    await page("Page.navigate", { url: String(url) });
    for (let i = 0; i < 900; i++) {
      if (await js("!!window.__crewReady").catch(() => false)) break;
      await sleep(200);
    }
    const error = await js("window.__crewError || ''");
    if (error) throw Error(error);
    for (let i = 0; i < 300 && !(await js("window.__crew.settled()")); i++)
      await sleep(200);
    await js(
      "document.getElementById('hud').style.display='none';window.__crew.freeze()",
    );
    // The game view keeps the game's camera; wheel it in from the clamp to a known zoom.
    const zoom = Number(opt("--zoom", 3.5));
    await js(
      `(()=>{const c=document.getElementById("view");const w=(d)=>c.dispatchEvent(new WheelEvent("wheel",{deltaY:d,cancelable:true}));for(let i=0;i<12;i++)w(-300);const d=${Math.log(zoom / 2) * 1000};for(let i=0;i<5;i++)w(d/5)})()`,
    );
    const trace = [];
    for (const name of opt("--views", "side,quarter,game").split(",")) {
      const dir = join(out, `${name}-${pass}`);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      const view = JSON.stringify(VIEWS[name]) ?? "undefined";
      // Every view starts from the same spot and settles into steady travel first.
      await js(
        `Object.assign(window.__crew.state,{localX:${X},localY:${Y}});window.__crew.travel(640,${JSON.stringify(route ? leg(0) : 0)},${view},false);${route ? "" : `window.__crew.travel(1056,${speed},${view},false)`}`,
      );
      for (let f = 0; f < frames; f++) {
        // Rendering and reading the canvas in one task keeps the frame that was just drawn.
        const [data, row] = await js(
          `(()=>{window.__crew.travel(${every},${JSON.stringify(route ? leg((f * every) / 1000) : speed)},${view});const v=window.__crew.visual();return [document.getElementById("view").toDataURL("image/png"),[v.playbackRate,v.activeClips.join("+"),-v.root.position.z]]})()`,
        );
        // The renderer can keep the empty view of a skipped frame; never record it as a clip.
        if (data.length < W * H * 0.08) {
          await session.send("Target.closeTarget", { targetId });
          return false;
        }
        writeFileSync(
          join(dir, `${String(f).padStart(4, "0")}.png`),
          Buffer.from(data.split(",")[1], "base64"),
        );
        trace.push([name, f, ...row]);
      }
    }
    writeFileSync(join(out, `${pass}.json`), JSON.stringify(trace));
    console.log(pass, frames, "frames per view", trace[0], trace.at(-1));
    await session.send("Target.closeTarget", { targetId });
    return true;
  };
  for (const pass of opt("--passes", "before,after").split(",")) {
    let tries = 0;
    while (!(await record(pass)))
      if (++tries === 3) throw Error(`${pass}: the renderer drew nothing`);
      else console.log(pass, "drew nothing, starting over");
  }
} finally {
  session.close();
  chrome.kill();
  vite?.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
