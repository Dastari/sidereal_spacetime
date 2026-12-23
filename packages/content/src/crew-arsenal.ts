import {
  characterComponent,
  characterComponentImageUrl,
  type CharacterEquipmentSlot,
} from "./character-components";
import type { StudyPart } from "./crew-study";
import type { StudyWearable } from "./crew-study-equipment";
import armor from "./crew-arsenal-armor.catalog.json";
import clothing from "./crew-arsenal-clothing.catalog.json";
import looks from "./crew-arsenal-looks.catalog.json";
import standard from "./crew-arsenal-standard.catalog.json";
import epics from "./crew-arsenal-epics.catalog.json";
import { factionIssueCatalogues, type CheckBand } from "./faction-issue";
import { SIGNATURE_MODELS, signatureCatalogue } from "./faction-signatures";
import type { UniqueFaction } from "./faction-uniques";
import type { ShipThemeId } from "./ship-prefab";
import epicPacks from "./crew-arsenal-epics-packs.catalog.json";

/**
 * Clothing and armour made after the pinned crew study. Each art lane owns one catalogue here, with
 * its own asset revision; its parts are drawn exactly like study parts (`CREW_STUDY.parts`), and
 * every part is one wearable item. Item ids follow from part ids: never rename a released part.
 */
export type ArsenalQuality =
  "common" | "uncommon" | "rare" | "superior" | "epic" | "legendary";
/** The four shapes of a family, from plain to elaborate. A mark says nothing about quality: that
 * belongs to the single item. */
const MARKS: Readonly<Partial<Record<ArsenalQuality, string>>> = {
  common: "Mk 1",
  uncommon: "Mk 2",
  rare: "Mk 3",
  superior: "Mk 4",
};
/** "Mk 3", or nothing for a design that comes in one shape. */
export const arsenalMark = (part: ArsenalPart) =>
  part.issue ? undefined : MARKS[part.quality];
export type ArsenalWeight = "cloth" | "light" | "medium" | "heavy";
export type ArsenalPart = StudyPart & {
  label: string;
  family: string;
  /** Pieces that belong together. The set's helmet decides what the set does in vacuum. */
  set: string;
  quality: ArsenalQuality;
  weight: ArsenalWeight;
  /** The garment that shows at the joints of a chest or legs worn without a uniform. Looks only. */
  under?: string;
  /** The colours that garment has here, in place of its own. */
  underPalette?: Readonly<Record<string, string>>;
  /** A pack that rises behind the head: long hair is worn tucked in. */
  highPack?: boolean;
  /** The faction whose people are issued it. It keeps that faction's colours on every wearer. */
  issue?: ShipThemeId | UniqueFaction;
  /** The released piece whose model an issued piece is, for what is measured from the model. */
  modelOf?: string;
  /** The set that decides what a single piece does in vacuum, where it is not its own. */
  ratedWith?: string;
  /** Where the faction's check pattern goes. */
  check?: CheckBand;
  /** Folder of its own for a model that changed after its catalogue was released, so that no
   * browser shows the old one under the same address. */
  revision?: string;
};
export interface ArsenalCatalogue {
  /** Folder below /assets/crew that holds the fitted packs. */
  revision: string;
  parts: Readonly<Record<string, ArsenalPart>>;
}
const RELEASED: readonly ArsenalCatalogue[] = [
  armor as unknown as ArsenalCatalogue,
  standard as unknown as ArsenalCatalogue,
  looks as unknown as ArsenalCatalogue,
  clothing as unknown as ArsenalCatalogue,
  epics as unknown as ArsenalCatalogue,
  // Packs of those sets remodelled so that a long gun hangs beside them.
  epicPacks as unknown as ArsenalCatalogue,
];
const partsOf = (
  catalogues: readonly ArsenalCatalogue[],
): Readonly<Record<string, ArsenalPart>> =>
  Object.assign({}, ...catalogues.map((c) => c.parts));
export const ARSENAL_CATALOGUES: readonly ArsenalCatalogue[] = [
  ...RELEASED,
  ...factionIssueCatalogues(partsOf(RELEASED)),
  signatureCatalogue(partsOf(RELEASED)),
];
export const ARSENAL_PARTS = partsOf(ARSENAL_CATALOGUES);

// What only wears other colours uses the files of released pieces, so only those have packs.
const PACKS: ReadonlyMap<string, string> = new Map(
  [...RELEASED, SIGNATURE_MODELS].flatMap((c) =>
    Object.values(c.parts).flatMap((part) =>
      Object.values(part.files).map(({ file }): [string, string] => [
        file,
        `/assets/crew/${part.revision ?? c.revision}/${file.replace(/[@#]/g, "-")}.pack`,
      ]),
    ),
  ),
);
/** The fitted pack of a catalogue file. These parts ship no other form. */
export const arsenalPackUrl = (file: string) => PACKS.get(file);

/**
 * What a piece weighs, its place in the grid and what it stops come from its weight class alone:
 * the figures of today's crew sets. Quality, faction and looks change none of them.
 */
const CLASS_REFERENCE: Readonly<Record<ArsenalWeight, string>> = {
  cloth: "captain",
  light: "recon",
  medium: "security",
  heavy: "marine",
};
const UNIFORM = { massKg: 0.9, grid: [2, 3] } as const;

export interface ArsenalWearable extends StudyWearable {
  set: string;
  /** The crew piece whose protection this one has. */
  comparable?: string;
  /** `ArsenalPart.ratedWith`. */
  ratedWith?: string;
}
export const ARSENAL_WEARABLES: readonly ArsenalWearable[] = Object.entries(
  ARSENAL_PARTS,
).map(([part, { slot, label, set, weight, ratedWith }]) => {
  // No crew set has neckwear. It is as big and heavy as the cap of its weight class.
  const like = slot === "uniform" ? "chest" : slot === "neck" ? "helmet" : slot;
  const comparable = `${CLASS_REFERENCE[weight]}-${like}`;
  const reference = characterComponent(comparable);
  if (!reference) throw new Error(`Arsenal part ${part} has no comparable`);
  const { massKg, grid } = slot === "uniform" ? UNIFORM : reference;
  return {
    id: part.replaceAll(".", "-"),
    name: label,
    slot: slot as CharacterEquipmentSlot,
    massKg,
    grid: [grid[0], grid[1]],
    colourway: "arctic",
    study: { id: part },
    iconUrl: characterComponentImageUrl(comparable),
    set,
    ...(like === slot ? { comparable } : {}),
    ...(ratedWith ? { ratedWith } : {}),
  };
});

/** One operator kit for each set, with the matching suit liner under armour. */
export const ARSENAL_KITS: Readonly<Record<string, readonly string[]>> =
  (() => {
    const kits: Record<string, string[]> = {};
    for (const { id, set } of ARSENAL_WEARABLES)
      (kits[`arsenal-${set.replaceAll(".", "-")}`] ??= []).push(
        `wardrobe-${id}`,
      );
    for (const { family, set, quality, weight } of Object.values(
      ARSENAL_PARTS,
    )) {
      const kit = kits[`arsenal-${set.replaceAll(".", "-")}`];
      const liner = `uniform.liner.${quality}`;
      const id = `wardrobe-${liner.replaceAll(".", "-")}`;
      if (
        weight !== "cloth" &&
        family !== "liner" &&
        ARSENAL_PARTS[liner] &&
        !kit.includes(id)
      )
        kit.push(id);
    }
    return kits;
  })();
