/**
 * The pair of wild gates (#248): one off the usual ways near Bise, one near the ice rocks of Alisio in the
 * second system. Nobody is told where they are: a player finds one, or hears of them. Not in any world
 * until an operator places them. Places are a proposal.
 */
import { ACUBENS, HOME_SYSTEM } from "./star-systems";

export interface WildGate {
  id: string;
  systemId: string;
  name: string;
  x: number;
  y: number;
  heading: number;
}
/** Beyond a body, seen from what it goes round: ships fly in outwards, and come out back towards it. */
const beyond = (
  body: { x: number; y: number },
  round: { x: number; y: number },
  m: number,
) => {
  const dx = body.x - round.x,
    dy = body.y - round.y,
    far = Math.hypot(dx, dy);
  return {
    x: Math.round(body.x + (dx / far) * m),
    y: Math.round(body.y + (dy / far) * m),
    heading: Math.atan2(-dx, dy),
  };
};
const alisio = ACUBENS.bodies.find(({ key }) => key === "alisio")!;

export const WILD_GATES: readonly [WildGate, WildGate] = [
  {
    ...{ id: "wild-gate-bise", systemId: HOME_SYSTEM },
    name: "Wild gate at Bise",
    // Bise II, from Bise: 40 km behind the moon.
    ...beyond({ x: -357_467, y: -113_631 }, { x: -120, y: 210 }, 40_000),
  },
  {
    ...{ id: "wild-gate-alisio", systemId: ACUBENS.id },
    name: "Wild gate at Alisio",
    ...beyond(alisio, ACUBENS.map.center, 90_000),
  },
];
