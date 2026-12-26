import type { Technology } from "./technology";
import { gunCarriers, type GunFaction } from "./faction-guns";

/**
 * How one item of a military gun looks: its mark and its faction skin (wiki
 * `Design/Features/Proposed/Faction Guns, Skins and Marks`). Looks only: neither changes a figure, and
 * neither says anything about quality. The server chooses and stores them; models and colours are in
 * `gun-looks.catalog.json`, which only the client reads.
 */
export const GUN_MARKS = [1, 2, 3, 4] as const;
/** Every gun was drawn as this before marks were stored. */
export const PLAIN_MARK = 3;
/** Faction skins, by faction: what the item card calls them. */
export const GUN_SKIN_NAMES = {
  federation: "Orion Crest",
  riftjack: "Riftjack Raiders",
  industrial: "Windarra Industrial",
  aegis: "Kossol Naval",
  helix: "Astrarium Research",
  corsair: "Scroby Salvage",
  verdant: "Dufflin Logistics",
  umbra: "Almonde Syndicate",
  aurelian: "Hamal Synod",
  crystalline: "Vitreous Nonet",
  security: "Common Watch",
  // The name of the colours. No text for players names who wears them.
  covert: "Carbon",
} as const satisfies Partial<Record<GunFaction, string>>;
export type GunSkin = keyof typeof GUN_SKIN_NAMES;
export const GUN_SKINS = Object.keys(GUN_SKIN_NAMES) as readonly GunSkin[];

export interface GunLook {
  /** 1 to 4; 0 when none is stored, drawn as `PLAIN_MARK`. */
  readonly mark: number;
  /** A faction id; empty for the gun's own colours. */
  readonly skin: string;
  /** Wears a silencer (`silencers.ts`). */
  readonly silenced?: boolean;
  /** Authored model fit. Absent on all original looks. Independent of quality and mark. */
  readonly technology?: Technology;
}
export const PLAIN_LOOK: GunLook = Object.freeze({ mark: 0, skin: "" });

/** The skins a gun can have: those of the factions that carry it. None: not a gun with looks. */
export const gunSkins = (definitionId: string): readonly GunSkin[] =>
  GUN_SKINS.filter((s) => gunCarriers(definitionId).includes(s));
export const hasGunLooks = (definitionId: string) =>
  gunCarriers(definitionId).length > 0;
export const isGunLook = (definitionId: string, { mark, skin }: GunLook) =>
  hasGunLooks(definitionId) &&
  (mark === 0 || (GUN_MARKS as readonly number[]).includes(mark)) &&
  (skin === "" || (gunSkins(definitionId) as readonly string[]).includes(skin));

const SILENCED = "quiet";
/** A look as text, such as `2.riftjack` or `3..quiet`; empty for a gun drawn as it always was. */
export function gunLookKey({ mark, skin, silenced, technology }: GunLook) {
  const m = mark || PLAIN_MARK;
  if (technology && technology > 1)
    return `${m}.${skin}.${silenced ? SILENCED : ""}.t${technology}`;
  return silenced
    ? `${m}.${skin}.${SILENCED}`
    : m === PLAIN_MARK && !skin
      ? ""
      : `${m}.${skin}`;
}
/** What the item card says about a look: "Mk 2" and whose colours it wears. */
export const gunLookText = (look: { mark?: number; skin?: string }) => ({
  mark: look.mark ? `Mk ${look.mark}` : "",
  colours: look.skin ? (GUN_SKIN_NAMES[look.skin as GunSkin] ?? "") : "",
});
export function readGunLook(key: string | undefined): GunLook {
  const [mark, skin = "", part, level] = (key ?? "").split(".");
  return key
    ? {
        mark: Number(mark),
        skin,
        ...(/^t[2-5]$/.test(level ?? "") && {
          technology: Number(level!.slice(1)) as Technology,
        }),
        ...(part === SILENCED && { silenced: true }),
      }
    : PLAIN_LOOK;
}
/** Equipment documents carry the look of the gun in the hand beside its id, under this name. */
export const HAND_LOOK = "hand:look";

/** A crew item together with the look it is drawn in: `escarp-ballistic~2.riftjack`. Whatever draws an item
 * by its id draws the look as well. */
export const withLook = (crewItemId: string, key: string | undefined) =>
  key ? `${crewItemId}~${key}` : crewItemId;
export function splitLook(id: string): [crewItemId: string, key?: string] {
  const at = id.indexOf("~");
  return at < 0 ? [id] : [id.slice(0, at), id.slice(at + 1)];
}
