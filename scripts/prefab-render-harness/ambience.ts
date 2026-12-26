/**
 * Review of the areas of a star system in the real game renderer: sky, fog, lightning, light and the way
 * from one place to the next. No server; the map is the kept one with the dark field on it.
 *   ?prefab=ind.m.mule-plan&w=960&h=540&engine=webgl
 *   __areas.at = {x, y, heading} counts from the middle of the dark field.
 *   __areas.look = id of a ready look, "dark-field" unless set.
 *   __areas.view = "flight" | "deck" | "helm"; __areas.half = metres from the middle to the upper edge
 *   __areas.storm("near" | "far" | "none") stops the clock of the lightning in its brightest moment.
 */
import "@babylonjs/core/Engines/Extensions/engine.query";
import { createWorld, type SceneState } from "@sidereal/render";
import type { Scene } from "@babylonjs/core/scene";
import { DARK_FIELD, DARK_FIELD_AREA } from "@sidereal/content/mapped-fields";
import { ambienceLook, type AreaAmbience } from "@sidereal/content/ambience";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabById } from "@sidereal/content/prefabs";
import type { SystemMapDocument } from "@sidereal/content/system-map";
import home from "../../packages/content/src/systems/home.json";
import { strikeAt, strikeLight } from "@sidereal/sim/ambience";
import { fieldRocksInCell } from "@sidereal/sim/asteroid-fields";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { spaceRegion } from "@sidereal/sim/space-background";

import { prefabNozzleLayout } from "../../packages/render/src/prefab-ship/exhaust";
import { asteroidMineral } from "../../packages/render/src/environment/asteroid-voxel";
const q = new URLSearchParams(location.search),
  canvas = document.getElementById("view") as HTMLCanvasElement,
  page = window as unknown as Record<string, unknown>;
canvas.width = Number(q.get("w")) || innerWidth;
canvas.height = Number(q.get("h")) || innerHeight;
canvas.style.width = `${canvas.width}px`;
canvas.style.height = `${canvas.height}px`;

const KEYSTONE = { x: 599_880, y: 554_185 },
  MIDDLE = { x: KEYSTONE.x + DARK_FIELD.x, y: KEYSTONE.y + DARK_FIELD.y },
  field = { ...DARK_FIELD, ...MIDDLE },
  map = home as unknown as SystemMapDocument;
type Body = NonNullable<SceneState["bodies"]>[number];

/** What a ship sees: every rock whose middle is within 400 m. */
function rocksNear(x: number, y: number): Body[] {
  const out: Body[] = [];
  for (let cx = Math.floor(x / 400) - 1; cx <= Math.floor(x / 400) + 1; cx++)
    for (let cy = Math.floor(y / 400) - 1; cy <= Math.floor(y / 400) + 1; cy++)
      for (const rock of fieldRocksInCell(field, undefined, cx, cy, {
        systemId: map.id,
      }))
        if (Math.hypot(rock.x - x, rock.y - y) < 400)
          out.push({
            ...{ id: rock.id, x: rock.x, y: rock.y, height: rock.height },
            ...{ radius: rock.radius, seed: rock.seed, kind: "asteroid" },
            appearance: asteroidMineral(
              rock.veins[0]?.materialId.replace("water-", ""),
            ),
            ...{ vx: 0, vy: 0, heading: 0, omega: 0 },
          });
  return out;
}

const realNow = Date.now.bind(Date);
let stopped: number | undefined;
Date.now = () => stopped ?? realNow();

async function main() {
  const doc = prefabById(q.get("prefab") ?? "ind.m.mule-plan")!,
    ship = prefabConstructionDocument(doc, defaultPrefabComponentCatalog());
  const nozzles = prefabNozzleLayout(doc, defaultPrefabComponentCatalog());
  const ordinary = spaceRegion(map),
    /** The same place with another kind of field on it. */
    field = (look: string, change?: Partial<AreaAmbience>) =>
      spaceRegion({
        ...map,
        zones: [
          ...(map.zones ?? []),
          {
            ...{ ...DARK_FIELD_AREA, ...MIDDLE, ambience: { look, ...change } },
            backgroundId: ambienceLook(look)!.backgroundId,
          },
        ],
      }),
    fields = new Map<string, ReturnType<typeof field>>();
  let scene: Scene,
    rocks: Body[] = [];
  const state: SceneState = {
    ...{ heading: 0, x: 0, y: 0, localX: 0, localY: 0 },
    ...{ interior: false, seated: true, grid: false, inspect: false },
    ...{ spaceRegion: ordinary, mountShipId: "own" },
  };
  const perMinute = () =>
    ambienceLook(areas.look)?.ambience.storm?.perMinute || 14;
  const areas = {
    at: { x: 0, y: 0, heading: 0 },
    view: "flight" as "flight" | "deck" | "helm",
    half: 60,
    calm: false,
    /** Which kind of field lies there. */
    look: "dark-field",
    /** What is different from that kind here, to compare two of them. */
    change: undefined as Partial<AreaAmbience> | undefined,
    /** Only the ordinary space of the system. */
    plain: false,
    /** How hard the main engines burn, 0 to 1. */
    thrust: 0,
    /** What flies and bursts, metres from the middle of the dark field (living-fog.mjs). */
    missiles: [] as {
      id: string;
      x: number;
      y: number;
      vx: number;
      vy: number;
    }[],
    bursts: [] as { id: string; x: number; y: number; at: number }[],
    show() {
      const x = MIDDLE.x + areas.at.x,
        y = MIDDLE.y + areas.at.y;
      rocks = rocksNear(x, y);
      Object.assign(state, { x, y, heading: areas.at.heading });
      state.reducedFlash = areas.calm;
      state.flightActuators = nozzles.map((n) => ({
        ...n,
        placedObjectId: `ship:${n.id}`,
        throttle: n.kind === "main" ? areas.thrust : 0,
      })) as never;
      const key = areas.look + JSON.stringify(areas.change ?? "");
      if (!fields.has(key)) fields.set(key, field(areas.look, areas.change));
      state.spaceRegion = areas.plain ? ordinary : fields.get(key);
      const micros = BigInt(Math.round(Date.now() * 1000));
      state.missiles = areas.missiles.map((m) => ({
        ...{ ...m, x: MIDDLE.x + m.x, y: MIDDLE.y + m.y },
        ...{ payload: "he", launchedMicros: 0n, updatedMicros: micros },
      }));
      state.ordnanceImpacts = areas.bursts.map((b) => ({
        ...{ id: b.id, x: MIDDLE.x + b.x, y: MIDDLE.y + b.y },
        ...{ payload: "he", radiusM: 9, hit: true },
        impactMicros: BigInt(Math.round(b.at * 1000)),
      }));
      world.update({ ...state });
    },
    storm(kind: "near" | "far" | "deep" | "none", after = 0) {
      // A strike at the ship belongs to its own picture only.
      state.shipLightning = undefined;
      let best = 0;
      for (let t = 1_800_000_000; t < 1_800_001_200; t += 0.02) {
        const s = strikeAt({ perMinute: perMinute() }, t);
        if (kind === "none") {
          if (s) continue;
          return void (stopped = t * 1000);
        }
        if (!s || (s.deep ? "deep" : s.near ? "near" : "far") !== kind)
          continue;
        const light = strikeLight(s);
        if (light > best) ((best = light), (stopped = (t + after) * 1000));
      }
    },
    /** Lightning that goes for the ship: `inS` seconds before it hits, or after it with a number below 0. */
    strike(inS: number, localX = 0, localY = 0, seed = 5) {
      areas.storm("none");
      const hitMs = stopped! + inS * 1000;
      state.shipLightning = [
        {
          ...{ shipId: "own", seed, localX, localY, startMs: hitMs - 1500 },
          ...{ hitMs, caught: false, x: 0, y: 0, hitMicros: 0n, result: "" },
        },
      ];
      areas.show();
    },
    go: () => (stopped = undefined),
    /** Both clocks of the page stand still and go on only when they are told to: a film takes its time. */
    hold(ms: number) {
      performance.now = () => ms;
      stopped = 1_800_000_000_000 + ms;
    },
    /** The time of day, in milliseconds from the start of `hold`, at which a near strike begins. */
    nearStrike(after: number) {
      for (let ms = after; ms < after + 900_000; ms += 20) {
        const s = strikeAt(
          { perMinute: perMinute() },
          1_800_000_000 + ms / 1000,
        );
        if (s?.near && s.age < 0.03) return ms;
      }
      return after;
    },
    /**
     * What the moving fog costs on this card: the graphics time of a picture with it off, low and full, twice
     * round, while the ship flies at 60 m/s. Needs a visible page: `await __areas.cost()`.
     */
    async cost(pictures = 240) {
      const engine = scene.getEngine() as ReturnType<Scene["getEngine"]> & {
          captureGPUFrameTime?: (on: boolean) => void;
          getGPUFrameTimeCounter?: () => { lastSecAverage: number };
        },
        { at, view } = areas,
        out: { motion: string; gpuMs: number; pictureMs: number }[] = [];
      engine.captureGPUFrameTime?.(true);
      for (const motion of [
        "off",
        "low",
        "full",
        "off",
        "low",
        "full",
      ] as const) {
        world.setRenderQuality({ fogMotion: motion });
        let began = 0;
        for (let i = 0; i < pictures; i++) {
          if (i === pictures >> 1) began = performance.now();
          areas.at = { ...at, y: at.y + i };
          areas.view = view;
          areas.thrust = 0.9;
          areas.show();
          await new Promise((done) =>
            scene.onAfterRenderObservable.addOnce(done),
          );
        }
        out.push({
          motion,
          gpuMs: (engine.getGPUFrameTimeCounter?.().lastSecAverage ?? 0) / 1e6,
          pictureMs: (performance.now() - began) / (pictures - (pictures >> 1)),
        });
      }
      engine.captureGPUFrameTime?.(false);
      return out;
    },
    /** The time of day of the next picture, in seconds. */
    clock: (s: number) => void (stopped = s * 1000),
    strikes: (s: number) => !!strikeAt({ perMinute: perMinute() }, s),
    /** The next picture of a film: a tenth of a second later. */
    tick: () => (stopped = (stopped ?? 1_800_000_000_000) + 100),
    get now() {
      return world.area;
    },
    get ship() {
      return { x: state.x, y: state.y };
    },
    get rocks() {
      return rocks.length;
    },
  };
  const world = await createWorld(canvas, () => {}, {
    sharedWorld: { bodies: () => rocks },
    construction: {
      instanceId: ship.layout.id,
      documentJson: JSON.stringify(ship),
      deckId: "deck-0",
    },
    onScene: (s) => {
      page.__scene = scene = s;
    },
    onLoadError: (m) => (page.__error = m),
    blocksCameraInput: () => true,
    onFrameCamera: (camera) => {
      const { heading } = areas.at,
        ahead = { x: -Math.sin(heading), z: -Math.cos(heading) };
      if (areas.view === "helm") {
        // Over the bow, a little down, as from the seat of the pilot.
        camera.target.set(ahead.x * 60, -3, ahead.z * 60);
        Object.assign(camera, { radius: 44, beta: 1.44 });
        camera.alpha = Math.atan2(-ahead.z, -ahead.x);
        return;
      }
      camera.target.set(0, 0, 0);
      camera.radius = areas.half / Math.tan(camera.fov / 2);
      camera.beta = areas.view === "deck" ? 0.42 : 0.015;
      camera.alpha = Math.atan2(-ahead.z, -ahead.x);
    },
  });
  page.__areas = areas;
  areas.show();
  await scene!.whenReadyAsync();
  page.__ready = true;
}
main().catch((error) => (page.__error = String(error?.stack ?? error)));
