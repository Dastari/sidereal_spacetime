/**
 * Pieces that are not in the ship yet (#985): what the hand holds in the ship builder, and what the
 * design has more than the ship. Each is the model that the ship would show, in the same place and
 * turned the same way.
 */
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { G, TEXEL } from "@sidereal/content/construction-grammar";
import { interiorArtQuarterTurns } from "@sidereal/content/ship-furniture";
import {
  fixtureDesignTexels,
  PILOT_CHAIR,
  placeMount,
  prefabOrigin,
  type PrefabComponentCatalog,
  type PrefabFixtureDesign,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import type { VesselPiece } from "@sidereal/sim/vessel-edit";
import { bake, type Finishes } from "../station-shops/bake";
import { dressHologramMeshes, type HologramDressing } from "../hologram-dress";
import {
  authoredInteriorComponentPiece,
  fittedObjectMatrix,
  TEMPLATE_OBJECT_PIECES,
} from "./authored-template-objects";
import { fleetFixtures } from "./fleet-components";
import {
  componentMatrix,
  frameOfSocket,
  GLTF_TO_ZUP,
  mountRotation,
  multiply,
  prefabFrameMatrix,
  type Mat4,
} from "./frames";
import { headroom, machineFit, wallAllowance } from "./orbital-fit";
import { shownPart } from "./part-looks";

export type LooseTint = "plan" | "fits" | "blocked";
export interface LoosePiece {
  readonly piece: VesselPiece;
  readonly tint: LooseTint;
}
export interface LooseShow {
  /** The design they belong to. */
  readonly ship: ShipPrefabDocumentV1;
  readonly catalog: PrefabComponentCatalog;
  readonly pieces: readonly LoosePiece[];
  /** Pieces of the built ship that the design has moved or taken out: their IDs. */
  readonly hidden?: readonly string[];
}
type Range = { object: string; indexStart: number; indexCount: number };
/** The names a built piece has in the batches of the ship. */
const BUILT_AS = /^(?:furnishing|mount|core|propulsion):/;
/** Leaves the triangles of these pieces out of the ship until they are shown again. */
export function createHiddenPieces(parent: TransformNode) {
  const full = new Map<Mesh, Uint32Array>();
  let now = "";
  return (ids: readonly string[]) => {
    const key = [...ids].sort().join();
    if (key === now) return false;
    now = key;
    const gone = new Set(ids);
    for (const mesh of parent.getChildMeshes(false)) {
      if (!(mesh instanceof Mesh)) continue;
      const ranges = (mesh.metadata?.authoredStudy?.placementRanges ??
        []) as readonly Range[];
      const out = ranges.filter(
        ({ object }) =>
          BUILT_AS.test(object) && gone.has(object.replace(BUILT_AS, "")),
      );
      if (!out.length && !full.has(mesh)) continue;
      const all = full.get(mesh) ?? Uint32Array.from(mesh.getIndices() ?? []);
      if (!all.length) continue;
      full.set(mesh, all);
      const next = Uint32Array.from(all);
      for (const { indexStart, indexCount } of out)
        // Triangles without a surface: the places of the others stay what they were.
        next.fill(all[indexStart]!, indexStart, indexStart + indexCount);
      mesh.setIndices(next, null, true);
      if (!out.length) full.delete(mesh);
    }
    for (const mesh of full.keys()) if (mesh.isDisposed()) full.delete(mesh);
    return true;
  };
}
/** Low and high corner of a model as it lies in its file: metres, Y up. */
type Bounds = readonly [number, number, number, number, number, number];

const TURNS = { fore: 0, port: 1, aft: 2, starboard: 3 } as const;
/** The model of a piece: one of the props, or the part by itself. */
export function looseModel(what: string, placedChair: boolean) {
  const prop =
    TEMPLATE_OBJECT_PIECES[what] ??
    authoredInteriorComponentPiece(what, placedChair);
  return prop ? { prop } : { part: what };
}

/** From the model's own file to the ship, as `ShipView` places the piece once it is built in. */
export function looseMatrix(
  { piece, ship, catalog }: { piece: VesselPiece } & Omit<LooseShow, "pieces">,
  bounds: Bounds,
  prop: boolean,
): Mat4 {
  const [x0, y0, x1, y1] = piece.rect,
    centre: [number, number] = [(x0 + x1) / 2, (y0 + y1) / 2],
    size: [number, number] = [x1 - x0, y1 - y0],
    turn = piece.turn ?? "fore",
    extra = interiorArtQuarterTurns(piece.what),
    home = prefabFrameMatrix(prefabOrigin(ship));
  const upright = {
    boundsMin: [bounds[0], -bounds[5], bounds[1]] as [number, number, number],
    boundsMax: [bounds[3], -bounds[2], bounds[4]] as [number, number, number],
  };
  const fitted = (rows: number[][]) =>
    multiply(
      multiply(
        GLTF_TO_ZUP,
        [0, 1, 2, 3].flatMap((c) => rows.map((row) => row[c]!)),
      ),
      home,
    );
  const spec = catalog.get(piece.what);
  if (!spec) {
    const texels = fixtureDesignTexels(piece.what as PrefabFixtureDesign);
    return fitted(
      fittedObjectMatrix(
        upright,
        centre,
        size,
        texels[2] * TEXEL,
        (TURNS[turn] + extra) % 4,
        G.deck.floorTopTexels * TEXEL,
      ),
    );
  }
  const place = placeMount(
    {
      id: piece.id,
      component: piece.what,
      attach: "interior",
      at: [...piece.at],
      normal: turn,
    },
    spec,
    [],
    ship,
  );
  if (prop) {
    const chair = piece.what === "console.navigation.sm";
    return fitted(
      fittedObjectMatrix(
        upright,
        place.anchor,
        [size[0] - wallAllowance, size[1] - wallAllowance],
        Math.min(headroom, (place.z[1] - place.z[0]) * TEXEL),
        // Without a chair in front of it the helm is drawn as the chair itself.
        (place.quarterTurns + (chair && !hasChair(ship) ? 0 : extra)) % 4,
        place.anchorZ * TEXEL,
      ),
    );
  }
  return multiply(
    multiply(
      multiply(
        machineFit([...bounds], spec.cells, spec.heightTexels * TEXEL),
        multiply(
          GLTF_TO_ZUP,
          mountRotation(frameOfSocket(spec.attach[0]), "interior"),
        ),
      ),
      componentMatrix(
        place.anchor,
        place.anchorZ * TEXEL,
        (place.quarterTurns + extra) % 4,
      ),
    ),
    home,
  );
}
const hasChair = (ship: ShipPrefabDocumentV1) =>
  !!ship.fixtures?.some((f) => f.design === PILOT_CHAIR);

interface Model {
  readonly parts: readonly Mesh[];
  readonly bounds: Bounds;
}
const TINTS: Readonly<Record<LooseTint, readonly [number, number, number]>> = {
  // A little light of its own, so it stands out from what is built.
  plan: [0.02, 0.06, 0.1],
  fits: [0.02, 0.32, 0.1],
  blocked: [0.5, 0.03, 0.02],
};

export function createLoosePieces(
  scene: Scene,
  parent: TransformNode,
  changed: () => void,
) {
  const root = new TransformNode("loose-pieces", scene);
  root.parent = parent;
  const models = new Map<string, Promise<Model | undefined>>(),
    ready = new Map<string, Model>(),
    drawn = new Map<
      string,
      { key: string; meshes: Mesh[]; hologram: HologramDressing }
    >();
  const hide = createHiddenPieces(parent);
  let show: LooseShow | undefined,
    disposed = false;
  const finishes = Object.fromEntries(
    (Object.keys(TINTS) as LooseTint[]).map((tint) => {
      const lit = new PBRMaterial(`loose-${tint}`, scene),
        glow = new PBRMaterial(`loose-${tint}-glow`, scene);
      lit.metallic = 0.15;
      lit.roughness = 0.6;
      lit.emissiveColor = new Color3(...TINTS[tint]);
      glow.unlit = true;
      return [tint, { lit, glow }];
    }),
  ) as unknown as Record<LooseTint, Finishes>;

  async function load(key: string, what: string, prop?: string) {
    const bytes = prop
      ? (await fleetFixtures([{ piece: prop }])).get(prop)?.bytes
      : (await shownPart(what)).data;
    if (!bytes || disposed) return undefined;
    const asset = await LoadAssetContainerAsync(bytes, scene, {
      pluginExtension: ".glb",
    });
    try {
      if (disposed) return undefined;
      const { parts } = bake(
        `loose:${key}`,
        asset.meshes.filter(
          (m): m is Mesh =>
            m instanceof Mesh &&
            m.getTotalVertices() > 0 &&
            // In one plain colour the glass of a jump drive and its ball would hide the rest.
            !/^(ball|glass_dark|puff)\b/.test(m.material?.name ?? ""),
        ),
        finishes.plan,
        scene,
        { origin: Matrix.Identity() },
      );
      const low = [Infinity, Infinity, Infinity],
        high = [-Infinity, -Infinity, -Infinity];
      for (const part of parts) {
        const { minimum, maximum } = part.getBoundingInfo();
        minimum.asArray().forEach((v, i) => (low[i] = Math.min(low[i]!, v)));
        maximum.asArray().forEach((v, i) => (high[i] = Math.max(high[i]!, v)));
      }
      const model = { parts, bounds: [...low, ...high] as unknown as Bounds };
      ready.set(key, model);
      return model;
    } finally {
      asset.dispose();
    }
  }
  const remove = (id: string) => {
    const prev = drawn.get(id);
    if (!prev) return;
    prev.hologram.dispose();
    for (const mesh of prev.meshes) mesh.dispose();
    drawn.delete(id);
  };
  function draw() {
    if (disposed) return;
    hide(show?.hidden ?? []);
    const wanted = new Set<string>();
    for (const { piece, tint } of show?.pieces ?? []) {
      const { ship, catalog } = show!;
      const model = looseModel(piece.what, hasChair(ship)),
        key = model.prop ?? model.part!;
      wanted.add(piece.id);
      const loaded = ready.get(key);
      if (!loaded) {
        if (!models.has(key))
          models.set(
            key,
            load(key, piece.what, model.prop).catch((error) => {
              // The box alone still shows where it goes.
              console.warn(error);
              return undefined;
            }),
          );
        void models.get(key)!.then((value) => value && draw());
        remove(piece.id);
        continue;
      }
      const state = `${key}|${tint}`;
      if (drawn.get(piece.id)?.key !== state) {
        remove(piece.id);
        const meshes = loaded.parts.map((part) => {
          const mesh = part.clone(`${part.name}:${piece.id}`, root)!;
          mesh.isVisible = true;
          mesh.isPickable = false;
          return mesh;
        });
        const hologram = dressHologramMeshes({
          scene,
          meshes,
          name: `loose:${piece.id}`,
          progress: 0,
          state: tint,
          timeMs: performance.now(),
        });
        drawn.set(piece.id, {
          key: state,
          meshes,
          hologram,
        });
      }
      const matrix = Matrix.FromArray(
        looseMatrix({ piece, ship, catalog }, loaded.bounds, !!model.prop),
      );
      for (const mesh of drawn.get(piece.id)!.meshes) {
        mesh.rotationQuaternion ??= new Quaternion();
        matrix.decompose(mesh.scaling, mesh.rotationQuaternion, mesh.position);
      }
    }
    for (const id of [...drawn.keys()]) if (!wanted.has(id)) remove(id);
    changed();
  }
  return {
    show(next: LooseShow | undefined) {
      show = next;
      draw();
    },
    dispose() {
      disposed = true;
      hide([]);
      for (const id of [...drawn.keys()]) remove(id);
      for (const { parts } of ready.values())
        for (const part of parts) part.dispose();
      for (const { lit, glow } of Object.values(finishes)) {
        lit.dispose();
        glow.dispose();
      }
      root.dispose();
    },
  };
}
export type LoosePieces = ReturnType<typeof createLoosePieces>;
