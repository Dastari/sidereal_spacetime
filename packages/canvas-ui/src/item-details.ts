import { gradeMark } from "@sidereal/content/material-stock";
import { armorRatingForDefinition } from "@sidereal/content/armor-rating";
import {
  isJumpDrivePart,
  QUANTUM_FUEL_CANISTER_L,
} from "@sidereal/content/jump-parts";
import { QUANTUM_CANISTER_ID } from "@sidereal/content/quantum-canister";
import { bodyLamps } from "@sidereal/content/body-lamps";
import { gunLookText } from "@sidereal/content/gun-looks";
import { silencerItem } from "@sidereal/content/silencers";
import { shipCoverItem } from "@sidereal/content/ship-covers";
import {
  ammoRefillSpec,
  WEAPON_CALIBRES,
  weaponCalibre,
  weaponMaxWholeShots,
} from "@sidereal/content/weapon-ammunition";
import {
  LAW,
  substance,
  type Substance,
  type SubstanceFigures,
} from "@sidereal/content/contraband";
import { provision } from "@sidereal/content/provisions";
import { shipPart, shipPartSize } from "@sidereal/content/ship-part-items";
import {
  ARSENAL_PARTS,
  type ArsenalWeight,
} from "@sidereal/content/crew-arsenal";
import {
  crewWardrobeItem,
  evaRating,
  radiationProtection,
} from "@sidereal/content/crew-wardrobe";
import { CONSUMABLE_EFFECTS } from "@sidereal/content/consumables";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { weaponMode, type WeaponDefinition } from "@sidereal/content/weapons";
import {
  type ItemInstanceRef,
  itemHoldOf,
  itemRollOf,
  viewerLevel,
  weaponDefinitionOf,
  type ItemRollView,
} from "@sidereal/content/item-presentation";
import { droneSpecFor, isDroneItemId } from "@sidereal/content/drone-rules";
import {
  bindRule,
  ITEM_STATS,
  uniqueQuality,
  type ItemStat,
} from "@sidereal/content/item-rolls";
import { ITEM_EFFECTS } from "@sidereal/content/item-effects";
import { mountTraceRange } from "@sidereal/sim/ship-defense";
import { MINING } from "@sidereal/content/asteroid-fields";
import { miningChunkDurationMicros } from "@sidereal/sim/mining";
import {
  requiredLevel,
  rollModel,
  statFigure,
  uniqueModel,
} from "@sidereal/sim/item-rolls";
import { drawSurface } from "./kit/display/card";
import { drawHintRow } from "./kit/display/input-hint";
import {
  clampLines,
  drawSeparator,
  drawText,
  textWidth,
  nameText,
} from "./kit/display/text";
import { placePopup, popupPanel, type PopupSide } from "./kit/overlays/place";
import { ITEM_RARITY_PALETTES, itemRarity } from "./item-frame";
import type { Rect } from "./layout";
import { drawRarity } from "./slot-grid";
import { tractorFacts } from "@sidereal/content/part-purposes";
import { palette, type CanvasUI } from "./toolkit";

export const ITEM_CATEGORIES = [
  "All",
  "Weapons",
  "Armour",
  "Tools",
  "Supplies",
  "Storage",
] as const;
export type ItemCategory = (typeof ITEM_CATEGORIES)[number];
type Stat = { label: string; value: string };
const descriptions: Record<string, string> = {
  "compact-pistol":
    "A compact sidearm built for close quarters aboard crowded ships. A dependable companion on an uncertain deck.",
  "heavy-handgun":
    "A reinforced heavy sidearm with a substantial power chamber. Built to stop a threat before it closes the gap.",
  carbine:
    "A versatile frontier carbine with a stabilised receiver and compact stock. Balanced for patrols and boarding operations.",
  "long-rifle":
    "A precision survey rifle with an extended barrel and optical sight. Designed for deliberate fire across open terrain.",
  scanner:
    "A handheld survey instrument for inspecting unfamiliar materials and searching for useful signatures.",
  "plasma-cutter":
    "A rugged industrial cutter that concentrates energy at its working tip. A salvage crew's essential workshop tool.",
  medkit:
    "A palm-sized treatment plate. Its two wings part and a warm gel lens closes wounds through clothing.",
  "medkit-ampoule":
    "A single dose in a palm injector. Press it against a leg or an arm and carry on.",
  "medkit-cuff":
    "A treatment band that closes round the forearm. It takes longer than the plate and restores more.",
  "power-cell":
    "A replaceable energy cell with protected contacts and a durable transport shell.",
  "field-pack":
    "A practical expedition backpack with reinforced compartments for tools and supplies. Contents travel with the pack.",
  "wardrobe-basic-jumpsuit":
    "A plain crew jumpsuit in your own colours. Everyday clothing with no armour or pressure rating. Fits either body type and wears under other gear.",
  "wardrobe-basic-deck-boots":
    "Plain soft-soled boots for walking the deck, in your own colours. No armour and no magnetic grip.",
  "resource-canister":
    "Fuel for the engines of a ship, in a sealed canister. Aboard, the Ship systems window fills the tank from it.",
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
/** A weapon's own numbers from content/weapons.ts. The balance table is on the wiki. */
function weaponStats(
  id: string,
  w: WeaponDefinition | undefined,
): [string, string][] | undefined {
  if (!w) return undefined;
  const mode = weaponMode(w);
  const calibre = weaponCalibre(id);
  const rate = 1000 / Math.max(1, w.cooldownMs);
  const damage = Math.round(w.damage * 10) / 10;
  const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  const stats: [string, string][] = [
    [
      mode === "thrown" ? "Blast damage" : "Damage",
      mode === "pellets" ? `${w.pellets} × ${damage}` : `${damage}`,
    ],
    ["Fire rate", `${rate >= 10 ? rate.toFixed(0) : rate.toFixed(1)} / s`],
    [
      mode === "melee" ? "Reach" : mode === "thrown" ? "Throw range" : "Range",
      `${w.rangeMeters} m`,
    ],
  ];
  if (calibre && calibre.supplyKind !== "charge")
    stats.push(
      ["Supply", nameText(calibre.shortLabel)],
      [
        "Armour bypass",
        Math.round(calibre.characterArmorPenetration * 100) + "%",
      ],
    );
  stats.push(
    calibre?.supplyKind === "magazine"
      ? ["Magazine", weaponMaxWholeShots(w.capacity, w.shotCost) + " rounds"]
      : [
          calibre?.supplyKind === "battery" ? "Battery cost" : "Energy cost",
          `${w.shotCost} / ${w.capacity}`,
        ],
  );
  if (w.spinUpMs) stats.push(["Spin-up", seconds(w.spinUpMs)]);
  if (w.reloadMs) stats.push(["Reload", seconds(w.reloadMs)]);
  if (w.stunMs) stats.push(["Stun", seconds(w.stunMs)]);
  if (w.blastRadiusM) stats.push(["Blast radius", `${w.blastRadiusM} m`]);
  return stats;
}
/** Fast path for facets and sorting without constructing tooltip statistics. */
export function itemCategory(d: InventoryDefinition): ItemCategory {
  return d.storage
    ? "Storage"
    : d.characterComponentId || d.wardrobeId
      ? "Armour"
      : d.category
        ? HANDHELD_TABS[d.category]
        : "Supplies";
}

/** Used on oneself with one press; anything else asks for a target first. */
export const usedAtOnce = (id: string) => {
  const kind = supplyEffect(id)?.kind;
  return (
    !!kind &&
    ["heal_self", "substance", "suit_oxygen", "ship_air"].includes(kind)
  );
};
const time = (ms: number) =>
  ms % 60_000
    ? `${Math.floor(ms / 60_000)} min ${(ms % 60_000) / 1000} s`
    : `${ms / 60_000} min`;
/** What one bottle does and what it costs, for the card. */
function substanceStats(s: Substance): [string, string][] {
  const words = (f: SubstanceFigures, after: string) =>
    (
      [
        ["Stuns", f.stun, "shorter", "longer"],
        ["Health returns", f.recovery, "faster", "slower"],
        ["Reload", f.reload, "faster", "slower"],
      ] as const
    ).flatMap(([label, value, better, worse]): [string, string][] =>
      value
        ? [
            [
              label + after,
              label === "Health returns" && value <= -100
                ? "Not at all"
                : `${Math.abs(value)}% ${value > 0 ? better : worse}`,
            ],
          ]
        : [],
    );
  return [
    ["Boost", time(s.boostMs)],
    ...words(s.boost, ""),
    ["Comedown", time(s.comedownMs)],
    ...words(s.comedown, ", comedown"),
  ];
}
export function supplyEffect(id: string) {
  if (Object.hasOwn(CONSUMABLE_EFFECTS, id)) return CONSUMABLE_EFFECTS[id];
  const refill = ammoRefillSpec(id);
  return refill?.supplyKind === "magazine"
    ? { kind: "reload_magazine" as const, calibreId: refill.calibreIds[0] }
    : undefined;
}

/** What a worn piece seals, in the words of the item text. */
const PRESSURE_PIECES: Readonly<Record<string, string>> = {
  chest: "torso and arms",
  legs: "legs",
  gloves: "hands",
};
const sentence = (text: string) => text[0].toUpperCase() + text.slice(1);
const article = (role: string) => {
  const text = role.split(" · ")[0].toLowerCase();
  return (/^[aeiou]/.test(text) ? "An " : "A ") + text;
};

const ARSENAL_CLASS: Readonly<Record<ArsenalWeight, string>> = {
  cloth: "Clothing, with no armour or pressure rating.",
  light: "Light armour for scouts and patrols.",
  medium: "Medium armour for general duty.",
  heavy: "Heavy armour with the thickest plates.",
};
const NECKWEAR =
  "Neckwear, worn with any hat and hidden under a sealed helmet. No armour or pressure rating.";
function arsenalDescription(d: InventoryDefinition) {
  const part = crewWardrobeItem(d.wardrobeId ?? "")?.study?.id;
  const arsenal = part ? ARSENAL_PARTS[part] : undefined;
  if (!arsenal) return;
  const { family, slot, weight } = arsenal;
  const what =
    slot === "back"
      ? "A pack with secured compartments."
      : slot === "neck"
        ? NECKWEAR
        : family === "liner"
          ? "A soft suit liner that shows at the joints under armour. No armour or pressure rating."
          : ARSENAL_CLASS[weight];
  return `${what} Compatible with either body type.`;
}

export function itemDescription(d: InventoryDefinition) {
  const text = plainDescription(d);
  return bodyLamps({ helmet: d.id, hand: d.id }).length
    ? `${text} Its lamp goes on with L. It also shows you to guards, cameras and drones, most of all in the dark.`
    : text;
}
function plainDescription(d: InventoryDefinition) {
  const supply = supplyEffect(d.id);
  if (supply?.kind === "reload_magazine")
    return (
      "A sealed refill for " +
      WEAPON_CALIBRES[supply.calibreId].label +
      " equipment. One pack refills one magazine."
    );
  if (supply?.kind === "ship_air")
    return supply.service === "water"
      ? "Made from water ice. Add it to the ship’s recycler for the crew, cooling and oxygen maker."
      : "For hull repairs or servicing the most worn air filter aboard. Each service uses one kit.";
  if (supply?.kind === "suit_oxygen")
    return "Fills the oxygen of the space suit you wear, in space as well as aboard. One is used up each time.";
  const banned = substance(d.id);
  if (banned)
    return `${banned.about} Banned at ${LAW.bannedAt}: the ${LAW.name} takes it away.`;
  const eatable = provision(d.id);
  if (eatable) return eatable.about;
  const silencer = silencerItem(d.id);
  if (silencer)
    return `${silencer.about} Shots are quiet and show no flash. Put it on the gun to fit it.`;
  const cover = shipCoverItem(d.id);
  if (cover)
    return `${cover.about} For the look only. Aboard your own ship, fit it in the ship systems window.`;
  const part = shipPart(d.id);
  if (part?.tool?.kind === "mining")
    return `Cuts ore out of asteroids. Have it built onto the roof of your ship at the Ship Hall. It gets hot, so the ship may need another radiator, and a cargo crate to put the ore in.`;
  if (part?.tool?.kind === "tractor")
    return `Pulls floating ore, scrap and crates into the cargo crates of your ship. Have it built onto the roof at the Ship Hall.`;
  if (part)
    return isJumpDrivePart(part.id)
      ? `${d.role}. Too heavy for a crate: it waits at the freight counter of a station until you build it in.`
      : `${d.role}. Too heavy to carry: it travels in the cargo containers of a ship.`;
  if (d.id === QUANTUM_CANISTER_ID)
    return "Pour it into the tank of a jump drive, in the ship systems window. It is used up.";
  const rating = evaRating(d.id);
  if (rating && d.equipSlot === "uniform")
    return "Wear in the uniform slot with a sealed helmet and EVA jetpack for vacuum protection.";
  if (rating?.helmet)
    return "Its visor opens and closes with H, and closes by itself when the air goes. A sealed suit and an EVA jetpack complete the protection.";
  if (rating?.pack)
    return "Wear on your back for EVA life support and propulsion. Check oxygen, battery and propellant in Character → Vitals → EVA suit.";
  if (rating?.magBoots)
    return "Seals the feet as part of a full pressure set. Enable magnetic grip in Character → Vitals → EVA suit while aboard.";
  const piece = rating && PRESSURE_PIECES[d.equipSlot ?? ""];
  if (piece)
    return `Seals the ${piece}. With a visored helmet, the other sealed pieces and a jetpack it works as an EVA suit.`;

  const arsenal = arsenalDescription(d);
  if (arsenal) return arsenal;
  return (
    descriptions[d.id] ??
    (d.category === "weapon"
      ? `${article(d.role ?? "standard")} weapon.`
      : undefined) ??
    (d.category
      ? d.equipSlot
        ? `${article(d.role ?? d.category)} item. You can hold it, but it has no action yet.`
        : `${d.role ?? sentence(d.category)}.`
      : undefined) ??
    (!d.equipSlot && d.role ? `${d.role}.` : undefined) ??
    (d.equipSlot === "neck"
      ? `${NECKWEAR} Fits either body type.`
      : undefined) ??
    (d.equipSlot === "uniform"
      ? "Crew jumpsuit, worn under armour. Fits either body type."
      : undefined) ??
    (d.equipSlot === "back"
      ? "Pack with secured compartments. Fits either body type."
      : "Protective gear, worn on its own or as part of a set. Fits either body type.")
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
  const part = shipPart(d.id);
  const plain = provision(d.id) ?? substance(d.id) ?? part;
  // The card says "Standard issue" of an item without a roll, so it is no name for a model here.
  const role = d.role === "Standard issue" ? undefined : d.role;
  const label = d.category
    ? HANDHELD_LABELS[d.category] + (role ? " · " + role : "")
    : plain
      ? d.role!
      : category;
  const { tool, heat } = part ?? {};
  const effect = supplyEffect(d.id);
  const usable = (!d.category && !plain) || !!weapon || !!effect;
  const description = itemDescription(d);
  const drink = substance(d.id);
  const values: [string, string][] = drink
    ? substanceStats(drink)
    : effect && effect.kind !== "substance"
      ? [
          [
            "Use",
            effect.kind === "heal_self"
              ? `Up to +${effect.healAmount} health`
              : effect.kind === "reload_magazine"
                ? WEAPON_CALIBRES[effect.calibreId].shortLabel
                : effect.kind === "ship_air"
                  ? effect.label
                  : effect.kind === "suit_oxygen"
                    ? `+${effect.litres} l suit oxygen`
                    : `Up to +${effect.energyAmount} energy`,
          ],
          ...(effect.kind === "heal_self"
            ? ([
                ["Time to use", effect.useMs / 1000 + " s"],
                ["Wait after use", effect.waitMs / 1000 + " s"],
              ] as [string, string][])
            : []),
        ]
      : d.reservoir
        ? [
            ["Holds", d.reservoir.capacityLitres + " L"],
            [
              "Contents",
              d.reservoir.liquidType[0]!.toUpperCase() +
                d.reservoir.liquidType.slice(1),
            ],
          ]
        : (weaponStats(d.id, weapon) ??
          (d.id === QUANTUM_CANISTER_ID
            ? [["Holds", `${QUANTUM_FUEL_CANISTER_L} l of quantum fuel`]]
            : tool
              ? ([
                  ["Range", tool.rangeM + " m"],
                  ...(part ? tractorFacts(part) : []),
                  ...(tool.kind === "mining"
                    ? [
                        [
                          "Cuts",
                          `about ${Math.round((60e6 * MINING.chunkUnits) / Number(miningChunkDurationMicros(tool.rateKgPerS, 1, MINING.chunkUnits, MINING)))} kg a minute`,
                        ],
                      ]
                    : []),
                  ...(heat ? [["Heat", heat.activeKw + " kW"]] : []),
                ] as [string, string][])
              : part
                ? [["Use", "Built into a ship"]]
                : plain
                  ? [["Use", "Not yet usable"]]
                  : d.category
                    ? [
                        ["Use", "Not yet usable"],
                        ["Hold", d.twoHanded ? "Two hands" : "One hand"],
                      ]
                    : d.storage
                      ? [
                          [
                            "Grid capacity",
                            d.storage.width + " × " + d.storage.height,
                          ],
                          ["Payload", d.storage.maxMassKg + " kg"],
                        ]
                      : []));
  if (part?.weapon)
    values.unshift(["Range", mountTraceRange(part.weapon) + " m"]);
  if (evaRating(d.id) && (d.equipSlot === "uniform" || d.equipSlot === "chest"))
    values.push(["Radiation protection", radiationProtection(d.id) + "%"]);
  const stops =
    d.equipSlot && !d.category
      ? armorRatingForDefinition(d.id, d.equipSlot)
      : 0;
  if (stops)
    values.push(["Stops of a hit", `${Number((stops * 100).toFixed(1))}%`]);
  const size = shipPartSize(d.id);
  if (size)
    values.push(
      ["Covers", size.tiles],
      ["Real size", size.metres],
      ["Real height", size.high],
    );
  if (!weapon) {
    if (d.equipSlot) values.push(["Equipment slot", d.equipSlot]);
    values.push(["Footprint", d.width + " × " + d.height]);
  }
  return {
    category,
    label,
    usable,
    description,
    stats: values.map(([label, value]): Stat => ({ label, value })),
  };
}

/** The level a rolled item needs and the player does not have, or 0. The server decides it again. */
export function missingLevel(
  roll: Pick<ItemRollView, "itemLevel"> | undefined,
) {
  const needed = roll ? requiredLevel(roll.itemLevel) : 0;
  return needed > (viewerLevel() ?? needed) ? needed : 0;
}
/** Why the player cannot put this item on yet, or undefined. */
export function levelRefusal(item: ItemInstanceRef) {
  const needed = missingLevel(itemRollOf(item));
  return needed
    ? `Needs level ${needed}. You are level ${viewerLevel()}`
    : undefined;
}
/** Level and stats of one real item, in the words of the card. A model that can roll but has no roll
 * is standard issue; anything else gets no line. */
function itemRollText(
  d: InventoryDefinition,
  roll: ItemRollView | undefined,
  real: boolean,
) {
  if (isDroneItemId(d.id)) {
    const spec = droneSpecFor(roll?.quality ?? "common", roll?.itemLevel ?? 1);
    const needed = requiredLevel(spec.itemLevel);
    return {
      level: roll
        ? `Item level ${spec.itemLevel}` +
          (needed > 1 ? ` · Needs level ${needed}` : "")
        : real
          ? "Standard issue"
          : "Item level 1",
      maker: roll?.makerName ?? "",
      special: [],
      effects: [
        `Carries ${spec.carryItems} ${spec.carryItems === 1 ? "item" : "items"} per trip`,
        `Speed ${spec.speedMs} m/s · Weld ${spec.weldSecondsPerItem} s/item`,
        `Battery ${spec.workSeconds} s work / ${spec.chargeSeconds} s charge`,
      ],
    };
  }
  if (!roll)
    return real && (rollModel(d.id) || uniqueModel(d.id))
      ? { level: "Standard issue", effects: [], special: [], maker: "" }
      : undefined;
  const needed = requiredLevel(roll.itemLevel);
  return {
    level:
      `Item level ${roll.itemLevel}` +
      (needed > 1 ? ` · Needs level ${needed}` : ""),
    maker: roll.makerName,
    special: (roll.effects ?? []).map(
      (id) => `${ITEM_EFFECTS[id].label}: ${ITEM_EFFECTS[id].text}`,
    ),
    effects: (Object.keys(ITEM_STATS) as ItemStat[]).flatMap((stat) => {
      const figure = statFigure(stat, roll.points[stat] ?? 0),
        { unit, label } = ITEM_STATS[stat];
      return figure ? [`+${figure}${unit} ${label}`] : [];
    }),
  };
}
/** The worn item it would replace, and what would change. */
export interface ItemComparison {
  readonly name: string;
  readonly rows: readonly {
    readonly label: string;
    readonly before: string;
    readonly value: string;
    readonly tone: "neutral" | "success" | "danger";
  }[];
}
/** Lines of a comparison in the card; the shop shows them all. */
const COMPARED = 6;
export interface ItemCardOptions {
  readonly compare?: ItemComparison;
  /** The item itself. Without it the card shows the model only. */
  readonly itemId?: string;
  /** A receipt describes a real item without sharing its private key. */
  readonly snapshot?: boolean;
  /** Its roll, where it is not one of the player's items. */
  readonly roll?: ItemRollView;
  /** Not made yet: lines after the certain figures of `roll`. */
  readonly promise?: readonly string[];
  readonly icon: (ui: CanvasUI, d: InventoryDefinition, r: Rect) => void;
  readonly weapon?: WeaponDefinition;
  readonly quantity?: number;
  readonly grade?: number;
  /** Keys that act on the item, for the control in use. */
  readonly hints?: Parameters<typeof drawHintRow>[2];
}
const CARD_PAD = 16;
export const ITEM_CARD_WIDTH = 344;
const SPLIT_GAP = 24;

/** Everything about one item, for the hover card and the touch details. Lay it out
 * once, place it by `height`, then `draw` it. `room` limits the description. A `split` card is low
 * and wide: what the item is on the left, its figures on the right. */
export function itemCard(
  ui: CanvasUI,
  d: InventoryDefinition,
  width: number,
  options: ItemCardOptions,
  room = Infinity,
  split = false,
) {
  const data = itemDetails(d, options.weapon);
  const roll = options.snapshot
    ? options.roll
    : (options.roll ?? itemRollOf({ id: options.itemId, definitionId: d.id }));
  const own = itemRollText(d, roll, !!(options.itemId || options.snapshot));
  const quality = roll?.quality ?? itemRarity(d.id);
  const inner = split
    ? (width - CARD_PAD * 2 - SPLIT_GAP) / 2
    : width - CARD_PAD * 2;
  const look = gunLookText(roll ?? {});
  const name = clampLines(
    ui,
    nameText(
      look.mark
        ? `${d.name}, ${look.mark}`
        : d.name + gradeMark(d.id, options.grade),
    ),
    inner - 78,
    2,
    20,
    "label",
  ).lines;
  const quantity = options.quantity ?? 1;
  const mass =
    quantity > 1
      ? `${Number((d.massKg * quantity).toFixed(2))} kg`
      : `${d.massKg} kg`;
  const facts = [
    ...data.stats.filter((s) => s.label !== "Footprint"),
    ...(options.weapon && d.equipSlot
      ? [{ label: "Equipment slot", value: d.equipSlot }]
      : []),
    { label: quantity > 1 ? "Stack mass" : "Mass", value: mass },
    // The real size of a ship part stands above; this is its place in a crate.
    {
      label: shipPartSize(d.id) ? "In a crate" : "Size",
      value: `${d.width} × ${d.height}`,
    },
    ...(quantity > 1 ? [{ label: "Quantity", value: String(quantity) }] : []),
    ...(own?.maker ? [{ label: "Made by", value: nameText(own.maker) }] : []),
    ...(look.colours ? [{ label: "Colours", value: look.colours }] : []),
    ...(roll?.silenced ? [{ label: "Muzzle", value: "Silencer" }] : []),
  ].map((f) =>
    f.label === "Equipment slot"
      ? { label: "Slot", value: sentence(f.value) }
      : f,
  );
  const fits = (columns: number) =>
    facts.every(
      (f) =>
        Math.max(textWidth(ui, f.label, 13), textWidth(ui, f.value, 16)) <=
        inner / columns - 10,
    );
  const columns = fits(3) ? 3 : 2;
  const rarity =
    quality === "common"
      ? ""
      : ITEM_RARITY_PALETTES[quality].label +
        // Not on a copy from before its source: that one is standard issue.
        (roll && uniqueQuality(d.id) ? " · Unique" : "");
  const headBase =
    name.length * 23 + 2 + (rarity ? 19 : 0) + 19 + (own ? 19 : 0);
  const hold = options.snapshot
      ? undefined
      : itemHoldOf({ id: options.itemId, definitionId: d.id }),
    rule = bindRule(d.id, roll?.quality);
  const binding =
    hold === "bound"
      ? "Bound to you"
      : hold === "test"
        ? "Test item: goes back when you leave"
        : rule === "equip"
          ? "Binds to you when you put it on"
          : rule === "pickup"
            ? "Binds to you when you pick it up or put it on"
            : "";
  const headH = Math.max(64, headBase + 1 + (binding ? 19 : 0));
  const effects = [
    ...[...(own?.effects ?? []), ...(options.promise ?? [])].flatMap((text) =>
      clampLines(ui, text, inner, 2, 15, "label").lines.map((line) => ({
        line,
        color: palette.green,
      })),
    ),
    ...(own?.special ?? []).flatMap((text) =>
      clampLines(ui, text, inner, 4, 15, "label").lines.map((line) => ({
        line,
        color: palette.gold,
      })),
    ),
  ];
  const effectsH = effects.length ? effects.length * 21 + 13 : 0;
  const compared = options.compare?.rows.slice(0, COMPARED) ?? [];
  const compareH = options.compare ? compared.length * 21 + 34 : 0;
  const factsH = Math.ceil(facts.length / columns) * 43 + 5 + compareH;
  const hintsH = options.hints?.length ? 35 : 0;
  // A split card has no line under the effects.
  const leftH = headH + 13 + effectsH - (split && effectsH ? 13 : 0);
  const rightH = factsH + 13 + hintsH;
  const fixed = CARD_PAD * 2 + rightH + (split ? 0 : leftH);
  const lines = Math.min(6, Math.floor((room - fixed) / 20));
  const about =
    lines > 0 ? clampLines(ui, data.description, inner, lines, 14).lines : [];
  const height = Math.max(
    fixed + about.length * 20,
    split ? CARD_PAD * 2 + leftH : 0,
  );
  return {
    height,
    draw(r: Rect) {
      let x = r.x + CARD_PAD;
      let y = r.y + CARD_PAD;
      const art = { x, y, w: 64, h: 64 };
      drawSurface(ui, art, { kind: "inset" });
      drawRarity(ui, art, quality, { cut: 9 });
      options.icon(ui, d, { x: x + 5, y: y + 5, w: 54, h: 54 });
      name.forEach((line, i) =>
        drawText(ui, line, x + 78, y + i * 23, {
          size: 20,
          color: palette.text,
          width: inner - 78,
        }),
      );
      const type = y + name.length * 23 + 2 + (rarity ? 19 : 0);
      if (rarity)
        drawText(ui, rarity, x + 78, type - 19, {
          size: 15,
          color: ITEM_RARITY_PALETTES[quality].edge,
          width: inner - 78,
        });
      drawText(ui, data.label, x + 78, type, {
        size: 14,
        color: data.usable ? palette.blue : palette.gold,
        width: inner - 78,
      });
      if (own)
        drawText(ui, own.level, x + 78, type + 19, {
          size: 14,
          color: missingLevel(roll) ? palette.red : palette.muted,
          width: inner - 78,
        });
      if (binding)
        drawText(ui, binding, x + 78, y + headBase, {
          size: 14,
          color: hold === "bound" ? palette.gold : palette.muted,
          width: inner - 78,
        });
      y += headH;
      const rule = () => {
        drawSeparator(ui, { x, y: y + 6, w: inner, h: 1 });
        y += 13;
      };
      rule();
      if (effects.length) {
        for (const { line, color } of effects) {
          drawText(ui, line, x, y, { size: 15, color });
          y += 21;
        }
        if (!split) rule();
      }
      if (split) {
        x += inner + SPLIT_GAP;
        y = r.y + CARD_PAD;
        const line = { x: x - SPLIT_GAP / 2, y, w: 1, h: r.h - CARD_PAD * 2 };
        drawSeparator(ui, line, { vertical: true });
      }
      facts.forEach((fact, i) => {
        const fx = x + (i % columns) * (inner / columns);
        const fy = y + 2 + Math.floor(i / columns) * 43;
        const w = inner / columns - 8;
        drawText(ui, fact.label, fx, fy, {
          size: 13,
          color: palette.muted,
          width: w,
        });
        drawText(ui, fact.value, fx, fy + 16, {
          size: 16,
          color: palette.text,
          width: w,
        });
      });
      if (options.compare) {
        let cy = y + factsH - compareH + 6;
        drawText(
          ui,
          (compared.length ? "Instead of your " : "As good as your ") +
            nameText(options.compare.name),
          x,
          cy,
          { size: 14, color: palette.muted, width: inner },
        );
        cy += 23;
        for (const row of compared) {
          const color = row.tone === "success" ? palette.green : palette.red;
          drawText(ui, row.label, x, cy, {
            size: 15,
            color,
            width: inner * 0.55,
          });
          drawText(ui, `${row.before} → ${row.value}`, x + inner, cy, {
            size: 15,
            color,
            align: "right",
            width: inner * 0.45,
          });
          cy += 21;
        }
      }
      y += factsH;
      rule();
      for (const line of about) {
        drawText(ui, line, x, y, {
          size: 14,
          face: "body",
          color: palette.muted,
        });
        y += 20;
      }
      if (options.hints?.length)
        drawHintRow(ui, { x, y: y + 9, w: inner, h: 22 }, options.hints);
    },
  };
}

/** Item details beside whatever shows the item. It has no controls, so it never
 * takes a click meant for the grid. */
export function drawItemTooltip(
  ui: CanvasUI,
  d: InventoryDefinition,
  anchor: Rect,
  options: ItemCardOptions,
  side: PopupSide = "right",
) {
  const room = ui.height - 16;
  let w = Math.min(ITEM_CARD_WIDTH, ui.width - 16),
    card = itemCard(ui, d, w, options, room);
  // A phone lying flat is too low for all the lines of a good weapon.
  if (card.height > room && ui.width > ITEM_CARD_WIDTH * 1.6) {
    w = Math.min(ITEM_CARD_WIDTH * 2, ui.width - 16);
    card = itemCard(ui, d, w, options, room, true);
  }
  const placed = placePopup(
    anchor,
    { w, h: card.height },
    { x: 0, y: 0, w: ui.width, h: ui.height },
    { side, align: "start", gap: 10 },
  );
  popupPanel(ui, placed.rect);
  card.draw(placed.rect);
}
