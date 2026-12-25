import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { budgetFaults, fileFaults } from "./asset-check/budget";
import { modelsToCheck } from "./asset-check/models";

const HELP = `
These models cost more than the art bible allows, or stand off their pivot:
https://wiki.sidereal.dastari.net/Art/Art%20Bible
- triangles: over half as much again as the aim for its family (scripts/asset-check/budget.ts)
- materials: more than 8 in one file; pictures: models are painted, not textured
- floor, pivot: the origin of a standing model is the middle of its footprint, on the floor
Repair the model. If it has to stay as it is, put it in scripts/asset-check/known-budget.json.
`;
/** Seconds, not minutes: holes and looks are for scripts/asset-check/sides.ts and sheets.ts. */
it("adds no model over its budget or off its pivot", () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), ".."),
    known = JSON.parse(
      readFileSync(`${root}/scripts/asset-check/known-budget.json`, "utf8"),
    ) as Record<string, Record<string, number>>,
    { models } = modelsToCheck(root),
    added: string[] = [],
    files = new Set<string>();
  const compare = (id: string, faults: Record<string, number>) => {
    for (const [fault, value] of Object.entries(faults)) {
      const accepted = known[id]?.[fault];
      if (accepted === undefined || Math.abs(value) > Math.abs(accepted))
        added.push(
          `${id}: ${fault} ${value} (accepted: ${accepted ?? "none"})`,
        );
    }
  };
  for (const model of models) {
    compare(model.id, budgetFaults(model));
    const file = `${root}/assets/runtime/${model.file}`;
    if (files.has(file) || !file.endsWith(".glb") || !existsSync(file))
      continue;
    files.add(file);
    const bytes = readFileSync(file);
    if (bytes.toString("latin1", 0, 4) === "glTF")
      // A new revision of a file is still the same file.
      compare(model.file.replace(/r\d{3}/g, "r*"), fileFaults(bytes));
  }
  expect(added, HELP + added.join("\n")).toEqual([]);
}, 60_000);
