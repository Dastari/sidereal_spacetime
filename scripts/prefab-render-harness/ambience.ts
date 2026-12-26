/**
 * Review of the areas of a star system in the real game renderer: sky, fog, lightning, light and the way
 * from one place to the next. No server; the map is the kept one with the dark field on it.
 *   ?prefab=ind.m.mule-plan&w=960&h=540&engine=webgl
 *   __areas.at = {x, y, heading} counts from the middle of the dark field.
 *   __areas.view = "flight" | "deck" | "helm"; __areas.half = metres from the middle to the upper edge
 *   ?rocks=new draws the proposed rocks (#1751) in the places of today's.
 *   __areas.more = [{x, y, radius, seed, ore, height}] adds rocks, metres from the ship; __areas.front: its front light.
 *   __areas.storm("near" | "far" | "none") stops the clock of the lightning in its brightest moment.
 */
import { createWorld, type SceneState } from "@sidereal/render";
import type { Scene } from "@babylonjs/core/scene";
import { DARK_FIELD, DARK_FIELD_AREA } from "@sidereal/content/mapped-fields";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabById } from "@sidereal/content/prefabs";
import type { SystemMapDocument } from "@sidereal/content/system-map";
import home from "../../packages/content/src/systems/home.json";
import { strikeAt, strikeLight } from "@sidereal/sim/ambience";
import { fieldRocksInCell } from "@sidereal/sim/asteroid-fields";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { spaceRegion } from "@sidereal/sim/space-background";

import { prefabNozzleLayout } from "../../packages/render/src/prefab-ship/exhaust";
import {
  buildRock,
  type RockMineral,
} from "../../packages/render/src/mining/look/rock";
import {
  rockMaterial,
  rockMesh,
} from "../../packages/render/src/mining/look/material";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { rockGrid, rockKind } from "@sidereal/sim/rock-pieces";
import { rockColumns } from "@sidereal/sim/rock-shape";
import { oreOnSkin, ROCK_SIGHT } from "../../packages/sim/src/rock-sight";
import { rockForm } from "../../packages/sim/src/rock-form";
import { deepRockIn } from "../../packages/render/src/environment/deep-rocks";
import { settledHeight } from "../../packages/sim/src/rock-bands";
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

const LOOK_OF: Record<string, RockMineral> = {
    "iron-ore": "iron",
    "nickel-ore": "nickel",
    uraninite: "uranium",
    "water-ice": "ice",
  },
  /** The first ore of a rock on the page. */
  oreOf = new Map<string, string | undefined>();
/** The proposed look of a whole rock. */
function lookOf({ id, seed, radius }: Body, scene: Scene) {
  const { n } = rockGrid(seed, radius),
    grid = { n, solid: rockForm(seed, n) },
    kind = rockKind(seed),
    host = LOOK_OF[oreOf.get(id) ?? ""] ?? "none",
    { ore } = rockColumns({
      ...kind,
      resolution: grid.n,
      mineral: host === "none" ? "none" : "iron",
    });
  const mesh = rockMesh(
    buildRock({
      look: host === "none" ? "facets" : "geode",
      // Heavy, not a flat cake.
      tall: 0.95,
      ...{ seed: seed % 99991, n: grid.n, radius, solid: grid.solid },
      host,
      veins:
        host === "none"
          ? []
          : [{ mineral: host, mask: new Uint8Array(ore.length) }],
      skinOre: {
        n: ROCK_SIGHT.squares,
        mask: oreOnSkin(
          Int8Array.from(ore, (it) => (it ? 0 : -1)),
          grid.n,
        ),
      },
      step: Math.min(1.4, Math.max(0.3, radius * 0.045)),
    }),
    (stone ??= rockMaterial(scene)),
  );
  if (id.startsWith("deep-")) {
    far ??= rockMaterial(scene);
    far.albedoColor.set(0.42, 0.45, 0.45);
    mesh.material = far;
  }
  return mesh;
}
let stone: ReturnType<typeof rockMaterial> | undefined,
  far: ReturnType<typeof rockMaterial> | undefined;

/** What a ship sees: every rock whose middle is within 400 m. */
function rocksNear(x: number, y: number): Body[] {
  const out: Body[] = [];
  for (let cx = Math.floor(x / 400) - 1; cx <= Math.floor(x / 400) + 1; cx++)
    for (let cy = Math.floor(y / 400) - 1; cy <= Math.floor(y / 400) + 1; cy++)
      for (const rock of fieldRocksInCell(field, undefined, cx, cy, {
        systemId: map.id,
      }))
        if (Math.hypot(rock.x - x, rock.y - y) < 400) {
          oreOf.set(rock.id, rock.veins[0]?.materialId);
          out.push({
            ...{ id: rock.id, x: rock.x, y: rock.y, height: rock.height },
            ...{ radius: rock.radius, seed: rock.seed, kind: "asteroid" },
            appearance: asteroidMineral(
              rock.veins[0]?.materialId.replace("water-", ""),
            ),
            ...{ vx: 0, vy: 0, heading: 0, omega: 0 },
          });
        }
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
    dark = spaceRegion({
      ...map,
      zones: [...(map.zones ?? []), { ...DARK_FIELD_AREA, ...MIDDLE }],
    });
  const proposed = q.get("rocks") === "new",
    drawn = new Map<string, Mesh>();
  let scene: Scene,
    rocks: Body[] = [];
  const state: SceneState = {
    ...{ heading: 0, x: 0, y: 0, localX: 0, localY: 0 },
    ...{ interior: false, seated: true, grid: false, inspect: false },
    spaceRegion: ordinary,
  };
  const areas = {
    at: { x: 0, y: 0, heading: 0 },
    view: "flight" as "flight" | "deck" | "helm",
    half: 60,
    front: false,
    more: [] as {
      x: number;
      y: number;
      radius: number;
      seed: number;
      ore: string;
      height?: number;
    }[],
    calm: false,
    /** Another strike than before: a strike keeps the place where it was seen first. */
    turn: 0,
    /** Only the ordinary space of the system. */
    plain: false,
    /** How hard the main engines burn, 0 to 1. */
    thrust: 0,
    show() {
      const x = MIDDLE.x + areas.at.x,
        y = MIDDLE.y + areas.at.y;
      rocks = rocksNear(x, y).filter(
        (r) =>
          !areas.more.some(
            (m) =>
              Math.hypot(r.x - x - m.x, r.y - y - m.y) < r.radius + m.radius,
          ),
      );
      for (const m of areas.more) {
        const id = `more-${m.x}-${m.y}-${m.radius}-${m.seed}`;
        oreOf.set(id, m.ore);
        rocks.push({
          ...{ id, x: x + m.x, y: y + m.y, height: m.height ?? 0 },
          ...{ radius: m.radius, seed: m.seed, kind: "asteroid" },
          appearance: asteroidMineral(m.ore.replace("water-", "")),
          ...{ vx: 0, vy: 0, heading: 0, omega: 0 },
        });
      }
      if (proposed) {
        // The proposed heights as well (#1752): what is near the plane of the ships lies on it.
        rocks = rocks.map((r) => ({
          ...r,
          height: settledHeight(r.height ?? 0, r.radius),
        }));
        for (const mesh of drawn.values()) mesh.setEnabled(false);
        // The rocks deep down that are only picture (`deep-rocks.ts`).
        const deep = Array.from({ length: 49 }, (_, i) =>
          deepRockIn(
            Math.floor(x / 105) + (i % 7) - 3,
            Math.floor(y / 105) + Math.floor(i / 7) - 3,
            0.6,
          ),
        ).flatMap((r) =>
          r
            ? [
                {
                  ...{ id: `deep-${r.key}`, x: r.x, y: r.y, height: -r.depth },
                  ...{ radius: r.radius, seed: r.seed, heading: r.seed % 6 },
                } as Body,
              ]
            : [],
        );
        for (const rock of [...rocks, ...deep]) {
          // Far outside of every picture.
          if (Math.hypot(rock.x - x, rock.y - y) - rock.radius > 190) continue;
          let mesh = drawn.get(rock.id);
          if (!mesh) drawn.set(rock.id, (mesh = lookOf(rock, scene)));
          mesh.setEnabled(true);
          mesh.position.set(rock.x - x, rock.height ?? 0, y - rock.y);
        }
      }
      Object.assign(state, { x, y, heading: areas.at.heading });
      state.reducedFlash = areas.calm;
      state.flightActuators = nozzles.map((n) => ({
        ...n,
        placedObjectId: `ship:${n.id}`,
        throttle: n.kind === "main" ? areas.thrust : 0,
      })) as never;
      state.spaceRegion = areas.plain ? ordinary : dark;
      world.update({ ...state });
    },
    storm(kind: "near" | "far" | "none", after = 0) {
      let best = 0;
      for (
        let t = 1_800_000_000 + 1200 * areas.turn, end = t + 1200;
        t < end;
        t += 0.02
      ) {
        const s = strikeAt({ perMinute: 14 }, t);
        if (kind === "none") {
          if (s) continue;
          return void (stopped = t * 1000);
        }
        if (!s || s.near !== (kind === "near")) continue;
        const light = strikeLight(s);
        if (light > best) ((best = light), (stopped = (t + after) * 1000));
      }
    },
    go: () => (stopped = undefined),
    /** The time of day of the next picture, in seconds. */
    clock: (s: number) => void (stopped = s * 1000),
    strikes: (s: number) => !!strikeAt({ perMinute: 14 }, s),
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
    sharedWorld: {
      bodies: () => rocks,
      lamps: () =>
        new Map([
          ["own", { front: areas.front, spot: areas.front, heading: 0 }],
        ]),
    },
    construction: {
      instanceId: ship.layout.id,
      documentJson: JSON.stringify(ship),
      deckId: "deck-0",
    },
    onScene: (s) => {
      page.__scene = scene = s;
      if (proposed)
        s.onBeforeRenderObservable.add(() => {
          for (const mesh of s.meshes)
            if (mesh.material?.name === "asteroid-basalt")
              mesh.isVisible = false;
        });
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
