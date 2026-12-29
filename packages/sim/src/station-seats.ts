/**
 * The seats and beds of a station: where they are, who can get to them and
 * where one stands up. Client and server ask the same questions here. Seats are
 * places on the loose furniture of the plan, never rows of their own.
 */
import { insidePolygon } from "@sidereal/content/construction-grammar";
import {
  STATION_SEATS,
  clinic,
  TREE_RING_M,
  seatsShareCushion,
  type SeatPose,
  type SeatSpec,
} from "@sidereal/content/seating";
import type { StationPlan } from "@sidereal/content/station-plan";
import { stationPeople } from "@sidereal/content/station-posts";
import {
  canOccupyDeck,
  deckLineOfSight,
  sweepDeckCircle,
  withoutPenetratedObstacles,
} from "./construction-collision";
import {
  CLOSED_PASSAGES,
  STATION_BODY_RADIUS_M,
  wingToStation,
  type CompiledStation,
} from "./station-structure";
import { stationDeckFrame } from "./station-walk";
import { finishSteps } from "./steps";

export interface StationSeat {
  /** `<room>/<piece>-<n>/<place>`: the n-th piece of its kind in the room. */
  id: string;
  room: string;
  deck: number;
  spec: SeatPose;
  /** The piece, `<room>/<piece>-<n>`, or the id of a fixture of the plan. */
  piece: string;
  fixture?: true;
  /** What the piece is made for; the other way to use it comes second. */
  main: boolean;
  /** Places that need a cushion of this one: taken with it, and in its way when taken. */
  shares: readonly string[];
  /** Kept free for somebody of the station, all day (#877). */
  resident: boolean;
  x: number;
  y: number;
  /** The way the sitter looks, or the feet of a lying body point: 0 is +Y,
   * counter-clockwise, radians. */
  facing: number;
  heightM: number;
}

/** How near the middle of a body must be to its place. */
export const SEAT_REACH_M = { sit: 1.3, lie: 2.1 } as const;
/** Only the lying position of the port clinic's medical bed. */
export const isClinicBed = (planId: string, seat: StationSeat) =>
  planId === "nelcynda" &&
  seat.piece === "clinic/bed.medical-1" &&
  seat.spec.pose === "lie";

/** The clinic waives the whole bill for somebody who cannot pay. */
export const treatmentPrice = (credits: bigint) =>
  credits < BigInt(clinic.price) ? 0 : clinic.price;

const CELL_M = 2;
const cellOf = (deck: number, x: number, y: number) =>
  `${deck}:${Math.floor(x / CELL_M)},${Math.floor(y / CELL_M)}`;
interface Index {
  byId: Map<string, StationSeat>;
  cells: Map<string, StationSeat[]>;
}
/** Whether furniture stands right before a place, looking this way. */
function facesCounter(
  station: CompiledStation,
  deck: number,
  x: number,
  y: number,
  facing: number,
) {
  // Only what reaches into the square around the place.
  const blockers = (station.decks.get(deck)?.blockers ?? []).filter(
    ({ polygon }) =>
      polygon.some(([px]) => px > x - 1) &&
      polygon.some(([px]) => px < x + 1) &&
      polygon.some(([, py]) => py > y - 1) &&
      polygon.some(([, py]) => py < y + 1),
  );
  for (let d = 0.5; d < 1; d += 0.1) {
    const at: [number, number] = [
      x - Math.sin(facing) * d,
      y + Math.cos(facing) * d,
    ];
    if (
      blockers.some(
        ({ polygon }) =>
          insidePolygon(polygon, ...at) && !insidePolygon(polygon, x, y),
      )
    )
      return true;
  }
  return false;
}
const indexes = new WeakMap<CompiledStation, Index>();
interface PieceSpot {
  room: { id: string; deck: number };
  wing: StationPlan["wings"][number];
  pieceId: string;
}
/** Seats of the people of a station: who has a round has one at each stop (#879). */
const residentSeats = (plan: StationPlan) =>
  new Set(
    stationPeople(plan).posts.flatMap(({ place, round }) =>
      (round?.stops ?? [place]).flatMap((stop) =>
        "seat" in stop ? [stop.seat] : [],
      ),
    ),
  );

const indexOf = (station: CompiledStation): Index =>
  indexes.get(station) ?? finishSteps(seatSteps(station));

/** Works the list of seats out room by room, so that a picture can be drawn in between. */
export function* seatSteps(station: CompiledStation): Generator<void, Index> {
  const known = indexes.get(station);
  if (known) return known;
  const index: Index = { byId: new Map(), cells: new Map() };
  const residents = residentSeats(station.plan);
  const add = (
    { room, wing, pieceId }: PieceSpot,
    spec: SeatSpec,
    [px, py, pz]: readonly [number, number, number],
    turnDeg: number,
    /** How much wider than its model a fixture is drawn. */
    wide = 1,
    fixture = false,
  ) => {
    const turn = (turnDeg * Math.PI) / 180,
      c = Math.cos(turn),
      s = Math.sin(turn);
    const made: { seat: StationSeat; pose: SeatPose; at: number }[] = [];
    /** `side` -1 puts a place that is given for the side to +X on the other one. */
    const place = (pose: SeatPose, at: number, side: 1 | -1) => {
      const [ox, oy, faceDeg, height = pose.height] = pose.places[at]!,
        face = (faceDeg * Math.PI) / 180,
        // On a piece that is drawn wider one still sits near its edge.
        ahead = (pose.front ?? 0) * (wide - 1),
        sx = ox * wide - Math.sin(face) * ahead,
        sy = oy * wide + Math.cos(face) * ahead;
      const [x, y] = wingToStation(wing, [
        px + c * sx * side - s * sy,
        py + s * sx * side + c * sy,
      ]);
      let facing = ((wing.angleDeg + turnDeg + faceDeg * side) * Math.PI) / 180;
      if (
        pose.turns &&
        !facesCounter(station, room.deck, x, y, facing) &&
        facesCounter(station, room.deck, x, y, facing + Math.PI)
      )
        facing += Math.PI;
      const seatId = `${pieceId}/${made.length + 1}`;
      const seat: StationSeat = {
        id: seatId,
        room: room.id,
        deck: room.deck,
        spec: pose,
        piece: pieceId,
        ...(fixture && { fixture: true }),
        main: pose === spec,
        shares: [],
        resident: residents.has(seatId),
        x,
        y,
        facing,
        heightM: pz + height,
      };
      made.push({ seat, pose, at });
      return seat;
    };
    spec.places.forEach((_, i) => place(spec, i, 1));
    const { also } = spec;
    if (also) {
      const bed = made[0]!.seat;
      // One sits on the side of a bed that is free to get in over.
      const side = also.pose === "sit" ? stationBedSide(station, bed) : 1;
      also.places.forEach((_, i) => place(also, i, side));
    }
    for (const { seat, pose, at } of made) {
      seat.shares = made
        .filter((other) => seatsShareCushion(pose, at, other.pose, other.at))
        .map((other) => other.seat.id);
      index.byId.set(seat.id, seat);
      const key = cellOf(seat.deck, seat.x, seat.y);
      const cell = index.cells.get(key);
      if (cell) cell.push(seat);
      else index.cells.set(key, [seat]);
    }
  };
  for (const [roomId, rows] of Object.entries(station.furnish?.rooms ?? {})) {
    const room = station.rooms.get(roomId),
      wing = room && station.plan.wings.find(({ id }) => id === room.wing);
    if (!room || !wing) continue;
    const count = new Map<string, number>();
    for (const [piece, px, py, pz, turnDeg] of rows) {
      const spec = STATION_SEATS[piece];
      if (!spec) continue;
      const n = (count.get(piece) ?? 0) + 1;
      count.set(piece, n);
      const pieceId = `${roomId}/${piece}-${n}`;
      add({ room, wing, pieceId }, spec, [px, py, pz], turnDeg);
      yield;
    }
  }
  // The ring round a tree belongs to the plan, not to the furniture of a room.
  for (const { id, kind, size, at, raisedM, ...of } of station.plan.fixtures) {
    const room = station.rooms.get(of.room),
      wing = station.plan.wings.find((one) => one.id === of.wing);
    if (kind !== "tree" || !size || !room || !wing) continue;
    add(
      { room, wing, pieceId: id },
      STATION_SEATS["planter.ring"]!,
      [at[0], at[1], raisedM ?? 0],
      of.rotationDeg,
      size[0] / TREE_RING_M,
      true,
    );
  }
  indexes.set(station, index);
  return index;
}

export const stationSeat = (station: CompiledStation, id: string) =>
  indexOf(station).byId.get(id);
export const allStationSeats = (station: CompiledStation) =>
  indexOf(station).byId.values();

function* around(
  station: CompiledStation,
  deck: number,
  x: number,
  y: number,
): Generator<StationSeat> {
  const { cells } = indexOf(station);
  for (let i = -1; i <= 1; i++)
    for (let j = -1; j <= 1; j++)
      yield* cells.get(cellOf(deck, x + i * CELL_M, y + j * CELL_M)) ?? [];
}
/** The seat of a person who sits at this very place, to draw them on it. */
export function stationSeatAt(
  station: CompiledStation,
  deck: number,
  x: number,
  y: number,
): StationSeat | undefined {
  let best: StationSeat | undefined,
    away = 0.02;
  for (const seat of around(station, deck, x, y)) {
    const d = Math.hypot(seat.x - x, seat.y - y);
    if (d < away) [best, away] = [seat, d];
  }
  return best;
}

/** Near enough, with no wall or other furniture between. */
export function canTakeStationSeat(
  station: CompiledStation,
  seat: StationSeat,
  from: { deck: number; x: number; y: number },
): boolean {
  if (
    from.deck !== seat.deck ||
    Math.hypot(from.x - seat.x, from.y - seat.y) > SEAT_REACH_M[seat.spec.pose]
  )
    return false;
  const place: [number, number] = [seat.x, seat.y],
    frame = stationDeckFrame(station, "", seat.deck, CLOSED_PASSAGES, seat);
  return (
    !!frame &&
    deckLineOfSight(
      withoutPenetratedObstacles(frame, place, STATION_BODY_RADIUS_M),
      { shipId: "", deckId: frame.deckId, position: [from.x, from.y] },
      { shipId: "", deckId: frame.deckId, position: place },
    ) &&
    stationSeatExits(station, seat).length > 0
  );
}
/** Whether a body on a place of the piece leaves no room on this one. */
export function stationSeatTaken(
  station: CompiledStation,
  seat: StationSeat,
  sitsOn: (seat: StationSeat) => boolean,
) {
  const occupied = (one: StationSeat) => one.resident || sitsOn(one);
  return (
    occupied(seat) ||
    seat.shares.some((id) => {
      const other = stationSeat(station, id);
      return !!other && occupied(other);
    })
  );
}
/** Free seats in reach, nearest first. */
export function stationSeatsInReach(
  station: CompiledStation,
  from: { deck: number; x: number; y: number },
  taken: (seat: StationSeat) => boolean = () => false,
): StationSeat[] {
  const away = (seat: StationSeat) =>
    Math.hypot(seat.x - from.x, seat.y - from.y);
  return [...around(station, from.deck, from.x, from.y)]
    .filter(
      (seat) =>
        !stationSeatTaken(station, seat, taken) &&
        canTakeStationSeat(station, seat, from),
    )
    .sort((a, b) => away(a) - away(b));
}

const exits = new WeakMap<StationSeat, { x: number; y: number }[]>();
/** To the front first, then to the sides and the back; near before far. */
const TURNS = [0, 30, -30, 60, -60, 90, -90, 120, -120, 150, -150, 180],
  STEPS_M = [0.6, 0.8, 1, 1.3, 1.75, 2];
/**
 * Free floor beside a seat that a body gets to without passing a wall, a shut
 * door or other furniture. The best place is the first.
 */
export function stationSeatExits(
  station: CompiledStation,
  seat: StationSeat,
): readonly { x: number; y: number }[] {
  let found = exits.get(seat);
  if (found) return found;
  found = [];
  exits.set(seat, found);
  const frame = stationDeckFrame(station, "", seat.deck, CLOSED_PASSAGES, seat);
  if (!frame) return found;
  const at = (x: number, y: number) => ({
    shipId: "",
    deckId: frame.deckId,
    position: [x, y] as [number, number],
  });
  const open = withoutPenetratedObstacles(
    frame,
    [seat.x, seat.y],
    STATION_BODY_RADIUS_M,
  );
  for (const step of STEPS_M)
    for (const turn of TURNS) {
      const a = seat.facing + (turn * Math.PI) / 180,
        dx = -Math.sin(a) * step,
        dy = Math.cos(a) * step,
        x = seat.x + dx,
        y = seat.y + dy;
      if (!canOccupyDeck(frame, at(x, y), STATION_BODY_RADIUS_M)) continue;
      // A thin body: a chair at a wall leaves less room than walking needs.
      const [ex, ey] = sweepDeckCircle(
        open,
        at(seat.x, seat.y),
        [dx, dy],
        0.1,
      ).position;
      if (Math.hypot(ex - x, ey - y) < 1e-4) found.push({ x, y });
      if (found.length >= 8) return found;
    }
  return found;
}
/** Which long side of a bed one gets in over: 1 to the left of the lying
 * body's feet-ward look, -1 to the right. The same for everyone who looks. */
export function stationBedSide(station: CompiledStation, seat: StationSeat) {
  const [out] = stationSeatExits(station, seat);
  if (!out) return 1;
  const left =
    -Math.cos(seat.facing) * (out.x - seat.x) -
    Math.sin(seat.facing) * (out.y - seat.y);
  return left < 0 ? -1 : 1;
}
