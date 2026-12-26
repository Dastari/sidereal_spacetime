/** The board that says which supply ships come next and what they bring (#1438). What stays the same is
 * one fixture of the plan, of the kind `supply-board`; the ships come from the server. */
import type { DeliveryRoute } from "./shop-economy";

/** The next visit of one ship, in words. */
export interface SupplyNow {
  route: DeliveryRoute;
  name: string;
  /** "in 2 h 10 min". */
  when: string;
  /** The one before it was lost, or this one was held up. */
  news?: "lost" | "late";
  /** Kinds of goods, most first. Undefined until it is loaded. */
  brings?: readonly string[];
}
export const SUPPLY_BOARD = {
  row: 1.04,
  head: 0.72,
  /** Clear floor under the board. */
  foot: 0.45,
  pad: 0.18,
  width: 6.76,
} as const;
/** Width, depth and height of the whole board, for so many ships. */
export const supplyBoardSize = (ships: number): [number, number, number] => {
  const { row, head, foot, pad, width } = SUPPLY_BOARD;
  return [
    width,
    0.3,
    Math.round((ships * row + head + foot + pad) * 100) / 100,
  ];
};
/** What a line says under the name of its ship. */
export function supplyLine({ brings, news }: SupplyNow, most = 3) {
  const held = news === "lost" ? "The last one was lost. " : "";
  if (!brings) return `${held}Not loaded yet`;
  if (!brings.length) return `${held}Comes without goods`;
  const more = brings.length - most;
  return `${held}${brings.slice(0, most).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}
