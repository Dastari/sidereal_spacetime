/**
 * A fingerprint of what each model of the armoury was made from: the files, by
 * their contents, and the colours. bake.ts writes it into goods.glb, and the
 * armoury's test compares it, so that a changed item cannot go out with its old
 * model on the rack.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CREW_STUDY } from "@sidereal/content/crew-study";
import { crewWardrobeItem } from "@sidereal/content/crew-wardrobe";
import { armouryLooks, type ArmouryLook } from "@sidereal/content/gear-sets";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { DRONES } from "@sidereal/sim/drones";
import { groundItemMeshUrl } from "../../../packages/render/src/ground-items";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const sha = (data: string | Uint8Array) =>
  createHash("sha256").update(data).digest("hex");
/** Contents of a file; a file that Git LFS has not fetched says its own. */
function contents(url: string) {
  const path = decodeURIComponent(url.split("?")[0]!).replace(
      /^\/assets\//,
      "assets/runtime/",
    ),
    data = readFileSync(resolve(ROOT, path)),
    pointer =
      data.length < 200 && /oid sha256:([0-9a-f]{64})/.exec(data.toString());
  return pointer ? pointer[1]! : sha(data);
}
function source(id: string) {
  const d = inventoryDefinition(id)!,
    part =
      CREW_STUDY.parts[
        (d.wardrobeId && crewWardrobeItem(d.wardrobeId)?.study?.id) || ""
      ],
    held =
      d.crewItemId &&
      CREW_STUDY.items[
        `item.${d.crewItemId === "medkit" ? "med_kit" : d.crewItemId.replace(/-/g, "_")}`
      ];
  // The index of the crew's parts names each file with its contents.
  const known = part || held;
  if (known) return [known.files, known.palette];
  const url = groundItemMeshUrl(d);
  return url ? contents(url) : "none";
}
const short = (value: unknown) => sha(JSON.stringify(value)).slice(0, 12);

export const lookSource = (look: ArmouryLook) =>
  // Of a gun or a tool only the first item is shown; a figure wears them all.
  short(
    (look.as === "figure"
      ? look.entries[0]!.items
      : look.entries[0]!.items.slice(0, 1)
    ).map(source),
  );
/** Every model there should be, and what it is made from today. */
export const armourySources = (): Record<string, string> =>
  Object.fromEntries([
    ...armouryLooks().map((look) => [look.id, lookSource(look)]),
    ...Object.keys(DRONES).map((type) => [
      `drone:${type}`,
      short(contents(`/assets/station/drones-r001/${type}.glb`)),
    ]),
  ]);
