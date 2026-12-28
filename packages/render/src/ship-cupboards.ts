/**
 * The furniture of a ship that holds goods opens while somebody is at it: lockers, cold stores and
 * safes, drawers of benches, old crates, the hatches of its tanks. Presentation only.
 */
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { wholeIndices, type IndexRange } from "./hidden-ranges";
import {
  offerPieces,
  openPiece,
  type Piece,
  type PieceHooks,
  type PiecePlace,
  type PieceSource,
} from "./open-piece";
import { storagesOf } from "./ship-racks";

/** Tanks of one storage come in several widths and heights: the hatch finds its place by itself. */
const TANK: Piece = { opens: "hatch", w: 1, top: 1.5, front: 0.5, back: -0.5 };
/** By design. The numbers come from the drawings (`station_furnish/cabin.py`, the authored props). */
export const CUPBOARDS: Readonly<Record<string, Piece>> = {
  "shipyard.equipment.wall-locker": {
    ...{ w: 0.807, top: 1.7, front: 0.268, back: -0.308 },
    ...{ opens: "doors", behind: "case", from: 0.1, to: 1.66 },
    doors: [{ hinge: -0.389 }, { hinge: 0.389 }],
    shelves: [0.62, 1.14],
    bay: [0.62, 1.1],
  },
  "cabin.locker.suit": {
    ...{ w: 1, top: 1.92, front: 0.22, back: -0.23 },
    ...{ opens: "doors", behind: "case", from: 0.1, to: 1.88 },
    doors: [{ hinge: -0.482 }, { hinge: 0.482 }],
    shelves: [0.36, 1.52],
    bay: [0.36, 1.48],
  },
  "cabin.cold-store": {
    ...{ w: 0.5, top: 1.72, front: 0.26, back: -0.31 },
    ...{ opens: "doors", behind: "case", from: 0.59, to: 1.69 },
    doors: [{ hinge: -0.235 }],
    shelves: [0.98, 1.34],
    bay: [0.98, 1.31],
  },
  "cabin.safe": {
    ...{ w: 0.61, top: 0.8, front: 0.27, back: -0.3 },
    ...{ opens: "doors", behind: "case", from: 0.09, to: 0.76 },
    doors: [{ hinge: -0.262 }],
    shelves: [0.42],
    bay: [0.42, 0.74],
  },
  // The guns behind its glass are goods and hang there already.
  "cabin.locker.gun": {
    ...{ w: 1, top: 1.92, front: 0.205, back: -0.23 },
    ...{ opens: "doors", behind: "none", from: 0.49, to: 1.865 },
    doors: [{ hinge: -0.478, region: [-0.482, 0.49, 0.482, 1.865] }],
    shelves: [],
    bay: [0.6, 1.7],
  },
  "cabin.workbench": {
    ...{ w: 1, top: 1.68, front: 0.27, back: -0.31 },
    ...{ opens: "drawer", region: [-0.488, 0.615, -0.03, 0.805] },
  },
  "cargo.standard.medium": {
    ...{ w: 0.52, top: 0.52, front: 0.26, back: -0.26 },
    ...{ opens: "lid", loose: true },
  },
  "pale-studless.kitchen.standard": {
    ...{ w: 0.72, top: 0.4, front: 0.23, back: -0.23 },
    ...{ opens: "drawer", loose: true },
  },
  "decor.tool-case": {
    ...{ w: 0.46, top: 0.17, front: 0.16, back: -0.16 },
    ...{ opens: "lid", loose: true },
  },
  // The older ones of the first Wayfarer, by their own names.
  Quarters_A_locker_lit: {
    ...{ w: 0.8, top: 1.7, front: 0.27, back: -0.27, loose: true },
    ...{ opens: "doors", behind: "case", from: 0.06, to: 1.64 },
    doors: [{ hinge: -0.385 }, { hinge: 0.385 }],
    shelves: [0.62, 1.14],
    bay: [0.62, 1.1],
  },
  Hydroponics_hydro_locker: {
    ...{ w: 0.7, top: 1.2, front: 0.27, back: -0.27, loose: true },
    ...{ opens: "doors", behind: "case", from: 0.1, to: 1.15 },
    doors: [{ hinge: 0.31 }],
    shelves: [0.6],
    bay: [0.6, 1.1],
  },
  Hall_wall_locker_door: {
    // Hangs flat on its wall: the hands are asked for well before it.
    ...{ w: 1, top: 1.7, front: 0.3, back: -0.3, loose: true },
    ...{ opens: "doors", behind: "case", from: 0.08, to: 1.6 },
    doors: [{ hinge: -0.46 }],
    shelves: [0.46, 0.84, 1.2],
    bay: [0.84, 1.18],
  },
  "fuel-tank.canister": TANK,
  "quantum-tank.canister": TANK,
};

export function createShipCupboards(
  scene: Scene,
  vessel: TransformNode,
  deck: {
    floor: number;
    doc: ShipPrefabDocumentV1;
    catalog: PrefabComponentCatalog;
  },
  hooks: PieceHooks = {},
) {
  const places: (PiecePlace & { drawnAs: string })[] = [
    ...storagesOf(
      deck.doc,
      deck.catalog,
      (design) => design in CUPBOARDS,
    ).values(),
  ].map(({ matrix, design, drawnAs, size: [w, d] = [0, 0] }) => ({
    ...{ drawnAs, parent: vessel },
    piece: w
      ? { ...CUPBOARDS[design]!, w, front: d / 2, back: -d / 2 }
      : (CUPBOARDS[drawnAs] ?? CUPBOARDS[design]!),
    place: matrix.multiply(Matrix.Translation(0, deck.floor, 0)),
  }));
  let shown = false;
  const sourcesOf = (drawnAs: string) => {
    const sources: PieceSource[] = [];
    for (const mesh of vessel.getChildMeshes(false)) {
      if (!(mesh instanceof Mesh) || !mesh.isEnabled()) continue;
      const ranges = (
        (mesh.metadata?.authoredStudy?.placementRanges ??
          []) as readonly (IndexRange & { object: string })[]
      ).filter(({ object }) => object === drawnAs);
      if (ranges.length && wholeIndices(mesh)) sources.push({ mesh, ranges });
    }
    return sources;
  };
  const offered = offerPieces(
    scene,
    () => (shown ? places : []),
    (one, at, from, finish) =>
      openPiece(
        { ...one, sources: sourcesOf(one.drawnAs), at, from },
        finish,
        hooks,
      ),
  );
  return {
    update(visible: boolean) {
      if (shown && !visible) offered.shut();
      shown = visible;
    },
    dispose: offered.dispose,
  };
}
