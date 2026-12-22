import { canvasFont } from "./typography";
import {
  ammoRefillSpec,
  WEAPON_CALIBRES,
  weaponCalibre,
  weaponMaxWholeShots,
} from "@sidereal/content/weapon-ammunition";
import {
  ARSENAL_PARTS,
  type ArsenalWeight,
} from "@sidereal/content/crew-arsenal";
import { crewWardrobeItem, evaRating } from "@sidereal/content/crew-wardrobe";
import { CONSUMABLE_EFFECTS } from "@sidereal/content/consumables";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { weaponMode, type WeaponDefinition } from "@sidereal/content/weapons";
import { weaponDefinitionOf } from "@sidereal/content/item-presentation";
import { itemRarity } from "./character-data";
import { drawItemFrame, ITEM_RARITY_PALETTES } from "./item-frame";
import type { CanvasUI } from "./toolkit";
import { palette } from "./toolkit";
import type { Rect } from "./layout";

export const ITEM_CATEGORIES = [
  "All",
  "Weapons",
  "Armor",
  "Tools",
  "Supplies",
  "Storage",
] as const;
export type ItemCategory = (typeof ITEM_CATEGORIES)[number];
type Stat = { label: string; value: string; fraction?: number };
const descriptions: Record<string, string> = {
  "compact-pistol":
    "A compact sidearm built for close quarters aboard crowded ships. A dependable companion on an uncertain deck.",
  "heavy-handgun":
    "A reinforced heavy sidearm with a substantial power chamber. Built to stop a threat before it closes the gap.",
  carbine:
    "A versatile frontier carbine with a stabilized receiver and compact stock. Balanced for patrols and boarding operations.",
  "long-rifle":
    "A precision survey rifle with an extended barrel and optical sight. Designed for deliberate fire across open terrain.",
  scanner:
    "A handheld survey instrument for inspecting unfamiliar materials and searching for useful signatures.",
  "plasma-cutter":
    "A rugged industrial cutter that concentrates energy at its working tip. A salvage crew's essential workshop tool.",
  medkit:
    "A sealed field kit containing dressings, diagnostic patches and emergency medical supplies.",
  "power-cell":
    "A replaceable energy cell with protected contacts and a durable transport shell.",
  "field-pack":
    "A practical expedition backpack with reinforced compartments for tools and supplies. Contents travel with the pack.",
  "wardrobe-basic-jumpsuit":
    "A plain crew jumpsuit in your own colours. Everyday clothing with no armour or pressure rating. Fits either body type and wears under other gear.",
  "wardrobe-basic-deck-boots":
    "Plain soft-soled boots for walking the deck, in your own colours. No armour and no magnetic grip.",
  "resource-canister":
    "A pressure-rated fuel vessel with a sealed cap. Its reservoir remains attached when the canister changes hands.",
};
/** Filter tab of a handheld family (definition data, never an id list). */
const HANDHELD_TABS: Record<
  NonNullable<InventoryDefinition["category"]>,
  ItemCategory
> = {
  weapon: "Weapons",
  tool: "Tools",
  utility: "Tools",
  medical: "Supplies",
};
const HANDHELD_LABELS: Record<
  NonNullable<InventoryDefinition["category"]>,
  string
> = {
  weapon: "Weapon",
  tool: "Tool",
  utility: "Utility",
  medical: "Medical",
};
/** Provisional server stats of a weapon (content/weapons.ts; the balance table is on the wiki). */
function weaponStats(
  id: string,
  w: WeaponDefinition | undefined,
): [string, string, number?][] | undefined {
  if (!w) return undefined;
  const mode = weaponMode(w);
  const calibre = weaponCalibre(id);
  const perShot =
    mode === "pellets" ? `${w.pellets} × ${w.damage}` : `${w.damage}`;
  const rate = 1000 / Math.max(1, w.cooldownMs);
  return [
    [
      mode === "thrown" ? "Blast damage" : "Damage",
      perShot,
      Math.min(1, (w.damage * (w.pellets ?? 1)) / 80),
    ],
    [
      "Fire rate",
      `${rate >= 10 ? rate.toFixed(0) : rate.toFixed(1)} / s`,
      Math.min(1, rate / 16),
    ],
    [
      mode === "melee" ? "Reach" : mode === "thrown" ? "Throw range" : "Range",
      `${w.rangeMeters} m`,
      Math.min(1, w.rangeMeters / 90),
    ],
    ...(calibre && calibre.supplyKind !== "charge"
      ? [
          ["Supply", calibre.shortLabel] as [string, string],
          [
            "Armour bypass",
            Math.round(calibre.characterArmorPenetration * 100) + "%",
            calibre.characterArmorPenetration,
          ] as [string, string, number],
        ]
      : []),
    calibre?.supplyKind === "magazine"
      ? ["Magazine", weaponMaxWholeShots(w.capacity, w.shotCost) + " rounds"]
      : [
          calibre?.supplyKind === "battery" ? "Battery cost" : "Energy cost",
          `${w.shotCost} / ${w.capacity}`,
          w.shotCost / w.capacity,
        ],
    ...(w.reloadMs
      ? [
          [
            "Reload",
            `${(w.reloadMs / 1000).toFixed(1)} s`,
            Math.min(1, w.reloadMs / 3500),
          ] as [string, string, number],
        ]
      : []),
    ...(w.stunMs
      ? [
          [
            "Stun",
            `${(w.stunMs / 1000).toFixed(1)} s`,
            Math.min(1, w.stunMs / 3000),
          ] as [string, string, number],
        ]
      : []),
    ...(w.blastRadiusM
      ? [
          [
            "Blast radius",
            `${w.blastRadiusM} m`,
            Math.min(1, w.blastRadiusM / 5),
          ] as [string, string, number],
        ]
      : []),
  ];
}
/** Fast path for facets and sorting without constructing tooltip statistics. */
export function itemCategory(d: InventoryDefinition): ItemCategory {
  return d.storage
    ? "Storage"
    : d.characterComponentId || d.wardrobeId
      ? "Armor"
      : d.category
        ? HANDHELD_TABS[d.category]
        : "Supplies";
}

export function supplyEffect(id: string) {
  if (Object.hasOwn(CONSUMABLE_EFFECTS, id)) return CONSUMABLE_EFFECTS[id];
  const refill = ammoRefillSpec(id);
  return refill?.supplyKind === "magazine"
    ? { kind: "reload_magazine" as const, calibreId: refill.calibreIds[0] }
    : undefined;
}

const PRESSURE_PIECES: Readonly<Record<string, [string, string]>> = {
  chest: ["Chest", "torso and arms"],
  legs: ["Legs", "legs"],
  gloves: ["Gloves", "hands"],
};
/** Inventory protection comes from the same rating used by EVA (`evaRating`). */
export function gearPurpose(d: InventoryDefinition) {
  const effect = supplyEffect(d.id);
  if (effect)
    return effect.kind === "heal_self"
      ? "Use on yourself"
      : "Use on compatible equipment";
  const rating = evaRating(d.id);
  if (rating) {
    if (rating.helmet) return "Helmet  ·  EVA visor, closes when the air goes";
    if (rating.pack) return "Back  ·  EVA jetpack and storage";
    if (rating.magBoots) return "Boots  ·  Magnetic grip aboard ship";
    if (d.equipSlot === "uniform") return "Uniform  ·  EVA pressure layer";
    const piece = PRESSURE_PIECES[d.equipSlot ?? ""];
    if (piece) return `${piece[0]}  ·  Seals ${piece[1]} for EVA`;
  }
  if (d.storage)
    return (
      d.storage.width +
      " × " +
      d.storage.height +
      " storage  ·  " +
      d.storage.maxMassKg +
      " kg payload"
    );
  return d.equipSlot ? "Fits " + d.equipSlot + " slot" : undefined;
}

const ARSENAL_CLASS: Readonly<Record<ArsenalWeight, string>> = {
  cloth: "Clothing, with no armour or pressure rating.",
  light: "Light armour for scouts and patrols.",
  medium: "Medium armour for general duty.",
  heavy: "Heavy armour with the thickest plates.",
};
function arsenalDescription(d: InventoryDefinition) {
  const part = crewWardrobeItem(d.wardrobeId ?? "")?.study?.id;
  const arsenal = part ? ARSENAL_PARTS[part] : undefined;
  if (!arsenal) return;
  const { family, slot, weight } = arsenal;
  const what =
    slot === "back"
      ? "A pack with secured compartments."
      : family === "liner"
        ? "A soft suit liner that shows at the joints under armour. No armour or pressure rating."
        : ARSENAL_CLASS[weight];
  return `${what} Compatible with either body type.`;
}

export function itemDescription(d: InventoryDefinition) {
  const supply = supplyEffect(d.id);
  if (supply?.kind === "reload_magazine")
    return (
      "A sealed refill for " +
      WEAPON_CALIBRES[supply.calibreId].label +
      " equipment. One pack refills one magazine."
    );
  const rating = evaRating(d.id);
  if (rating && d.equipSlot === "uniform")
    return "Wear in the uniform slot with a sealed helmet and EVA jetpack for vacuum protection.";
  if (rating?.helmet)
    return "Its visor opens and closes with H, and closes by itself when the air goes. A sealed suit and an EVA jetpack complete the protection.";
  if (rating?.pack)
    return "Wear on your back for EVA life support and propulsion. Check oxygen, battery and propellant in Vessel → EVA suit.";
  if (rating?.magBoots)
    return "Seals the feet as part of a full pressure set. Enable magnetic grip in Vessel → EVA suit while aboard.";
  const piece = rating && PRESSURE_PIECES[d.equipSlot ?? ""];
  if (piece)
    return `Seals the ${piece[1]}. With a visored helmet, the other sealed pieces and a jetpack it works as an EVA suit.`;

  const arsenal = arsenalDescription(d);
  if (arsenal) return arsenal;

  const archetype = d.characterComponentId?.split("-")[0] ?? "crew";
  return (
    descriptions[d.id] ??
    (d.category === "weapon"
      ? `${d.name} (${(d.role ?? "weapon").toLowerCase()}). Provisional server stats; every shot is resolved by the ship's authority.`
      : undefined) ??
    (d.category
      ? `${d.name} (${(d.role ?? d.category).toLowerCase()}). Held and equipped now; its use arrives in the next items batch.`
      : undefined) ??
    (d.equipSlot === "uniform"
      ? `A department crew jumpsuit (${d.name.toLowerCase()}). Worn under armour; the department colours show at the cuffs, collar and trim. Compatible with either body type.`
      : undefined) ??
    (d.wardrobeId
      ? `${d.name}. Standard-issue modular kit, independently fitted ${d.equipSlot === "back" ? "storage with secured compartments" : "protection with articulated fittings"}. Compatible with either body type.`
      : undefined) ??
    `${d.name} from the ${archetype} uniform. Independently fitted ${d.equipSlot === "back" ? "storage with secured compartments" : "protection with articulated fittings"} for a modular crew loadout. Compatible with either body type.`
  );
}

/** `weapon` is the instance's pinned weapon revision (X-2); revision 1 when omitted. */
export function itemDetails(
  d: InventoryDefinition,
  weapon: WeaponDefinition | undefined = weaponDefinitionOf({
    definitionId: d.id,
  }),
) {
  const category = itemCategory(d);
  /** Category line of the detail panel: the item's own data where it has a family. */
  const label = d.category
    ? HANDHELD_LABELS[d.category] + (d.role ? " · " + d.role : "")
    : category;
  const effect = supplyEffect(d.id);
  const usable = !d.category || !!weapon || !!effect;
  const description = itemDescription(d);
  const values: [string, string, number?][] = effect
    ? [
        [
          "Use",
          effect.kind === "heal_self"
            ? `Up to +${effect.healAmount} health`
            : effect.kind === "reload_magazine"
              ? WEAPON_CALIBRES[effect.calibreId].shortLabel
              : `Up to +${effect.energyAmount} energy`,
        ],
      ]
    : d.reservoir
      ? [
          ["Reservoir capacity", d.reservoir.capacityLitres + " L"],
          ["Contents", d.reservoir.liquidType],
        ]
      : (weaponStats(d.id, weapon) ??
        (d.category
          ? [
              ["Use", "Not yet usable"],
              ["Hold", d.twoHanded ? "Two hands" : "One hand"],
            ]
          : d.storage
            ? [
                ["Grid capacity", d.storage.width + " × " + d.storage.height],
                ["Payload", d.storage.maxMassKg + " kg"],
              ]
            : []));
  if (!weapon) {
    if (d.equipSlot) values.push(["Equipment slot", d.equipSlot]);
    values.push(["Footprint", d.width + " × " + d.height]);
  }
  return {
    category,
    label,
    usable,
    description,
    stats: values.map(
      ([label, value, fraction]) => ({ label, value, fraction }) as Stat,
    ),
    rarity: itemRarity(d.id),
  };
}

/** Wrap detail text once so height calculation and rendering share the exact lines. */
export function wrapDetailLines(
  ui: CanvasUI,
  text: string,
  width: number,
  size: number,
): string[] {
  if (typeof ui.wrap === "function") return ui.wrap(text, width, size);
  const lines: string[] = [];
  let line = "";
  ui.ctx.font = canvasFont(size);
  for (const word of text.split(" ")) {
    if (line && ui.ctx.measureText(line + word).width > width) {
      lines.push(line);
      line = "";
    }
    line += word + " ";
  }
  lines.push(line);
  return lines;
}

/** Noninteractive hover card; it never steals a grid's hit targets. */
export function drawItemTooltip(
  ui: CanvasUI,
  d: InventoryDefinition,
  anchor: Rect,
  icon: (ui: CanvasUI, d: InventoryDefinition, r: Rect) => void,
  weapon: WeaponDefinition | undefined = weaponDefinitionOf({
    definitionId: d.id,
  }),
  hasActions = false,
) {
  const data = itemDetails(d, weapon),
    color = ITEM_RARITY_PALETTES[data.rarity],
    w = Math.min(360, ui.width - 20);
  const title = d.name.toUpperCase(),
    titleWidth = w - 128;
  const titleLines = wrapDetailLines(ui, title, titleWidth, 17);
  const titleHeight = titleLines.length * (17 + 6);
  const descriptionY = Math.max(138, 18 + titleHeight + 43);
  const descriptionLines = wrapDetailLines(ui, data.description, w - 32, 13);
  const statsY = descriptionY + descriptionLines.length * (13 + 6) + 16;
  const h = statsY + data.stats.length * 27 + 74;
  const zoom = Math.min(1, (ui.height - 16) / h);
  const right = anchor.x + anchor.w + 12;
  const r = {
    x: Math.max(
      8,
      right + w * zoom < ui.width - 8 ? right : anchor.x - w * zoom - 12,
    ),
    y: Math.max(8, Math.min(anchor.y, ui.height - h * zoom - 10)),
    w,
    h,
  };
  const c = ui.ctx;
  c.save();
  c.translate(r.x * (1 - zoom), r.y * (1 - zoom));
  c.scale(zoom, zoom);
  drawItemFrame(ui, r, { rarity: data.rarity });
  c.fillStyle = "rgba(2,12,27,.97)";
  c.fillRect(r.x + 9, r.y + 9, w - 18, h - 18);
  const image = { x: r.x + 14, y: r.y + 14, w: 94, h: 110 };
  drawItemFrame(ui, image, { rarity: data.rarity });
  icon(ui, d, { x: image.x + 5, y: image.y + 5, w: 84, h: 100 });
  titleLines.forEach((line, i) => {
    ui.text(line, r.x + 118, r.y + 18 + i * (17 + 6), 17, color.edge);
  });
  const categoryY = r.y + 18 + titleHeight + 2;
  ui.text(
    data.label.toUpperCase(),
    r.x + 118,
    categoryY,
    12,
    data.usable ? palette.blue : palette.gold,
    titleWidth,
  );
  const badge = {
    x: r.x + 118,
    y: categoryY + 19,
    w: Math.min(titleWidth, 94),
    h: 19,
  };
  c.strokeStyle = color.edge;
  c.fillStyle = color.wash;
  c.fillRect(badge.x, badge.y, badge.w, badge.h);
  c.strokeRect(badge.x + 0.5, badge.y + 0.5, badge.w - 1, badge.h - 1);
  ui.text(
    color.label.toUpperCase(),
    badge.x + 6,
    badge.y + 3,
    11,
    color.bright,
    badge.w - 12,
  );
  descriptionLines.forEach((line, i) => {
    ui.text(
      line,
      r.x + 16,
      r.y + descriptionY + i * (13 + 6),
      13,
      palette.muted,
    );
  });
  const top = r.y + statsY;
  data.stats.forEach((stat, i) => {
    const y = top + i * 27;
    ui.text(stat.label, r.x + 16, y, 12, palette.muted, 108);
    if (stat.fraction !== undefined)
      ui.bar({ x: r.x + 125, y: y + 2, w: w - 205, h: 8 }, stat.fraction);
    const valueWidth =
      stat.fraction === undefined ? Math.min(136, w - 145) : 62;
    ui.text(
      stat.value,
      r.x + w - valueWidth - 12,
      y,
      12,
      palette.text,
      valueWidth,
    );
  });
  const y = top + data.stats.length * 27;
  c.fillStyle = "#2676a877";
  c.fillRect(r.x + 16, y + 4, w - 32, 1);
  ui.text(`${d.massKg} kg`, r.x + 17, y + 15, 13, palette.muted);
  ui.text(
    gearPurpose(d) ?? data.category,
    r.x + 91,
    y + 16,
    12,
    color.edge,
    w - 108,
  );
  ui.text(
    hasActions
      ? "Right-click or press Enter for item actions"
      : weapon
        ? "Provisional server stats"
        : "Item specifications",
    r.x + 17,
    y + 37,
    12,
    palette.muted,
    w - 34,
  );
  c.restore();
}
