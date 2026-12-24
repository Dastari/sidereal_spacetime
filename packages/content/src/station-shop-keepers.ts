import { inventoryDefinition } from "./inventory";
import type { StationPost } from "./station-posts";
import type { ShopFitout } from "./station-shops";

/**
 * How the people of a station look (#490, #877): a body in work clothes.
 * Who they are is in `npcs.ts`.
 */
const CLOTHES: Readonly<Record<ShopFitout, readonly string[]>> = {
  warm: ["study-clothing-civilian", "study-clothing-civilian_f"],
  bright: ["study-clothing-civilian_f", "study-clothing-civilian"],
  dark: ["study-clothing-security"],
  workshop: ["study-clothing-mechanic", "study-clothing-engineer"],
  clean: ["study-clothing-scientist"],
};
const SKIN = ["#CF9782", "#8F5B41", "#BD8265", "#6E4531", "#C98F76"];
const HAIR = ["#302329", "#5A3A28", "#8A8D93", "#1F1B1E", "#743A2A"];
const CUTS = [
  "hair.crop",
  "hair.bun",
  "hair.short_side",
  "hair.short_bob",
  "hair.tousled",
  "hair.high_ponytail",
] as const;

/** A face and hair that always belong to this id. */
function person(id: string) {
  let n = 0;
  for (const letter of id) n = (n * 31 + letter.charCodeAt(0)) >>> 0;
  const pick = <T>(from: readonly T[], step: number) =>
    from[Math.floor(n / step) % from.length]!;
  return {
    pick,
    look: {
      bodyType: pick(["male", "female"] as const, 1),
      skin: pick(SKIN, 2),
      hair: pick(HAIR, 10),
      hairStyle: pick(CUTS, 50),
    },
  };
}
const dressed = (uniform: string): Record<string, string> => ({
  uniform,
  boots: "wardrobe-basic-deck-boots",
});
/** The same shop always has the same person. */
export function shopKeeperLook(shopId: string, fitout: ShopFitout) {
  const { pick, look } = person(shopId);
  return {
    ...look,
    equippedComponents: dressed(`wardrobe-${pick(CLOTHES[fitout], 300)}`),
  };
}
/** Somebody at a post without a shop (#877). */
export const postLook = (post: StationPost): NpcLook => ({
  ...person(post.id).look,
  bodyType: post.bodyType,
  hairStyle: post.hair[0] as NpcLook["hairStyle"],
  hair: post.hair[1],
  equippedComponents: dressed(post.clothes),
});
export type NpcLook = ReturnType<typeof shopKeeperLook>;

/** A shop figure on a stand: a plain pale body without a face or hair, in the
 * goods it shows over plain work clothes. */
export function shopFigureLook(definitionIds: readonly string[]) {
  return {
    ...shopKeeperLook(definitionIds[0]!, "clean"),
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
