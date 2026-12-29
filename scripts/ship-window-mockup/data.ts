/** Prints the parts of the class L plan with their places, as the game's own code words them. */
import { prefabById } from "@sidereal/content/prefabs";
import {
  placeMount,
  volumeGeometry,
  prefabOrigin,
} from "@sidereal/content/ship-prefab";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { shipParts } from "../../apps/client/src/part-places";
const doc = prefabById("fed.l.bastion-plan")!;
const cat = defaultPrefabComponentCatalog();
const parts = shipParts(doc, cat.revision);
const vols = doc.volumes.map(volumeGeometry);
console.log(
  "origin",
  prefabOrigin(doc),
  "mounts",
  doc.mounts.length,
  cat.revision,
);
for (const m of doc.mounts) {
  const r = placeMount(m, cat.get(m.component), vols, doc);
  const p = parts.get("mount:" + m.id)!;
  console.log(
    [
      m.id,
      m.component,
      m.attach,
      JSON.stringify(r.rect.map((v) => +v.toFixed(2))),
      p.name,
      p.place,
    ].join(" | "),
  );
}
import { writeFileSync } from "node:fs";
if (process.argv[2])
  writeFileSync(
    process.argv[2],
    JSON.stringify(
      Object.fromEntries(
        doc.mounts.map((m) => [
          m.id,
          {
            rect: placeMount(m, cat.get(m.component), vols, doc).rect,
            component: m.component,
            attach: m.attach,
            name: parts.get("mount:" + m.id)!.name,
            place: parts.get("mount:" + m.id)!.place,
          },
        ]),
      ),
    ),
  );
