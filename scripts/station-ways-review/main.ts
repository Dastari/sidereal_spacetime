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
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { SceneInstrumentation } from "@babylonjs/core/Instrumentation/sceneInstrumentation";
import {
  drawStationLiftPanel,
  drawStationWayNotice,
  type StationWayNotice,
} from "@sidereal/canvas-ui/station-lift";
import { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import { createArenaCrew } from "@sidereal/render/crew-arena";
import { cabinLighting } from "../../packages/render/src/cabin-lighting";
import { stationKit } from "../../packages/render/src/station-kit/game-kit";
import { createStationVessel } from "../../packages/render/src/station/vessel";
import { arenaOutfits } from "@sidereal/render/training-station";
import { callStationLift } from "@sidereal/sim/station-lift";
import {
  stationDeckElevation,
  stationDeckId,
} from "@sidereal/sim/station-structure";
import {
  liftOf,
  stationLiftInReach,
  stationPlaceRooms,
  type StationWalker,
} from "@sidereal/sim/station-ways";
import { StationWaysDouble } from "@sidereal/sim/station-ways-double";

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
scene.environmentTexture = new HDRCubeTexture(
  "/assets/materials/frontier-workshop.hdr",
  scene,
  128,
  false,
  true,
  false,
  true,
);
scene.environmentIntensity = 0.28;
const sky = new HemisphericLight("fill", new Vector3(0.2, 1, 0.1), scene);
sky.intensity = 0.55;
sky.groundColor = new Color3(0.12, 0.13, 0.16);
const sun = new DirectionalLight("key", new Vector3(-0.45, -1, -0.35), scene);
sun.intensity = 1.3;
cabinLighting(scene, [sky, sun]);
new GlowLayer("glow", scene, { blurKernelSize: 32 }).intensity = 0.5;

const world = new StationWaysDouble();
const { ways } = world,
  { plan } = ways;
const root = new TransformNode("station", scene);
/** The world's time of this frame, as the clock of this computer. */
let drawnNow = world.now;
const stationId = "review";
const vessel = createStationVessel(
  scene,
  root,
  {
    id: stationId,
    planId: plan.id,
    planRevision: plan.revision,
    factionId: query.get("faction") ?? "federation",
  },
  {
    localMs: () => Number(drawnNow) / 1000,
    // `?boxes` leaves the kit out.
    kit: query.has("boxes") ? undefined : await stationKit(),
  },
);
// ---- People ----
const outfit = (id: string) => {
  const gear = arenaOutfits.find((o) => o.id === id)?.gear;
  if (!gear) throw Error(`No outfit ${id}`);
  return gear;
};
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
  drawnNow = now;
  const own = world.people.get(following)!,
    from = actors.find((a) => a.id === following)!.before,
    state = {
      constructionDeckId: stationDeckId(stationId, own.deck),
      localX: own.x,
      localY: own.y,
      stationWays: { visit: following, deck: own.deck, ...world.rows() },
    },
    displayed = {
      localX: from.x + (own.x - from.x) * part,
      localY: from.y + (own.y - from.y) * part,
      heading: 0,
    };
  vessel.begin(state, displayed, dt);
  const standing = vessel.standing(displayed)!;
  for (const a of actors) {
    const to = world.people.get(a.id)!,
      x = a.before.x + (to.x - a.before.x) * part,
      y = a.before.y + (to.y - a.before.y) * part;
    // Somebody else's stored height waits for the arrival while a cabin moves.
    const height =
      a.id === following
        ? standing
        : (vessel.heightOf(x, y, stationDeckElevation(plan, to.deck)) ?? -99);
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
  camera.target.set(me.x, me.height + 1.08, -me.y);
  vessel.update(state, displayed, camera, dt);
  const { visible } = vessel.station.rooms;
  for (const a of actors) {
    if (a === me) continue;
    const other = world.people.get(a.id)!,
      theirs = stationPlaceRooms(ways, world.live, other);
    a.crew.show(
      (!!place.link && place.link === other.link) ||
        theirs.some((r) => visible.has(r)),
    );
  }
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
await enter("watcher", "mechanic", 2, 121.5, 63.5, "walker");
engine.resize();
frame(0.05);
await scene.whenReadyAsync();
frame(0.1);
ready = true;
if (play) {
  const started = performance.now() - 100;
  engine.runRenderLoop(() => frame((performance.now() - started) / 1000));
}
