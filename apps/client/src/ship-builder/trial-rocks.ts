import type { MiningSceneState, SpaceBodyState } from "@sidereal/render";
import { targetsAt, type DraftFrame } from "@sidereal/sim/draft-flight";
import { bite, packCells, rockGrid } from "@sidereal/sim/rock-pieces";

/** Only the picture is carved. The server has already resolved every hit.
 * Leave a cut in view long enough for the gun flash and the existing rock breakup. */
export function practiceRocks() {
  const cuts = targetsAt(0).map(({ radius }, i) => {
    const grid = rockGrid(31 + i, radius);
    return {
      grid,
      health: 100,
      cellsLeft: packCells(grid.solid),
      gone: Infinity,
    };
  });
  let bodies: SpaceBodyState[] = [],
    mining: MiningSceneState = { beams: [], rocks: [] };
  return {
    receive(f: DraftFrame) {
      bodies = [];
      const rocks = [];
      for (const [i, t] of targetsAt(f.elapsed).entries()) {
        const cut = cuts[i]!,
          hp = f.health[i]!;
        if (hp !== cut.health) {
          const cells = cut.grid.solid.slice();
          if (hp < 100)
            bite(
              cells,
              cut.grid.n,
              { x: 0, y: -2 },
              { x: 0, y: 0 },
              Math.ceil(((100 - hp) * cells.length) / 400),
            );
          cut.cellsLeft = packCells(cells);
          cut.health = hp;
          cut.gone = hp ? Infinity : f.elapsed + 0.35;
        }
        if (f.elapsed >= cut.gone) continue;
        bodies.push({
          ...t,
          kind: "asteroid",
          appearance: "rock",
          height: 0,
          heading: 0,
          vy: 0,
          omega: 0,
          seed: 31 + i,
        });
        rocks.push({
          id: t.id,
          left: Math.max(1, hp),
          total: 100,
          form: {
            rockRadius: t.radius,
            cellsLeft: cut.cellsLeft,
            frameX: t.x,
            frameY: t.y,
            fromX: t.x,
            fromY: t.y,
          },
        });
      }
      mining = { beams: [], rocks };
    },
    picture: () => ({ bodies, mining }),
  };
}
