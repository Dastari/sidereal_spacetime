import type { WeaponFamily } from "./weapon-feel";

/**
 * Which military gun each faction carries, by kind (wiki `Design/Features/Proposed/Faction Guns, Skins and Marks`;
 * table approved by the owner 2026-12-23). Guns of one kind have the same figures, so this is a matter of looks.
 * It says what a faction's crew carries and its shops sell; any player may use any gun.
 */
export const GUN_KINDS = [
  "pistol",
  "heavy-pistol",
  "smg",
  "carbine",
  "assault-rifle",
  "sniper-rifle",
  "shotgun",
  "heavy-gun",
] as const satisfies readonly WeaponFamily[];
export type GunKind = (typeof GUN_KINDS)[number];

/** In the order of `GUN_KINDS`. */
const TABLE = {
  federation: "postern tenon drover sally escarp vantage portcullis redoubt",
  riftjack: "hasp mandrel turnstile culvert abutment embrasure sluice redoubt",
  industrial: "hasp tenon gantry culvert revet cairn buttress glacis",
  aegis: "wicket tenon drover outrider stockade palisade bulkhead casemate",
  helix: "wicket tenon gantry sally traverse vantage bulkhead bastion",
  corsair:
    "hasp mandrel turnstile culvert abutment embrasure barbican casemate",
  verdant: "postern mandrel drover outrider stockade parapet buttress bastion",
  umbra: "hasp tenon turnstile outrider traverse merlon portcullis redoubt",
  aurelian: "wicket tenon gantry sally escarp parapet sluice glacis",
  crystalline: "wicket mandrel drover sally revet cairn barbican casemate",
  security: "postern mandrel gantry outrider stockade merlon bulkhead glacis",
  covert:
    "postern mandrel turnstile culvert traverse palisade portcullis bastion",
} as const;
export type GunFaction = keyof typeof TABLE;

/** Inventory definition of each kind of gun a faction carries. */
export const FACTION_GUNS = Object.fromEntries(
  Object.entries(TABLE).map(([faction, guns]) => [
    faction,
    Object.fromEntries(
      guns.split(" ").map((gun, i) => [GUN_KINDS[i], `${gun}-ballistic`]),
    ),
  ]),
) as Readonly<Record<GunFaction, Readonly<Record<GunKind, string>>>>;

const carriers = new Map<string, GunFaction[]>();
for (const faction of Object.keys(TABLE) as GunFaction[])
  for (const id of Object.values(FACTION_GUNS[faction]))
    carriers.set(id, [...(carriers.get(id) ?? []), faction]);
/** The factions whose crews carry this gun. */
export const gunCarriers = (definitionId: string): readonly GunFaction[] =>
  carriers.get(definitionId) ?? [];
