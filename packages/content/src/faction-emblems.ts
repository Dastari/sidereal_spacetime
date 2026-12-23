import { UNIQUE_FACTIONS, type UniqueFaction } from "./faction-uniques";
import type { EmblemId } from "./ship-prefab";

/** One emblem and one sign colour for each faction, for the whole game: ships,
 * armour, signs and screens. The emblem differs as well as the colour, so nobody
 * has to tell factions apart by colour alone. The emblems are drawn in one place,
 * packages/render/src/prefab-ship/decal-art.ts. */
export const FACTION_EMBLEMS: Readonly<
  Record<
    UniqueFaction,
    { color: string; emblem: Exclude<EmblemId, "none">; secret?: true }
  >
> = {
  federation: { color: "#37caff", emblem: "planet" },
  riftjack: { color: "#ff5d4a", emblem: "skull" },
  industrial: { color: "#ffb52e", emblem: "gear" },
  aegis: { color: "#7fa8ea", emblem: "shield" },
  helix: { color: "#2fe0c8", emblem: "helix" },
  corsair: { color: "#e8824a", emblem: "hook" },
  verdant: { color: "#9ed65a", emblem: "leaf" },
  umbra: { color: "#e060b4", emblem: "crescent" },
  security: { color: "#eef3fb", emblem: "lamp" },
  // Players only hear rumours of it: no public sign or list has its name or emblem.
  covert: { color: "#94a0b4", emblem: "eclipse", secret: true },
  aurelian: { color: "#ffd560", emblem: "sun" },
  crystalline: { color: "#b58cff", emblem: "crystal" },
};

/** What a public sign or list calls the faction. */
export const publicFactionName = (faction: UniqueFaction) =>
  FACTION_EMBLEMS[faction].secret ? "Unknown" : UNIQUE_FACTIONS[faction].name;
