import { expect, it } from "vitest";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabById } from "@sidereal/content/prefabs";
import { compileAuthoredTemplatePlan } from "@sidereal/sim/authored-template-plan";
import { applyOrbitalBelt } from "./orbital-belt";
import { applyOrbitalRoof } from "./orbital-roof";
import manifest from "./orbital-kit.json";
const pieces = new Map(manifest.pieces.map((p) => [p.id, p]));
const catalog = defaultPrefabComponentCatalog();
function panels(id: string, covered = false) {
  const doc = prefabById(id)!;
  const plan = compileAuthoredTemplatePlan(doc, { catalog });
  const doors = structuredClone(plan.interiors[0].doors);
  applyOrbitalBelt(doc, plan, pieces);
  applyOrbitalRoof(doc, plan, pieces, covered);
  expect(plan.interiors[0].doors).toEqual(doors);
  return plan.instances
    .filter((r) => /\.(salvage|blower|breaker|bypass)$/.test(r.piece))
    .map((r) => r.piece);
}
it("uses sealed salvage sockets only on unattached Riftjack surfaces", () => {
  const parts = panels("rj.m.marauder");
  expect(new Set(parts)).toEqual(
    new Set(["belt.breaker", "belt.bypass", "dorsal.salvage", "dorsal.blower"]),
  );
  expect(panels("fed.m.crest")).toEqual([]);
  expect(
    panels("rj.m.marauder", true).every((id) => id.startsWith("belt.")),
  ).toBe(true);
});
