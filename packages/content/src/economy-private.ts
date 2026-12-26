/** World only. The editor receives the descriptors only after the access check. */
import {
  economySettings,
  tunedRow,
  type SettingDefinition,
} from "./economy-factors";

export const FIELDS = tunedRow(
  "fields",
  "Asteroid fields",
  { respawn: 1, richness: 1, veins: 1, finds: 1, copper: 1 },
  {
    respawn: ["Time for rocks to return", "×", 0.01, 10, 3],
    richness: ["Ore per vein", "×", 0.01, 10, 3],
    copper: ["Copper vein chance", "×", 0, 10, 3],
    veins: ["Vein chance", "×", 0, 10, 3],
    finds: ["Hidden find chance", "×", 0, 10, 3],
  },
);
export const SALVAGE = tunedRow(
  "finds",
  "Loot",
  {
    wreck: 4,
    scrap: 2,
    level: 0.025,
    rare: 2,
    ordinary: 1,
    gear: 0.15,
    heavy: 0.35,
    rounds: 1 / 3,
  },
  {
    wreck: ["Field wreck", "units", 1, 50],
    scrap: ["Loose scrap", "units", 1, 50],
    level: ["More scrap per level", "share", 0, 1, 4],
    rare: ["Rare crate", "rolls", 1, 16],
    ordinary: ["Ordinary crate", "rolls", 1, 16],
    gear: ["Warship gear chance", "share", 0.001, 1, 4],
    heavy: ["Heavy warship gear chance", "share", 0.001, 1, 4],
    rounds: ["Ammunition recovered", "share", 0, 1, 4],
  },
);

export const RESTRICTED_TRADE = tunedRow(
  "contacts",
  "Restricted trade",
  { purchase: 20, sale: 48, bought: 6, sold: 6, arch: 0.9, patrol: 0.25 },
  {
    purchase: ["Purchase price", "credits", 1, 10000],
    sale: ["Sale price", "credits", 1, 10000],
    bought: ["Daily purchase limit", "units", 1, 100],
    sold: ["Daily sale limit", "units", 1, 100],
    arch: ["Checkpoint detection", "share", 0, 1, 4],
    patrol: ["Patrol detection", "share", 0, 1, 4],
  },
);

export const privateSettings: readonly SettingDefinition[] = [
  ...economySettings.values(),
]
  .filter(({ id }) => /^setting:(contacts|fields|finds):/.test(id))
  .map(({ id, name, group, unit, min, base, max, decimals }) => ({
    id: id.slice("setting:".length),
    name,
    group,
    unit,
    min,
    base,
    max,
    decimals,
  }));
