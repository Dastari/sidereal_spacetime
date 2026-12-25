import { expect, test } from "vitest";
import { pushOutOfCells } from "@sidereal/sim/rock-carving";
import { packCells, rockGrid } from "@sidereal/sim/rock-pieces";
import { floatFree, stepEva } from "./eva";
import { miner } from "./mining-test-field";
import { rememberingRows } from "./step-memory";
import { touchFieldRock } from "./asteroid-fields";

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
  const at = m.fly(4, 0, 40);
  expect(Math.hypot(at.x - rock.x, at.y - rock.y)).toBeCloseTo(
    rock.radius + 0.3,
    3,
  );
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
  expect(Math.hypot(out.x - rock.x, out.y - rock.y)).toBeGreaterThan(30);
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
