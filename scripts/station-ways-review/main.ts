/** Doors, stairs, lifts and scanner gates of the real station plan with real crew,
 * driven by the server's rules without a server (`StationWaysDouble`).
 *
 * `?play` walks with WASD (Shift runs, E calls a lift, the panel chooses a deck).
 * Without it the walk of the milestone clip runs; the capture script steps it with
 * `review.frame(seconds)`. `?view=watcher` follows the second person instead.
 * `?stand` walks nowhere: `review.stand(deck, x, y)` puts the person at a place, and
 * `review.landings()` names a place before every way down of the plan. */
import { Camera } from "@babylonjs/core/Cameras/camera";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { SceneInstrumentation } from "@babylonjs/core/Instrumentation/sceneInstrumentation";
import {
  drawStationLiftPanel,
  type StationWayNotice,
} from "@sidereal/canvas-ui/station-lift";
import { drawStationWayNotice } from "@sidereal/canvas-ui/way-notice";
import { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import { createArenaCrew } from "@sidereal/render/crew-arena";
import { cabinLighting } from "../../packages/render/src/cabin-lighting";
import {
  stationKit,
  stationPiecesFromKit,
} from "../../packages/render/src/station-kit/game-kit";
import { createStationExteriors } from "../../packages/render/src/station/exterior";
import { createStationSurround } from "../../packages/render/src/station/surround";
import { createStationVessel } from "../../packages/render/src/station/vessel";
import { stationFurnishPieces } from "../../packages/render/src/station-furnish/game-furnish";
import { arenaOutfits } from "@sidereal/render/training-station";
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
import {
  callLift,
  milestoneWalk,
  STAIR_START,
  WALK_START,
  WATCH_FROM,
  watchWalk,
} from "./walk";
import {
  createFactoryScene,
  stationFactoryHeight,
} from "../../packages/render/src/station-factory/scene";
import { moldedLightRig } from "../../packages/render/src/molded-plastic";
import { factoryReview } from "./factory";
import {
  stationLinkOpening,
  type StationPoint,
  type StationRect,
} from "@sidereal/content/station-plan";
import { sidesOf } from "../../packages/render/src/station-ways-pieces";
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
    glow: () => !query.has("noglow"),
    // `?boxes` leaves the kit out.
    kit: query.has("boxes") ? undefined : await stationKit(),
    // `?furnish` puts the furniture into the rooms.
    pieces: query.has("furnish") ? await stationFurnishPieces() : undefined,
  },
);
/** The plain black round the rooms in view, which the game draws too. */
const surround = createStationSurround(scene);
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
/** What the server does with a call: check the reach, then the lift's own rule. */
const ask = (id: string, deck: number) => callLift(world, "walker", id, deck);
const route = query.get("route") === "stair" ? "stair" : "milestone";
/** `?factory` shows the iron line of the Works instead, with its window. */
const factory = query.has("factory")
  ? factoryReview(stationId, plan, () => drawnNow, query)
  : undefined;
const factoryScene = createFactoryScene(
  scene,
  root,
  (row, x, y) => stationFactoryHeight(vessel, row, x, y),
  (mesh) => moldedLightRig(scene).include([mesh]),
);
const walk =
  factory?.walk ??
  milestoneWalk(
    world,
    "walker",
    {
      // Through the panel, with a real press. Another person's screen has no panel.
      choose: (id, deck) =>
        following === "walker"
          ? press(`station-lift-${id}-${deck}`)
          : callLift(world, "walker", id, deck),
    },
    route,
  );
const watching = watchWalk(world, "watcher", "walker");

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
  factory?.draw(ui);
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
  for (const way of ways.doorways.values()) {
    if (
      way.door.deck !== me.deck ||
      Math.hypot(me.x - way.door.at[0], me.y - way.door.at[1]) > 3
    )
      continue;
    const room = ways.rooms.get(way.inner);
    if (
      room &&
      !room.secret &&
      (room.area === "restricted" || room.area === "private")
    )
      notice = {
        kind: "area",
        room: room.name,
        restricted: room.area === "restricted",
      };
  }
  if (notice)
    drawStationWayNotice(
      ui,
      { x: ui.width / 2 - 220, y: ui.height - 160, w: 440, h: 58 },
      notice,
    );
};

// ---- Frames ----
const keys = new Set<string>();
const play = query.has("play"),
  walks = !play && !query.has("stand");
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
  drawnAt = 0,
  visits = 0;
const worst = { heightStep: 0, draws: 0 };
const counters = new SceneInstrumentation(scene);
function frame(time: number) {
  while (ticked < time) {
    for (const a of actors) a.before = world.people.get(a.id)!;
    const move = walks ? walk.next() : steered(),
      after = walks ? watching() : undefined;
    world.step({
      ...(move && { walker: move }),
      ...(after && { watcher: after }),
    });
    ticked += TICK;
  }
  // Drawn between the last two world steps, like the game draws other people.
  const part = 1 - (ticked - time) / TICK,
    now = world.now - BigInt(Math.round((ticked - time) * 1e6)),
    dt = Math.max(1e-3, time - drawnAt);
  drawnAt = time;
  // Legs, hair and packs move by the film's time, not by the computer's.
  engine.getDeltaTime = () => dt * 1000;
  drawnNow = now;
  const own = world.people.get(following)!,
    from = actors.find((a) => a.id === following)!.before,
    state = {
      constructionDeckId: stationDeckId(stationId, own.deck),
      localX: own.x,
      localY: own.y,
      stationWays: {
        visit: `${following}${visits}`,
        deck: own.deck,
        ...world.rows(),
      },
      factoryLines: factory?.rows,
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
      ground: vessel.groundAt(x, y, height),
    });
  }
  const me = actors.find((a) => a.id === following)!,
    place = world.people.get(following)!;
  camera.target.set(me.x, me.height + 1.08, -me.y);
  vessel.update(state, displayed, camera, dt);
  camera.getViewMatrix(true);
  surround.update(vessel.inside(state), root, camera, drawnAt < 1 ? 9 : dt);
  factoryScene.update(factory?.rows, dt, Number(now) / 1000);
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

/** The same station from space, close enough to see in through the Atrium dome. */
async function outside(x: number, y: number, half: number) {
  root.setEnabled(false);
  for (const { crew } of actors) crew.show(false);
  const exteriors = createStationExteriors(scene, {
    pieces: () => stationPiecesFromKit(true),
    onError: (error) => console.error(error),
  });
  camera.radius = half / Math.tan(camera.fov / 2);
  camera.target.set(x, 0, -y);
  const pose = { id: stationId, planId: plan.id, planRevision: plan.revision };
  const look = () =>
    exteriors.update(
      [{ ...pose, factionId: "federation", x: 0, y: 0, heading: 0 }],
      { x: 0, y: 0 },
      undefined,
      camera,
      engine.getRenderHeight(),
      { x, y },
    );
  for (let i = 0; i < 100 && !exteriors.root(stationId); i++) {
    look();
    await new Promise((done) => setTimeout(done, 50));
  }
  look();
  await scene.whenReadyAsync();
  scene.render();
  document.querySelector<HTMLCanvasElement>("#hud")!.hidden = true;
  return counters.drawCallsCounter.current;
}

/** A place before each stair and shaft that goes down, on the deck above. */
function landings(outM = 1.6) {
  const places: { id: string; deck: number; x: number; y: number }[] = [];
  for (const { link, upper } of ways.stairs.values())
    add(link, upper, stationLinkOpening(link, upper));
  for (const { link, spec, doors } of ways.shafts.values())
    for (const deck of spec.decks.slice(1)) add(link, deck, doors.get(deck));
  function add(
    link: { id: string; rect: StationRect },
    deck: number,
    door: { side: string; a: StationPoint; b: StationPoint } | undefined,
  ) {
    const side = sidesOf(link.rect).find(([name]) => name === door?.side);
    if (!door || !side) return;
    const [nx, ny] = side[5];
    places.push({
      id: `${link.id}-deck-${deck}`,
      deck,
      x: (door.a[0] + door.b[0]) / 2 + nx * outM,
      y: (door.a[1] + door.b[1]) / 2 + ny * outM,
    });
  }
  return places;
}

let ready = false;
Object.assign(window, {
  review: {
    ready: () => ready,
    frame,
    route: walk.route,
    outside,
    worst,
    world,
    camera,
    landings,
    draws: () => counters.drawCallsCounter.current,
    stand(deck: number, x: number, y: number) {
      const before = world.add("walker", deck, x, y),
        me = actors.find(({ id }) => id === "walker")!;
      // Another visit, or the walk there would count as a ride.
      visits++;
      Object.assign(me, {
        before,
        x,
        y,
        height: stationDeckElevation(plan, deck),
      });
    },
    at: () => ({ ...world.people.get("walker")!, time: ticked }),
  },
});
if (factory) await enter("walker", "t1", ...factory.start);
else
  await enter(
    "walker",
    "t1",
    ...(route === "stair" ? STAIR_START : WALK_START),
  );
await enter("watcher", "mechanic", ...WATCH_FROM, "walker");
engine.resize();
frame(0.05);
// Models of the line come one after another.
if (factory) {
  for (let i = 0; i < 600; i++) {
    await new Promise((done) => setTimeout(done, 50));
    if (scene.meshes.some(({ name }) => name.startsWith("machine "))) break;
  }
  await new Promise((done) => setTimeout(done, 300));
}
await scene.whenReadyAsync();
frame(0.1);
ready = true;
if (play) {
  const started = performance.now() - 100;
  engine.runRenderLoop(() => frame((performance.now() - started) / 1000));
}
