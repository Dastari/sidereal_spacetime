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
    silenced: true,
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
  {
    id: "legend-lp4-proctor",
    name: "LP-4 Proctor",
    role: "Sidearm",
    rules: "pistol",
    hold: "pistol",
    massKg: 1.1,
    fxProfile: "laser.pistol",
    art: "legendary-guns-r001",
  },
  {
    id: "legend-ls9-tandem",
    name: "LS-9 Tandem",
    role: "Rapid fire",
    rules: "smg",
    hold: "smg",
    massKg: 2.6,
    fxProfile: "laser.smg",
    art: "legendary-guns-r001",
  },
  {
    id: "legend-pc17-vedette",
    name: "PC-17 Vedette",
    role: "Close to mid range",
    rules: "compact-carbine",
    hold: "compact-carbine",
    massKg: 3.2,
    fxProfile: "plasma.carbine",
    art: "legendary-guns-r001",
  },
  {
    id: "legend-la8-halyard",
    name: "LA-8 Halyard",
    role: "Laser rifle",
    rules: "beam-rifle",
    hold: "rifle",
    massKg: 3.8,
    fxProfile: "laser.assault-rifle",
    art: "legendary-guns-r001",
  },
  {
    id: "legend-am20-headland",
    name: "AM-20 Headland",
    role: "Long range",
    rules: "long-rifle",
    hold: "rifle",
    massKg: 4.4,
    fxProfile: "ballistic.sniper-rifle",
    art: "legendary-guns-r001",
  },
  {
    id: "legend-lx14-plumbline",
    name: "LX-14 Plumbline",
    role: "Laser long range",
    rules: "rail-rifle",
    hold: "rail-rifle",
    massKg: 5.2,
    fxProfile: "laser.sniper-rifle",
    art: "legendary-guns-r001",
  },
  {
    id: "legend-pr2-overmatch",
    name: "PR-2 Overmatch",
    role: "Plasma long range",
    rules: "rail-rifle",
    hold: "rail-rifle",
    massKg: 5.2,
    fxProfile: "plasma.sniper-rifle",
    art: "legendary-guns-r001",
  },
  {
    id: "legend-ps16-scour",
    name: "PS-16 Scour",
    role: "Close range",
    rules: "shotgun",
    hold: "shotgun",
    massKg: 3.6,
    fxProfile: "plasma.shotgun",
    art: "legendary-guns-r001",
  },
  {
    id: "legend-cb1-shearline",
    name: "CB-1 Shearline",
    role: "Blade",
    rules: "baton",
    hold: "baton",
    massKg: 0.8,
    art: "legendary-guns-r001",
  },
];

/** Seconds into the reload when the old magazine leaves, the new one is home and the action closes, as
 * the models move. The Bailiff swings its cylinder out; the Hatchway takes three shells one by one. */
export function legendaryGunReload(id: string) {
  if (id === "legend-hr12-bailiff") return { out: 0.29, in: 0.83, ready: 1.13 };
  if (id === "legend-bs12-hatchway")
    return { out: 0.17, in: 0.83, ready: 1.46 };
  if (
    [
      "legend-lp4-proctor",
      "legend-house-edge",
      "legend-little-argosy",
      "legend-keepers-lamp",
    ].includes(id)
  )
    return { out: 0.21, in: 1.04, ready: 1.17 };
  return { out: 0.21, in: 1.04, ready: 1.25 };
}
