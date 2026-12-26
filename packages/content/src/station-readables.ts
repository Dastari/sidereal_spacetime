/**
 * What can be read on a station (#1783): screens, terminals, notes and pads. Everybody may know that they
 * are there, so the browser has this list. What stands on them only the server knows
 * (stories/knowledge.ts), and it tells whoever has read it.
 */
import type { BriefingKind } from "./screen-briefings";

export type ReadableKind = "screen" | "terminal" | "note" | "pad";
export interface StationReadable {
  readonly planId: string;
  /** The piece of furniture that it is, as `stationPieceRows` names it. */
  readonly piece: string;
  readonly kind: ReadableKind;
  readonly name: string;
  /** What sort of wall screen it is. That much everybody sees. */
  readonly face?: BriefingKind;
  /** Not meant for visitors. Whoever is seen with it is told so. */
  readonly staff?: true;
  /** Reading takes so long. */
  readonly seconds: number;
}
/** Which one it is in the whole world of stations: `<plan>:<piece>`. */
export const readableKey = ({
  planId,
  piece,
}: Pick<StationReadable, "planId" | "piece">) => `${planId}:${piece}`;

export const STATION_READABLES: readonly StationReadable[] = [
  {
    ...{ planId: "keystone", piece: "ready/screen.wall.1-1" },
    ...{ kind: "screen", name: "Briefing screen", face: "pirates" },
    seconds: 4,
  },
  {
    ...{ planId: "keystone", piece: "security/top.monitor-1" },
    ...{ kind: "terminal", name: "Duty terminal", staff: true },
    seconds: 7,
  },
  {
    ...{ planId: "keystone", piece: "eva/top.tablet-1" },
    ...{ kind: "note", name: "Folded note" },
    seconds: 2,
  },
  {
    ...{ planId: "keystone", piece: "mess/top.tablet-1" },
    ...{ kind: "pad", name: "Left data pad" },
    seconds: 2,
  },
];
export const readableOn = (planId: string, piece: string) =>
  STATION_READABLES.find((r) => r.planId === planId && r.piece === piece);
