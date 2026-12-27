import type {
  CharacterFaceAge,
  CharacterFaceDetail,
  CharacterFaceVariant,
  CharacterFacialHair,
} from "./character-face-options";
import type { CharacterHairStyle } from "./character-components";
import { inventoryDefinition } from "./inventory";
import type { StationPost } from "./station-posts";
import {
  type ClothesWear,
  STATION_OUTFITS,
  type StationOutfitId,
} from "./station-wardrobe";

/**
 * How the people of a station look (#490, #877): a body and a face. What they wear is in
 * `station-wardrobe.ts`, who they are in `npcs.ts`.
 */
const SKIN = ["#CF9782", "#8F5B41", "#BD8265", "#6E4531", "#C98F76"];
const HAIR = ["#302329", "#5A3A28", "#8A8D93", "#1F1B1E", "#743A2A"];
const EYES = ["#754C2B", "#3F6B4A", "#3E5F86", "#5B4A3A", "#2E2A33"];
const CUTS = {
  male: [
    "hair.crop",
    "hair.buzz",
    "hair.short_side",
    "hair.side_part",
    "hair.tousled",
    "hair.swept",
    "hair.afro",
  ],
  female: [
    "hair.bun",
    "hair.short_bob",
    "hair.high_ponytail",
    "hair.shoulder_wavy",
    "hair.pixie",
    "hair.braids",
    "hair.twin_puffs",
  ],
} as const;
const FACES = {
  male: ["m_classic", "m_bold", "m_bright"],
  female: ["f_classic", "f_bright", "f_sharp"],
} as const;
const BEARDS = [
  "none",
  "stubble",
  "none",
  "short",
  "full",
  "moustache",
] as const;
const AGES = ["young", "adult", "adult", "mature", "elder"] as const;
/** What a hard life leaves in a face. */
const MARKS = [
  "dirt",
  "scar",
  "dirt",
  "scratch",
  "freckles",
  "dirt",
  "bandage",
  "tattoo",
] as const;

type HairStyle = Extract<CharacterHairStyle, `hair.${string}`>;
export interface NpcLook extends CharacterFace {
  bodyType: "male" | "female";
  skin: string;
  hair: string;
  hairStyle: HairStyle;
  equippedComponents: Record<string, string>;
  /** By slot: colours of a piece in place of its own. */
  dyes?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** What years of use did to their clothes. Seen on a station, not in a picture of them. */
  wear?: ClothesWear;
}
interface CharacterFace {
  eyes?: string;
  faceVariant?: CharacterFaceVariant;
  faceAge?: CharacterFaceAge;
  faceDetail?: CharacterFaceDetail;
  facialHair?: CharacterFacialHair;
}

/** Whether a shop has a man or a woman behind the counter. Their name goes with it. */
function bodyOf(shopId: string) {
  let n = 0;
  for (const letter of shopId) n = (n * 31 + letter.charCodeAt(0)) >>> 0;
  return n % 2 ? "female" : "male";
}
/** A face and hair that always belong to this id. */
function person(id: string, bodyType: NpcLook["bodyType"], rough = false) {
  const pick = <T>(from: readonly T[], question: string) => {
    let n = 0x811c9dc5;
    for (const letter of `${question}:${id}`)
      n = Math.imul(n ^ letter.charCodeAt(0), 0x01000193);
    n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
    return from[((n ^ (n >>> 13)) >>> 0) % from.length]!;
  };
  return {
    bodyType,
    skin: pick(SKIN, "skin"),
    hair: pick(HAIR, "hair"),
    hairStyle: pick<HairStyle>(CUTS[bodyType], "cut"),
    eyes: pick(EYES, "eyes"),
    faceVariant: pick<CharacterFaceVariant>(FACES[bodyType], "face"),
    faceAge: pick(AGES, "age"),
    ...(rough ? { faceDetail: pick(MARKS, "mark") } : {}),
    ...(bodyType === "male" ? { facialHair: pick(BEARDS, "beard") } : {}),
  };
}
/** An outfit. Anything else is one garment, over plain boots. */
function dressed(clothes: string) {
  const own = STATION_OUTFITS[clothes as StationOutfitId];
  return own
    ? {
        equippedComponents: { ...own.equipped },
        dyes: own.dyes,
        ...(own.wear ? { wear: own.wear } : {}),
      }
    : {
        equippedComponents: {
          uniform: clothes,
          boots: "wardrobe-basic-deck-boots",
        } as Record<string, string>,
      };
}
const rough = (clothes: string) => clothes.startsWith("port-");
/** The same shop always has the same person. */
export const shopKeeperLook = (
  { id, planId }: { id: string; planId: string },
  clothes: string,
): NpcLook => ({
  ...person(`${planId}.${id}`, bodyOf(id), rough(clothes)),
  ...dressed(clothes),
});
/** Somebody at a post without a shop (#877). */
export const postLook = (
  post: Pick<StationPost, "id" | "planId" | "bodyType" | "hair">,
  clothes: string,
): NpcLook => ({
  ...person(`${post.planId}.${post.id}`, post.bodyType, rough(clothes)),
  hairStyle: post.hair[0] as NpcLook["hairStyle"],
  hair: post.hair[1],
  ...dressed(clothes),
});

/** A shop figure on a stand: a plain pale body without a face or hair, in the
 * goods it shows over plain work clothes. */
export function shopFigureLook(definitionIds: readonly string[]) {
  return {
    ...person("figure", bodyOf(definitionIds[0]!)),
    facialHair: "none" as const,
    figure: true as const,
    skin: "#B9BECB",
    hairStyle: "none" as const,
    equippedComponents: {
      uniform: "wardrobe-basic-jumpsuit",
      boots: "wardrobe-basic-deck-boots",
      ...Object.fromEntries(
        definitionIds.flatMap((id) => {
          const { equipSlot } = inventoryDefinition(id);
          return equipSlot ? [[equipSlot, id]] : [];
        }),
      ),
    } as Record<string, string>,
  };
}
