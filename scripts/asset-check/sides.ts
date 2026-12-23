/**
 *   npx tsx scripts/asset-check/sides.ts OUT.json [KNOWN.json]
 * What is open, off its pivot or has a port in the wrong place, for every model.
 */
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { check, modelsToCheck } from "./models";

const { models, missing } = modelsToCheck(
  resolve(dirname(fileURLToPath(import.meta.url)), "../.."),
);
const found = models.map(check).filter((f) => !!f);
writeFileSync(process.argv[2]!, JSON.stringify(found));
if (process.argv[3])
  writeFileSync(
    process.argv[3],
    JSON.stringify(
      Object.fromEntries(
        found
          .filter((f) => f.kind !== "worn")
          .map(
            (f) =>
              [
                f.id,
                [
                  ...f.open.map(([side]) => side),
                  ...(f.pivot ? ["pivot"] : []),
                  ...(f.ports ? ["ports"] : []),
                ],
              ] as const,
          )
          .filter(([, list]) => list.length),
      ),
      null,
      2,
    ) + "\n",
  );
if (missing.length)
  console.warn("not there:", missing.length, missing.slice(0, 5));
const kinds: Record<string, Record<string, number>> = {};
for (const f of found) {
  const k = (kinds[f.kind] ??= {
    models: 0,
    "open side": 0,
    "open below only": 0,
    pivot: 0,
    ports: 0,
  });
  k.models!++;
  if (f.open.some(([side]) => !side.includes("underside"))) k["open side"]!++;
  else if (f.open.length) k["open below only"]!++;
  if (f.pivot) k.pivot!++;
  if (f.ports) k.ports!++;
}
console.table(kinds);
