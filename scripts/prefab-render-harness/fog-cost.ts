/** The real game renderer, on a fixed 60 Hz flight. Build with fog-cost-build.mjs.
 * ?style=smoke|streaks  ?size=3440x1440  ?backend=webgl|webgpu  ?quick (asset check only) */
import { cardTimer, type TimerEngine } from "./fog-cost-timer";
import { frameCost, median, motionCost } from "./fog-cost-stats";
import type { Scene } from "@babylonjs/core/scene";
import type { AreaView } from "../../packages/render/src/environment/area-view";
import {
  RENDER_QUALITY_STORAGE_KEY,
  type RenderQuality,
} from "../../packages/render/src/render-quality";

const el = (id: string) => document.getElementById(id)!,
  asked = new URLSearchParams(location.search),
  quick = asked.has("quick"),
  /** The folder may lie anywhere on a server, but the game asks for its files at the root. */
  home = new URL(".", location.href).pathname,
  near = (url: string) =>
    /^\/(assets|objects|reviewed-)/.test(url) &&
    !url.startsWith(home + "assets/")
      ? home + url.slice(1)
      : url,
  now = () => Performance.prototype.now.call(performance),
  size =
    asked.get("size") ??
    `${Math.round(screen.width * devicePixelRatio)}x${Math.round(screen.height * devicePixelRatio)}`,
  [width, height] = size.split("x").map(Number) as [number, number];
if (home !== "/") {
  const fetched = window.fetch,
    open = XMLHttpRequest.prototype.open;
  window.fetch = (what, how) =>
    fetched(typeof what === "string" ? near(what) : what, how);
  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ) {
    return (open as (...all: unknown[]) => void).call(
      ...([this, method, near(String(url)), ...rest] as const),
    );
  } as typeof open;
}

interface Areas {
  at: { x: number; y: number; heading: number };
  half: number;
  thrust: number;
  change?: unknown;
  missiles: { id: string; x: number; y: number; vx: number; vy: number }[];
  show(): void;
  clock(s: number): void;
  readonly now?: AreaView;
}
const page = window as unknown as {
  __ready?: boolean;
  __error?: string;
  __scene: Scene;
  __areas: Areas;
  __world: {
    renderQuality(): RenderQuality;
    setRenderQuality(change: Partial<RenderQuality>): void;
    getRenderBackend(): { active: string };
  };
  __fogCost?: unknown;
};

const SETTINGS = [
    { name: "high", renderScale: 1 },
    { name: "medium", renderScale: 0.85 },
    { name: "low", renderScale: 0.67 },
  ].slice(0, quick ? 1 : 3),
  PLACES = [
    { name: "thick", x: 1480, y: -180 },
    { name: "edge", x: 2290, y: -180 },
  ].slice(0, quick ? 1 : 2),
  STEP_MS = 1000 / 60,
  FRAMES = quick ? 4 : 16,
  ROUNDS = quick ? 1 : 5;
type Place = (typeof PLACES)[number];
interface Sample {
  cardMs: number;
  /** Elapsed submission time, including synchronous driver stalls. */
  scriptMs: number;
  beforeSceneMs: number;
  sceneMs: number;
  afterSceneMs: number;
  evaluated: number;
  active: number;
  readbackMs: number;
  fog: number | undefined;
}
interface Row {
  setting: string;
  place: string;
  points: string;
  still: Sample[];
  moving: Sample[];
  clear: Sample[];
}
const card = (samples: Sample[]) => samples.map((s) => s.cardMs);
const ms = (value: number) => (Number.isFinite(value) ? value.toFixed(2) : "–");
function draw(rows: Row[]) {
  el("rows").innerHTML =
    `<table><tr><th>Scale</th><th>Where</th><th>No fog, ms</th><th>Still, ms</th><th>Moving, ms</th><th>Moving adds, ms</th><th>Pairs</th></tr>${rows
      .map((r) => {
        const { by, spread, pairs } = motionCost(card(r.still), card(r.moving));
        return `<tr><td>${r.setting} · ${r.points}</td><td>${r.place}</td>${[r.clear, r.still, r.moving].map((a) => `<td>${ms(median(card(a).filter(Number.isFinite)))}</td>`).join("")}<td><b>${ms(by)}</b>${pairs > 1 ? " ± " + ms(spread) : ""}</td><td>${pairs}</td></tr>`;
      })
      .join("")}</table>`;
}
/** Everything that is drawn waits here for `picture`. */
let waiting: FrameRequestCallback[] = [],
  clock = 4_000_000,
  phase = 0,
  delta = STEP_MS;
function picture(place: { x: number; y: number }, stepMs = STEP_MS) {
  const { __areas: areas } = page;
  clock += stepMs;
  phase += stepMs / 1000;
  // A circle of 110 m at 60 m/s with the engines on, and two missiles beside it.
  const turn = (phase * 60) / 110,
    x = place.x + 110 * Math.cos(turn),
    y = place.y + 110 * Math.sin(turn),
    v = { vx: -60 * Math.sin(turn), vy: 60 * Math.cos(turn) };
  Object.assign(areas, {
    at: { x, y, heading: turn },
    ...{ half: 66, thrust: 0.9 },
    missiles: [22, -26].map((side, i) => ({
      ...{ id: `m${i}`, ...v },
      x: x + side * Math.cos(turn),
      y: y + side * Math.sin(turn),
    })),
  });
  // Leave performance.now() real. Freezing it defeats the time budgets for
  // other background work.
  delta = stepMs;
  areas.clock(1_800_000_000 + clock / 1000);
  areas.show();
  const all = waiting;
  waiting = [];
  for (const run of all) run(clock);
}
const breathe = () => new Promise<void>((done) => setTimeout(done, 0));
async function measure() {
  const { __areas: areas, __world: world, __scene: scene } = page,
    engine = scene.getEngine(),
    kept = world.renderQuality(),
    saved = localStorage.getItem(RENDER_QUALITY_STORAGE_KEY),
    began = now(),
    expired = () => !quick && now() - began >= 82_000,
    timer = cardTimer(engine as unknown as TimerEngine, expired),
    rows: Row[] = [],
    has = () => !!scene.getMeshByName("fog-stream")?.isEnabled();
  // The game persists each patch. Leave saved preferences intact even if
  // the tab closes in the middle of a run.
  function setQuality(patch: Partial<RenderQuality>) {
    try {
      world.setRenderQuality(patch);
    } finally {
      if (saved === null) localStorage.removeItem(RENDER_QUALITY_STORAGE_KEY);
      else localStorage.setItem(RENDER_QUALITY_STORAGE_KEY, saved);
    }
  }
  let hidden = document.hidden,
    timedOut = false;
  const hide = () => {
    hidden ||= document.hidden;
  };
  document.addEventListener("visibilitychange", hide);
  el("buttons").hidden = true;
  el("big").textContent = "";
  el("rows").textContent = "";
  el("small").textContent = "";
  page.__fogCost = undefined;
  // Bound the number of outstanding pictures even during the warm-up.
  async function run(place: Place, n: number, step = STEP_MS) {
    for (let i = 0; i < n; i++) {
      if (expired()) return;
      picture(place, step);
      if (i % 8 === 7) await breathe();
    }
    await breathe();
  }
  async function sample(place: Place): Promise<Sample> {
    // The frame loop is synchronous. Measure around the real scene call,
    // outside the timer's query allocation, readback and event-loop waits.
    const render = scene.render,
      candidates = scene.getActiveMeshCandidates;
    let before = 0,
      inside = 0,
      after = 0,
      evaluated = 0,
      active = 0,
      start = 0,
      submitted: number | undefined;
    scene.render = function (...args) {
      if (submitted !== undefined)
        throw Error("Multiple scenes in a measured frame");
      const entering = now();
      before += entering - start;
      render.apply(this, args);
      submitted = now();
      inside += submitted - entering;
    };
    scene.getActiveMeshCandidates = function () {
      const list = candidates.call(this);
      evaluated += list.length;
      return list;
    };
    try {
      const from = now(),
        times = await timer!(() => {
          submitted = undefined;
          start = now();
          picture(place);
          const end = now();
          if (submitted === undefined)
            throw Error("Measured frame did not render");
          after += end - submitted;
          active += scene.getActiveMeshes().length;
        }, FRAMES);
      const script = before + inside + after;
      return {
        cardMs: frameCost(times, FRAMES),
        scriptMs: script / FRAMES,
        beforeSceneMs: before / FRAMES,
        sceneMs: inside / FRAMES,
        afterSceneMs: after / FRAMES,
        evaluated: evaluated / FRAMES,
        active: active / FRAMES,
        readbackMs: now() - from - script,
        fog: areas.now?.ambience.fog.density,
      };
    } finally {
      scene.render = render;
      scene.getActiveMeshCandidates = candidates;
    }
  }
  // Lightning must not fall into only one half of a pair.
  const style = asked.get("style") === "smoke" ? "smoke" : "streaks";
  const calm = {
    fog: { smoke: style === "smoke" ? 1 : 0 },
    storm: { perMinute: 0, brightness: 0 },
  };
  try {
    el("head").textContent =
      "Warming up the ship and fog. Keep this window in front.";
    setQuality({ fogMotion: "full", renderScale: 1 });
    areas.change = calm;
    const thick = PLACES[0]!;
    await run(thick, quick ? 8 : 64, 100);
    for (let i = 0; !has() && !expired() && i < 80; i++)
      await run(thick, 2, 100);
    if (!has() && !expired())
      throw Error("The moving fog did not start on this card");
    // Keep submitting work, without a wait after each frame.
    while (!quick && now() - began < 4000) await run(thick, 8);
    if (timer)
      outer: for (const setting of SETTINGS) {
        if (expired()) break;
        setQuality({ renderScale: setting.renderScale });
        for (const place of PLACES) {
          // Only one field transition per location. Discard the entire glide.
          areas.change = calm;
          await run(place, quick ? 2 : 72, 100);
          const row: Row = {
            setting: setting.name,
            place: place.name,
            points: `${engine.getRenderWidth()}x${engine.getRenderHeight()}`,
            still: [],
            moving: [],
            clear: [],
          };
          rows.push(row);
          for (let round = 0; round < ROUNDS; round++) {
            el("head").textContent =
              `${setting.name}, ${place.name} fog · round ${round + 1} of ${ROUNDS}. Keep this window in front.`;
            for (const moving of [false, true]) {
              if (expired()) break outer;
              setQuality({ fogMotion: moving ? "full" : "off" });
              // Same approach and turn for A and B. Let the wake fade in for
              // more than 1.6 simulated seconds, then settle at normal speed.
              phase = -2;
              await run(place, quick ? 3 : 19, 100);
              await run(place, quick ? 2 : 6);
              if (expired()) break outer;
              if (has() !== moving)
                throw Error("The requested fog setting did not take effect");
              (moving ? row.moving : row.still).push(await sample(place));
            }
            draw(rows);
          }
          // Keep clear-space timings separate, outside the interleaved pairs.
          if (!quick) {
            areas.change = { ...calm, fog: { density: 0 } };
            phase = -7.8;
            await run(place, 78, 100);
            if (expired()) break outer;
            if ((areas.now?.ambience.fog.density ?? 1) <= 0.002)
              row.clear.push(await sample(place));
          }
        }
      }
    timedOut = expired();
  } finally {
    document.removeEventListener("visibilitychange", hide);
    setQuality(kept);
    areas.change = undefined;
  }
  const first = rows[0],
    most = motionCost(card(first?.still ?? []), card(first?.moving ?? [])),
    valid = !hidden && !quick && most.pairs >= 3,
    gl = (
      engine as typeof engine & { getInfo?: () => { renderer: string } }
    ).getInfo?.(),
    report = {
      kind: "fog-cost",
      style,
      at: new Date().toISOString(),
      seconds: Math.round((now() - began) / 1000),
      backend: world.getRenderBackend().active,
      card: gl,
      hidden,
      timedOut,
      quick,
      timer: !!timer,
      framesPerSample: FRAMES,
      addsHighThickMs: valid ? most.by : null,
      spreadMs: valid ? most.spread : null,
      rows,
    };
  page.__fogCost = report;
  draw(rows);
  el("head").textContent =
    `High setting, in thick fog · ${style} · graphics card time per picture`;
  el("big").textContent = hidden
    ? "The window was hidden. Please measure again."
    : !timer
      ? "Card timing unavailable. Try the other renderer."
      : quick
        ? "Asset check only"
        : !valid
          ? "Too few valid pairs. Please measure again."
          : `Moving fog costs ${ms(most.by)} ms, give or take ${ms(most.spread)}.`;
  el("small").textContent =
    `Goal ≤ 0.60 ms. Median of paired differences ± median absolute deviation. ${report.backend}, ${first?.points ?? size} at high, ${gl?.renderer ?? ""}, ${report.seconds} s. ${timedOut ? "Time limit reached. Only completed samples are shown." : ""}`;
  if (first?.moving.length) {
    const samples = first.moving,
      part = (key: keyof Sample) => ms(median(samples.map((s) => s[key]!)));
    const p = document.createElement("p");
    p.textContent = `Submitting a moving frame took ${part("scriptMs")} ms. Median time before the scene was ${part("beforeSceneMs")} ms, drawing it ${part("sceneMs")} ms and finishing the frame ${part("afterSceneMs")} ms. This includes any driver stalls. The wait for results is separate.`;
    el("small").append(p);
  }
  el("other").textContent =
    report.backend === "webgl" ? "Measure with WebGPU" : "Measure with WebGL2";
  el("buttons").hidden = false;
}
function failed(error: unknown) {
  el("head").textContent = `It stopped: ${String(error)}`;
  page.__error = String(error);
  if (page.__world) el("buttons").hidden = false;
}
async function copy() {
  const text = JSON.stringify(page.__fogCost);
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Not a secure page: the old way.
    const area = document.createElement("textarea");
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  el("copy").textContent = "Copied";
  setTimeout(() => (el("copy").textContent = "Copy the numbers"), 2000);
}
async function main() {
  const canvas = el("view"),
    fit = () => {
      canvas.style.transform = `scale(${Math.max(innerWidth / canvas.clientWidth, innerHeight / canvas.clientHeight)})`;
    },
    backend = asked.get("backend") ?? "auto",
    key = "sidereal.render-backend.v1",
    previous = localStorage.getItem(key);
  localStorage.setItem(key, backend);
  // Compare scales with all other features held fixed. A saved frame
  // limit would otherwise drop synchronous frames in a timing batch.
  asked.set("quality", "high");
  asked.set("frameLimit", "0");
  asked.set("w", String(width));
  asked.set("h", String(height));
  history.replaceState(null, "", `?${asked}`);
  el("copy").onclick = () => void copy();
  el("again").onclick = () => void measure().catch(failed);
  el("other").onclick = () => {
    const active = page.__world.getRenderBackend().active;
    location.search = new URLSearchParams({
      size,
      style: asked.get("style") ?? "streaks",
      backend: active === "webgl" ? "webgpu" : "webgl",
    }).toString();
  };
  await import("./ambience");
  addEventListener("resize", fit);
  while (!page.__ready) {
    if (page.__error) throw Error(page.__error);
    await new Promise((done) => setTimeout(done, 100));
  }
  if (previous === null) localStorage.removeItem(key);
  else localStorage.setItem(key, previous);
  fit();
  page.__scene.getEngine().getDeltaTime = () => delta;
  // From here on nothing is drawn but by `picture`.
  window.requestAnimationFrame = (run) => waiting.push(run);
  while (!waiting.length) await new Promise((done) => setTimeout(done, 50));
  await measure();
}
main().catch(failed);
