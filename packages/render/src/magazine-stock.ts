import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import {
  ammoStoreMount,
  BOX_LEVELS,
  readAmmoLook,
} from "@sidereal/sim/ship-ammo-store";
import type { RackSlotLook } from "./station-armoury/goods";

/** The joint of the rounds in the models of scripts/art_library/ship_magazines.py. */
export const STOCK_JOINT = "stock";

/** How the rounds of a magazine stand, as its generator draws them: how many side by side, one
 * behind the other, and how far apart. Torpedoes lie, one step above the other. */
const STANDS: Readonly<
  Record<string, { across: number; deep: number; wide: number; far: number }>
> = {
  "magazine.ballistic.sm": { across: 4, deep: 3, wide: 0.1445, far: 0.1845 },
  "magazine.ballistic.md": { across: 8, deep: 3, wide: 0.18475, far: 0.1745 },
  "magazine.ballistic.lg": { across: 6, deep: 5, wide: 0.24633, far: 0.29575 },
  "magazine.missile.md": { across: 4, deep: 1, wide: 0.3695, far: 1 },
  "magazine.missile.lg": { across: 6, deep: 3, wide: 0.413, far: 0.487 },
  "magazine.torpedo.lg": { across: 1, deep: 3, wide: 10, far: 0.485 },
};

/** The share of a magazine that is full, by what lies in its places. */
export function stockShare(look: string) {
  const places = readAmmoLook(look);
  return places.length
    ? places.reduce((sum, place) => sum + (place?.level ?? 0), 0) /
        (places.length * BOX_LEVELS)
    : 0;
}

type Stock = {
  mesh: Mesh;
  /** The corners of each round, the one that goes last first. */
  rounds: number[][];
  shown: number;
};
const stocks = new WeakMap<Mesh, Stock>();
function stockOf(mesh: Mesh): Stock | undefined {
  const before = stocks.get(mesh);
  if (before) return before;
  const { orbitalPiece, orbitalFrame } = mesh.metadata,
    stand = STANDS[String(orbitalPiece).replace(/^module\./, "")],
    points = mesh.getVerticesData("position"),
    indices = mesh.getIndices();
  if (!stand || !points || !indices) return undefined;
  const { across, deep, wide, far } = stand,
    rounds: number[][] = Array.from({ length: across * deep }, () => []),
    home = Matrix.Invert(orbitalFrame as Matrix),
    middle = new Vector3(),
    nearest = (n: number, step: number, count: number) =>
      Math.max(0, Math.min(count - 1, Math.round(n / step + (count - 1) / 2)));
  for (let i = 0; i < indices.length; i += 3) {
    const corners = [indices[i]!, indices[i + 1]!, indices[i + 2]!],
      mean = (axis: number) =>
        corners.reduce((sum, c) => sum + points[c * 3 + axis]!, 0) / 3;
    Vector3.TransformCoordinatesFromFloatsToRef(
      ...[mean(0), mean(1), mean(2), home, middle],
    );
    // The front goes first.
    const row = deep - 1 - nearest(middle.z, far, deep);
    rounds[row * across + nearest(middle.x, wide, across)]!.push(...corners);
  }
  const stock = { mesh, rounds, shown: rounds.length };
  stocks.set(mesh, stock);
  return stock;
}

/** Shows in the magazines of a ship as many rounds as there are in them. */
export function createMagazineStock() {
  const known = new Map<string, Stock[]>(),
    looks = new Map<string, string>();
  let source: unknown;
  return {
    /** `view` stands for the ship that `meshes` gives. Magazines out of sight have no row and stay as
     * they were. Says whether one looks different now. */
    update(
      view: unknown,
      meshes: () => readonly AbstractMesh[],
      rows: readonly RackSlotLook[] = [],
    ): boolean {
      if (source !== view) {
        source = view;
        known.clear();
        looks.clear();
        for (const mesh of view ? meshes() : []) {
          if (mesh.metadata?.orbitalJoint !== STOCK_JOINT) continue;
          const mount: string =
              mesh.metadata.authoredStudy.placementRanges[0].object,
            stock = stockOf(mesh as Mesh);
          if (stock) known.set(mount, [...(known.get(mount) ?? []), stock]);
        }
      }
      if (!known.size) return false;
      let changed = false;
      for (const { rackId, slotId, definitionId } of rows) {
        if (slotId || looks.get(rackId) === definitionId) continue;
        looks.set(rackId, definitionId);
        const mount = ammoStoreMount(rackId),
          share = stockShare(definitionId);
        for (const stock of known.get(`mount:${mount}`) ?? []) {
          // One round is left in sight as long as there is one.
          const n = Math.ceil(stock.rounds.length * share - 1e-6);
          if (n === stock.shown) continue;
          stock.shown = n;
          changed = true;
          const indices = stock.rounds.slice(0, n).flat();
          stock.mesh.setIndices(indices.length ? indices : [0, 0, 0]);
        }
      }
      return changed;
    },
  };
}
