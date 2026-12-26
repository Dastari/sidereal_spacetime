/**
 * Everything the game can show, one row for each model, with the file it is in,
 * its triangles and where the released game uses it.
 *
 *   npx tsx scripts/asset-check/list.ts OUT.json
 *
 * Use is followed through content and code, never guessed from a name:
 *   used      the released game shows it: on Keystone, on a released ship, in a
 *             shop, in a bag or on somebody
 *   ready     the released code can draw it (another plan, a ship from the
 *             shipyard), but nothing released shows it today
 *   old       kept for ships, plans and saves of an earlier revision
 *   none      published or kept, but nothing in the released game asks for it
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PREFAB_SHIPS,
  WATCH_SHIPS,
  FED_SENTINEL,
  SHIP_PLANS,
} from "@sidereal/content/prefabs";
import { shipWearsStructure } from "@sidereal/content/ship-structure-paint";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { deckObjectVisualUrl } from "@sidereal/content/ship-furniture";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import {
  itemModel,
  itemModelIcon,
  wornModel,
} from "@sidereal/content/item-models";
import { gunItem, gunIconUrl } from "@sidereal/content/gun-items";
import { CREW_STUDY } from "@sidereal/content/crew-study";
import { ARSENAL_PARTS } from "@sidereal/content/crew-arsenal";
import { SPACE_VISTAS } from "@sidereal/content/environment";
import { FACTION_EMBLEMS } from "@sidereal/content/faction-emblems";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { compileAuthoredTemplatePlan } from "@sidereal/sim/authored-template-plan";
import { dressShip } from "@sidereal/sim/ship-dresser";
import {
  authoredTemplateComponents,
  authoredTemplateObjectPiece,
} from "../../packages/render/src/prefab-ship/authored-template-objects";
import { familyOf } from "./families";
import { CODE_MADE } from "./code-made";
import { MACHINE, stationFolders } from "./folders";
import { replacedByStructure } from "../../packages/render/src/structure/switch";
import { CABIN_FURNITURE } from "../../packages/content/src/cabin-furniture";
import { fleetId, fleetPins } from "./fleet";
import { finishOutside, kitTriangles, stationUsage } from "./station-usage";

export interface Row {
  id: string;
  /** Broad kind, as the wiki page groups them. */
  kind: string;
  /** Finer source, for the family rules. */
  source: string;
  files: string[];
  near?: number;
  far?: number;
  use: "used" | "ready" | "old" | "none";
  where: string[];
  /** How many stand on Keystone, and in all released ships together. */
  placed?: { station?: number; ships?: number };
  /** Name in the game, when it has one. */
  name?: string;
  icon?: string;
  /** The inventory item that shows it. */
  item?: string;
  /** The group it is judged in, and what people call that group. */
  family?: string;
  title?: string;
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const runtime = join(root, "assets/runtime");
const json = (path: string) =>
  JSON.parse(readFileSync(join(root, path), "utf8"));
const files = (folder: string, ending = ".glb") =>
  existsSync(join(runtime, folder))
    ? (readdirSync(join(runtime, folder), { recursive: true }) as string[])
        .filter((f) => f.endsWith(ending))
        .map((f) => `${folder}/${f}`)
        .sort()
    : [];
/** What a build puts beside the game. */
const published = new Set(
  JSON.parse(
    execFileSync(
      "python3",
      [
        "-c",
        "import json,sys;sys.path.insert(0,'scripts');import prepare_app as p;print(json.dumps(sorted(p._collect_published_files(p.ROOT/'assets/runtime'))))",
      ],
      { cwd: root, encoding: "utf8", maxBuffer: 1e8 },
    ),
  ) as string[],
);
function glbTriangles(path: string) {
  const b = readFileSync(join(runtime, path));
  const doc = JSON.parse(
    b.subarray(20, 20 + b.readUInt32LE(12)).toString("utf8"),
  );
  let n = 0;
  for (const mesh of doc.meshes ?? [])
    for (const p of mesh.primitives)
      n += doc.accessors[p.indices ?? p.attributes.POSITION].count / 3;
  return Math.round(n);
}
const rows: Row[] = [];
const add = (row: Row) => rows.push({ ...row, ...familyOf(row) });

// ------------------------------------------------------------------ station
const station = stationUsage(root);
await finishOutside();
const code = execFileSync(
  "grep",
  [
    "-rhoE",
    "--include=*.ts",
    "--exclude=*.test.ts",
    "[\"'`][a-z]+[.][a-zA-Z0-9.$ {}_-]+[\"'`]",
    "packages/render/src",
    "packages/sim/src",
    "packages/content/src",
    "packages/world/src",
  ],
  { cwd: root, encoding: "utf8", maxBuffer: 1e8 },
);
const literals = [
  ...new Set(code.split("\n").map((s) => s.slice(1, -1))),
].filter((s) => s.length > 3);
const named = (id: string) =>
  literals.some((s) =>
    s.includes("${")
      ? new RegExp(
          `^${s
            .replace(/\$\{[^}]*\}?/g, "\u0000")
            .replace(/[.*+?^()|[\]\\{}]/g, "\\$&")
            .replace(/\u0000/g, ".+")}$`,
        ).test(id)
      : s === id,
  );
for (const [folder, part, kit, kind, first] of [
  [
    stationFolders(root).structure,
    station.structure,
    station.plainKit,
    "Station structure",
    "",
  ],
  [
    stationFolders(root).furnish,
    station.furnish,
    station.plainFurnish,
    "Station furniture",
    "",
  ],
  [
    stationFolders(root).machines,
    station.machines,
    station.plainFurnish,
    "Station furniture",
    MACHINE,
  ],
] as const)
  for (const [id, group] of part.groups) {
    const rooms = station.inside.get(id),
      out = station.outside.get(id),
      byCode = !rooms && !out && named(id);
    const [near, far] = kitTriangles(kit, id);
    const placed =
      Object.values(KEYSTONE_FURNISH.rooms)
        .flat()
        .filter(([piece]) => piece === id).length ||
      station.spots.get(id)?.size;
    add({
      ...(placed && { placed: { station: placed } }),
      id: first + id,
      kind,
      source: `${folder}/${group}`,
      files: [`${folder}/${group}.glb`],
      near,
      far,
      use: rooms || out ? "used" : byCode ? "ready" : "none",
      where: [
        ...(rooms ? ["Keystone inside"] : []),
        ...(out ? ["Keystone outside"] : []),
        ...(byCode ? ["named in the station code"] : []),
      ],
    });
  }

// -------------------------------------------------------------------- ships
const catalog = defaultPrefabComponentCatalog();
const ships = [...PREFAB_SHIPS, ...SHIP_PLANS, ...WATCH_SHIPS, FED_SENTINEL];
/** What only the plans of earlier ships show: nothing makes or sells one any more. */
const EARLIER = "ships of an earlier plan";
const uses = {
  kit: new Map<string, Set<string>>(),
  template: new Map<string, Set<string>>(),
  prop: new Map<string, Set<string>>(),
  part: new Map<string, Set<string>>(),
  object: new Map<string, Set<string>>(),
};
const inShips = new Map<string, number>();
const note = (map: Map<string, Set<string>>, id: string, ship: string) => {
  if (ship === EARLIER) {
    if (!map.has(id)) map.set(id, new Set([EARLIER]));
    return;
  }
  map.get(id)?.delete(EARLIER);
  (map.get(id) ?? map.set(id, new Set()).get(id)!).add(ship);
  inShips.set(id, (inShips.get(id) ?? 0) + 1);
};
const anyPiece = new Map(
  json(
    "assets/runtime/ship-study/wayfarer-authored-r001/manifest.json",
  ).pieces.map((p: { id: string }) => [
    p.id,
    {
      ...p,
      boundsMin: [0, 0, 0],
      boundsMax: [1, 1, 1],
      bounds_min: [0, 0, 0],
      bounds_max: [1, 1, 1],
    },
  ]),
) as never;
const wayfarers: string[] = [];
for (const doc of ships) {
  // Every ship of today is built from layers (issue #509): of the kit it keeps
  // the feet of its guns, as `ship-view.ts` and `authored-template-view.ts` draw it.
  const layered = shipWearsStructure(doc.id),
    ship = layered ? (doc.name ?? doc.id) : EARLIER;
  if (doc.authoredGameplay) {
    wayfarers.push(ship);
    continue;
  }
  const dressed = dressShip(doc, { catalog });
  let retained = new Set(dressed.kit.map((k) => k.piece));
  try {
    const plan = compileAuthoredTemplatePlan(doc, {
      catalog,
      nativeAccess: true,
    });
    for (const row of plan.instances)
      if (!layered || !replacedByStructure(row))
        note(uses.template, row.piece, ship);
    retained = new Set(plan.retainedLegacyPieces);
  } catch (error) {
    console.warn(ship, "has no authored plan:", String(error));
  }
  for (const { piece } of dressed.kit)
    if (retained.has(piece) && (!layered || piece.startsWith("mount.")))
      note(uses.kit, piece, ship);
  let props = new Set<string>();
  try {
    props = new Set(
      authoredTemplateComponents(dressed, anyPiece).map((o) =>
        o.object.replace("mount:", ""),
      ),
    );
    for (const o of authoredTemplateComponents(dressed, anyPiece))
      note(uses.prop, o.piece, ship);
  } catch (error) {
    console.warn(ship, String(error));
  }
  for (const c of dressed.components)
    if (!props.has(c.mount)) note(uses.part, c.component, ship);
  for (const o of dressed.objects) {
    const piece = authoredTemplateObjectPiece(o);
    if (piece) note(uses.prop, piece, ship);
    else if (deckObjectVisualUrl(o.designId))
      note(uses.object, o.designId, ship);
  }
}
const list = (set?: Set<string>) => [...(set ?? [])].sort();
const useOf = (where: readonly string[]) =>
  where.length === 1 && where[0] === EARLIER
    ? "old"
    : where.length
      ? "used"
      : "ready";
const kitManifest = json("assets/runtime/ship-kit/r002/manifest.json")
  .pieces as Record<string, { file: string; triangles: number }>;
for (const [id, piece] of Object.entries(kitManifest)) {
  const where = list(uses.kit.get(id));
  add({
    id,
    kind: "Ship structure",
    source: "ship-kit/r002",
    files: [`ship-kit/r002/${piece.file}`],
    near: piece.triangles,
    use: useOf(where),
    where: where.length ? where : ["ships from the shipyard"],
  });
}
for (const p of json(
  "assets/runtime/ship-study/template-authored-r001/manifest.json",
).pieces) {
  const where = list(uses.template.get(p.id));
  add({
    id: p.id,
    kind: "Ship structure",
    source: "template-authored-r001",
    files: [`ship-study/template-authored-r001/${p.file}`],
    near: p.triangles,
    use: useOf(where),
    where: where.length ? where : ["ships from the shipyard"],
  });
}
const wayfarer = json(
  "assets/runtime/ship-study/wayfarer-authored-r001/manifest.json",
);
const dorsal = json(
  "assets/runtime/ship-study/wayfarer-dorsal-r001/descriptor.json",
);
const layout = json(
  "assets/runtime/ship-study/wayfarer-authored-r001/descriptor.json",
);
const inWayfarer = new Set<string>(
  [
    ...JSON.stringify(layout).matchAll(/"piece": ?"([^"]+)"/g),
    ...JSON.stringify(
      json("assets/runtime/ship-study/wayfarer-authored-r001/layout.json"),
    ).matchAll(/"piece": ?"([^"]+)"/g),
  ].map((m) => m[1]!),
);
for (const p of [...wayfarer.pieces, ...wayfarer.unique]) {
  const where = [
    ...list(uses.prop.get(p.id)),
    // Only the ship that was made by hand; the one of today has a plan of its own.
    ...(!uses.prop.has(p.id) && inWayfarer.has(p.id) ? [EARLIER] : []),
  ];
  add({
    id: p.id,
    kind: p.id.startsWith("prop.") ? "Ship furniture" : "Ship structure",
    source: "wayfarer-authored-r001",
    files: [
      ...(fleetPins.has(p.id) ? [`fleet:${p.id}`] : []),
      `ship-study/wayfarer-authored-r001/${p.file}`,
    ],
    near: fleetPins.get(p.id)?.triangles ?? p.triangles,
    use: where.length ? useOf(where) : "none",
    where,
  });
}
const inDorsal = new Set(
  dorsal.instances.map((i: { piece: string }) => i.piece),
);
for (const p of dorsal.pieces)
  add({
    id: `dorsal:${p.id}`,
    kind: "Ship structure",
    source: "wayfarer-dorsal-r001",
    files: [`ship-study/wayfarer-dorsal-r001/${p.file}`],
    near: p.triangles,
    use: inDorsal.has(p.id) ? "old" : "none",
    where: inDorsal.has(p.id) ? [EARLIER] : [],
  });
for (const c of json("assets/runtime/ship-components/r004/manifest.json")
  .components) {
  const where = list(uses.part.get(c.id)),
    known = !!catalog.get(c.id);
  const better = fleetId(c.id),
    use = where.length || known ? "used" : "old",
    seen = where.length ? where : known ? ["shipyard and shop only"] : [];
  if (better)
    add({
      id: c.id,
      kind: "Ship parts",
      source: "fleet",
      files: [`fleet:${better}`],
      near: fleetPins.get(better)!.triangles,
      use,
      where: seen,
    });
  add({
    id: better ? `first:${c.id}` : c.id,
    kind: "Ship parts",
    source: "ship-components/r004",
    files: [`ship-components/r004/${c.id}.glb`],
    near: c.triangles,
    use: better && use === "used" ? "ready" : use,
    where: better ? ["stand-in while the better model loads"] : seen,
  });
}
// Nose windows, roof boxes and door passages of the same set.
for (const [id, pin] of fleetPins)
  if (/^(bow|dorsal|access\.(passage|seal))/.test(id) && id !== "dorsal.sump")
    add({
      id,
      kind: "Ship structure",
      source: "fleet",
      files: [`fleet:${id}`],
      near: pin.triangles,
      // Bows, roofs and door frames for the kit; the layers have their own.
      use: "old",
      where: [EARLIER],
    });
for (const { id } of CABIN_FURNITURE) {
  const where = list(uses.prop.get(`prop.${id}`));
  add({
    id: `prop.${id}`,
    kind: "Ship furniture",
    source: "fleet",
    files: [`fleet:prop.${id}`],
    near: fleetPins.get(`prop.${id}`)!.triangles,
    use: useOf(where),
    where: where.length ? where : ["ship plans"],
  });
}
for (const o of json("assets/runtime/ship-objects/r001/manifest.json")
  .objects) {
  const where = list(uses.object.get(o.designId));
  add({
    id: o.designId,
    kind: "Ship furniture",
    source: "ship-objects/r001",
    files: [`ship-objects/r001/${o.designId}.glb`],
    near: o.triangles,
    use: useOf(where),
    where: where.length ? where : ["stand-in while the better model loads"],
  });
}
for (const file of files("ship-objects/freight-r001"))
  add({
    id: file.split("/").pop()!.replace(".glb", ""),
    kind: "Containers and goods",
    source: "freight-r001",
    files: [file],
    near: glbTriangles(file),
    use: "used",
    where: ["cargo decks, freight berth"],
  });
add({
  id: "eva-propellant",
  kind: "Containers and goods",
  source: "airlock-r001",
  files: ["ship-objects/airlock-r001/eva-propellant.glb"],
  near: glbTriangles("ship-objects/airlock-r001/eva-propellant.glb"),
  use: "used",
  where: ["airlocks"],
});
for (const [folder, where] of [
  ["ship-access/r002", "Federation fleet"],
  ["hull-access/r002", "Wayfarer hull test ship"],
  ["wayfarer-access/r003", "Wayfarer"],
  ["wayfarer-access/r001", ""],
  ["ship-logic/r001", "every ship"],
  ["ship-study/wayfarer-details-r001", "Wayfarer"],
] as const)
  for (const file of files(folder))
    add({
      id: `${folder.split("/")[folder.startsWith("ship-study") ? 1 : 0]}:${file.split("/").pop()!.replace(".glb", "")}${where ? "" : ":r001"}`,
      kind: "Doors and lifts",
      source: folder,
      files: [file],
      near: glbTriangles(file),
      use: published.has(file) ? "used" : "none",
      where: published.has(file) ? [where] : [],
    });
for (const file of [...files("construction"), ...files("assembly")])
  add({
    id: file.replace(".glb", ""),
    kind: "Ship structure",
    source: file.split("/").slice(0, 2).join("/"),
    files: [file],
    near: glbTriangles(file),
    use: published.has(file) ? "old" : "none",
    where: published.has(file) ? ["first ships, built before the kit"] : [],
  });
for (const folder of [
  "ship-components/r005",
  "ship-objects/r002",
  "ship-study/template-lod-r001",
  "ship-study/wayfarer-object-lighting-r001",
])
  for (const file of files(folder))
    add({
      id: file.replace(".glb", ""),
      kind: folder.startsWith("ship-comp")
        ? "Ship parts"
        : folder.startsWith("ship-obj")
          ? "Ship furniture"
          : "Ship structure",
      source: folder,
      files: [file],
      near: glbTriangles(file),
      use: "none",
      where: [],
    });

// ------------------------------------------------------------------ factory
for (const file of files("factory/industry"))
  add({
    id: file.split("/").slice(3).join("/").replace(".glb", ""),
    kind: "Machines and belts",
    source: "factory/industry",
    files: [file],
    near: glbTriangles(file),
    use: "used",
    where: ["Keystone foundry", "cargo rooms"],
  });
{
  const count = (file: string, key: (n: string) => string) => {
    const b = readFileSync(join(runtime, file));
    const doc = JSON.parse(
      b.subarray(20, 20 + b.readUInt32LE(12)).toString("utf8"),
    );
    const out = new Map<string, number>();
    for (const n of doc.nodes)
      if (n.mesh !== undefined)
        out.set(
          key(n.name),
          (out.get(key(n.name)) ?? 0) +
            doc.meshes[n.mesh].primitives.reduce(
              (s: number, p: { indices: number }) =>
                s + doc.accessors[p.indices].count / 3,
              0,
            ),
        );
    return out;
  };
  for (const [id, near] of count(
    "factory/conveyor/r002/pieces.glb",
    (n) => n.split(":")[0]!,
  ))
    add({
      id: `belt.${id}`,
      kind: "Machines and belts",
      source: "factory/conveyor",
      files: ["factory/conveyor/r002/pieces.glb"],
      near,
      use: "used",
      where: ["Keystone foundry", "cargo rooms"],
    });
  for (const n of [1, 2, 3])
    for (const [id, near] of count(
      `factory/conveyor/r003/stock-${n}.glb`,
      (x) => x.split(":")[0]!,
    ))
      add({
        id: `stock.${id}`,
        kind: "Containers and goods",
        source: "factory/stock",
        files: [`factory/conveyor/r003/stock-${n}.glb`],
        near,
        use: "used",
        where: ["on belts"],
      });
}
for (const file of files("station/drones-r001"))
  add({
    id: file.split("/").pop()!.replace(".glb", ""),
    kind: "Drones",
    source: "station/drones-r001",
    files: [file],
    near: glbTriangles(file),
    use: "used",
    where: [
      file.includes("/builder-")
        ? "ships and stations"
        : "Keystone combat arena",
    ],
  });
add({
  id: "armoury goods",
  kind: "Station furniture",
  source: "station/armoury-r001",
  files: ["station/armoury-r001/goods.glb"],
  near: glbTriangles("station/armoury-r001/goods.glb"),
  use: "used",
  where: ["Keystone armoury: far models of guns and gear"],
});
for (const file of files("crew/displays"))
  add({
    id: file.split("/").pop()!.replace(".glb", ""),
    kind: "Station furniture",
    source: "crew/displays",
    files: [file],
    near: glbTriangles(file),
    use: "used",
    where: ["training station"],
  });

// ----------------------------------------------------- items, guns and gear
const itemOf = new Map<
  string,
  { names: string[]; icon?: string; item: string }
>();
const partOf = new Map<
  string,
  { names: string[]; icon?: string; item: string }
>();
for (const d of INVENTORY_DEFINITIONS) {
  const model = itemModel(d),
    worn = wornModel(d),
    gun = gunItem(d.id);
  const icon = gun ? gunIconUrl(gun) : (itemModelIcon(d) ?? d.iconUrl);
  const put = (map: typeof itemOf, key: string) => {
    const e = map.get(key) ?? { names: [], icon, item: d.id };
    e.names.push(d.name);
    map.set(key, e);
  };
  if (model) put(itemOf, model.key);
  if (worn) put(partOf, worn.part);
  if (!model && !worn)
    add({
      id: `item:${d.id}`,
      kind: "Items without a model",
      source: "inventory",
      files: [],
      use: "used",
      where: ["inventory"],
      name: d.name,
      icon,
    });
}
type Files = Record<string, { file: string; tris?: number }>;
const size = (f?: { tris?: number }) => f?.tris;
for (const [id, item] of Object.entries(CREW_STUDY.items)) {
  const own = itemOf.get(id),
    f = item.files as Files;
  add({
    id,
    kind: "Guns and items",
    source: item.class ?? "goods",
    files: Object.values(f).map((x) => x.file),
    near: size(f.lod0),
    far: size(f.lod1),
    use: own ? "used" : "none",
    where: own ? ["inventory, hand, floor"] : [],
    name: own?.names[0],
    icon: own?.icon,
    item: own?.item,
  });
}
for (const [id, part] of Object.entries(CREW_STUDY.parts)) {
  const own = partOf.get(id),
    f = part.files as Files,
    arsenal = (
      ARSENAL_PARTS as Record<
        string,
        { label: string; family: string; quality: string; set: string }
      >
    )[id];
  const look =
    ["hair", "facial"].includes(part.slot) || id.startsWith("groom.");
  add({
    id,
    kind: look
      ? "Hair and beards"
      : part.slot === "uniform"
        ? "Clothing"
        : arsenal
          ? "Armour and gear"
          : "Armour and gear",
    source: arsenal
      ? `arsenal:${arsenal.family}:${arsenal.quality}`
      : `study:${part.slot}`,
    files: Object.values(f).map((x) => x.file),
    near: size(f["male#full"] ?? f["all#full"] ?? Object.values(f)[0]),
    use: own || look ? "used" : "none",
    where: own ? ["wardrobe, shops, loot"] : look ? ["character creation"] : [],
    name: own?.names[0] ?? arsenal?.label,
    icon: own?.icon,
    item: own?.item,
  });
}
const crewFolder = "crew/study-v2-r003";
add({
  id: "crew.body",
  kind: "Crew bodies",
  source: "study:body",
  files: [`${crewFolder}/${CREW_STUDY.body.file}`],
  use: "used",
  where: ["everybody"],
});
for (const file of files(`${crewFolder}/face`, ".png"))
  add({
    id: basename(file, ".png"),
    kind: "Crew bodies",
    source: "study:face",
    files: [file],
    use: "used",
    where: ["character creation"],
  });
// Bodies, heads and armour from before the study.
for (const folder of ["voxel", "heads", "components", "armor-v1", "items"])
  for (const file of files(`crew/${folder}`)) {
    if (rows.some((r) => r.files.includes(file))) continue;
    add({
      id: `first:${file.slice(5, -4)}`,
      kind: "Crew bodies",
      source: "first crew",
      files: [file],
      near: glbTriangles(file),
      use: published.has(file) ? "ready" : "none",
      where: [],
    });
  }

// ------------------------------------------------- space, pictures and effects
for (const body of json("packages/content/src/solar-system.json").bodies as {
  key: string;
  name: string;
  kind: string;
  appearance: string;
}[]) {
  const folder = existsSync(
    join(root, "assets/reviewed-celestials/reviewed-stars", body.appearance),
  )
    ? "reviewed-stars"
    : "reviewed-planets";
  add({
    id: body.key,
    kind: "Planets, moons and stars",
    source: folder,
    files: [`${folder}/${body.appearance}`],
    use: "used",
    where: ["solar system, map"],
    name: body.name,
    icon: `map-snapshots/${body.appearance}.webp`,
  });
}
for (const folder of readdirSync(join(runtime, "planets")))
  add({
    id: folder,
    kind: "Planets, moons and stars",
    source: "planets",
    files: files(`planets/${folder}`, ""),
    use: published.has(files(`planets/${folder}`, "")[0]!) ? "ready" : "none",
    where: ["first planet models"],
  });
for (const vista of SPACE_VISTAS)
  add({
    id: `sky.${vista.id}`,
    kind: "Rocks, sky and effects",
    source: "sky",
    files:
      vista.id === "orion-veil"
        ? ["environment/orion-veil-v1.webp"]
        : vista.id === "veil-expanse"
          ? ["environment/veil-nebula-v1.webp"]
          : [],
    use: "used",
    where: ["background of space"],
    name: vista.name,
  });
for (const file of files("equipment/skill-gear-r001"))
  add({
    id: `skill.${basename(file, ".glb")}`,
    kind: "Guns and items",
    source: "equipment/skill-gear",
    files: [file],
    near: glbTriangles(file),
    use: "used",
    where: ["skills: set down on a deck or left in space"],
  });
/** Drawn by code: what each file makes, and where it is seen. */
for (const [id, name, file, where] of CODE_MADE) {
  if (!existsSync(join(root, file)))
    throw Error(`${file} is gone; correct CODE_MADE`);
  add({
    id,
    kind: id.startsWith("ui.")
      ? "Icons, emblems and windows"
      : "Rocks, sky and effects",
    source: "code",
    files: [file],
    use: "used",
    where: [where],
    name,
  });
}
const names = (file: string, from: RegExp) =>
  [
    ...(from.exec(readFileSync(join(root, file), "utf8"))?.[1] ?? "").matchAll(
      /"([a-z0-9-]+)"/g,
    ),
  ].map((m) => m[1]!);
const pictures = (
  set: string,
  title: string,
  ids: string[],
  where: string,
  list: string[],
) =>
  ids.forEach((id, i) =>
    rows.push({
      id: `${set}:${id}`,
      kind: "Icons, emblems and windows",
      source: set,
      files: [list[i] ?? list[0]!],
      use: "used",
      where: [where],
      family: set,
      title,
    }),
  );
pictures(
  "icon.hud",
  "Symbols of the display (drawn by code)",
  names("packages/canvas-ui/src/hud-icons.ts", /HudIcon =([^;]*);/),
  "flight and fight display",
  ["packages/canvas-ui/src/hud-icons.ts"],
);
pictures(
  "icon.sign",
  "Symbols on station signs",
  names("packages/content/src/station-sign-icons.ts", /SignIcon =([^;]*);/),
  "station signs",
  ["packages/content/src/station-sign-icons.ts"],
);
pictures(
  "icon.cursor",
  "Pointers",
  ["default", "interact", "grab", "grabbing", "not-allowed", "text"],
  "everywhere",
  ["packages/canvas-ui/src/cursors.ts"],
);
pictures(
  "icon.emblem",
  "Faction emblems",
  Object.keys(FACTION_EMBLEMS),
  "signs, ships, gear",
  ["packages/content/src/faction-emblems.ts"],
);
for (const [set, title, folder, where] of [
  [
    "icon.item",
    "Item pictures, rendered",
    "crew/field-items-r001/icons",
    "bag, shops",
  ],
  [
    "icon.gun",
    "Military gun pictures, rendered",
    "crew/military-guns-r002/icons",
    "bag, shops",
  ],
  [
    "icon.legend",
    "Legendary gun pictures, rendered",
    "crew/legendary-guns-r001/icons",
    "bag",
  ],
  [
    "icon.part",
    "Ship part pictures, rendered",
    "ship-components/icons-r001",
    "ship shop, shipyard",
  ],
  [
    "icon.component",
    "First pictures of crew gear",
    "crew/components",
    "stand-in for gear",
  ],
  [
    "icon.wardrobe",
    "First pictures of clothing",
    "crew/wardrobe/r001/icons",
    "wardrobe",
  ],
  [
    "icon.equipment",
    "First pictures of repair parts",
    "equipment/parts-r001/icons",
    "older items",
  ],
] as const) {
  const found = [
    ...files(folder, ".png"),
    ...files(folder, ".webp"),
    ...files(folder, ".svg"),
  ];
  if (!found.length) console.warn("no pictures in", folder);
  pictures(
    set,
    title,
    found.map((f) => f.split("/").pop()!),
    where,
    found,
  );
}
for (const file of files("crew/inventory-icons-r001", ".pack"))
  rows.push({
    id: `icon.gear:${file.split("/").pop()}`,
    kind: "Icons, emblems and windows",
    source: "icon.gear",
    files: [file],
    use: "used",
    where: ["bag, wardrobe, shops"],
    family: "icon.gear",
    title: "Clothing and armour pictures, rendered (sheets)",
  });
for (const row of rows) {
  const ships = /^(ship-|template-|wayfarer-|fleet)/.test(row.source)
    ? inShips.get(row.id)
    : undefined;
  if (ships) row.placed = { ships };
}
writeFileSync(
  process.argv[2]!,
  JSON.stringify({
    made: new Date().toISOString().slice(0, 10),
    wayfarers,
    published: published.size,
    rows,
  }),
);
const table: Record<string, Record<string, number>> = {};
for (const r of rows)
  (table[r.kind] ??= { used: 0, ready: 0, old: 0, none: 0 })[r.use]! += 1;
console.table(table);
process.exit(0);
