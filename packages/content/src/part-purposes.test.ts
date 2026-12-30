import { TECHNOLOGIES, technologyPartId, tractorCapacity } from "./technology";
import { shipPart } from "./ship-part-items";
import { expect, test } from "vitest";
import { PART_GROUPS, partPurpose, tractorFacts } from "./part-purposes";
import {
  buildShipComponentCatalog,
  SHIP_COMPONENT_CATALOG_REVISIONS,
} from "./ship-components-source";
import { mountTraceRange } from "@sidereal/sim/ship-defense";
import { every } from "./test-every";

test("every part of every catalogue has a group and a sentence, and every group has parts", () => {
  const groups = new Set<string>(PART_GROUPS.map((g) => g.id)),
    used = new Set<string>();
  every(
    SHIP_COMPONENT_CATALOG_REVISIONS.flatMap((revision) =>
      buildShipComponentCatalog(revision).components.map(
        (def) => [`${def.id}@${revision}`, def] as const,
      ),
    ),
    (_name, def) => {
      const purpose = partPurpose(def, mountTraceRange)!;
      expect(groups).toContain(purpose.group);
      // One or two short sentences with real numbers in them.
      expect(purpose.does).toMatch(/^[A-Z].{8,110}\.$/);
      expect(purpose.does).not.toMatch(/undefined|NaN/);
      used.add(purpose.group);
    },
  );
  expect(used).toEqual(groups);
});

test("every crated tractor reports the capacity of the corresponding fitting", () => {
  for (const technology of TECHNOLOGIES) {
    for (const [size, base, width] of [
      ["sm", 1, 0],
      ["md", 2, 60],
      ["lg", 3, 90],
    ] as const) {
      const id = technologyPartId(`tractor-projector.${size}`, technology);
      const part = shipPart(`part.${id}`)!;
      const maximum = technology < 3 ? base : base * 2;
      const arcDeg = technology < 3 ? 0 : width;
      const independent = arcDeg ? base : maximum;
      expect(tractorCapacity(part)).toEqual({ independent, maximum, arcDeg });
      expect(tractorFacts(part)).toEqual([
        ["Independent pulls", String(independent)],
        ...(arcDeg
          ? [["Grouped pulls", `Up to ${maximum} in ${arcDeg}°`]]
          : []),
      ]);
      expect(partPurpose(part, mountTraceRange)?.does.includes("°")).toBe(
        !!arcDeg,
      );
    }
  }
});
