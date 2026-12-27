import { qualityOf } from "../quality-presets";
/**
 * Rocks deep down in the fog of an area, far below the ships. They are only a picture: nothing flies there,
 * nothing can be aimed at. Everybody sees the same ones, because they come from the place alone.
 */
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { rockHash } from "@sidereal/sim/rock-shape";
import type { RockField } from "../mining/look/field";
import { answersPing } from "../sensor-ping/answers";

const CELL_M = 105,
  /** Cells to each side of the ship. */
  REACH = 3,
  /** Metres under the plane of the ships, for the highest and the lowest. */
  HIGH_M = 46,
  LOW_M = 104,
  GROW_S = 2.5,
  /** Behind so much fog they need no small shapes. */
  DEEP_PX = 45;
export interface DeepRock {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly depth: number;
  readonly radius: number;
  readonly seed: number;
}
/** The rock of a cell, or none. `share` 0 to 1 is how many cells have one. */
export function deepRockIn(
  i: number,
  j: number,
  share: number,
): DeepRock | undefined {
  const of = (salt: number) => rockHash(salt * 7919 + 17, i, j);
  if (of(1) >= share) return undefined;
  const radius = 8 + 26 * of(2) ** 2;
  return {
    key: `${i}:${j}`,
    x: (i + 0.15 + 0.7 * of(3)) * CELL_M,
    y: (j + 0.15 + 0.7 * of(4)) * CELL_M,
    // Its top stays well under every hull.
    depth: HIGH_M + radius + (LOW_M - HIGH_M) * of(5) * 0.6,
    ...{ radius, seed: Math.floor(of(6) * 1e6) },
  };
}
export function createDeepRocks(root: TransformNode, make: RockField) {
  const here = new Map<
    string,
    { node: TransformNode; rock: DeepRock; age: number }
  >();
  return {
    get size() {
      return here.size;
    },
    /** `share` 0: none are there. At most one is made in a picture. */
    update(x: number, y: number, share: number, dt: number) {
      const reach = Math.floor(REACH * qualityOf(root.getScene()).scenery);
      const ci = Math.floor(x / CELL_M),
        cj = Math.floor(y / CELL_M),
        want = new Map<string, DeepRock>();
      if (share > 0.02)
        for (let i = ci - reach; i <= ci + reach; i++)
          for (let j = cj - reach; j <= cj + reach; j++) {
            const rock = deepRockIn(i, j, share);
            if (rock) want.set(rock.key, rock);
          }
      for (const [key, { node }] of here)
        if (!want.has(key)) {
          node.dispose();
          here.delete(key);
        }
      let made = false;
      for (const rock of want.values()) {
        let there = here.get(rock.key);
        if (!there) {
          if (made) continue;
          made = true;
          const { node, detail } = make({ id: `deep-${rock.key}`, ...rock });
          detail(DEEP_PX);
          answersPing(node, "deep");
          node.parent = root;
          node.rotation.set(rock.seed % 7, rock.seed % 5, rock.seed % 3);
          here.set(rock.key, (there = { node, rock, age: 0 }));
        }
        there.age += dt;
        const grown = Math.min(1, there.age / GROW_S);
        there.node.scaling.setAll(
          rock.radius * Math.max(0.01, grown * (2 - grown)),
        );
        there.node.position.set(rock.x - x, -rock.depth, y - rock.y);
      }
    },
    dispose() {
      for (const { node } of here.values()) node.dispose();
      here.clear();
    },
  };
}
