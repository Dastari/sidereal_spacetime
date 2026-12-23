/**
 * One seated pose and one lying pose for every seat and bed in the game (owner,
 * 2026-12-23). The numbers in `seating.v1.json` are what furniture and ships are
 * built to; `seatProblems` says where a piece does not keep to them.
 */
import file from "./seating.v1.json";

/** x and y on the piece, degrees (0 looks to +Y, counter-clockwise), own height. */
export type SeatPlace = [
  x: number,
  y: number,
  faceDeg: number,
  heightM?: number,
];
export interface SeatSpec {
  name: string;
  pose: "sit" | "lie";
  /** Top of the cushion or mattress above the floor, metres. */
  height: number;
  /** From the place to the front edge of the seat. */
  front?: number;
  /** From the place back to the backrest; none when there is no backrest. */
  back?: number;
  /** Where the feet go on a high seat: its top, and how far before the front edge. */
  rest?: { height: number; ahead: number };
  /** A bed is got into over its long side or from its foot end. */
  entry?: "side" | "foot";
  /** From the middle of the lying body to that edge. */
  edge?: number;
  places: SeatPlace[];
  /** Round, without a back: one sits towards the counter that is near it. */
  turns?: true;
}

export const SEATING_STANDARD = { sit: file.sit, lie: file.lie } as unknown as {
  sit: {
    height: number;
    heightRange: [number, number];
    footRestBelow: [number, number];
    hipsBehindFront: number;
    frontToBackrest: number;
    frontToBackrestWithPack: number;
    backrestDeg: [number, number];
    width: number;
    legRoom: number;
    standRoom: number;
  };
  lie: {
    heightRange: [number, number];
    length: number;
    width: number;
    headroom: number;
    standRoom: number;
  };
};
/** Seats and beds of the station furniture by kind of piece. */
export const STATION_SEATS = file.station as unknown as Record<
  string,
  SeatSpec
>;

/** From the front edge to the backrest, or undefined without one. */
export const seatDepth = (seat: Pick<SeatSpec, "front" | "back">) =>
  seat.back === undefined ? undefined : (seat.front ?? 0) + seat.back;
/** A worn pack has room between the sitter and the backrest. */
export const seatHasPackRoom = (seat: Pick<SeatSpec, "front" | "back">) =>
  (seatDepth(seat) ?? Infinity) >= SEATING_STANDARD.sit.frontToBackrestWithPack;

/** What keeps the common pose from fitting this piece. Empty when it fits. */
export function seatProblems(seat: SeatSpec): string[] {
  const { sit, lie } = SEATING_STANDARD,
    out: string[] = [];
  for (const height of new Set(
    seat.places.map(([, , , h]) => h ?? seat.height),
  ))
    if (seat.pose === "lie") {
      if (height < lie.heightRange[0] || height > lie.heightRange[1])
        out.push(`the mattress is ${height} m high`);
    } else if (seat.rest) {
      const below = height - seat.rest.height;
      if (below < sit.footRestBelow[0] || below > sit.footRestBelow[1])
        out.push(`the foot rest is ${below.toFixed(2)} m below the seat`);
    } else if (height < sit.heightRange[0] || height > sit.heightRange[1])
      out.push(`the seat is ${height} m high`);
  const depth = seatDepth(seat);
  if (seat.pose === "sit" && depth !== undefined && depth < sit.frontToBackrest)
    out.push(`the backrest is ${depth.toFixed(2)} m behind the front edge`);
  return out;
}
