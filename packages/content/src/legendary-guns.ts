import type { GunItem } from "./military-guns";

/**
 * Legendary guns: one design each, with its own colours, lamps and moving parts. For now they are looks
 * only, with the rules of the weapon named in `rules`; no special effect exists yet. The models and the
 * light keys are in `legendary-guns.catalog.json`, which only the client reads.
 */
export const LEGENDARY_GUNS: readonly GunItem[] = [
  {
    id: "legend-hr12-bailiff",
    name: "HR-12 Bailiff",
    role: "Heavy sidearm",
    rules: "heavy-handgun",
    hold: "pistol",
    massKg: 1.8,
    fxProfile: "ballistic.heavy-pistol",
    art: "legendary-guns-r001",
  },
  {
    id: "legend-sx5-stillwater",
    name: "SX-5 Stillwater",
    role: "Rapid fire",
    rules: "smg",
    hold: "smg",
    massKg: 2.6,
    fxProfile: "ballistic.smg",
    art: "legendary-guns-r001",
  },
  {
    id: "legend-pa21-mainstay",
    name: "PA-21 Mainstay",
    role: "Plasma rifle",
    rules: "beam-rifle",
    hold: "rifle",
    massKg: 3.8,
    fxProfile: "plasma.assault-rifle",
    art: "legendary-guns-r001",
  },
  {
    id: "legend-br71-treeline",
    name: "BR-71 Treeline",
    role: "Long range",
    rules: "long-rifle",
    hold: "rifle",
    massKg: 4.4,
    fxProfile: "ballistic.sniper-rifle",
    art: "legendary-guns-r001",
  },
  {
    id: "legend-bs12-hatchway",
    name: "BS-12 Hatchway",
    role: "Close range",
    rules: "shotgun",
    hold: "shotgun",
    massKg: 3.6,
    fxProfile: "ballistic.shotgun",
    art: "legendary-guns-r001",
  },
  {
    id: "legend-hg30-drumfire",
    name: "HG-30 Drumfire",
    role: "Suppression",
    rules: "heavy-gun",
    hold: "heavy-gun",
    massKg: 9.5,
    fxProfile: "ballistic.heavy-gun",
    art: "legendary-guns-r001",
  },
];

/** Seconds into the reload when the old magazine leaves, the new one is home and the action closes, as
 * the models move. The Bailiff swings its cylinder out; the Hatchway takes three shells one by one. */
export function legendaryGunReload(id: string) {
  if (id === "legend-hr12-bailiff") return { out: 0.29, in: 0.83, ready: 1.13 };
  if (id === "legend-bs12-hatchway")
    return { out: 0.17, in: 0.83, ready: 1.46 };
  return { out: 0.21, in: 1.04, ready: 1.25 };
}
