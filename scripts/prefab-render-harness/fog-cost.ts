/**
 * What the moving fog costs on this graphics card. It measures by itself in about a minute: no fog, fog that
 * stands still and fog that moves, with three settings, at the edge of a field and in the thick of it.
 *
 * Pictures are drawn one after the other as fast as they come, each waits until the card is done with it, and
 * the clock of the game goes on by a sixtieth of a second for each. So the rate of the screen does not matter,
 * and the difference between two rows is what the fog adds to a picture at 60 a second.
 * `fog-cost-build.mjs` makes a folder of it that any web server can show.
 *   ?size=2560x1440  ?quick  ?backend=webgl|webgpu
 */
import "@babylonjs/core/Engines/AbstractEngine/abstractEngine.timeQuery";
import "@babylonjs/core/Engines/Extensions/engine.query";
import "@babylonjs/core/Engines/WebGPU/Extensions/engine.query";
import type { Scene } from "@babylonjs/core/scene";
import type { AreaView } from "../../packages/render/src/environment/area-view";
import type { RenderQuality } from "../../packages/render/src/render-quality";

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
  hold(ms: number): void;
  readonly now?: AreaView;
}
type Engine = ReturnType<Scene["getEngine"]> & {
  _gl?: WebGL2RenderingContext;
  _device?: { queue: { onSubmittedWorkDone(): Promise<void> } };
  captureGPUFrameTime?: (on: boolean) => void;
  getGPUFrameTimeCounter?: () => { current: number };
};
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

const STATES = ["no fog", "still fog", "moving fog"] as const,
  /** As the game does it: with fewer points the fog moves in its coarse step. */
  SETTINGS = [
    { name: "low", renderScale: 0.67 },
    { name: "medium", renderScale: 0.85 },
    { name: "high", renderScale: 1 },
  ].slice(quick ? -1 : 0),
  /** Metres from the middle of the dark field. */
  PLACES = [
    { name: "edge of the field", x: 2290, y: -180 },
    { name: "thick of it", x: 1480, y: -180 },
  ],
  STEP_MS = 1000 / 60,
  /** Each case is measured twice, forwards and backwards, so that a card that warms up treats all alike. */
  ROUNDS = 2,
  PART_MS = 1000,
  /** Milliseconds of the pictures before each part: first the fog comes or goes, which takes some seconds
   * (`createAmbienceGlide`, a tenth at the most each time), then the ship draws its wake. */
  SETTLE = [
    ...Array.from({ length: 56 }, () => 100),
    ...Array.from({ length: quick ? 4 : 30 }, () => 33),
  ];
interface Row {
  setting: string;
  place: string;
  state: (typeof STATES)[number];
  /** Milliseconds of each round: processor and card together, and the card alone where it tells. */
  whole: number[];
  card: number[];
  fog?: number;
}
const rows: Row[] = SETTINGS.flatMap(({ name: setting }) =>
  PLACES.flatMap(({ name: place }) =>
    STATES.map((state) => ({ setting, place, state, whole: [], card: [] })),
  ),
);
const mean = (all: number[]) =>
    all.length ? all.reduce((a, b) => a + b, 0) / all.length : NaN,
  /** Without the slowest and the fastest tenth. */
  calm = (all: number[]) => {
    const cut = Math.floor(all.length / 10),
      sorted = [...all].sort((a, b) => a - b);
    return mean(sorted.slice(cut, sorted.length - cut));
  },
  ms = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : "–"),
  of = (setting: string, place: string, state: string) =>
    rows.find(
      (r) => r.setting === setting && r.place === place && r.state === state,
    )!,
  /** What moving adds to still fog, and how far the two rounds are apart. */
  adds = (setting: string, place: string, from = "still fog") => {
    const a = of(setting, place, from).whole,
      each = of(setting, place, "moving fog").whole.map((v, i) => v - a[i]!);
    return {
      by: mean(each),
      apart: each.length > 1 ? Math.abs(each[0]! - each[1]!) / 2 : NaN,
    };
  };
function draw() {
  el("rows").innerHTML =
    `<table><tr><th>Setting</th><th>Where</th><th>No fog, ms</th><th>Still fog, ms</th><th>Moving fog, ms</th><th>Moving adds, ms</th></tr>${SETTINGS.flatMap(
      ({ name: s }) =>
        PLACES.map(({ name: p }) => {
          const add = adds(s, p);
          return `<tr><td>${s}</td><td>${p}</td>${STATES.map((state) => `<td>${ms(mean(of(s, p, state).whole))}</td>`).join("")}<td><b>${ms(add.by)}</b>${Number.isFinite(add.apart) ? ` ± ${ms(add.apart)}` : ""}</td></tr>`;
        }),
    ).join("")}</table>`;
}
/** Everything that is drawn waits here for `picture`. */
let waiting: FrameRequestCallback[] = [],
  clock = 4_000_000,
  phase = 0;
function picture(place: { x: number; y: number }, stepMs = STEP_MS) {
  const { __areas: areas } = page,
    engine = page.__scene.getEngine() as Engine;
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
  areas.hold(clock);
  areas.show();
  const all = waiting;
  waiting = [];
  for (const run of all) run(clock);
  if (engine._device) return engine._device.queue.onSubmittedWorkDone();
  // Reading a point waits until the card has drawn it.
  const gl = engine._gl!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  return undefined;
}
/** So that the page can show how far it is. */
const breathe = () => new Promise<void>((done) => setTimeout(done, 0));

async function measure() {
  const { __areas: areas, __world: world } = page,
    engine = page.__scene.getEngine() as Engine,
    kept = world.renderQuality(),
    timer = !!engine.getCaps().timerQuery && !!engine.captureGPUFrameTime,
    began = now();
  let hidden = document.hidden,
    done = 0;
  const hide = () => (hidden ||= document.hidden);
  document.addEventListener("visibilitychange", hide);
  if (timer) engine.captureGPUFrameTime!(true);
  for (const r of rows) ((r.whole = []), (r.card = []));
  el("buttons").hidden = true;
  el("big").textContent = "";
  async function part(row: Row, place: (typeof PLACES)[number], n?: number) {
    el("head").textContent =
      `Measuring ${++done} of ${rows.length * ROUNDS}. Please keep this window in front.`;
    draw();
    areas.change = row.state === "no fog" ? { fog: { density: 0 } } : undefined;
    world.setRenderQuality({
      fogMotion: row.state === "moving fog" ? "full" : "off",
    });
    phase = -SETTLE.reduce((a, b) => a + b, 0) / 1000;
    for (const [i, stepMs] of SETTLE.entries()) {
      await picture(place, stepMs);
      if (i % 10 === 9) await breathe();
    }
    row.fog = areas.now?.ambience.fog.density;
    const whole: number[] = [],
      card: number[] = [],
      from = now();
    for (let i = 0; n ? i < n : i < 12 || now() - from < PART_MS; i++) {
      const start = now();
      await picture(place);
      whole.push(now() - start);
      const gpu = timer ? engine.getGPUFrameTimeCounter!().current : 0;
      if (gpu > 0) card.push(gpu / 1e6);
      if (i % 10 === 9) await breathe();
    }
    row.whole.push(calm(whole));
    if (card.length) row.card.push(calm(card));
    return whole.length;
  }
  for (const setting of SETTINGS) {
    world.setRenderQuality({ renderScale: setting.renderScale });
    for (const place of PLACES) {
      const mine = STATES.map((s) => of(setting.name, place.name, s));
      // The same number of pictures for all three, so that they see the same.
      let n = quick ? 6 : undefined;
      for (const row of [...mine].reverse()) n = await part(row, place, n);
      for (const row of mine) await part(row, place, n);
    }
  }
  document.removeEventListener("visibilitychange", hide);
  if (timer) engine.captureGPUFrameTime!(false);
  world.setRenderQuality(kept);
  const gl = engine.getInfo?.(),
    most = adds("high", "thick of it"),
    fine = "0.6 ms is the most it may cost.",
    report = {
      kind: "fog-cost",
      at: new Date(performance.timeOrigin).toISOString(),
      seconds: Math.round((now() - began) / 1000),
      backend: world.getRenderBackend().active,
      card: gl,
      points: `${engine.getRenderWidth()}x${engine.getRenderHeight()} at high`,
      hidden,
      addsHighThickMs: +most.by.toFixed(3),
      rows: rows.map((r) => ({
        ...{ setting: r.setting, place: r.place, state: r.state },
        ...{ fog: r.fog && +r.fog.toFixed(2) },
        wholeMs: r.whole.map((v) => +v.toFixed(3)),
        cardMs: r.card.map((v) => +v.toFixed(3)),
      })),
    };
  page.__fogCost = report;
  draw();
  el("head").textContent = hidden
    ? "The window was hidden for a while. Please measure again."
    : "Moving fog adds this much to a picture, high setting, in the thick of it:";
  el("big").textContent = `${ms(most.by)} ms`;
  el("small").textContent =
    `${fine} At 60 pictures a second there are 16.67 ms for each. ± is how far two rounds were apart. ${report.backend}, ${report.points}, ${gl?.renderer ?? ""}, ${report.seconds} s.`;
  el("other").textContent =
    report.backend === "webgl" ? "Measure with WebGPU" : "Measure with WebGL2";
  el("buttons").hidden = false;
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
    backend = asked.get("backend");
  if (backend) localStorage.setItem("sidereal.render-backend.v1", backend);
  asked.set("w", String(width));
  asked.set("h", String(height));
  history.replaceState(null, "", `?${asked}`);
  el("copy").onclick = () => void copy();
  el("again").onclick = () => void measure();
  el("other").onclick = () => {
    const active = page.__world.getRenderBackend().active;
    location.search = new URLSearchParams({
      size,
      backend: active === "webgl" ? "webgpu" : "webgl",
    }).toString();
  };
  await import("./ambience");
  addEventListener("resize", fit);
  while (!page.__ready) {
    if (page.__error) throw Error(page.__error);
    await new Promise((done) => setTimeout(done, 100));
  }
  fit();
  // From here on nothing is drawn but by `picture`.
  window.requestAnimationFrame = (run) => waiting.push(run);
  while (!waiting.length) await new Promise((done) => setTimeout(done, 50));
  // Shaders of all states and the pictures of the missiles come first.
  page.__world.setRenderQuality({ fogMotion: "full", renderScale: 1 });
  const has = () => page.__scene.getMeshByName("fog-stream")?.isEnabled();
  for (let i = 0; i < 600 && (i < 60 || !has()); i++) {
    await picture(PLACES[1]!, 50);
    await breathe();
  }
  if (!has()) throw Error("The moving fog did not start on this card");
  await measure();
}
main().catch((error: unknown) => {
  el("head").textContent = `It stopped: ${String(error)}`;
  page.__error = String(error);
});
