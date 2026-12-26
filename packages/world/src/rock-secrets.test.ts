import { withEconomyFactors } from "@sidereal/content/economy-factors";
import type { AsteroidField } from "@sidereal/content/system-map";
import { CARVING } from "@sidereal/sim/rock-carving";
import { rockGrid } from "@sidereal/sim/rock-pieces";
import { unpackOre, unpackSkin } from "@sidereal/sim/rock-sight";
import { expect, test } from "vitest";
import {
  nearbyProceduralFieldRocks,
  nearbyProceduralFieldRockVeins,
  nearbyRockForms,
  resolveProceduralFieldRock,
} from "./asteroid-fields";
import { miner } from "./mining-test-field";
import { oreIn } from "./rock-secrets";

const slow = 90_000,
  finds: AsteroidField["finds"] = [
    { kind: "loot-crate", chancePct: 100, rarity: "rare" },
  ];
const outside = () => false;

test(
  "one is told the first ore of a rock in sight, the rest only by a scanner, and finds only from close by",
  () => {
    const { db, systemId, rock } = miner({ finds }),
      from = (gapM: number, scannerM = 0) =>
        nearbyProceduralFieldRockVeins(
          db,
          systemId,
          { x: rock.x - rock.radius - gapM, y: rock.y },
          outside,
          scannerM,
        ).find(({ rockId }) => rockId === rock.id)!;
    expect(rock.veins).toHaveLength(2);
    expect(rock.find?.kind).toBe("loot-crate");
    expect(from(200)).toMatchObject({
      ...{ known: false, selectedUnits: 0, remainingUnits: 0, totalUnits: 0 },
      ...{ primaryMaterialId: rock.veins[0]!.materialId, hasFind: false },
    });
    expect(from(200).veinAppearance).not.toBe("none");
    const units = rock.veins.reduce((sum, vein) => sum + vein.totalUnits, 0);
    expect(from(200, 250)).toMatchObject({
      ...{ known: true, totalUnits: units, hasFind: false, findKind: "" },
    });
    expect(from(5)).toMatchObject({ hasFind: true, findKind: "loot-crate" });
    // Same map and secret. Swapping and restoring the settings must invalidate the compiled field.
    withEconomyFactors({ "setting:field-rarity:rare": { price: 0 } }, () => {
      expect(from(5).hasFind).toBe(false);
    });
    expect(from(5).hasFind).toBe(true);
    // A server that has no secret yet says that it knows of nothing.
    db.lastingSecretRow.id.delete(0);
    expect(from(5, 250)).toMatchObject({
      ...{ remainingUnits: 0, hasFind: false, primaryMaterialId: "" },
    });
  },
  slow,
);

test(
  "a massive rock shows its skin, and of what is inside only what was cut free",
  () => {
    const { db, systemId, rock, goTo, mine, cut } = miner({
        ...{ minRadius: 50, maxRadius: 60, density: 4, depth: 1 },
      }),
      form = () =>
        nearbyRockForms(
          ...([db, systemId, { x: rock.x, y: rock.y }, outside] as const),
        ).find(({ rockId }) => rockId === rock.id)!,
      { n, solid } = rockGrid(rock.seed, rock.radius),
      truth = () =>
        oreIn(
          db,
          resolveProceduralFieldRock(db, systemId, rock.id)!,
          rock.radius,
        ).vein;
    expect(rock.radius).toBeGreaterThan(CARVING.minRadiusM);
    expect(form().minerals.split(",")).toHaveLength(1);
    expect(new Set(unpackOre(form().ore, n))).toEqual(new Set([-2]));
    expect(unpackSkin(form().skin)).toContain(1);
    goTo(rock);
    mine(rock.id);
    for (let i = 0; i < 12; i++) cut();
    const told = unpackOre(form().ore, n),
      known = [...told.keys()].filter((k) => told[k] !== -2);
    expect(known.length).toBeGreaterThan(3);
    // Twelve cells and those round them, of many hundreds.
    expect(known.length).toBeLessThan(0.2 * solid.reduce((a, b) => a + b, 0));
    for (const k of known) expect(told[k]).toBe(truth()[k]);
  },
  slow,
);

test(
  "nothing public changes with the secret of the server, but every rock has other ore",
  () => {
    const { db, systemId, rock } = miner(),
      seen = () =>
        JSON.stringify(
          nearbyProceduralFieldRocks(
            ...([db, systemId, { x: rock.x, y: rock.y }, outside] as const),
          ).map(({ id, x, y, height, radius, seed }) => [
            ...[id, x, y],
            ...[height, radius, seed],
          ]),
        ),
      ore = () => resolveProceduralFieldRock(db, systemId, rock.id)!.rock.veins,
      [rocks, veins] = [seen(), ore()];
    db.lastingSecretRow.id.update({
      ...{ id: 0, value: "a7".repeat(32), sinceMicros: 0n },
    });
    expect(seen()).toBe(rocks);
    expect(ore()).not.toEqual(veins);
  },
  slow,
);
