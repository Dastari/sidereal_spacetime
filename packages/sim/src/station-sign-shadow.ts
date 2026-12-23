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
  stationDoorSigns,
  stationSigns,
  type StationDoorSign,
  type StationFacing,
  type StationSign,
} from "@sidereal/content/station-wayfinding";
import { stationFixtureSize } from "./station-structure";

/**
 * Where hanging signs and shop boards are, and the strip of floor each hides,
 * as kiosks and standing boards do, from the deck camera when a player arrives: the camera looks north and down
 * at 35.26 degrees. Words on the floor stay out of those strips.
 */

/** Underside of an overhead sign, and the top of the beam that holds it. */
export const SIGN_BOTTOM_M = 2.45;
export const SIGN_FRAME_M = 2.6;
export const SIGN_PAD_M = 0.14;
export const SIGN_WALL_SIDE_M = 0.4;
/** Walls between the camera and the player are cut to this height. */
export const STATION_CUT_WALL_M = 1.1;
/** Signs on a wall that is cut low stand this far above it, over the doors. */
export const LOW_BOARD_M = 0.16;
/** The dark board a shop's neon is mounted on. */
export const NEON_BOARD = { bottom: 2.62, height: 1.3, lean: 0.12 } as const;
/** Part of that board for the room code and what the door does. */
export const NEON_CODE_M = 1.45;
/** Widest a shop's neon gets. */
export const NEON_MOST_M = 6.4;
/** A board over a door hangs this far out, clear of the door's own frame. */
export const DOOR_BOARD_OUT_M = 0.78;
/** Small plate beside a door in a wall that is cut low. */
export const DOOR_PLATE = { width: 1.5, height: 0.72 } as const;
export const doorPlateBeside = (door: Pick<StationDoorSign, "width">) =>
  door.width / 2 + DOOR_PLATE.width / 2 + 0.25;

/** Letter height and width of a neon: as large as its place allows. */
export function neonSize(
  fixture: Pick<StationFixture, "text" | "icon">,
  name: string,
) {
  const { width } = neonStrokes(fixture.text ?? name, fixture.icon);
  const cap = Math.min(0.82, NEON_MOST_M / width);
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

/** Place and size of an overhead sign, turned to one side. */
export function overheadBox(
  sign: StationSign,
  facing: StationFacing,
  room: StationRect,
) {
  const placed = layoutSignRows(sign.faces[facing].rows, sign.columns);
  const width = sign.columns * sign.cellWidth + SIGN_PAD_M * 2,
    height = placed.lines * SIGN_CELL.height + SIGN_PAD_M * 2;
  // Turned a quarter it may reach a wall: slide it along itself.
  const axis = facing % 2,
    at: [number, number] = [...sign.at];
  const half = width / 2 + SIGN_WALL_SIDE_M;
  const [lo, hi] = [room[axis] + half, room[axis + 2] - half];
  at[axis] = lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, at[axis]));
  return { ...placed, at: at as StationPoint, width, height };
}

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

export function stationSignShadows(plan: StationPlan): SignShadow[] {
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

  for (const sign of stationSigns(plan)) {
    const { at, width, height } = overheadBox(
      sign,
      0,
      rooms.get(sign.room)!.rect,
    );
    add(sign, at, width, SIGN_BOTTOM_M, SIGN_BOTTOM_M + height);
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
  const doors = stationDoorSigns(plan);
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
    const neon = neons.get(door.door);
    const shop = neon?.door === door ? neon : undefined;
    if (door.facing === 2) {
      // On the wall in front of the player, which is cut low.
      if (shop) add(place, door.at, shop.width, low, low + NEON_BOARD.height);
      else
        add(
          place,
          [door.at[0] + doorPlateBeside(door), door.at[1]],
          DOOR_PLATE.width,
          low,
          low + DOOR_PLATE.height,
        );
    } else if (shop)
      // Over a shop window: words inside the shop show through the glass.
      add(place, door.at, shop.width, 0, NEON_BOARD.bottom + NEON_BOARD.height);
  }
  return out;
}
