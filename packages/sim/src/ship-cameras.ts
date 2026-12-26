/**
 * The cameras of a ship and the screens that show them (#1761). Both follow from
 * its plan: one camera in the hold and in the airlock, one over each hatch
 * outside, and one under the first gun on the roof. The pictures are on the desk
 * round the pilot's chair. Metres in the frame of the ship: x starboard, y fore.
 */
import {
  G,
  NORMAL_VECTOR,
  TEXEL,
  type FaceNormal,
} from "@sidereal/content/construction-grammar";
import {
  COMMAND_POST,
  fixtureSize,
  type PrefabFixture,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import type {
  ScreenSlot,
  StationScreen,
} from "@sidereal/content/station-screens";
import { prefabToShipMetres } from "./prefab-construction";

export interface ShipCamera {
  id: string;
  /** What its picture is called: the name of the room, from the plan. */
  name: string;
  /** Under the name. */
  part: "inside" | "outside" | "gun";
  room: string | undefined;
  x: number;
  y: number;
  /** Over the plane that decks are measured from. */
  z: number;
  /** Clockwise from fore, radians. */
  yaw: number;
  down: number;
}
const FLOOR_M = G.deck.floorTopTexels * TEXEL,
  ROOF_M = G.deck.roofTexels * TEXEL;
/** Clear of the corner of a room, under the top of its walls. */
const CORNER_M = 0.4;
/** Clear of the hull over a hatch. */
const OFF_HULL_M = 0.7;
const YAW: Record<FaceNormal, number> = {
  fore: 0,
  starboard: Math.PI / 2,
  aft: Math.PI,
  port: -Math.PI / 2,
};

/** The airlock first: who waits there is what a crew asks most. */
export function shipCameras(doc: ShipPrefabDocumentV1): readonly ShipCamera[] {
  const toShip = prefabToShipMetres(doc),
    /** The room behind a hatch. */
    behind = ({ at, normal }: ShipPrefabDocumentV1["mounts"][number]) => {
      const [nx, ny] = NORMAL_VECTOR[normal ?? "starboard"],
        [x, y] = [at[0] - nx / 2, at[1] - ny / 2];
      return doc.rooms.find(
        ({ deck, rect: [x0, y0, x1, y1] }) =>
          deck === 0 && x >= x0 && x <= x1 && y >= y0 && y <= y1,
      );
    },
    hatches = doc.mounts
      .filter(({ attach }) => attach === "edge")
      .sort(
        (a, b) =>
          Number(behind(b)?.type === "airlock") -
          Number(behind(a)?.type === "airlock"),
      );
  const outside = hatches.flatMap((hatch): ShipCamera[] => {
    const room = behind(hatch),
      normal = hatch.normal ?? "starboard",
      [nx, ny] = NORMAL_VECTOR[normal],
      [x, y] = toShip([
        hatch.at[0] + nx * OFF_HULL_M,
        hatch.at[1] + ny * OFF_HULL_M,
      ]);
    return room
      ? [
          {
            ...{ id: `out:${hatch.id}`, name: room.label, part: "outside" },
            ...{ room: undefined, x, y, z: ROOF_M, yaw: YAW[normal] },
            down: 0.62,
          },
        ]
      : [];
  });
  const inside = doc.rooms.flatMap((room): ShipCamera[] => {
    const [x0, y0, x1, y1] = room.rect,
      hatch = hatches.find((h) => behind(h) === room);
    if (room.deck !== 0 || !(hatch || room.cargoGrid)) return [];
    const far = hatch?.at ?? [x1, y1],
      // From the corner that is farthest from the hatch, so that it is in view.
      at = [
        far[0] > (x0 + x1) / 2 ? x0 + CORNER_M : x1 - CORNER_M,
        far[1] > (y0 + y1) / 2 ? y0 + CORNER_M : y1 - CORNER_M,
      ] as [number, number],
      [x, y] = toShip(at),
      [cx, cy] = toShip([(x0 + x1) / 2, (y0 + y1) / 2]);
    return [
      {
        ...{ id: `in:${room.id}`, name: room.label, part: "inside" },
        ...{ room: room.id, x, y, z: G.deck.wallTopTexels * TEXEL - 0.1 },
        ...{ yaw: Math.atan2(cx - x, cy - y), down: 0.6 },
      },
    ];
  });
  const tile = doc.mountTiles?.find(({ kind }) => kind === "turret");
  const gun = tile
    ? ((): ShipCamera[] => {
        const cells = G.mountSizes[tile.size].cells,
          [nx, ny] = NORMAL_VECTOR[tile.facing],
          [x, y] = toShip([
            tile.at[0] + cells / 2 + nx * (cells / 2 + 0.2),
            tile.at[1] + cells / 2 + ny * (cells / 2 + 0.2),
          ]);
        return [
          {
            ...{ id: `gun:${tile.id}`, name: "Roof", part: "gun" },
            ...{ room: undefined, x, y, z: ROOF_M + 0.9 },
            ...{ yaw: YAW[tile.facing], down: 0.1 },
          },
        ];
      })()
    : [];
  return [...outside, ...inside, ...gun];
}

/** The glasses of the desks round the pilot, from the middle of the desk: metres to the
 * right of who sits there, away from them, and over the floor. From
 * `cabin.command.front` and `.side`, a good centimetre before what is painted there. */
const FRONT = [
  // The two round corners beside the middle turn by 15 degrees.
  { id: "port", right: -0.708, off: 0.277, turn: -15, wide: 0.352 },
  { id: "main", right: 0, off: 0.333, turn: 0, wide: 0.86 },
  { id: "starboard", right: 0.708, off: 0.277, turn: 15, wide: 0.352 },
];
/** Of the straight desk to starboard. Players look at a deck from its port bow, so this
 * glass is in view, and the front ones only when somebody turns the view. */
const SIDE = [{ id: "side", right: 0.3125, off: 0.083, turn: 0, wide: 0.55 }];
const desksOf = ({ design, facing }: PrefabFixture) =>
  design === COMMAND_POST
    ? FRONT
    : design === "cabin.command.side" && facing === "port"
      ? SIDE
      : [];
const DESK_Z_M = 1.012,
  DESK_HIGH_M = 0.362,
  DESK_LEAN_DEG = 12;
/** Height over width of a camera picture. */
const SHAPE = 9 / 16;

/** The large picture in the middle with the next camera beside it. */
function deskSlots(id: string, wide: number, cameras: readonly ShipCamera[]) {
  const slot = (n: number, x: number, w: number, main = false): ScreenSlot => {
    const high = (w * SHAPE) / DESK_HIGH_M;
    return {
      ...{ x: x / wide, y: main ? 0 : 0.06, w: w / wide, h: Math.min(1, high) },
      camera: cameras[n % cameras.length]!.id,
      ...(main && { main }),
    };
  };
  const whole = DESK_HIGH_M / SHAPE;
  return id === "main"
    ? [slot(0, (wide - whole) / 2, whole, true)]
    : [slot(id === "port" ? 1 : 2, 0, wide)];
}
/** Empty for a ship without such a desk or without a camera. */
export function shipScreens(doc: ShipPrefabDocumentV1): StationScreen[] {
  const cameras = shipCameras(doc),
    toShip = prefabToShipMetres(doc);
  if (!cameras.length) return [];
  return (doc.fixtures ?? []).flatMap((fixture) => {
    const desks = desksOf(fixture);
    if (!desks.length) return [];
    const [w, d] = fixtureSize(fixture),
      middle = toShip([fixture.at[0] + w / 2, fixture.at[1] + d / 2]),
      room = doc.rooms.find(
        ({ rect: [x0, y0, x1, y1], deck }) =>
          deck === 0 &&
          fixture.at[0] >= x0 &&
          fixture.at[0] < x1 &&
          fixture.at[1] >= y0 &&
          fixture.at[1] < y1,
      ),
      // Who sits there looks the other way than the desk.
      look = YAW[fixture.facing] + Math.PI,
      [sin, cos] = [Math.sin(look), Math.cos(look)];
    if (!room) return [];
    return desks.map(({ id, right, off, turn, wide }): StationScreen => ({
      id: `${fixture.id}/${id}`,
      ...{ deck: 0, room: room.id },
      at: [
        middle[0] + cos * right + sin * off,
        middle[1] - sin * right + cos * off,
        DESK_Z_M,
      ],
      facingDeg: (YAW[fixture.facing] * 180) / Math.PI + turn,
      ...{ leanDeg: DESK_LEAN_DEG, widthM: wide, heightM: DESK_HIGH_M },
      pixelsWide: id === "main" ? 512 : 192,
      ...{ shape: "flat", theme: "plain", hung: false },
      ...{ readM: 1.2, seeM: 8, access: "security" },
      slots: deskSlots(id, wide, cameras),
    }));
  });
}
