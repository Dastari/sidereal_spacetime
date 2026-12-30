/** Run against the *prepared* client before Vite. A URL assembled in the
 * browser need never appear verbatim in a bundle or the publication list. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pictures from "../packages/content/src/ship-pictures.catalog.json";
import icons from "../packages/content/src/item-icons.catalog.json";
import parts from "../packages/content/src/ship-part-icons.catalog.json";
import cabin from "../packages/content/src/cabin-icons.catalog.json";
import { shipPictureFile } from "@sidereal/content/ship-pictures";
import {
  cabinIcon,
  itemIconUrl,
  itemModel,
  shipPartIcon,
  wornModel,
} from "@sidereal/content/item-models";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { inventoryIconUrl } from "../packages/canvas-ui/src/inventory";
import { BUILD_MACHINES } from "@sidereal/sim/factory-build";
import { SHIP_ACCESS_DOOR_PACK } from "@sidereal/content/ship-access-doors";
import { WAYFARER_ACCESS_PHYSICAL } from "@sidereal/content/wayfarer-access-profile";
import { HULL_ACCESS_PHYSICAL } from "@sidereal/content/hull-access-profile";
import { SHIP_KIT_REVISION } from "@sidereal/content/ship-kit";
import { REVIEWED_NATIVE_PLANETS } from "../packages/render/src/environment/reviewed-native-planet-catalog";
import {
  CHARACTER_COMPONENTS,
  characterComponentImageUrl,
} from "@sidereal/content/character-components";
import {
  CREW_WARDROBE,
  crewWardrobeIconUrl,
} from "@sidereal/content/crew-wardrobe";
import { GUN_ITEMS, gunIconUrl } from "@sidereal/content/gun-items";
import {
  GUN_MARKS,
  gunLookKey,
  withLook,
  gunSkins,
  hasGunLooks,
} from "@sidereal/content/gun-looks";
import {
  crewModelUrls,
  CREW_ANIMS,
  crewStudyUrl,
} from "@sidereal/content/crew-study";
import { CURRENCIES } from "@sidereal/content/currencies";
import { moneyIconUrl } from "../packages/canvas-ui/src/money";
import {
  CELESTIAL_ASSETS,
  portraitUrl,
} from "@sidereal/content/celestial-assets";
import {
  DECK_OBJECT_DESIGNS,
  deckObjectVisualUrl,
} from "@sidereal/content/ship-furniture";
import { SHIP_BUILD_CATALOG_REVISION } from "@sidereal/content/ship-components-source";
import { prefabComponentCatalogAt } from "@sidereal/content/ship-prefab-catalog";
import {
  hasShipHead,
  shipHeadModel,
  wholeHeadModel,
} from "@sidereal/content/ship-cameras";
import {
  technologyIcons,
  technologyPieces,
} from "@sidereal/content/technology-art";
import {
  machineModelPath,
  machineTechnologyIcon,
} from "@sidereal/content/factory";
import { DRONE_TYPES } from "@sidereal/sim/drones";
import { groundItemMeshUrl } from "../packages/render/src/ground-items";
import { SHIP_URLS, WORLD_URLS } from "../packages/render/src/entry-files";
import { STATION_KIT_URLS } from "../packages/render/src/station-kit/game-kit";
import { STATION_FURNISH_URLS } from "../packages/render/src/station-furnish/game-furnish";
import { droneModelUrl } from "../packages/render/src/station-drones/scene";
import { DRONE_BUILDS } from "../packages/render/src/utility-drones/pose";
import { droneModelUrl as builderUrl } from "../packages/render/src/utility-drones/view";
import {
  gunKitIds,
  gunKitPiece,
  gunKitUrl,
} from "../packages/render/src/gun-kit/pieces";
import {
  machineKitIds,
  machineKitUrl,
} from "../packages/render/src/machine-kit/pieces";
import {
  fleetModel,
  fleetUrl,
} from "../packages/render/src/prefab-ship/fleet-components";
import {
  partLookUrl,
  partsWithLook,
} from "../packages/render/src/prefab-ship/part-looks";
import { shipCoverUrl } from "../packages/render/src/prefab-ship/ship-covers";
import covers from "../packages/render/src/prefab-ship/part-covers.json";
import orbital from "../packages/render/src/prefab-ship/orbital-kit.json";
import furniture from "../packages/render/src/prefab-ship/cabin-kit.json";
import freight from "../packages/render/src/freight-hashes.json";
import distant from "../packages/render/src/freight-far-hashes.json";
import { shipUrl } from "../packages/render/src/ship-sound";
import { weaponUrl } from "../packages/render/src/weapon-sound";
import { jumpDriveUrl } from "../packages/render/src/jump-drive-sound";
import { fieldBytes, fieldUrl } from "../packages/render/src/flight-sound";
import {
  lightningUrl,
  thunderTakes,
} from "../packages/render/src/lightning-sound";
import { takes } from "../packages/render/src/ship-sound-catalogue";
import { weaponClips } from "../packages/render/src/weapon-sound-profiles";
import { STOCK_FILES } from "../packages/render/src/conveyor/assets";
import { SKIN_URLS } from "../packages/render/src/structure/skin";
import { stationPlantIcon } from "../packages/render/src/station-furnish/plant";
import { suitModels } from "../packages/render/src/crew-displays";
import { GAME_FILES } from "./game-files";
import music from "../packages/render/src/music-catalogue.json";

const root = fileURLToPath(new URL("../", import.meta.url));
const prepared = resolve(process.argv[2] ?? join(root, "apps/client/public"));
const paths = new Set<string>();
function add(...urls: (string | undefined | null)[]) {
  for (const url of urls)
    if (url)
      paths.add(
        decodeURIComponent(new URL(url, "https://client.invalid").pathname),
      );
}
const keys = <T extends object>(o: T) => Object.keys(o) as (keyof T & string)[];
for (const id of keys(pictures)) add(shipPictureFile(id)?.src);
for (const id of keys(icons.items)) add(itemIconUrl(id));
for (const id of keys(cabin.parts)) add(cabinIcon(id));
for (const id of [...keys(parts.parts), ...keys(technologyIcons)])
  add(shipPartIcon(id));
for (const { id } of CURRENCIES) add(moneyIconUrl(id));
for (const d of INVENTORY_DEFINITIONS) {
  const model = itemModel(d);
  add(
    inventoryIconUrl(d),
    model?.icon,
    model?.near,
    model?.far,
    wornModel(d)?.url,
    groundItemMeshUrl(d),
  );
}
for (const name of keys(CREW_ANIMS.packs)) add(crewStudyUrl(name));
function gunFiles(id: string, look: string) {
  const model = itemModel({ id, crewItemId: withLook(id, look) });
  add(model?.near, model?.far, model?.icon);
}
for (const g of GUN_ITEMS) {
  for (const file of weaponClips(g.id)) add(weaponUrl(file));
  for (const technology of [2, 3, 4, 5] as const)
    gunFiles(g.id, gunLookKey({ mark: 0, skin: "", technology }));
  add(gunIconUrl(g));
  if (hasGunLooks(g.id))
    for (const mark of GUN_MARKS)
      for (const skin of ["", ...gunSkins(g.id)] as const) {
        gunFiles(g.id, gunLookKey({ mark, skin }));
      }
}

for (const { id } of CHARACTER_COMPONENTS) add(characterComponentImageUrl(id));
for (const { id } of CREW_WARDROBE) add(crewWardrobeIconUrl(id));
for (const { id } of CELESTIAL_ASSETS) add(portraitUrl(id));

// The packed header names the source PNGs. The renderer requests WebP instead.
for (const planet of REVIEWED_NATIVE_PLANETS)
  for (const kit of [planet, planet.weather]) {
    if (!kit) continue;
    add(kit.kitURL);
    const source = join(prepared, kit.kitURL);
    if (!statSync(source, { throwIfNoEntry: false })?.isFile()) continue;
    const bytes = readFileSync(source);
    const header = bytes.toString("utf8", 16, 16 + bytes.readUInt32LE(8));
    for (const [file] of header.matchAll(
      /[a-zA-Z0-9_-]+\.(?:png|jpe?g|webp|ktx2|basis)\b/gi,
    ))
      add(kit.textureBaseURL + file.replace(/\.png$/i, ".webp"));
  }
for (const url of SKIN_URLS) add(url.replace(".webp", "-1024.webp"));
for (const name of [
  ...Object.values(suitModels),
  "practice-dummy",
  "gear-rack",
])
  add("/assets/crew/displays/r002/" + name + ".glb");
add("/assets/crew/displays/r003/supply-crate.glb");
for (const name of ["air", "beacon", "bench", "triage"])
  add("/assets/equipment/skill-gear-r001/" + name + ".glb");
add(
  "/assets/mining/r001/ore-chunks.glb",
  "/assets/mining/r002/strongbox.glb",
  "/assets/mining/r002/crystal-chest.glb",
  "/assets/station/technology-r001/plinths.glb",
);
for (const kind of [
  "board.main",
  "hoist.9",
  "exchanger",
  "crane.jib",
  "crane.trolley",
] as const)
  for (const level of [2, 3, 4, 5] as const) {
    const icon = stationPlantIcon(kind, level);
    add(icon, icon?.replace(".png", ".glb"));
  }
for (const dir of [
  "wayfarer-authored-r001",
  "wayfarer-dorsal-r001",
  "wayfarer-details-r001",
]) {
  const base = "ship-study/" + dir + "/";
  const descriptor: {
    files?: { file: string }[];
    pieces?: { file: string }[];
  } = JSON.parse(
    readFileSync(join(root, "assets/runtime", base, "descriptor.json"), "utf8"),
  );
  add("/assets/" + base + "descriptor.json");
  for (const { file } of descriptor.files ?? descriptor.pieces ?? [])
    add("/assets/" + base + file);
}
add("/assets/ship-study/wayfarer-authored-r001/rcs.md.glb");
for (const [dir, pack] of [
  ["hull-access/r002", HULL_ACCESS_PHYSICAL],
  ["wayfarer-access/r003", WAYFARER_ACCESS_PHYSICAL],
  ["ship-access/r002", SHIP_ACCESS_DOOR_PACK],
] as const)
  for (const { file } of pack.pieces) add("/assets/" + dir + "/" + file);
const kit = "ship-kit/" + SHIP_KIT_REVISION;
const tiles: Record<string, { file: string }> = JSON.parse(
  readFileSync(join(root, "assets/runtime", kit, "manifest.json"), "utf8"),
).pieces;
for (const { file } of Object.values(tiles)) add("/assets/" + kit + "/" + file);
add(
  ...WORLD_URLS,
  ...SHIP_URLS,
  ...crewModelUrls(),
  ...STATION_KIT_URLS,
  ...STATION_FURNISH_URLS,
);
for (const type of DRONE_TYPES) add(droneModelUrl(type));
for (const build of DRONE_BUILDS) add(builderUrl(build));
for (const id of gunKitIds())
  for (const { file } of gunKitPiece(id)!.files) add(gunKitUrl(file));
for (const id of machineKitIds()) add(machineKitUrl(id));
for (const id of DECK_OBJECT_DESIGNS) add(deckObjectVisualUrl(id));
for (const { part } of covers.pieces) add(shipCoverUrl(part));
for (const id of partsWithLook) add(partLookUrl(id));
for (const kind of keys(freight))
  add(`/assets/ship-objects/freight-r003/${kind}.glb`);
for (const kind of keys(distant))
  add(`/assets/ship-objects/freight-far-r003/${kind}.glb`);
for (const spec of prefabComponentCatalogAt(
  SHIP_BUILD_CATALOG_REVISION,
).list()) {
  if (hasShipHead(spec.id))
    add(shipHeadModel(spec.id), wholeHeadModel(spec.id));
  const piece = fleetModel(spec.id);
  if (piece) add(fleetUrl(piece.sha256));
  else add(spec.visual?.url);
}
add(fleetUrl(orbital.surfaceSha256));
for (const p of [...furniture.pieces, ...technologyPieces])
  add(fleetUrl(p.sha256));
const study = readFileSync(
  join(root, "assets/runtime/ship-study/wayfarer-authored-r001/manifest.json"),
  "utf8",
);
for (const { id, sha256 } of orbital.pieces) {
  if (
    /^(bow\.|far\.reactor\.|reactor\.|dorsal\.(?!sump)|access\.(passage|seal)$)/.test(
      id,
    ) ||
    (id.startsWith("prop.props_") && study.includes(JSON.stringify(id)))
  )
    add(fleetUrl(sha256));
}
add("/assets/factory/conveyor/r002/pieces.glb");
for (let i = 1; i <= STOCK_FILES; i++)
  add("/assets/factory/conveyor/r003/stock-" + i + ".glb");
for (const { facility: id, size } of Object.values(BUILD_MACHINES)) {
  add(`/assets/factory/icons/${id}-${size}.webp`);
  for (const level of [1, 2, 3, 4, 5] as const)
    for (const target of id === "chemical_refinery"
      ? [undefined, "phase-quartz-lattice"]
      : [undefined]) {
      add(machineTechnologyIcon(id, size, level, target));
      for (const far of [false, true])
        add(
          "/assets/factory/" +
            machineModelPath(id, "federation", size, level, far, target),
        );
    }
}

for (const cue of keys(takes)) add(shipUrl(cue));
const audio = join(root, "apps/client/public/audio");
for (const file of readdirSync(audio, { recursive: true, encoding: "utf8" })) {
  if (!file.endsWith("/bank.json")) continue;
  const bank = JSON.parse(readFileSync(join(audio, file), "utf8"));
  for (const key of Object.keys(bank)) {
    if (file.startsWith("ship/") || file.startsWith("notices/"))
      add(shipUrl(key as Parameters<typeof shipUrl>[0]));
    else if (file.startsWith("weapons/")) add(weaponUrl(key));
    else add("/audio/" + file.replace("bank.json", key + ".opus"));
  }
}
for (const clip of keys(fieldBytes)) add(fieldUrl(clip));
for (const key of keys(thunderTakes))
  for (let i = 1; i <= thunderTakes[key]; i++) add(lightningUrl(key, i));
for (const size of ["L", "XL"] as const)
  for (const cue of [
    "idle",
    "hold",
    "charge",
    "damaged",
    "off",
    "canister",
    "destroyed",
    "jump",
    "cooldown",
  ] as const)
    add(jumpDriveUrl(size, cue));
for (const path of paths)
  if (path.endsWith(".opus")) add(path.replace(/\.opus$/, ".mp3"));
// Recorded layers name further files inside the score.
const tracks = new Set<string>();
function addMusic(text: string) {
  for (const file of text.match(
    /[a-f0-9]{64}\.(?:bank|opus|song\.json|tracker\.json)/g,
  ) ?? []) {
    if (tracks.has(file)) continue;
    tracks.add(file);
    add("/music/" + file);
    const source = join(root, "apps/client/public/music", file);
    if (file.endsWith(".json") && statSync(source, { throwIfNoEntry: false }))
      addMusic(readFileSync(source, "utf8"));
  }
}
addMusic(JSON.stringify(music));

// Whole addresses in code and data, including folders left out entirely.
// Dashboard art atlas previews do not ship with the game.
for (const dir of [
  "apps/client",
  "packages/content",
  "packages/render",
  "packages/ui",
  "packages/canvas-ui",
  "packages/sim",
]) {
  const src = join(root, dir, "src");
  for (const file of readdirSync(src, { recursive: true, encoding: "utf8" })) {
    if (
      !/\.(tsx?|json|css)$/.test(file) ||
      /\.(test|spec)\.|construction-(complex|inset)-visuals\.json$/.test(file)
    )
      continue;
    const text = readFileSync(join(src, file), "utf8");
    for (const [, url] of text.matchAll(
      /["'`(](\/(?:assets|audio|music|fonts|map-snapshots|reviewed-stars|reviewed-planets)\/[^"'\s`{}$()]+?\.[a-z0-9]{2,6})(?=["'`?#)])/g,
    ))
      add(url);
  }
}
// Vite creates this file in dist. check_published.py verifies it there.
paths.delete("/" + GAME_FILES);
const missing = [...paths].filter(
  (path) =>
    !statSync(join(prepared, path), { throwIfNoEntry: false })?.isFile(),
);
if (missing.length) {
  console.error(
    `Missing ${missing.length} of ${paths.size} client assets in ${prepared}:\n${missing.sort().join("\n")}`,
  );
  process.exitCode = 1;
} else console.log(`Checked ${paths.size} prepared client assets.`);
