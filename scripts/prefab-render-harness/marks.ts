/**
 * Review page of hits that stay and glass that breaks (#3024, #3025), in a room of a station drawn by the game itself.
 *   marks.html?plan=keystone&marks=1       then `await __marks.wall()`
 * Without `marks=1` the same page shows the game as it is.
 */
import "./station-room";
import { compareWays } from "./marks-compare";
import { film } from "./marks-film";
import type { Scene } from "@babylonjs/core/scene";
import { EngineStore } from "@babylonjs/core/Engines/engineStore";
import { Ray } from "@babylonjs/core/Culling/ray";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { setEconomyFactors } from "@sidereal/content/economy-factors";
import {
  SURFACE_MATERIALS,
  surfaceRow,
  type SurfaceMaterialId,
} from "@sidereal/content/surface-materials";
import {
  surfaceMarksRehearsed,
  type PaneNow,
  type SurfaceMark,
} from "../../packages/render/src/surface-marks";
import { stationGlassLookup } from "@sidereal/sim/breakable-glass";
import type { CompiledStation } from "@sidereal/sim/station-structure-core";
import { stationGlassOf } from "../../packages/render/src/surface-marks/breakable";
import { MARKED } from "../../packages/render/src/surface-marks/looks";
import { moldedLightRig } from "../../packages/render/src/molded-plastic";
import {
  showScreenHurts,
  type ScreenHurt,
} from "../../packages/render/src/world-screens/screen-hurt";
import { loadRelief } from "../../packages/render/src/surface/relief-file";
import { SurfaceBatch } from "../../packages/render/src/surface/surface-batch";
import {
  surfaceMaterial,
  SurfaceStore,
} from "../../packages/render/src/surface/surface-plugin";

interface Kit {
  look(next: Record<string, unknown>): Promise<Record<string, unknown>>;
  tick(ms: number): void;
  /** Hands the state to the game again. */
  refresh(): void;
  now(): { x: number; y: number };
  scene: Scene;
  world: { update(state: unknown): void };
  station: {
    decks: Map<number, { elevationM: number }>;
    plan: {
      rooms: { id: string; deck: number }[];
      doors: {
        id: string;
        deck: number;
        at: [number, number];
        axis: "x" | "y";
        width: number;
      }[];
    };
  };
}
const page = window as unknown as {
  __kit: Kit;
  __kitReady?: boolean;
  __kitState?: { surfaceMarks?: SurfaceMark[]; breakingPanes?: PaneNow[] };
  __marksReady?: boolean;
  __marks?: unknown;
  /** Screens that show nothing any more. */
  __kitBroken?: ReadonlySet<string>;
};
// Here the address stands for the setting of the server.
if (new URLSearchParams(location.search).get("marks") === "1")
  setEconomyFactors({ "setting:battle-marks:enabled": { price: 2 } });
/** The pictures are fetched on the first mark; with 0 marks, wait for quiet shader rehearsal. */
const pictures = () =>
  EngineStore.Instances.some(({ scenes }) =>
    scenes.some(({ textures }) =>
      textures.some(({ name }) => name === "mark-pictures"),
    ),
  );
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

function block(at: readonly number[], size: readonly number[], round: number) {
  const positions: number[] = [],
    normals: number[] = [],
    indices: number[] = [],
    face = (points: number[][], directions: number[][]) => {
      const start = positions.length / 3,
        [a, b, c] = points as [number[], number[], number[]],
        u = b.map((x, i) => x - a[i]!),
        v = c.map((x, i) => x - a[i]!),
        n = [
          u[1]! * v[2]! - u[2]! * v[1]!,
          u[2]! * v[0]! - u[0]! * v[2]!,
          u[0]! * v[1]! - u[1]! * v[0]!,
        ],
        out =
          n[0]! * directions[0]![0]! +
            n[1]! * directions[0]![1]! +
            n[2]! * directions[0]![2]! >
          0;
      for (const p of points) positions.push(...p.map((x, i) => x + at[i]!));
      for (const d of directions) normals.push(...d);
      for (let i = 1; i < points.length - 1; i++) {
        if (out) indices.push(start, start + i, start + i + 1);
        else indices.push(start, start + i + 1, start + i);
      }
    },
    half = size.map((x) => x / 2),
    corner = (signs: number[], out: number) =>
      signs.map((q, i) => q * (half[i]! - (i === out ? 0 : round))),
    unit = (axis: number, sign: number) =>
      [0, 1, 2].map((i) => (i === axis ? sign : 0));
  for (let axis = 0; axis < 3; axis++)
    for (const sign of [-1, 1]) {
      const u = (axis + 1) % 3,
        v = (axis + 2) % 3,
        ring = [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ].map(([p, q]) => {
          const signs = [0, 0, 0];
          signs[axis] = sign;
          signs[u] = p!;
          signs[v] = q!;
          return corner(signs, axis);
        });
      face(
        ring,
        Array.from({ length: 4 }, () => unit(axis, sign)),
      );
    }
  for (let along = 0; along < 3; along++) {
    const u = (along + 1) % 3,
      v = (along + 2) % 3;
    for (const p of [-1, 1])
      for (const q of [-1, 1]) {
        const signs = (w: number) => {
            const out = [0, 0, 0];
            out[along] = w;
            out[u] = p;
            out[v] = q;
            return out;
          },
          a = unit(u, p),
          b = unit(v, q);
        face(
          [
            corner(signs(-1), u),
            corner(signs(1), u),
            corner(signs(1), v),
            corner(signs(-1), v),
          ],
          [a, a, b, b],
        );
      }
  }
  for (const x of [-1, 1])
    for (const y of [-1, 1])
      for (const z of [-1, 1])
        face(
          [0, 1, 2].map((i) => corner([x, y, z], i)),
          [unit(0, x), unit(1, y), unit(2, z)],
        );
  return { positions, normals, indices };
}

async function main() {
  while (!page.__kitReady) await wait(50);
  const { scene, station } = page.__kit;
  let marks: SurfaceMark[] = [],
    count = 0;
  const show = () => {
    page.__kitState = {
      ...page.__kitState,
      surfaceMarks: (marks = [...marks]),
    };
  };
  /** What a shot from `from` in the direction `to - from` meets, in metres of the station: x, y, height. */
  function meet(from: number[], to: number[]) {
    const at = (p: number[]) => new Vector3(p[0], p[2], -p[1]!),
      way = at(to).subtract(at(from)).normalize(),
      hit = scene.pickWithRay(
        new Ray(at(from), way, 60),
        (m) =>
          m.isEnabled() &&
          m.isVisible &&
          !["crew", "effect", "proxy", "environment"].includes(
            m.metadata?.role,
          ) &&
          !/glow|shade|fade|surround|sky/.test(m.name),
      );
    if (!hit?.hit) return undefined;
    const n = hit.getNormal(true, true)!,
      p = hit.pickedPoint!;
    if (Vector3.Dot(n, way) > 0) n.scaleInPlace(-1);
    return {
      mesh: hit.pickedMesh!.name,
      material: hit.pickedMesh!.material?.name,
      ...{ x: p.x, y: -p.z, z: p.y, nx: n.x, ny: -n.z, nz: n.y },
    };
  }
  const add = (
    place: Pick<SurfaceMark, "x" | "y" | "z" | "nx" | "ny" | "nz">,
    more: Partial<SurfaceMark> = {},
  ) => {
    const { x, y, z, nx, ny, nz } = place;
    marks.push({
      ...{ id: `m${count++}`, on: "review", material: "enamel" },
      ...{ x, y, z, nx, ny, nz },
      ...{ weaponId: "sidearm", hits: 1, atMs: Date.now(), expiresMs: 0 },
      ...more,
    });
    show();
  };

  // One plate of every material, side by side, as the new surface shader draws them (#2969).
  let store: SurfaceStore | undefined, plates: Mesh | undefined;
  const PAINT: Partial<Record<SurfaceMaterialId, number[]>> = {
    ...{ shell: [0.62, 0.64, 0.66], gloss: [0.05, 0.2, 0.46] },
    ...{ polymer: [0.045, 0.05, 0.06], enamel: [0.13, 0.27, 0.4] },
    ...{ deckplate: [0.12, 0.14, 0.17], grating: [0.2, 0.21, 0.23] },
    ...{ rubber: [0.03, 0.03, 0.032], cloth: [0.13, 0.22, 0.36] },
    ...{ carpet: [0.26, 0.07, 0.06], hide: [0.08, 0.16, 0.3] },
    powder: [0.36, 0.4, 0.33],
    ...{ glass: [0.2, 0.34, 0.38], lens: [0.03, 0.14, 0.2] },
    ...{ ceramic: [0.62, 0.64, 0.63], composite: [0.05, 0.055, 0.065] },
    ...{ board: [0.42, 0.29, 0.17], stone: [0.21, 0.2, 0.185] },
    ...{ crystal: [0.2, 0.1, 0.42], ice: [0.42, 0.6, 0.72] },
  };
  /** `at`: the lower left corner, `way`: along the wall; plates of `size` metres with a gap. */
  async function wall(
    at: [number, number, number],
    {
      size = 0.9,
      columns = 11,
      ids = MARKED as readonly string[],
      face = [0, -1],
    } = {},
  ) {
    if (!store) {
      const relief = await loadRelief(512);
      store = new SurfaceStore(scene, 512);
      store.fill(relief);
      store.place(0, at[2]);
    }
    plates?.dispose();
    const [fx, fy] = face as [number, number],
      // Seen from the front, to the right.
      along = [-fy, fx],
      batch = new SurfaceBatch(),
      places: Record<string, { x: number; y: number; z: number }> = {};
    ids.forEach((id, i) => {
      const column = i % columns,
        row = Math.floor(i / columns),
        s = column * (size + 0.08) + size / 2,
        x = at[0] + along[0]! * s,
        y = at[1] + along[1]! * s,
        z = at[2] + row * (size + 0.08) + size / 2,
        material = SURFACE_MATERIALS[surfaceRow(id)]!,
        paint = material.natural ?? PAINT[id] ?? [0.4, 0.4, 0.4];
      places[id] = { x: x + fx * 0.02, y: y + fy * 0.02, z };
      const wide = Math.abs(along[0]!) > 0.5;
      batch.add(
        block(
          [x, z, -y],
          wide ? [size, size, 0.04] : [0.04, size, size],
          0.012,
        ),
        Matrix.IdentityReadOnly.m,
        {
          ...{ material: surfaceRow(id), first: store!.colour(0, paint)! },
          second: store!.colour(
            0,
            paint.map((v) => v * (id === "carpet" ? 0.35 : 1.14) + 0.004),
          )!,
          ...{ part: 0, paint: 0 },
        },
      );
    });
    plates = batch.mesh("plates", scene).mesh;
    plates.parent = scene.getTransformNodeByName("ship-frame");
    plates.material = surfaceMaterial(store, "high");
    plates.metadata = { role: "wall" };
    // The boxes are wound like the parts of the game, not like Babylon's own.
    plates.sideOrientation = 1 - plates.sideOrientation;
    plates.receiveShadows = true;
    moldedLightRig(scene).include([plates]);
    store.send();
    return places;
  }
  let panes: PaneNow[] = [];
  /** A window of the station by its id: how it is now, hit so far along and so high. */
  function pane(
    id: string,
    stage: PaneNow["stage"],
    hit: [number, number],
    more: Partial<PaneNow> = {},
  ) {
    const door = station.plan.doors.find((d) => d.id === id)!,
      floor = station.decks.get(door.deck)!.elevationM;
    panes = [
      ...panes.filter((p) => p.id !== id),
      {
        ...{ id, on: "review", stage, hit, from: 1, kind: "tempered" },
        middle: [door.at[0], floor, -door.at[1]],
        way: door.axis === "x" ? [1, 0] : [0, -1],
        ...{ half: door.width / 2, low: 1.1, high: 3.2, atMs: Date.now() },
        ...more,
      },
    ];
    page.__kitState = { ...page.__kitState, breakingPanes: panes };
  }
  const hurts = new Map<string, ScreenHurt>();
  /** Any glass of the station by its id (#3338): hit in a share of its width and of its height. */
  function glass(
    id: string,
    stage: PaneNow["stage"] | "gone",
    [along, up]: [number, number] = [0.5, 0.5],
    more: Partial<PaneNow> = {},
  ) {
    const found = stationGlassOf(
      station as unknown as CompiledStation,
      "review",
      id,
    );
    if (!found) throw Error(`No glass ${id}`);
    const { half, low, high, riseM = 0, tallM } = found,
      hit = [
        (along * 2 - 1) * half,
        low + (tallM ?? high - low) * up + (along - 0.5) * riseM,
      ] as const;
    panes = panes.filter((p) => p.id !== id);
    if (found.kind === "screen") {
      const screen = id.slice("screen:".length),
        atMs = more.atMs ?? Date.now();
      hurts.delete(screen);
      if (stage !== "gone")
        hurts.set(screen, {
          stage: stage === "star" ? 1 : stage === "cracked" ? 2 : 3,
          ...{ u: along, v: 1 - up, atMs },
        });
      showScreenHurts(scene, new Map(hurts));
      page.__kitBroken = new Set(
        [...hurts].filter(([, h]) => h.stage === 3).map(([name]) => name),
      );
    }
    if (stage !== "gone" && (found.kind !== "screen" || stage === "broken"))
      panes = [
        ...panes,
        { ...found, stage, hit, from: 1, atMs: Date.now(), ...more },
      ];
    page.__kitState = { ...page.__kitState, breakingPanes: panes };
    return found;
  }
  const glassIds = (start: string) =>
    [
      ...stationGlassLookup(
        station as unknown as CompiledStation,
      ).byId.values(),
    ].filter(({ id }) => id.startsWith(start));
  /** The pieces that carry marks; one that is always drawn only builds its program ahead. */
  const seen = () => {
    const parts = scene.meshes.filter((m) => m.metadata?.markPiece);
    return {
      parts: parts.length,
      rehearsing: parts.some((m) => m.alwaysSelectAsActiveMesh),
    };
  };
  /** So many marks, all of them in the picture, and every program for them there. */
  async function spread(count: number) {
    const engine = scene.getEngine(),
      [w, h] = [engine.getRenderWidth(), engine.getRenderHeight()],
      columns = Math.ceil(Math.sqrt(count * 1.6)),
      rows = Math.ceil(count / columns),
      // The points of the screen are met from the eye of the picture before.
      eye = scene.activeCamera!.globalPosition;
    marks = [];
    for (let i = 0; i < count; i++) {
      const ray = scene.createPickingRay(
          ((0.14 + (0.72 * ((i % columns) + 0.5)) / columns) * w) | 0,
          ((0.16 + (0.7 * (Math.floor(i / columns) + 0.5)) / rows) * h) | 0,
          Matrix.IdentityReadOnly,
          scene.activeCamera,
        ),
        to = ray.origin.add(ray.direction.scale(10)),
        place = meet([eye.x, -eye.z, eye.y], [to.x, -to.z, to.y]);
      if (place) add(place, { atMs: i, material: "enamel" });
    }
    show();
    page.__kit.refresh();
    for (let i = 0, calm = 0; !count && i < 150 && calm < 12; i++) {
      page.__kit.tick(33);
      await wait(4);
      calm = seen().rehearsing ? 0 : calm + 1;
    }
    spreads.push(marks);
    return marks.length;
  }
  const spreads: SurfaceMark[][] = [];
  /** Puts back one of the lists that were spread before. */
  async function again(which: number) {
    marks = spreads[which]!;
    show();
    page.__kit.refresh();
    await frames(2);
  }
  async function frames(count: number) {
    for (let i = 0; i < count; i++) {
      page.__kit.tick(33);
      // Waits for everything before it.
      await scene.getEngine().readPixels(0, 0, 1, 1);
    }
  }
  function counts() {
    const engine = scene.getEngine() as unknown as {
        isWebGPU: boolean;
        _compiledEffects: Record<string, { defines: string }>;
        _drawCalls?: { current: number };
      },
      programs = Object.values(engine._compiledEffects);
    return {
      webgpu: engine.isWebGPU,
      marks: marks.length,
      draws: engine._drawCalls?.current,
      parts: seen().parts,
      programs: programs.length,
      withMarks: programs.filter(({ defines }) =>
        /SURFACE_MARKS\b/.test(defines),
      ).length,
    };
  }
  page.__marks = {
    ...{ pane, glass, glassIds },
    ...{ spread, again, frames, counts },
    compare: (at: [number, number, number]) =>
      compareWays(
        scene,
        at,
        (list) => {
          marks = list;
          show();
          page.__kit.refresh();
        },
        () => page.__kit.tick(33),
      ),
    film: film({
      now: () => page.__kit.now(),
      tick: (ms) => page.__kit.tick(ms),
      refresh: () => page.__kit.refresh(),
      pane,
      clearPanes: () => (panes = []),
      give: (state) => {
        page.__kitState = {
          ...page.__kitState,
          breakingPanes: panes,
          ...state,
        };
      },
      canvas: document.getElementById("view") as HTMLCanvasElement,
    }),
    clearPanes() {
      page.__kitState = { ...page.__kitState, breakingPanes: (panes = []) };
    },
    ...{ meet, add, wall },
    /** After the first `look`: waits for pictures if marks exist, else finishes quiet rehearsal (past 5s calm). */
    async loaded() {
      if (marks.length) {
        for (let i = 0; !pictures(); i++) {
          if (i > 300) throw Error("The pictures of the marks did not come");
          page.__kit.tick(33);
          await wait(16);
        }
        return true;
      }
      // Step past the 5s calm window in one tick, then let quiet rehearsal finish every active variant (marks, pane holes, breaking pane).
      page.__kit.tick(5200);
      await wait(16);
      for (let i = 0; i < 320; i++) {
        page.__kit.tick(33);
        await wait(20);
        if (surfaceMarksRehearsed(scene)) break;
      }
      return true;
    },
    marks: () => marks,
    set(list: SurfaceMark[]) {
      marks = list;
      show();
    },
    clear() {
      marks = [];
      show();
    },
    rooms: () => station.plan.rooms,
  };
  page.__marksReady = true;
}
void main();
