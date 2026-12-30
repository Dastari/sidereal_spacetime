/**
 * Review of the tractor beam (#3030) with the real game renderer and no server: a class L ship, a crate and
 * scrap outside, and the way into the hold as the rules of the server count it (packages/world/src/salvage-intake.ts). The clock moves only when it is told to (tractor-film.mjs).
 *   ?w=1280&h=720&design=ribbon|today
 *   &turn (moving close-up) &fan=1|2|4|6 (concurrent fixture, LG for six)  &plain (reduced motion)  &low  &backend=webgpu
 *   await __tractor.at(seconds)   // that moment of the scene, with the camera of the film
 *   __tractor.camera = { at: [x, y, height], half, beta, alpha } holds another camera; `null` goes back
 */
import { createWorld, type SceneState } from "@sidereal/render";
import type { Scene } from "@babylonjs/core/scene";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabEvaModel, shipToWorld, type P2 } from "@sidereal/sim/eva";
import { shipLogicModel } from "@sidereal/sim/ship-logic-model";
import {
  distance,
  receivingDoor,
  routeAround,
} from "@sidereal/sim/salvage-route";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { salvageProjectors } from "@sidereal/sim/salvage-projector";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { prefabDoorSpecs } from "../../packages/render/src/prefab-ship/doors";
import type { WayPoint } from "../../packages/render/src/tractor";

const q = new URLSearchParams(location.search),
  canvas = document.getElementById("view") as HTMLCanvasElement,
  page = window as unknown as Record<string, unknown>;
canvas.width = Number(q.get("w")) || innerWidth;
canvas.height = Number(q.get("h")) || innerHeight;
canvas.style.width = `${canvas.width}px`;
canvas.style.height = `${canvas.height}px`;

const WALL = 1_800_000_000_000;
let clock = 1000;
performance.now = () => clock;
Date.now = () => WALL + clock;

interface View {
  at: readonly [x: number, y: number, height: number];
  half: number;
  beta: number;
  alpha: number;
  inside?: boolean;
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t,
  ease = (t: number) => {
    const u = Math.max(0, Math.min(1, t));
    return u * u * (3 - 2 * u);
  };
function glide(a: View, b: View, t: number): View {
  const k = ease(t);
  return {
    ...a,
    at: [0, 1, 2].map((i) => mix(a.at[i]!, b.at[i]!, k)) as [
      number,
      number,
      number,
    ],
    half: mix(a.half, b.half, k),
    beta: mix(a.beta, b.beta, k),
    alpha: mix(a.alpha, b.alpha, k),
  };
}

async function main() {
  const catalog = defaultPrefabComponentCatalog(),
    plan = prefabById(q.get("prefab") ?? "fed.l.bastion-plan")!,
    fan = Number(q.get("fan")),
    // The test refit uses an existing LG roof socket. The renderer never
    // infers capacity or reserves loads. The fixture supplies visible rows.
    doc =
      fan === 6
        ? {
            ...plan,
            mounts: plan.mounts
              .filter((m) => m.id !== "tractor")
              .map((m) =>
                m.id === "drones"
                  ? { ...m, id: "tractor", component: "tractor-projector.lg" }
                  : m,
              ),
          }
        : plan,
    ship = prefabConstructionDocument(doc, catalog),
    [ox, oy] = prefabOrigin(doc),
    /** Metres of the plan to metres of the ship. */
    local = (x: number, y: number) => [-(y - oy), x - ox] as const,
    projector = salvageProjectors(doc)[0]!,
    inner = prefabDoorSpecs(doc, catalog),
    gate = inner.find(({ id }) => id === "hold-outer")!,
    today = q.get("design") === "today",
    turning = q.has("turn"),
    pose = { x: 0, y: 0, heading: 0 };
  /** The settings of the server, in seconds and metres (#3047). */
  const RULES = {
      ...{ clearance: 1.6, speed: 34, lift: 0.8, height: 1.2, unload: 1.8 },
      ...{ cycle: 3, leaves: 0.8 },
      // Loads for a crate in another room wait on the deck of the hold until there is air again.
      ...{ idle: 0.6, indoors: 5, apart: 0.35 },
    },
    eva = prefabEvaModel(doc, catalog),
    logic = shipLogicModel(doc, catalog),
    boxes = [
      // The first crate of a new ship of this plan, behind the inner door of the hold.
      { id: "box-a", sizeClass: "cargo-crate-large", x: 12, y: -2 },
    ],
    box = boxes[0]!,
    spec = cargoContainerSpec(box.sizeClass)!,
    {
      entry,
      way: rooms,
      dest,
    } = receivingDoor(
      doc,
      eva,
      logic,
      [box.x + spec.footprintCellsX / 2, box.y + spec.footprintCellsY / 2],
      catalog,
    )!,
    // The first places that `floorPlace` of the server finds in this hold.
    floor: P2[] = [
      [5.5, -10],
      [5.5, -9],
      [5.5, -8],
    ],
    walls = [{ model: eva, pose: { ...pose, vx: 0, vy: 0, omega: 0 } }];
  interface Load {
    id: string;
    begins: number;
    approach: WayPoint[];
    inside: WayPoint[];
    /** Before the door, on its way in, on the deck, and in its crate. */
    waits: number;
    enters: number;
    landed: number;
    stored: number;
  }
  const point = ([x, y]: P2, h: number, s: number) => ({ x, y, h, s });
  /** One load as `startIntake` and `advanceIntake` bring it to the deck. */
  function bring(
    id: string,
    from: P2,
    begins: number,
    landing: P2,
    first: boolean,
  ): Load {
    const front: P2 = [
        entry.hatch[0] + entry.normal[0] * (RULES.clearance + 1),
        entry.hatch[1] + entry.normal[1] * (RULES.clearance + 1),
      ],
      start: P2 = [...local(...from)],
      way = routeAround(walls, start, front, RULES.clearance)!;
    let s = RULES.lift;
    const approach = [point(start, 0, 0), point(start, RULES.height, s)];
    for (let i = 1; i < way.length; i++)
      approach.push(
        point(
          way[i]!,
          RULES.height,
          (s += distance(way[i - 1]!, way[i]!) / RULES.speed),
        ),
      );
    const waits = begins + s,
      enters = waits + (first ? RULES.cycle + RULES.leaves : 0);
    return {
      ...{ id, begins, approach, waits, enters },
      inside: [
        point(front, RULES.height, 0),
        point(entry.hatch, RULES.height, RULES.unload * 0.35),
        point(entry.inside, RULES.height, RULES.unload * 0.45),
        point(landing, RULES.height, RULES.unload * 0.85),
        point(landing, 0, RULES.unload),
      ],
      landed: enters + RULES.unload,
      stored: Infinity,
    };
  }
  /** `carryInside` of the server: the second leg grows on the same way once there is air. */
  function stow(load: Load, leaves: number) {
    const at = load.inside[load.inside.length - 1]!,
      over = Math.max(RULES.height, spec.heightM);
    let from: P2 = [at.x, at.y],
      s = leaves - load.enters;
    load.inside.push(
      point(from, 0, s),
      point(from, RULES.height, (s += RULES.lift)),
    );
    // Square through every door: a point before it and one behind it.
    const doors = rooms.flatMap(({ id, at: [x, y] }): P2[] => {
      const { normal } = inner.find((door) => door.id === id)!,
        [nx, ny] =
          normal[0] < 0 || normal[1] < 0 ? [-normal[0], -normal[1]] : normal;
      return [
        [x + nx, y + ny],
        [x - nx, y - ny],
      ];
    });
    for (const to of [...doors, dest]) {
      load.inside.push(
        point(to, over, (s += distance(from, to) / RULES.indoors)),
      );
      from = to;
    }
    load.inside.push(point(from, spec.heightM, (s += RULES.lift)));
    load.stored = load.enters + s;
  }
  const crate = bring("crate", [33, 17], 2, floor[0]!, true),
    scrap = bring("scrap", [27, -26], crate.landed + 0.6, floor[1]!, false),
    more = bring("more", [35, -27], scrap.landed + 0.6, floor[2]!, false),
    all = [crate, scrap, more],
    opens = crate.waits + RULES.cycle,
    shuts = more.landed + RULES.idle,
    air = shuts + RULES.cycle;
  // All of them are taken up in turn when the inner doors open.
  all.forEach((load, i) => stow(load, air + 0.1 + i * RULES.apart));
  const END = more.stored + 1.2;
  const world2 = (x: number, y: number) => shipToWorld(pose, local(x, y));
  const look = (
    x: number,
    y: number,
    height: number,
    half: number,
    beta: number,
    alpha: number,
    inside = false,
  ): View => ({ at: [...world2(x, y), height], half, beta, alpha, inside });

  let scene: Scene,
    now = 0,
    fixed: View | null = null;
  const views = {
    wide: look(27, -1, 0, 26, 0.32, -Math.PI / 2),
    near: look(29, 7, 1, 16, 0.5, -Math.PI / 2),
    bow: look(29, -3, 1, 23, 0.45, -Math.PI / 2),
    door: look(14, -8.4, 1, 7.6, 0.8, 0),
    hold: look(11, -7.4, 1, 5, 0.6, 0, true),
    rooms: look(12.1, -4.1, 0.5, 5.2, 0.42, 0, true),
    side: look(20, -14, 0, 17, 0.5, -Math.PI / 2),
  };
  function filmed(t: number): View {
    if (fan) {
      return { at: [17, -7, 2.5], half: 23, beta: 0.45, alpha: -Math.PI / 2 };
    }
    if (turning) {
      // Keep the lens in the frame without locking the camera to ship heading.
      const wide = look(16, -11, 2.5, 12, 0.63, -0.4);
      const near = look(13, -6.5, 3.8, 5.4, 0.69, -0.4);
      return glide(near, wide, (t - 2.65) / 1.65);
    }
    const inHold = (load: Load) =>
      t > load.enters + 0.62 && t < load.landed + 0.45;
    if (t > shuts + 1.5)
      return glide(views.hold, views.rooms, (t - air + 1.2) / 1.2);
    if (t < 1.4) return views.wide;
    if (t < 2.9) return glide(views.wide, views.near, (t - 1.4) / 1.1);
    if (t < crate.waits - 0.35)
      return glide(views.near, views.bow, (t - 2.7) / 1.1);
    if (inHold(crate) || inHold(scrap)) return views.hold;
    if (t < crate.landed) return views.door;
    if (t < scrap.landed) return views.side;
    if (t < more.waits - 0.6) return views.side;
    return views.door;
  }
  type Pile = NonNullable<SceneState["salvagePiles"]>[number];
  function show() {
    if (turning) {
      pose.heading = 0.47 * Math.sin((now - 2.9) * 1.25);
      pose.x = 2.5 * now;
      pose.y = -1.8 * now;
    }
    const t = now,
      view = fixed ?? filmed(t),
      loads: NonNullable<SceneState["tractor"]>["loads"][number][] = [],
      piles: Pile[] = [],
      tethers: NonNullable<SceneState["evaTethers"]>[number][] = [],
      scatter: [number, number, string][] = [
        [38, 20, "hull:1"],
        [23, 21, "hull:2"],
        [19, -31, "hull:1"],
      ];
    scatter.forEach(([x, y, debris], i) => {
      const [wx, wy] = local(x, y);
      piles.push({ id: `rest-${i}`, x: wx, y: wy, theme: "riftjack", debris });
    });
    for (const load of all) {
      const first = load.approach[0]!,
        [x, y] = [first.x, first.y],
        pile: Pile = {
          ...{ id: load.id, x, y, theme: "riftjack" },
          debris: load === more ? "engine:1,hull:1" : "hull:2,engine:1",
          ...(load === crate
            ? { find: "crate" as const, theme: "federation" }
            : {}),
        };
      if (today && t >= load.begins) {
        // As the game does it now: straight to the projector.
        const apart = Math.hypot(
            first.x - projector.at[0],
            first.y - projector.at[1],
          ),
          seconds = apart / 12 + 1.5;
        if (t > load.begins + seconds) continue;
        const [px, py] = shipToWorld(pose, projector.at);
        pile.pull = { x: px, y: py, seconds };
        tethers.push({
          ...{
            sourceCharacterId: `ship-beam:${load.id}`,
            targetKind: "salvage",
          },
          ...{ targetId: load.id, mode: "reel_in", maxLengthM: 400, width: 5 },
        });
      }
      // What has arrived is in its crate, and in the ship it is a pile of the ship.
      if (!today && t >= load.stored) continue;
      const indoors = !today && t >= load.landed;
      if (indoors) {
        const { x, y } = load.inside[4]!;
        Object.assign(pile, { id: `floor:${load.id}`, x, y, local: true });
      }
      piles.push(pile);
      if (today || t < load.begins) continue;
      const phase =
          t < load.waits ? "approach" : t < load.enters ? "hold" : "inside",
        points: readonly WayPoint[] =
          phase === "approach"
            ? load.approach
            : phase === "inside"
              ? // The server adds the second leg when it begins.
                t < air + 0.1 + all.indexOf(load) * RULES.apart
                ? load.inside.slice(0, 5)
                : load.inside
              : [{ ...load.inside[0]!, s: 0 }],
        since =
          phase === "approach"
            ? load.begins
            : phase === "hold"
              ? load.waits
              : load.enters;
      loads.push({
        ...{ id: pile.id, shipId: "own", mountId: projector.mountId, phase },
        ...{ points, stored: true, startedMs: Date.now() - (t - since) * 1000 },
        door: {
          ...{ x: gate.center[0], y: gate.center[1] },
          ...{ nx: gate.normal[0], ny: gate.normal[1] },
          ...{ wide: gate.span, high: 2.4 },
        },
      });
    }
    if (fan) {
      piles.length = loads.length = 0;
      const [px, py] = fan === 6 ? [0, -8] : [5, -6];
      for (let i = 0; i < fan; i++) {
        const angle =
          (i / Math.max(1, fan - 1) - 0.5) *
          (fan === 6 ? Math.PI / 2 : fan === 1 ? 0 : Math.PI / 3);
        const id = `lane-${i}`,
          x = px + 28 * Math.cos(angle),
          y = py + 28 * Math.sin(angle);
        piles.push({
          id,
          x,
          y,
          theme: "federation",
          find: "crate",
          debris: "hull:2",
        });
        if (t >= 0.5)
          loads.push({
            id,
            shipId: "own",
            mountId: projector.mountId,
            phase: "approach",
            points: [],
            startedMs: Date.now(),
            direct: { x, y, seconds: 5 },
          });
      }
    }
    const [lx, ly] = local(41, 0),
      works = loads.some(({ id }) => !id.startsWith("floor:"));
    Object.assign(state, {
      ...{
        x: pose.x,
        y: pose.y,
        heading: pose.heading,
        localX: lx,
        localY: ly,
      },
      ...{ interior: !!view.inside, seated: !view.inside },
      reducedMotion: q.has("plain"),
      salvagePiles: piles,
      evaTethers: tethers,
      constructionDeckId: "deck-0",
      shipCargoContainers: boxes.map((box) => ({
        ...{ ...box, shipId: ship.layout.id, deckId: "deck-0" },
        ...{ quarterTurns: 0, revision: 1n },
      })),
      shipLogic: {
        doors: new Map([
          ["hold-outer", !today && t >= opens && t < shuts],
          ...["d-hold", "d-hold-shop", "d-eng-hold"].map(
            (id) => [id, today || t < crate.waits || t >= air] as const,
          ),
        ]),
        outerOpen: !today && t >= opens && t < shuts,
        panels: new Map(),
      },
      tractor: today
        ? undefined
        : {
            loads,
            heads: view.inside
              ? []
              : [
                  {
                    ...{ shipId: "own", mountId: projector.mountId },
                    lamp: works ? "working" : (page.__lamp ?? "ready"),
                    marked:
                      (page.__marked as boolean | undefined) ??
                      (t > 0.6 && t < crate.begins),
                  },
                ],
          },
    } satisfies Partial<SceneState>);
    world.update({ ...state });
  }
  const frames = (n: number) =>
    new Promise<void>((done) => {
      const seen = scene.onAfterRenderObservable.add(() => {
        if (--n > 0) return;
        scene.onAfterRenderObservable.remove(seen);
        done();
      });
    });
  const state: SceneState = {
    ...{ heading: 0, x: 0, y: 0, localX: 0, localY: 0, mountShipId: "own" },
    ...{ interior: false, seated: true, grid: false, inspect: false },
    ...{ vx: 0, vy: 0, omega: 0 },
  };
  if (q.has("backend"))
    localStorage.setItem("sidereal.render-backend.v1", q.get("backend")!);
  const world = await createWorld(canvas, () => {}, {
    sharedWorld: {
      bodies: () => [],
      ships: {
        localShipId: () => "own",
        store: {
          getSnapshot: () => ({
            epoch: 1,
            shipMotion: [],
            shipDescription: [],
          }),
          subscribeTable: () => () => {},
          sampleShip: () => undefined,
        },
      },
    },
    construction: {
      ...{ instanceId: ship.layout.id, documentJson: JSON.stringify(ship) },
      deckId: "deck-0",
    },
    onScene: (s) => {
      page.__scene = scene = s;
    },
    onLoadError: (m) => (page.__error = m),
    blocksCameraInput: () => true,
    onFrameCamera: (camera) => {
      const { at, half, beta, alpha } = fixed ?? filmed(now);
      camera.target.set(at[0] - pose.x, at[2], pose.y - at[1]);
      Object.assign(camera, {
        radius: half / Math.tan(camera.fov / 2),
        beta,
        alpha,
      });
    },
  });
  let drawsBefore = 0;
  page.__tractor = {
    frames,
    /** Draws of the last picture, and those of the projector and of the beam in it. */
    cost() {
      const active = scene.getActiveMeshes(),
        names: string[] = [],
        head: string[] = [];
      for (let i = 0; i < active.length; i++) {
        const { name, metadata } = active.data[i]!;
        names.push(name);
        // Its turning head is `yaw`, its lenses are `projector`.
        if (/^(yaw|projector)$/.test(metadata?.orbitalJoint ?? ""))
          head.push(
            `${metadata.orbitalJoint} ${JSON.stringify(metadata.orbitalPiece ?? metadata.authoredStudy?.placementRanges).slice(0, 90)}`,
          );
      }
      return {
        backend: scene.getEngine().name,
        draws: drawsBefore,
        active: names.length,
        head,
        beam: names.filter((n) => /weapon|feel|tractor-eff/.test(n)),
      };
    },
    views,
    look,
    times: {
      opens,
      shuts,
      air,
      end: END,
      ...Object.fromEntries(
        all.map(({ id, begins, waits, enters, landed, stored }) => [
          id,
          [begins, waits, enters, landed, stored],
        ]),
      ),
    },
    set camera(view: View | null) {
      fixed = view;
    },
    /** The clock goes on in steps of one picture, or a head could not turn. */
    async at(t: number, step = 1 / 24) {
      if (t < now) now = t;
      do {
        const by = Math.min(step, Math.max(0, t - now));
        now += by;
        clock += by * 1000;
        show();
        await frames(1);
      } while (now < t - 1e-6);
    },
    /** Straight to a moment, and then still for so many seconds. */
    async jump(t: number, settle = 1, pictures = 12) {
      now = Math.max(0, t - settle);
      clock += 5000;
      await (
        page.__tractor as { at(t: number, step: number): Promise<void> }
      ).at(t, settle / pictures);
    },
  };
  // The plain beam of a machine with little power.
  if (q.has("low")) world.setRenderQuality({ preset: "low", glow: false });
  show();
  const counter = (
    scene!.getEngine() as unknown as { _drawCalls: { current: number } }
  )._drawCalls;
  let total = counter.current;
  scene!.onBeforeRenderObservable.add(() => (total = counter.current));
  scene!.onAfterRenderObservable.add(
    () => (drawsBefore = counter.current - total),
  );
  await scene!.whenReadyAsync();
  await frames(4);
  page.__ready = true;
}
main().catch((error) => (page.__error = String(error?.stack ?? error)));
