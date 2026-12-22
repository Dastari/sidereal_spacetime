/** Headless crew motion measurements on the real rig: node bundle built by crew-motion-build.mjs. */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  SCENARIOS,
  commandAt,
  createProbe,
  createReviewActor,
  scenarioSeconds,
} from "./crew-motion-driver";

import { Logger } from "@babylonjs/core/Misc/logger";
Logger.LogLevels = Logger.ErrorLogLevel;
const args = process.argv.slice(2);
const opt = (n: string, d = "") => {
  const i = args.indexOf(n);
  return i < 0 ? d : args[i + 1];
};
const assets = opt("--assets");
const only = opt("--only").split(",").filter(Boolean);
const read = (f: string) => new Uint8Array(readFileSync(join(assets, f)));
const gait = opt("--gait");
/** Boot part to wear, e.g. boots.work@narrow; bare feet without it. */
const boots = opt("--boots");
// Babylon's constant animation step is 16 ms; keep the game step identical.
const DT = 0.016;
const q = (v: number[], p: number) =>
  v.length
    ? [...v].sort((a, b) => a - b)[
        Math.min(v.length - 1, Math.floor(v.length * p))
      ]
    : NaN;

const out: Record<string, unknown> = {};
for (const [name, scenario] of Object.entries(SCENARIOS)) {
  if (only.length && !only.includes(name)) continue;
  const engine = new NullEngine();
  engine.getDeltaTime = () => DT * 1000;
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.useConstantAnimationDeltaTime = true;
  scene.activeCamera = new FreeCamera("c", new Vector3(0, 1, -4), scene);
  const actor = await createReviewActor(scene, {
    body: read("crew-body.glb"),
    animation: read("anim/crew-anims.glb"),
    gait:
      gait && existsSync(gait) ? new Uint8Array(readFileSync(gait)) : undefined,
    boots: boots
      ? {
          bytes: read(`parts/outfits/${boots}.glb`),
          covers: ["feet"],
        }
      : undefined,
  });
  if (scenario.item) actor.crew.setArmedClass(scenario.item);
  const probe = createProbe(actor);
  const slide: number[] = [],
    heights: number[] = [],
    spikes: { v: number; t: number; joint: string }[] = [],
    pelvis: number[] = [],
    head: number[] = [],
    fast: number[] = [],
    rates: number[] = [];
  /** Seconds at which each foot first touches the deck after a swing. */
  const falls: number[][] = [[], []];
  const lifted = [false, false];
  /** Metres each sole travels over the deck while it is within 3 mm of it, per contact. */
  const drags: number[] = [];
  const drag = [-1, -1];
  /** Furthest a touching sole moved in one frame, and how far the head tipped back from the chest. */
  let dragFrame = 0,
    nod = 0;
  let contactFrames = 0,
    frames = 0,
    low = Infinity,
    cuff = Infinity,
    ikError = 0,
    cost = 0;
  const series: unknown[] = [];
  const seconds = scenarioSeconds(scenario);
  for (let i = 0; i < Math.round((seconds + 0.5) / DT); i++) {
    const t = i * DT - 0.5;
    const command = commandAt(scenario, Math.max(0, t));
    actor.step(
      t < 0 ? { ...command, vx: 0, vy: 0, play: undefined } : command,
      DT,
    );
    const t0 = performance.now();
    scene.render();
    if (t > 0) cost += performance.now() - t0;
    const s = probe(DT);
    if (t < 0.02) continue;
    frames++;
    nod = Math.max(nod, s.nod);
    let down = false;
    s.feet.forEach((f, k) => {
      if (f.height > 0.03) lifted[k] = true;
      else if (f.height < 0.008 && lifted[k]) {
        lifted[k] = false;
        falls[k].push(t);
      }
    });
    s.feet.forEach((f, k) => {
      const touching = f.height < 0.003 && f.wasTouching;
      if (touching) {
        drag[k] = Math.max(0, drag[k]) + f.slide * DT;
        dragFrame = Math.max(dragFrame, f.slide * DT);
      } else if (drag[k] >= 0) {
        drags.push(drag[k]);
        drag[k] = -1;
      }
    });
    for (const f of s.feet) {
      low = Math.min(low, f.height);
      cuff = Math.min(cuff, f.cuff);
      if (f.height < 0.008 && f.wasDown) {
        slide.push(f.slide);
        down = true;
      }
    }
    heights.push(Math.min(...s.feet.map((f) => f.height)));
    if (down) contactFrames++;
    pelvis.push(s.pelvis.y);
    head.push(s.head.y);
    fast.push(s.fastest);
    spikes.push({ v: s.spike, t, joint: s.spikeJoint });
    if (actor.crew.playbackRate) rates.push(actor.crew.playbackRate);
    ikError = Math.max(ikError, actor.crew.footError);
    if (args.includes("--series"))
      series.push([
        +t.toFixed(3),
        ...s.feet.flatMap((f) => [+f.height.toFixed(4), +f.slide.toFixed(2)]),
        +s.pelvis.y.toFixed(4),
        +s.nod.toFixed(1),
        +s.spike.toFixed(1),
        s.spikeJoint,
        actor.crew.activeClips.join("+"),
      ]);
  }
  // Whole cycles between landings of the same foot, once the start has passed.
  const cycles = falls.flatMap((f) =>
    f
      .filter((t) => t > 0.8)
      .slice(1)
      .map((t, i, list) => t - (i ? list[i - 1] : f.filter((u) => u > 0.8)[0])),
  );
  const cycle = cycles.reduce((a, b) => a + b, 0) / cycles.length;
  const worst = [...spikes].sort((a, b) => b.v - a.v).slice(0, 4);
  out[name] = {
    slideMedian: +q(slide, 0.5).toFixed(3),
    slideP95: +q(slide, 0.95).toFixed(3),
    slideMax: +q(slide, 1).toFixed(3),
    dragMmPerStep: drags.length
      ? +((1000 * drags.reduce((a, b) => a + b, 0)) / drags.length).toFixed(1)
      : 0,
    dragMmMax: +(1000 * Math.max(0, ...drags)).toFixed(1),
    dragMmFrame: +(1000 * dragFrame).toFixed(1),
    headBackDeg: +nod.toFixed(1),
    playback: +q(rates, 0.5).toFixed(2),
    playbackMax: +q(rates, 1).toFixed(2),
    stepsPerMin: Number.isFinite(cycle) ? Math.round(120 / cycle) : null,
    contactShare: +(contactFrames / frames).toFixed(2),
    lowestSoleMm: +(low * 1000).toFixed(1),
    lowestCuffMm: +(cuff * 1000).toFixed(1),
    pelvisRangeMm: +(
      (Math.max(...pelvis) - Math.min(...pelvis)) *
      1000
    ).toFixed(0),
    headRangeMm: +((Math.max(...head) - Math.min(...head)) * 1000).toFixed(0),
    jointRateP95: +q(fast, 0.95).toFixed(1),
    jointRateMax: +q(fast, 1).toFixed(1),
    rateJumpP95: +q(
      spikes.map((s) => s.v),
      0.95,
    ).toFixed(1),
    rateJumpMax: +worst[0].v.toFixed(1),
    worst: worst
      .map((w) => `${w.joint}@${w.t.toFixed(2)}s=${w.v.toFixed(0)}`)
      .join(" "),
    ikErrorMm: +(ikError * 1000).toFixed(1),
    frameUs: Math.round((cost / frames) * 1000),
    ...(series.length ? { series } : {}),
  };
  scene.dispose();
  engine.dispose();
}
if (args.includes("--json")) console.log(JSON.stringify(out, null, 1));
else
  console.table(
    Object.fromEntries(
      Object.entries(out).map(([k, v]) => {
        const { series, ...row } = v as Record<string, unknown>;
        for (const line of (series as unknown[][]) ?? [])
          console.log(line.join(" "));
        return [k, row];
      }),
    ),
  );
