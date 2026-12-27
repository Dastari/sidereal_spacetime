/**
 * Uniques: one design, one source, one large effect of its own, once for each character (wiki
 * `Design/Features/Proposed/RPG Item Rolls and Uniques`). Which models are Uniques is
 * `uniqueQuality` in `./item-rolls`; a Unique that is not listed here has no large effect yet.
 */
import { KEEPSAKE_EFFECTS, type UniqueEffect } from "./item-effects";

export const UNIQUE_EFFECT_OF: Readonly<Record<string, UniqueEffect>> = {
  ...Object.fromEntries(
    Object.keys(KEEPSAKE_EFFECTS).map((key) => [
      key,
      key as keyof typeof KEEPSAKE_EFFECTS,
    ]),
  ),
  "legend-ps16-scour": "groundfault",
};
export const uniqueEffectOf = (definitionId: string) =>
  Object.hasOwn(UNIQUE_EFFECT_OF, definitionId)
    ? UNIQUE_EFFECT_OF[definitionId]
    : undefined;
