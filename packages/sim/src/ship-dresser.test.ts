import { expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { compileAuthoredTemplatePlan } from "./authored-template-plan";
import { dressShip } from "./ship-dresser";
import { exteriorOnlyDress } from "./ship-exterior";

function deepFreeze<T>(value: T): T {
  if (!value || typeof value !== "object" || Object.isFrozen(value))
    return value;
  Object.freeze(value);
  for (const child of Object.values(value as Record<string, unknown>)) {
    deepFreeze(child);
  }
  return value;
}

it("caches dressShip safely when results are deep-frozen and invalidates on doc changes", () => {
  const base = structuredClone(prefabById("fed.l.bastion-plan")!);
  const catalog = defaultPrefabComponentCatalog();
  const first = deepFreeze(dressShip(base, { catalog }));
  const second = dressShip(base, { catalog });
  expect(second).toBe(first);

  // Downstream consumers must not mutate the cached DressedShip.
  const exterior = exteriorOnlyDress(first);
  expect(exterior.kit.length).toBeGreaterThan(0);
  const compiled = compileAuthoredTemplatePlan(base, { catalog });
  expect(compiled.instances.length).toBeGreaterThan(0);

  // Modifying the document produces a fresh DressedShip instead of returning stale data.
  const changed = structuredClone(base);
  changed.theme = changed.theme === "federation" ? "industrial" : "federation";
  const third = dressShip(changed, { catalog });
  expect(third).not.toBe(first);
});
