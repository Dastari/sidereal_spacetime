import { expect, test } from "vitest";
import { PART_GROUPS, partPurpose } from "./part-purposes";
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
