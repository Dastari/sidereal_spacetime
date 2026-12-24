/**
 * Cuts the list into picture sheets for asset-sheet-capture.mjs, what a player
 * sees most first.
 *   npx tsx scripts/asset-check/sheets.ts LIST.json FOLDER
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Entry } from "../prefab-render-harness/asset-sheet";
import { MACHINE } from "./folders";
import type { Row } from "./list";

const [list, folder] = process.argv.slice(2) as [string, string];
const rows = (JSON.parse(readFileSync(list, "utf8")).rows as Row[]).filter(
  (r) => r.use !== "none" && r.use !== "old",
);
mkdirSync(folder, { recursive: true });
/** How many models each file holds. */
const inFile = new Map<string, number>();
for (const { files } of rows)
  inFile.set(files[0]!, (inFile.get(files[0]!) ?? 0) + 1);
const HULL =
  /^(roof|hull|canopy|cas|bow|deco|mount|face|shell|rim|win|ext|post\.hull|dorsal|unique|engine)/;
function entry(r: Row): Entry | undefined {
  const id = r.id,
    file = r.files[0]!;
  if (id.startsWith(MACHINE))
    return { from: "station", id: id.slice(MACHINE.length), label: id };
  if (
    r.source.startsWith("station/kit") ||
    r.source.startsWith("station/furnish")
  )
    // Letters, stains and flat marks tell nothing by themselves.
    return id.startsWith("decal.") ? undefined : { from: "station", id };
  if (file.startsWith("fleet:"))
    return {
      from: "fleet",
      id: file.slice(6),
      label: id,
      role: r.kind === "Ship furniture" ? "wall" : "equipment",
      ...(id.startsWith("prop.") && { orbit: 210 }),
    };
  if (
    /^(ship-kit|template-auth|wayfarer-|ship-comp|ship-objects)/.test(
      r.source,
    ) ||
    r.kind === "Doors and lifts"
  )
    return {
      from: "ship",
      id,
      file,
      role: /floor/.test(id)
        ? "floor"
        : HULL.test(id) || r.kind === "Ship parts"
          ? "hull"
          : "wall",
      ...(inFile.get(file)! > 1 && { node: id }),
      ...(/^(prop|hull)\./.test(id) && { orbit: 210 }),
    };
  if (r.source === "freight-r001" || r.source === "airlock-r001")
    return { from: "freight", id, file };
  // Belts that people wear have the same first word.
  if (r.kind === "Machines and belts" && id.startsWith("belt."))
    return { from: "belt", id: id.slice(5) };
  if (id.startsWith("stock."))
    return { from: "glb", id, file, node: id.slice(6) };
  // The version for a distance is in the same file.
  if (r.kind === "Drones") return { from: "glb", id, file, node: ".*\\D" };
  if (
    r.kind === "Machines and belts" ||
    r.source.startsWith("crew/displays") ||
    r.source === "station/armoury-r001"
  )
    return { from: "glb", id, file };
  if (r.kind === "Guns and items" && r.item)
    return { from: "item", id: r.item, label: id.replace("item.", "") };
  if (r.source.startsWith("study:") && r.item)
    return { from: "worn", id: r.item, label: id };
  return undefined;
}
/** The kit of the shipyard has thousands of sizes: a few of each family do. */
const few = new Map<string, number>();
const picked = rows.filter((r) => {
  if (r.source !== "ship-kit/r002" || r.use === "used") return true;
  if (r.id.endsWith(".cut")) return false;
  const n = (few.get(r.family!) ?? 0) + 1;
  few.set(r.family!, n);
  return n % 60 === 1 && n < 600;
});
const order = [
  [
    "station-floor-wall",
    (r: Row) =>
      r.kind === "Station structure" &&
      /^(floor|face|leaf|bay|post|rail)/.test(r.id),
  ],
  ["station-furniture", (r: Row) => r.kind === "Station furniture"],
  [
    "ship-structure",
    (r: Row) =>
      (r.source === "fleet" && r.kind === "Ship structure") ||
      r.source === "template-authored-r001" ||
      (r.source === "ship-kit/r002" && r.use === "used"),
  ],
  ["ship-furniture", (r: Row) => r.kind === "Ship furniture"],
  [
    "ship-parts",
    (r: Row) => r.kind === "Ship parts" && !r.id.startsWith("first:"),
  ],
  [
    "items",
    (r: Row) => r.kind === "Guns and items" && !r.id.includes("unique_"),
  ],
  ["crew-first-gear", (r: Row) => r.source.startsWith("study:")],
  [
    "goods-machines",
    (r: Row) =>
      ["Containers and goods", "Machines and belts", "Drones"].includes(r.kind),
  ],
  [
    "station-outside",
    (r: Row) =>
      r.kind === "Station structure" &&
      !/^(floor|face|leaf|bay|post|rail)/.test(r.id),
  ],
  [
    "wayfarer",
    (r: Row) => r.source.startsWith("wayfarer-") && !r.id.startsWith("prop."),
  ],
  ["doors", (r: Row) => r.kind === "Doors and lifts"],
  [
    "ship-kit-more",
    (r: Row) => r.source === "ship-kit/r002" && r.use !== "used",
  ],
  ["unique-guns", (r: Row) => r.id.includes("unique_")],
] as const;
let count = 0;
for (const [i, [name, test]] of order.entries()) {
  const entries = picked
    .filter(test)
    .map(entry)
    .filter((e): e is Entry => !!e);
  const size = 40;
  for (let at = 0; at < entries.length; at += size) {
    const part = String(at / size + 1).padStart(2, "0"),
      own = `${String(i + 1).padStart(2, "0")}-${name}-${part}`;
    // A finished sheet description appears in one go: the camera may be waiting for it.
    writeFileSync(
      `${folder}/${own}.json`,
      JSON.stringify([
        {
          name: own,
          title: `${name} ${part}`,
          columns: 8,
          entries: entries.slice(at, at + size),
        },
      ]),
    );
    count += Math.min(size, entries.length - at);
  }
}
console.log(count, "models");
