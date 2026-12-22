import type { StationRoom } from "./station-plan";

/** Pictures on signs. Each is drawn as strokes by the renderer. */
export type SignIcon =
  | "shield"
  | "crate"
  | "target"
  | "bed"
  | "cup"
  | "bowl"
  | "glass"
  | "tree"
  | "book"
  | "gear"
  | "recycle"
  | "eye"
  | "people"
  | "info"
  | "medical"
  | "case"
  | "ship"
  | "key"
  | "drone"
  | "pistol"
  | "helmet"
  | "bag"
  | "engine"
  | "bolt"
  | "turret"
  | "paint"
  | "wrench"
  | "belt"
  | "lift"
  | "lock";

/** First match wins, so the narrow words come before the wide ones. */
const WORDS: readonly [RegExp, SignIcon][] = [
  [/security|checkpoint|inspection/i, "shield"],
  [/shield|turret|guns &/i, "turret"],
  [/drone/i, "drone"],
  [/hangar|dock|gates|wharf|ship row|ship hall/i, "ship"],
  [/vacuum|EVA|suits|armour(?! )/i, "helmet"],
  [/armoury|weapons|gunsmith/i, "pistol"],
  [/range|arena|proving|ready/i, "target"],
  [/medical/i, "medical"],
  [/hotel|quarters/i, "bed"],
  [/noodle|mess|food/i, "bowl"],
  [/bar$/i, "glass"],
  [/lounge|baggage/i, "case"],
  [/library|research|blueprint/i, "book"],
  [/lifts/i, "lift"],
  [/lockers|store|vault/i, "lock"],
  [/reactor|power/i, "bolt"],
  [/engine/i, "engine"],
  [/paint/i, "paint"],
  [/gunsmith|refit|workshop/i, "wrench"],
  [/recycl/i, "recycle"],
  [/refinery|factory|air & water|works/i, "gear"],
  [/belt|warehouse/i, "belt"],
  [/cargo|exchange|freight|stock|hopper|silo/i, "crate"],
  [/counter|desk|administration|council|director|guild/i, "people"],
  [/gallery|spectator|control/i, "eye"],
  [/general|market/i, "bag"],
  [/atrium/i, "tree"],
];
export function roomIcon(room: Pick<StationRoom, "name">): SignIcon {
  return WORDS.find(([word]) => word.test(room.name))?.[1] ?? "info";
}
/** The second line of a door header. */
export const accessLine = (access: StationRoom["access"]) =>
  access === "staff" ? "Authorised crew only" : "Open to all";
