import type { GunItem } from "./military-guns";
import type { WeaponDefinition } from "./weapons";
import { tunedRow } from "./economy-factors";

// Kept separate from the arena ladder. Existing arena thresholds stay fixed.
export const KEEPSAKE_WEAPONS: readonly GunItem[] = [
  {
    id: "legend-house-edge",
    name: "House Edge",
    role: "Loaded die",
    rules: "heavy-handgun",
    hold: "pistol",
    massKg: 1.8,
    art: "legendary-guns-r001",
    fxProfile: "ballistic.heavy-pistol",
  },
  {
    id: "legend-little-argosy",
    name: "Little Argosy",
    role: "Bow wave",
    rules: "pistol",
    hold: "pistol",
    massKg: 1.1,
    art: "legendary-guns-r001",
    fxProfile: "plasma.pistol",
  },
  {
    id: "legend-keepers-lamp",
    name: "Keeper's Lamp",
    role: "Beacon",
    rules: "pistol",
    hold: "pistol",
    massKg: 1.1,
    art: "legendary-guns-r001",
    fxProfile: "laser.pistol",
  },
  {
    id: "legend-double-feature",
    name: "Double Feature",
    role: "Second showing",
    rules: "smg",
    hold: "smg",
    massKg: 2.6,
    art: "legendary-guns-r001",
    fxProfile: "laser.smg",
  },
  {
    id: "legend-cradle-song",
    name: "Cradle Song",
    role: "Wind up",
    rules: "smg",
    hold: "smg",
    massKg: 2.6,
    art: "legendary-guns-r001",
    fxProfile: "ballistic.smg",
  },
  {
    id: "legend-whalefall",
    name: "Whalefall",
    role: "Reef",
    rules: "beam-rifle",
    hold: "rifle",
    massKg: 3.8,
    art: "legendary-guns-r001",
    fxProfile: "plasma.assault-rifle",
  },
  {
    id: "legend-gold-seam",
    name: "Gold Seam",
    role: "Mended seam",
    rules: "compact-carbine",
    hold: "compact-carbine",
    massKg: 3.2,
    art: "legendary-guns-r001",
    fxProfile: "ballistic.carbine",
  },
  {
    id: "legend-night-loom",
    name: "Night Loom",
    role: "Warp and weft",
    rules: "beam-rifle",
    hold: "rifle",
    massKg: 3.8,
    art: "legendary-guns-r001",
    fxProfile: "laser.assault-rifle",
  },
  {
    id: "legend-spinnaker",
    name: "Spinnaker",
    role: "Full sail",
    rules: "rail-rifle",
    hold: "rail-rifle",
    massKg: 5.2,
    art: "legendary-guns-r001",
    fxProfile: "plasma.sniper-rifle",
  },
  {
    id: "legend-the-narrows",
    name: "The Narrows",
    role: "Toll bridge",
    rules: "long-rifle",
    hold: "rail-rifle",
    massKg: 4.4,
    art: "legendary-guns-r001",
    fxProfile: "ballistic.sniper-rifle",
  },
  {
    id: "legend-long-baseline",
    name: "Long Baseline",
    role: "Parallax",
    rules: "rail-rifle",
    hold: "rifle",
    massKg: 5.2,
    art: "legendary-guns-r001",
    fxProfile: "laser.sniper-rifle",
  },
  {
    id: "legend-borrowed-breath",
    name: "Borrowed Breath",
    role: "Live coal",
    rules: "shotgun",
    hold: "heavy-gun",
    massKg: 3.6,
    art: "legendary-guns-r001",
    fxProfile: "plasma.shotgun",
  },
  {
    id: "legend-evensong",
    name: "Evensong",
    role: "Chord",
    rules: "shotgun",
    hold: "shotgun",
    massKg: 3.6,
    art: "legendary-guns-r001",
    fxProfile: "ballistic.shotgun",
  },
  {
    id: "legend-slow-freight",
    name: "Slow Freight",
    role: "Steam pressure",
    rules: "heavy-gun",
    hold: "heavy-gun",
    massKg: 9.5,
    art: "legendary-guns-r001",
    fxProfile: "ballistic.heavy-gun",
  },
  {
    id: "legend-late-bloomer",
    name: "Late Bloomer",
    role: "Delayed bloom",
    rules: "grenade",
    hold: "heavy-gun",
    massKg: 7.4,
    art: "legendary-guns-r001",
    fxProfile: "plasma.launcher",
  },
  {
    id: "legend-folding-moon",
    name: "Folding Moon",
    role: "Unfold",
    rules: "baton",
    hold: "baton",
    massKg: 0.8,
    art: "legendary-guns-r001",
  },
  {
    id: "legend-pl4-breakwater",
    name: "PL-4 Breakwater",
    role: "Breakwater",
    rules: "grenade",
    hold: "heavy-gun",
    massKg: 7.4,
    art: "legendary-guns-r001",
    fxProfile: "ballistic.launcher",
  },
];

/** Both launchers use a charge per shot. The longer fuse and lower centre damage
 * of Late Bloomer buy a wider ring. A charge always arms before another can fire. */
export function launcher(id: string, base: WeaponDefinition): WeaponDefinition {
  const wide = id === "legend-late-bloomer";
  return tunedRow(
    id,
    "Charge launchers",
    {
      ...base,
      capacity: 1,
      shotCost: 1,
      damage: wide ? 45 : base.damage,
      cooldownMs: 3000,
      rangeMeters: wide ? 20 : 26,
      blastRadiusM: wide ? 4.5 : base.blastRadiusM!,
      reloadMs: 2600,
      fuseMs: wide ? 2200 : 1100,
    },
    {
      damage: ["Centre damage", "damage", 1, 90],
      rangeMeters: ["Launch distance", "m", 2, 40],
      blastRadiusM: ["Blast radius", "m", 1, 6, 1],
      reloadMs: ["Reload", "ms", 1000, 6000],
      cooldownMs: ["Time between shots", "ms", 3000, 7000],
      fuseMs: ["Fuse", "ms", 500, 2800],
    },
    true,
  );
}

export const breaching = tunedRow(
  "breach",
  "Charge launchers",
  { radius: 0.16, full: 50 },
  {
    radius: ["Partition strike radius", "m", 0.05, 0.3, 2],
    full: ["Damage for full penetration", "damage", 20, 90],
  },
  true,
);

const powers = tunedRow(
  "keepsake",
  "Keepsake weapons",
  {
    strong: 1.15,
    pair: 1.08,
    reach: 1.25,
    beacon: 2,
    speed: 0.85,
    steady: 0.05,
    shift: 0.5,
    fan: 0.32,
    split: 0.08,
    braid: 0.04,
    choke: 0.2,
    die: 6,
    swing: 3,
  },
  {
    strong: ["Heavy shot", "×", 1, 1.3, 2],
    pair: ["Paired finish", "×", 1, 1.2, 2],
    reach: ["Extended reach", "×", 1, 1.6, 2],
    beacon: ["Beacon reach", "×", 1, 2, 2],
    speed: ["Fast action duration", "×", 0.75, 1, 2],
    steady: ["Steady aim tolerance", "rad", 0, 0.2, 2],
    shift: ["Parallax movement", "rad", 0.2, 2, 2],
    fan: ["Wide fan", "rad", 0.1, 0.6, 2],
    split: ["Twin rays", "rad", 0.02, 0.2, 2],
    braid: ["Narrow fan", "rad", 0.01, 0.1, 2],
    choke: ["Final chord spread", "×", 0.1, 1, 2],
    die: ["Loaded die interval", "shots", 3, 12],
    swing: ["Unfold interval", "swings", 2, 6],
  },
  true,
);

/** Resolve a single accepted action from the server's magazine and shot history.
 * Split shots share one round's damage. Every ray still checks cover and reach. */
export function keepsakeShot(
  id: string,
  w: WeaponDefinition,
  old: { shotSequence: bigint; lastShotAngle: number } | null | undefined,
  energy: number,
  aim: number | undefined,
  reload: boolean,
): WeaponDefinition {
  if (!id.startsWith("legend-")) return w;
  if (reload)
    return id === "legend-cradle-song" && energy < w.shotCost && w.reloadMs
      ? { ...w, reloadMs: Math.round(w.reloadMs * powers.speed) }
      : w;
  const first = energy === w.capacity,
    last = energy < 2 * w.shotCost,
    next = (old?.shotSequence ?? 0n) + 1n,
    turn =
      old?.shotSequence && aim !== undefined
        ? Math.acos(Math.cos(aim - old.lastShotAngle))
        : undefined;
  const split = (
    pellets: number,
    spreadRad: number,
    multiplier = 1,
  ): WeaponDefinition => ({
    ...w,
    mode: "pellets",
    pellets,
    spreadRad,
    damage: (w.damage * multiplier) / pellets,
  });
  switch (id) {
    case "legend-house-edge":
      if (next % BigInt(powers.die) === 0n)
        return { ...w, damage: w.damage * powers.strong };
      break;
    case "legend-little-argosy":
      if (first) return split(3, powers.fan);
      break;
    case "legend-keepers-lamp":
      if (last) return { ...w, rangeMeters: w.rangeMeters * powers.beacon };
      break;
    case "legend-double-feature":
      if (next % 2n === 0n) return split(2, powers.split);
      break;
    case "legend-whalefall":
      if (first) return split(5, powers.fan);
      break;
    case "legend-gold-seam":
      if (last) return split(2, powers.braid, powers.pair);
      break;
    case "legend-night-loom":
      if (next % 2n === 0n) return split(3, powers.braid);
      break;
    case "legend-spinnaker":
      if (first) return { ...w, rangeMeters: w.rangeMeters * powers.reach };
      break;
    case "legend-the-narrows":
      if (turn !== undefined && turn <= powers.steady)
        return { ...w, damage: w.damage * powers.pair };
      break;
    case "legend-long-baseline":
      if (turn !== undefined && turn >= powers.shift)
        return split(2, powers.braid, powers.pair);
      break;
    case "legend-borrowed-breath":
      if (first)
        return {
          ...w,
          mode: "beam",
          damage: w.damage * (w.pellets ?? 1),
          pellets: 1,
          spreadRad: 0,
        };
      break;
    case "legend-evensong":
      if (last) return { ...w, spreadRad: w.spreadRad! * powers.choke };
      break;
    case "legend-slow-freight":
      if (energy <= w.capacity / 2)
        return { ...w, cooldownMs: Math.round(w.cooldownMs * powers.speed) };
      break;
    case "legend-folding-moon":
      if (next % BigInt(powers.swing) === 0n)
        return { ...w, rangeMeters: w.rangeMeters * powers.reach };
      break;
  }
  return w;
}
