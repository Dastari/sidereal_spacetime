/**
 * Review of asteroids with the real game renderer: whole, cut and broken, with a ship beside them. All
 * goes the way of the game (field, worker, mining).
 *   ?prefab=ind.m.mule-plan&w=1280&h=720
 *   __rocks.show({ rocks: [...], camera: { at: [x, y, height], radius, beta, alpha } })
 */
import { createWorld, type SceneState } from "@sidereal/render";
import type { Scene } from "@babylonjs/core/scene";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { CreateTube } from "@babylonjs/core/Meshes/Builders/tubeBuilder";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabById } from "@sidereal/content/prefabs";
import { shipToWorld } from "@sidereal/sim/eva";
import { miningLasers } from "@sidereal/sim/mining";
import {
  bite,
  breakLines,
  driftApart,
  packCells,
  ROCK_RULES,
  rockGrid,
} from "@sidereal/sim/rock-pieces";
import { nextCell, rockInside } from "@sidereal/sim/rock-carving";
import { toldOre } from "@sidereal/sim/rock-sight";
import type { RemoteShipSnapshot } from "../../packages/render/src/prefab-ship/remote-exteriors";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";

import { REVIEW_HEART, REVIEW_SHELL } from "./giant-plan";
import { rockBuilderOf } from "../../packages/render/src/mining/look/rock-builder";

const q = new URLSearchParams(location.search),
  canvas = document.getElementById("view") as HTMLCanvasElement,
  page = window as unknown as Record<string, unknown>;
canvas.width = Number(q.get("w")) || innerWidth;
canvas.height = Number(q.get("h")) || innerHeight;
canvas.style.width = `${canvas.width}px`;
canvas.style.height = `${canvas.height}px`;

type Body = NonNullable<SceneState["bodies"]>[number];
type Mined = NonNullable<SceneState["mining"]>["rocks"][number];
interface Rock {
  /** Metres above the plane in which the ships fly. */
  height?: number;
  x: number;
  y: number;
  radius: number;
  seed: number;
  /** One, or for a massive rock several with commas. */
  minerals: string;
  heading?: number;
  /** Bites of a laser from below, each so many cells. A massive rock: cells of a way. */
  bites?: number;
  bite?: number;
  halfWay?: number;
  from?: { x: number; y: number };
  aim?: { x: number; y: number };
  /** Apart in the parts that it breaks into. */
  broken?: number;
}
interface View {
  /** Draws the plane in which the ships fly, so many metres to each side of `at`. */
  plane?: { x: number; y: number; half: number };
  /** Straight lines of light: a beam that is tilted, or the line from a rock to the plane. */
  lines?: {
    from: number[];
    to: number[];
    wide: number;
    colour: number[];
  }[];
  /** The ships have their front and spot lights on, as in the game; so much dust hangs in the beams. */
  beams?: { haze: number };
  /** Other ships; `dark` ones have no power, `wounds` as in `ship-wounds`. */
  ships?: {
    id: string;
    prefab: string;
    x: number;
    y: number;
    heading: number;
    dark?: boolean;
    wounds?: string;
  }[];
  rocks: Rock[];
  /** The giant asteroid of `giant-plan.ts` round 0,0; "told" for somebody who may know its inside. */
  giant?: "told" | "outside";
  ship?: { x: number; y: number; heading: number };
  /** What the lasers are on, and the number of its rock. */
  beam?: { x: number; y: number; rock?: number };
  /** The rocks are the ones of the view before, cut a little further. */
  keep?: boolean;
  camera: { at: number[]; radius: number; beta: number; alpha?: number };
}

/** The share of the ore that is gone with these cells (`cellsFor`). */
const goneOf = (solid: Uint8Array, left: Uint8Array) => {
  const count = (cells: Uint8Array) => cells.reduce((sum, one) => sum + one, 0);
  return Math.min(0.95, (1 - count(left) / count(solid)) / ROCK_RULES.eaten);
};
/** The haze of an area, written over that of open space. */
let haze = 0;
const float4 = UniformBuffer.prototype.updateFloat4;
UniformBuffer.prototype.updateFloat4 = function (name, x, y, z, w) {
  if (name === "lampsFog" && haze)
    float4.call(this, name, 0.5, 0.46, 0.4, haze);
  else float4.call(this, name, x, y, z, w);
};

async function main() {
  const doc = prefabById(q.get("prefab") ?? "ind.m.mule-plan")!,
    ship = prefabConstructionDocument(doc, defaultPrefabComponentCatalog()),
    lasers = miningLasers(doc);
  let scene: Scene,
    bodies: Body[] = [],
    meshes: Mesh[] = [],
    view: View = {
      rocks: [],
      camera: { at: [0, 0, 0], radius: 60, beta: 0.5 },
    };
  let views = 0;
  const build = (r: Rock, index: number, mined: Mined[]) => {
    const grid = rockGrid(r.seed, r.radius),
      massive = r.radius >= 30,
      names = r.minerals.split(","),
      inside = massive ? rockInside(r.seed, r.radius, names) : undefined,
      heading = r.heading ?? 0,
      left = grid.solid.slice(),
      from = r.from ?? { x: 0.15, y: -1.5 },
      aim = r.aim ?? { x: 0, y: 0 };
    for (let i = 0; i < (r.bites ?? 0); i++) {
      if (massive) {
        const k = nextCell(
          left,
          grid.n,
          from,
          aim,
          (r.halfWay ?? 12.5) / r.radius,
          4,
        );
        if (k >= 0) left[k] = 0;
      } else bite(left, grid.n, from, aim, r.bite ?? 12);
    }
    const pieces: {
      cells: Uint8Array;
      x: number;
      y: number;
      /** Of a piece: its middle in the frame of the rock, and its radius. */
      own?: { x: number; y: number; radius: number };
    }[] = [];
    if (r.broken) {
      const parts = breakLines(left, grid.n, {
        id: `rock-${views}-${index}`,
        middle: { x: 0, y: 0 },
        size: 1,
        radiusM: r.radius,
      });
      driftApart(parts, grid.n, r.radius).forEach((part, i) => {
        const cells = new Uint8Array(left.length);
        for (const k of parts[i]!) cells[k] = 1;
        pieces.push({
          cells,
          own: part,
          ...{ x: part.dx * r.broken!, y: part.dy * r.broken! },
        });
      });
    } else pieces.push({ cells: left, x: 0, y: 0 });
    pieces.forEach(({ cells, x, y, own }, i) => {
      const at = { x: r.x + x, y: r.y + y };
      const id = r.broken
        ? `rock-${views}-${index}~0.${i}`
        : `rock-${views}-${index}`;
      bodies.push({
        ...{ id, x: at.x + (own?.x ?? 0), y: at.y + (own?.y ?? 0) },
        ...{ radius: own?.radius ?? r.radius, seed: r.seed, heading },
        ...{ kind: "asteroid", vx: 0, vy: 0, omega: 0 },
        height: r.height ?? 0,
        appearance: names[0]!,
        ...(inside && { skin: toldOre(inside.vein, grid, left).skin }),
      });
      if (r.bites || r.broken)
        mined.push({
          // So much goes with the cells that a laser takes.
          ...{
            id,
            left: own ? 100 : Math.round(100 - 100 * goneOf(grid.solid, left)),
            total: 100,
          },
          form: {
            cellsLeft: packCells(cells),
            rockRadius: r.radius,
            ...{ frameX: at.x, frameY: at.y },
            ...{ fromX: r.x, fromY: r.y },
            ...(massive && {
              minerals: r.minerals,
              ...toldOre(inside!.vein, grid, cells),
            }),
          },
        });
    });
  };
  const light = ([r, g, b]: number[], alpha: number) => {
    const m = new StandardMaterial("light", scene);
    m.disableLighting = true;
    m.emissiveColor = new Color3(r, g, b);
    m.alpha = alpha;
    m.backFaceCulling = false;
    return m;
  };
  const rocks = {
    show(next: View) {
      view = next;
      if (!next.keep) views++;
      haze = next.beams?.haze ?? 0;
      for (const mesh of meshes) mesh.dispose();
      meshes = [];
      bodies = [];
      const mined: Mined[] = [],
        at = view.ship ?? { x: 0, y: -4000, heading: 0 };
      view.rocks.forEach((r, i) => build(r, i, mined));
      if (view.plane) {
        const { x, y, half } = view.plane;
        for (let i = -6; i <= 6; i++)
          for (const across of [false, true]) {
            const line = CreateGround(
              "plane",
              {
                width: across ? 2 * half : 0.22,
                height: across ? 0.22 : 2 * half,
              },
              scene,
            );
            line.position.set(
              x + (across ? 0 : (i / 6) * half),
              0,
              -y + (across ? (i / 6) * half : 0),
            );
            line.material = light([0.25, 0.75, 0.9], 0.55);
            meshes.push(line);
          }
        const sheet = CreateGround(
          "plane",
          { width: 2 * half, height: 2 * half },
          scene,
        );
        sheet.position.set(x, -0.05, -y);
        sheet.material = light([0.1, 0.45, 0.6], 0.16);
        meshes.push(sheet);
      }
      for (const { from, to, wide, colour } of view.lines ?? []) {
        const line = CreateTube(
          "line",
          {
            path: [from, to].map((p) => new Vector3(p[0]!, p[2]!, -p[1]!)),
            ...{ radius: wide / 2, tessellation: 8 },
          },
          scene,
        );
        line.material = light(colour, 1);
        meshes.push(line);
      }
      for (const mesh of meshes) {
        mesh.position.x -= at.x;
        mesh.position.z += at.y;
      }
      Object.assign(state, {
        ...{ x: at.x, y: at.y, heading: at.heading, vx: 0, vy: 0, omega: 0 },
        ...{ mountShipId: "own", reducedMotion: false },
        giants: view.giant
          ? [
              {
                ...{ id: "review", x: 0, y: 0 },
                shellJson: JSON.stringify(REVIEW_SHELL),
                heartJson:
                  view.giant === "told" ? JSON.stringify(REVIEW_HEART) : "",
              },
            ]
          : [],
        mining: {
          rocks: mined,
          beams: view.beam
            ? lasers.map(({ mountId, at: seat }) => {
                const [x, y] = shipToWorld(at, seat);
                return {
                  ...{ id: mountId, shipId: "own", mountId },
                  ...{
                    rockId: `rock-${views}-${view.beam!.rock ?? "none"}`,
                    rock: view.beam!,
                    from: { x, y },
                  },
                };
              })
            : [],
        },
      });
      others = {
        epoch: ++epoch,
        shipMotion: (view.ships ?? []).map(({ id }) => ({ shipId: id })),
        shipDescription: (view.ships ?? []).map(({ id, prefab }) => ({
          shipId: id,
          publishedExteriorAssetId: `prefab:${prefab}`,
          appearanceRevision: BigInt(prefabById(prefab)!.revision),
        })),
      };
      for (const tell of [...listeners]) tell();
      world.update({ ...state });
    },
    /** Nothing is with the worker any more. */
    get idle() {
      return (
        !rockBuilderOf(scene).waiting &&
        (!view.giant ||
          scene.transformNodes.some(
            (node) =>
              node.name === "giant-asteroid" &&
              // The fine one, not the rough one that comes first.
              node
                .getChildMeshes()
                .reduce((sum, mesh) => sum + mesh.getTotalVertices(), 0) >
                (view.giant === "told" ? 120_000 : 60_000),
          ))
      );
    },
    get times() {
      return rockBuilderOf(scene).times;
    },
    camera(camera: View["camera"]) {
      view = { ...view, camera };
    },
  };
  let epoch = 1,
    others: RemoteShipSnapshot = { epoch, shipMotion: [], shipDescription: [] };
  const listeners = new Set<() => void>();
  const world = await createWorld(canvas, () => {}, {
    sharedWorld: {
      bodies: () => bodies,
      lamps: () =>
        new Map(
          [
            "own",
            ...(view.ships ?? []).flatMap((s) => (s.dark ? [] : [s.id])),
          ].map(
            (id) =>
              [
                id,
                { front: !!view.beams, spot: !!view.beams, heading: 0 },
              ] as const,
          ),
        ),
      ships: {
        localShipId: () => "own",
        runningDark: () =>
          new Set((view.ships ?? []).filter((s) => s.dark).map((s) => s.id)),
        wounds: () =>
          new Map(
            (view.ships ?? []).flatMap((s) =>
              s.wounds ? [[s.id, s.wounds] as const] : [],
            ),
          ),
        store: {
          getSnapshot: () => others,
          subscribeTable: (_table, tell) => {
            listeners.add(tell);
            return () => listeners.delete(tell);
          },
          sampleShip: (id) => view.ships?.find((s) => s.id === id),
        },
      },
    },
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
      const { at, radius, beta, alpha } = view.camera,
        { x, y } = view.ship ?? { x: 0, y: -4000 };
      camera.target.set(at[0]! - x, at[2] ?? 0, y - at[1]!);
      Object.assign(camera, { radius, beta, alpha: alpha ?? Math.PI / 2 });
    },
  });
  const state: SceneState = {
    ...{ heading: 0, x: 0, y: 0, localX: 0, localY: 0 },
    ...{ interior: false, seated: true, grid: false, inspect: false },
  };
  page.__rocks = rocks;
  rocks.show(view);
  await scene!.whenReadyAsync();
  page.__ready = true;
}
main().catch((error) => (page.__error = String(error?.stack ?? error)));
