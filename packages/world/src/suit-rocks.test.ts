import { expect, test } from "vitest";
import { pushOutOfCells, solidParts } from "@sidereal/sim/rock-carving";
import { packCells, rockGrid } from "@sidereal/sim/rock-pieces";
import { floatFree, stepEva } from "./eva";
import { miner } from "./mining-test-field";
import { rememberingRows } from "./step-memory";
import { solidCells, touchFieldRock } from "./asteroid-fields";

/** Somebody in a suit in space beside no ship. */
function floater(rocks?: Parameters<typeof miner>[0]) {
  const m = miner(rocks),
    { db, harness, auth, systemId, shipId } = m,
    actor = [...db.character.iter()].find((c) => c.shipId === shipId)!,
    { deckId } = [...db.constructionLocation.iter()].find(
      (row) => row.characterId === actor.id,
    )!,
    body = () => db.evaBody.characterId.find(actor.id)!;
  harness.withReducerTx(auth, (ctx) =>
    floatFree(ctx, actor, {
      ...{ systemId, x: m.rock.x - 200, y: m.rock.y, vx: 0, vy: 0 },
      ...{ heading: 0, shipId, deckId },
    }),
  );
  return {
    ...m,
    body,
    /** The row of somebody who was never hurt does not exist. */
    hurt: () =>
      (db.characterVitals.characterId.find(actor.id)?.lastDamageMicros ?? 0n) >
      0n,
    put: (x: number, y: number) =>
      db.evaBody.characterId.update({ ...body(), x, y, vx: 0, vy: 0 }),
    /** Flies on with this speed. */
    fly(vx: number, vy: number, steps: number) {
      for (let i = 0; i < steps; i++) {
        db.evaBody.characterId.update({
          ...body(),
          vx,
          vy,
          refVx: vx,
          refVy: vy,
          refShipId: "",
        });
        m.world.advanceMicros(50_000n);
        harness.withReducerTx(m.world.operatorAuth, (ctx) =>
          rememberingRows(ctx.db, () => stepEva(ctx)),
        );
      }
      return body();
    },
  };
}

test("a rock stops people in suits, and beside it they are at rest", () => {
  const m = floater(),
    { rock } = m;
  m.put(rock.x - rock.radius - 3, rock.y);
  const at = m.fly(4, 0, 60),
    { left, grid } = solidCells(m.db, rock),
    inRock = (reach: number) =>
      solidParts(left, grid.n, rock.radius, {
        ...{ minX: at.x - rock.x - reach, maxX: at.x - rock.x + reach },
        ...{ minY: at.y - rock.y - reach, maxY: at.y - rock.y + reach },
      }).length > 0;
  // At the stone itself, not at a circle round it.
  expect(inRock(0.32)).toBe(true);
  expect(inRock(0.2)).toBe(false);
  expect(at.vx).toBeLessThan(0.5);
  expect(at.refShipId).toBe(rock.id);
  // Along it there is no resistance: they slide round it.
  expect(m.fly(4, 4, 40).y).toBeGreaterThan(rock.y + 3);
});

test("the cuts of a massive rock are open to people, and nobody is hurt who is found inside it", () => {
  const m = floater({
      ...{ minRadius: 45, maxRadius: 45, density: 5, depth: 300, height: -8 },
    }),
    { rock, systemId } = m,
    { n, solid } = rockGrid(rock.seed, rock.radius),
    left = solid.slice(),
    row = Math.floor(n / 2),
    y = rock.y + (((row + 0.5) * 2) / n - 1) * rock.radius;
  m.put(rock.x - 60, y);
  expect(m.fly(5, 0, 160).x).toBeLessThan(rock.x - 25);
  m.put(rock.x + 1, y);
  const out = m.fly(10, 0, 1);
  expect(
    pushOutOfCells(
      solid,
      n,
      rock.radius,
      { x: out.x - rock.x, y: out.y - rock.y },
      0.29,
    ),
  ).toBeUndefined();
  expect(m.hurt()).toBe(false);
  // A way one cell wide through the middle.
  for (let x = 0; x < n; x++) left[row * n + x] = 0;
  m.harness.withReducerTx(m.auth, (ctx) =>
    touchFieldRock(ctx.db, systemId, rock, { cellsLeft: packCells(left) }, 1n),
  );
  m.put(rock.x - 60, y);
  m.fly(5, 0, 160);
  // Pressed against its side wall, too.
  const wall = m.fly(5, 1, 80);
  expect(wall.x).toBeGreaterThan(rock.x - 5);
  expect(Math.abs(wall.y - y)).toBeLessThan(rock.radius / n);
  expect(m.fly(5, 0, 160).x).toBeGreaterThan(rock.x + 35);
  // Who flies into one that fast is hurt, as at a hull.
  m.put(rock.x - 60, y + 5);
  m.fly(10, 0, 80);
  expect(m.hurt()).toBe(true);
});

test("the wall of a cut is where its cells end", () => {
  // Three by three cells of 2 m; the right column is stone.
  const left = Uint8Array.from([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    push = (x: number, y: number) => pushOutOfCells(left, 3, 3, { x, y }, 0.3);
  expect(push(0.5, 0)).toBeUndefined();
  expect(push(0.9, 0.2)).toEqual({ x: 0.7, y: 0.2 });
  expect(push(1.2, 0.2)!.x).toBeCloseTo(0.7);
  expect(push(2.9, 0.2)!.x).toBeCloseTo(3.3);
});

test("a person comes free of cells that are smaller than they are", () => {
  const { n, solid } = rockGrid(5, 3);
  for (let i = 0; i < 400; i++) {
    const at = {
        x: 6 * ((i * 0.618) % 1) - 3,
        y: 6 * ((i * 0.7549) % 1) - 3,
      },
      to = pushOutOfCells(solid, n, 3, at, 0.3) ?? at;
    expect(pushOutOfCells(solid, n, 3, to, 0.28)).toBeUndefined();
  }
});
