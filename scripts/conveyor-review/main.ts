/** Review page for the conveyor network and the first test factory (#469).
 * Local rules only: no connection, no authority. Test content.
 *
 *   npx vite --config scripts/conveyor-review/vite.config.ts --port 5490
 *   /scripts/conveyor-review/index.html?mode=chain|belts|full|patterns|sheet|stock|load
 *
 * `window.review` steps and frames the scene for shoot.mjs. With `&play` it
 * runs by itself and the keys work: P power, B block the store, F faster,
 * space pause. */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { SceneInstrumentation } from "@babylonjs/core/Instrumentation/sceneInstrumentation";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { BeltSpeed } from "../../packages/content/src/conveyor";
import { manufacturingCatalog } from "../../packages/content/src/manufacturing";
import {
  beatPhase,
  createFloor,
  stepFloor,
  type Floor,
} from "../../packages/sim/src/factory-floor";
import {
  emptyBin,
  emptyLayout,
  firstChain,
  lay,
  PATTERNS,
  patternFloor,
  stockBin,
} from "../../packages/sim/src/factory-floor-demo";
import { testFactory } from "../../packages/sim/src/factory-floor-full";
import type {
  ConveyorPiece,
  FactoryLayout,
} from "../../packages/sim/src/conveyor-layout";
import type { PieceState } from "../../packages/sim/src/conveyor-network";
import {
  loadPieceShapes,
  loadStock,
} from "../../packages/render/src/conveyor/assets";
import {
  createFloorView,
  type FloorViewOverride,
} from "../../packages/render/src/conveyor/floor-view";
import {
  createMachine,
  type MachineView,
} from "../../packages/render/src/conveyor/machines";
import { createFactoryStage } from "../../packages/render/src/conveyor/stage";

type Label = { x: number; y: number; z?: number; text: string; big?: boolean };
type Show = {
  floor: Floor;
  override?: FloorViewOverride;
  labels: Label[];
  /** Middle and half height of the opening view, in metres. */
  view: [x: number, y: number, half: number];
};
const query = new URLSearchParams(location.search);
const mode = query.get("mode") ?? "chain";
const faction = query.get("faction") ?? "federation";
const catalog = manufacturingCatalog();

function sheet(): Show {
  const layout = emptyLayout(30, 18);
  const labels: Label[] = [];
  const looks = new Map<string, string>();
  const states = new Map<string, PieceState>();
  const put = (
    text: string,
    x: number,
    y: number,
    piece: Partial<ConveyorPiece>,
    look?: string,
    middle = 0.5,
  ) => {
    const id = "s" + layout.pieces.length;
    layout.pieces.push({
      id,
      kind: "straight",
      x,
      y,
      level: 0,
      turns: 0,
      ...piece,
    });
    if (look) looks.set(id, look);
    labels.push({ x: x + middle, y: y - 0.55, z: 0, text });
    return id;
  };
  put("Straight", 2, 14, {}, "straight");
  put("Corner left", 5, 14, { kind: "corner-left" });
  put("Corner right", 8, 14, { kind: "corner-right" });
  put("Ramp up", 11, 14, { kind: "ramp-up" }, undefined, 1);
  put("Ramp down", 15, 14, { kind: "ramp-down" }, undefined, 1);
  put("Lift up, one level", 19, 14, { kind: "lift-up", rise: 1 });
  put("Lift down, two levels", 23, 14, { kind: "lift-down", rise: 2 });
  put("Splitter", 2, 10, { kind: "splitter" });
  put("Merger", 5, 10, { kind: "merger" });
  put("Sorter (plate shows the item)", 8.0, 10, {
    kind: "sorter",
    filter: ["copper-cathode"],
  });
  put("Buffer, 24 units", 12, 10, { kind: "buffer" });
  put("Machine feed", 15, 10, {}, "feed-in");
  put("Machine take-off", 18, 10, {}, "feed-out");
  put("End stop", 21, 10, {}, "end-stop");
  layout.stores.push({ id: "store", x: 26, y: 11, turns: 0 });
  labels.push({ x: 26, y: 9.45, z: 0, text: "Storage" });
  put("Bridge, level 2", 2, 6, { level: 1 }, "bridge");
  put("Raised belt on posts", 5, 6, { level: 1 }, "straight");
  put("Raised corner", 8, 6, { level: 1, kind: "corner-left" });
  put("Raised ramp", 11, 6, { level: 1, kind: "ramp-up" }, undefined, 1);
  put("Raised splitter", 15, 6, { level: 1, kind: "splitter" });
  put("Level 3 belt", 19, 5, { level: 2 }, "straight");
  put("Level 4 belt", 23, 5, { level: 3 }, "straight");
  (
    [
      ["running", "Running"],
      ["idle", "Idle"],
      ["blocked", "Blocked"],
      ["unpowered", "No power"],
      ["damaged", "Damaged (blinks)"],
      ["obstructed", "Obstructed"],
    ] as const
  ).forEach(([state, text], i) =>
    states.set(put(text, 2 + i * 4, 2, {}, "straight"), state),
  );
  return {
    floor: createFloor(catalog, layout, {}, { store: emptyBin(600) }),
    override: {
      look: (p) => looks.get(p.id),
      state: (p) => states.get(p.id) ?? "running",
    },
    labels,
    view: [14.5, 8.9, 7.6],
  };
}
/** Every belt product on its own short belt, one part of the list at a time. */
function stockSheet(all: string[]): Show {
  const across = 9,
    rows = 5;
  const page = Number(query.get("part") ?? 1) - 1;
  const ids = all.slice(page * across * rows, (page + 1) * across * rows);
  const layout = emptyLayout(across * 2, rows * 2);
  const labels: Label[] = [];
  ids.forEach((id, i) => {
    const x = (i % across) * 2,
      y = 2 * rows - 1 - Math.floor(i / across) * 2;
    layout.pieces.push({
      id: "k" + i,
      kind: "straight",
      x,
      y,
      level: 0,
      turns: 0,
    });
    labels.push({
      x: x + 0.5,
      y: y - 0.1,
      text: catalog.get(id)?.name ?? id,
    });
  });
  const floor = createFloor(catalog, layout, {}, {});
  ids.forEach((id, i) => {
    for (const k of [0, 1]) {
      const slot = i * 2 + k;
      floor.state.belts.loads[slot] = { id: slot + 1, product: id };
      floor.state.belts.from[slot] = slot;
    }
  });
  return {
    floor,
    override: { look: () => "straight", state: () => "idle" },
    labels,
    view: [across - 0.5, rows + 0.1, 5.1],
  };
}
/** One long belt with next to nothing on it, and a full belt that joins a busy
 * one. The shot list feeds the far store and opens and shuts the exits. */
function belts(): Show {
  let f = emptyLayout(28, 17);
  f.stores = [
    { id: "far", x: 2, y: 15, turns: 0 },
    { id: "far-out", x: 26, y: 15, turns: 0 },
    { id: "main", x: 2, y: 4, turns: 0 },
    { id: "side", x: 5, y: 9, turns: 0 },
    { id: "main-out", x: 26, y: 4, turns: 0 },
  ];
  f = lay(
    f,
    "far",
    [3, 15],
    [7, 15],
    [7, 12],
    [11, 12],
    [15, 12, 1],
    [17, 12, 1],
  );
  f = lay(f, "far-2", [17, 12, 1], [17, 15, 1], [21, 15], [24, 15]);
  f = lay(f, "main", [3, 3], [24, 3]);
  f = lay(f, "side", [6, 9], [12, 9], [12, 3]);
  const floor = createFloor(
    catalog,
    f,
    {},
    {
      far: stockBin({}, [["copper-cathode"], ["copper-cathode"]]),
      "far-out": emptyBin(),
      main: stockBin({ steel: 9000 }, [["steel"], ["steel"]]),
      side: stockBin({ glass: 9000 }, [["glass"], ["glass"]]),
      "main-out": emptyBin(),
    },
  );
  return { floor, labels: [], view: [14, 8.5, 8.4] };
}
/** Many long belts, for the cost measurement. */
function heavy(count: number): Show {
  const rows = Math.ceil(count / 60);
  const layout: FactoryLayout = emptyLayout(40, rows * 3 + 2);
  const bins: Floor["state"]["bins"] = {};
  const goods = [...catalog.values()]
    .filter((p) => stock.has(p.id))
    .map((p) => p.id);
  for (let r = 0; r < rows; r++) {
    layout.stores.push(
      { id: "a" + r, x: 2, y: 3 * r + 2, turns: 0 },
      { id: "b" + r, x: 38, y: 3 * r + 2, turns: 0 },
    );
    const lane = goods.slice(r * 6, r * 6 + 6);
    bins["a" + r] = stockBin(Object.fromEntries(lane.map((g) => [g, 1e6])), [
      lane,
      [],
    ]);
    bins["b" + r] = emptyBin(1e9);
    for (let x = 3; x < 37; x++)
      layout.pieces.push({
        id: r + "." + x,
        kind: "straight",
        x,
        y: 3 * r + 1,
        level: 0,
        turns: 0,
      });
  }
  const floor = createFloor(catalog, layout, {}, bins);
  for (let i = 0; i < 20 * 40; i++) stepFloor(floor);
  return { floor, labels: [], view: [20, rows * 1.5 + 1, 10] };
}

const canvas = document.querySelector<HTMLCanvasElement>("#view")!;
const overlay = document.querySelector<HTMLCanvasElement>("#labels")!;
const engine = new Engine(canvas, true, { preserveDrawingBuffer: true });
const scene = new Scene(engine);
scene.useRightHandedSystem = true;
const url = (path: string) => "/" + path;
const [shapes, stock] = await Promise.all([
  loadPieceShapes(scene, url, faction),
  mode === "sheet" ? new Map<string, never>() : loadStock(scene, url),
]);
const show: Show =
  mode === "sheet" || query.has("crates")
    ? sheet()
    : mode === "stock"
      ? stockSheet([...catalog.keys()].filter((id) => stock.has(id)))
      : mode === "load"
        ? heavy(Number(query.get("count") ?? 300))
        : mode === "patterns"
          ? {
              floor: patternFloor(catalog),
              labels: PATTERNS.map((p, i) => ({
                x: p.x + 7,
                y: p.y - 0.55,
                z: 0,
                text: i + 1 + ". " + p.name,
                big: true,
              })),
              view: [23, 16.7, 13.3],
            }
          : mode === "belts"
            ? belts()
            : mode === "full"
              ? {
                  floor: testFactory(catalog),
                  labels: [],
                  view: [25, 15.5, 16],
                }
              : { floor: firstChain(catalog), labels: [], view: [15, 9, 8] };
let { floor } = show;
const { bounds, machines: spots, walkways } = floor.state.layout;
const stage = createFactoryStage(scene, { width: bounds.x1, depth: bounds.y1 });
stage.mark(walkways);
const theme = [
  "federation",
  "riftjack",
  "aurelian",
  "industrial",
  "crystalline",
  "security",
].includes(faction)
  ? faction
  : "industrial";
const machines = new Map<string, MachineView>(
  await Promise.all(
    spots.map(
      async (spot) =>
        [spot.id, await createMachine(scene, url, theme, spot)] as const,
    ),
  ),
);
for (const m of machines.values())
  for (const mesh of m.meshes) stage.include(mesh);
const average = new Map<string, number[]>();
for (const [id, data] of stock) {
  const c = data.colors!,
    sum = [0, 0, 0];
  for (let i = 0; i < c.length; i++) if (i % 4 < 3) sum[i % 4] += c[i];
  const top = Math.max(...sum) || 1;
  average.set(
    id,
    sum.map((v) => (v / top) * 0.85),
  );
}
const view = createFloorView(
  scene,
  shapes,
  stock,
  machines,
  (id) => average.get(id) ?? [0.4, 0.4, 0.4],
);
view.track((mesh, casts) => stage.include(mesh, casts));
view.setFloor(floor, show.override);

let camera: { x: number; y: number; half: number; turn: number; tilt: number } =
  { x: show.view[0], y: show.view[1], half: show.view[2], turn: 0, tilt: 0.72 };
let clock = 0,
  seconds = 0,
  labels = show.labels;
const size = () => {
  engine.resize();
  overlay.width = innerWidth;
  overlay.height = innerHeight;
};
function draw() {
  const { x, y, half, turn, tilt } = camera;
  stage.camera.target = new Vector3(x, 0.6, -y);
  stage.camera.alpha = Math.PI / 2 + turn;
  stage.camera.beta = tilt;
  stage.frame(half, innerWidth / innerHeight);
  view.update(clock * 20, seconds);
  scene.render();
  const c = overlay.getContext("2d")!;
  c.clearRect(0, 0, overlay.width, overlay.height);
  for (const l of labels) {
    const at = Vector3.Project(
      new Vector3(l.x, l.z ?? 0, -l.y),
      Matrix.Identity(),
      scene.getTransformMatrix(),
      stage.camera.viewport.toGlobal(innerWidth, innerHeight),
    );
    c.font = `600 ${l.big ? 19 : 14}px sans-serif`;
    c.textAlign = "center";
    const w = c.measureText(l.text).width + 12;
    c.fillStyle = "rgba(3,8,18,.78)";
    c.fillRect(at.x - w / 2, at.y - 10, w, l.big ? 26 : 20);
    c.fillStyle = "#e9f2ff";
    c.fillText(l.text, at.x, at.y + (l.big ? 9 : 5));
  }
}
/** Pass `s` seconds of simulation, then draw. */
function advance(s: number, paint = true) {
  seconds += s;
  clock += s;
  while (clock >= 0.05 - 1e-9) {
    clock = Math.max(0, clock - 0.05);
    stepFloor(floor);
  }
  if (paint) draw();
}
function measure() {
  const beats: number[] = [],
    steps: number[] = [],
    views: number[] = [];
  const mid = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
  for (let i = 0; i < 400; i++) {
    const before = floor.state.belts.beat;
    let t = performance.now();
    stepFloor(floor);
    (floor.state.belts.beat === before ? steps : beats).push(
      performance.now() - t,
    );
    t = performance.now();
    view.update(0.5, seconds);
    views.push(performance.now() - t);
  }
  const meter = new SceneInstrumentation(scene);
  scene.render();
  scene.render();
  return {
    loads: floor.state.belts.loads.filter(Boolean).length,
    pieces: floor.state.layout.pieces.length,
    stepMs: mid(steps),
    beatMs: mid(beats),
    viewMs: mid(views),
    drawCalls: meter.drawCallsCounter.current,
    ...view.stats(),
  };
}
addEventListener("resize", () => {
  size();
  draw();
});
size();
await scene.whenReadyAsync();
draw();
await scene.whenReadyAsync();
draw();
if (query.has("play")) {
  let last = performance.now(),
    rate = 1;
  engine.runRenderLoop(() => {
    const now = performance.now();
    advance(Math.min(0.25, (now - last) / 1000) * rate);
    last = now;
  });
  addEventListener("keydown", (e) => {
    if (e.key === "p") floor.state.powered = !floor.state.powered;
    if (e.key === "b")
      for (const b of Object.values(floor.state.bins)) b.closed = !b.closed;
    if (e.key === "f") rate = rate === 1 ? 4 : 1;
    if (e.key === " ") rate = rate ? 0 : 1;
  });
}
Object.assign(window, {
  review: {
    ready: true,
    scene,
    get floor() {
      return floor;
    },
    beatPhase: () => beatPhase(floor.state),
    advance,
    draw,
    measure,
    look(next: Partial<typeof camera>) {
      camera = { ...camera, ...next };
    },
    label(next: Label[]) {
      labels = next;
    },
    speed(next: BeltSpeed) {
      floor.state.speed = next;
    },
  },
});
