/** Doors, stairs, lifts and scanner gates of the real station plan with real crew,
 * driven by the server's rules without a server (`StationWaysDouble`).
 *
 * `?play` walks with WASD (Shift runs, E calls a lift, the panel chooses a deck).
 * Without it the walk of the milestone clip runs; the capture script steps it with
 * `review.frame(seconds)`. `?view=watcher` follows the second person instead. */
import { Camera } from "@babylonjs/core/Cameras/camera";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { Scene } from "@babylonjs/core/scene";
import { SceneInstrumentation } from "@babylonjs/core/Instrumentation/sceneInstrumentation";
import {
  drawStationLiftPanel,
  drawStationWayNotice,
  type StationWayNotice,
} from "@sidereal/canvas-ui/station-lift";
import { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import { createArenaCrew } from "@sidereal/render/crew-arena";
import { createStationWaysView } from "@sidereal/render/station-ways-view";
import { arenaOutfits } from "@sidereal/render/training-station";
import { callStationLift } from "@sidereal/sim/station-lift";
import { visibleStationRooms } from "@sidereal/sim/station-visibility";
import {
  liftOf,
  stationHeight,
  stationLiftInReach,
  stationPlaceRooms,
  type StationWalker,
} from "@sidereal/sim/station-ways";
import { StationWaysDouble } from "@sidereal/sim/station-ways-double";
import { stationWaysPassages } from "@sidereal/sim/station-ways-passages";

const query = new URLSearchParams(location.search);
const canvas = document.querySelector<HTMLCanvasElement>("#scene")!;
const engine = new Engine(canvas, true, { preserveDrawingBuffer: true });
const scene = new Scene(engine);
scene.useRightHandedSystem = true;
scene.clearColor = new Color4(0.012, 0.02, 0.035, 1);
const camera = new ArcRotateCamera(
  "follow",
  Number(query.get("alpha") ?? Math.PI / 2),
  Math.acos(1 / Math.sqrt(3)),
  Number(query.get("far") ?? 34),
  Vector3.Zero(),
  scene,
);
camera.mode = Camera.PERSPECTIVE_CAMERA;
camera.fov = 0.5;
camera.minZ = 0.5;
const sun = new DirectionalLight("key", new Vector3(0.45, -1, -0.55), scene);
sun.intensity = 2.2;
const fill = new HemisphericLight("fill", Vector3.Up(), scene);
fill.intensity = 0.75;
fill.groundColor = new Color3(0.25, 0.3, 0.4);
const shadows = new ShadowGenerator(2048, sun);
shadows.usePercentageCloserFiltering = true;
sun.autoUpdateExtends = true;

const world = new StationWaysDouble();
const { ways, station } = world,
  { plan } = ways;
const root = new TransformNode("station", scene);
const view = createStationWaysView(scene, ways, "main", root);

// Floors and walls belong to the kit and core lanes. Here they are plain slabs.
const slabs = plan.wings[0]!.decks.map((number) => {
  const deck = station.decks.get(number)!;
  const paint = (name: string, color: string, alpha = 1) => {
    const material = new PBRMaterial(`${name} ${number}`, scene);
    material.metallic = 0.1;
    material.roughness = 0.8;
    material.alpha = alpha;
    material.albedoColor = Color3.FromHexString(color).toLinearSpace();
    const mesh = CreateBox(`${name} ${number}`, {}, scene);
    mesh.parent = root;
    mesh.position.y = deck.elevationM;
    mesh.material = material;
    mesh.receiveShadows = true;
    return mesh;
  };
  return {
    number,
    deck,
    key: "",
    floor: paint("floor", "#4d5a68"),
    line: paint("tile line", "#38434f"),
    wall: paint("wall", "#8d98a4"),
    rail: paint("rail", "#a9b3bd"),
  };
});
const put = (mesh: Mesh, boxes: Matrix[]) => {
  mesh.setEnabled(boxes.length > 0);
  if (!boxes.length) return;
  const data = new Float32Array(boxes.length * 16);
  boxes.forEach((m, i) => m.copyToArray(data, i * 16));
  mesh.thinInstanceSetBuffer("matrix", data, 16, false);
  mesh.thinInstanceRefreshBoundingInfo(true);
};
const slab = (
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  z0: number,
  z1: number,
) =>
  Matrix.Scaling(x1 - x0, z1 - z0, y1 - y0).multiply(
    Matrix.Translation((x0 + x1) / 2, (z0 + z1) / 2, -(y0 + y1) / 2),
  );
function drawRooms(
  rooms: ReadonlySet<string>,
  shown: number,
  at: { x: number; y: number },
  towards: [number, number],
) {
  for (const s of slabs) {
    const on = s.number <= shown;
    const near = `${Math.round(at.x / 2)},${Math.round(at.y / 2)}`;
    const key = `${on}|${[...rooms].sort().join()}|${near}|${towards.map((v) => v.toFixed(1))}`;
    if (key === s.key) continue;
    s.key = key;
    const seen = on ? s.deck.rooms.filter((r) => rooms.has(r.id)) : [];
    const floors = seen.flatMap((r) =>
      r.floors.map((p) => {
        const xs = p.map((q) => q[0]),
          ys = p.map((q) => q[1]);
        return [
          Math.min(...xs),
          Math.min(...ys),
          Math.max(...xs),
          Math.max(...ys),
        ] as const;
      }),
    );
    put(
      s.floor,
      floors.map((r) => slab(...r, -0.3, 0)),
    );
    const lines: Matrix[] = [];
    for (const [x0, y0, x1, y1] of floors) {
      for (let x = Math.ceil(x0 / 2) * 2; x < x1; x += 2)
        lines.push(slab(x - 0.02, y0, x + 0.02, y1, 0, 0.004));
      for (let y = Math.ceil(y0 / 2) * 2; y < y1; y += 2)
        lines.push(slab(x0, y - 0.02, x1, y + 0.02, 0, 0.004));
    }
    put(s.line, lines);
    const walls: Matrix[] = [],
      rails: Matrix[] = [];
    for (const w of on ? s.deck.walls : []) {
      if (!w.rooms.some((id) => id && rooms.has(id))) continue;
      const mx = (w.a[0] + w.b[0]) / 2,
        my = (w.a[1] + w.b[1]) / 2;
      const alongX = Math.abs(w.a[1] - w.b[1]) < 0.01;
      // A wall steps down when the player stands behind it, seen from the camera.
      const off = alongX
        ? (my - at.y) * Math.sign(towards[1] || 1)
        : (mx - at.x) * Math.sign(towards[0] || 1);
      const faces = Math.abs(alongX ? towards[1] : towards[0]) > 0.3;
      const high =
        w.kind === "rail" ? 1 : faces && off > -0.2 && off < 9 ? 0.4 : 3;
      const half = w.kind === "rail" ? 0.04 : 0.125;
      (w.kind === "rail" ? rails : walls).push(
        slab(
          Math.min(w.a[0], w.b[0]) - half,
          Math.min(w.a[1], w.b[1]) - half,
          Math.max(w.a[0], w.b[0]) + half,
          Math.max(w.a[1], w.b[1]) + half,
          0,
          high,
        ),
      );
    }
    put(s.wall, walls);
    put(s.rail, rails);
  }
}

// ---- People ----
const outfit = (id: string) => arenaOutfits.find((o) => o.id === id)!.gear;
type Actor = {
  id: string;
  crew: Awaited<ReturnType<typeof createArenaCrew>>;
  before: StationWalker;
  yaw: number;
  /** Turns to look at this person while they stand still. */
  watch?: string;
  height: number;
  x: number;
  y: number;
};
const actors: Actor[] = [];
async function enter(
  id: string,
  look: string,
  deck: number,
  x: number,
  y: number,
  watch?: string,
) {
  const crew = await createArenaCrew(scene, outfit(look));
  const before = world.add(id, deck, x, y);
  actors.push({ id, crew, before, yaw: 0, watch, x, y, height: 0 });
}

// ---- The walk ----
type Step =
  | { go: [number, number]; speed?: number }
  | { wait: number }
  | { call: string; deck: number }
  | { choose: string; deck: number }
  | { until: () => boolean };
const lift = "l1-lift-2";
const landed = (deck: number) => () => {
  const state = world.lifts.get(lift);
  return state?.phase === "open" && state.to === deck;
};
const steps: Step[] = [
  { wait: 0.8 },
  { go: [130, 58] },
  { go: [130, 62] },
  { go: [118, 61.5] },
  { go: [118, 74] },
  { go: [113.4, 74] },
  { go: [113.4, 91.4] },
  { go: [114.2, 91.4] },
  { call: lift, deck: 3 },
  { go: [114.4, 92] },
  { until: landed(3) },
  { wait: 0.4 },
  { go: [118.4, 92.4] },
  { wait: 0.5 },
  { choose: lift, deck: 1 },
  { until: landed(1) },
  { wait: 0.3 },
  { go: [123, 92] },
  { go: [126, 90] },
  { wait: 1 },
];
let at = 0,
  waited = 0;
const route = () => ({ step: at, of: steps.length });
function nextMove(): [number, number] | undefined {
  const step = steps[at];
  if (!step) return undefined;
  const me = world.people.get("walker")!;
  if ("wait" in step) {
    waited += 0.05;
    if (waited >= step.wait) (at++, (waited = 0));
  } else if ("until" in step) {
    if (step.until()) at++;
  } else if ("call" in step) {
    ask(step.call, step.deck);
    at++;
  } else if ("choose" in step) {
    // Through the panel, with a real press.
    press(`station-lift-${step.choose}-${step.deck}`);
    at++;
  } else {
    const dx = step.go[0] - me.x,
      dy = step.go[1] - me.y,
      left = Math.hypot(dx, dy);
    if (left < 0.05) {
      at++;
      return nextMove();
    }
    const v = Math.min(step.speed ?? 4.8, left / 0.05);
    return [(dx / left) * v, (dy / left) * v];
  }
  return undefined;
}

/** What the server does with a call: check the reach, then the lift's own rule. */
function ask(id: string, deck: number) {
  const shaft = ways.shafts.get(id)!,
    where = stationLiftInReach(shaft, world.people.get("walker")!);
  if (!where) throw Error(`No reach to ${id}`);
  const state = liftOf(shaft, world.live);
  world.lifts.set(
    id,
    callStationLift(shaft.spec, state, deck, where === "cabin", world.now),
  );
}

// ---- Interface ----
const hudCanvas = document.querySelector<HTMLCanvasElement>("#hud")!;
const ui = new CanvasUI(hudCanvas);
function press(id: string) {
  ui.invalidate();
  ui.paint();
  const hit = ui.hits.find((h) => h.id === id);
  if (!hit) throw Error(`No button ${id}`);
  const clientX = hit.rect.x + hit.rect.w / 2,
    clientY = hit.rect.y + hit.rect.h / 2;
  for (const type of ["pointermove", "pointerdown", "pointerup"])
    hudCanvas.dispatchEvent(
      new PointerEvent(type, {
        clientX,
        clientY,
        button: 0,
        buttons: type === "pointerdown" ? 1 : 0,
        pointerId: 1,
        pointerType: "mouse",
        bubbles: true,
      }),
    );
}
const nearLift = () => {
  const me = world.people.get("walker")!;
  for (const shaft of ways.shafts.values()) {
    const where = stationLiftInReach(shaft, me);
    if (where) return { shaft, where };
  }
  return undefined;
};
const following = query.get("view") === "watcher" ? "watcher" : "walker";
ui.draw = () => {
  if (!world.people.has("walker") || following !== "walker") return;
  const me = world.people.get("walker")!,
    near = nearLift();
  if (near?.where === "cabin") {
    const { shaft } = near,
      state = liftOf(shaft, world.live);
    drawStationLiftPanel(
      ui,
      { x: ui.width - 280, y: ui.height / 2 - 110, w: 250, h: 0 },
      {
        liftId: shaft.link.id,
        stops: shaft.link.stops.map((s) => ({
          deck: s.deck,
          name: ways.rooms.get(s.room)!.name,
        })),
        at: state.from,
        to: state.to,
        phase: state.phase,
        called: shaft.spec.decks.filter((d) => state.calls & (1 << d)),
      },
      (deck) => ask(shaft.link.id, deck),
    );
  } else if (near)
    ui.button(
      "station-lift-call",
      "E  Call lift",
      { x: ui.width / 2 - 80, y: ui.height - 90, w: 160, h: 44 },
      () => ask(near.shaft.link.id, me.deck),
    );
  let notice: StationWayNotice | undefined;
  for (const [id, door] of world.doors) {
    const way = ways.doorways.get(id)!;
    const x = (way.a[0] + way.b[0]) / 2,
      y = (way.a[1] + way.b[1]) / 2;
    if (
      door.refused &&
      way.door.deck === me.deck &&
      Math.hypot(me.x - x, me.y - y) < 3
    )
      notice = { kind: door.locked ? "locked" : "staff-only" };
  }
  if (notice)
    drawStationWayNotice(
      ui,
      { x: ui.width / 2 - 140, y: ui.height - 160, w: 280, h: 58 },
      notice,
    );
};

// ---- Frames ----
const keys = new Set<string>();
const play = query.has("play");
if (play) {
  addEventListener("keydown", (e) => {
    keys.add(e.code);
    const near = e.code === "KeyE" && !e.repeat && nearLift();
    if (near && near.where === "landing")
      ask(near.shaft.link.id, world.people.get("walker")!.deck);
  });
  addEventListener("keyup", (e) => keys.delete(e.code));
  addEventListener("blur", () => keys.clear());
}
function steered(): [number, number] | undefined {
  const side = Number(keys.has("KeyD")) - Number(keys.has("KeyA")),
    ahead = Number(keys.has("KeyW")) - Number(keys.has("KeyS"));
  if (!side && !ahead) return undefined;
  const v = (keys.has("ShiftLeft") ? 6.72 : 4.8) / Math.hypot(side, ahead);
  // Ahead is away from the camera: minus the direction towards it, in x and y.
  const fx = -Math.cos(camera.alpha),
    fy = Math.sin(camera.alpha);
  return [(fx * ahead + fy * side) * v, (fy * ahead - fx * side) * v];
}
const TICK = 0.05;
let ticked = 0,
  drawnAt = 0;
const worst = { heightStep: 0, draws: 0 };
const counters = new SceneInstrumentation(scene);
function frame(time: number) {
  while (ticked < time) {
    for (const a of actors) a.before = world.people.get(a.id)!;
    const move = play ? steered() : nextMove();
    world.step(move ? { walker: move } : {});
    ticked += TICK;
  }
  // Drawn between the last two world steps, like the game draws other people.
  const part = 1 - (ticked - time) / TICK,
    now = world.now - BigInt(Math.round((ticked - time) * 1e6)),
    dt = Math.max(1e-3, time - drawnAt);
  drawnAt = time;
  for (const a of actors) {
    const to = world.people.get(a.id)!,
      x = a.before.x + (to.x - a.before.x) * part,
      y = a.before.y + (to.y - a.before.y) * part;
    const height = stationHeight(ways, world.live, { ...to, x, y }, now);
    if (a.id === following && drawnAt > 0.2)
      worst.heightStep = Math.max(
        worst.heightStep,
        Math.abs(height - a.height) / dt,
      );
    const speed = Math.hypot(x - a.x, y - a.y) / dt;
    const target = a.watch && actors.find((o) => o.id === a.watch);
    if (speed > 0.1) a.yaw = -Math.atan2(x - a.x, y - a.y);
    else if (target) a.yaw = -Math.atan2(target.x - x, target.y - y);
    Object.assign(a, { x, y, height });
    a.crew.update({
      x,
      y: height,
      z: -y,
      dt,
      time,
      speed,
      yaw: a.yaw,
      travelYaw: a.yaw,
      sprinting: speed > 5.5,
      crouching: false,
      combat: false,
    });
  }
  const me = actors.find((a) => a.id === following)!,
    place = world.people.get(following)!;
  const doors = stationWaysPassages(
    station,
    world.live,
    world.doors.keys(),
    undefined,
  ).doors;
  // On a stair both ends are in view; in a shut cabin nothing outside it is.
  const rooms = new Set<string>();
  const own = stationPlaceRooms(ways, world.live, place);
  const stair = ways.stairs.get(place.link);
  if (stair)
    for (const { deck } of stair.link.stops)
      for (const id of visibleStationRooms(station, deck, me.x, me.y, doors))
        rooms.add(id);
  else if (own.length)
    for (const id of visibleStationRooms(
      station,
      place.deck,
      me.x,
      me.y,
      doors,
    ))
      rooms.add(id);
  for (const id of own) rooms.add(id);
  for (const a of actors) {
    if (a === me) continue;
    const other = world.people.get(a.id)!,
      theirs = stationPlaceRooms(ways, world.live, other);
    a.crew.show(
      (!!place.link && place.link === other.link) ||
        theirs.some((r) => rooms.has(r)),
    );
  }
  const towards: [number, number] = [
    Math.cos(camera.alpha),
    -Math.sin(camera.alpha),
  ];
  view.update(world.live, now, {
    wing: "main",
    x: me.x,
    y: me.y,
    height: me.height,
    camera: towards,
    rooms,
  });
  drawRooms(rooms, view.shownDeck!, me, towards);
  camera.target.set(me.x, me.height + 1.08, -me.y);
  scene.render();
  worst.draws = Math.max(worst.draws, counters.drawCallsCounter.current);
  ui.invalidate();
  ui.paint();
}
addEventListener("resize", () => engine.resize());

let ready = false;
Object.assign(window, {
  review: {
    ready: () => ready,
    frame,
    route,
    worst,
    world,
    at: () => ({ ...world.people.get("walker")!, time: ticked }),
  },
});
await enter("walker", "t1", 2, 130, 52);
await enter("watcher", "explorer", 2, 121.5, 63.5, "walker");
engine.resize();
frame(0.05);
await scene.whenReadyAsync();
frame(0.1);
ready = true;
if (play) {
  const started = performance.now() - 100;
  engine.runRenderLoop(() => frame((performance.now() - started) / 1000));
}
