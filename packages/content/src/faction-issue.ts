import type { ArsenalCatalogue, ArsenalPart } from "./crew-arsenal";
import type { ShipThemeId } from "./ship-prefab";

/**
 * Uniforms and armour that a faction issues to its people: released pieces in the faction's own
 * colours. The models, their weight class and so their protection stay those of the released piece;
 * only names, colours and the check band differ. To dress another faction, add an entry here.
 */
export interface CheckBand {
  /** Voxels (1/32 m) above the ground in the rest pose. */
  bottom: number;
  top: number;
  /** The paint slots that may carry it. */
  slots: readonly string[];
  /** Plates that face forward, plates out on the sleeves, or any upright plate. */
  look?: "front" | "arms";
  /** What a plate needs, where the usual limits do not fit the piece. Voxels, then shares. */
  along?: number;
  up?: number;
  solid?: number;
  exposed?: number;
}
type Colours = Readonly<Record<string, string>>;
interface FactionIssue {
  faction: ShipThemeId;
  /** Names the icon sheet. */
  revision: string;
  /** Last word of the part ids. Never change it after a release. */
  suffix: string;
  colours: Colours;
  /** Which colour each paint slot takes, by piece ("armor.chest.picket") or else by slot. */
  paint: Readonly<Record<string, Colours>>;
  bands: Readonly<Record<string, CheckBand>>;
  sets: Readonly<
    Record<string, { family: string; pieces: Readonly<Record<string, string>> }>
  >;
}

const COMMON_WATCH: FactionIssue = {
  faction: "security",
  revision: "arsenal-security-r001",
  suffix: "security",
  colours: {
    navy: "#1a2d66",
    night: "#0d1530",
    white: "#f4f7fc",
    slate: "#4668b0",
    steel: "#8d97a6",
    black: "#0a0d15",
    lamp: "#e8f0ff",
    lens: "#2f62b0",
  },
  // Dark body and light head: no other faction has that.
  paint: {
    "*": {
      suit_primary: "navy",
      suit_secondary: "night",
      accent: "white",
      metal: "steel",
      dark: "black",
      emit: "lamp",
      emit_b: "lamp",
      visor: "lens",
      glass: "lens",
    },
    helmet: { suit_primary: "white", suit_secondary: "black", accent: "navy" },
    "wear.hat.shoreleave": {
      suit_primary: "navy",
      suit_secondary: "white",
      accent: "navy",
    },
    uniform: { accent: "slate" },
    gloves: { suit_primary: "night", accent: "night" },
    boots: { suit_primary: "night", suit_secondary: "black", accent: "slate" },
    legs: { accent: "slate" },
    belt: { suit_primary: "night", suit_secondary: "black", accent: "steel" },
    "armor.chest.picket": {
      suit_primary: "white",
      suit_secondary: "navy",
      accent: "slate",
    },
  },
  // None on caps and helmets: a checkered cap band belongs to real police forces. None on the suit's
  // plate carrier: its pouches and straps would leave only scraps of it.
  bands: {
    "wear.chest.garrison": {
      bottom: 31.5,
      top: 36.4,
      slots: ["suit_primary", "suit_secondary", "accent"],
      look: "arms",
      along: 3,
      up: 1.5,
      exposed: 0.5,
    },
    "armor.chest.picket": {
      bottom: 30,
      top: 36,
      slots: ["suit_primary", "suit_secondary"],
    },
    "armor.shoulders.cordon": {
      bottom: 32,
      top: 38,
      slots: ["suit_primary"],
      // Not beside the strap on the outside, where only slivers of it would show.
      exposed: 0.75,
    },
    "armor.chest.sapper": {
      bottom: 30,
      top: 36,
      slots: ["suit_primary", "suit_secondary"],
      look: "front",
    },
    "armor.shoulders.sapper": {
      bottom: 32,
      top: 38,
      slots: ["suit_primary"],
      up: 1.5,
      solid: 0.45,
      exposed: 0.4,
    },
  },
  sets: {
    "security.uniform": {
      family: "watch duty",
      pieces: {
        "uniform.garrison.uncommon": "Watch duty fatigues",
        "wear.chest.garrison.uncommon": "Watch duty jacket",
        "wear.legs.garrison.uncommon": "Watch duty trousers",
        "wear.belt.garrison.uncommon": "Watch duty belt",
        "wear.boots.garrison.uncommon": "Watch duty boots",
        "wear.gloves.garrison.uncommon": "Watch duty gloves",
        "wear.hat.shoreleave.uncommon": "Watch duty sun visor",
      },
    },
    "security.checkpoint": {
      family: "watch checkpoint",
      pieces: { "armor.chest.picket.uncommon": "Watch checkpoint vest" },
    },
    "security.suit": {
      family: "watch sentry",
      pieces: {
        "armor.helmet.cordon.uncommon": "Watch sentry helmet",
        "armor.chest.cordon.uncommon": "Watch sentry plate carrier",
        "armor.shoulders.cordon.uncommon": "Watch sentry shoulder shells",
        "armor.legs.cordon.uncommon": "Watch sentry leg guards",
        "armor.back.cordon.uncommon": "Watch sentry rucksack",
        "belt.cordon.uncommon": "Watch sentry belt",
        "boots.cordon.uncommon": "Watch sentry boots",
        "gloves.cordon.uncommon": "Watch sentry forearm guards",
      },
    },
    "security.riot": {
      family: "watch riot",
      pieces: {
        "armor.helmet.sapper.uncommon": "Watch riot helmet",
        "armor.chest.sapper.uncommon": "Watch riot blast plate",
        "armor.shoulders.sapper.uncommon": "Watch riot shoulders",
        "armor.legs.sapper.uncommon": "Watch riot padded legs",
        "armor.back.sapper.uncommon": "Watch riot breaching frame",
        "belt.sapper.uncommon": "Watch riot girdle",
        "boots.sapper.uncommon": "Watch riot overboots",
        "gloves.sapper.uncommon": "Watch riot gauntlets",
      },
    },
  },
};
/** Released pieces in Carbon. The names say only the colour: players may meet these pieces, but no
 * text for players names the people who wear them. */
const COVERT: FactionIssue = {
  faction: "covert",
  revision: "arsenal-covert-r001",
  suffix: "covert",
  colours: {
    shell: "#3b3e44",
    core: "#1c1f24",
    satin: "#555c68",
    black: "#0b0c0f",
    lens: "#101317",
    buckle: "#6a2832",
  },
  // Steps of darkness instead of glow: every lamp is off, and the belt buckle is the only colour.
  paint: {
    "*": {
      suit_primary: "shell",
      suit_secondary: "core",
      accent: "satin",
      metal: "satin",
      dark: "black",
      emit: "black",
      emit_b: "black",
      visor: "lens",
      glass: "lens",
    },
    uniform: {
      suit_primary: "core",
      suit_secondary: "black",
      accent: "core",
    },
    legs: {
      accent: "shell",
    },
    back: {
      accent: "core",
    },
    shoulders: {
      accent: "shell",
    },
    boots: {
      accent: "core",
    },
    belt: {
      suit_primary: "core",
      accent: "buckle",
    },
  },
  bands: {},
  sets: {
    "covert.plain": {
      family: "carbon street clothes",
      pieces: {
        "uniform.garrison.uncommon": "Carbon street fatigues",
        "wear.chest.garrison.uncommon": "Carbon street field jacket",
        "wear.legs.garrison.uncommon": "Carbon street trousers",
        "wear.belt.garrison.uncommon": "Carbon street webbing belt",
        "wear.boots.garrison.uncommon": "Carbon street boots",
        "wear.gloves.garrison.uncommon": "Carbon street gloves",
        "wear.back.garrison.uncommon": "Carbon street haversack",
        "wear.hat.dockhand.uncommon": "Carbon street knit cap",
      },
    },
    "covert.light": {
      family: "carbon light suit",
      pieces: {
        "armor.helmet.kite.uncommon": "Carbon light hood",
        "armor.chest.orbit.uncommon": "Carbon light shell",
        "armor.shoulders.strider.uncommon": "Carbon light swept guards",
        "armor.legs.orbit.uncommon": "Carbon light leg armour",
        "armor.back.orbit.uncommon": "Carbon light ring pack",
        "belt.orbit.uncommon": "Carbon light belt",
        "boots.orbit.uncommon": "Carbon light boots",
        "gloves.orbit.uncommon": "Carbon light gauntlets",
      },
    },
    "covert.heavy": {
      family: "carbon heavy suit",
      pieces: {
        "armor.helmet.bulwark.uncommon": "Carbon heavy great helm",
        "armor.chest.bulwark.uncommon": "Carbon heavy breast slabs",
        "armor.shoulders.bulwark.uncommon": "Carbon heavy tower slabs",
        "armor.legs.bulwark.uncommon": "Carbon heavy pillars",
        "armor.back.bulwark.uncommon": "Carbon heavy slab reactor",
        "belt.bulwark.uncommon": "Carbon heavy girdle",
        "boots.bulwark.uncommon": "Carbon heavy stompers",
        "gloves.bulwark.uncommon": "Carbon heavy box gauntlets",
      },
    },
  },
};
export const FACTION_ISSUES: readonly FactionIssue[] = [COMMON_WATCH, COVERT];

/** One catalogue for each faction, made from the released parts. */
export function factionIssueCatalogues(
  released: Readonly<Record<string, ArsenalPart>>,
): ArsenalCatalogue[] {
  return FACTION_ISSUES.map(({ faction, revision, suffix, ...issue }) => {
    const renamed = (id: string) => id.replace(/\.[a-z]+$/, `.${suffix}`);
    const parts: Record<string, ArsenalPart> = {};
    for (const [set, { family, pieces }] of Object.entries(issue.sets))
      for (const [base, label] of Object.entries(pieces)) {
        const part = released[base];
        if (!part) throw new Error(`Unknown part ${base} in ${set}`);
        const piece = base.replace(/\.[a-z]+$/, "");
        const paint = (slot: string, kind: string, piece = "") => {
          const colour =
            issue.paint[piece]?.[slot] ??
            issue.paint[kind]?.[slot] ??
            issue.paint["*"][slot];
          return issue.colours[colour];
        };
        const repaint = (palette: Colours, kind: string, piece?: string) =>
          Object.fromEntries(
            Object.keys(palette).map((slot) => [
              slot,
              paint(slot, kind, piece),
            ]),
          );
        // The cloth at the joints is the faction's own uniform where the set has one.
        const under =
          part.under && issue.sets[set].pieces[part.under]
            ? renamed(part.under)
            : part.under;
        parts[renamed(base)] = {
          ...part,
          label,
          family,
          set,
          // Working clothes, handed out rather than found: nothing special about them.
          quality: "common",
          palette: repaint(part.palette, part.slot, piece),
          ...(under
            ? {
                under,
                underPalette: repaint(released[part.under!].palette, "uniform"),
              }
            : {}),
          issue: faction,
          modelOf: base,
          ...(issue.bands[piece] ? { check: issue.bands[piece] } : {}),
        };
      }
    return { revision, parts };
  });
}
