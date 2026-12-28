/**
 * Review of what happens in a fight, seen from above in the real game renderer: shots, hits, missiles,
 * shields, broken parts, wrecks and engines. No server: a shot list says who fires at what and when, and
 * the clock of the page moves only when it is told to (effects-film.mjs).
 *   ?w=640&h=360&engine=webgl
 *   __fx.play(shot); await __fx.at(120)   // the picture 120 ms after the start of the shot
 */
import { createWorld, type SceneState } from "@sidereal/render";
import type { Scene } from "@babylonjs/core/scene";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabById } from "@sidereal/content/prefabs";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { hullSurfaceAt, prefabEvaModel, worldToShip } from "@sidereal/sim/eva";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { mountOrigins } from "../../packages/render/src/ship-activation";
import { stationGunOrigins } from "../../packages/render/src/station-gun-origins";
import { prefabNozzleLayout } from "../../packages/render/src/prefab-ship/exhaust";
import type { Leak } from "../../packages/render/src/cabin-blows";
import type { RemoteShipSnapshot } from "../../packages/render/src/prefab-ship/remote-exteriors";

const q = new URLSearchParams(location.search),
  canvas = document.getElementById("view") as HTMLCanvasElement,
  page = window as unknown as Record<string, unknown>;
canvas.width = Number(q.get("w")) || innerWidth;
canvas.height = Number(q.get("h")) || innerHeight;
canvas.style.width = `${canvas.width}px`;
canvas.style.height = `${canvas.height}px`;

type XY = readonly [x: number, y: number];
interface Ship {
  id: string;
  prefab: string;
  x: number;
  y: number;
  heading?: number;
  vx?: number;
  vy?: number;
  /** How hard its engines burn, 0 to 1; `steer` for the steering jets. */
  main?: number;
  steer?: number;
  /** How hard the jets in the bow push it backwards, and from when to when the overdrive helps them. */
  back?: number;
  boost?: [from: number, to: number];
  redline?: boolean;
  dark?: boolean;
  /** As in `ship-wounds`; from the start or from a moment of the shot on. */
  wounds?: string;
}
type Act = { t: number } & (
  | {
      kind: "gun";
      /** A ship, or `station:keystone` for a gun of the station. */
      from: string;
      mount: string;
      /** A place in the world, or a ship: then the shot ends at its hull, or at its shield. */
      to: XY | string;
      off?: XY;
      miss?: boolean;
      shield?: number;
      mask?: number;
    }
  | {
      kind: "missile";
      payload: string;
      from: XY;
      to: XY;
      lasts: number;
      radius?: number;
      /** Only a burst, for example at the end of a flight nobody saw. */
      count?: number;
      /** Shot down by a gun at the end of its way. */
      down?: boolean;
    }
  | { kind: "wounds"; ship: string; text: string }
  /** A machine of the own ship, seen from inside; `hp` 0 is broken, 100 whole. */
  | { kind: "damage"; mount: string; hp: number }
  | { kind: "shield"; ship: string; at: XY; strength: number; absorbed: number }
);
interface Shot {
  ships?: Ship[];
  rocks?: { id: string; x: number; y: number; radius: number; seed: number }[];
  acts?: Act[];
  /** Middle of the picture, metres from it to the upper edge, tilt. */
  at?: XY;
  half?: number;
  beta?: number;
  alpha?: number;
  reduced?: boolean;
  /** The player stands here in the own ship (`?own=`), and `at` is a place in that ship. */
  inside?: XY;
  /** Holes in the own ship that air goes through, from a moment of the shot on. */
  leaks?: (Leak & { t?: number })[];
  /** Keystone lies here. The player has to be in sight of it. */
  station?: XY;
  player?: XY;
  /** Milliseconds between two pictures that are not kept. */
  step?: number;
  /** Anything else for the state of the scene. */
  state?: Partial<SceneState>;
}

const WALL = 1_800_000_000_000,
  FAR = [0, -4000] as const;
let clock = 1000;
performance.now = () => clock;
Date.now = () => WALL + clock;
const micros = (ms: number) => BigInt(Math.round((WALL + ms) * 1000));

async function main() {
  const catalog = defaultPrefabComponentCatalog(),
    own = prefabById(q.get("own") ?? "fed.s.wren-plan")!,
    construction = prefabConstructionDocument(own, catalog);
  let scene: Scene,
    shot: Shot = {},
    begun = 0,
    epoch = 1,
    sequence = 1n;
  const listeners = new Set<() => void>(),
    layouts = new Map<string, ReturnType<typeof mountOrigins>>(),
    layoutOf = (prefab: string) => {
      if (!layouts.has(prefab))
        layouts.set(prefab, mountOrigins(prefabById(prefab)!, catalog));
      return layouts.get(prefab)!;
    };
  const wounds = new Map<string, string>();
  const placeAt = (s: Ship, ms: number) => ({
    x: s.x + ((s.vx ?? 0) * ms) / 1000,
    y: s.y + ((s.vy ?? 0) * ms) / 1000,
    heading: s.heading ?? 0,
  });
  const shipOf = (id: string) => shot.ships!.find((s) => s.id === id)!;
  let snapshot: RemoteShipSnapshot = {
    epoch,
    shipMotion: [],
    shipDescription: [],
  };
  const state: SceneState = {
    ...{ heading: 0, x: FAR[0], y: FAR[1], localX: 0, localY: 0 },
    ...{ interior: false, seated: true, grid: false, inspect: false },
    ...{ mountShipId: "own", vx: 0, vy: 0, omega: 0 },
  };
  const events = new Map<
      string,
      NonNullable<SceneState["mountEvents"]>[number]
    >(),
    shields = new Map<
      string,
      NonNullable<SceneState["shieldImpacts"]>[number]
    >();
  const damage = new Map<string, { hp: number; revision: bigint }>();
  const flights: {
    id: string;
    act: Extract<Act, { kind: "missile" }>;
    off: XY;
  }[] = [];
  const fired = new Set<Act>();
  /** From outside to the hull of the ship along the line of fire. */
  function hullOn(s: Ship, from: XY, to: XY, out: number): XY {
    const model = prefabEvaModel(prefabById(s.prefab)!, catalog),
      at = placeAt(s, clock - begun),
      l = Math.hypot(to[0] - from[0], to[1] - from[1]),
      d = [(to[0] - from[0]) / l, (to[1] - from[1]) / l] as const;
    for (let m = 0; m < l + 60; m += 0.1) {
      const p = [from[0] + d[0] * m, from[1] + d[1] * m] as const;
      if (hullSurfaceAt(model, worldToShip(at, p)) !== undefined)
        return [p[0] - d[0] * out, p[1] - d[1] * out];
    }
    return to;
  }
  function start(act: Act) {
    if (act.kind === "damage")
      return void damage.set(act.mount, {
        ...{ hp: act.hp, revision: sequence++ },
      });
    if (act.kind === "wounds") return void wounds.set(act.ship, act.text);
    if (act.kind === "shield") {
      const key = `${act.ship}:shield`;
      shields.set(key, {
        ...{ key, shipId: act.ship, sector: 0, sequence: sequence++ },
        ...{ activatedMicros: micros(clock), kind: "kinetic", offsetM: 0.8 },
        ...{ localX: act.at[0], localY: act.at[1] },
        ...{ strength: act.strength, absorbed: act.absorbed },
      });
      return;
    }
    if (act.kind === "missile") {
      for (let i = 0; i < (act.count ?? 1); i++)
        flights.push({
          id: `m${sequence++}`,
          act,
          off: [(i % 4) * 0.9 - 1.4, Math.floor(i / 4) * 1.4],
        });
      return;
    }
    const [ofStation, stationY] = shot.station ?? [],
      byStation = act.from.startsWith("station:"),
      s = shipOf(act.from),
      at = byStation
        ? { x: ofStation!, y: stationY!, heading: 0 }
        : placeAt(s, clock - begun),
      origin = (
        byStation
          ? stationGunOrigins(KEYSTONE_PLAN)
          : layoutOf(s.prefab).origins
      ).get(act.mount)!,
      yaw = at.heading,
      wx = at.x + Math.cos(yaw) * origin.x + Math.sin(yaw) * origin.z,
      wz = -at.y - Math.sin(yaw) * origin.x + Math.cos(yaw) * origin.z,
      target = typeof act.to === "string" ? shipOf(act.to) : undefined,
      mid = target && placeAt(target, clock - begun),
      aim: XY = mid
        ? [mid.x + (act.off?.[0] ?? 0), mid.y + (act.off?.[1] ?? 0)]
        : (act.to as XY),
      end = target
        ? hullOn(target, [wx, -wz], aim, act.shield === undefined ? 0 : 0.8)
        : aim,
      dx = end[0] - wx,
      dz = -end[1] - wz,
      key = `${act.from}:${act.mount}`;
    events.set(key, {
      ...{ key, shipId: act.from, mountId: act.mount, sequence: sequence++ },
      activatedMicros: micros(clock),
      localHeading: Math.atan2(-dx, -dz) - yaw,
      distanceM: Math.hypot(dx, dz),
      hit: !act.miss,
      componentId: origin.component,
      barrelMask: act.mask,
    });
    if (target && act.shield !== undefined) {
      const [x, y] = worldToShip(mid!, end),
        id = `${target.id}:shield`;
      shields.set(id, {
        ...{ key: id, shipId: target.id, sector: 0, sequence: sequence++ },
        ...{ activatedMicros: micros(clock), kind: "kinetic", offsetM: 0.8 },
        ...{ localX: x, localY: y, strength: act.shield, absorbed: 90 },
      });
    }
  }
  function tell() {
    const ms = clock - begun;
    for (const act of shot.acts ?? [])
      if (ms >= act.t && !fired.has(act)) {
        fired.add(act);
        start(act);
      }
    const missiles: NonNullable<SceneState["missiles"]>[number][] = [],
      impacts: NonNullable<SceneState["ordnanceImpacts"]>[number][] = [];
    for (const { id, act, off } of flights) {
      const u = (ms - act.t) / act.lasts,
        x = act.from[0] + off[0] + (act.to[0] - act.from[0]) * Math.min(1, u),
        y = act.from[1] + off[1] + (act.to[1] - act.from[1]) * Math.min(1, u),
        seconds = act.lasts / 1000;
      if (u < 1)
        missiles.push({
          ...{ id, payload: act.payload, x, y },
          vx: (act.to[0] - act.from[0]) / seconds,
          vy: (act.to[1] - act.from[1]) / seconds,
          launchedMicros: micros(begun + act.t),
          updatedMicros: micros(clock),
        });
      else if (ms < act.t + act.lasts + 1500)
        impacts.push({
          ...{ id, payload: act.down ? "intercept" : act.payload, x, y },
          ...{ hit: true, radiusM: act.down ? 1.5 : (act.radius ?? 6) },
          impactMicros: micros(begun + act.t + act.lasts),
        });
    }
    const [x, y] = shot.player ?? FAR;
    Object.assign(state, {
      ...{ x, y },
      stations: shot.station && [
        {
          ...{ id: "keystone", planId: KEYSTONE_PLAN.id },
          ...{ planRevision: KEYSTONE_PLAN.revision, factionId: "federation" },
          ...{ x: shot.station[0], y: shot.station[1], heading: 0 },
        },
      ],
      reducedMotion: !!shot.reduced,
      reducedFlash: !!shot.reduced,
      mountEvents: [...events.values()],
      shieldImpacts: [...shields.values()],
      missiles,
      ordnanceImpacts: impacts,
      interior: !!shot.inside,
      seated: !shot.inside,
      localX: shot.inside?.[0] ?? 0,
      localY: shot.inside?.[1] ?? 0,
      shipSystems: {
        ...{ shipId: "own", revision: sequence },
        leaks: shot.leaks?.filter((leak) => ms >= (leak.t ?? 0)),
        damage: [...damage].map(([mount, row]) => ({
          ...{ id: `own|${mount}`, objectId: `mount:${mount}`, maxHp: 100 },
          ...row,
        })),
      },
      ...shot.state,
    });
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
  const fx = {
    play(next: Shot) {
      shot = next;
      // What the last shot left behind is over.
      clock += 20_000;
      begun = clock;
      fired.clear();
      events.clear();
      shields.clear();
      flights.length = 0;
      wounds.clear();
      damage.clear();
      const ships = shot.ships ?? [];
      for (const s of ships) if (s.wounds) wounds.set(s.id, s.wounds);
      snapshot = {
        epoch: ++epoch,
        shipMotion: ships.map(({ id }) => ({ shipId: id })),
        shipDescription: ships.map(({ id, prefab }) => ({
          shipId: id,
          publishedExteriorAssetId: `prefab:${prefab}`,
          appearanceRevision: BigInt(prefabById(prefab)!.revision),
        })),
      };
      for (const listener of [...listeners]) listener();
      tell();
    },
    /** The clock goes on in small steps, or a trail has holes. */
    async at(ms: number, step = shot.step ?? 100) {
      while (clock < begun + ms) {
        clock = Math.min(clock + step, begun + ms);
        tell();
        await frames(1);
      }
    },
    frames,
    /** Every ship is there with its full outside. */
    ready: () =>
      (shot.ships ?? []).every((s) =>
        scene.transformNodes.some((n) => n.name.includes(s.id)),
      ),
    stationGuns: () =>
      [...stationGunOrigins(KEYSTONE_PLAN)].map(([id, { x, z, component }]) => [
        ...[id, component, x, -z],
      ]),
    mounts: (prefab: string) => [...layoutOf(prefab).origins.keys()],
  };
  const world = await createWorld(canvas, () => {}, {
    sharedWorld: {
      docks: () =>
        shot.station && {
          ...{ revision: "film", stationId: "keystone", plan: KEYSTONE_PLAN },
          factionId: "federation",
          pose: { x: shot.station[0], y: shot.station[1], heading: 0 },
          traffic: { taken: new Set(), closed: new Set() },
          ...{ ships: [], inside: false, gunsPowered: true },
        },
      bodies: () =>
        (shot.rocks ?? []).map((r) => ({
          ...r,
          ...{ height: 0, kind: "asteroid", heading: 0 },
          ...{ vx: 0, vy: 0, omega: 0, appearance: "iron" },
        })),
      ships: {
        localShipId: () => "own",
        runningDark: () =>
          new Set((shot.ships ?? []).filter((s) => s.dark).map((s) => s.id)),
        redline: () =>
          new Set(
            (shot.ships ?? [])
              .filter(
                ({ redline, boost: [from, to] = [1, 0] }) =>
                  redline || (clock >= begun + from && clock < begun + to),
              )
              .map((s) => s.id),
          ),
        exhaust: () =>
          new Map(
            (shot.ships ?? []).map((s) => [
              s.id,
              new Map(
                prefabNozzleLayout(prefabById(s.prefab)!, catalog).map((n) => [
                  n.id,
                  n.kind === "main"
                    ? (s.main ?? 0)
                    : n.kind === "rcs"
                      ? ((n.exhaustY > 0.75 ? s.back : undefined) ??
                        s.steer ??
                        0)
                      : 0,
                ]),
              ),
            ]),
          ),
        wounds: () => new Map(wounds),
        store: {
          getSnapshot: () => snapshot,
          subscribeTable: (_table, listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
          sampleShip: (id) => {
            const s = shot.ships?.find((one) => one.id === id);
            return (
              s && {
                ...placeAt(s, clock - begun),
                vx: s.vx ?? 0,
                vy: s.vy ?? 0,
              }
            );
          },
        },
      },
    },
    construction: {
      instanceId: construction.layout.id,
      documentJson: JSON.stringify(construction),
      deckId: "deck-0",
    },
    onScene: (s) => {
      page.__scene = scene = s;
    },
    onLoadError: (m) => (page.__error = m),
    blocksCameraInput: () => true,
    onFrameCamera: (camera) => {
      const [x, y] = shot.at ?? [0, 0];
      if (shot.inside) camera.target.set(x, 0, -y);
      else camera.target.set(x - state.x, 0, state.y - y);
      camera.radius = (shot.half ?? 45) / Math.tan(camera.fov / 2);
      camera.beta = shot.beta ?? 0.015;
      camera.alpha = shot.alpha ?? Math.PI / 2;
    },
  });
  page.__fx = fx;
  page.__world = world;
  fx.play({});
  await scene!.whenReadyAsync();
  page.__ready = true;
}
main().catch((error) => (page.__error = String(error?.stack ?? error)));
