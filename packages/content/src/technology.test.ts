import { economySettings, withEconomyFactors } from "./economy-factors";
import { expect, it } from "vitest";
import { validateShipComponentCatalog } from "./ship-components";
import {
  buildShipComponentCatalog,
  playerShipComponents,
  SHIP_TECHNOLOGY_CATALOG_REVISION,
} from "./ship-components-source";
import { shipPartPrice } from "./goods-prices";
import { partMaterials, repairPartMaterials } from "./ship-materials";
import {
  OPEN_TECHNOLOGY,
  technologyLimit,
  plainPartId,
  TECHNOLOGIES,
  technologyOf,
  technologyPartId,
  technologyRefusal,
} from "./technology";

const catalog = buildShipComponentCatalog(SHIP_TECHNOLOGY_CATALOG_REVISION);
const part = (id: string) => {
  const found = catalog.components.find((c) => c.id === id);
  if (!found) throw Error(id);
  return found;
};
const row = (id: string, of: (p: ReturnType<typeof part>) => number) =>
  TECHNOLOGIES.map((t) => of(part(technologyPartId(id, t))));

it("keeps the kind first and the size last in an id", () => {
  expect(technologyPartId("reactor.sm", 3)).toBe("reactor.t3.sm");
  expect(technologyPartId("armor-plate.light.t2.sm", 5)).toBe(
    "armor-plate.light.t5.sm",
  );
  expect(technologyPartId("reactor.t3.sm", 1)).toBe("reactor.sm");
  expect(technologyOf("reactor.t4.xxl")).toBe(4);
  expect(technologyOf("cargo-door.2m")).toBe(1);
  expect(plainPartId("ion-drive.salvaged.sm")).toBe("ion-drive.salvaged.sm");
});

it("adds technologies to the catalogue and changes nothing in it", () => {
  expect(validateShipComponentCatalog(catalog)).toEqual([]);
  expect(catalog.components.filter((c) => technologyOf(c.id) === 1)).toEqual(
    buildShipComponentCatalog(6).components,
  );
  for (const better of catalog.components.filter((c) => c.technology)) {
    const plain = part(plainPartId(better.id));
    expect(better.massKg).toBe(plain.massKg);
    expect(better.integrity).toEqual(plain.integrity);
    expect(better.mount).toEqual(plain.mount);
    expect(better.kind).toBe(plain.kind);
  }
});

it("gives the numbers of the page", () => {
  expect(row("reactor.sm", (p) => p.power.generationKw)).toEqual([
    250, 353.6, 500, 707.1, 1000,
  ]);
  expect(row("reactor.sm", (p) => p.fluids.fuelActiveLps * 3600)[4]).toBe(28.8);
  expect(row("ion-drive.sm", (p) => p.propulsion!.thrustKn)).toEqual([
    22, 24.35, 26.94, 29.82, 33,
  ]);
  expect(row("shield-generator.sm", (p) => p.shield!.rechargePerS)).toEqual([
    25, 35.36, 50, 70.71, 100,
  ]);
  expect(row("shield-generator.sm", (p) => p.shield!.capacityHp)[4]).toBe(1200);
  expect(row("life-support.sm", (p) => p.fluids.crewSupported)).toEqual([
    4, 5, 8, 11, 16,
  ]);
  expect(row("reactor.sm", shipPartPrice)).toEqual([
    9000, 18000, 36000, 72000, 144000,
  ]);
});

it("lets a reactor feed as many guns in every technology", () => {
  for (const id of ["autocannon.md", "laser-cannon.sm", "railgun.lg"]) {
    const guns = TECHNOLOGIES.map(
      (t) =>
        part(technologyPartId("reactor.md", t)).power.generationKw /
        part(technologyPartId(id, t)).power.activeKw,
    );
    for (const n of guns) expect(n).toBeCloseTo(guns[0]!, 1);
  }
});

it("makes a better part of better material that weighs the same", () => {
  const weight = (bill: Record<string, number>) =>
    Object.values(bill).reduce((sum, n) => sum + n, 0);
  for (const t of TECHNOLOGIES)
    for (const id of ["reactor.sm", "rcs.sm", "shield-generator.lg"]) {
      const better = part(technologyPartId(id, t)),
        bill = partMaterials(better.id, better.massKg);
      expect(weight(bill), better.id).toBe(Math.round(better.massKg));
      expect(!!bill["phase-quartz-lattice"], better.id).toBe(
        t === 3 || t === 4,
      );
    }
  // A scratch never costs a crystal.
  expect(repairPartMaterials("reactor.t4.sm", 600)).toEqual(
    partMaterials("reactor.sm", 600),
  );
});

it("asks for the level of what goes in, and engineers get a few parts early", () => {
  const ask = (
    before: string[],
    after: string[],
    level: number,
    engineeringRank = 0,
  ) => technologyRefusal({ before, after }, { level, engineeringRank }, 5);
  const [old, better] = ["reactor.sm", "reactor.t3.sm"];
  expect(ask([old], [old, "battery.sm"], 1)).toBeUndefined();
  expect(ask([old], [better], 20)).toBeUndefined();
  expect(ask([old], [better], 19)).toBe(
    "Technology 3 needs level 20, or engineering rank 2 for one part",
  );
  expect(ask([old], [better], 10, 2)).toBeUndefined();
  expect(ask([old, old], [better, better], 10, 3)).toContain("allows 1 part");
  expect(ask([old], [better], 9, 10)).toBe("Technology 3 needs level 20");
  // What is in the ship already may stay, and taking it out is always allowed.
  expect(ask([better, better], [better, old], 1)).toBeUndefined();
});

it("opens all five technologies but a lowered setting forbids new fittings and keeps installed parts", () => {
  expect(OPEN_TECHNOLOGY).toBe(5);
  expect(technologyLimit()).toBe(1);
  expect(playerShipComponents().some((c) => technologyOf(c.id) === 5)).toBe(
    true,
  );
  const cap = economySettings.get("setting:workshop:technology")!;
  withEconomyFactors({ [cap.id]: { price: cap.factor(5) } }, () => {
    expect(technologyLimit()).toBe(5);
  });
  withEconomyFactors({ [cap.id]: { price: cap.factor(1) } }, () => {
    expect(
      technologyRefusal(
        { before: ["reactor.t5.sm"], after: ["reactor.t5.sm"] },
        { level: 1, engineeringRank: 0 },
      ),
    ).toBeUndefined();
    expect(
      technologyRefusal(
        { before: [], after: ["reactor.t2.sm"] },
        { level: 50, engineeringRank: 10 },
      ),
    ).toBe("Nobody builds this technology yet");
  });
});

it("enlarges emitter coverage without adding shield charge, and holds more jump fuel", () => {
  for (const t of TECHNOLOGIES) {
    const emitter = part(technologyPartId("shield-emitter.sm", t)).shield!;
    expect(emitter.capacityHp).toBe(0);
    expect(emitter.rechargePerS).toBe(0);
    expect((emitter.radiusM / 8) ** 2).toBeCloseTo(1.5 ** ((t - 1) / 4), 2);
    for (const [size, litres] of [
      ["md", 140],
      ["lg", 280],
    ] as const)
      expect(
        part(technologyPartId("quantum-tank." + size, t)).fluids
          .quantumFuelCapacityL,
      ).toBe(Math.round(litres * 1.5 ** ((t - 1) / 4)));
  }
});
