import {
  MILITARY_GUNS,
  militaryGunReload,
  type GunItem,
} from "./military-guns";
import type { LegendFeel, WeaponDamage, WeaponFamily } from "./weapon-feel";

/**
 * Faction Uniques: each faction's own version of eight standard guns, with its paint, barrel and lamps.
 * Looks only. Every gun hits, loads, weighs and packs like the standard gun it is made from, and no
 * special effect exists yet. Until Unique items have rules of their own (one source, once per player,
 * not tradeable) they come from operators only: never put them in a shop, a loot table or a recipe.
 * The models are in `faction-uniques.catalog.json`, which only the client reads; each has a
 * `socket.muzzle` and a `socket.vent`, the point where hot air leaves.
 */
export const UNIQUE_FACTIONS = {
  federation: {
    name: "Orion Crest",
    flashAccent: "#2a78ff",
    guns: {
      postern: "laser",
      tenon: "ballistic",
      drover: "laser",
      sally: "plasma",
      escarp: "laser",
      vantage: "laser",
      portcullis: "ballistic",
      redoubt: "ballistic",
    },
  },
  riftjack: {
    name: "Riftjack",
    flashAccent: "#ff7a1c",
    guns: {
      hasp: "ballistic",
      mandrel: "plasma",
      turnstile: "ballistic",
      culvert: "ballistic",
      abutment: "ballistic",
      embrasure: "ballistic",
      sluice: "ballistic",
      redoubt: "plasma",
    },
  },
  industrial: {
    name: "Windarra Industrial",
    flashAccent: "#5dff8f",
    guns: {
      hasp: "ballistic",
      tenon: "ballistic",
      gantry: "laser",
      culvert: "plasma",
      revet: "ballistic",
      cairn: "ballistic",
      buttress: "ballistic",
      glacis: "ballistic",
    },
  },
  aegis: {
    name: "Kossol Naval",
    flashAccent: "#a9d8ff",
    guns: {
      wicket: "laser",
      tenon: "ballistic",
      drover: "ballistic",
      outrider: "ballistic",
      stockade: "laser",
      palisade: "ballistic",
      bulkhead: "ballistic",
      casemate: "plasma",
    },
  },
  helix: {
    name: "Astrarium Research",
    flashAccent: "#22ffd0",
    guns: {
      wicket: "plasma",
      tenon: "laser",
      gantry: "laser",
      sally: "plasma",
      traverse: "laser",
      vantage: "plasma",
      bulkhead: "laser",
      bastion: "laser",
    },
  },
  corsair: {
    name: "Scroby Salvage",
    flashAccent: "#ff9a2a",
    guns: {
      hasp: "plasma",
      mandrel: "ballistic",
      turnstile: "ballistic",
      culvert: "ballistic",
      abutment: "plasma",
      embrasure: "ballistic",
      barbican: "ballistic",
      casemate: "ballistic",
    },
  },
  verdant: {
    name: "Dufflin Logistics",
    flashAccent: "#a8ff30",
    guns: {
      postern: "plasma",
      mandrel: "laser",
      drover: "plasma",
      outrider: "plasma",
      stockade: "ballistic",
      parapet: "ballistic",
      buttress: "plasma",
      bastion: "plasma",
    },
  },
  umbra: {
    name: "Almonde Syndicate",
    flashAccent: "#ff2496",
    guns: {
      hasp: "laser",
      tenon: "plasma",
      turnstile: "plasma",
      outrider: "plasma",
      traverse: "plasma",
      merlon: "plasma",
      portcullis: "plasma",
      redoubt: "laser",
    },
  },
  security: {
    name: "Common Watch",
    flashAccent: "#ff1f33",
    guns: {
      postern: "ballistic",
      mandrel: "ballistic",
      gantry: "ballistic",
      outrider: "laser",
      stockade: "ballistic",
      merlon: "laser",
      bulkhead: "ballistic",
      glacis: "laser",
    },
  },
  covert: {
    name: "Sable Crest",
    secret: true,
    silenced: true,
    guns: {
      postern: "ballistic",
      mandrel: "ballistic",
      turnstile: "ballistic",
      culvert: "ballistic",
      traverse: "ballistic",
      palisade: "ballistic",
      portcullis: "ballistic",
      bastion: "ballistic",
    },
  },
  aurelian: {
    name: "Hamal Synod",
    flashAccent: "#ffc93c",
    guns: {
      wicket: "laser",
      tenon: "laser",
      gantry: "laser",
      sally: "plasma",
      escarp: "laser",
      parapet: "ballistic",
      sluice: "ballistic",
      glacis: "plasma",
    },
  },
  crystalline: {
    name: "Vitreous Nonet",
    flashAccent: "#1fffd8",
    guns: {
      wicket: "laser",
      mandrel: "plasma",
      drover: "laser",
      sally: "laser",
      revet: "plasma",
      cairn: "laser",
      barbican: "plasma",
      casemate: "laser",
    },
  },
} as const satisfies Record<
  string,
  {
    name: string;
    /** Players only hear rumours of it, so no item text may contain its name. */
    secret?: true;
    silenced?: true;
    /** Second colour of the muzzle flash, never near violet: that says stunned. A silenced gun has none. */
    flashAccent?: string;
    /** Standard gun -> what this faction's version fires. */
    guns: Record<string, WeaponDamage>;
  }
>;
export type UniqueFaction = keyof typeof UNIQUE_FACTIONS;

export interface FactionUnique extends GunItem {
  faction: UniqueFaction;
  /** The standard gun it is made from, as in `military-guns.ts` without the damage type. */
  chassis: string;
  flashAccent?: string;
}

/** No faction gun is a launcher. */
type GunFamily = Exclude<WeaponFamily, "launcher">;

/** Laser and plasma rifles have rules of their own among the standard weapons; the other classes share theirs. */
const ENERGY_RULES: Partial<
  Record<WeaponFamily, Pick<GunItem, "rules" | "hold" | "massKg">>
> = {
  "assault-rifle": { rules: "beam-rifle", hold: "rifle", massKg: 3.8 },
  "sniper-rifle": { rules: "rail-rifle", hold: "rail-rifle", massKg: 5.2 },
};

export const FACTION_UNIQUES: readonly FactionUnique[] = Object.entries(
  UNIQUE_FACTIONS,
).flatMap(([faction, look]) =>
  Object.entries(look.guns).map(([chassis, damage]): FactionUnique => {
    const standard = MILITARY_GUNS.find(
      (g) => g.id === `${chassis}-ballistic`,
    )!;
    const family = standard.fxProfile!.split(".")[1] as WeaponFamily;
    const gunName = standard.name.split(" ")[0]!;
    return {
      ...standard,
      ...(damage === "ballistic" ? undefined : ENERGY_RULES[family]),
      id: `unique-${faction}-${chassis}`,
      name: "secret" in look ? gunName : `${look.name} ${gunName}`,
      fxProfile: `${damage}.${family}`,
      art: "faction-uniques-r001",
      faction: faction as UniqueFaction,
      chassis,
      ...("silenced" in look && { silenced: true }),
      ...("flashAccent" in look && { flashAccent: look.flashAccent }),
    };
  }),
);
const BY_ID = new Map(FACTION_UNIQUES.map((g) => [g.id, g]));

export const factionUnique = (id: string | null | undefined) =>
  id ? BY_ID.get(id) : undefined;

/** Its parts move at the times of the standard gun. */
export const factionUniqueReload = (g: FactionUnique) =>
  militaryGunReload(`${g.chassis}-ballistic`);

/**
 * How the barrel warms, by class. After about half a magazine without a pause the gun is hot
 * (`showAt`); when the shooter then stops, it lets the heat out at its `socket.vent`. A single shot
 * never does. Show only: heat has no rule behind it.
 */
const HEAT: Readonly<
  Record<GunFamily, { perShot: number; coolS: number; puffs: number }>
> = {
  pistol: { perShot: 0.18, coolS: 2.5, puffs: 2 },
  "heavy-pistol": { perShot: 0.26, coolS: 3, puffs: 3 },
  smg: { perShot: 0.065, coolS: 2.5, puffs: 2 },
  carbine: { perShot: 0.08, coolS: 2.5, puffs: 3 },
  "assault-rifle": { perShot: 0.17, coolS: 3, puffs: 3 },
  shotgun: { perShot: 0.32, coolS: 4, puffs: 4 },
  "sniper-rifle": { perShot: 0.45, coolS: 5, puffs: 4 },
  "heavy-gun": { perShot: 0.035, coolS: 4, puffs: 5 },
};
/** Each gun's firing profile: its class, the faction's second flash colour and the heat vent. */
export const FACTION_UNIQUE_FEEL: Readonly<Record<string, LegendFeel>> =
  Object.fromEntries(
    FACTION_UNIQUES.map((g) => {
      const base = g.fxProfile!;
      const { puffs, ...heat } = HEAT[base.split(".")[1] as GunFamily];
      return [
        g.id.replace("unique-", "unique."),
        {
          base,
          over: {
            ...(g.flashAccent && { flash: { accent: g.flashAccent } }),
            heat: { ...heat, showAt: 0.5, vent: { puffs } },
          },
        },
      ];
    }),
  );
