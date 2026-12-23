import type { ArsenalCatalogue, ArsenalPart } from "./crew-arsenal";
import type { UniqueFaction } from "./faction-uniques";
import models from "./crew-arsenal-signature.catalog.json";

/**
 * The one piece that stands for each faction, in that faction's colours on every wearer, a little
 * stronger than on its ships so that a small piece does not look faded beside other gear. They are
 * Unique items, so no shop sells or buys them, and what a faction issues to its people does not
 * include them. Protection and life support are those of the model's own set.
 */
type Colours = Readonly<Record<string, string>>;
interface Signature {
  /** The faction's name in the armoury. */
  family: string;
  label: string;
  /** The released piece whose model it is. */
  model: string;
  palette: Colours;
}

/** Two signatures have a model of their own, which carries the faction's emblem. */
export const SIGNATURE_MODELS = models as unknown as ArsenalCatalogue;

const RECOLOURED = {
  riftjack: {
    family: "Riftjack Raiders",
    label: "Riftjack hull-plate pad",
    model: "armor.shoulders.scrapjack.rare",
    palette: {
      suit_primary: "#857d78",
      accent: "#e8b820",
      metal: "#e8b820",
      dark: "#191717",
    },
  },
  industrial: {
    family: "Frontier Industrial",
    label: "Frontier hopper pack",
    model: "armor.back.foundry.rare",
    palette: {
      suit_primary: "#dba526",
      suit_secondary: "#4c4c4f",
      accent: "#9ea0a4",
      metal: "#acacb0",
      dark: "#1c1c1c",
      emit: "#ffc53a",
    },
  },
  aegis: {
    family: "Aegis Naval",
    label: "Aegis crested helm",
    model: "armor.helmet.keel.rare",
    palette: {
      suit_primary: "#3f66a8",
      suit_secondary: "#142a4e",
      accent: "#e4f1fc",
      metal: "#697e94",
      dark: "#081523",
      visor: "#8fc4f0",
    },
  },
  corsair: {
    family: "Corsair Salvage",
    label: "Corsair blade pads",
    model: "armor.shoulders.cutlass.rare",
    palette: { suit_primary: "#f49c46", accent: "#8d5340" },
  },
  verdant: {
    family: "Verdant Logistics",
    label: "Verdant seed-pod pack",
    model: "armor.back.canopy.rare",
    palette: {
      suit_primary: "#8cc07a",
      suit_secondary: "#1f4a38",
      accent: "#f2dc7c",
      dark: "#131e1a",
    },
  },
  umbra: {
    family: "Umbra Syndicate",
    label: "Umbra crescent pads",
    model: "armor.shoulders.eclipse.rare",
    palette: {
      suit_primary: "#8a62c0",
      suit_secondary: "#181929",
      accent: "#e0409f",
      dark: "#090b14",
    },
  },
  aurelian: {
    family: "Aurelian Synod",
    label: "Aurelian sunburst helm",
    model: "armor.helmet.sunspire.rare",
    palette: {
      suit_primary: "#c7bdd6",
      accent: "#7a48a0",
      metal: "#c2b7cd",
      dark: "#1f152b",
      visor: "#ca9eff",
    },
  },
  crystalline: {
    family: "Vitreous Choir",
    label: "Vitreous crystal pack",
    model: "armor.back.lattice.rare",
    palette: {
      suit_primary: "#c0ebf7",
      suit_secondary: "#1f5d70",
      accent: "#26cbdc",
      dark: "#152229",
    },
  },
} satisfies Partial<Record<UniqueFaction, Signature>>;

/** Whether an inventory definition is one of the ten. */
export const isFactionSignature = (definitionId: string) =>
  definitionId.startsWith("wardrobe-unique-");

/** The ten pieces as one catalogue. */
export function signatureCatalogue(
  released: Readonly<Record<string, ArsenalPart>>,
): ArsenalCatalogue {
  const parts: Record<string, ArsenalPart> = { ...SIGNATURE_MODELS.parts };
  for (const [faction, { model, ...look }] of Object.entries(RECOLOURED)) {
    const part = released[model];
    if (!part) throw new Error(`Unknown part ${model} of ${faction}`);
    parts[`unique.${faction}.${part.slot}`] = {
      ...part,
      ...look,
      set: `unique.${faction}`,
      quality: "epic",
      issue: faction as UniqueFaction,
      modelOf: model,
      ratedWith: part.set,
    };
  }
  return { revision: SIGNATURE_MODELS.revision, parts };
}
