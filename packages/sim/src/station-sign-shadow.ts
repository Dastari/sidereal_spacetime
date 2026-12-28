import type { StationFurnish } from "@sidereal/content/station-furnish";
import { neonStrokes } from "@sidereal/content/station-neon-strokes";
import type {
  StationFixture,
  StationPlan,
  StationPoint,
  StationRect,
} from "@sidereal/content/station-plan";
import { layoutSignRows } from "@sidereal/content/station-sign-layout";
import { SIGN_CELL } from "@sidereal/content/station-sign-text";
import {
  SIGN_PAD_M,
  stationDoorSigns,
  stationSigns,
  type StationDoorSign,
  type StationFacing,
  type StationSign,
} from "@sidereal/content/station-wayfinding";
import { stationFixtureSize } from "./station-structure";

/**
 * Where hanging signs and shop boards are, and the strip of floor each hides,
 * as kiosks and standing boards do, from the deck camera when a player arrives:
 * the camera looks north and down at 35.26 degrees. Words on the floor stay out of those strips.
 */

/** Underside of an overhead sign, and the top of the beam that holds it. */
export const SIGN_BOTTOM_M = 2.45;
export const SIGN_FRAME_M = 2.6;
export const SIGN_WALL_SIDE_M = 0.4;
/** Walls between the camera and the player are cut to this height. */
export const STATION_CUT_WALL_M = 1.1;
/** Signs on a wall that is cut low stand this far above it, over the doors. */
export const LOW_BOARD_M = 0.16;
/** The dark board a shop's neon is mounted on. */
export const NEON_BOARD = { bottom: 2.62, height: 1.3 } as const;
/** Part of that board for the room code and what the door does. */
export const NEON_CODE_M = 1.45;
/** Widest a shop's neon gets. */
export const NEON_MOST_M = 6.4;
/** Thickness of a sign's case. */
export const SIGN_THICK_M = 0.12;
/** How far the frame of a door stands out from the middle of its wall:
 * scripts/art_library/station_kit/openings.py. */
const FRAME_OUT_M: Partial<Record<StationDoorSign["kind"], number>> = {
  sliding: 0.42,
  glass: 0.38,
  staff: 0.26,
  counter: 0.42,
  arch: 0.5,
  cargo: 0.54,
  airlock: 0.56,
};
/** From the middle of the wall to the face of the board over a door: the board
 * lies flat against the frame. */
export const doorBoardOut = ({ kind }: Pick<StationDoorSign, "kind">) =>
  (FRAME_OUT_M[kind] ?? 0.6) + SIGN_THICK_M + 0.02;
/** From the middle of a wall to the face of its panels. */
export const WALL_FACE_M = 0.17;
/** Signs on a wall end this far before the next wall. */
const CORNER_M = 0.3;
/** Small plate beside a door in a wall that is cut low. */
export const DOOR_PLATE = { width: 2, height: 0.72 } as const;

/** Room for a sign on the wall of a door, from corner to corner. */
export function signWallSpan(
  { axis }: Pick<StationDoorSign, "axis">,
  room: StationRect,
): [from: number, to: number] {
  const i = axis === "x" ? 0 : 1,
    gap = WALL_FACE_M + CORNER_M;
  return [room[i] + gap, room[i + 2] - gap];
}
const along = (
  { axis, at }: Pick<StationDoorSign, "axis" | "at">,
  v: number,
): StationPoint => (axis === "x" ? [v, at[1]] : [at[0], v]);
/** Middle of a board over a door, on the wall line. Near a corner it moves
 * aside, so that no part of it is in the next wall. */
export function doorBoardAt(
  door: Pick<StationDoorSign, "axis" | "at">,
  width: number,
  room: StationRect,
) {
  const [lo, hi] = signWallSpan(door, room),
    v = door.at[door.axis === "x" ? 0 : 1];
  return along(
    door,
    width > hi - lo
      ? (lo + hi) / 2
      : Math.min(hi - width / 2, Math.max(lo + width / 2, v)),
  );
}
/** Middle of the plate beside a door in a low wall, on the side with room. */
export function doorPlateAt(
  door: Pick<StationDoorSign, "axis" | "at" | "width">,
  room: StationRect,
) {
  const [lo, hi] = signWallSpan(door, room),
    v = door.at[door.axis === "x" ? 0 : 1],
    half = DOOR_PLATE.width / 2,
    off = door.width / 2 + half + 0.25;
  const free = [v + off, v - off].find((m) => m - half >= lo && m + half <= hi);
  return along(door, free ?? Math.min(hi - half, Math.max(lo + half, v + off)));
}

/** Letter height and width of a neon: as large as its place allows. */
export function neonSize(
  fixture: Pick<StationFixture, "text" | "icon">,
  name: string,
) {
  const { width } = neonStrokes(fixture.text ?? name, fixture.icon);
  // Its picture is higher than the letters; both keep off the edge of the board.
  const cap = Math.min(0.78, NEON_MOST_M / width);
  return { cap, width: width * cap };
}
export const neonBoardWidth = (neon: number) => neon + NEON_CODE_M + 0.5;
/** Every neon with the door of its shop. */
export const stationNeons = (
  plan: StationPlan,
  doors: readonly StationDoorSign[] = stationDoorSigns(plan),
) =>
  plan.fixtures
    .filter((f) => f.kind === "neon")
    .flatMap((fixture) => {
      const door = doors.find(
        (d) =>
          d.to === fixture.room &&
          Math.hypot(d.at[0] - fixture.at[0], d.at[1] - fixture.at[1]) < 3,
      );
      return door ? [{ fixture, door }] : [];
    });

/** How far each side of a hanging sign leans back, towards the camera above. */
export const SIGN_LEAN = Math.PI / 30;
/**
 * Place and size of an overhead sign. It hangs across the way and never turns:
 * one side for each way of walking, back to back.
 */
export const GUIDE_STRIP_M = 0.45;
export function overheadBox(
  sign: StationSign,
  room: StationRect,
  strip = false,
) {
  const sides = sign.across.map((facing) => ({
    facing,
    ...layoutSignRows(sign.faces[facing].rows, sign.columns),
  }));
  const width = sign.columns * sign.cellWidth + SIGN_PAD_M * 2,
    height =
      Math.max(...sides.map(({ lines }) => lines)) * SIGN_CELL.height +
      SIGN_PAD_M * 2 +
      (strip ? GUIDE_STRIP_M : 0);
  // Near a wall it slides along itself.
  const axis = sign.across[0] % 2,
    at: [number, number] = [...sign.at];
  const half = width / 2 + SIGN_WALL_SIDE_M;
  const [lo, hi] = [room[axis] + half, room[axis + 2] - half];
  at[axis] = lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, at[axis]));
  // The strip slides down from the case. Its roofline stays put and the
  // bottom still clears a two-metre passage, also at the normal camera.
  const bottom =
    SIGN_BOTTOM_M - (strip ? GUIDE_STRIP_M * Math.cos(SIGN_LEAN) : 0);
  // Hang the hotel guide over the aisle beside the pods, even with
  // its notice strip lowered. The two posts stay in their sockets.
  const hotel = sign.room === "hotel" && sign.id === "sign-hanging-149";
  const stairs = sign.room === "shops" && sign.id === "sign-hanging-157";
  // The short arms carry the beam clear of the stair landing. Slide
  // the panel along the beam too, so the stair frame hides no arrow.
  const offsetX = hotel ? -5.25 : 0,
    offsetY = stairs ? 1.1 : 0;
  if (stairs) at[0] -= 2.65;
  at[1] += offsetY;
  at[0] += offsetX;
  return {
    sides,
    at: at as StationPoint,
    width,
    height,
    bottom,
    offsetX,
    offsetY,
  };
}
/** From the middle of a two-sided sign to each face, at its lower edge. */
export const signHalfDepth = (height: number) =>
  Math.sin(SIGN_LEAN) * height + SIGN_THICK_M;

/**
 * Metres of floor hidden for each metre of height: 1.41 in the middle of the
 * picture, less nearer to the camera and more further away.
 */
const REACH = { near: 1.2, far: 1.65 } as const;
/** Height of a whole wall. */
const WALL_M = 4;
/** What a scanner gate takes up; it is no obstacle in the plan. */
const GATE_M = [2.2, 1.2, 2.4] as const;
/** Letters keep this far from the edge of a sign, as seen on the screen. */
const CLEAR_M = 0.2;

/** What stands lower than this hides next to nothing. */
const TALL_M = 1.5;

export interface SignShadow {
  sign: string;
  wing: string;
  deck: number;
  rect: StationRect;
}

/** Height of the frame around a lift or hoist, and of a flight of stairs. */
const LIFT_M = 3.4,
  FLIGHT_M = 4;
/** Things away from the middle of the picture lean outwards, more the higher. */
const LEAN = 0.2;

export interface TallShadow extends SignShadow {
  /** Behind a lift or stairs. */
  link: boolean;
  /** Behind a counter or case, not higher than a person's chest. */
  low: boolean;
}

/** Furniture lower than this hides hardly a strip of floor. */
const LOW_M = 0.7;

/**
 * Floor behind lifts, stairs going up, kiosks and furniture. Words keep off it
 * if they find another place, and off that behind a lift or stair above all:
 * the rest moves out from behind a shelf as one walks.
 */
export function tallShadows(
  plan: StationPlan,
  furnish?: StationFurnish,
): TallShadow[] {
  const out: TallShadow[] = [];
  const add = (
    { id, wing, deck }: { id: string; wing: string; deck: number },
    [x0, , x1, y1]: readonly number[],
    top: number,
    link = false,
  ) => {
    // The frame of a lift is seen through at its sides.
    const lean = link ? 0 : top * LEAN;
    out.push({
      link,
      low: top < TALL_M,
      sign: id,
      wing,
      deck,
      rect: [x0 - lean, y1, x1 + lean, y1 + top * Math.SQRT2],
    });
  };
  for (const { id, wing, kind, rect, stops } of plan.links) {
    const top = Math.max(...stops.map(({ deck }) => deck));
    for (const { deck } of stops)
      if (kind !== "stair" || deck < top)
        add(
          { id, wing, deck },
          rect,
          kind === "stair" ? FLIGHT_M : LIFT_M,
          true,
        );
  }
  for (const f of plan.fixtures) {
    const size = stationFixtureSize(f);
    if (!size || size[2] < TALL_M || f.kind === "tree") continue;
    const [w, d] =
      Math.round(f.rotationDeg / 90) % 2 ? [size[1], size[0]] : size;
    const [x, y] = f.at;
    add(f, [x - w / 2, y - d / 2, x + w / 2, y + d / 2], size[2]);
  }
  for (const room of plan.rooms)
    for (const [x, y, w, d, top, turnDeg = 0] of furnish?.blockers[room.id] ??
      []) {
      if (top < LOW_M) continue;
      const turn = (turnDeg * Math.PI) / 180,
        c = Math.abs(Math.cos(turn)),
        n = Math.abs(Math.sin(turn)),
        hw = (w * c + d * n) / 2,
        hd = (w * n + d * c) / 2;
      const rect = [x - hw, y - hd, x + hw, y + hd];
      add({ ...room, id: `furniture/${room.id}` }, rect, top);
    }
  return out;
}

export function stationSignShadows(
  plan: StationPlan,
  signs = stationSigns(plan),
  doors = stationDoorSigns(plan),
): SignShadow[] {
  const rooms = new Map(plan.rooms.map((r) => [r.id, r]));
  const out: SignShadow[] = [];
  const add = (
    { id, wing, deck }: { id: string; wing: string; deck: number },
    [x, y]: StationPoint,
    width: number,
    bottom: number,
    top: number,
  ) =>
    out.push({
      sign: id,
      wing,
      deck,
      rect: [
        x - width / 2 - CLEAR_M,
        y + bottom * REACH.near - CLEAR_M,
        x + width / 2 + CLEAR_M,
        y + top * REACH.far + CLEAR_M,
      ],
    });

  for (const sign of signs.flatMap((s) => (s.second ? [s, s.second] : [s]))) {
    const { at, width, height, bottom } = overheadBox(
      sign,
      rooms.get(sign.room)!.rect,
      true,
    );
    const top = bottom + height;
    if (sign.across[0] % 2 === 0) add(sign, at, width, bottom, top);
    else {
      // Seen end on: a narrow strip, as long as the sign and what it hides.
      const half = signHalfDepth(height) + CLEAR_M;
      out.push({
        sign: sign.id,
        wing: sign.wing,
        deck: sign.deck,
        rect: [
          at[0] - half,
          at[1] - width / 2 + bottom * REACH.near - CLEAR_M,
          at[0] + half,
          at[1] + width / 2 + top * REACH.far + CLEAR_M,
        ],
      });
    }
  }
  // Boards, kiosks and gates that stand on the floor. A tree is seen through.
  for (const f of plan.fixtures) {
    const size = f.kind === "scanner-gate" ? GATE_M : stationFixtureSize(f);
    if (!size || size[2] < TALL_M || f.kind === "tree") continue;
    const turned = Math.round(f.rotationDeg / 90) % 2 !== 0;
    const [w, d] = turned ? [size[1], size[0]] : size;
    add(f, [f.at[0], f.at[1] + d / 2], w, 0, size[2]);
  }
  // The end of a wall between two rooms to the south stands up in the picture.
  for (const room of plan.rooms) {
    const [x0, y0, x1] = room.rect;
    if (room.kind === "void") continue;
    const ends = new Set(
      plan.rooms
        .filter(
          (r) =>
            r.deck === room.deck &&
            r.wing === room.wing &&
            r.kind !== "void" &&
            r.rect[3] === y0,
        )
        .flatMap((r) => [r.rect[0], r.rect[2]])
        .filter((x) => x > x0 && x < x1),
    );
    for (const x of ends)
      add({ ...room, id: `wall/${room.id}/${x}` }, [x, y0], 0.25, 0, WALL_M);
  }
  const neons = new Map(
    stationNeons(plan, doors).map(({ fixture, door }) => [
      door.door,
      { door, width: neonBoardWidth(neonSize(fixture, door.name).width) },
    ]),
  );
  const low = STATION_CUT_WALL_M + LOW_BOARD_M;
  for (const door of doors) {
    if (door.axis !== "x") continue;
    const place = {
      id: door.door,
      wing: rooms.get(door.from)!.wing,
      deck: door.deck,
    };
    const neon = neons.get(door.door),
      room = rooms.get(door.from)!.rect;
    const shop = neon?.door === door ? neon : undefined;
    if (door.facing === 2) {
      // On the wall in front of the player, which is cut low.
      if (shop)
        add(
          place,
          doorBoardAt(door, shop.width, room),
          shop.width,
          low,
          low + NEON_BOARD.height,
        );
      else
        add(
          place,
          doorPlateAt(door, room),
          DOOR_PLATE.width,
          low,
          low + DOOR_PLATE.height,
        );
    } else if (shop)
      // Over a shop window: words inside the shop show through the glass.
      add(
        place,
        doorBoardAt(door, shop.width, room),
        shop.width,
        0,
        NEON_BOARD.bottom + NEON_BOARD.height,
      );
  }
  return out;
}
