import { expect, test } from "vitest";
import { ROCK_SHOTS, rockHp } from "@sidereal/sim/rock-shots";
import { rockGrid, unpackCells } from "@sidereal/sim/rock-pieces";
import { readRockVeins, resolveProceduralFieldRock } from "./asteroid-fields";
import * as worldModule from "./index";
import { held, miner } from "./mining-test-field";
import { shootRock, stepRockShots } from "./rock-shots";
import { readShipArmament } from "./ship-mount-activation";

type Miner = ReturnType<typeof miner>;
const settle = (m: Miner, micros: bigint = ROCK_SHOTS.gatherMicros) => {
  m.world.advanceMicros(micros);
  let settled = 0;
  m.harness.withReducerTx(m.world.operatorAuth, (ctx) => {
    settled = stepRockShots(ctx);
  });
  return settled;
};
const shoot = (
  m: Miner,
  rock: { id: string; x: number; y: number; radius: number },
  damage: number,
  kind = "kinetic",
) =>
  m.harness.withReducerTx(m.world.operatorAuth, (ctx) =>
    shootRock(ctx, {
      ...{ shipId: m.shipId, systemId: m.systemId, rockId: rock.id },
      ...{ x: rock.x - rock.radius, y: rock.y, damage, kind },
    }),
  );
const oreIn = (m: Miner, id: string) => {
  const found = resolveProceduralFieldRock(m.db, m.systemId, id);
  return found
    ? readRockVeins(found.rock, found.state).reduce(
        (sum, v) => sum + v.remainingUnits,
        0,
      )
    : 0;
};

test("shots break a rock into pieces and those to dust, and a quarter of the ore is left", () => {
  const m = miner(),
    { rock, db } = m,
    total = oreIn(m, rock.id);
  expect(total).toBeGreaterThan(100);
  // Too little for a single unit of ore yet: it counts for the next shot, and nothing is written.
  const one = rockHp(rock.radius) / total;
  shoot(m, rock, one * 0.6);
  expect(settle(m)).toBe(1);
  expect(db.asteroidRockState.rockId.find(rock.id)).toBeFalsy();
  shoot(m, rock, one * 0.6);
  shoot(m, rock, one * 0.6, "emp");
  settle(m);
  expect(oreIn(m, rock.id)).toBe(total - 1);

  // A warhead is worth three rounds of the same damage.
  shoot(m, rock, one * 7, "explosive");
  settle(m);
  expect(total - oreIn(m, rock.id)).toBe(22);
  for (let i = 0; i < 40 && !m.pieces().length; i++) {
    shoot(m, rock, rockHp(rock.radius) / 20);
    settle(m);
  }
  expect(m.pieces().length).toBeGreaterThan(1);
  expect(db.asteroidRockState.rockId.find(rock.id)!.depleted).toBe(true);
  for (let i = 0; i < 400 && m.pieces().length; i++) {
    shoot(m, m.pieces()[0]!, 600);
    settle(m);
  }
  expect(held(m.pieces())).toBe(0);
  expect(m.afloat() / total).toBeGreaterThan(0.17);
  expect(m.afloat() / total).toBeLessThanOrEqual(0.25);
  // Nobody shoots any more: there is nothing to do, and nothing to remember.
  expect(settle(m, ROCK_SHOTS.forgetMicros * 2n)).toBe(0);
});

test("stone without ore breaks as well, and its large pieces break again, down to dust", () => {
  const m = miner({ materials: [] }),
    { rock, db } = m,
    fell: number[] = [];
  expect(rock.veins).toHaveLength(0);
  for (let i = 0; i < 40 && !m.pieces().length; i++) {
    shoot(m, rock, rockHp(rock.radius) / 20);
    settle(m);
  }
  expect(m.pieces().length).toBeGreaterThan(1);
  expect(db.asteroidRockState.rockId.find(rock.id)!.depleted).toBe(true);
  let again = 0;
  for (let i = 0; i < 900 && m.pieces().length; i++) {
    const piece = m.pieces()[0]!,
      before = m.pieces().length;
    shoot(m, piece, rockHp(piece.radius) / 20);
    settle(m);
    if (m.pieces().some(({ id }) => id === piece.id)) continue;
    if (m.pieces().length < before) fell.push(piece.radius);
    else again++;
  }
  expect(m.pieces()).toHaveLength(0);
  expect(again).toBeGreaterThan(0);
  // Only what is too small to break goes to dust in one go.
  expect(Math.max(...fell)).toBeLessThan(4);
  expect(m.afloat()).toBe(0);
});

test("a warhead leaves a crater in a massive rock, and guns fire at what they are aimed at", () => {
  const m = miner({
      ...{ minRadius: 45, maxRadius: 45, density: 5, depth: 300, height: -8 },
      materials: (["iron-ore", "water-ice"] as const).map((materialId) => ({
        materialId,
        chancePct: 100,
        richness: { small: 700, medium: 700, large: 700 },
      })),
    }),
    { rock, db, shipId } = m,
    total = oreIn(m, rock.id),
    cells = () =>
      unpackCells(
        db.asteroidRockState.rockId.find(rock.id)?.cellsLeft ?? "",
        rockGrid(rock.seed, rock.radius),
      ).reduce((sum, one) => sum + one, 0),
    whole = cells();
  shoot(m, rock, 1400, "explosive");
  settle(m);
  const hole = whole - cells();
  expect(hole).toBeGreaterThan(12);
  expect(hole).toBeLessThan(40);
  const lost = total - oreIn(m, rock.id);
  expect(m.afloat()).toBeLessThanOrEqual(lost / ROCK_SHOTS.oneIn);

  // The guns of the ship, fired by its pilot.
  m.goTo({ ...rock, radius: rock.radius - 15 });
  db.shipWorldMotion.shipId.update({
    ...db.shipWorldMotion.shipId.find(shipId)!,
    heading: -Math.PI / 2,
  });
  const { arcs, installed } = readShipArmament(m.harness, shipId)!,
    gun = arcs.find((a) => installed(a.mount)?.weapon)!,
    before = cells();
  for (let i = 0; i < 120 && cells() === before; i++) {
    m.world.stepWorldTicks(12);
    m.harness.withReducerTx(m.auth, (ctx) =>
      worldModule.fireShipMountAt(ctx, {
        ...{ shipId, mountId: gun.mount, localHeading: 0 },
        operationId: `rock-shot-${i}`,
      }),
    );
  }
  expect(cells()).toBeLessThan(before);
}, 60_000);
