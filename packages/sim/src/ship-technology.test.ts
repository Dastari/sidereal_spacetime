import { expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { SHIP_TECHNOLOGY_CATALOG_REVISION } from "@sidereal/content/ship-components-source";
import { prefabComponentCatalogAt } from "@sidereal/content/ship-prefab-catalog";
import { technologyPartId } from "@sidereal/content/technology";
import { catalogAfterBuild } from "./prefab-catalog";
import { compilePrefabShipSystems } from "./prefab-ship-systems";
import { powerDevices } from "./ship-power";

const wren = prefabById("fed.s.wren-plan")!,
  catalog = prefabComponentCatalogAt(SHIP_TECHNOLOGY_CATALOG_REVISION);
/** The Wren with its reactor in another technology. */
const withReactor = (technology: 1 | 3) => ({
  ...wren,
  mounts: wren.mounts.map((m) =>
    m.component.startsWith("reactor.")
      ? { ...m, component: technologyPartId(m.component, technology) }
      : m,
  ),
});

it("runs a ship with a better reactor in the place of the old one", () => {
  const [plain, better] = ([1, 3] as const).map((t) => {
    const { input, report } = compilePrefabShipSystems(
      withReactor(t),
      catalog.revision,
      [],
    );
    return {
      errors: report.issues.filter((i) => i.severity === "error"),
      made: powerDevices(input).reduce((sum, d) => sum + d.generationW, 0),
    };
  });
  expect(better!.errors).toEqual(plain!.errors);
  expect(better!.made).toBeCloseTo(plain!.made * 2);
});

it("keeps a ship on its own list of parts until a better one goes in", () => {
  const pin = "ship-components-v1@4";
  expect(catalogAfterBuild(pin, wren).revision).toBe(pin);
  expect(catalogAfterBuild(pin, withReactor(3)).revision).not.toBe(pin);
});
