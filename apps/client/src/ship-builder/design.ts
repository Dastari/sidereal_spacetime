import { SMALL_CORE } from "./controls";
import {
  G,
  placedTilePolygon,
  placedTileSize,
  type ShapeTileId,
  type ShapeTilePlacement,
} from "@sidereal/content/construction-grammar";
import {
  isSidePart,
  mountTileAccepts,
  mountTileRequired,
  mountTileSizes,
} from "@sidereal/content/ship-mount-tiles";
import { hasShipHead } from "@sidereal/content/ship-cameras";
import {
  roomStampSize,
  shipRoomStamp,
  turnQuarterSteps,
  type ShipRoomStamp,
} from "@sidereal/content/ship-room-stamps";
import { defaultCentreline } from "@sidereal/content/prefab-symmetry";
import {
  deriveInterior,
  fixtureDesignTexels,
  type PrefabComponentCatalog,
  type PrefabFixtureDesign,
  type PrefabRoom,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { cabinPiece } from "@sidereal/content/cabin-furniture";
import { nameText } from "@sidereal/canvas-ui/kit";
import {
  connectionAdvice,
  connectionPoints,
  type ConnectionPoint,
} from "@sidereal/sim/ship-connections";
import {
  fastShipBuildProblems,
  newBuildProblem,
  isUnfinishedShip,
  STOPS_FLYING,
} from "@sidereal/sim/ship-build-check";
import { sameRect } from "@sidereal/content/prefab-symmetry";
import {
  mirrorBox,
  mirrorPoint,
  OTHER_SIDE,
  twinIn,
  twinPiece,
  twinTile,
} from "./twin";
import {
  lookChanges,
  lookLabel,
  shipLookOf,
  type ShipLook,
} from "@sidereal/sim/ship-look";
import {
  canPlace,
  carriedPieces,
  editVessel,
  engineSockets,
  hasEngineSocket,
  hasHullAddSpot,
  hasRoomStampSpot,
  hasSideGunSlot,
  hullAddCandidates,
  hullRemoveCandidates,
  hullRemoveCandidateTiles,
  hullTileAtCell,
  hullTileOrientations,
  hullTileReason,
  PLAYER_PROFILE,
  roomFreeHullCells,
  roomMoveCheck,
  roomRemoveReason,
  roomStampCheck,
  sideGunArcClearance,
  sideGunSlots,
  snapEngine,
  snapPiece,
  snapSideGun,
  vesselPieceName,
  vesselPieces,
  type EngineSocket,
  type HullTileSpec,
  type RoomDoorChoice,
  type SideGunArcClearance,
  type SideGunSlot,
  type Turn,
  type VesselCommand,
  type VesselPiece,
  type VesselProblem,
  type VesselProfile,
  canPlaceOnRoof,
  roofMountCells,
  roomOnTile,
  type RoofMount,
  VESSEL_COMMANDS_MAX,
  wallAt,
} from "@sidereal/sim/vessel-edit";
import {
  fighterModuleWords,
  type FighterSlot,
} from "@sidereal/sim/fighter-modules";
import { orderCommands } from "@sidereal/sim/ship-order";
import { UNDER_FLOOR } from "@sidereal/sim/vessel-lines";
import {
  wallUnitAt,
  wallWords,
  type WallKind,
  type WallPoint,
} from "@sidereal/sim/vessel-walls";
import {
  brokenLock,
  pieceLock,
  type ShipLock,
} from "@sidereal/sim/ship-refit-locks";

export const HULL_ADD_TOOL = "__hull-add__";
export const HULL_REMOVE_TOOL = "__hull-remove__";
export const HULL_SHAPE_PREFIX = "__hull-shape__:";
export const hullShapeToolId = (shape: ShapeTileId) =>
  shape === "square" ? HULL_ADD_TOOL : `${HULL_SHAPE_PREFIX}${shape}`;
export const hullShapeFromTool = (what: string): ShapeTileId | undefined => {
  if (what === HULL_ADD_TOOL) return "square";
  if (what.startsWith(HULL_SHAPE_PREFIX)) {
    const id = what.slice(HULL_SHAPE_PREFIX.length) as ShapeTileId;
    return id in G.shapeTiles ? id : undefined;
  }
  return undefined;
};
export const isHullAddTool = (what: string) =>
  hullShapeFromTool(what) !== undefined;
export const isHullTool = (what: string) =>
  what === HULL_REMOVE_TOOL || isHullAddTool(what);

export const ROOM_STAMP_PREFIX = "__room__:";
export const roomStampToolId = (stampId: string) =>
  `${ROOM_STAMP_PREFIX}${stampId}`;
export const roomStampIdFromTool = (what: string): string | undefined =>
  what.startsWith(ROOM_STAMP_PREFIX)
    ? what.slice(ROOM_STAMP_PREFIX.length)
    : undefined;
export const isRoomTool = (what: string) => what.startsWith(ROOM_STAMP_PREFIX);

/** One wall or door at a time (#1494). R changes what the tool does, see `wallPlan`. */
export const WALL_TOOLS = {
  "__wall-door__": "door",
  "__wall-open__": "open",
  "__wall-wall__": "wall",
} as const satisfies Record<string, WallKind>;
export type WallTool = keyof typeof WALL_TOOLS;
export const isWallTool = (what: string): what is WallTool =>
  what in WALL_TOOLS;
const WALL_NAMES = {
  door: "Door",
  open: "Take out wall",
  wall: "Put up wall",
} as const;
/** So near to a door or an open side, the wall tool closes it. */
const CLOSE_M = 0.35;
/** So near to a side of the hull a lamp in the hand goes onto it, metres. */
const LAMP_SIDE_REACH_M = 1.5;

/** Arrow keys carry a piece this far, metres. */
const NUDGE_M = { part: 1, furniture: 0.25 } as const;

type WallCommand = Extract<VesselCommand, { do: "wall" } | { do: "room-part" }>;

const TURNS: readonly Turn[] = ["fore", "port", "aft", "starboard"];
interface Step {
  readonly label: string;
  readonly forward: VesselCommand[];
  readonly back: VesselCommand[];
  /** The ship before and after a room was parted: the order tells the two sides apart. */
  readonly parted?: readonly [ShipPrefabDocumentV1, ShipPrefabDocumentV1];
  /** The piece that the arrow keys carried. */
  readonly nudged?: string;
}
/** Steps that somebody else keeps, such as the drafts of developer mode: the window shows a step at
 * once, and the keeper answers with `take`. */
export interface DesignKeeper {
  readonly commit: (commands: readonly VesselCommand[]) => void;
  readonly undo: () => void;
  readonly redo: () => void;
  /** What undo and redo would do; undefined when there is nothing. */
  readonly undoLabel: () => string | undefined;
  readonly redoLabel: () => string | undefined;
}
export interface DesignPreview {
  readonly why?: string;
  readonly code?: string;
  readonly firingArc?: SideGunArcClearance;
  readonly door?: RoomDoorChoice;
  /** The name of the gun whose place this one takes. */
  readonly replaces?: string;
  readonly polygon?: readonly (readonly [number, number])[];
  readonly pieces: VesselPiece[];
  /** What goes to the other side with it. */
  readonly twins?: readonly Twin[];
}
interface Twin {
  readonly piece: VesselPiece;
  readonly polygon?: readonly (readonly [number, number])[];
}

export interface HeldPiece {
  readonly id: string;
  readonly what: string;
  readonly turn: Turn;
  /** Orientation index into `hullTileOrientations(shape)` while holding a slope/arc hull tile (#940). */
  readonly hullOrient?: number;
  /** It stood in the ship before. */
  readonly from?: VesselPiece;
  /** Existing room being moved (#940). */
  readonly roomFrom?: PrefabRoom;
  /** Set for a gun or a dish: the roof mount it brings along (#940). */
  readonly roof?: RoofMount;
}

/** The design somebody works on (#985). It lives in this window only: the ship changes when the
 * server accepts the order. */
export function createShipDesign(
  original: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  /** What may be changed. The server has its own copy. */
  profile: VesselProfile = PLAYER_PROFILE,
  keeper?: DesignKeeper,
  /** Rooms with a production line, and what the player's own pipes need (#1492). */
  locks: readonly ShipLock[] = [],
) {
  let ship = original,
    pieces = vesselPieces(ship, catalog),
    problems: readonly VesselProblem[] = [],
    done: Step[] = [],
    undone: Step[] = [],
    selected: string | undefined,
    selectedRoomId: string | undefined,
    held: HeldPiece | undefined,
    swapping: { id: string; fits: readonly string[] } | undefined,
    fitting: { what: string; places: readonly string[] } | undefined,
    sideSlots: readonly SideGunSlot[] = [],
    engineSlots: readonly EngineSocket[] = [],
    hullCells: readonly [number, number][] = [],
    hullRemoveTiles: readonly ShapeTilePlacement[] = [],
    roomCells: readonly [number, number][] = [],
    /** Guns on the roof that the one in the hand can replace. */
    roofSwaps: readonly string[] = [],
    near: readonly [number, number] | undefined,
    /** The middle of the ship while both sides are built at once. */
    middle: number | undefined,
    serial = 0;
  let baseProblemsCache: ReadonlySet<string> | undefined;
  const unfinished = !!profile.unbuilt || isUnfinishedShip(original, catalog);
  const baseProblemsOf = () =>
    (baseProblemsCache ??= new Set(
      fastShipBuildProblems(original, catalog).map((p) => p.message),
    ));
  let hasPlaceDoc: ShipPrefabDocumentV1 | undefined;
  const hasPlaceCache = new Map<string, boolean>();
  let arcDoc: ShipPrefabDocumentV1 | undefined;
  const arcCache = new Map<string, SideGunArcClearance | undefined>();
  let linked:
    | {
        key: string;
        ship: ShipPrefabDocumentV1;
        points: readonly ConnectionPoint[];
        advice?: string;
      }
    | undefined;
  let previewCache:
    | {
        key: string;
        ship: ShipPrefabDocumentV1;
        value: DesignPreview;
      }
    | undefined;
  const sideGunSpec = (what: string) => {
    const part = catalog.get(what);
    return part && isSidePart(part) ? part : undefined;
  };
  /** Whether a piece that is turned like this stands on the side of the hull. A lamp can stand on the roof too. */
  const onSide = (what: string, turn?: Turn) =>
    !!sideGunSpec(what) &&
    (!hasShipHead(what) || turn === "port" || turn === "starboard");
  const engineSpec = (what: string) => {
    const part = catalog.get(what);
    return part &&
      part.category === "propulsion" &&
      (part.attach.includes("face") || part.attach.includes("rear"))
      ? part
      : undefined;
  };
  const openRoofSpec = (what: string) => {
    const part = catalog.get(what);
    return part &&
      part.attach.includes("top") &&
      !part.attach.includes("interior") &&
      !mountTileRequired(part.category)
      ? part
      : undefined;
  };
  /** A gun or a dish that stands on a roof mount. */
  const roofGunSpec = (what: string) => {
    const part = catalog.get(what);
    return part &&
      part.attach.includes("top") &&
      !part.attach.includes("interior") &&
      mountTileRequired(part.category)
      ? part
      : undefined;
  };
  const roofKinds = (what: string) =>
    (["turret", "fixed"] as const).filter((kind) => {
      const { sizeClass } = catalog.get(what)!;
      return mountTileSizes(kind).some((size) =>
        mountTileAccepts(kind, size, 1, sizeClass),
      );
    });
  const roofCells = ({ what, roof, from }: HeldPiece) => {
    const tile = ship.mountTiles?.find((t) => t.id === from?.on);
    return tile
      ? G.mountSizes[tile.size].cells
      : roofMountCells(what, roof!, catalog);
  };
  /** The gun under the pointer that this one can take the place of. */
  const roofSwap = () =>
    held?.roof && near && !held.from
      ? pieces.find(
          ({ id, rect: [x0, y0, x1, y1] }) =>
            roofSwaps.includes(id) &&
            near![0] >= x0 &&
            near![0] < x1 &&
            near![1] >= y0 &&
            near![1] < y1,
        )
      : undefined;
  const name = (what: string) => {
    if (what === HULL_ADD_TOOL) return "Add hull tile";
    if (what === HULL_REMOVE_TOOL) return "Remove hull tile";
    if (isWallTool(what)) return WALL_NAMES[WALL_TOOLS[what]];
    const shape = hullShapeFromTool(what);
    if (shape) return G.shapeTiles[shape].label;
    const stampId = roomStampIdFromTool(what);
    if (stampId) return shipRoomStamp(stampId)?.name ?? stampId;
    return vesselPieceName(what, catalog);
  };
  const heldHullSpec = (h: HeldPiece | undefined): HullTileSpec | undefined => {
    if (!h) return undefined;
    const shape = hullShapeFromTool(h.what);
    if (!shape) return undefined;
    const orients = hullTileOrientations(shape);
    const o = orients[(h.hullOrient ?? 0) % orients.length] ?? orients[0]!;
    return { shape, rot: o.rot, reflected: o.reflected };
  };
  let floorsDoc: ShipPrefabDocumentV1 | undefined;
  let floorsCache: readonly (readonly [number, number, number, number])[] = [];
  const floorsOf = () => {
    if (floorsDoc !== ship) {
      floorsDoc = ship;
      floorsCache = deriveInterior(ship, 0, catalog).floors.map(
        ({ cell: [x, y], extentM: [w, h] = [1, 1] }) =>
          [x, y, x + w, y + h] as const,
      );
    }
    return floorsCache;
  };
  const run = (commands: VesselCommand[]) => {
    const edit = editVessel(ship, commands, {
      catalog,
      profile,
    });
    if (!edit.ok) return edit;
    const text = brokenLock(locks, original, edit.document, catalog);
    if (text) return { ok: false as const, problems: [{ code: "lock", text }] };
    ship = edit.document;
    swapping = undefined;
    fitting = undefined;
    const baseProblems = baseProblemsOf();
    const buildRules = fastShipBuildProblems(ship, catalog)
      .filter((p) => !baseProblems.has(p.message))
      .map((p) => ({
        code: p.code,
        text: p.message,
        ...("id" in p.ref ? { piece: p.ref.id } : {}),
      }));
    // An unfinished ship gets its engines and its power step by step; the list says what is open.
    const wrong = unfinished
      ? edit.problems.filter((p) => !STOPS_FLYING.has(p.code))
      : edit.problems;
    const seenTexts = new Set(wrong.map((p) => p.text));
    problems = [...wrong, ...buildRules.filter((p) => !seenTexts.has(p.text))];
    pieces = vesselPieces(ship, catalog);
    if (!pieces.some(({ id }) => id === selected)) selected = undefined;
    if (!ship.rooms.some((r) => (r.deck ?? 0) === 0 && r.id === selectedRoomId))
      selectedRoomId = undefined;
    return edit;
  };
  /** Empty when it worked; otherwise what is in the way. */
  const change = (label: string, forward: VesselCommand[]) => {
    const was = ship,
      edit = run(forward);
    if (!edit.ok) return edit.problems;
    keeper?.commit(forward);
    done.push({
      ...{ label, forward, back: edit.undo },
      ...(forward.some((c) => c.do === "room-part")
        ? { parted: [was, ship] as const }
        : {}),
    });
    undone = [];
    return [];
  };
  /** The same step with its twin on the other side. Both are done, or none. */
  const changeBoth = (
    label: string,
    forward: VesselCommand[],
    twins: readonly VesselCommand[],
  ) => {
    const said = change(label, [...forward, ...twins]);
    if (!said.length || !twins.length) return said;
    return editVessel(ship, forward, { catalog, profile }).ok
      ? [{ ...said[0]!, text: OTHER_SIDE + said[0]!.text }]
      : said;
  };
  /** The piece on the other side that is changed along with this one. */
  const twinOf = (p: VesselPiece | undefined) =>
    p && middle !== undefined ? twinIn(pieces, p, middle) : undefined;
  /** The same room on the other side of the ship. */
  const roomTwinOf = (room: PrefabRoom | undefined) => {
    if (!room || middle === undefined) return undefined;
    const there = mirrorBox(room.rect, middle);
    return ship.rooms.find(
      (r) =>
        r.id !== room.id &&
        r.type === room.type &&
        r.stamp === room.stamp &&
        (r.deck ?? 0) === (room.deck ?? 0) &&
        sameRect(r.rect, there),
    );
  };
  const freshId = (what: string) => {
    const base = what.replace(/[^a-z0-9]+/g, "-");
    let id: string;
    do id = `new-${base}-${++serial}`;
    while (
      pieces.some((p) => p.id === id) ||
      ship.rooms.some((r) => r.id === id)
    );
    return id;
  };
  /** Outside, a part only takes the place of another one of its size (#985). */
  const sameSocket = (what: string, other: string) => {
    const [a, b] = [catalog.get(what), catalog.get(other)];
    return (
      !!a &&
      !!b &&
      what !== other &&
      a.category === b.category &&
      a.sizeClass === b.sizeClass &&
      a.attach.some((socket) => b.attach.includes(socket))
    );
  };
  /** Linked guns share a mount and have to be alike, so they are changed together. */
  const replacing = (id: string, what: string): VesselCommand[] => {
    const tile = ship.mounts.find((m) => m.id === id)?.tile;
    return ship.mounts
      .filter((m) => m.id === id || (tile !== undefined && m.tile === tile))
      .map((m) => ({ do: "replace", id: m.id, newId: freshId(what), what }));
  };
  const lockOn = (piece: VesselPiece) => pieceLock(locks, original, piece);
  const canReplace = (id: string, what: string) =>
    !pieces.some((p) => p.id === id && lockOn(p)) &&
    editVessel(ship, replacing(id, what), {
      catalog,
      profile,
    }).ok;
  const letGo = () => {
    held = undefined;
    swapping = undefined;
    fitting = undefined;
    sideSlots = [];
    engineSlots = [];
    hullCells = [];
    hullRemoveTiles = [];
    roomCells = [];
    roofSwaps = [];
  };
  const refreshExteriorGuides = () => {
    sideSlots =
      held && sideGunSpec(held.what)
        ? sideGunSlots(ship, held.what, {
            catalog,
            profile,
            ignoreId: held.from?.id,
          })
        : [];
    engineSlots =
      held && engineSpec(held.what)
        ? engineSockets(ship, held.what, {
            catalog,
            profile,
            ignoreId: held.from?.id,
          })
        : [];
    const hullSpec = heldHullSpec(held);
    hullCells = hullSpec
      ? hullAddCandidates(ship, catalog, profile, hullSpec)
      : held?.what === HULL_REMOVE_TOOL
        ? hullRemoveCandidates(ship, catalog, profile)
        : [];
    hullRemoveTiles =
      held?.what === HULL_REMOVE_TOOL
        ? hullRemoveCandidateTiles(ship, catalog, profile)
        : [];
    roomCells =
      held && (held.roomFrom || isRoomTool(held.what))
        ? roomFreeHullCells(ship, catalog, held.roomFrom?.id)
        : [];
  };
  const replace = (old: VesselPiece, what: string) => {
    const swap = replacing(old.id, what),
      other = twinOf(old);
    const said = changeBoth(
      `Swap ${nameText(old.name)}`,
      swap,
      other && !swap.some((c) => c.do === "replace" && c.id === other.id)
        ? replacing(other.id, what)
        : [],
    );
    const mine = swap.find((c) => c.do === "replace" && c.id === old.id);
    if (!said.length && mine?.do === "replace") selected = mine.newId;
    return said;
  };
  let lockSeen: { key: string; ship: ShipPrefabDocumentV1; turn: Turn };
  const lockAt = (stamp: ShipRoomStamp, [x, y]: readonly [number, number]) => {
    const { id, what, turn } = held!,
      at = (t: Turn): [number, number] => {
        const [w, h] = roomStampSize(stamp, t);
        return [Math.round(x - w / 2), Math.round(y - h / 2)];
      },
      key = `${what}|${turn}|${at(turn)}|${at(TURNS[(TURNS.indexOf(turn) + 1) % 4]!)}`;
    if (lockSeen?.key !== key || lockSeen.ship !== ship)
      lockSeen = {
        ...{ key, ship },
        turn:
          [turn, ...TURNS].find(
            (t) => roomStampCheck(ship, stamp, at(t), t, catalog, profile).ok,
          ) ?? turn,
      };
    return { id, what, turn: lockSeen.turn, at: at(lockSeen.turn) };
  };
  /** What the wall tool in the hand does at the pointer. */
  const wallPlan = (
    tool: WallKind,
    turn: Turn,
    [x, y]: WallPoint,
  ): WallCommand | undefined => {
    const other = turn === "port" || turn === "starboard",
      [cx, cy, lx, ly] = [
        ...[Math.floor(x), Math.floor(y)],
        ...[Math.round(x), Math.round(y)],
      ] as const,
      flat = [
        [cx, ly],
        [cx + 1, ly],
      ] as [WallPoint, WallPoint],
      upright = [
        [lx, cy],
        [lx, cy + 1],
      ] as [WallPoint, WallPoint],
      byFlat = Math.abs(y - ly),
      byUpright = Math.abs(x - lx);
    const nearest = (
      byFlat <= byUpright ? [flat, upright] : [upright, flat]
    ).flatMap((unit) => {
      const found = wallAt(ship, catalog, ...unit);
      return found
        ? [{ unit, found, far: unit === flat ? byFlat : byUpright }]
        : [];
    })[0];
    const wall = (
      [a, b]: readonly [WallPoint, WallPoint],
      to: WallKind = tool,
    ): WallCommand => ({ do: "wall", a, b, to });
    if (tool === "wall") {
      if (nearest && nearest.found.kind !== "wall" && nearest.far <= CLOSE_M)
        return wall([nearest.found.a, nearest.found.b]);
      const room = roomOnTile(ship, catalog, cx, cy);
      if (!room) return undefined;
      const [x0, y0, x1, y1] = room.rect,
        part = {
          ...{ do: "room-part" as const, id: room.id },
          newId: freshId(`${room.type}-part`),
        };
      return other
        ? {
            ...{ ...part, a: [x0, ly], b: [x1, ly] },
            door: [cx + 0.5, ly],
          }
        : {
            ...{ ...part, a: [lx, y0], b: [lx, y1] },
            door: [lx, cy + 0.5],
          };
    }
    if (!nearest) return undefined;
    const { unit, found } = nearest;
    if (tool === "open")
      return wall(other && found.kind === "wall" ? unit : [found.a, found.b]);
    if (!other) return wall(unit);
    // Two metres wide, to the side where the pointer is.
    const along = unit === flat ? 0 : 1,
      back = (along ? y - cy : x - cx) < 0.5 ? 1 : 0,
      by = ([px, py]: WallPoint, n: number): WallPoint =>
        along ? [px, py + n] : [px + n, py];
    return wall([by(unit[0], -back), by(unit[1], 1 - back)]);
  };
  /** The held piece where the pointer is now, on the lines of the grid. */
  const wanted = ():
    | {
        readonly id: string;
        readonly what: string;
        readonly turn: Turn;
        readonly at: [number, number];
        readonly plan?: WallCommand;
      }
    | undefined => {
    if (!held || !near) return undefined;
    const { id, what, turn, from, roomFrom } = held;
    if (isWallTool(what)) {
      const plan = wallPlan(WALL_TOOLS[what], turn, [near[0], near[1]]);
      if (!plan) return undefined;
      const { a, b } = plan;
      return {
        ...{ id, what, turn, plan },
        at: ("door" in plan
          ? plan.door
          : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]) as [number, number],
      };
    }
    if (isHullTool(what)) {
      const hullSpec = heldHullSpec(held);
      if (hullSpec) {
        const [tw, th] = placedTileSize({
          shape: hullSpec.shape,
          rot: hullSpec.rot,
        });
        const cell: [number, number] =
          tw === 1 && th === 1
            ? [Math.floor(near[0]), Math.floor(near[1])]
            : [Math.round(near[0] - tw / 2), Math.round(near[1] - th / 2)];
        return { id, what, turn: "fore" as Turn, at: cell };
      }
      const cell: [number, number] = [Math.floor(near[0]), Math.floor(near[1])];
      return { id, what, turn: "fore" as Turn, at: cell };
    }
    if (roomFrom || isRoomTool(what)) {
      let rw = 2;
      let rh = 2;
      if (roomFrom) {
        const q =
          (turnQuarterSteps(turn) -
            turnQuarterSteps(roomFrom.stampTurn ?? "fore") +
            4) %
          4;
        const ow = roomFrom.rect[2] - roomFrom.rect[0];
        const oh = roomFrom.rect[3] - roomFrom.rect[1];
        [rw, rh] = q % 2 === 1 ? [oh, ow] : [ow, oh];
      } else {
        const stamp = shipRoomStamp(roomStampIdFromTool(what)!);
        // A bridge has one place, whatever the pointer is over.
        if (stamp?.bow)
          return {
            ...{ id, what, turn: "fore" as Turn },
            at: [...stamp.bow.at] as [number, number],
          };
        // An airlock turns its outer door to the side of the hull it is held at.
        if (stamp?.lock) return lockAt(stamp, near);
        if (stamp) [rw, rh] = roomStampSize(stamp, turn);
      }
      const at: [number, number] = [
        Math.round(near[0] - rw / 2),
        Math.round(near[1] - rh / 2),
      ];
      return { id, what, turn, at };
    }
    if (held.roof) {
      const n = roofCells(held);
      return {
        ...{ id, what, turn: held.roof.facing },
        at: near.map((v) => Math.round(v - n / 2) + 0) as [number, number],
      };
    }
    if (sideGunSpec(what)) {
      const snapped = snapSideGun(ship, what, near, { catalog });
      // Away from the sides of the hull a lamp goes on the roof.
      if (
        !hasShipHead(what) ||
        Math.hypot(near[0] - snapped.at[0], near[1] - snapped.at[1]) <
          LAMP_SIDE_REACH_M
      )
        return { id, what, turn: snapped.turn, at: snapped.at };
      return {
        ...{ id, what, turn: "fore" as Turn },
        at: snapPiece(ship, what, near, "fore", {
          catalog,
          grid: profile.grid,
        }),
      };
    }
    if (engineSpec(what)) {
      const snapped = snapEngine(ship, what, near, { catalog });
      return { id, what, turn: snapped.turn, at: snapped.at };
    }
    return {
      id,
      what,
      turn,
      at: snapPiece(ship, what, near, turn, {
        catalog,
        grid: profile.grid,
        ...(from ? { from: from.at, id } : {}),
      }),
    };
  };

  /** What a click does with the piece in the hand. */
  const placing = (at: NonNullable<ReturnType<typeof wanted>>) => {
    if (at.plan) return at.plan;
    const { id, what, turn } = at,
      { from, roof, roomFrom } = held!;
    if (roomFrom)
      return {
        ...{ do: "room-move", id, at: at.at, turn },
      } satisfies VesselCommand;
    if (isRoomTool(what))
      return {
        ...{ do: "room-stamp", id, stamp: roomStampIdFromTool(what)! },
        ...{ at: at.at, turn },
      } satisfies VesselCommand;
    if (isHullTool(what)) {
      const cell: [number, number] = [at.at[0], at.at[1]],
        spec = heldHullSpec(held);
      return (
        spec
          ? {
              ...{ do: "hull-add", cell },
              ...(spec.shape !== "square" || spec.rot !== 0 || spec.reflected
                ? spec
                : {}),
            }
          : { do: "hull-remove", cell }
      ) satisfies VesselCommand;
    }
    const spot = { id, at: at.at, ...(roof ? {} : { turn }) };
    return (
      from
        ? { do: "move", ...spot }
        : { do: "place", what, ...spot, ...(roof ? { roof } : {}) }
    ) satisfies VesselCommand;
  };
  /** The same on the other side: a new piece, or the one that stands there already. */
  const twinsOf = (
    mine: VesselCommand,
    lands: VesselPiece | undefined,
  ): VesselCommand[] => {
    if (middle === undefined) return [];
    const tile = twinTile(mine, middle);
    if (tile) return [tile];
    const twin = lands && twinPiece(lands, middle);
    if (!twin) return [];
    const { at, turn } = twin;
    if (mine.do === "room-stamp" || mine.do === "room-move") {
      // A room over the middle is on both sides already.
      if (lands.rect[1] < middle && lands.rect[3] > middle) return [];
      const at: [number, number] = [twin.rect[0], twin.rect[1]];
      if (mine.do === "room-stamp")
        return [{ ...mine, id: freshId(mine.stamp), at, turn }];
      const other = roomTwinOf(ship.rooms.find((r) => r.id === mine.id));
      return other ? [{ ...mine, id: other.id, at, turn }] : [];
    }
    if (mine.do === "move") {
      const other = twinOf(pieces.find((p) => p.id === mine.id));
      return other
        ? [{ do: "move", id: other.id, at, ...(mine.turn ? { turn } : {}) }]
        : [];
    }
    if (mine.do !== "place") return [];
    return [
      {
        ...{ do: "place", id: freshId(mine.what), what: mine.what, at },
        ...(mine.roof
          ? { roof: { ...mine.roof, facing: turn! } }
          : turn
            ? { turn }
            : {}),
      },
    ];
  };
  let twinSeen:
    | {
        one: DesignPreview;
        ship: ShipPrefabDocumentV1;
        middle: number;
        value: DesignPreview;
      }
    | undefined;
  /** With what goes to the other side, and why it does not fit there. */
  const withTwins = (one: DesignPreview | undefined) => {
    const at = middle === undefined || !one ? undefined : wanted();
    if (!one || !at || middle === undefined) return one;
    if (
      twinSeen?.one === one &&
      twinSeen.ship === ship &&
      twinSeen.middle === middle
    )
      return twinSeen.value;
    const line = middle,
      mine = placing(at),
      lands = one.pieces.find(({ id }) => id === at.id),
      takes = roofSwap(),
      other = twinOf(takes),
      more = takes
        ? other
          ? replacing(other.id, at.what)
          : []
        : twinsOf(mine, lands),
      edit =
        one.why || !more.length
          ? undefined
          : editVessel(
              ship,
              [...(takes ? replacing(takes.id, at.what) : [mine]), ...more],
              { catalog, profile },
            ),
      twin = more.length && lands ? twinPiece(lands, line) : undefined,
      value: DesignPreview = {
        ...one,
        ...(edit && !edit.ok
          ? {
              why: OTHER_SIDE + edit.problems[0]!.text,
              code: edit.problems[0]!.code,
            }
          : {}),
        ...(twin
          ? {
              twins: [
                {
                  piece: { ...twin, id: `${twin.id}~` },
                  polygon: one.polygon?.map((p) => mirrorPoint(p, line)),
                },
              ],
            }
          : {}),
      };
    twinSeen = { one, ship, middle, value };
    return value;
  };

  return {
    original,
    catalog,
    profile,
    /** Both sides are built at once; the number is the line between them. */
    get middle() {
      return middle;
    },
    bothSides(on: boolean) {
      middle = on ? defaultCentreline(ship) : undefined;
    },
    /** The squares one can walk on. */
    get floors() {
      return floorsOf();
    },
    get ship() {
      return ship;
    },
    get pieces() {
      return pieces;
    },
    /** What is wrong with the design as it stands. */
    get problems() {
      return problems;
    },
    /** The order, as the server gets it. */
    commands(): VesselCommand[] {
      const told: VesselCommand[] = [];
      let from = original;
      const tell = (to: ShipPrefabDocumentV1) =>
        told.push(...orderCommands(from, to, catalog, profile));
      for (const { parted, forward } of done)
        if (parted) {
          tell(parted[0]);
          told.push(...forward);
          from = parted[1];
        }
      tell(ship);
      const all = done.flatMap((step) => step.forward);
      return !told.length ||
        all.length > VESSEL_COMMANDS_MAX ||
        editVessel(original, told, { catalog, profile }).ok
        ? told
        : all;
    },
    get changed() {
      return keeper ? ship !== original : done.length > 0;
    },
    get selected() {
      return pieces.find(({ id }) => id === selected);
    },
    get selectedRoom() {
      return ship.rooms.find(
        (r) => (r.deck ?? 0) === 0 && r.id === selectedRoomId,
      );
    },
    get held() {
      return held;
    },
    get undoLabel() {
      return keeper ? keeper.undoLabel() : done.at(-1)?.label;
    },
    get redoLabel() {
      return keeper ? keeper.redoLabel() : undone.at(-1)?.label;
    },
    name,
    /** What can stand in the place of the selected piece, while somebody chooses. */
    get swapping() {
      return swapping?.fits;
    },
    startSwap(id: string, offered: readonly string[]) {
      const old = pieces.find((p) => p.id === id);
      if (!old) return;
      letGo();
      selected = id;
      swapping = {
        id,
        fits: offered.filter(
          (what) => sameSocket(what, old.what) && canReplace(id, what),
        ),
      };
    },
    /** Add just one, even with mirror placement on. Never close a walking route. */
    addComputer(): string | undefined {
      letGo();
      const id = freshId(SMALL_CORE);
      for (const [left, top, right, bottom] of floorsOf()) {
        for (let y = Math.ceil(top); y + 1 <= bottom; y++) {
          for (let x = Math.ceil(left); x + 1 <= right; x++) {
            const command = {
              do: "place" as const,
              id,
              what: SMALL_CORE,
              at: [x, y] as [number, number],
            };
            if (canPlace(ship, command, { catalog, profile }).length) continue;
            const trial = editVessel(ship, [command], { catalog, profile });
            if (!trial.ok || newBuildProblem(ship, trial.document, catalog))
              continue;
            const refused = change("Add a Computer core SM", [command])[0];
            if (refused) return refused.text;
            selected = id;
            return;
          }
        }
      }
      return "Make room for a core on the floor, clear of doors and paths.";
    },
    swapFor(what: string) {
      const old = pieces.find((p) => p.id === swapping?.id);
      return old ? replace(old, what) : [];
    },
    /** Whether something on the hull could make room for this part (or free side/engine/roof/hull spots). */
    hasPlace(what: string) {
      if (hasPlaceDoc !== ship) {
        hasPlaceDoc = ship;
        hasPlaceCache.clear();
      }
      const cached = hasPlaceCache.get(what);
      if (cached !== undefined) return cached;
      const stampId = roomStampIdFromTool(what);
      const hullShape = hullShapeFromTool(what);
      const result = isWallTool(what)
        ? ship.rooms.length > (what === "__wall-wall__" ? 0 : 1)
        : hullShape !== undefined
          ? hasHullAddSpot(ship, hullShape, catalog, profile)
          : what === HULL_REMOVE_TOOL
            ? hullRemoveCandidates(ship, catalog, profile).length > 0
            : stampId
              ? !!shipRoomStamp(stampId) &&
                hasRoomStampSpot(
                  ship,
                  shipRoomStamp(stampId)!,
                  catalog,
                  profile,
                )
              : sideGunSpec(what) && !hasShipHead(what)
                ? hasSideGunSlot(ship, what, { catalog, profile })
                : engineSpec(what)
                  ? hasEngineSocket(ship, what, { catalog, profile })
                  : openRoofSpec(what) || roofGunSpec(what)
                    ? true
                    : pieces.some((p) => sameSocket(what, p.what));
      hasPlaceCache.set(what, result);
      return result;
    },
    /** Free port/starboard hull slots while holding a side gun (#1055). */
    get sideSlots() {
      return sideSlots;
    },
    /** Free aft/side hull sockets while holding an engine/thruster (#940). */
    get engineSlots() {
      return engineSlots;
    },
    /** Valid hull tile anchor cells while holding an add/remove hull tile tool (#940). */
    get hullCells() {
      return hullCells;
    },
    /** Removable exterior hull tiles (squares, slopes, arcs) while holding the remove hull tool (#940). */
    get hullRemoveTiles() {
      return hullRemoveTiles;
    },
    /** Free full deck-0 hull cells while holding or moving a room (#940). */
    get roomCells() {
      return roomCells;
    },
    /** Firing arc clearance of a placed side gun, cached per design revision (#1055). */
    arcFor(piece: VesselPiece | undefined) {
      if (!piece || piece.kind !== "side" || !sideGunSpec(piece.what))
        return undefined;
      if (arcDoc !== ship) {
        arcDoc = ship;
        arcCache.clear();
      }
      if (arcCache.has(piece.id)) return arcCache.get(piece.id);
      const mount = ship.mounts.find((m) => m.id === piece.id);
      const arc = mount ? sideGunArcClearance(ship, mount, catalog) : undefined;
      arcCache.set(piece.id, arc);
      return arc;
    },
    /** Where lines will meet the part in the hand, or the chosen one, and what it is too far from (#989). */
    connections() {
      const piece = held
        ? this.preview()?.pieces.find(({ id }) => id === held!.id)
        : pieces.find(({ id }) => id === selected);
      if (!piece || !catalog.get(piece.what)) return undefined;
      const key = `${piece.id}|${piece.what}|${piece.turn}|${piece.at.join()}`;
      if (linked?.ship === ship && linked.key === key) return linked;
      const mount = (!held && ship.mounts.find((m) => m.id === piece.id)) || {
        ...{ id: piece.id, component: piece.what, at: piece.at },
        attach:
          piece.kind === "side"
            ? ("face" as const)
            : piece.kind === "roof"
              ? ("top" as const)
              : ("interior" as const),
        normal: piece.turn,
      };
      linked = {
        ...{ key, ship },
        points: connectionPoints(ship, mount, catalog),
        advice: connectionAdvice(ship, mount, catalog),
      };
      return linked;
    },
    /** An outside part in the hand, and the pieces it can replace. */
    get fitting() {
      return (
        fitting && {
          what: fitting.what,
          places: pieces.filter(({ id }) => fitting!.places.includes(id)),
        }
      );
    },
    fitInto(id: string) {
      const old = pieces.find((p) => p.id === id);
      return old && fitting?.places.includes(id)
        ? replace(old, fitting.what)
        : [];
    },
    select(id: string | undefined) {
      letGo();
      selected = id;
      selectedRoomId = undefined;
    },
    selectRoom(id: string | undefined) {
      letGo();
      selected = undefined;
      selectedRoomId = id;
    },
    /** Why a piece has to stay as it is. */
    lockOn,
    roomRemoveBlocked(roomId: string) {
      const lock = locks.find((l) => l.room === roomId);
      if (lock) return lock.why;
      return roomRemoveReason(ship, roomId, catalog, profile)?.text;
    },
    liftRoom(roomId: string) {
      const room = ship.rooms.find(
        (r) => (r.deck ?? 0) === 0 && r.id === roomId,
      );
      if (!room) return;
      letGo();
      selected = undefined;
      selectedRoomId = roomId;
      held = {
        id: room.id,
        what: roomStampToolId(room.stamp ?? room.type),
        turn: room.stampTurn ?? "fore",
        roomFrom: room,
      };
      near = [
        (room.rect[0] + room.rect[2]) / 2,
        (room.rect[1] + room.rect[3]) / 2,
      ];
      refreshExteriorGuides();
    },
    takeOutRoom(roomId: string) {
      const room = ship.rooms.find(
        (r) => (r.deck ?? 0) === 0 && r.id === roomId,
      );
      if (!room) return [];
      const other = roomTwinOf(room),
        said = changeBoth(
          `Take out ${nameText(room.label)}`,
          [{ do: "room-remove", id: roomId }],
          other ? [{ do: "room-remove", id: other.id }] : [],
        );
      if (!said.length) selectedRoomId = undefined;
      return said;
    },
    /** Something new from the shelf. */
    pick(what: string) {
      const turn = held?.turn ?? "fore",
        part = catalog.get(what);
      letGo();
      selected = undefined;
      selectedRoomId = undefined;
      if (isWallTool(what)) held = { id: what, what, turn: "fore" };
      else if (isHullTool(what)) {
        held = { id: what, what, turn: "fore", hullOrient: 0 };
        refreshExteriorGuides();
      } else if (isRoomTool(what)) {
        const stampId = roomStampIdFromTool(what)!;
        held = { id: freshId(stampId), what, turn: "fore" };
        refreshExteriorGuides();
      } else if (
        !part ||
        part.attach.includes("interior") ||
        isSidePart(part) ||
        engineSpec(what) ||
        openRoofSpec(what)
      ) {
        held = {
          id: freshId(what),
          what,
          turn:
            part && isSidePart(part) ? "port" : engineSpec(what) ? "aft" : turn,
        };
        refreshExteriorGuides();
      } else if (roofGunSpec(what)) {
        const [kind] =
          part.category === "sensor" ? ["fixed" as const] : roofKinds(what);
        held = {
          ...{ id: freshId(what), what, turn: "fore" },
          roof: { kind: kind ?? "fixed", facing: "fore" },
        };
        roofSwaps = pieces
          .filter((p) => sameSocket(what, p.what) && canReplace(p.id, what))
          .map(({ id }) => id);
      } else
        fitting = {
          what,
          places: pieces
            .filter((p) => sameSocket(what, p.what) && canReplace(p.id, what))
            .map(({ id }) => id),
        };
    },
    lift(id: string) {
      const from = pieces.find((p) => p.id === id);
      if (
        !from ||
        (from.kind !== "part" &&
          from.kind !== "furniture" &&
          !(
            from.kind === "side" &&
            (sideGunSpec(from.what) || engineSpec(from.what))
          ) &&
          !(
            from.kind === "roof" &&
            (openRoofSpec(from.what) || roofGunSpec(from.what))
          ))
      )
        return;
      letGo();
      const tile = ship.mountTiles?.find((t) => t.id === from.on);
      held = {
        ...{ id, what: from.what, turn: from.turn ?? "fore", from },
        ...(tile ? { roof: { kind: tile.kind, facing: tile.facing } } : {}),
      };
      near = [
        (from.rect[0] + from.rect[2]) / 2,
        (from.rect[1] + from.rect[3]) / 2,
      ];
      refreshExteriorGuides();
    },
    point(at: readonly [number, number] | undefined) {
      near = at;
    },
    /** The other kind of roof mount: one that looks one way, or one that turns. */
    get otherMount() {
      if (!held?.roof || held.from) return undefined;
      return roofKinds(held.what).find((kind) => kind !== held!.roof!.kind);
    },
    switchMount() {
      const kind = this.otherMount;
      if (kind) held = { ...held!, roof: { ...held!.roof!, kind } };
    },
    turnHeld(steps = 1) {
      if (!held) return;
      if (held.roof) {
        // One that stands already keeps the way its mount looks.
        if (held.from) return;
        const { kind, facing } = held.roof;
        held = {
          ...held,
          roof: {
            kind,
            facing: TURNS[(TURNS.indexOf(facing) + steps + 4) % 4]!,
          },
        };
        return;
      }
      const shape = hullShapeFromTool(held.what);
      if (shape) {
        const orients = hullTileOrientations(shape);
        if (orients.length > 1) {
          held = {
            ...held,
            hullOrient:
              ((held.hullOrient ?? 0) + steps + orients.length) %
              orients.length,
          };
          refreshExteriorGuides();
        }
        return;
      }
      held = {
        ...held,
        turn: TURNS[(TURNS.indexOf(held.turn) + steps + 4) % 4]!,
      };
    },
    /** Nothing in the hand any more; what is chosen stays chosen. */
    drop: letGo,
    /** Everything the hand carries, what goes to the other side, and why it does not fit. */
    preview(): DesignPreview | undefined {
      return withTwins(this.previewOne());
    },
    /** Without the other side (memoized per snapped position). */
    previewOne(): DesignPreview | undefined {
      const at = wanted();
      if (!at) return undefined;
      const takes = roofSwap();
      const key = `${at.id}|${at.what}|${at.turn}|${held?.hullOrient ?? 0}|${at.at[0]},${at.at[1]}|${held?.roof?.kind ?? ""}|${takes?.id ?? ""}`;
      if (previewCache?.ship === ship && previewCache.key === key)
        return previewCache.value;
      if (held?.roof) {
        const n = roofCells(held),
          [x, y] = at.at,
          problem = takes
            ? undefined
            : canPlaceOnRoof(ship, at, held.roof, { catalog, profile })[0];
        const value: DesignPreview = {
          ...{ why: problem?.text, code: problem?.code },
          ...(takes ? { replaces: takes.name } : {}),
          pieces: [
            {
              ...{ id: at.id, kind: "roof" as const, what: at.what },
              ...{ name: name(at.what), at: at.at, turn: at.turn },
              rect: takes?.rect ?? [x, y, x + n, y + n],
            },
          ],
        };
        previewCache = { key, ship, value };
        return value;
      }
      if (at.plan) {
        const { plan } = at,
          { a, b } = plan,
          edit = editVessel(ship, [plan], { catalog, profile }),
          lock = edit.ok && brokenLock(locks, original, edit.document, catalog),
          why = edit.ok ? undefined : edit.problems[0],
          value: DesignPreview = {
            why: lock || why?.text,
            code: lock ? "lock" : why?.code,
            ...(plan.do === "room-part"
              ? {
                  door: {
                    ...wallUnitAt(plan.a, plan.b, plan.door),
                    ...{ neighborId: "", neighborLabel: "" },
                  },
                }
              : {}),
            pieces: [
              {
                ...{ id: at.id, kind: "side" as const, what: at.what },
                ...{ name: name(at.what), at: at.at },
                rect: [
                  Math.min(a[0], b[0]) - 0.1,
                  Math.min(a[1], b[1]) - 0.1,
                  Math.max(a[0], b[0]) + 0.1,
                  Math.max(a[1], b[1]) + 0.1,
                ],
              },
            ],
          };
        previewCache = { key, ship, value };
        return value;
      }
      if (held?.roomFrom || isRoomTool(at.what)) {
        const check = held?.roomFrom
          ? roomMoveCheck(ship, held.id, at.at, at.turn, catalog, profile)
          : (() => {
              const stamp = shipRoomStamp(roomStampIdFromTool(at.what)!);
              return stamp
                ? roomStampCheck(ship, stamp, at.at, at.turn, catalog, profile)
                : {
                    ok: false as const,
                    rect: [at.at[0], at.at[1], at.at[0] + 1, at.at[1] + 1] as [
                      number,
                      number,
                      number,
                      number,
                    ],
                    problem: { code: "room.unknown", text: "Unknown room" },
                  };
            })();
        const value: DesignPreview = {
          ...(check.ok
            ? { door: check.door }
            : { why: check.problem.text, code: check.problem.code }),
          pieces: [
            {
              id: at.id,
              kind: "side" as const,
              what: at.what,
              name: held?.roomFrom ? held.roomFrom.label : name(at.what),
              at: at.at,
              turn: at.turn,
              rect: check.rect,
            },
          ],
        };
        previewCache = { key, ship, value };
        return value;
      }
      if (isHullTool(at.what)) {
        const cell: [number, number] = [at.at[0], at.at[1]];
        const hullSpec = heldHullSpec(held);
        if (hullSpec) {
          const problem = hullTileReason(
            ship,
            "add",
            cell,
            catalog,
            profile,
            hullSpec,
          );
          const [tw, th] = placedTileSize({
            shape: hullSpec.shape,
            rot: hullSpec.rot,
          });
          const polygon =
            hullSpec.shape !== "square"
              ? placedTilePolygon({
                  x: cell[0],
                  y: cell[1],
                  shape: hullSpec.shape,
                  rot: hullSpec.rot,
                  reflected: hullSpec.reflected,
                })
              : undefined;
          const value: DesignPreview = {
            ...{ why: problem?.text, code: problem?.code },
            ...(polygon ? { polygon } : {}),
            pieces: [
              {
                id: at.what,
                kind: "side" as const,
                what: at.what,
                name: name(at.what),
                at: cell,
                rect: [cell[0], cell[1], cell[0] + tw, cell[1] + th] as [
                  number,
                  number,
                  number,
                  number,
                ],
              },
            ],
          };
          previewCache = { key, ship, value };
          return value;
        }
        const existing = hullTileAtCell(ship, cell, catalog);
        const problem = hullTileReason(ship, "remove", cell, catalog, profile);
        const [rx, ry] = existing ? [existing.x, existing.y] : cell;
        const [rw, rh] = existing ? placedTileSize(existing) : [1, 1];
        const polygon =
          existing && existing.shape !== "square"
            ? placedTilePolygon(existing)
            : undefined;
        const value: DesignPreview = {
          ...{ why: problem?.text, code: problem?.code },
          ...(polygon ? { polygon } : {}),
          pieces: [
            {
              id: at.what,
              kind: "side" as const,
              what: at.what,
              name: name(at.what),
              at: [rx, ry],
              rect: [rx, ry, rx + rw, ry + rh] as [
                number,
                number,
                number,
                number,
              ],
            },
          ],
        };
        previewCache = { key, ship, value };
        return value;
      }
      const boxes = carriedPieces(ship, at, { catalog });
      const problem = canPlace(ship, at, { catalog, profile })[0];
      const isSide = onSide(at.what, at.turn);
      const previewMount = isSide
        ? {
            id: at.id,
            component: at.what,
            attach: "face" as const,
            at: at.at,
            normal: at.turn,
          }
        : undefined;
      const lands = vesselPieces(
          {
            ...ship,
            mounts: boxes
              .filter(({ what }) => catalog.get(what))
              .map((b) => ({
                id: b.id,
                component: b.what,
                attach:
                  onSide(b.what, b.turn) || engineSpec(b.what)
                    ? ("face" as const)
                    : openRoofSpec(b.what)
                      ? ("top" as const)
                      : ("interior" as const),
                at: b.at,
                normal: b.turn,
              })),
            fixtures: boxes
              .filter(({ what }) => !catalog.get(what))
              .map((b) => ({
                id: b.id,
                design: b.what as PrefabFixtureDesign,
                at: b.at,
                facing: b.turn ?? "fore",
              })),
          } as ShipPrefabDocumentV1,
          catalog,
        ),
        lock = lands.map(lockOn).find(Boolean),
        value: DesignPreview = {
          why: lock ?? problem?.text,
          code: lock ? "lock" : problem?.code,
          ...(previewMount
            ? { firingArc: sideGunArcClearance(ship, previewMount, catalog) }
            : {}),
          pieces: lands,
        };
      previewCache = { key, ship, value };
      return value;
    },
    /** Puts the held piece down where the pointer is. */
    place() {
      const at = wanted();
      if (!at || !held) return [];
      const seen = this.preview();
      if (seen?.code === "lock") return [{ code: "lock", text: seen.why! }];
      if (at.plan) {
        const said = changeBoth(
          wallWords(at.plan),
          [at.plan],
          twinsOf(at.plan, undefined),
        );
        // A second click would close the new door again.
        if (!said.length && at.plan.do === "room-part") letGo();
        return said;
      }
      if (held.roomFrom) {
        const mine = placing(at),
          said = changeBoth(
            `Move ${nameText(held.roomFrom.label)}`,
            [mine],
            twinsOf(mine, seen?.pieces[0]),
          );
        if (said.length) return said;
        selectedRoomId = held.id;
        letGo();
        return [];
      }
      if (isRoomTool(at.what)) {
        const stampId = roomStampIdFromTool(at.what)!,
          mine = placing(at),
          said = changeBoth(
            `Add ${nameText(name(at.what))}`,
            [mine],
            twinsOf(mine, seen?.pieces[0]),
          );
        if (said.length) return said;
        held = { ...held, id: freshId(stampId) };
        refreshExteriorGuides();
        return [];
      }
      const mine = placing(at),
        twins = twinsOf(
          mine,
          seen?.pieces.find(({ id }) => id === at.id),
        );
      if (isHullTool(at.what)) {
        const hullSpec = heldHullSpec(held);
        const said = changeBoth(
          hullSpec
            ? hullSpec.shape === "square"
              ? "Add hull tile"
              : `Add ${G.shapeTiles[hullSpec.shape].label}`
            : "Remove hull tile",
          [mine],
          twins,
        );
        if (!said.length) refreshExteriorGuides();
        return said;
      }
      const { from, roof } = held;
      const { id, what } = at;
      if (roof) {
        const takes = roofSwap();
        if (takes) return replace(takes, what);
        const said = changeBoth(
          `${from ? "Move" : "Add"} ${nameText(name(what))}`,
          [mine],
          twins,
        );
        if (said.length) return said;
        if (from) {
          selected = id;
          letGo();
        } else held = { ...held, id: freshId(what) };
        return [];
      }
      const said = changeBoth(
        `${from ? "Move" : "Add"} ${nameText(name(what))}`,
        [mine],
        twins,
      );
      if (said.length) return said;
      if (from) {
        selected = id;
        held = undefined;
        sideSlots = [];
        engineSlots = [];
        hullCells = [];
      } // One more of the same, as from a box of them.
      else {
        held = { ...held, id: freshId(what) };
        refreshExteriorGuides();
      }
      return [];
    },
    /** Carries the chosen piece a little further, along the lines of the plan. */
    nudge(dx: number, dy: number) {
      const piece = pieces.find((p) => p.id === selected);
      if (!piece || held) return [];
      const step =
          piece.kind === "furniture" ? NUDGE_M.furniture : NUDGE_M.part,
        at: [number, number] = [
          piece.at[0] + dx * step,
          piece.at[1] + dy * step,
        ],
        [x0, y0, x1, y1] = piece.rect,
        roof = piece.on !== undefined,
        mine: VesselCommand = {
          ...{ do: "move", id: piece.id, at },
          ...(roof || !piece.turn ? {} : { turn: piece.turn }),
        },
        label = `Move ${nameText(piece.name)}`,
        last = keeper ? undefined : done.at(-1),
        said = changeBoth(
          label,
          [mine],
          twinsOf(mine, {
            ...{ ...piece, at },
            rect: [
              x0 + dx * step,
              y0 + dy * step,
              x1 + dx * step,
              y1 + dy * step,
            ],
          }),
        );
      // Several presses in a row are one step to undo.
      if (!said.length && last?.label === label && last.nudged === piece.id) {
        const { forward, back } = done.pop()!;
        done[done.length - 1] = {
          ...last,
          ...{ forward: [...last.forward, ...forward] },
          back: [...back, ...last.back],
        };
      }
      if (!said.length) {
        const now = done.at(-1);
        if (now) done[done.length - 1] = { ...now, nudged: piece.id };
      }
      return said;
    },
    takeOut(id: string) {
      const piece = pieces.find((p) => p.id === id);
      if (!piece) return [];
      // Guns that are linked on one mount go together.
      const all =
        piece.on === undefined
          ? [piece]
          : pieces.filter((p) => p.on === piece.on);
      const out = ({ id }: VesselPiece) => ({ do: "remove" as const, id });
      const twin = twinOf(piece),
        others = !twin
          ? []
          : twin.on === undefined
            ? [twin]
            : pieces.filter((p) => p.on === twin.on);
      return changeBoth(
        `Take out ${nameText(piece.name)}`,
        all.map(out),
        others.filter((p) => !all.includes(p)).map(out),
      );
    },
    /** Several tries of the same kind one after another are one step to undo. */
    setLook(part: Partial<ShipLook>) {
      const now = shipLookOf(ship),
        look = { ...now, ...part },
        changes = lookChanges(now, look);
      if (!changes.length) return [];
      const label = lookLabel(changes),
        last = keeper ? undefined : done.at(-1),
        said = change(label, [{ do: "look", look }]);
      if (!said.length && last?.label === label) {
        const { forward } = done.pop()!;
        done.pop();
        done.push({ label, forward, back: last.back });
      }
      return said;
    },
    /** Another nose, other wings or another drive for a fighter (#434). */
    setModule(slot: FighterSlot, to: string) {
      letGo();
      return change(fighterModuleWords({ slot, to }), [
        { do: "module", slot, to, id: freshId(slot) },
      ]);
    },
    /** All pipes and cables under the floor; without any, the standard ones. */
    setLines: ({ serviceLines }: ShipPrefabDocumentV1) =>
      change(UNDER_FLOOR, [{ do: "under-floor", lines: serviceLines ?? null }]),
    /** Why the lines have to stay as they are. */
    linesLock: locks.find(({ lines }) => lines)?.why,
    /** The design as its keeper has it now; what is in the hand stays there. */
    take(document: ShipPrefabDocumentV1, wrong: readonly VesselProblem[]) {
      ship = document;
      problems = wrong;
      pieces = vesselPieces(ship, catalog);
      if (!pieces.some(({ id }) => id === selected)) selected = undefined;
      if (
        !ship.rooms.some((r) => (r.deck ?? 0) === 0 && r.id === selectedRoomId)
      )
        selectedRoomId = undefined;
      const gone = (id?: string) => id && !pieces.some((p) => p.id === id);
      if (
        gone(held?.from?.id) ||
        gone(swapping?.id) ||
        (held?.roomFrom && !ship.rooms.some((r) => r.id === held?.roomFrom?.id))
      )
        letGo();
    },
    undo() {
      if (keeper) return keeper.undo();
      const step = done.pop();
      if (!step) return;
      held = undefined;
      run(step.back);
      undone.push(step);
    },
    redo() {
      if (keeper) return keeper.redo();
      const step = undone.pop();
      if (!step) return;
      held = undefined;
      run(step.forward);
      done.push(step);
    },
  };
}
export type ShipDesign = ReturnType<typeof createShipDesign>;

const floorFitCache = new WeakMap<ShipPrefabDocumentV1, Map<string, boolean>>();

/** Whether a machine of this size can stand in any room, with everything else out of the way. */
export function hasFloorFor(
  design: ShipDesign,
  [w, d]: readonly [number, number],
) {
  const [a, b] = [Math.ceil(w), Math.ceil(d)];
  const key = a <= b ? `${a}x${b}` : `${b}x${a}`;
  let byDoc = floorFitCache.get(design.ship);
  if (!byDoc) {
    byDoc = new Map();
    floorFitCache.set(design.ship, byDoc);
  }
  const hit = byDoc.get(key);
  if (hit !== undefined) return hit;
  const { rooms } = design.ship;
  const fits = rooms.some(({ rect: [x0, y0, x1, y1] }) => {
    const inside = new Set(
      design.floors
        .filter((f) => f[0] >= x0 && f[1] >= y0 && f[2] <= x1 && f[3] <= y1)
        .filter((f) => f[2] - f[0] === 1 && f[3] - f[1] === 1)
        .map((f) => `${f[0]},${f[1]}`),
    );
    const clear = (x: number, y: number, cw: number, ch: number) => {
      for (let i = 0; i < cw; i++)
        for (let j = 0; j < ch; j++)
          if (!inside.has(`${x + i},${y + j}`)) return false;
      return true;
    };
    return [...inside].some((cellKey) => {
      const [x, y] = cellKey.split(",").map(Number) as [number, number];
      return clear(x, y, a, b) || clear(x, y, b, a);
    });
  });
  byDoc.set(key, fits);
  return fits;
}

/** Metres from the deck to the top of a piece, for the box around it. */
export function pieceHeight(what: string, catalog: PrefabComponentCatalog) {
  if (isHullTool(what) || isRoomTool(what) || isWallTool(what)) return 2.31;
  const part = catalog.get(what);
  return (
    (part?.heightTexels ??
      cabinPiece(what)?.texels[2] ??
      fixtureDesignTexels(what as PrefabFixtureDesign)[2]) / 16
  );
}
