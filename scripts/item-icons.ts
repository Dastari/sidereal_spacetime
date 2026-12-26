/** Every item of the game with its model, its picture and what drew the picture, one line each:
 *   npx tsx scripts/item-icons.ts > items.tsv
 * `item-icons.test.ts` holds the pictures to the models. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { gunItem, gunIconUrl } from "@sidereal/content/gun-items";
import { itemModel, wornModel } from "@sidereal/content/item-models";
import { shipCoverItem } from "@sidereal/content/ship-covers";
import { isJumpPart, jumpPartModel } from "@sidereal/content/jump-parts";
import { hasShipHead, wholeHeadModel } from "@sidereal/content/ship-cameras";
import { SHIP_BUILD_CATALOG_REVISION } from "@sidereal/content/ship-components-source";
import { prefabComponentCatalogAt } from "@sidereal/content/ship-prefab-catalog";
import { shipPart } from "@sidereal/content/ship-part-items";
import cabinIcons from "../packages/content/src/cabin-icons.catalog.json";
import gunIcons from "../packages/content/src/gun-icons.catalog.json";
import handIcons from "../packages/content/src/item-icons.catalog.json";
import {
  technologyPieces,
  technologyIcons,
} from "@sidereal/content/technology-art";
import partIcons from "../packages/content/src/ship-part-icons.catalog.json";
import {
  gearPicture,
  inventoryIconUrl,
} from "../packages/canvas-ui/src/inventory";
import cabinKit from "../packages/render/src/prefab-ship/cabin-kit.json";
import shipKit from "../packages/render/src/prefab-ship/orbital-kit.json";
import partLooks from "../packages/render/src/prefab-ship/part-looks.json";
import { GEAR_ICON_SHEETS } from "../packages/canvas-ui/src/gear-icon-sheets";
import { gunIconJobs } from "./gun-icon-list";

/** What draws the pictures of each kind. */
export const DRAWN_BY = {
  gear: "node scripts/art_library/crew-inventory-icons.mjs",
  hand: "python3 scripts/build_item_icons.py",
  gun: "python3 scripts/build_gun_icons.py",
  part: "python3 scripts/build_ship_part_icons.py",
  furniture: "python3 scripts/build_ship_part_icons.py --furniture",
} as const;

export interface PictureRow {
  id: string;
  name: string;
  /** The model that the game shows: a worn part, a file, or a piece of a ship kit. */
  model?: string;
  /** Checksum of that model today; the gear sheets have one for all their models (crew-inventory-icons.test.ts). */
  modelNow?: string;
  /** What the picture was drawn from. */
  drawnFrom?: string;
  /** File below `assets/runtime`, with the cell for a sheet. */
  picture?: string;
  /** Checksum of the picture file today, and in its record. */
  pictureNow?: string;
  recorded?: string;
  by?: keyof typeof DRAWN_BY;
}
interface Pin {
  sha256: string;
  model: string;
  colours?: string;
}
const below = (url: string) =>
  decodeURIComponent(url.replace(/^\/assets\//, "").split("?")[0]);
const sums = new Map<string, string | undefined>();
/** Checksum of a file below `assets/runtime`; none if there is no such file. */
function sum(file: string) {
  if (!sums.has(file)) {
    let hash: string | undefined;
    try {
      const data = readFileSync(
        new URL("../assets/runtime/" + file, import.meta.url),
      );
      hash = createHash("sha256").update(data).digest("hex");
    } catch {
      // Reported by whoever asked.
    }
    sums.set(file, hash);
  }
  return sums.get(file);
}

/** Everything that the ship builder offers. */
const builderParts = () =>
  prefabComponentCatalogAt(SHIP_BUILD_CATALOG_REVISION).list();
/** Checksums of the models of ship parts, by part. */
function partModels() {
  const plain = (id: string) => id.replace(/^(drive|module)\./, ""),
    out = new Map(
      [...shipKit.pieces, ...technologyPieces].map((p) => [
        plain(p.id),
        p.sha256,
      ]),
    );
  for (const p of partLooks.pieces) out.set(plain(p.part), p.sha256);
  for (const { id } of builderParts()) {
    const url = isJumpPart(id)
        ? jumpPartModel(id)
        : hasShipHead(id)
          ? wholeHeadModel(id)
          : undefined,
      model = url && sum(below(url));
    if (model) out.set(id, model);
  }
  return out;
}
/** The common part whose cover stands for a set, as in build_ship_part_icons.py. */
const COVERS: Record<string, string> = {
  engines: "ion-drive.md",
  radiators: "radiator.md",
  thrusters: "rcs.md",
  dishes: "sensor-dish.sm",
};

const partPicture = (id: string, modelNow?: string) => {
  const pin =
      technologyIcons[id] ?? (partIcons.parts as Record<string, Pin>)[id],
    picture = `ship-components/icons-r001/${id}.webp`;
  return {
    model: "ship part " + id,
    modelNow,
    drawnFrom: pin?.model,
    picture: pin && picture,
    pictureNow: sum(picture),
    recorded: pin?.sha256,
    by: "part" as const,
  };
};

export function itemPictures(): PictureRow[] {
  const parts = partModels(),
    hand = handIcons.items as Record<string, Pin>,
    guns = gunIcons.icons as Record<string, Pin>;
  return INVENTORY_DEFINITIONS.map((d) => {
    const { id, name } = d,
      // The sheet it was drawn on: the small one of the starting clothes is cut out of it.
      sheet =
        gearPicture(d) &&
        GEAR_ICON_SHEETS.find((s) => Object.hasOwn(s.cells, id));
    if (sheet) {
      const worn = wornModel(d);
      const model =
        worn && [worn.part, ...(worn.regions ?? [])].join(" ").trim();
      return {
        id,
        name,
        model,
        picture: `${below(sheet.url)}#${sheet.cells[id]}`,
        by: "gear",
      };
    }
    const cover = shipCoverItem(id),
      part = shipPart(id)?.id;
    if (cover)
      return {
        id,
        name,
        ...partPicture(
          "cover." + cover.kind,
          sum(`ship-components/covers-r001/${COVERS[cover.kind]}.glb`),
        ),
      };
    if (part) return { id, name, ...partPicture(part, parts.get(part)) };
    const shown = itemModel(d),
      gun = gunItem(id),
      picture = below(inventoryIconUrl(d)),
      pin = gun ? guns[below(gunIconUrl(gun))] : hand[shown?.key ?? ""];
    return {
      id,
      name,
      model: shown && below(shown.near),
      modelNow: shown && sum(below(shown.near)),
      drawnFrom: pin?.model,
      picture,
      pictureNow: sum(picture),
      recorded: pin?.sha256,
      by: gun ? "gun" : "hand",
    };
  });
}

/** Pictures that are not of an item: marks and skins of guns, all parts of the ship builder, furniture. */
export function otherPictures(): PictureRow[] {
  const parts = partModels();
  const guns = Object.entries(gunIconJobs()).map(([picture, job]) => {
    const pin = (gunIcons.icons as Record<string, Pin>)[picture];
    return {
      id: picture,
      name: picture,
      model: job.model,
      modelNow: `${sum(job.model)} ${job.colours}`,
      drawnFrom: pin && `${pin.model} ${pin.colours}`,
      picture,
      pictureNow: sum(picture),
      recorded: pin?.sha256,
      by: "gun" as const,
    };
  });
  const builder = builderParts().map((p) => ({
    id: p.id,
    name: p.id,
    ...partPicture(p.id, parts.get(p.id)),
  }));
  const furniture = cabinKit.pieces.map((p) => {
    const id = p.id.replace(/^prop\./, ""),
      pin = (cabinIcons.parts as Record<string, Pin>)[id],
      picture = `ship-objects/icons-r001/${id}.webp`;
    return {
      id,
      name: id,
      model: "furniture " + id,
      modelNow: p.sha256,
      drawnFrom: pin?.model,
      picture: pin && picture,
      pictureNow: sum(picture),
      recorded: pin?.sha256,
      by: "furniture" as const,
    };
  });
  return [...guns, ...builder, ...furniture];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  console.log("id\tname\tmodel\tpicture\tdrawn by");
  for (const r of itemPictures())
    console.log(
      [r.id, r.name, r.model, r.picture, r.by && DRAWN_BY[r.by]].join("\t"),
    );
}
