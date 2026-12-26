import { expect, it } from "vitest";
import { manufacturingCatalog, type Bill } from "./manufacturing";
import {
  gradedPartOrder,
  partProduct,
  refiningPass,
  veinGrades,
  weaponLevel,
  workshopLimits,
} from "./material-grades";
import { playerShipComponents } from "./ship-components-source";
import { shipPart, shipPartItemId } from "./ship-part-items";
import { TECHNOLOGIES, technologyOf } from "./technology";

const products = manufacturingCatalog();
const reactor = products.get("component:reactor.sm")!;
const kg = (bill: Bill) => Object.values(bill).reduce((a, b) => a + b, 0);

it("can order and remove every advanced fitting as a spare of the same mass", () => {
  const limits = workshopLimits(5, { industry: 0, engineering: 0 }, 5);
  for (const { id, massKg } of playerShipComponents()) {
    if (technologyOf(id) === 1) continue;
    const product = products.get("component:" + id)!;
    expect(partProduct(product, products, limits)?.massKg, id).toBe(massKg);
    expect(shipPart(shipPartItemId(id))?.massKg, id).toBe(massKg);
  }
});

it("keeps every route closed, even for a skilled maker with the best machines", () => {
  const limits = workshopLimits(5, { industry: 10, engineering: 10 }, 1);
  expect(limits).toMatchObject({ technology: 1, grade: 1 });
  expect(refiningPass(1, 1, limits)).toBeUndefined();
  expect(gradedPartOrder(reactor, 2, 1)).toBeUndefined();
  expect(gradedPartOrder(reactor, 1)?.ordinary).toEqual(reactor.recipe!.inputs);
});

it("raises G3 weapon level twice as fast above 40 without changing the lower grades", () => {
  expect([1, 2, 3].map((grade) => weaponLevel(50, grade))).toEqual([
    30, 45, 60,
  ]);
  expect([39, 40, 41].map((level) => weaponLevel(level, 3))).toEqual([
    39, 40, 42,
  ]);
});

it("takes the selected ore out of the same vein once", () => {
  expect(veinGrades("keystone-deep", "iron-ore", 109, 1)).toEqual({
    1: 109,
    2: 0,
  });
  expect(veinGrades("keystone-deep", "iron-ore", 109, 5)).toEqual({
    1: 99,
    2: 10,
  });
  expect(veinGrades("plasma-storm-rocks", "titanium-ore", 90, 5)).toEqual({
    1: 0,
    2: 90,
  });
  expect(veinGrades("keystone-ice", "phase-quartz", 5, 5)).toEqual({
    1: 5,
    2: 0,
  });
});

it("uses the better route and quotes whole batches including slag and surplus", () => {
  const expert = workshopLimits(1, { industry: 8, engineering: 6 }, 5);
  const machine = workshopLimits(4, { industry: 0, engineering: 0 }, 5);
  expect(expert).toMatchObject({ grade: 3, technology: 4 });
  expect(machine).toMatchObject({ grade: 3, technology: 4 });
  expect(refiningPass(2, 9, expert)).toMatchObject({
    grade: 3,
    inputKg: 30,
    outputKg: 12,
    slagKg: 18,
  });
  expect(refiningPass(2, 9, machine)).toMatchObject({
    grade: 3,
    inputKg: 50,
    outputKg: 10,
    slagKg: 40,
  });
  expect(refiningPass(3, 1, expert)).toBeUndefined();
  expect(
    refiningPass(2, 1, workshopLimits(2, { industry: 6, engineering: 10 }, 5)),
  ).toBeUndefined();
});

it("doubles gross inputs without inflating the reusable core or losing the drive lattice", () => {
  for (const id of [
    "reactor.sm",
    "ion-drive.md",
    "shield-generator.sm",
    "warp-drive.lg",
    "autocannon.md",
  ]) {
    const base = products.get("component:" + id)!;
    const mass = kg(base.recipe!.inputs);
    for (const t of TECHNOLOGIES) {
      const order = gradedPartOrder(base, t, 5)!;
      const core = kg(order.ordinary) + kg(order.refined);
      expect(core).toBe(mass);
      expect(core + kg(order.blanks) + order.supportIronKg).toBe(
        mass * 2 ** (t - 1),
      );
      expect(order.grade).toBe([1, 1, 2, 2, 3][t - 1]);
    }
  }
  expect(gradedPartOrder(reactor, 5, 5)?.refined).toEqual({
    "nickel-ingot": 253,
    "titanium-sponge": 190,
    "charged-crystal": 63,
  });
  const drive = gradedPartOrder(
    products.get("component:warp-drive.lg")!,
    5,
    5,
  )!;
  expect(drive.refined["phase-quartz-lattice"]).toBeGreaterThan(0);
  expect(drive.refined["charged-crystal"]).toBeGreaterThan(0);
  expect(kg(drive.blanks)).toBe(15 * 1024);
  expect(drive.supportIronKg).toBe(90015);
});
