/**
 * Review page of the one material system (#2969): a ship in the real game renderer. With `&surfaces=1` its solid parts
 * wear the one material, without it the page shows the materials of today, so two pages make a pair.
 *
 *   materials.html?prefab=fed.m.wayfarer&interior=1&surfaces=1      then `await __materials.show("damaged")`
 */
import "./game";
import type { Scene } from "@babylonjs/core/scene";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import {
  SURFACE_MATERIALS,
  surfaceRow,
  type SurfaceMaterialId,
} from "@sidereal/content/surface-materials";
import { wearMap, type PlaceWear } from "@sidereal/content/surface-wear";
import { SurfaceBatch } from "../../packages/render/src/surface/surface-batch";
import type { ShipSurfaces } from "../../packages/render/src/surface/ship-surfaces";
import { surfaceOf } from "../../packages/render/src/surface/open-surfaces";
import type { SurfaceState } from "../../packages/render/src/surface/surface-plugin";
import { moldedLightRig } from "../../packages/render/src/molded-plastic";

type View = [
  alpha: number,
  beta: number,
  radius: number,
  x: number,
  z: number,
  height: number,
];
const page = window as unknown as {
  __prefabReady?: boolean;
  __prefabScene: Scene;
  __prefabError?: string;
  __materials?: unknown;
};

/** Wear as whoever lays out a station would draw it: a way that everybody walks, a leak, a corner that nobody
 * looks after. Ships have none; this one only stands in for a station. */
const DRAWN: PlaceWear = {
  look: { worn: 0.1 },
  areas: [
    {
      look: { worn: 0.75, dirt: 0.25 },
      shape: {
        way: [
          [1.9, -9],
          [1.9, 3],
        ],
        wideM: 1.1,
      },
      softM: 0.8,
    },
    {
      look: { worn: 0.6, rust: 0.9, dirt: 0.8 },
      shape: {
        corners: [
          [2.6, -9],
          [6, -9],
          [6, -3.6],
          [2.6, -3.6],
        ],
      },
      softM: 1.6,
    },
    {
      look: { wet: 0.95 },
      shape: {
        corners: [
          [-0.4, -2.6],
          [1.6, -3.2],
          [1.8, -1.2],
          [0.2, -0.8],
        ],
      },
      softM: 1.4,
    },
  ],
};

/** A block with rounded edges like the parts of the game, its middle at `at`. */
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

const frames = (scene: Scene, n = 2) =>
  new Promise<void>((done) => {
    let left = n;
    const seen = scene.onAfterRenderObservable.add(() => {
      if (--left > 0) return;
      seen.remove();
      done();
    });
  });

async function start() {
  while (!page.__prefabReady) {
    if (page.__prefabError) throw Error(page.__prefabError);
    await new Promise((r) => setTimeout(r, 250));
  }
  const scene = page.__prefabScene,
    engine = scene.getEngine(),
    loops = engine.activeRenderLoops.slice(),
    /** The page draws on the processor: between two pictures it rests. */
    draw = (on: boolean) => {
      engine.stopRenderLoop();
      if (on) for (const loop of loops) engine.runRenderLoop(loop);
    },
    ships = () =>
      new Set(
        scene.meshes.flatMap((m): ShipSurfaces[] => {
          const s = m.isDisposed() ? undefined : surfaceOf(m);
          return s ? [s.ship] : [];
        }),
      ),
    looks: Record<string, Partial<SurfaceState>> = {
      ...{ clean: {}, worn: { worn: 0.6, rust: 0.3 }, wet: { wet: 0.85 } },
      ...{ hit: { hit: 0.55 }, damaged: { worn: 0.3, hit: 1, burnt: 0.9 } },
      ...{ rusty: { worn: 0.8, rust: 0.95 }, frozen: { frost: 0.7 } },
    };
  let wanted: View | undefined;
  scene.onBeforeRenderObservable.add(() => {
    const camera = scene.activeCamera as unknown as {
      target: { clone(): { set(x: number, y: number, z: number): void } };
    } & Record<string, unknown>;
    if (!wanted || !camera.target) return;
    const [alpha, beta, radius, x, z, height] = wanted,
      target = camera.target.clone();
    target.set(x, height, z);
    Object.assign(camera, {
      ...{ target, lowerRadiusLimit: 0.3, alpha, beta, radius, minZ: 0.1 },
    });
  });
  const api = {
    ...{ scene, looks, ships, draw },
    look(view: View) {
      wanted = view;
    },
    /** Puts a state on every part, or on those whose name fits. */
    state(state: Partial<SurfaceState>, only?: RegExp) {
      for (const ship of ships())
        for (const name of ship.names)
          ship.state(name, !only || only.test(name) ? state : {});
    },
    async show(state = "clean", only?: RegExp) {
      draw(true);
      // The stand-in of the crew would hide the corner.
      for (const m of scene.meshes)
        if (/crew|selection|marker/i.test(m.name)) m.setEnabled(false);
      api.state(looks[state] ?? {}, only);
      for (const ship of ships()) {
        ship.store.place(
          ...([ship.paint, 3 / 16] as const),
          state === "drawn" ? wearMap(DRAWN, [-12, -14, 12, 14]) : undefined,
        );
        ship.store.send();
      }
      await scene.whenReadyAsync();
      await frames(scene, 3);
      draw(false);
      return api.count();
    },
    /** What is drawn now. */
    count: () => {
      const seen = scene.meshes.filter(
          (m) =>
            m.isEnabled() &&
            m.isVisible &&
            m.material &&
            m.isInFrustum(scene.frustumPlanes),
        ),
        of = (list: AbstractMesh[]) => ({
          meshes: list.length,
          materials: new Set(list.map((m) => m.material)).size,
          corners: list.reduce((n, m) => n + m.getTotalVertices(), 0),
        });
      return {
        ship: of(seen.filter((m) => m.metadata?.authoredStudy)),
        surfaces: of(seen.filter((m) => surfaceOf(m))),
        all: of(seen),
        colours: [...ships()].map((s) => s.store.colourCount),
        parts: [...ships()].map((s) => s.names.length),
      };
    },
    /** All materials beside each other, clean, worn and wet, and six colours: one mesh, one material. */
    board(place: readonly [number, number, number], tilt = 0.6) {
      const [ship] = ships(),
        { store, paint } = ship!,
        own = [0, 1, 2].map(() => store.takePart()),
        [x0, y0, z0] = [-1.85, 1.07, 0];
      const colours: Partial<
          Record<SurfaceMaterialId, [number, number, number]>
        > = {
          ...{
            shell: [0.6, 0.6, 0.63],
            gloss: [0.62, 0.03, 0.05],
            polymer: [0.03, 0.03, 0.1],
          },
          ...{
            enamel: [0.03, 0.14, 0.5],
            steel: [0.4, 0.41, 0.45],
            casting: [0.1, 0.1, 0.12],
          },
          ...{
            alloy: [0.55, 0.56, 0.6],
            copper: [0.75, 0.33, 0.16],
            deckplate: [0.05, 0.06, 0.1],
          },
          ...{
            grating: [0.12, 0.12, 0.14],
            rubber: [0.03, 0.03, 0.035],
            cloth: [0.03, 0.14, 0.5],
          },
          ...{
            carpet: [0.3, 0.05, 0.06],
            hide: [0.3, 0.02, 0.04],
            glass: [0.03, 0.09, 0.11],
          },
          ...{
            lens: [0.7, 0.85, 0.9],
            ceramic: [0.75, 0.75, 0.72],
            composite: [0.05, 0.055, 0.06],
          },
          ...{
            board: [0.4, 0.22, 0.1],
            skin: [0.62, 0.32, 0.2],
            stone: [0.2, 0.17, 0.15],
          },
          ...{
            crystal: [0.1, 0.45, 0.4],
            ice: [0.55, 0.72, 0.82],
            leaf: [0.06, 0.36, 0.03],
          },
          powder: [0.55, 0.42, 0.02],
        },
        six = [
          [0.6, 0.6, 0.63],
          [0.62, 0.03, 0.05],
          [0.92, 0.42, 0.02],
          [0.05, 0.36, 0.1],
          [0.02, 0.12, 0.55],
          [0.03, 0.03, 0.1],
        ],
        batch = new SurfaceBatch(),
        tile = (
          at: number[],
          size: number[],
          id: SurfaceMaterialId,
          c: readonly number[],
          c2: readonly number[],
          state: number,
        ) => {
          batch.add(
            block(at, size, 0.014),
            [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
            {
              material: surfaceRow(id),
              first: store.nearest(paint, c),
              second: store.nearest(paint, c2),
              paint,
              part: own[state]!,
            },
          );
        };
      SURFACE_MATERIALS.forEach(({ id, natural }, i) => {
        const c = natural ?? colours[id as SurfaceMaterialId]!,
          c2 =
            id === "carpet"
              ? c.map((x) => x * 0.35)
              : c.map((x) => x * 1.14 + 0.006);
        for (let k = 0; k < 3; k++)
          tile(
            [x0 + (i % 6) * 0.66 + k * 0.2, y0 - Math.floor(i / 6) * 0.52, z0],
            [0.19, 0.42, 0.06],
            ...([id as SurfaceMaterialId, c, c2, k] as const),
          );
      });
      six.forEach((c, i) =>
        tile(
          [x0 + i * 0.66 + 0.2, y0 - 2.14, z0],
          [0.59, 0.42, 0.06],
          ...(["shell", c, c, 0] as const),
        ),
      );
      // A dark back, so that nothing of the ship shows between them.
      const dark = [0.02, 0.02, 0.03];
      tile([0, 0, z0 - 0.12], [6, 5, 0.1], "polymer", dark, dark, 0);
      for (const layer of scene.effectLayers) layer.isEnabled = false;
      const { mesh } = batch.mesh("surface:board", scene),
        like = scene.meshes.find((m) => surfaceOf(m))!;
      mesh.material = like.material;
      mesh.parent = like.parent;
      mesh.sideOrientation = like.sideOrientation;
      mesh.position.set(...place);
      mesh.rotation.x = -tilt;
      for (const light of scene.lights)
        if (light.includedOnlyMeshes.includes(like))
          light.includedOnlyMeshes = [...light.includedOnlyMeshes, mesh];
      moldedLightRig(scene).include([mesh]);
      store.set(own[1]!, { worn: 1, rust: 0.7 });
      store.set(own[2]!, looks.wet!);
      store.send();
    },
  };
  page.__materials = api;
  draw(false);
}
start().catch((error) => {
  page.__prefabError = String((error as Error).stack ?? error);
});
