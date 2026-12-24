/**
 * Every proper name players read, for the name check (#899): ships, factions, stations, star and
 * planets, skies, guns and sets of clothing. Rules and the way to draw a new name: wiki `Design/Names`.
 */
import { shipName } from "./display-names";
import { SPACE_VISTAS } from "./environment";
import { UNIQUE_FACTIONS } from "./faction-uniques";
import { GEAR_SETS } from "./gear-sets";
import { INVENTORY_DEFINITIONS } from "./inventory";
import { LEGENDARY_GUNS } from "./legendary-guns";
import { MILITARY_GUNS } from "./military-guns";
import { FED_SENTINEL, PREFAB_SHIPS, SHIP_PLANS, WATCH_SHIPS } from "./prefabs";
import { SOLAR_SYSTEM } from "./solar-system";
import { KEYSTONE_PLAN } from "./station-plan";

export interface GameName {
  kind: "ship" | "faction" | "station" | "body" | "sky" | "gun" | "set";
  name: string;
}

/** "Postern pistol" is the Postern; "HR-12 Bailiff" is the Bailiff. */
const gunWord = (name: string) =>
  /^[A-Z]+-\d+ (.+)$/.exec(name)?.[1] ?? name.split(" ")[0]!;

export function namesInGame(): GameName[] {
  const of = (kind: GameName["kind"], names: readonly string[]) =>
    [...new Set(names)].map((name) => ({ kind, name }));
  const factions = Object.entries(UNIQUE_FACTIONS)
    // A faction that players do not know by name is checked by hand, not in public.
    .filter(([id]) => id !== "covert")
    .map(([, { name }]) => name);
  return [
    ...of(
      "ship",
      [...PREFAB_SHIPS, ...WATCH_SHIPS, ...SHIP_PLANS, FED_SENTINEL].map(
        shipName,
      ),
    ),
    ...of("faction", factions),
    ...of("station", [KEYSTONE_PLAN.name]),
    // Moons take the name of their planet and a number.
    ...of(
      "body",
      SOLAR_SYSTEM.bodies.map(({ name }) => name.replace(/ [IVX]+$/, "")),
    ),
    ...of(
      "sky",
      SPACE_VISTAS.map(({ name }) => name),
    ),
    ...of(
      "gun",
      [...MILITARY_GUNS, ...LEGENDARY_GUNS].map(({ name }) => gunWord(name)),
    ),
    // A set in several grades has a name of its own; "Mechanic outfit" says what it is.
    ...of(
      "set",
      GEAR_SETS.flatMap(({ name }) => /^(.+) Mk \d set$/.exec(name)?.[1] ?? []),
    ),
  ];
}

/** All item names, for words that should not come back. */
export const itemNames = (): string[] =>
  INVENTORY_DEFINITIONS.map(({ name }) => name);
