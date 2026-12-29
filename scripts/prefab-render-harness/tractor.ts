/**
 * Review of the tractor beam (#3030) with the real game renderer and no server: a class L ship, a crate and
 * scrap outside, and the way into the hold. The clock moves only when it is told to (tractor-film.mjs).
 *   ?w=1280&h=720&design=strands|rings|ribbon|today
 *   await __tractor.at(seconds)   // that moment of the scene, with the camera of the film
 *   __tractor.camera = { at: [x, y, height], half, beta, alpha } holds another camera; `null` goes back
 */
import { createWorld, type SceneState } from "@sidereal/render";
import type { Scene } from "@babylonjs/core/scene";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { prefabById } from "@sidereal/content/prefabs";
import { shipToWorld } from "@sidereal/sim/eva";
import { salvageProjectors } from "@sidereal/sim/salvage-projector";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { prefabDoorSpecs } from "../../packages/render/src/prefab-ship/doors";
import type {
  TractorDesign,
  WayPoint,
} from "../../packages/render/src/tractor";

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
    doc = prefabById(q.get("prefab") ?? "fed.l.bastion-plan")!,
    ship = prefabConstructionDocument(doc, catalog),
    [ox, oy] = prefabOrigin(doc),
    /** Metres of the plan to metres of the ship. */
    local = (x: number, y: number) => [-(y - oy), x - ox] as const,
    projector = salvageProjectors(doc)[0]!,
    gate = prefabDoorSpecs(doc, catalog).find(({ id }) => id === "hold-outer")!,
    design = (q.get("design") ?? "strands") as TractorDesign | "today",
    today = design === "today",
    pose = { x: 0, y: 0, heading: 0 };
  /** Places of the plan, height and seconds between them. */
  const way = (
    ...stops: [x: number, y: number, h: number, seconds: number][]
  ) => {
    let s = 0;
    return stops.map(([px, py, h, seconds]): WayPoint => {
      const [x, y] = local(px, py);
      return { x, y, h, s: (s += seconds) };
    });
  };
  const crate = {
      id: "crate",
      begins: 2.2,
      approach: way(
        [33, 17, 0.9, 0],
        [33, 17, 0.9, 1.05],
        [35, 17, 2.2, 0.55],
        [44, 12, 2.4, 0.95],
        [47, 0, 2.4, 1.0],
        [43, -13, 2.2, 1.1],
        [30, -17, 1.9, 1.1],
        [16, -17.5, 1.6, 1.15],
        [11, -14.6, 1.45, 0.75],
      ),
      inside: way(
        [11, -14.6, 1.45, 0],
        [11, -14.4, 1.45, 0.35],
        [11, -10, 1.4, 0.95],
        [11, -7.3, 1.4, 0.8],
        [11.4, -6.2, 1.4, 0.55],
        [11.4, -6.2, 0.75, 0.75],
        [11.4, -6.2, 0.75, 0.2],
      ),
    },
    scrap = {
      id: "scrap",
      begins: 11.4,
      approach: way(
        [27, -26, 0.9, 0],
        [27, -26, 0.9, 1.05],
        [25, -25, 1.8, 0.4],
        [16, -19, 1.7, 1.1],
        [11, -14.6, 1.45, 0.75],
      ),
      inside: way(
        [11, -14.6, 1.45, 0],
        [11, -14.4, 1.45, 0.3],
        [11, -10, 1.4, 0.85],
        [11, -8.2, 1.4, 0.55],
        [10.6, -8, 0.55, 0.8],
        [10.6, -8, 0.55, 0.2],
      ),
    };
  const lasts = (points: readonly WayPoint[]) => points[points.length - 1]!.s,
    handed = (load: typeof crate) => load.begins + lasts(load.approach),
    landed = (load: typeof crate) => handed(load) + lasts(load.inside),
    END = landed(scrap) + 4.2,
    opens = handed(crate) - 1.5,
    shuts = landed(scrap) + 1.2;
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
    near: look(28, 5, 1, 16, 0.5, -Math.PI / 2),
    bow: look(30, -4, 1, 19, 0.5, -Math.PI / 2),
    door: look(14, -13, 1.5, 8.5, 0.86, 0),
    hold: look(11, -8, 1, 6.2, 0.62, 0, true),
  };
  function filmed(t: number): View {
    const a = crate.begins,
      b = handed(crate),
      c = landed(crate);
    if (t < a - 0.2) return views.wide;
    if (t < a + 2.2) return glide(views.wide, views.near, (t - a + 0.2) / 1.6);
    if (t < b - 1.9) return glide(views.near, views.bow, (t - a - 2.2) / 2.6);
    if (t < b + 1.25)
      return glide(
        { ...views.door, half: 10.5 },
        views.door,
        (t - b + 1.9) / 2.4,
      );
    if (t < c + 0.6) return views.hold;
    if (t < handed(scrap) - 0.9)
      return glide(
        look(20, -14, 0, 19, 0.42, -Math.PI / 2),
        look(17, -14, 0, 15, 0.5, -Math.PI / 2),
        (t - c) / 3,
      );
    if (t < landed(scrap) - 0.9) return views.door;
    if (t < landed(scrap) + 0.7) return views.hold;
    return glide(
      views.door,
      look(20, -8, 0, 22, 0.42, -Math.PI / 2),
      (t - shuts - 0.9) / 2,
    );
  }
  type Pile = NonNullable<SceneState["salvagePiles"]>[number];
  function show() {
    const t = now,
      view = fixed ?? filmed(t),
      loads: NonNullable<SceneState["tractor"]>["loads"][number][] = [],
      piles: Pile[] = [],
      tethers: NonNullable<SceneState["evaTethers"]>[number][] = [],
      scatter: [number, number, string][] = [
        [38, 20, "hull:1"],
        [23, 21, "hull:2"],
        [35, -27, "engine:1,hull:1"],
        [19, -31, "hull:1"],
      ];
    scatter.forEach(([x, y, debris], i) => {
      const [wx, wy] = world2(x, y);
      piles.push({ id: `rest-${i}`, x: wx, y: wy, theme: "riftjack", debris });
    });
    for (const load of [crate, scrap]) {
      const inAt = handed(load),
        done = landed(load),
        phase = t < inAt ? "approach" : "inside",
        first = load.approach[0]!,
        lastPoint = load.inside[load.inside.length - 1]!,
        rests = t >= done,
        [x, y] = shipToWorld(
          pose,
          rests ? [lastPoint.x, lastPoint.y] : [first.x, first.y],
        ),
        pile: Pile = {
          ...{
            id: load.id,
            x,
            y,
            theme: "riftjack",
            debris: "hull:2,engine:1",
          },
          ...(load === crate
            ? { find: "crate" as const, theme: "federation" }
            : {}),
        };
      // What has arrived is the hold's; it is not in space any more.
      if (rests && !view.inside) continue;
      if (rests && load === scrap) continue;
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
      piles.push(pile);
      if (!today && t >= load.begins && (!rests || load === crate))
        loads.push({
          ...{
            id: load.id,
            shipId: "own",
            mountId: rests ? "" : projector.mountId,
            phase,
          },
          points: phase === "approach" ? load.approach : load.inside,
          startedMs:
            Date.now() -
            (t - (phase === "approach" ? load.begins : inAt)) * 1000,
          door: rests
            ? undefined
            : {
                ...{ x: gate.center[0], y: gate.center[1] },
                ...{ nx: gate.normal[0], ny: gate.normal[1] },
                ...{ wide: gate.span, high: 2.4 },
              },
        });
    }
    const [lx, ly] = local(20, -3),
      works = loads.some(({ phase }) => phase === "approach");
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
      shipLogic: {
        doors: new Map([["hold-outer", !today && t >= opens && t < shuts]]),
        outerOpen: !today && t >= opens && t < shuts,
        panels: new Map(),
      },
      tractor: today
        ? undefined
        : {
            ...{ design, loads },
            heads: view.inside
              ? []
              : [
                  {
                    ...{ shipId: "own", mountId: projector.mountId },
                    lamp: works ? "working" : (page.__lamp ?? "ready"),
                    marked:
                      (page.__marked as boolean | undefined) ??
                      (t > 0.7 && t < crate.begins),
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
        names: string[] = [];
      for (let i = 0; i < active.length; i++) names.push(active.data[i]!.name);
      return {
        draws: drawsBefore,
        active: names.length,
        projector: names.filter((n) => /tractor-projector/.test(n)),
        beam: names.filter((n) => /weapon|feel|tractor-eff/.test(n)),
      };
    },
    views,
    look,
    times: {
      opens,
      shuts,
      end: END,
      crate: [crate.begins, handed(crate), landed(crate)],
      scrap: [scrap.begins, handed(scrap), landed(scrap)],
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
    async jump(t: number, settle = 0.9, pictures = 5) {
      now = Math.max(0, t - settle);
      clock += 5000;
      await (
        page.__tractor as { at(t: number, step: number): Promise<void> }
      ).at(t, settle / pictures);
    },
  };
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
