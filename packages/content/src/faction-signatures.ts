import type { ArsenalCatalogue, ArsenalPart } from "./crew-arsenal";
import models from "./crew-arsenal-signature.catalog.json";

/**
 * The one piece that stands for each faction, in that faction's colours on every wearer. They are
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
      accent: "#d9b12b",
      metal: "#d9b12b",
      dark: "#191717",
    },
  },
  industrial: {
    family: "Frontier Industrial",
    label: "Frontier hopper pack",
    model: "armor.back.foundry.rare",
    palette: {
      suit_primary: "#c2a041",
      suit_secondary: "#4c4c4f",
      accent: "#9ea0a4",
      metal: "#acacb0",
      dark: "#1c1c1c",
      emit: "#ffcd5a",
    },
  },
  aegis: {
    family: "Aegis Naval",
    label: "Aegis crested helm",
    model: "armor.helmet.keel.rare",
    palette: {
      suit_primary: "#455f89",
      suit_secondary: "#152338",
      accent: "#d6e6f3",
      metal: "#697e94",
      dark: "#081523",
      visor: "#88929b",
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
      suit_primary: "#a6bca0",
      suit_secondary: "#233c35",
      accent: "#e5d796",
      dark: "#131e1a",
    },
  },
  umbra: {
    family: "Umbra Syndicate",
    label: "Umbra crescent pads",
    model: "armor.shoulders.eclipse.rare",
    palette: {
      suit_primary: "#8069a2",
      suit_secondary: "#181929",
      accent: "#cd4c9d",
      dark: "#090b14",
    },
  },
  aurelian: {
    family: "Aurelian Synod",
    label: "Aurelian sunburst helm",
    model: "armor.helmet.sunspire.rare",
    palette: {
      suit_primary: "#c7bdd6",
      accent: "#6f4c8a",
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
      suit_primary: "#dce9ee",
      suit_secondary: "#2b5561",
      accent: "#41c2cd",
      dark: "#152229",
    },
  },
} satisfies Record<string, Signature>;

export type SignatureFaction = keyof typeof RECOLOURED | "federation" | "helix";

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
      issue: faction as SignatureFaction,
      modelOf: model,
      ratedWith: part.set,
    };
  }
  return { revision: SIGNATURE_MODELS.revision, parts };
}
