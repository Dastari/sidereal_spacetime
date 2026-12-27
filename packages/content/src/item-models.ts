/**
 * The one model of every item: in the hand, on the floor, in the air, on a shelf, and the source of
 * its picture. Pictures are baked from the same file by scripts/build_item_icons.py, which pins them
 * to its checksum. Clothing and armour are drawn from the worn crew parts instead.
 */
import icons from "./item-icons.catalog.json";
import cabinIcons from "./cabin-icons.catalog.json";
import { technologyIcons } from "./technology-art";
import partIcons from "./ship-part-icons.catalog.json";
import {
  CREW_STUDY,
  FIELD_ITEMS,
  crewStudyEquipment,
  crewStudyItem,
  crewStudyPartFile,
  crewStudyUrl,
  flightlineUrl,
  gunLookIconUrl,
  studyItemKey,
  type StudyItem,
} from "./crew-study";
import {
  HANDHELD_ASSET_BASE,
  INVENTORY_DEFINITIONS,
  characterEquipmentFromInventory,
  REPAIR_STOCK_ITEM_IDS,
  type InventoryDefinition,
} from "./inventory";
import type { CharacterEquipmentSlot } from "./character-components";
import { FACTORY_GOODS_DEFINITIONS } from "./factory-goods";
import { PROVISIONS } from "./provisions";
import { shipAmmoItemId } from "./ship-ammunition";
import { gunLookKey, readGunLook, splitLook } from "./gun-looks";
import { SILENCERS, silencerFor, silencerModelKey } from "./silencers";
import { shipPart } from "./ship-part-items";
import { shipCoverItem } from "./ship-covers";
import { plainPartId } from "./technology";

export interface ItemModel {
  /** Entry in the picture catalogue. Different goods can have the same mesh. */
  key: string;
  near: string;
  far: string;
  /** Picture of this model, or of the ship part in the crate. Absent for a picture that is not baked yet. */
  icon?: string;
  item?: StudyItem;
  /** A silencer on its muzzle. */
  silencer?: { near: string; far: string };
}

const partModel = (id: string) => ({
  key: `item.part_${id.replace(/-/g, "_")}`,
});
/** Items that are never held, by the model that shows them. Hand magazines have the shape of the ones
 * the military guns load. */
const GOODS = new Map<string, { key: string; picture?: string }>([
  ["station-core", { key: "item.station_core" }],
  // The builder drones that fly out of a bay, folded (#986).
  ["repair-drone", { key: "item.builder_drone" }],
  ["power-cell", { key: "item.power_cell" }],
  ["resource-canister", { key: "item.resource_canister" }],
  ["ammo-grenade-charge", { key: "item.grenade" }],
  ["ammo-mag-sidearm", { key: "item.mag_sidearm" }],
  ["ammo-mag-carbine", { key: "item.mag_carbine" }],
  ["ammo-mag-heavy-slug", { key: "item.mag_heavy_slug" }],
  ["ammo-pack-scatter", { key: "item.pack_scatter" }],
  ["ammo-mag-penetrator", { key: "item.mag_penetrator" }],
  [shipAmmoItemId("pd-20mm"), { key: "item.ship_pd" }],
  [shipAmmoItemId("ac-30mm"), { key: "item.ammo_box" }],
  [shipAmmoItemId("flak-40mm"), { key: "item.ship_flak" }],
  [shipAmmoItemId("cannon-60mm"), { key: "item.ship_cannon" }],
  [shipAmmoItemId("rail-slug"), { key: "item.ship_rail" }],
  [shipAmmoItemId("missile-std"), { key: "item.ship_missile" }],
  [shipAmmoItemId("torpedo-hvy"), { key: "item.ship_torpedo" }],
  ["contraband-bilgefire", { key: "item.bilgefire" }],
  ...SILENCERS.map(
    ({ id, size }) => [id, { key: silencerModelKey(size) }] as const,
  ),
  ...PROVISIONS.map(
    ({ id }) => [id, { key: `item.${id.replace(/-/g, "_")}` }] as const,
  ),
  ...REPAIR_STOCK_ITEM_IDS.map((id) => [id, partModel(id)] as const),
  // A good without a model of its own shows the one of a good like it.
  ...FACTORY_GOODS_DEFINITIONS.map(
    ({ id, assetId }) =>
      [id, { ...partModel(assetId), picture: partModel(id).key }] as const,
  ),
]);
/** A ship part travels in a crate. Its picture and the shops show the part itself. */
const CRATED = { key: "item.cargo_box" };
const HELD_AS = new Map(INVENTORY_DEFINITIONS.map((d) => [d.id, d.crewItemId]));
const ICONS: Readonly<Record<string, { sha256: string }>> = icons.items;
/** Pictures of ship parts, baked by scripts/build_ship_part_icons.py from the models of the ships. */
const PART_ICONS: Readonly<Record<string, { sha256: string }>> = {
  ...partIcons.parts,
  ...technologyIcons,
};
const partIconUrl = (id: string) =>
  `/assets/ship-components/icons-r001/${id}.webp?v=${PART_ICONS[id].sha256.slice(0, 8)}`;

/** A better technology has the picture of the plain part until it has its own. */
export const shipPartPictureId = (id: string) =>
  PART_ICONS[id] ? id : plainPartId(id);
/** The picture of a ship part, for lists of parts that are not items. */
export const shipPartIcon = (id: string) =>
  PART_ICONS[shipPartPictureId(id)]
    ? partIconUrl(shipPartPictureId(id))
    : undefined;
/** The same for the furniture of ships, from the models that a ship shows. */
export const cabinIcon = (id: string) => {
  const icon = (
    cabinIcons.parts as Readonly<Record<string, { sha256: string }>>
  )[id];
  return (
    icon &&
    `/assets/ship-objects/icons-r001/${id}.webp?v=${icon.sha256.slice(0, 8)}`
  );
};

export const itemIconUrl = (key: string) =>
  `/assets/crew/${FIELD_ITEMS.revision}/icons/${key.replace("item.", "")}.png?v=${ICONS[key].sha256.slice(0, 8)}`;

export interface WornModel {
  slot: string;
  /** What the crew renderer calls the equipped item. */
  id: string;
  /** Entry in `CREW_STUDY.parts`. */
  part: string;
  /** Only these regions of the part, for a chest or legs cut from a whole uniform. */
  regions?: string[];
  file: string;
  url: string;
}

/** The part that a wearer of this item shows. Dropped on the floor, it is the same part. */
export function wornModel(d: {
  id: string;
  equipSlot?: string;
}): WornModel | undefined {
  const slot = d.equipSlot;
  if (!slot || slot === "hand") return undefined;
  const id = characterEquipmentFromInventory([
    { definitionId: d.id, equipmentSlot: slot },
  ])[slot as CharacterEquipmentSlot];
  const part = id && crewStudyEquipment(slot, id);
  const file = part && crewStudyPartFile(part.id, false)?.file;
  if (!file) return undefined;
  const url = flightlineUrl(file) ?? crewStudyUrl(file);
  return { slot, id, part: part.id, regions: part.regions, file, url };
}

export function itemModel(d: {
  id: string;
  crewItemId?: string;
}): ItemModel | undefined {
  if (d.id === "field-pack") {
    const { url } = wornModel({ id: d.id, equipSlot: "back" })!;
    const key = "item.field_pack";
    return { key, near: url, far: url, icon: ICONS[key] && itemIconUrl(key) };
  }
  const cover = shipCoverItem(d.id),
    part = shipPart(d.id),
    crated = cover ? `cover.${cover.kind}` : part && shipPartPictureId(part.id);
  const goods = GOODS.get(d.id);
  // An item made before its definition named a model is still the same thing.
  const [crewItemId, look] = splitLook(
    GOODS.has(d.id) ? "" : (d.crewItemId ?? HELD_AS.get(d.id) ?? ""),
  );
  const model = crewItemId
    ? studyItemKey(crewItemId)
    : (goods?.key ?? (crated ? CRATED.key : undefined));
  const key = goods?.picture ?? model;
  const item = crewItemId
    ? crewStudyItem({ id: crewItemId, look })
    : model
      ? CREW_STUDY.items[model]
      : undefined;
  if (!key || !item) return undefined;
  const { silenced, ...plain } = readGunLook(look),
    // The picture in the bag is that of the bare gun.
    pictured = gunLookKey({ ...plain, technology: undefined }),
    silencer = silenced && silencerModel(crewItemId);
  return {
    ...(silencer && { silencer }),
    key,
    near: crewStudyUrl(item.files.lod0.file),
    far: crewStudyUrl(item.files.lod1.file),
    icon: item.technology
      ? `/assets/crew/first-guns-r001/icons/tech/${crewItemId}.t${item.technology}.webp`
      : pictured
        ? gunLookIconUrl({ id: crewItemId, look: pictured })
        : crated && PART_ICONS[crated]
          ? partIconUrl(crated)
          : ICONS[key]
            ? itemIconUrl(key)
            : undefined,
    item,
  };
}

/** The model of the silencer that fits a gun. */
export function silencerModel(gunId: string) {
  const fits = silencerFor(gunId),
    files = fits && CREW_STUDY.items[silencerModelKey(fits.size)]?.files;
  return (
    files && {
      near: crewStudyUrl(files.lod0.file),
      far: crewStudyUrl(files.lod1.file),
    }
  );
}

const CODE = new Map(INVENTORY_DEFINITIONS.map((d) => [d.id, d.iconUrl]));
/** The picture of an item's model, unless a published revision names another one. */
export function itemModelIcon(d: InventoryDefinition): string | undefined {
  return !d.iconUrl ||
    d.iconUrl === CODE.get(d.id) ||
    d.iconUrl.startsWith(HANDHELD_ASSET_BASE)
    ? itemModel(d)?.icon
    : undefined;
}
