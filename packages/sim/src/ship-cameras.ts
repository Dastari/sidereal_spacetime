/**
 * The cameras of a ship and the screens that show them (#1761). Both follow from
 * its plan: one camera in the hold and in the airlock, one over each hatch
 * outside, one under the first gun on the roof, and those that its owner has put
 * up. The pictures are on the desk round the pilot's chair and on the screens on
 * the walls. Metres in the frame of the ship: x starboard, y fore.
 */
import {
  G,
  NORMAL_VECTOR,
  TEXEL,
  type FaceNormal,
} from "@sidereal/content/construction-grammar";
import { factionTheme } from "@sidereal/content/world-screens";
import { cabinPiece } from "@sidereal/content/cabin-furniture";
import {
  CAMERA_DIP_RAD,
  cameraHeading,
  isShipCamera,
} from "@sidereal/content/ship-cameras";
import {
  COMMAND_POST,
  fixtureSize,
  type PrefabFixture,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import type {
  ScreenSlot,
  StationScreen,
} from "@sidereal/content/station-screens";
import { prefabToShipMetres } from "./prefab-construction";
import { shipHeadPlaces } from "./ship-lamps";

export interface ShipCamera {
  id: string;
  /** What its picture is called: the name of the room, from the plan, or the side
   * of the ship. */
  name: string;
  /** Under the name. */
  part: "inside" | "outside" | "gun";
  /** The part it is, for one that needs power and can break. */
  mountId?: string;
  /** On the roof one goes round: see `cameraYaw`. */
  round?: true;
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
/** A camera on a post, from the ship builder: its lens before the post and over
 * the floor. */
const CAMERA = "cabin.camera",
  CAMERA_LENS = [0.42, 1.69] as const;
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

/** Where it looks now. */
export const cameraYaw = (
  { yaw, round }: Pick<ShipCamera, "yaw" | "round">,
  nowMs: number,
) => (round ? -cameraHeading(undefined, nowMs) : yaw);

const SIDES: Record<FaceNormal, string> = {
  fore: "Bow",
  port: "Port side",
  starboard: "Starboard side",
  aft: "Stern",
};
/** What the owner has put up: cameras on the hull, and in the rooms. */
function placedCameras(doc: ShipPrefabDocumentV1): ShipCamera[] {
  const toShip = prefabToShipMetres(doc),
    fixtures = (doc.fixtures ?? []).filter(({ design }) => design === CAMERA);
  if (!fixtures.length && !doc.mounts.some((m) => isShipCamera(m.component)))
    return [];
  const outside = shipHeadPlaces(doc, defaultPrefabComponentCatalog()).flatMap(
    ({ mountId, spec, out, head: [px, py, z] }): ShipCamera[] => {
      if (spec.kind !== "camera") return [];
      const [x, y] = toShip([px, py]),
        yaw = -cameraHeading(out, 0),
        side = doc.mounts.find(({ id }) => id === mountId)?.normal;
      return [
        {
          ...{ id: `cam:${mountId}`, name: side ? SIDES[side] : "Roof" },
          ...{ part: "outside", room: undefined, mountId, z, yaw },
          // Before its own glass, so that it does not film itself.
          x: x + (side ? Math.sin(yaw) * spec.glassM : 0),
          y: y + (side ? Math.cos(yaw) * spec.glassM : 0),
          ...(!side && { round: true }),
          down: CAMERA_DIP_RAD,
        },
      ];
    },
  );
  const inside = fixtures.flatMap((fixture): ShipCamera[] => {
    const [w, d] = fixtureSize(fixture),
      middle: [number, number] = [fixture.at[0] + w / 2, fixture.at[1] + d / 2],
      room = roomAt(doc, middle),
      yaw = YAW[fixture.facing],
      [x, y] = toShip(middle);
    if (!room) return [];
    return [
      {
        ...{ id: `cam:${fixture.id}`, name: room.label, part: "inside" },
        ...{ room: room.id, yaw, down: 0.42 },
        x: x + Math.sin(yaw) * CAMERA_LENS[0],
        y: y + Math.cos(yaw) * CAMERA_LENS[0],
        z: FLOOR_M + CAMERA_LENS[1],
      },
    ];
  });
  return [...outside, ...inside];
}
const roomAt = (doc: ShipPrefabDocumentV1, [x, y]: readonly [number, number]) =>
  doc.rooms.find(
    ({ rect: [x0, y0, x1, y1], deck }) =>
      deck === 0 && x >= x0 && x < x1 && y >= y0 && y < y1,
  );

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
  return numbered([...outside, ...inside, ...gun, ...placedCameras(doc)]);
}
/** Two pictures with the same name and the same words under it get a number. */
function numbered(cameras: ShipCamera[]) {
  const count = new Map<string, number>(),
    key = ({ name, part }: ShipCamera) => `${name}/${part}`;
  return cameras.map((camera) => {
    const same = cameras.filter((c) => key(c) === key(camera)).length;
    if (same < 2) return camera;
    const n = (count.get(key(camera)) ?? 0) + 1;
    count.set(key(camera), n);
    return { ...camera, name: `${camera.name} ${n}` };
  });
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
/** Of the straight desk to starboard: a camera and the page of the ship. Players look at
 * a deck from its port bow, so these are in view, and the front ones only when somebody
 * turns the view. */
const SIDE = [
  { id: "watch", right: -0.3125, off: 0.083, turn: 0, wide: 0.55 },
  { id: "side", right: 0.3125, off: 0.083, turn: 0, wide: 0.55 },
];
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
  // In view all the time, so a room with light in it: outside is mostly black in flight.
  if (id === "watch") {
    const inside = cameras.findIndex(({ part }) => part === "inside");
    return [slot(Math.max(0, inside), 0, wide, true)];
  }
  const whole = DESK_HIGH_M / SHAPE;
  return id === "main"
    ? [slot(0, (wide - whole) / 2, whole, true)]
    : [slot(id === "port" ? 1 : 2, 0, wide)];
}
/** So many cameras at most on one wall screen. */
export const MAX_WIRED_CAMERAS = 8;
/** A screen on the wall of a room: its owner connects cameras to it. */
function wallScreens(doc: ShipPrefabDocumentV1): StationScreen[] {
  const toShip = prefabToShipMetres(doc);
  return (doc.fixtures ?? []).flatMap((fixture) => {
    const glass = cabinPiece(fixture.design)?.glass,
      [w, d] = fixtureSize(fixture),
      middle: [number, number] = [fixture.at[0] + w / 2, fixture.at[1] + d / 2],
      room = roomAt(doc, middle);
    if (!glass || !room) return [];
    const yaw = YAW[fixture.facing],
      [sin, cos] = [Math.sin(yaw), Math.cos(yaw)],
      [x, y] = toShip(middle),
      [along, off, z] = glass.at;
    return [
      {
        ...{ id: fixture.id, deck: 0, room: room.id },
        at: [x + cos * along + sin * off, y - sin * along + cos * off, z],
        ...{ facingDeg: (yaw * 180) / Math.PI, leanDeg: 0 },
        ...{ widthM: glass.widthM, heightM: glass.heightM, pixelsWide: 512 },
        ...{
          shape: "flat",
          theme: factionTheme(doc.faction) ?? doc.theme,
          hung: true,
        },
        // Its light falls on the wall at the back of the piece.
        wallM:
          off +
          (fixture.facing === "fore" || fixture.facing === "aft" ? w : d) / 2,
        ...{ readM: 3, seeM: 10, access: "security", page: "cameras" },
        slots: [{ x: 0, y: 0, w: 1, h: 1, camera: "", main: true }],
      },
    ];
  });
}
/** Empty for a ship without such a desk or without a camera. */
export function shipScreens(doc: ShipPrefabDocumentV1): StationScreen[] {
  const cameras = shipCameras(doc),
    toShip = prefabToShipMetres(doc);
  if (!cameras.length) return [];
  const desks = (doc.fixtures ?? []).flatMap((fixture) => {
    const glasses = desksOf(fixture);
    if (!glasses.length) return [];
    const [w, d] = fixtureSize(fixture),
      middle = toShip([fixture.at[0] + w / 2, fixture.at[1] + d / 2]),
      room = roomAt(doc, fixture.at),
      // Who sits there looks the other way than the desk.
      look = YAW[fixture.facing] + Math.PI,
      [sin, cos] = [Math.sin(look), Math.cos(look)];
    if (!room) return [];
    return glasses.map(({ id, right, off, turn, wide }): StationScreen => ({
      id: `${fixture.id}/${id}`,
      ...{ deck: 0, room: room.id },
      at: [
        middle[0] + cos * right + sin * off,
        middle[1] - sin * right + cos * off,
        DESK_Z_M,
      ],
      facingDeg: (YAW[fixture.facing] * 180) / Math.PI + turn,
      ...{ leanDeg: DESK_LEAN_DEG, widthM: wide, heightM: DESK_HIGH_M },
      pixelsWide: id === "main" || id === "watch" ? 512 : 192,
      ...{
        shape: "flat",
        theme: factionTheme(doc.faction) ?? doc.theme,
        hung: false,
      },
      ...{ readM: 1.2, seeM: 8, access: "security" },
      slots: deskSlots(id, wide, cameras),
    }));
  });
  return [...desks, ...wallScreens(doc)];
}

/** Reading desks use the owner's existing ship systems page. They have no
 * camera slots and cannot be used to select a room or to wire a camera.
 * Local offsets come from cabin.py and ship_furniture.py, mirrored into
 * the ship frame just like the wall glass. */
export function shipDeskGlasses(doc: ShipPrefabDocumentV1) {
  const toShip = prefabToShipMetres(doc);
  return (doc.fixtures ?? []).flatMap((f) => {
    const custody = f.design === "cabin.desk.custody";
    if (!custody && f.design !== "cabin.desk") return [];
    const [w, d] = fixtureSize(f),
      middle: [number, number] = [f.at[0] + w / 2, f.at[1] + d / 2],
      room = roomAt(doc, middle);
    if (!room) return [];
    const [x, y] = toShip(middle),
      yaw = YAW[f.facing],
      [sin, cos] = [Math.sin(yaw), Math.cos(yaw)],
      along = custody ? -0.42 : 0.3,
      off = custody ? 0.574 : -0.098,
      lean = custody ? 0.12 : 0.1;
    return [
      {
        id: "page:desk:" + f.id,
        page: "power" as const,
        about: "",
        mount: "built" as const,
        deck: room.deck,
        room: room.id,
        at: [
          x + cos * along + sin * off,
          y - sin * along + cos * off,
          custody ? 0.829 : 0.75,
        ] as const,
        facingDeg: ((yaw * 180) / Math.PI + (custody ? 180 : 0) + 360) % 360,
        leanDeg: (lean * 180) / Math.PI,
        widthM: custody ? 0.46 : 0.36,
        heightM: custody ? 0.27 : 0.22,
        reachM: 1.8,
        theme: factionTheme(doc.faction) ?? doc.theme,
      },
    ];
  });
}
