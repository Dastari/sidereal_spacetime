import { factionUnique } from "./faction-uniques";
import { isFactionSignature } from "./faction-signatures";
import { uniqueQuality } from "./item-rolls";

/** What is won or given, and never made: every Unique and the named armour sets. */
export const isFound = (id: string) =>
  uniqueQuality(id) !== undefined ||
  !!factionUnique(id) ||
  isFactionSignature(id) ||
  /^wardrobe-(epic|legend)-/.test(id);
