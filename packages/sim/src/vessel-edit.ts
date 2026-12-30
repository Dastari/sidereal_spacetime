import {
  FACE_NORMALS,
  G,
  SHAPE_TILE_IDS,
  ccw,
  fullCells,
  insideOutline,
  placedTilePolygon,
  placedTileSize,
  signedArea,
  type FaceNormal,
  MOUNT_SIZE_IDS,
  type MountSizeId,
  type MountTileKind,
  type Pt,
  type QuarterTurn,
  type RoomTypeId,
  type ShapeTileId,
  type ShapeTilePlacement,
} from "@sidereal/content/construction-grammar";
import { lockControls } from "@sidereal/content/prefabs/builders";
import { knownFurnitureName } from "@sidereal/content/furniture-names";
import {
  isSideGun,
  isSidePart,
  mountTileAccepts,
  mountTileRequired,
  mountTileSizes,
} from "@sidereal/content/ship-mount-tiles";
import { hasShipHead } from "@sidereal/content/ship-cameras";
import {
  buildStampedRoom,
  roomStampSize,
  rotateFaceNormal,
  rotateLocalRect,
  shipRoomStamp,
  turnQuarterSteps,
  type ShipRoomStamp,
} from "@sidereal/content/ship-room-stamps";
import {
  FIXTURE_WALL_GAP_M,
  COMMAND_POST,
  PILOT_CHAIR,
  PREFAB_FIXTURE_DESIGNS,
  WAKE_ZONE_ID,
  canopySegments,
  deckApproachZones,
  deriveInterior,
  fixtureIssues,
  fixtureSize,
  isHelmOf,
  keepDerived,
  mountClearanceRects,
  mountOccupiedRects,
  placeMount,
  placeMountTile,
  prefabBounds,
  reservedCargoGrids,
  prefabPilotChair,
  planRectsOverlap,
  readShipPrefab,
  sideGunArc,
  storageExclusions,
  validateMount,
  validateMountTile,
  validateShipPrefabDraft,
  volumeGeometry,
  type PrefabComponentCatalog,
  type PrefabEdge,
  type PrefabFixture,
  type PrefabFixtureDesign,
  type PrefabIssue,
  type PrefabMount,
  type PrefabMountTile,
  type PrefabRoom,
  type PrefabServiceLine,
  type ShipPrefabDocumentV1,
  type VolumeGeometry,
} from "@sidereal/content/ship-prefab";
import type { PrefabLogic } from "@sidereal/content/ship-logic";
import {
  engineExhaustBlocker,
  exteriorClearanceZones,
  gunArcBlocker,
} from "./ship-build-check";
import { STATION_DOCKING } from "./station-docking";
import {
  lookProblem,
  readLook,
  shipLookOf,
  withLook,
  type ShipLook,
} from "./ship-look";
import {
  FIGHTER_SLOTS,
  withFighterModule,
  type FighterModule,
} from "./fighter-modules";
import { bendAt } from "./structure/outline";
import { withDesignLines } from "./vessel-lines";
import { outsidePlan, vesselPlan } from "./vessel-plan";
import {
  furnitureJumps,
  partRoom,
  shutIn,
  wallChange,
  wallStretch,
  type RoomPart,
  type WallKind,
  type WallPoint,
  type WallProblem,
} from "./vessel-walls";

/**
 * The shared core of the vessel designer (developer mode, #876) and the ship builder of the
 * players (#985): a design changes only through commands of plain data, and client and server run
 * the same function. It never writes to the document it is given.
 */
export type Turn = FaceNormal;
/** Turned like this a lamp stands on the side of the hull, else on the roof. */
const LAMP_SIDES: ReadonlySet<Turn | undefined> = new Set([
  "port",
  "starboard",
]);
export type VesselPieceKind = "part" | "furniture" | "roof" | "side" | "door";

/** All that the design knows of a piece. Wear, ammunition and contents are the server's, by id. */
export interface StoredPiece {
  id: string;
  what: string;
  at: [number, number];
  /** Not for a piece on a roof mount, which looks where its mount looks. */
  turn?: Turn;
  /** Roof mount it stands on. */
  on?: string;
  /** Its place in the list; the order decides who stands where on a mount for several. */
  order: number;
  /** People wake beside this bunk. */
  wake?: true;
  /** The roof mount that went out with it. */
  mount?: RoofMount & { readonly size: MountSizeId; readonly order: number };
}

/** A gun or a dish on the roof brings its own mount: one that looks one way, or one that turns and
 * is a size larger (#940). */
export interface RoofMount {
  readonly kind: MountTileKind;
  readonly facing: Turn;
}

/** `at` is the low corner of the footprint, in metres on the plan. */
export type VesselCommand =
  | {
      do: "place";
      id: string;
      what: string;
      at: [number, number];
      turn?: Turn;
      on?: string;
      /** With a new roof mount of its own. */
      roof?: RoofMount;
    }
  | {
      do: "move";
      id: string;
      at: [number, number];
      turn?: Turn;
      on?: string;
    }
  | { do: "turn"; id: string; turn: Turn }
  | { do: "remove"; id: string }
  /** Another piece on the same spot. Buttons and wires of the old one go to the new one. */
  | { do: "replace"; id: string; newId: string; what: string }
  /** Only undo makes it; it is checked like "place". */
  | { do: "restore"; piece: StoredPiece }
  /** Add one hull tile (square, slope, or convex arc) inside the hull plan border (#940). */
  | {
      do: "hull-add";
      cell: [number, number];
      shape?: ShapeTileId;
      rot?: QuarterTurn;
      reflected?: boolean;
    }
  /** Colours, lettering and cockpit, all of it (#1493). */
  | { do: "look"; look: ShipLook }
  /** Another nose, other wings or another drive for a snub fighter (#434). */
  | ({ do: "module" } & FighterModule)
  /** Only undo makes it: the outside and all machines as they were before a module. */
  | ({ do: "module-restore" } & Pick<
      ShipPrefabDocumentV1,
      "volumes" | "mounts" | "mountTiles"
    >)
  /** The pipes and cables under the floor, all of them; null for the standard ones. */
  | { do: "under-floor"; lines: PrefabServiceLine[] | null }
  /** Remove one exterior hull tile (square, slope, or arc) outside rooms (#940). */
  | { do: "hull-remove"; cell: [number, number] }
  /** Stamp a predefined room onto free deck-0 hull tiles (#940). */
  | {
      do: "room-stamp";
      id: string;
      stamp: string;
      at: [number, number];
      turn?: Turn;
      /** Middle of the door it opens; without it, or when nothing opens there, the best place. */
      door?: [number, number];
    }
  /** Move an existing deck-0 room and everything inside it onto free hull tiles (#940). */
  | {
      do: "room-move";
      id: string;
      at: [number, number];
      turn?: Turn;
      door?: [number, number];
    }
  /** Remove an existing deck-0 room, its interior pieces, and its shared edges (#940). */
  | { do: "room-remove"; id: string }
  /** A stretch of wall between rooms becomes a door, open, or a wall again (#1494). */
  | { do: "wall"; a: WallPoint; b: WallPoint; to: WallKind }
  /** A wall with a door in it parts a room in two (#1494). */
  | ({ do: "room-part"; id: string; newId: string } & RoomPart)
  /** Only undo makes it. */
  | { do: "walls-restore"; remove: string[]; edges: PrefabEdge[] }
  /** Only undo makes it: restores a removed or moved room, its edges, and its interior pieces. */
  | {
      do: "room-restore";
      room: PrefabRoom;
      order: number;
      edges: PrefabEdge[];
      pieces: StoredPiece[];
      removeEdges?: string[];
      replace?: true;
      /** The other part of a room that was parted. */
      removeRoom?: string;
      /** The outer door of an airlock, and all wiring as it was with it (#1491). */
      openings?: PrefabMount[];
      logic?: PrefabLogic;
    };

export interface VesselProblem {
  code: string;
  text: string;
  piece?: string;
}

/** What somebody may change. Data only: the server reads its own copy. */
export interface VesselProfile {
  kinds: readonly VesselPieceKind[];
  /** Components and furniture designs that may be placed. Absent: all. */
  allowed?: readonly string[];
  /** An outside part only takes the place of one of its kind and size: no gun in a drive's slot. */
  alikeOutside?: true;
  /** Nothing goes over the border of the hull plan. */
  withinPlan?: true;
  /** The ship is only a design yet (#1491): its bridge and its airlock can be taken out again. */
  unbuilt?: true;
  /** Steps in metres. */
  grid: { parts: 1 | 0.5; furniture: 0.05 };
}
export const DEVELOPER_PROFILE: VesselProfile = {
  kinds: ["part", "furniture", "roof", "side", "door"],
  grid: { parts: 0.5, furniture: 0.05 },
};
/** The first version of the ship builder: the inside, and what stands on existing mounts. */
export const PLAYER_PROFILE: VesselProfile = {
  kinds: ["part", "furniture", "roof", "side"],
  alikeOutside: true,
  withinPlan: true,
  grid: { parts: 1, furniture: 0.05 },
};

/** A ship that is still to be built from an empty hull (#1491). */
export const NEW_SHIP_PROFILE: VesselProfile = {
  ...PLAYER_PROFILE,
  unbuilt: true,
};

export interface VesselPiece extends Omit<StoredPiece, "order" | "wake"> {
  kind: VesselPieceKind;
  name: string;
  /** Footprint [x0, y0, x1, y1]. */
  rect: Rect;
}

export type VesselEdit =
  | {
      ok: true;
      document: ShipPrefabDocumentV1;
      /** Takes this change back when it is given to `editVessel`. */
      undo: VesselCommand[];
      /** Pieces that are new, gone, replaced or elsewhere. */
      changed: string[];
      /** What is wrong with the design now, old faults included. */
      problems: VesselProblem[];
    }
  | { ok: false; problems: VesselProblem[] };

export const VESSEL_COMMANDS_MAX = 64;
const TOO_MANY = "These are too many changes in one step";

type Rect = [number, number, number, number];
type Catalog = PrefabComponentCatalog;
const EPS = 1e-9;
const ID = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const DESIGNS: readonly string[] = PREFAB_FIXTURE_DESIGNS;
const MOUNT_KIND = {
  interior: "part",
  top: "roof",
  face: "side",
  edge: "door",
} as const;
/** A design may lack these while somebody works on it. */
const MAY_LACK = new Set(["rooms.station"]);
const UNBUILT_MAY_LACK = new Set([...MAY_LACK, "rooms.control"]);

class Refused extends Error {
  constructor(
    readonly code: string,
    text: string,
    readonly piece?: string,
  ) {
    super(text);
  }
}

const isFurniture = (what: string) => DESIGNS.includes(what);
export const vesselPieceName = (what: string, catalog: Catalog) =>
  catalog.get(what)?.label ?? knownFurnitureName(what) ?? what;

// ---------------------------------------------------------------- one design and its pieces
type Found =
  | { mount: PrefabMount; index: number }
  | { fixture: PrefabFixture; index: number };
function find(doc: ShipPrefabDocumentV1, id: string): Found | null {
  const m = doc.mounts.findIndex((x) => x.id === id);
  if (m >= 0) return { mount: doc.mounts[m], index: m };
  const f = doc.fixtures?.findIndex((x) => x.id === id) ?? -1;
  return f >= 0 ? { fixture: doc.fixtures![f], index: f } : null;
}
const kindOf = (found: Found): VesselPieceKind =>
  "mount" in found ? MOUNT_KIND[found.mount.attach] : "furniture";
const fixtureRect = (f: PrefabFixture): Rect => {
  const [w, h] = fixtureSize(f);
  return [f.at[0], f.at[1], f.at[0] + w, f.at[1] + h];
};

const volGeomCache = new WeakMap<
  ShipPrefabDocumentV1["volumes"][number],
  VolumeGeometry
>();
function cachedVolumeGeoms(doc: ShipPrefabDocumentV1): VolumeGeometry[] {
  return doc.volumes.map((v) => {
    let g = volGeomCache.get(v);
    if (!g) {
      g = volumeGeometry(v);
      volGeomCache.set(v, g);
    }
    return g;
  });
}

/** Every piece of a design, for lists, for drawing and for picking. */
export function vesselPieces(
  doc: ShipPrefabDocumentV1,
  catalog: Catalog,
): VesselPiece[] {
  const geoms = cachedVolumeGeoms(doc);
  return [
    ...doc.mounts.map((m): VesselPiece => {
      const placed = placeMount(m, catalog.get(m.component), geoms, doc);
      return {
        id: m.id,
        kind: MOUNT_KIND[m.attach],
        what: m.component,
        name: vesselPieceName(m.component, catalog),
        at: m.at,
        ...(m.attach === "top" ? {} : { turn: m.normal ?? "fore" }),
        ...(m.tile === undefined ? {} : { on: m.tile }),
        rect: placed.rect,
      };
    }),
    ...(doc.fixtures ?? []).map((f): VesselPiece => ({
      id: f.id,
      kind: "furniture",
      what: f.design,
      name: vesselPieceName(f.design, catalog),
      at: f.at,
      turn: f.facing,
      rect: fixtureRect(f),
    })),
  ];
}

// ---------------------------------------------------------------- does one piece fit
/** What stays the same while pieces of one design are tried at many places. */
interface Bench {
  run: <T>(work: () => T) => T;
  geoms: readonly VolumeGeometry[];
  interior: ReturnType<typeof deriveInterior>;
  taken: ReturnType<typeof storageExclusions>;
}
const benches = new WeakMap<
  ShipPrefabDocumentV1,
  { catalog: Catalog; bench: Bench }
>();
function benchOf(doc: ShipPrefabDocumentV1, catalog: Catalog): Bench {
  const known = benches.get(doc);
  if (known?.catalog === catalog) return known.bench;
  const run = keepDerived(doc);
  const bench = run(() => {
    const geoms = cachedVolumeGeoms(doc);
    const interior = deriveInterior(doc, 0, catalog);
    return {
      run,
      geoms,
      interior,
      taken: storageExclusions(doc, interior, 0, catalog),
    };
  });
  benches.set(doc, { catalog, bench });
  return bench;
}

const PLAIN: Readonly<Record<string, string>> = {
  "mount.off-floor": "has to stand on whole floor tiles inside a room",
  "mount.two-rooms": "stands in two rooms",
  "mount.off-hull": "does not stand on the roof",
  "mount.uneven": "stands on two roof heights",
  "mount.off-face": "needs a straight side of the hull",
  "mount.face-grid": "has to stand on whole tiles",
  "mount.barrels": "points into the hull",
  "engine.exhaust-blocked": "exhaust is blocked by the hull",
  "mount.side-engines-only": "does not go on the side of a hull",
  "mount.attach": "cannot stand here",
  "mount.tile-required": "needs a roof mount",
  "mount.tile-category": "does not go on a roof mount",
  "tile.off-hull": "does not stand on the roof",
  "tile.uneven": "stands on two roof heights",
  "tile.overlap": "stands in another gun or dish",
  "tile.skylight": "stands on a skylight",
  "fixture.room": "has to stand on whole floor tiles inside one room",
  "fixture.wall": "is too close to the wall",
  "fixture.post": "has to stand round the helm and its chair",
  "fixture.chair":
    "has to stand right in front of the helm and look the same way",
};

/** The issues of a piece in the words of the game. */
function say(
  doc: ShipPrefabDocumentV1,
  issue: Pick<PrefabIssue, "code" | "message">,
  piece: string,
  name: string,
  catalog: Catalog,
): VesselProblem {
  const other = /(?:overlaps|blocks)\b.* (\S+?)(?: approach)?$/i.exec(
    issue.message,
  )?.[1];
  const hit = other ? find(doc, other) : null;
  const text =
    PLAIN[issue.code] !== undefined
      ? `${name} ${PLAIN[issue.code]}`
      : hit
        ? `${name} stands in ${vesselPieceName("mount" in hit ? hit.mount.component : hit.fixture.design, catalog)}`
        : issue.code === "fixture.approach"
          ? `${name} blocks ${/pilot/.test(issue.message) ? "the way to the helm" : /wake/.test(issue.message) ? "the place where people wake" : "a door"}`
          : issue.code === "fixture.button"
            ? `${name} blocks a button on the wall`
            : issue.message;
  return { code: issue.code, text, piece };
}

/** Two lockers in the way are one sentence. */
const once = (problems: VesselProblem[]) =>
  problems.filter(
    (p, i) =>
      problems.findIndex((q) => q.piece === p.piece && q.text === p.text) === i,
  );

type Made = { mount: PrefabMount } | { fixture: PrefabFixture };
const idOf = (made: Made) =>
  "mount" in made ? made.mount.id : made.fixture.id;

/** What is wrong with these pieces where they are, new or in place of themselves in the design. */
function issuesOf(
  doc: ShipPrefabDocumentV1,
  pieces: readonly Made[],
  catalog: Catalog,
  profile?: VesselProfile,
): VesselProblem[] {
  const { run, geoms, interior, taken } = benchOf(doc, catalog);
  const ids = new Set(pieces.map(idOf));
  const mounts = doc.mounts.filter((m) => !ids.has(m.id));
  const fixtures = (doc.fixtures ?? []).filter((f) => !ids.has(f.id));
  const newMounts = pieces.flatMap((p) => ("mount" in p ? [p.mount] : []));
  const newFixtures = pieces.flatMap((p) =>
    "fixture" in p ? [p.fixture] : [],
  );
  const all = {
    ...doc,
    mounts: [...mounts, ...newMounts],
    fixtures: [...fixtures, ...newFixtures],
  };
  const touchesInterior =
    newFixtures.length > 0 || newMounts.some((m) => m.attach === "interior");
  const bodies = touchesInterior
    ? newMounts
        .filter((m) => m.attach === "interior" && catalog.get(m.component))
        .flatMap((m) => {
          const own = placeMount(m, catalog.get(m.component), [], doc);
          return [...mountOccupiedRects(own), ...mountClearanceRects(own)].map(
            (rect) => ({ id: m.id, rect }),
          );
        })
    : [];
  // The floor in front of the helm and beside the bunk goes with them.
  const chair = touchesInterior ? prefabPilotChair(all, catalog) : undefined;
  const helm = touchesInterior ? helmOf(all, catalog) : undefined;
  const own = touchesInterior
    ? [
        ...(helm
          ? deckApproachZones(
              [],
              chair?.at ??
                placeMount(helm, catalog.get(helm.component), []).anchor,
              () => false,
            )
          : []),
        ...storageExclusions(
          { ...all, logic: undefined },
          { ...interior, doors: [], station: null },
          0,
          catalog,
        ).zones,
      ]
    : [];
  const zones = touchesInterior
    ? [...taken.zones.filter((z) => !own.some((o) => o.id === z.id)), ...own]
    : [];
  const said = newFixtures.flatMap((f) =>
    fixtureIssues(
      doc,
      f,
      interior,
      {
        ...taken,
        zones,
        modules: [...taken.modules.filter((m) => !ids.has(m.id)), ...bodies],
      },
      [...fixtures, ...newFixtures.filter((x) => x.id !== f.id)],
      chair,
    ).map((i) =>
      say(all, i, f.id, vesselPieceName(f.design, catalog), catalog),
    ),
  );
  const hits = (rects: readonly { rect: Rect }[], r: Rect) =>
    rects.some((q) => planRectsOverlap(q.rect, r));
  const clearanceZones = newMounts.some((m) => m.attach !== "interior")
    ? exteriorClearanceZones(all, catalog, geoms)
    : [];
  for (const m of newMounts) {
    const name = vesselPieceName(m.component, catalog);
    run(() => {
      const tile = doc.mountTiles?.find((t) => t.id === m.tile);
      const kindOfAttach = (a: string) => (a === "edge" ? "face" : a);
      const mk = kindOfAttach(m.attach);
      const others = all.mounts.filter(
        (x) =>
          x.id !== m.id &&
          x.tile === undefined &&
          kindOfAttach(x.attach) === mk,
      );
      for (const i of [
        ...validateMount(doc, m, catalog, geoms, others),
        ...(tile
          ? validateMountTile(all, tile, catalog, geoms).filter(
              (x) => x.severity === "error",
            )
          : []),
      ])
        said.push(say(all, i, m.id, name, catalog));
      if (tile) {
        const stand = placeMountTile(tile, geoms).rect;
        const hit = others.find((x) =>
          mountOccupiedRects(
            placeMount(x, catalog.get(x.component), geoms, all),
          ).some((q) => planRectsOverlap(q, stand)),
        );
        if (hit)
          said.push({
            code: "mount.overlap",
            text: `${name} stands in ${vesselPieceName(hit.component, catalog)}`,
            piece: m.id,
          });
      }
      const exhaust = engineExhaustBlocker(all, m, catalog, geoms);
      if (exhaust)
        said.push({
          code: "engine.exhaust-blocked",
          text:
            exhaust.kind === "mount" && exhaust.blockerName
              ? `${name} exhaust is blocked by ${exhaust.blockerName}`
              : `${name} exhaust is blocked by the hull`,
          piece: m.id,
        });
      if (m.attach !== "interior") {
        const placedM = placeMount(m, catalog.get(m.component), geoms, all);
        for (const z of clearanceZones) {
          if (z.id === m.id) continue;
          if (
            placedM.z[0] < z.z[1] &&
            z.z[0] < placedM.z[1] &&
            planRectsOverlap(placedM.rect, z.rect)
          ) {
            said.push({
              code: z.code,
              text: z.mountMessage(name),
              piece: m.id,
            });
            break;
          }
        }
        // Check if this exterior mount blocks an existing engine's exhaust.
        for (const eng of doc.mounts) {
          if (ids.has(eng.id) || eng.attach !== "face") continue;
          if (catalog.get(eng.component)?.category !== "propulsion") continue;
          if (
            engineExhaustBlocker(all, eng, catalog, geoms) &&
            !engineExhaustBlocker(doc, eng, catalog, geoms)
          ) {
            const engName = vesselPieceName(eng.component, catalog);
            said.push({
              code: "engine.exhaust-blocked",
              text: `${name} blocks ${engName} exhaust`,
              piece: m.id,
            });
            break;
          }
        }
        // Check if this weapon's own firing arc is blocked.
        const ownArc = gunArcBlocker(all, m, catalog, geoms);
        if (ownArc) {
          said.push({
            code: "gun.arc-blocked",
            text:
              ownArc.kind === "mount" && ownArc.blockerName
                ? `${name} firing arc is blocked by ${ownArc.blockerName}`
                : `${name} firing arc is blocked by the hull`,
            piece: m.id,
          });
        }
        // Check if this exterior mount blocks an existing weapon's firing arc.
        for (const w of doc.mounts) {
          if (ids.has(w.id) || w.attach === "interior") continue;
          if (catalog.get(w.component)?.category !== "weapon") continue;
          if (
            gunArcBlocker(all, w, catalog, geoms) &&
            !gunArcBlocker(doc, w, catalog, geoms)
          ) {
            const wName = vesselPieceName(w.component, catalog);
            said.push({
              code: "gun.arc-blocked",
              text: `${name} blocks ${wName} firing arc`,
              piece: m.id,
            });
            break;
          }
        }
      }
    });
    if (!touchesInterior) continue;
    const body = bodies.filter((b) => b.id === m.id);
    const add = (code: string, text: string) =>
      said.push({ code, text, piece: m.id });
    const inPost = (f: PrefabFixture) =>
      f.design === COMMAND_POST &&
      chair?.helm === m.id &&
      isHelmOf(fixtureRect(f), body[0].rect);
    for (const f of fixtures)
      if (hits(body, fixtureRect(f)) && !inPost(f))
        add(
          "fixture.module",
          `${name} stands in ${vesselPieceName(f.design, catalog)}`,
        );
    if (reservedCargoGrids(doc).some(({ rect }) => hits(body, rect)))
      add("room.cargo-obstruction", `${name} stands on the cargo grid`);
    // The rules of a ship never asked this of machines, and some old ships have one in a door.
    if (
      interior.doors.some((d) =>
        taken.zones.some((z) => z.id === d.id && hits(body, z.rect)),
      )
    )
      add("part.approach", `${name} blocks a door`);
    if (
      taken.buttons.some(({ rect: r }) => {
        const [x, y] = [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
        return body.some(
          ({ rect: q }) => x > q[0] && x < q[2] && y > q[1] && y < q[3],
        );
      })
    )
      add("part.button", `${name} blocks a button on the wall`);
  }
  // Said first: what else is wrong out there helps nobody.
  const plan = profile?.withinPlan && vesselPlan(doc);
  for (const made of plan ? pieces : []) {
    const kind = "mount" in made ? MOUNT_KIND[made.mount.attach] : "furniture";
    if (kind === "side" || kind === "door") continue;
    const rect =
      "mount" in made
        ? placeMount(made.mount, catalog.get(made.mount.component), [], doc)
            .rect
        : fixtureRect(made.fixture);
    if (plan && outsidePlan(plan, rect))
      said.unshift({
        code: "plan.outside",
        text: `Outside your plan of ${plan.length} × ${plan.width} m`,
        piece: idOf(made),
      });
  }
  // Furniture that stays may now stand where the pilot or the sleeper needs the floor.
  const users: [PrefabMount | undefined, string][] = [
    [
      ids.has(helm?.id ?? "") || ids.has(chair?.id ?? "") ? helm : undefined,
      "pilot-approach",
    ],
    [newMounts.find((m) => m.id === doc.wakeBeside), WAKE_ZONE_ID],
  ];
  for (const [user, zone] of users)
    for (const f of user ? fixtures : [])
      if (
        f.design !== PILOT_CHAIR &&
        hits(
          own.filter((z) => z.id === zone),
          fixtureRect(f),
        )
      )
        said.push({
          code: "fixture.approach",
          text: `${vesselPieceName(f.design, catalog)} stands where people use ${vesselPieceName(user!.component, catalog)}`,
          piece: user!.id,
        });
  return said;
}

// ---------------------------------------------------------------- the helm and its chair
/** The first console is the helm, as in `deriveInterior`. */
const helmOf = (doc: ShipPrefabDocumentV1, catalog: Catalog) =>
  doc.mounts.find(
    (m) =>
      m.attach === "interior" && catalog.get(m.component)?.station === "pilot",
  );
/** What stands in the design with this piece and goes where it goes: the helm and its chair. */
function partnerOf(
  doc: ShipPrefabDocumentV1,
  id: string,
  catalog: Catalog,
): string | null {
  const chair = prefabPilotChair(doc, catalog)?.id;
  const helm = helmOf(doc, catalog)?.id;
  if (!chair || !helm) return null;
  return id === helm ? chair : id === chair ? helm : null;
}
const FRONT: Readonly<Record<Turn, readonly [number, number]>> = {
  fore: [1, 0],
  aft: [-1, 0],
  port: [0, 1],
  starboard: [0, -1],
};
/** The low corner of the chair in front of this console. */
function chairSpot(helm: PrefabMount, catalog: Catalog): [number, number] {
  const { anchor } = placeMount(helm, catalog.get(helm.component), []);
  const [nx, ny] = FRONT[helm.normal ?? "fore"];
  return [anchor[0] - nx - 0.5 + 0, anchor[1] - ny - 0.5 + 0];
}
/** The partner of `made`, moved to where it belongs then. */
function follow(
  doc: ShipPrefabDocumentV1,
  made: Made,
  partner: string,
  catalog: Catalog,
): Made {
  const other = find(doc, partner)!;
  if ("mount" in made && "fixture" in other)
    return {
      fixture: {
        ...other.fixture,
        at: chairSpot(made.mount, catalog),
        facing: made.mount.normal ?? "fore",
      },
    };
  if ("fixture" in made && "mount" in other) {
    const { at, facing } = made.fixture;
    const helm = { ...other.mount, normal: facing };
    const off = chairSpot({ ...helm, at: [0, 0] }, catalog);
    return { mount: { ...helm, at: [at[0] - off[0] + 0, at[1] - off[1] + 0] } };
  }
  return made;
}

type Wanted = Omit<StoredPiece, "order" | "wake">;
function pieceOf({ id, what, at, turn, on }: Wanted, catalog: Catalog): Made {
  if (isFurniture(what)) {
    if (on !== undefined)
      throw new Refused("command", "Furniture does not go on a mount", id);
    return {
      fixture: {
        id,
        design: what as PrefabFixtureDesign,
        at,
        facing: turn ?? "fore",
      } satisfies PrefabFixture,
    };
  }
  const spec = catalog.get(what);
  if (!spec) throw new Refused("what.unknown", `There is no ${what}`, id);
  if (on !== undefined)
    return {
      mount: {
        id,
        component: what,
        attach: "top",
        at,
        tile: on,
      } as PrefabMount,
    };
  if (spec.attach.includes("interior"))
    return {
      mount: {
        id,
        component: what,
        attach: "interior",
        at,
        normal: turn ?? "fore",
      } as PrefabMount,
    };
  if (isSideGun(spec) || (hasShipHead(what) && LAMP_SIDES.has(turn)))
    return {
      mount: {
        id,
        component: what,
        attach: "face",
        at,
        normal: turn ?? "port",
      } as PrefabMount,
    };
  if (
    spec.category === "propulsion" &&
    (spec.attach.includes("face") || spec.attach.includes("rear"))
  )
    return {
      mount: {
        id,
        component: what,
        attach: "face",
        at,
        normal: turn ?? "aft",
      } as PrefabMount,
    };
  if (mountTileRequired(spec.category))
    throw new Refused(
      "mount.tile-required",
      `${spec.label} needs a roof mount`,
      id,
    );
  if (!spec.attach.includes("top"))
    throw new Refused(
      "what.place",
      `${spec.label} goes on the hull. It can only replace a piece there`,
      id,
    );
  return { mount: { id, component: what, attach: "top", at } as PrefabMount };
}

/** The piece where it is wanted, and its partner where that goes then. */
function wanted(doc: ShipPrefabDocumentV1, piece: Wanted, catalog: Catalog) {
  const made = pieceOf(piece, catalog);
  const partner = partnerOf(doc, piece.id, catalog);
  return partner ? [made, follow(doc, made, partner, catalog)] : [made];
}

/** What a hand carries with this piece, to draw it: the piece, and the helm or its chair. */
export const carriedPieces = (
  doc: ShipPrefabDocumentV1,
  piece: Wanted,
  { catalog }: { catalog: Catalog },
): Wanted[] => wanted(doc, piece, catalog).map(stored);

/**
 * Whether one piece fits at a place, new or picked up from the design. It asks only what concerns
 * this piece, so it is quick enough for every step of a drag; `editVessel` has the last word.
 */
export function canPlace(
  doc: ShipPrefabDocumentV1,
  piece: Wanted,
  { catalog, profile }: { catalog: Catalog; profile?: VesselProfile },
): VesselProblem[] {
  try {
    return once(issuesOf(doc, wanted(doc, piece, catalog), catalog, profile));
  } catch (error) {
    return [problemOf(error)];
  }
}

// ---------------------------------------------------------------- where a hand would put it
const WALL_PULL_M = 0.25;
const round = (n: number, step: number) =>
  Math.round(Math.round(n / step) * step * 1e6) / 1e6 + 0;

/**
 * The spot nearest to `near` where a hand would put the piece: machines on the grid, furniture
 * against a wall or its neighbour when one is close. `from` is where the piece stands now: one
 * that stands between the lines keeps that when it moves.
 */
export function snapPiece(
  doc: ShipPrefabDocumentV1,
  what: string,
  near: readonly [number, number],
  turn: Turn,
  {
    catalog,
    grid,
    from,
    id,
  }: {
    catalog: Catalog;
    grid: VesselProfile["grid"];
    from?: readonly [number, number];
    /** The piece itself, when it stands in the design already. */
    id?: string;
  },
): [number, number] {
  const helm = helmOf(doc, catalog);
  const chair = what === PILOT_CHAIR;
  const paired = id !== undefined && partnerOf(doc, id, catalog) !== null;
  if (chair && helm && !paired) return chairSpot(helm, catalog);
  if (chair ? paired : !isFurniture(what)) {
    const [x0, y0, x1, y1] = chair
      ? [0, 0, 1, 1]
      : placeMount(
          {
            id: "",
            component: what,
            attach: "interior",
            at: [0, 0],
            normal: turn,
          },
          catalog.get(what),
          [],
        ).rect;
    return [x1 - x0, y1 - y0].map((size, i) => {
      const rest = from ? from[i] - round(from[i], grid.parts) : 0;
      return round(near[i] - size / 2 - rest, grid.parts) + rest;
    }) as [number, number];
  }
  const size = fixtureSize({
    design: what as PrefabFixtureDesign,
    facing: turn,
  });
  const at = size.map((s, i) => near[i] - s / 2) as [number, number];
  const room = doc.rooms.find(
    ({ deck, rect: [x0, y0, x1, y1] }) =>
      deck === 0 &&
      near[0] >= x0 &&
      near[0] < x1 &&
      near[1] >= y0 &&
      near[1] < y1,
  );
  if (!room) return at.map((n) => round(n, grid.furniture)) as typeof at;
  // Away from the wall by the least that is free, on the lines furniture stands on.
  const up = (n: number) =>
    Math.ceil(n / grid.furniture - 1e-6) * grid.furniture;
  const down = (n: number) =>
    Math.floor(n / grid.furniture + 1e-6) * grid.furniture;
  const others = (doc.fixtures ?? [])
    .filter((f) => f.id !== id)
    .map(fixtureRect);
  return at.map((n, i) => {
    const lo = up(room.rect[i] + FIXTURE_WALL_GAP_M);
    const hi = down(room.rect[i + 2] - FIXTURE_WALL_GAP_M - size[i]);
    const pulls = [
      lo,
      hi,
      ...others
        .filter(
          (q) => at[1 - i] < q[3 - i] && q[1 - i] < at[1 - i] + size[1 - i],
        )
        .flatMap((q) => [up(q[i + 2]), down(q[i] - size[i])]),
    ].filter((to) => to >= lo - EPS && to <= hi + EPS);
    const pull = pulls.sort((a, b) => Math.abs(a - n) - Math.abs(b - n))[0];
    const free = round(n, 0.5);
    const to =
      pull !== undefined &&
      Math.abs(pull - n) <= Math.abs(free - n) + WALL_PULL_M
        ? pull
        : free;
    return round(Math.max(lo, Math.min(hi, to)), grid.furniture);
  }) as [number, number];
}

// ---------------------------------------------------------------- reading commands
function fields(value: unknown, need: string[], may: string[] = []) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Refused("command", "This is not a command");
  const o = value as Record<string, unknown>;
  for (const key of Object.keys(o))
    if (!need.includes(key) && !may.includes(key))
      throw new Refused("command", `A command has no "${key}"`);
  for (const key of need)
    if (o[key] === undefined)
      throw new Refused("command", `The command needs "${key}"`);
  return o;
}
const text = (v: unknown) => {
  if (typeof v !== "string" || !v || v.length > 96)
    throw new Refused("command", "A name in the command is not valid");
  return v;
};
const idText = (v: unknown) => {
  if (!ID.test(text(v)))
    throw new Refused("command", "A name in the command is not valid");
  return v as string;
};
const spot = (v: unknown): [number, number] => {
  if (
    !Array.isArray(v) ||
    v.length !== 2 ||
    !v.every((n) => typeof n === "number" && Number.isFinite(n))
  )
    throw new Refused("command", "A place in the command is not valid");
  return [v[0] + 0, v[1] + 0];
};
const turnOf = (v: unknown): Turn => {
  if (!FACE_NORMALS.includes(v as Turn))
    throw new Refused("command", "A direction in the command is not valid");
  return v as Turn;
};
const roofOf = (v: unknown): RoofMount => {
  const o = fields(v, ["kind", "facing"]);
  if (o.kind !== "fixed" && o.kind !== "turret")
    throw new Refused("command", "A roof mount in the command is not valid");
  return { kind: o.kind, facing: turnOf(o.facing) };
};
const wantedFields = (o: Record<string, unknown>): Wanted => ({
  id: idText(o.id),
  what: text(o.what),
  at: spot(o.at),
  ...(o.turn === undefined ? {} : { turn: turnOf(o.turn) }),
  ...(o.on === undefined ? {} : { on: idText(o.on) }),
});

const storedMount = (v: unknown): NonNullable<StoredPiece["mount"]> => {
  const { order, size, ...roof } = fields(v, [
    ...["kind", "facing", "size", "order"],
  ]);
  if (!Number.isInteger(order) || (order as number) < 0)
    throw new Refused("command", "An order in the command is not valid");
  if (!MOUNT_SIZE_IDS.includes(size as MountSizeId))
    throw new Refused("command", "A roof mount in the command is not valid");
  return {
    ...roofOf(roof),
    ...{ size: size as MountSizeId, order: order as number },
  };
};

const LOOK_NOT_VALID =
  "A name has at most 16 letters and digits, a number at most 10";
function readCommand(value: unknown): VesselCommand {
  const kind = (value as { do?: unknown } | null)?.do;
  switch (kind) {
    case "place": {
      const o = fields(
        value,
        ["do", "id", "what", "at"],
        ["turn", "on", "roof"],
      );
      return {
        do: "place",
        ...wantedFields(o),
        ...(o.roof === undefined ? {} : { roof: roofOf(o.roof) }),
      };
    }
    case "move": {
      const o = fields(value, ["do", "id", "at"], ["turn", "on"]);
      const { what: _, ...rest } = wantedFields({ ...o, what: "-" });
      return { do: "move", ...rest };
    }
    case "turn": {
      const o = fields(value, ["do", "id", "turn"]);
      return { do: "turn", id: idText(o.id), turn: turnOf(o.turn) };
    }
    case "remove":
      return { do: "remove", id: idText(fields(value, ["do", "id"]).id) };
    case "replace": {
      const o = fields(value, ["do", "id", "newId", "what"]);
      return {
        do: "replace",
        id: idText(o.id),
        newId: idText(o.newId),
        what: text(o.what),
      };
    }
    case "restore": {
      const { piece } = fields(value, ["do", "piece"]);
      const o = fields(
        piece,
        ["id", "what", "at", "order"],
        ["turn", "on", "wake", "mount"],
      );
      if (!Number.isInteger(o.order) || (o.order as number) < 0)
        throw new Refused("command", "An order in the command is not valid");
      if (o.wake !== undefined && o.wake !== true)
        throw new Refused("command", "A bunk in the command is not valid");
      return {
        do: "restore",
        piece: {
          ...wantedFields(o),
          order: o.order as number,
          ...(o.wake ? { wake: true as const } : {}),
          ...(o.mount === undefined ? {} : { mount: storedMount(o.mount) }),
        },
      };
    }
    case "hull-add": {
      const o = fields(value, ["do", "cell"], ["shape", "rot", "reflected"]);
      const cell = spot(o.cell);
      if (!Number.isInteger(cell[0]) || !Number.isInteger(cell[1]))
        throw new Refused("command", "A hull tile must stand on whole metres");
      let shape: ShapeTileId | undefined;
      if (o.shape !== undefined) {
        if (
          typeof o.shape !== "string" ||
          !SHAPE_TILE_IDS.includes(o.shape as ShapeTileId)
        )
          throw new Refused("command", "A hull tile shape is not valid");
        shape = o.shape as ShapeTileId;
      }
      let rot: QuarterTurn | undefined;
      if (o.rot !== undefined) {
        if (
          typeof o.rot !== "number" ||
          !Number.isInteger(o.rot) ||
          o.rot < 0 ||
          o.rot > 3
        )
          throw new Refused("command", "A hull tile rotation is not valid");
        rot = o.rot as QuarterTurn;
      }
      let reflected: boolean | undefined;
      if (o.reflected !== undefined) {
        if (typeof o.reflected !== "boolean")
          throw new Refused("command", "A hull tile mirror flag is not valid");
        reflected = o.reflected;
      }
      return {
        do: "hull-add",
        cell,
        ...(shape !== undefined ? { shape } : {}),
        ...(rot !== undefined ? { rot } : {}),
        ...(reflected !== undefined ? { reflected } : {}),
      };
    }
    case "hull-remove": {
      const cell = spot(fields(value, ["do", "cell"]).cell);
      if (!Number.isInteger(cell[0]) || !Number.isInteger(cell[1]))
        throw new Refused("command", "A hull tile must stand on whole metres");
      return { do: "hull-remove", cell };
    }
    case "room-stamp": {
      const o = fields(value, ["do", "id", "stamp", "at"], ["turn", "door"]);
      const at = spot(o.at);
      if (!Number.isInteger(at[0]) || !Number.isInteger(at[1]))
        throw new Refused("command", "A room must stand on whole metres");
      return {
        do: "room-stamp",
        id: idText(o.id),
        stamp: text(o.stamp),
        at,
        ...(o.turn === undefined ? {} : { turn: turnOf(o.turn) }),
        ...(o.door === undefined ? {} : { door: spot(o.door) }),
      };
    }
    case "room-move": {
      const o = fields(value, ["do", "id", "at"], ["turn", "door"]);
      const at = spot(o.at);
      if (!Number.isInteger(at[0]) || !Number.isInteger(at[1]))
        throw new Refused("command", "A room must stand on whole metres");
      return {
        do: "room-move",
        id: idText(o.id),
        at,
        ...(o.turn === undefined ? {} : { turn: turnOf(o.turn) }),
        ...(o.door === undefined ? {} : { door: spot(o.door) }),
      };
    }
    case "room-remove":
      return {
        do: "room-remove",
        id: idText(fields(value, ["do", "id"]).id),
      };
    case "room-restore": {
      const o = fields(
        value,
        ["do", "room", "order", "edges", "pieces"],
        ["removeEdges", "replace", "removeRoom", "openings", "logic"],
      );
      if (!Number.isInteger(o.order) || (o.order as number) < 0)
        throw new Refused("command", "An order in the command is not valid");
      if (!Array.isArray(o.edges) || !Array.isArray(o.pieces))
        throw new Refused("command", "A room restore command is not valid");
      return {
        do: "room-restore",
        room: o.room as PrefabRoom,
        order: o.order as number,
        edges: o.edges as PrefabEdge[],
        pieces: o.pieces as StoredPiece[],
        ...(Array.isArray(o.removeEdges)
          ? { removeEdges: o.removeEdges as string[] }
          : {}),
        ...(o.replace === true ? { replace: true as const } : {}),
        ...(o.removeRoom === undefined
          ? {}
          : { removeRoom: idText(o.removeRoom) }),
        ...(Array.isArray(o.openings)
          ? { openings: o.openings as PrefabMount[] }
          : {}),
        ...(o.logic ? { logic: o.logic as PrefabLogic } : {}),
      };
    }
    case "wall": {
      const o = fields(value, ["do", "a", "b", "to"]);
      if (o.to !== "wall" && o.to !== "door" && o.to !== "open")
        throw new Refused("command", "A wall in the command is not valid");
      return { do: "wall", a: spot(o.a), b: spot(o.b), to: o.to };
    }
    case "room-part": {
      const o = fields(value, ["do", "id", "newId", "a", "b", "door"]);
      return {
        ...{ do: "room-part", id: idText(o.id), newId: idText(o.newId) },
        ...{ a: spot(o.a), b: spot(o.b), door: spot(o.door) },
      };
    }
    case "walls-restore": {
      const o = fields(value, ["do", "remove", "edges"]);
      if (!Array.isArray(o.remove) || !Array.isArray(o.edges))
        throw new Refused("command", "A wall in the command is not valid");
      return {
        do: "walls-restore",
        remove: o.remove.map(idText),
        edges: o.edges as PrefabEdge[],
      };
    }
    case "look": {
      const look = readLook(fields(value, ["do", "look"]).look);
      if (!look) throw new Refused("command", LOOK_NOT_VALID);
      return { do: "look", look };
    }
    case "module": {
      const o = fields(value, ["do", "slot", "to", "id"]),
        slot = FIGHTER_SLOTS.find((s) => s === o.slot);
      if (!slot) throw new Refused("command", "There is no such part");
      return { do: "module", slot, to: text(o.to), id: idText(o.id) };
    }
    case "module-restore": {
      const o = fields(value, ["do", "volumes", "mounts"], ["mountTiles"]);
      return { ...o } as Extract<VesselCommand, { do: "module-restore" }>;
    }
    case "under-floor": {
      const { lines } = fields(value, ["do", "lines"]);
      if (lines !== null && !Array.isArray(lines))
        throw new Refused("command", "A line in the command is not valid");
      // The reader of the design looks at every one of them.
      return { do: "under-floor", lines: lines as PrefabServiceLine[] | null };
    }
    default:
      throw new Refused("command", "There is no such command");
  }
}

/** Reads what a client sends. Throws only here; `editVessel` answers instead. */
export function readVesselCommands(value: unknown): VesselCommand[] {
  if (!Array.isArray(value) || !value.length)
    throw new Refused("command", "There is nothing to do");
  if (value.length > VESSEL_COMMANDS_MAX)
    throw new Refused("command", TOO_MANY);
  return value.map(readCommand);
}

// ---------------------------------------------------------------- commands
interface Working {
  doc: ShipPrefabDocumentV1;
  undo: VesselCommand[];
  changed: Set<string>;
  profile: VesselProfile;
  catalog: Catalog;
}
const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const onLine = (n: number, step: number) => same(n, round(n, step));

function mayChange(w: Working, kind: VesselPieceKind, id: string) {
  if (!w.profile.kinds.includes(kind))
    throw new Refused("profile", "This piece cannot be changed here", id);
}
function mayPlace(w: Working, what: string, id: string) {
  if (what === "cargo.standard.medium")
    throw new Refused(
      "profile",
      "Crates are placed as cargo, not furniture",
      id,
    );
  if (w.profile.allowed && !w.profile.allowed.includes(what))
    throw new Refused(
      "profile",
      `${vesselPieceName(what, w.catalog)} is not available`,
      id,
    );
}
function newId(doc: ShipPrefabDocumentV1, id: string) {
  // A roof mount may have the name of the gun on it, as on the Wren.
  if (
    find(doc, id) ||
    doc.edges.some((e) => e.id === id) ||
    doc.rooms.some((r) => r.id === id)
  )
    throw new Refused("id.taken", `${id} exists already`, id);
}
function existing(w: Working, id: string): Found {
  const found = find(w.doc, id);
  if (!found) throw new Refused("piece.gone", "This piece is not there", id);
  mayChange(w, kindOf(found), id);
  return found;
}
/** Where a piece on a roof mount stands is said by the mount. */
function placed(w: Working, piece: Wanted, from?: Wanted) {
  const made = pieceOf(piece, w.catalog);
  if ("mount" in made && made.mount.tile !== undefined) {
    const tile = w.doc.mountTiles?.find((t) => t.id === made.mount.tile);
    if (!tile)
      throw new Refused(
        "mount.tile-unknown",
        "This mount is not there",
        piece.id,
      );
    made.mount.at = [...tile.at];
    return made;
  }
  const at = "mount" in made ? made.mount.at : made.fixture.at;
  if ("mount" in made && made.mount.attach === "face") {
    const spec = w.catalog.get(made.mount.component);
    if (spec && isSidePart(spec)) {
      const normal = made.mount.normal ?? "port";
      const along = normal === "port" || normal === "starboard" ? 0 : 1;
      const wholeFace =
        onLine(at[along] - spec.cells[0] / 2, 1) && onLine(at[1 - along], 1);
      if (!wholeFace)
        throw new Refused(
          "mount.face-grid",
          `${vesselPieceName(spec.id, w.catalog)} has to stand on whole tiles`,
          piece.id,
        );
      return made;
    }
    if (spec && spec.category === "propulsion") {
      if (!at.every((n) => onLine(n, 0.5)))
        throw new Refused("grid", "This place is between the lines", piece.id);
      return made;
    }
  }
  const step =
    "mount" in made ? w.profile.grid.parts : w.profile.grid.furniture;
  const free = at.every(
    (n, i) => onLine(n, step) || (from && onLine(n - from.at[i], step)),
  );
  if (!free)
    throw new Refused("grid", "This place is between the lines", piece.id);
  return made;
}
/** A copy of the list with `now` in place of the `gone` entries from `order` on. */
const swapped = <T>(
  list: readonly T[],
  order: number,
  gone: number,
  ...now: T[]
) => [...list.slice(0, order), ...now, ...list.slice(order + gone)];
function put(
  doc: ShipPrefabDocumentV1,
  made: Made,
  order: number,
  instead = 0,
) {
  if ("mount" in made)
    return { ...doc, mounts: swapped(doc.mounts, order, instead, made.mount) };
  return {
    ...doc,
    fixtures: swapped(doc.fixtures ?? [], order, instead, made.fixture),
  };
}
const stored = (found: Made): Wanted =>
  "mount" in found
    ? {
        id: found.mount.id,
        what: found.mount.component,
        at: found.mount.at,
        ...(found.mount.attach === "top"
          ? {}
          : { turn: found.mount.normal ?? "fore" }),
        ...(found.mount.tile === undefined ? {} : { on: found.mount.tile }),
      }
    : {
        id: found.fixture.id,
        what: found.fixture.design,
        at: found.fixture.at,
        turn: found.fixture.facing,
      };

/** The mount that a new gun or dish on the roof stands on: the smallest that carries it. */
function roofTile(
  { id, what, at }: Pick<Wanted, "id" | "what" | "at">,
  { kind, facing }: RoofMount,
  catalog: Catalog,
): PrefabMountTile {
  const spec = catalog.get(what);
  if (!spec) throw new Refused("what.unknown", `There is no ${what}`, id);
  if (!mountTileRequired(spec.category) || !spec.attach.includes("top"))
    throw new Refused(
      "mount.tile-category",
      `${vesselPieceName(what, catalog)} ${PLAIN["mount.tile-category"]}`,
      id,
    );
  const size = mountTileSizes(kind).find((s) =>
    mountTileAccepts(kind, s, 1, spec.sizeClass),
  );
  if (!size)
    throw new Refused(
      "tile.item-size",
      `${vesselPieceName(what, catalog)} is too large for a mount that turns`,
      id,
    );
  return { id: `${id}-mount`, kind, size, at: [...at], facing };
}
const withTile = (
  doc: ShipPrefabDocumentV1,
  tile: PrefabMountTile,
  order = doc.mountTiles?.length ?? 0,
): ShipPrefabDocumentV1 => ({
  ...doc,
  mountTiles: swapped(
    doc.mountTiles ?? [],
    Math.min(order, doc.mountTiles?.length ?? 0),
    0,
    tile,
  ),
});
/** What a new gun of this kind stands on and how many tiles that takes. */
export const roofMountCells = (what: string, roof: RoofMount, c: Catalog) =>
  G.mountSizes[roofTile({ id: "-", what, at: [0, 0] }, roof, c).size].cells;

/** Whether a gun or a dish fits on the roof here, new or together with the mount it stands on. */
export function canPlaceOnRoof(
  doc: ShipPrefabDocumentV1,
  piece: Pick<Wanted, "id" | "what" | "at">,
  roof: RoofMount,
  { catalog, profile }: { catalog: Catalog; profile?: VesselProfile },
): VesselProblem[] {
  try {
    const old = doc.mounts.find((m) => m.id === piece.id)?.tile;
    if (old !== undefined) {
      const moved = movedTile(doc, old, piece.at);
      return once(
        issuesOf(
          moved,
          moved.mounts
            .filter((m) => m.tile === old)
            .map((mount) => ({ mount })),
          catalog,
          profile,
        ),
      );
    }
    const tile = roofTile(piece, roof, catalog);
    const { mount } = pieceOf({ ...piece, on: tile.id }, catalog) as {
      mount: PrefabMount;
    };
    const now = withTile(doc, tile);
    return once(
      issuesOf(
        { ...now, mounts: [...now.mounts, mount] },
        [{ mount }],
        catalog,
        profile,
      ),
    );
  } catch (error) {
    return [problemOf(error)];
  }
}
/** The mount goes there with all that stands on it. */
function movedTile(
  doc: ShipPrefabDocumentV1,
  id: string,
  at: readonly [number, number],
): ShipPrefabDocumentV1 {
  return {
    ...doc,
    mountTiles: doc.mountTiles!.map((t) =>
      t.id === id ? { ...t, at: [at[0], at[1]] } : t,
    ),
    mounts: doc.mounts.map((m) =>
      m.tile === id ? { ...m, at: [at[0], at[1]] } : m,
    ),
  };
}

/** The first other bunk with free floor beside it. */
function otherBunk(w: Working, id: string): string {
  const bunks = w.doc.mounts.filter(
    (m) =>
      m.id !== id &&
      m.attach === "interior" &&
      (w.catalog.get(m.component)?.berths ?? 0) > 0,
  );
  const free = bunks.find((m) => {
    const doc = {
      ...w.doc,
      mounts: w.doc.mounts.filter((x) => x.id !== id),
      wakeBeside: m.id,
    };
    return !issuesOf(doc, [{ mount: m }], w.catalog).length;
  });
  if (free) return free.id;
  throw new Refused(
    "wake.bunk",
    bunks.length
      ? "People wake beside this bunk. Clear the floor beside another bunk first"
      : "People wake beside this bunk. Place another bunk first",
    id,
  );
}

function apply(w: Working, c: VesselCommand) {
  const undo = (command: VesselCommand) => w.undo.unshift(command);
  switch (c.do) {
    case "look": {
      const why = lookProblem(w.doc, c.look, w.catalog);
      if (why) throw new Refused("look", why);
      undo({ do: "look", look: shipLookOf(w.doc) });
      w.doc = withLook(w.doc, c.look);
      return;
    }
    case "module": {
      for (const kind of ["part", "roof", "side"] as const)
        mayChange(w, kind, c.id);
      const { volumes, mounts, mountTiles } = w.doc,
        next = withFighterModule(w.doc, c);
      if (typeof next === "string") throw new Refused("module", next);
      const old = new Set(mounts);
      for (const m of next.mounts)
        if (!old.has(m)) {
          if (!find(w.doc, m.id)) {
            newId(w.doc, m.id);
            mayPlace(w, m.component, m.id);
          }
          w.changed.add(m.id);
        }
      for (const m of mounts)
        if (!next.mounts.some(({ id }) => id === m.id)) w.changed.add(m.id);
      // What else stands on the wings has to find room on the new ones.
      if (c.slot === "wings")
        for (const m of mounts)
          if (m.attach !== "interior" && (m.at[1] < 0 || m.at[1] >= 2))
            w.changed.add(m.id);
      undo({
        ...{ do: "module-restore", volumes, mounts },
        ...(mountTiles && { mountTiles }),
      });
      w.doc = next;
      return;
    }
    case "module-restore": {
      for (const m of [...w.doc.mounts, ...c.mounts]) w.changed.add(m.id);
      w.doc = {
        ...{ ...w.doc, volumes: c.volumes, mounts: c.mounts },
        ...(c.mountTiles && { mountTiles: c.mountTiles }),
      };
      return;
    }
    case "place":
    case "restore": {
      let piece: Wanted = c.do === "place" ? c : c.piece;
      newId(w.doc, piece.id);
      mayPlace(w, piece.what, piece.id);
      const roof = c.do === "place" ? c.roof : c.piece.mount;
      if (roof) {
        const tile =
          c.do === "restore" && piece.on !== undefined
            ? {
                ...{ id: piece.on, at: [...piece.at] as [number, number] },
                ...{ kind: roof.kind, facing: roof.facing },
                size: c.piece.mount!.size,
              }
            : roofTile(piece, roof, w.catalog);
        if (w.doc.mountTiles?.some((t) => t.id === tile.id))
          throw new Refused("id.taken", `${tile.id} exists already`, piece.id);
        if (!tile.at.every((n) => onLine(n, w.profile.grid.parts)))
          throw new Refused(
            "grid",
            "This place is between the lines",
            piece.id,
          );
        w.doc = withTile(
          w.doc,
          tile,
          c.do === "restore" ? c.piece.mount!.order : undefined,
        );
        piece = { ...piece, on: tile.id };
      }
      const made = placed(w, piece);
      const kind =
        "fixture" in made ? "furniture" : MOUNT_KIND[made.mount.attach];
      mayChange(w, kind, piece.id);
      const list = "fixture" in made ? (w.doc.fixtures ?? []) : w.doc.mounts;
      w.doc = put(
        w.doc,
        made,
        c.do === "restore" ? Math.min(c.piece.order, list.length) : list.length,
      );
      if (c.do === "restore" && c.piece.wake)
        w.doc = { ...w.doc, wakeBeside: piece.id };
      w.changed.add(piece.id);
      undo({ do: "remove", id: piece.id });
      return;
    }
    case "turn":
    case "move": {
      const found = existing(w, c.id);
      const kind = kindOf(found);
      const spec =
        "mount" in found ? w.catalog.get(found.mount.component) : undefined;
      const faceMovable =
        "mount" in found &&
        found.mount.attach === "face" &&
        !!spec &&
        (isSidePart(spec) || spec.category === "propulsion");
      if ((kind === "side" && !faceMovable) || kind === "door")
        throw new Refused(
          "piece.fixed",
          "This piece belongs to the hull",
          c.id,
        );
      if (faceMovable && c.do === "turn")
        throw new Refused(
          "piece.fixed",
          "This piece faces out from the hull face it stands on",
          c.id,
        );
      const partner = partnerOf(w.doc, c.id, w.catalog);
      // The two turn about the helm, so that it stays on the grid.
      if (c.do === "turn" && partner && "fixture" in found) {
        apply(w, { ...c, id: partner });
        return;
      }
      const was = stored(found);
      if (kind === "roof" && c.turn !== undefined)
        throw new Refused(
          "piece.fixed",
          "This piece looks where its mount looks",
          c.id,
        );
      // The mount goes along, and so do the guns that are linked on it.
      if (c.do === "move" && was.on !== undefined && c.on === undefined) {
        if (!c.at.every((n) => onLine(n, w.profile.grid.parts)))
          throw new Refused("grid", "This place is between the lines", c.id);
        const back = w.doc.mountTiles!.find((t) => t.id === was.on)!.at;
        w.doc = movedTile(w.doc, was.on, c.at);
        for (const m of w.doc.mounts)
          if (m.tile === was.on) w.changed.add(m.id);
        undo({ do: "move", id: c.id, at: [...back] });
        return;
      }
      const made = placed(
        w,
        {
          ...was,
          ...(c.do === "move" ? { at: c.at } : {}),
          ...(c.turn === undefined ? {} : { turn: c.turn }),
          ...(c.do === "move" && c.on !== undefined ? { on: c.on } : {}),
        },
        was,
      );
      if (partner) {
        const other = existing(w, partner);
        const to = follow(w.doc, made, partner, w.catalog);
        w.doc = put(
          w.doc,
          "mount" in to ? placed(w, stored(to), stored(other)) : to,
          other.index,
          1,
        );
        w.changed.add(partner);
      }
      w.doc = put(w.doc, made, found.index, 1);
      w.changed.add(c.id);
      const { what: _, ...back } = was;
      undo({ do: "move", ...back });
      return;
    }
    case "remove": {
      const found = existing(w, c.id);
      const kind = kindOf(found);
      const spec =
        "mount" in found ? w.catalog.get(found.mount.component) : undefined;
      const faceRemovable =
        "mount" in found &&
        found.mount.attach === "face" &&
        !!spec &&
        (isSidePart(spec) || spec.category === "propulsion");
      if ((kind === "side" && !faceRemovable) || kind === "door")
        throw new Refused(
          "piece.fixed",
          "This piece belongs to the hull. It can only be replaced",
          c.id,
        );
      const partner = partnerOf(w.doc, c.id, w.catalog);
      // A chair without a console controls nothing; a console works without its chair.
      if (partner && "mount" in found) apply(w, { do: "remove", id: partner });
      const wake = w.doc.wakeBeside === c.id;
      const beside = wake ? otherBunk(w, c.id) : w.doc.wakeBeside;
      w.doc =
        "mount" in found
          ? { ...w.doc, mounts: swapped(w.doc.mounts, found.index, 1) }
          : { ...w.doc, fixtures: swapped(w.doc.fixtures!, found.index, 1) };
      if (wake) w.doc = { ...w.doc, wakeBeside: beside };
      // An empty mount goes out with the last gun on it.
      const on = "mount" in found ? found.mount.tile : undefined;
      const tileAt =
        on === undefined || w.doc.mounts.some((m) => m.tile === on)
          ? -1
          : w.doc.mountTiles!.findIndex((t) => t.id === on);
      const tile = w.doc.mountTiles?.[tileAt];
      if (tile)
        w.doc = { ...w.doc, mountTiles: swapped(w.doc.mountTiles!, tileAt, 1) };
      w.changed.add(c.id);
      undo({
        do: "restore",
        piece: {
          ...stored(found),
          order: found.index,
          ...(wake ? { wake: true as const } : {}),
          ...(tile
            ? {
                mount: {
                  ...{ kind: tile.kind, facing: tile.facing },
                  ...{ size: tile.size, order: tileAt },
                },
              }
            : {}),
        },
      });
      return;
    }
    case "replace": {
      const found = existing(w, c.id);
      newId(w.doc, c.newId);
      mayPlace(w, c.what, c.newId);
      if ("fixture" in found !== isFurniture(c.what))
        throw new Refused("what.place", "This does not go here", c.id);
      if (
        w.profile.alikeOutside &&
        "mount" in found &&
        found.mount.attach !== "interior"
      ) {
        const old = w.catalog.get(found.mount.component),
          now = w.catalog.get(c.what);
        if (
          old?.category !== now?.category ||
          old?.sizeClass !== now?.sizeClass
        )
          throw new Refused(
            "what.place",
            "Only a part of the same kind and size goes here",
            c.id,
          );
      }
      const was = stored(found);
      const partner = partnerOf(w.doc, c.id, w.catalog);
      w.doc =
        "fixture" in found
          ? put(
              w.doc,
              {
                fixture: {
                  ...found.fixture,
                  id: c.newId,
                  design: c.what as PrefabFixtureDesign,
                },
              },
              found.index,
              1,
            )
          : put(
              w.doc,
              { mount: { ...found.mount, id: c.newId, component: c.what } },
              found.index,
              1,
            );
      if (w.doc.wakeBeside === c.id) w.doc = { ...w.doc, wakeBeside: c.newId };
      if (w.doc.logic?.devices.some((d) => d.door === c.id))
        w.doc = {
          ...w.doc,
          logic: {
            ...w.doc.logic,
            devices: w.doc.logic.devices.map((d) =>
              d.door === c.id ? { ...d, door: c.newId } : d,
            ),
          },
        };
      if (partner && "mount" in found) {
        const chair = existing(w, partner);
        const helm = { mount: w.doc.mounts[found.index] };
        w.doc = put(
          w.doc,
          follow(w.doc, helm, partner, w.catalog),
          chair.index,
          1,
        );
        w.changed.add(partner);
      }
      w.changed.add(c.id).add(c.newId);
      undo({ do: "replace", id: c.newId, newId: c.id, what: was.what });
      return;
    }
    case "hull-add": {
      const [x, y] = c.cell;
      const spec: HullTileSpec = {
        shape: c.shape ?? "square",
        rot: c.rot ?? 0,
        reflected: c.reflected ?? false,
      };
      const why = hullTileReason(
        w.doc,
        "add",
        [x, y],
        w.catalog,
        w.profile,
        spec,
      );
      if (why) throw new Refused(why.code, why.text);
      const { hullIdx, hull } = hullAnalysisOf(w.doc, w.catalog);
      const nextHull = {
        ...hull!,
        tiles: [
          ...hull!.tiles,
          {
            shape: spec.shape,
            x,
            y,
            rot: spec.rot,
            reflected: spec.reflected,
          },
        ],
      };
      w.doc = {
        ...w.doc,
        volumes: swapped(w.doc.volumes, hullIdx, 1, nextHull),
      };
      undo({ do: "hull-remove", cell: [x, y] });
      return;
    }
    case "hull-remove": {
      const [x, y] = c.cell;
      const why = hullTileReason(w.doc, "remove", [x, y], w.catalog, w.profile);
      if (why) throw new Refused(why.code, why.text);
      const { hullIdx, hull, hullTileAt } = hullAnalysisOf(w.doc, w.catalog);
      const tileIdx = hullTileAt.get(`${x},${y}`)!;
      const removed = hull!.tiles[tileIdx]!;
      const nextHull = {
        ...hull!,
        tiles: swapped(hull!.tiles, tileIdx, 1),
      };
      w.doc = {
        ...w.doc,
        volumes: swapped(w.doc.volumes, hullIdx, 1, nextHull),
      };
      undo({
        do: "hull-add",
        cell: [removed.x, removed.y],
        ...(removed.shape !== "square" || removed.rot !== 0 || removed.reflected
          ? {
              shape: removed.shape,
              rot: removed.rot,
              reflected: removed.reflected,
            }
          : {}),
      });
      return;
    }
    case "room-stamp": {
      const stamp = shipRoomStamp(c.stamp);
      if (!stamp)
        throw new Refused("room.unknown", `There is no room ${c.stamp}`, c.id);
      newId(w.doc, c.id);
      const turn = c.turn ?? "fore";
      const res = roomStampCheck(
        w.doc,
        stamp,
        c.at,
        turn,
        w.catalog,
        w.profile,
        c.door,
      );
      if (!res.ok) throw new Refused(res.problem.code, res.problem.text, c.id);
      const built = buildStampedRoom(stamp, c.id, c.at, turn, w.catalog);
      for (const f of built.fixtures) {
        newId(w.doc, f.id);
        mayPlace(w, f.design, f.id);
      }
      for (const m of built.mounts) {
        newId(w.doc, m.id);
        mayPlace(w, m.component, m.id);
      }
      const doorEdge =
        res.door && makeRoomDoorEdge(w.doc, c.id, res.door.a, res.door.b);
      if (doorEdge && res.lock) doorEdge.type = "door.airlock";
      const lock =
        doorEdge && res.lock && lockParts(c.id, doorEdge.id, res.lock);
      w.doc = {
        ...w.doc,
        rooms: [...w.doc.rooms, built.room],
        edges: [
          ...w.doc.edges,
          ...(doorEdge ? [doorEdge] : []),
          ...glassOf(stamp, c.id),
        ],
        mounts: [
          ...w.doc.mounts,
          ...built.mounts,
          ...(lock ? [lock.outer] : []),
        ],
        fixtures: [...(w.doc.fixtures ?? []), ...built.fixtures],
        ...(lock
          ? {
              logic: {
                devices: [...(w.doc.logic?.devices ?? []), ...lock.devices],
                links: [...(w.doc.logic?.links ?? []), ...lock.links],
              },
            }
          : {}),
      };
      for (const f of built.fixtures) w.changed.add(f.id);
      for (const m of built.mounts) w.changed.add(m.id);
      undo({ do: "room-remove", id: c.id });
      return;
    }
    case "room-move": {
      const roomIdx = w.doc.rooms.findIndex(
        (r) => r.id === c.id && (r.deck ?? 0) === 0,
      );
      if (roomIdx < 0)
        throw new Refused("room.gone", "This room is not there", c.id);
      const origRoom = w.doc.rooms[roomIdx]!;
      const turn = c.turn ?? origRoom.stampTurn ?? "fore";
      const res = roomMoveCheck(
        w.doc,
        c.id,
        c.at,
        turn,
        w.catalog,
        w.profile,
        c.door,
      );
      if (!res.ok) throw new Refused(res.problem.code, res.problem.text, c.id);
      const prevTurn = origRoom.stampTurn ?? "fore";
      const q = ((turnQuarterSteps(turn) - turnQuarterSteps(prevTurn) + 4) %
        4) as 0 | 1 | 2 | 3;
      const [ox0, oy0, ox1, oy1] = origRoom.rect;
      const ow = ox1 - ox0;
      const oh = oy1 - oy0;
      const [nx0, ny0] = c.at;
      const [nw, nh] = q % 2 === 1 ? [oh, ow] : [ow, oh];
      const movedRect: Rect = [nx0, ny0, nx0 + nw, ny0 + nh];
      const nextRoom: PrefabRoom = {
        ...origRoom,
        rect: movedRect,
        ...(origRoom.cargoGrid
          ? {
              cargoGrid: translateLocalRect(
                rotateLocalRect(
                  [
                    origRoom.cargoGrid[0] - ox0,
                    origRoom.cargoGrid[1] - oy0,
                    origRoom.cargoGrid[2] - ox0,
                    origRoom.cargoGrid[3] - oy0,
                  ],
                  ow,
                  oh,
                  q,
                ),
                nx0,
                ny0,
              ),
            }
          : {}),
        ...(c.turn !== undefined || origRoom.stampTurn !== undefined
          ? { stampTurn: turn }
          : {}),
      };
      const origPieces: StoredPiece[] = [];
      const nextMounts = w.doc.mounts.map((m, idx) => {
        if (m.attach !== "interior") return m;
        const p = placeMount(m, w.catalog.get(m.component), [], w.doc);
        if (!rectCenterInside(p.rect, origRoom.rect)) return m;
        origPieces.push({
          ...stored({ mount: m }),
          order: idx,
          ...(w.doc.wakeBeside === m.id ? { wake: true as const } : {}),
        });
        const [lx0, ly0] = rotateLocalRect(
          [p.rect[0] - ox0, p.rect[1] - oy0, p.rect[2] - ox0, p.rect[3] - oy0],
          ow,
          oh,
          q,
        );
        w.changed.add(m.id);
        return {
          ...m,
          at: [round(nx0 + lx0, 1e-6), round(ny0 + ly0, 1e-6)] as [
            number,
            number,
          ],
          normal: rotateFaceNormal(m.normal ?? "fore", q),
        };
      });
      const nextFixtures = (w.doc.fixtures ?? []).map((f, idx) => {
        const r = fixtureRect(f);
        if (!rectCenterInside(r, origRoom.rect)) return f;
        origPieces.push({
          ...stored({ fixture: f }),
          order: idx,
        });
        const [lx0, ly0, lx1, ly1] = rotateLocalRect(
          [r[0] - ox0, r[1] - oy0, r[2] - ox0, r[3] - oy0],
          ow,
          oh,
          q,
        );
        const fW = lx1 - lx0;
        const fH = ly1 - ly0;
        const snapAxis = (v: number, span: number, size: number) => {
          const lo = Math.ceil(FIXTURE_WALL_GAP_M * 20 - 1e-6) / 20;
          const hi =
            Math.floor((span - FIXTURE_WALL_GAP_M - size) * 20 + 1e-6) / 20;
          const s = Math.round(v * 20) / 20;
          return round(Math.max(lo, Math.min(hi, s)), 1e-6);
        };
        w.changed.add(f.id);
        return {
          ...f,
          at: [
            round(nx0 + snapAxis(lx0, nw, fW), 1e-6),
            round(ny0 + snapAxis(ly0, nh, fH), 1e-6),
          ] as [number, number],
          facing: rotateFaceNormal(f.facing, q),
        };
      });
      const { kept: keptEdges, removed: removedEdges } = stripRoomEdges(
        w.doc.edges,
        origRoom,
        w.doc.rooms.filter((r) => r.id !== c.id),
      );
      const baseDoc: ShipPrefabDocumentV1 = {
        ...w.doc,
        rooms: swapped(w.doc.rooms, roomIdx, 1, nextRoom),
        edges: keptEdges,
        mounts: nextMounts,
        fixtures: nextFixtures,
      };
      const doorEdge =
        res.door && makeRoomDoorEdge(baseDoc, c.id, res.door.a, res.door.b);
      w.doc = {
        ...baseDoc,
        edges: doorEdge ? [...keptEdges, doorEdge] : keptEdges,
      };
      undo({
        do: "room-restore",
        room: origRoom,
        order: roomIdx,
        edges: removedEdges,
        pieces: origPieces,
        removeEdges: doorEdge ? [doorEdge.id] : [],
        replace: true,
      });
      return;
    }
    case "room-remove": {
      const roomIdx = w.doc.rooms.findIndex(
        (r) => r.id === c.id && (r.deck ?? 0) === 0,
      );
      if (roomIdx < 0)
        throw new Refused("room.gone", "This room is not there", c.id);
      const why = roomRemoveReason(w.doc, c.id, w.catalog, w.profile);
      if (why) throw new Refused(why.code, why.text, c.id);
      const room = w.doc.rooms[roomIdx]!;
      const removedPieces: StoredPiece[] = [];
      const removedMountIds = new Set<string>();
      const keptMounts: PrefabMount[] = [];
      // What an airlock or a bridge brought along has its name (`lockParts`, `glassOf`).
      const own = `${c.id}-`,
        openings: PrefabMount[] = [];
      w.doc.mounts.forEach((m, idx) => {
        if (m.attach === "edge" && m.id.startsWith(own)) {
          openings.push(m);
          return;
        }
        if (m.attach === "interior") {
          const p = placeMount(m, w.catalog.get(m.component), [], w.doc);
          if (rectCenterInside(p.rect, room.rect)) {
            removedMountIds.add(m.id);
            removedPieces.push({
              ...stored({ mount: m }),
              order: idx,
              ...(w.doc.wakeBeside === m.id ? { wake: true as const } : {}),
            });
            w.changed.add(m.id);
            return;
          }
        }
        keptMounts.push(m);
      });
      const keptFixtures: PrefabFixture[] = [];
      (w.doc.fixtures ?? []).forEach((f, idx) => {
        if (rectCenterInside(fixtureRect(f), room.rect)) {
          removedPieces.push({
            ...stored({ fixture: f }),
            order: idx,
          });
          w.changed.add(f.id);
          return;
        }
        keptFixtures.push(f);
      });
      const nextRooms = swapped(w.doc.rooms, roomIdx, 1);
      const { kept: keptEdges, removed: removedEdges } = stripRoomEdges(
        w.doc.edges,
        room,
        nextRooms,
      );
      let wakeBeside = w.doc.wakeBeside;
      if (wakeBeside && removedMountIds.has(wakeBeside)) {
        const replacement = keptMounts.find(
          (m) =>
            m.attach === "interior" &&
            (w.catalog.get(m.component)?.berths ?? 0) > 0,
        );
        if (!replacement)
          throw new Refused(
            "wake.bunk",
            "People wake in this room. Place a bunk in another room first",
            c.id,
          );
        wakeBeside = replacement.id;
      }
      w.doc = {
        ...w.doc,
        rooms: nextRooms,
        edges: keptEdges.filter((e) => !isGlassOf(e, c.id)),
        mounts: keptMounts,
        fixtures: keptFixtures,
        ...(wakeBeside !== undefined ? { wakeBeside } : {}),
      };
      const { logic } = w.doc,
        wired = !!openings.length && logic;
      if (wired) {
        const devices = logic.devices.filter((d) => !d.id.startsWith(own));
        if (devices.length)
          w.doc.logic = {
            devices,
            links: logic.links.filter((l) => !l.id.startsWith(own)),
          };
        else delete w.doc.logic;
      }
      undo({
        do: "room-restore",
        room,
        order: roomIdx,
        edges: [
          ...removedEdges,
          ...keptEdges.filter((e) => isGlassOf(e, c.id)),
        ],
        pieces: removedPieces,
        ...(openings.length ? { openings } : {}),
        ...(wired ? { logic } : {}),
      });
      return;
    }
    case "wall": {
      const found = wallChange(w.doc, roomAnalysisOf(w.doc, w.catalog), c);
      if ("problem" in found) throw refusedWall(w, found.problem);
      const gone = new Set(found.remove);
      const next = {
        ...w.doc,
        edges: [...w.doc.edges.filter((e) => !gone.has(e)), ...found.add],
      };
      settleWalls(w, next);
      undo({
        do: "walls-restore",
        remove: found.add.map(({ id }) => id),
        edges: [...found.remove],
      });
      return;
    }
    case "room-part": {
      newId(w.doc, c.newId);
      const found = partRoom(
        w.doc,
        roomAnalysisOf(w.doc, w.catalog),
        ...([c.id, c.newId, c] as const),
        benchOf(w.doc, w.catalog).interior.doors,
      );
      if ("problem" in found) throw refusedWall(w, found.problem);
      const { rooms, door, old, order } = found;
      settleWalls(w, { ...w.doc, rooms, edges: [...w.doc.edges, door] });
      undo({
        ...{ do: "room-restore", room: old, order, edges: [], pieces: [] },
        ...{ removeEdges: [door.id], replace: true, removeRoom: c.newId },
      });
      return;
    }
    case "under-floor": {
      const { serviceLines } = w.doc;
      try {
        w.doc = withDesignLines(w.doc, c.lines);
      } catch (error) {
        throw new Refused("lines", (error as Error).message);
      }
      undo({ do: "under-floor", lines: serviceLines ?? null });
      return;
    }
    case "walls-restore": {
      const gone = new Set(c.remove);
      w.doc = {
        ...w.doc,
        edges: [...w.doc.edges.filter((e) => !gone.has(e.id)), ...c.edges],
      };
      return;
    }
    case "room-restore": {
      const rooms = c.replace
        ? w.doc.rooms
            .filter((r) => r.id !== c.removeRoom)
            .map((r) => (r.id === c.room.id ? c.room : r))
        : swapped(
            w.doc.rooms,
            Math.min(c.order, w.doc.rooms.length),
            0,
            c.room,
          );
      const dropIds = new Set(c.removeEdges ?? []);
      const edges = [
        ...w.doc.edges.filter((e) => !dropIds.has(e.id)),
        ...c.edges,
      ];
      let mounts = [...w.doc.mounts];
      let fixtures = [...(w.doc.fixtures ?? [])];
      let wakeBeside = w.doc.wakeBeside;
      if (c.replace) {
        const byId = new Map(c.pieces.map((p) => [p.id, p]));
        mounts = mounts.map((m) => {
          const orig = byId.get(m.id);
          if (!orig) return m;
          const made = pieceOf(orig, w.catalog);
          w.changed.add(m.id);
          return "mount" in made ? made.mount : m;
        });
        fixtures = fixtures.map((f) => {
          const orig = byId.get(f.id);
          if (!orig) return f;
          const made = pieceOf(orig, w.catalog);
          w.changed.add(f.id);
          return "fixture" in made ? made.fixture : f;
        });
      } else {
        const mountRestores = c.pieces
          .filter((p) => !isFurniture(p.what))
          .sort((a, b) => a.order - b.order);
        const fixtureRestores = c.pieces
          .filter((p) => isFurniture(p.what))
          .sort((a, b) => a.order - b.order);
        for (const p of mountRestores) {
          const made = pieceOf(p, w.catalog);
          if ("mount" in made) {
            mounts = swapped(
              mounts,
              Math.min(p.order, mounts.length),
              0,
              made.mount,
            );
            if (p.wake) wakeBeside = p.id;
            w.changed.add(p.id);
          }
        }
        for (const p of fixtureRestores) {
          const made = pieceOf(p, w.catalog);
          if ("fixture" in made) {
            fixtures = swapped(
              fixtures,
              Math.min(p.order, fixtures.length),
              0,
              made.fixture,
            );
            w.changed.add(p.id);
          }
        }
      }
      w.doc = {
        ...w.doc,
        rooms,
        edges,
        mounts: [...mounts, ...(c.openings ?? [])],
        ...(c.logic ? { logic: c.logic } : {}),
        fixtures,
        ...(wakeBeside !== undefined ? { wakeBeside } : {}),
      };
      return;
    }
  }
}

function refusedWall({ doc, catalog }: Working, problem: WallProblem) {
  const { code, text, piece } = problem,
    name = vesselPieces(doc, catalog).find(({ id }) => id === piece)?.name;
  return new Refused(
    code,
    name ? text.replace(/^Something/, name) : text,
    piece,
  );
}
/** Walls stand differently now: everybody still gets everywhere, and no built-in furniture jumps. */
function settleWalls(w: Working, next: ShipPrefabDocumentV1) {
  const { doc, catalog } = w,
    wrong =
      shutIn(
        ...([doc, roomAnalysisOf(doc, catalog)] as const),
        ...([next, roomAnalysisOf(next, catalog)] as const),
      ) ??
      furnitureJumps(
        ...([doc, next].map((d) => benchOf(d, catalog).interior) as [
          ReturnType<typeof benchOf>["interior"],
          ReturnType<typeof benchOf>["interior"],
        ]),
        (id) => doc.rooms.find((r) => r.id === id)?.label ?? "this room",
      );
  if (wrong) throw refusedWall(w, wrong);
  w.doc = next;
}

const problemOf = (error: unknown): VesselProblem => {
  if (error instanceof Refused)
    return {
      code: error.code,
      text: error.message,
      ...(error.piece === undefined ? {} : { piece: error.piece }),
    };
  throw error;
};
const known = new WeakMap<
  ShipPrefabDocumentV1,
  { catalog: Catalog; issues: PrefabIssue[] }
>();
function check(doc: ShipPrefabDocumentV1, catalog: Catalog): PrefabIssue[] {
  const was = known.get(doc);
  if (was?.catalog === catalog) return was.issues;
  const { run } = benchOf(doc, catalog);
  const issues = run(() => validateShipPrefabDraft(doc, catalog));
  known.set(doc, { catalog, issues });
  return issues;
}

/**
 * All the commands of one step, or none. A step is refused when it makes the design worse at the
 * pieces it touches; an old fault elsewhere, or something the design still lacks, is only told.
 * The answer is plain data and nothing is thrown for a refusal. `doc` must not change afterwards.
 */
export function editVessel(
  doc: ShipPrefabDocumentV1,
  commands: readonly VesselCommand[],
  { catalog, profile }: { catalog: Catalog; profile: VesselProfile },
): VesselEdit {
  const w: Working = { doc, undo: [], changed: new Set(), profile, catalog };
  try {
    if (doc.authoredGameplay)
      throw new Refused("ship.fixed", "The inside of this ship is fixed");
    for (const command of readVesselCommands(commands)) apply(w, command);
    if (w.undo.length > VESSEL_COMMANDS_MAX)
      throw new Refused("command", TOO_MANY);
    try {
      readShipPrefab(w.doc);
    } catch (error) {
      throw new Refused("design", (error as Error).message);
    }
  } catch (error) {
    return { ok: false, problems: [problemOf(error)] };
  }
  const old = new Set<string>();
  for (const id of w.changed) {
    const was = find(doc, id);
    if (was)
      for (const p of issuesOf(doc, [was], catalog, profile))
        old.add(`${p.code} ${p.text}`);
  }
  const worse = [...w.changed].flatMap((id) => {
    const now = find(w.doc, id);
    return now
      ? issuesOf(w.doc, [now], catalog, profile).filter(
          (p) => !old.has(`${p.code} ${p.text}`),
        )
      : [];
  });
  const key = (i: PrefabIssue) => `${i.code} ${i.message}`;
  const before = new Set(check(doc, catalog).map(key));
  const now = check(w.doc, catalog);
  if (!worse.length)
    for (const i of now)
      if (
        i.severity === "error" &&
        !before.has(key(i)) &&
        !(profile.unbuilt ? UNBUILT_MAY_LACK : MAY_LACK).has(i.code)
      )
        worse.push({
          code: i.code,
          text: i.message,
          ...("id" in i.ref ? { piece: i.ref.id } : {}),
        });
  if (worse.length) return { ok: false, problems: once(worse) };
  return {
    ok: true,
    document: w.doc,
    undo: w.undo,
    changed: [...w.changed],
    problems: now.map((i) => ({
      code: i.code,
      text: i.message,
      ...("id" in i.ref ? { piece: i.ref.id } : {}),
    })),
  };
}

// ---------------------------------------------------------------- side guns (#1055)

export interface SideGunSlot {
  readonly at: [number, number];
  readonly turn: "port" | "starboard";
  readonly rect: Rect;
  readonly z: readonly [number, number];
}

export interface SideGunArcClearance {
  readonly at: readonly [number, number];
  readonly z: number;
  readonly radiusM: number;
  readonly boresightRad: number;
  readonly arcDeg: number;
  readonly freePercent: number;
  readonly rays: readonly {
    readonly angleRad: number;
    readonly blockedAtM: number | null;
  }[];
}

/** Candidate whole-tile spots along every straight port and starboard hull face. */
function sideGunCandidates(
  doc: ShipPrefabDocumentV1,
  what: string,
  catalog: Catalog,
): { at: [number, number]; turn: "port" | "starboard" }[] {
  const spec = catalog.get(what);
  if (!spec || !isSidePart(spec)) return [];
  const span = spec.cells[0];
  const { geoms } = benchOf(doc, catalog);
  const seen = new Set<string>();
  const out: { at: [number, number]; turn: "port" | "starboard" }[] = [];
  for (const g of geoms) {
    const outer = g.outline?.outer;
    if (!outer || outer.length < 3) continue;
    for (let i = 0; i < outer.length; i++) {
      const a = outer[i]!,
        b = outer[(i + 1) % outer.length]!;
      if (Math.abs(a[1] - b[1]) > 1e-6) continue;
      const y = round(a[1], 1);
      if (Math.abs(y - a[1]) > 1e-6) continue;
      const xMin = Math.min(a[0], b[0]),
        xMax = Math.max(a[0], b[0]);
      if (xMax - xMin + 1e-6 < span) continue;
      const midX = (xMin + xMax) / 2;
      const portIn = insideOutline(g.outline!, midX, y + 0.1);
      const stbdIn = insideOutline(g.outline!, midX, y - 0.1);
      const turn: "port" | "starboard" | undefined =
        stbdIn && !portIn
          ? "port"
          : portIn && !stbdIn
            ? "starboard"
            : undefined;
      if (!turn) continue;
      const lo = Math.ceil(xMin - 1e-6),
        hi = Math.floor(xMax + 1e-6) - span;
      for (let x = lo; x <= hi; x++) {
        const at: [number, number] = [x + span / 2, y];
        const key = `${turn}:${at[0]}:${at[1]}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ at, turn });
      }
    }
  }
  return out;
}

const sideGunSlotCache = new WeakMap<
  ShipPrefabDocumentV1,
  Map<string, readonly SideGunSlot[]>
>();

/** Fast check whether at least one valid free side-gun slot exists (stops at first hit). */
export function hasSideGunSlot(
  doc: ShipPrefabDocumentV1,
  what: string,
  {
    catalog,
    profile,
    ignoreId,
  }: { catalog: Catalog; profile?: VesselProfile; ignoreId?: string },
): boolean {
  const spec = catalog.get(what);
  if (!spec || !isSidePart(spec)) return false;
  const cacheKey = `${catalog.revision}|${profile?.withinPlan ? 1 : 0}|${what}|${ignoreId ?? ""}`;
  const hit = sideGunSlotCache.get(doc)?.get(cacheKey);
  if (hit) return hit.length > 0;
  const probeId = ignoreId ?? "__side-gun-probe";
  for (const { at, turn } of sideGunCandidates(doc, what, catalog)) {
    if (
      canPlace(doc, { id: probeId, what, at, turn }, { catalog, profile })
        .length === 0
    )
      return true;
  }
  return false;
}

/** All valid free places for a side gun on the ship's port and starboard hull faces (#1055). */
export function sideGunSlots(
  doc: ShipPrefabDocumentV1,
  what: string,
  {
    catalog,
    profile,
    ignoreId,
  }: { catalog: Catalog; profile?: VesselProfile; ignoreId?: string },
): SideGunSlot[] {
  const spec = catalog.get(what);
  if (!spec || !isSidePart(spec)) return [];
  const cacheKey = `${catalog.revision}|${profile?.withinPlan ? 1 : 0}|${what}|${ignoreId ?? ""}`;
  let byDoc = sideGunSlotCache.get(doc);
  if (!byDoc) {
    byDoc = new Map();
    sideGunSlotCache.set(doc, byDoc);
  }
  const hit = byDoc.get(cacheKey);
  if (hit) return [...hit];
  const { geoms } = benchOf(doc, catalog);
  const probeId = ignoreId ?? "__side-gun-probe";
  const out: SideGunSlot[] = [];
  for (const { at, turn } of sideGunCandidates(doc, what, catalog)) {
    const problems = canPlace(
      doc,
      { id: probeId, what, at, turn },
      { catalog, profile },
    );
    if (problems.length) continue;
    const placedMount = placeMount(
      { id: probeId, component: what, attach: "face", at, normal: turn },
      spec,
      geoms,
      doc,
    );
    out.push({
      at,
      turn,
      rect: placedMount.rect,
      z: [placedMount.z[0] / 16, placedMount.z[1] / 16],
    });
  }
  byDoc.set(cacheKey, out);
  return [...out];
}

/** Snaps a pointer position to the nearest straight port/starboard hull face spot for a side gun (#1055). */
export function snapSideGun(
  doc: ShipPrefabDocumentV1,
  what: string,
  near: readonly [number, number],
  { catalog }: { catalog: Catalog },
): { at: [number, number]; turn: "port" | "starboard" } {
  const spec = catalog.get(what);
  const candidates = sideGunCandidates(doc, what, catalog);
  if (candidates.length) {
    let best = candidates[0]!;
    let bestD2 = Infinity;
    for (const c of candidates) {
      const dx = c.at[0] - near[0],
        dy = c.at[1] - near[1];
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = c;
      }
    }
    return best;
  }
  const span = spec?.cells[0] ?? 1;
  const [, y0, , y1] = prefabBounds(benchOf(doc, catalog).geoms);
  const turn = near[1] >= (y0 + y1) / 2 ? "port" : "starboard";
  return {
    at: [Math.floor(near[0] - span / 2 + 0.5) + span / 2, round(near[1], 1)],
    turn,
  };
}

/**
 * Samples the firing arc of a side gun against the ship's volumes and other outside mounts (#1055).
 * Parts of the ship inside the arc block shots there without forbidding placement; returns free %.
 */
export function sideGunArcClearance(
  doc: ShipPrefabDocumentV1,
  mount: PrefabMount,
  catalog: Catalog,
  sampleCount = 31,
): SideGunArcClearance | undefined {
  const spec = catalog.get(mount.component);
  if (!spec || !isSideGun(spec)) return undefined;
  const { geoms } = benchOf(doc, catalog);
  const arc = sideGunArc(
    doc.mountTiles ? doc : { ...doc, mountTiles: [] },
    mount,
    spec,
    geoms,
  );
  if (!arc || arc.arcDeg <= 0) return undefined;
  const [bx0, by0, bx1, by1] = prefabBounds(geoms);
  const shipSpan = Math.hypot(bx1 - bx0, by1 - by0);
  const maxDist = Math.max(8, shipSpan + 2);
  const radiusM = Math.max(4.5, Math.min(9, shipSpan * 0.45));
  const gunZ = placeMount(mount, spec, geoms, doc).z;
  const otherMounts = doc.mounts
    .filter((m) => m.id !== mount.id && m.attach !== "interior")
    .map((m) => {
      const p = placeMount(m, catalog.get(m.component), geoms, doc);
      return { rect: p.rect, z: p.z };
    });

  const halfRad = (arc.arcDeg * Math.PI) / 360;
  const count = Math.max(3, sampleCount);
  const rays: { angleRad: number; blockedAtM: number | null }[] = [];
  let freeCount = 0;
  const activeVols = geoms
    .filter((g) => g.outline && g.z[0] < gunZ[1] && gunZ[0] < g.z[1])
    .map((g) => ({ outline: g.outline!, bounds: g.bounds }));
  const activeMounts = otherMounts.filter(
    (o) => o.z[0] < gunZ[1] && gunZ[0] < o.z[1],
  );

  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0 : (i / (count - 1)) * 2 - 1;
    const angleRad = arc.boresightRad + t * halfRad;
    const dx = Math.cos(angleRad),
      dy = Math.sin(angleRad);
    let blockedAtM: number | null = null;
    for (let dist = 0.35; dist <= maxDist; dist += 0.25) {
      const px = arc.at[0] + dx * dist,
        py = arc.at[1] + dy * dist;
      // Once the ray leaves the ship's bounding box moving outward, it can never hit the ship again.
      if (
        (px < bx0 - 2 && dx <= 0) ||
        (px > bx1 + 2 && dx >= 0) ||
        (py < by0 - 2 && dy <= 0) ||
        (py > by1 + 2 && dy >= 0)
      )
        break;
      const hitVol = activeVols.some(
        (g) =>
          px >= g.bounds[0] &&
          px <= g.bounds[2] &&
          py >= g.bounds[1] &&
          py <= g.bounds[3] &&
          insideOutline(g.outline, px, py),
      );
      const hitMount =
        !hitVol &&
        activeMounts.some(
          (o) =>
            px >= o.rect[0] &&
            px <= o.rect[2] &&
            py >= o.rect[1] &&
            py <= o.rect[3],
        );
      if (hitVol || hitMount) {
        blockedAtM = dist;
        break;
      }
    }
    if (blockedAtM === null) freeCount++;
    rays.push({ angleRad, blockedAtM });
  }

  return {
    at: arc.at,
    z: arc.heightM ?? (gunZ[0] + gunZ[1]) / 32,
    radiusM,
    boresightRad: arc.boresightRad,
    arcDeg: arc.arcDeg,
    freePercent: Math.round((freeCount / count) * 100),
    rays,
  };
}

// ---------------------------------------------------------------- exterior hull & sockets (#940)

/** All player-buildable deck-0 hull tile shapes. */
export const PLAYER_HULL_SHAPES: readonly ShapeTileId[] = [
  "square",
  "slope1",
  "slope2",
  "slope3",
  "slope4",
  "arc1",
  "arc2",
  "arc3",
  "arc4",
  "arc2c",
  "arc3c",
  "arc4c",
];

export interface HullTileSpec {
  readonly shape: ShapeTileId;
  readonly rot: QuarterTurn;
  readonly reflected: boolean;
}

const SYMMETRIC_ORIENTATIONS: readonly {
  readonly rot: QuarterTurn;
  readonly reflected: boolean;
}[] = [
  { rot: 0, reflected: false },
  { rot: 1, reflected: false },
  { rot: 2, reflected: false },
  { rot: 3, reflected: false },
];

const ASYMMETRIC_ORIENTATIONS: readonly {
  readonly rot: QuarterTurn;
  readonly reflected: boolean;
}[] = [
  { rot: 0, reflected: false },
  { rot: 0, reflected: true },
  { rot: 1, reflected: false },
  { rot: 1, reflected: true },
  { rot: 2, reflected: false },
  { rot: 2, reflected: true },
  { rot: 3, reflected: false },
  { rot: 3, reflected: true },
];

const SQUARE_ORIENTATIONS: readonly {
  readonly rot: QuarterTurn;
  readonly reflected: boolean;
}[] = [{ rot: 0, reflected: false }];

/** All distinct orientations reachable with R for a hull tile shape (#940). */
export function hullTileOrientations(
  shape: ShapeTileId,
): readonly { readonly rot: QuarterTurn; readonly reflected: boolean }[] {
  if (shape === "square") return SQUARE_ORIENTATIONS;
  const spec = G.shapeTiles[shape];
  if (spec && spec.size[0] !== spec.size[1]) return ASYMMETRIC_ORIENTATIONS;
  return SYMMETRIC_ORIENTATIONS;
}

const shapeAreaCache = new Map<ShapeTileId, number>();

/** Footprint area in m² of a hull tile shape. */
export function hullTileArea(shape: ShapeTileId): number {
  let a = shapeAreaCache.get(shape);
  if (a === undefined) {
    a = Math.abs(
      signedArea(
        placedTilePolygon({ x: 0, y: 0, shape, rot: 0, reflected: false }),
      ),
    );
    shapeAreaCache.set(shape, a);
  }
  return a;
}

interface HullAnalysis {
  readonly hullIdx: number;
  readonly hull: ShipPrefabDocumentV1["volumes"][number] | undefined;
  readonly hullGeom: VolumeGeometry | undefined;
  /** Map of every occupied cell "x,y" on deck-0 hull -> index in `hull.tiles`. */
  readonly hullTileAt: ReadonlyMap<string, number>;
  /** Exact 1x1 square cells on deck-0 hull. */
  readonly squareCells: ReadonlySet<string>;
  /** Cells occupied by any non-hull volume (wings, plates, pods). */
  readonly otherVolumeCells: ReadonlySet<string>;
  /** Canopy endpoint vertices on deck-0 outline that must stay intact. */
  readonly canopyEndpoints: readonly (readonly [number, number])[];
  /** Single-pass Tarjan articulation points on the 4-connected hull tile graph. */
  readonly articulationPoints: ReadonlySet<string>;
  /** Exterior air cells reachable from outside the hull bounding box. */
  readonly outsideAir: ReadonlySet<string>;
  /** Plain-words blockers preventing a hull tile from being removed (rooms, mounts, walls, plates). */
  readonly removeBlockers: ReadonlyMap<string, VesselProblem>;
  /** Plain-words blockers preventing a hull tile from being added (mounts, doors, exhaust). */
  readonly addBlockers: ReadonlyMap<string, VesselProblem>;
}

const hullAnalyses = new WeakMap<
  ShipPrefabDocumentV1,
  { catalog: Catalog; analysis: HullAnalysis }
>();

const DIRS4: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
const RING8: readonly (readonly [number, number])[] = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
];

const OUTWARD_FACE: Record<Turn, readonly [number, number]> = {
  fore: [1, 0],
  aft: [-1, 0],
  port: [0, 1],
  starboard: [0, -1],
};

function hullRunsInRing8(
  hullCells: ReadonlyMap<string, number>,
  x: number,
  y: number,
): number {
  let runs = 0;
  for (let i = 0; i < 8; i++) {
    const [dx0, dy0] = RING8[i]!;
    const [dx1, dy1] = RING8[(i + 1) % 8]!;
    const a = hullCells.has(`${x + dx0},${y + dy0}`);
    const b = hullCells.has(`${x + dx1},${y + dy1}`);
    if (a && !b) runs++;
  }
  return runs;
}

/** Single-pass iterative Tarjan's algorithm for articulation points of a 4-connected tile grid. */
function computeArticulationPoints(
  cells: ReadonlyMap<string, number>,
  coords: readonly (readonly [number, number])[],
): Set<string> {
  const art = new Set<string>();
  if (coords.length <= 2) return art;
  const disc = new Map<string, number>();
  const low = new Map<string, number>();
  const parent = new Map<string, string | null>();
  let timer = 0;

  for (const [sx, sy] of coords) {
    const startKey = `${sx},${sy}`;
    if (disc.has(startKey)) continue;
    disc.set(startKey, ++timer);
    low.set(startKey, timer);
    parent.set(startKey, null);
    let rootChildren = 0;
    const stack: { key: string; x: number; y: number; dir: number }[] = [
      { key: startKey, x: sx, y: sy, dir: 0 },
    ];
    while (stack.length) {
      const top = stack[stack.length - 1]!;
      if (top.dir < 4) {
        const [dx, dy] = DIRS4[top.dir++]!;
        const nx = top.x + dx;
        const ny = top.y + dy;
        const nKey = `${nx},${ny}`;
        if (!cells.has(nKey)) continue;
        if (!disc.has(nKey)) {
          parent.set(nKey, top.key);
          if (top.key === startKey) rootChildren++;
          disc.set(nKey, ++timer);
          low.set(nKey, timer);
          stack.push({ key: nKey, x: nx, y: ny, dir: 0 });
        } else if (nKey !== parent.get(top.key)) {
          const d = disc.get(nKey)!;
          if (d < low.get(top.key)!) low.set(top.key, d);
        }
      } else {
        stack.pop();
        const pKey = parent.get(top.key);
        if (pKey !== null && pKey !== undefined) {
          const childLow = low.get(top.key)!;
          if (childLow < low.get(pKey)!) low.set(pKey, childLow);
          if (pKey !== startKey && childLow >= disc.get(pKey)!) art.add(pKey);
        }
      }
    }
    if (rootChildren > 1) art.add(startKey);
  }
  return art;
}

function hullAnalysisOf(
  doc: ShipPrefabDocumentV1,
  catalog: Catalog,
): HullAnalysis {
  const cached = hullAnalyses.get(doc);
  if (cached?.catalog === catalog) return cached.analysis;

  const { geoms } = benchOf(doc, catalog);
  const hullIdx = doc.volumes.findIndex(
    (v) => v.kind === "hull" && v.deck === 0,
  );
  const hull = hullIdx >= 0 ? doc.volumes[hullIdx] : undefined;
  const hullGeom = hullIdx >= 0 ? geoms[hullIdx] : undefined;
  const hullTileAt = new Map<string, number>();
  const squareCells = new Set<string>();
  const hullCoords: [number, number][] = [];
  const otherVolumeCells = new Set<string>();
  const removeBlockers = new Map<string, VesselProblem>();
  const addBlockers = new Map<string, VesselProblem>();

  const blockRemove = (x: number, y: number, code: string, text: string) => {
    const k = `${x},${y}`;
    if (hullTileAt.has(k) && !removeBlockers.has(k))
      removeBlockers.set(k, { code, text });
  };
  const blockAdd = (x: number, y: number, code: string, text: string) => {
    const k = `${x},${y}`;
    if (!hullTileAt.has(k) && !addBlockers.has(k))
      addBlockers.set(k, { code, text });
  };

  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  if (hull) {
    for (let i = 0; i < hull.tiles.length; i++) {
      const t = hull.tiles[i]!;
      const [w, h] = placedTileSize(t);
      for (let dx = 0; dx < w; dx++) {
        for (let dy = 0; dy < h; dy++) {
          const cx = t.x + dx;
          const cy = t.y + dy;
          const k = `${cx},${cy}`;
          hullTileAt.set(k, i);
          hullCoords.push([cx, cy]);
          if (t.shape === "square" && w === 1 && h === 1) squareCells.add(k);
          if (cx < minX) minX = cx;
          if (cy < minY) minY = cy;
          if (cx > maxX) maxX = cx;
          if (cy > maxY) maxY = cy;
        }
      }
    }
  }

  for (let vIdx = 0; vIdx < doc.volumes.length; vIdx++) {
    if (vIdx === hullIdx) continue;
    const v = doc.volumes[vIdx]!;
    const touchingTiles = new Set<number>();
    for (const t of v.tiles) {
      const [w, h] = placedTileSize(t);
      for (let dx = 0; dx < w; dx++) {
        for (let dy = 0; dy < h; dy++) {
          const cx = t.x + dx;
          const cy = t.y + dy;
          otherVolumeCells.add(`${cx},${cy}`);
          for (const [ox, oy] of DIRS4) {
            const tileIdx = hullTileAt.get(`${cx + ox},${cy + oy}`);
            if (tileIdx !== undefined) touchingTiles.add(tileIdx);
          }
        }
      }
    }
    // Any hull tile that is the sole attachment for a wing/plate must stay.
    if (touchingTiles.size === 1 && hull) {
      const [onlyIdx] = touchingTiles;
      const onlyTile = hull.tiles[onlyIdx!]!;
      const [tw, th] = placedTileSize(onlyTile);
      for (let dx = 0; dx < tw; dx++)
        for (let dy = 0; dy < th; dy++)
          blockRemove(
            onlyTile.x + dx,
            onlyTile.y + dy,
            "hull.plate",
            "A wing or hull plate attaches to this tile",
          );
    }
  }

  // 1. Rooms block removal of every underlying deck-0 hull tile.
  for (const r of doc.rooms) {
    if ((r.deck ?? 0) !== 0) continue;
    for (let x = Math.floor(r.rect[0]); x < Math.ceil(r.rect[2]); x++)
      for (let y = Math.floor(r.rect[1]); y < Math.ceil(r.rect[3]); y++)
        blockRemove(x, y, "hull.room", "A room stands on this tile");
  }

  // 2. Exterior edges (doors, airlocks, canopies) block removing their wall tile or covering their opening.
  const canopyEndpoints: [number, number][] = [];
  for (const e of doc.edges) {
    if ((e.deck ?? 0) !== 0) continue;
    const isCanopy = e.type === "canopy";
    const removeMsg = isCanopy
      ? "A bridge window stands on this hull wall"
      : "A door or airlock stands on this hull wall";
    const addMsg = isCanopy
      ? "A bridge window opens onto this tile"
      : "A door or airlock opens onto this tile";
    const { a, b } = e;
    if (isCanopy) {
      canopyEndpoints.push([a[0], a[1]], [b[0], b[1]]);
      continue;
    }
    if (Math.abs(a[1] - b[1]) <= 1e-6) {
      const y = Math.round(a[1]);
      const x0 = Math.floor(Math.min(a[0], b[0]) + 1e-6);
      const x1 = Math.ceil(Math.max(a[0], b[0]) - 1e-6);
      for (let x = x0; x < x1; x++) {
        blockRemove(x, y, "hull.wall", removeMsg);
        blockRemove(x, y - 1, "hull.wall", removeMsg);
        blockAdd(x, y, "hull.wall", addMsg);
        blockAdd(x, y - 1, "hull.wall", addMsg);
      }
    } else if (Math.abs(a[0] - b[0]) <= 1e-6) {
      const x = Math.round(a[0]);
      const y0 = Math.floor(Math.min(a[1], b[1]) + 1e-6);
      const y1 = Math.ceil(Math.max(a[1], b[1]) - 1e-6);
      for (let y = y0; y < y1; y++) {
        blockRemove(x, y, "hull.wall", removeMsg);
        blockRemove(x - 1, y, "hull.wall", removeMsg);
        blockAdd(x, y, "hull.wall", addMsg);
        blockAdd(x - 1, y, "hull.wall", addMsg);
      }
    }
  }
  // Protect every bridge canopy segment (not just its two endpoints) from being covered or removed.
  if (hullGeom?.outline && canopyEndpoints.length) {
    const canopyOnly = {
      ...doc,
      edges: doc.edges.filter(
        (e) => (e.deck ?? 0) === 0 && e.type === "canopy",
      ),
    };
    for (const [sa, sb] of canopySegments(
      canopyOnly,
      hullGeom.outline.outer,
      0,
    )) {
      const dx = sb[0] - sa[0];
      const dy = sb[1] - sa[1];
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      // Pick the unit normal pointing outside the hull outline.
      let nx = dy / len;
      let ny = -dx / len;
      const mx = (sa[0] + sb[0]) / 2;
      const my = (sa[1] + sb[1]) / 2;
      if (insideOutline(hullGeom.outline, mx + nx * 0.2, my + ny * 0.2)) {
        nx = -nx;
        ny = -ny;
      }
      const steps = Math.max(2, Math.ceil(len * 2));
      for (let k = 1; k < steps; k++) {
        const t = k / steps;
        const px = sa[0] + dx * t;
        const py = sa[1] + dy * t;
        blockAdd(
          Math.floor(px + nx * 0.45),
          Math.floor(py + ny * 0.45),
          "hull.wall",
          "A bridge window opens onto this tile",
        );
        blockRemove(
          Math.floor(px - nx * 0.45),
          Math.floor(py - ny * 0.45),
          "hull.wall",
          "A bridge window stands on this hull wall",
        );
      }
    }
  }
  // Protect canopy endpoint cells whose removal/addition would drop a canopy vertex from the outline.
  if (canopyEndpoints.length && hull) {
    const checkCanopyCell = (
      cx: number,
      cy: number,
      mode: "add" | "remove",
    ) => {
      const k = `${cx},${cy}`;
      if (mode === "add" && (hullTileAt.has(k) || addBlockers.has(k))) return;
      if (mode === "remove" && (!hullTileAt.has(k) || removeBlockers.has(k)))
        return;
      const nextTiles =
        mode === "add"
          ? [
              ...hull.tiles,
              {
                shape: "square" as const,
                x: cx,
                y: cy,
                rot: 0 as const,
                reflected: false,
              },
            ]
          : swapped(hull.tiles, hullTileAt.get(k)!, 1);
      const outer = volumeGeometry({ ...hull, tiles: nextTiles }).outline
        ?.outer;
      const keepsAll =
        !!outer &&
        canopyEndpoints.every(([px, py]) =>
          outer.some(
            (q) => Math.abs(q[0] - px) < 1e-6 && Math.abs(q[1] - py) < 1e-6,
          ),
        );
      if (!keepsAll) {
        if (mode === "add")
          blockAdd(cx, cy, "hull.wall", "A bridge window opens onto this tile");
        else
          blockRemove(
            cx,
            cy,
            "hull.wall",
            "A bridge window stands on this hull wall",
          );
      }
    };
    for (const [px, py] of canopyEndpoints) {
      for (const [dx, dy] of [
        [-1, -1],
        [0, -1],
        [-1, 0],
        [0, 0],
      ]) {
        checkCanopyCell(Math.round(px) + dx, Math.round(py) + dy, "add");
        checkCanopyCell(Math.round(px) + dx, Math.round(py) + dy, "remove");
      }
    }
  }

  // 3. Roof mount tiles block removal of the hull tiles beneath them.
  for (const mt of doc.mountTiles ?? []) {
    const placed = placeMountTile(mt, geoms);
    const [x0, y0, x1, y1] = placed.rect;
    for (let x = Math.floor(x0 + 1e-6); x < Math.ceil(x1 - 1e-6); x++)
      for (let y = Math.floor(y0 + 1e-6); y < Math.ceil(y1 - 1e-6); y++)
        blockRemove(
          x,
          y,
          "hull.mount",
          "A roof mount stands on this hull tile",
        );
  }

  // 4. Mounts block removing their supporting hull tiles and adding tiles onto face mounts/exhaust.
  for (const m of doc.mounts) {
    const spec = catalog.get(m.component);
    const label = vesselPieceName(m.component, catalog);
    const placed = placeMount(m, spec, geoms, doc);
    if (m.attach === "face") {
      const normal = m.normal ?? "aft";
      const span = spec?.cells[0] ?? 1;
      if (normal === "fore" || normal === "aft") {
        const wallX =
          normal === "fore" ? Math.round(m.at[0]) - 1 : Math.round(m.at[0]);
        const y0 = Math.floor(m.at[1] - span / 2 + 1e-6);
        const y1 = Math.ceil(m.at[1] + span / 2 - 1e-6);
        for (let y = y0; y < y1; y++)
          blockRemove(
            wallX,
            y,
            "hull.mount",
            `${label} stands on this hull wall`,
          );
      } else {
        const wallY =
          normal === "port" ? Math.round(m.at[1]) - 1 : Math.round(m.at[1]);
        const x0 = Math.floor(m.at[0] - span / 2 + 1e-6);
        const x1 = Math.ceil(m.at[0] + span / 2 - 1e-6);
        for (let x = x0; x < x1; x++)
          blockRemove(
            x,
            wallY,
            "hull.mount",
            `${label} stands on this hull wall`,
          );
      }
      // Protruding body of face mount blocks adding a hull tile on top of it.
      const [rx0, ry0, rx1, ry1] = placed.rect;
      for (let x = Math.floor(rx0 + 1e-6); x < Math.ceil(rx1 - 1e-6); x++)
        for (let y = Math.floor(ry0 + 1e-6); y < Math.ceil(ry1 - 1e-6); y++)
          blockAdd(x, y, "hull.mount", `${label} sits on this hull wall`);
      // Propulsion exhaust plume must stay clear.
      if (spec?.category === "propulsion") {
        const [nx, ny] = OUTWARD_FACE[normal];
        const half = Math.max(0.15, spec.cells[0] / 2 - 0.1);
        const plumeM = Math.max(4, spec.cells[0] * 3);
        for (let dist = 0.5; dist <= plumeM; dist += 0.5) {
          for (const across of [-half, 0, half]) {
            const cx = Math.floor(m.at[0] + nx * dist - ny * across);
            const cy = Math.floor(m.at[1] + ny * dist + nx * across);
            blockAdd(
              cx,
              cy,
              "engine.exhaust-blocked",
              `${label} exhaust needs this space free`,
            );
          }
        }
      }
    } else if (m.attach === "edge") {
      const normal = m.normal ?? "aft";
      const span = spec?.cells[0] ?? 1;
      if (normal === "fore" || normal === "aft") {
        const wallX =
          normal === "fore" ? Math.round(m.at[0]) - 1 : Math.round(m.at[0]);
        const outX = normal === "fore" ? wallX + 1 : wallX - 1;
        const y0 = Math.floor(m.at[1] - span / 2 + 1e-6);
        const y1 = Math.ceil(m.at[1] + span / 2 - 1e-6);
        for (let y = y0; y < y1; y++) {
          blockRemove(
            wallX,
            y,
            "hull.mount",
            `${label} stands on this hull wall`,
          );
          blockAdd(outX, y, "hull.mount", `${label} opens onto this tile`);
        }
      } else {
        const wallY =
          normal === "port" ? Math.round(m.at[1]) - 1 : Math.round(m.at[1]);
        const outY = normal === "port" ? wallY + 1 : wallY - 1;
        const x0 = Math.floor(m.at[0] - span / 2 + 1e-6);
        const x1 = Math.ceil(m.at[0] + span / 2 - 1e-6);
        for (let x = x0; x < x1; x++) {
          blockRemove(
            x,
            wallY,
            "hull.mount",
            `${label} stands on this hull wall`,
          );
          blockAdd(x, outY, "hull.mount", `${label} opens onto this tile`);
        }
      }
    } else {
      const [rx0, ry0, rx1, ry1] = placed.rect;
      for (let x = Math.floor(rx0 + 1e-6); x < Math.ceil(rx1 - 1e-6); x++)
        for (let y = Math.floor(ry0 + 1e-6); y < Math.ceil(ry1 - 1e-6); y++)
          blockRemove(x, y, "hull.mount", `${label} stands on this hull tile`);
    }
  }

  // 4b. Exterior clearance corridors: airlocks, airlock buttons, docking collars/clamps, and cargo doors.
  const hullZ = hullGeom?.z ?? [0, G.deck.wallTopTexels];
  for (const z of exteriorClearanceZones(doc, catalog, geoms)) {
    if (!(z.z[0] < hullZ[1] && hullZ[0] < z.z[1])) continue;
    const [rx0, ry0, rx1, ry1] = z.rect;
    for (let x = Math.floor(rx0 + 1e-6); x < Math.ceil(rx1 - 1e-6); x++)
      for (let y = Math.floor(ry0 + 1e-6); y < Math.ceil(ry1 - 1e-6); y++)
        blockAdd(x, y, z.code, z.hullMessage);
  }

  // 4c. Side gun firing arcs must stay clear of new hull tiles along their boresight.
  for (const m of doc.mounts) {
    if (m.attach !== "face") continue;
    const spec = catalog.get(m.component);
    if (!spec || !isSideGun(spec)) continue;
    const placed = placeMount(m, spec, geoms, doc);
    if (!(placed.z[0] < hullZ[1] && hullZ[0] < placed.z[1])) continue;
    const arc = sideGunArc(
      doc.mountTiles ? doc : { ...doc, mountTiles: [] },
      m,
      spec,
      geoms,
    );
    if (!arc || arc.arcDeg <= 0) continue;
    const label = vesselPieceName(m.component, catalog);
    const dx = Math.cos(arc.boresightRad);
    const dy = Math.sin(arc.boresightRad);
    const maxDist = Math.max(8, Math.hypot(maxX - minX, maxY - minY) + 2);
    for (let dist = 0.5; dist <= maxDist; dist += 0.5) {
      const cx = Math.floor(arc.at[0] + dx * dist);
      const cy = Math.floor(arc.at[1] + dy * dist);
      blockAdd(
        cx,
        cy,
        "gun.arc-blocked",
        `${label} firing arc needs this space free`,
      );
    }
  }

  // 5. Single-pass Tarjan articulation points on the hull tile graph.
  const articulationPoints = computeArticulationPoints(hullTileAt, hullCoords);

  // 6. Single-pass BFS flood fill of exterior air around the hull bounding box.
  const outsideAir = new Set<string>();
  if (Number.isFinite(minX)) {
    const loX = minX - 1;
    const hiX = maxX + 1;
    const loY = minY - 1;
    const hiY = maxY + 1;
    const q: [number, number][] = [[loX, loY]];
    outsideAir.add(`${loX},${loY}`);
    for (let head = 0; head < q.length; head++) {
      const [cx, cy] = q[head]!;
      for (const [dx, dy] of DIRS4) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < loX || nx > hiX || ny < loY || ny > hiY) continue;
        const nk = `${nx},${ny}`;
        if (hullTileAt.has(nk) || outsideAir.has(nk)) continue;
        outsideAir.add(nk);
        q.push([nx, ny]);
      }
    }
  }

  const analysis: HullAnalysis = {
    hullIdx,
    hull,
    hullGeom,
    hullTileAt,
    squareCells,
    otherVolumeCells,
    canopyEndpoints,
    articulationPoints,
    outsideAir,
    removeBlockers,
    addBlockers,
  };
  hullAnalyses.set(doc, { catalog, analysis });
  return analysis;
}

interface StraightLegUnit {
  /** Index of the straight side of the tile polygon that owns this 1 m unit. */
  readonly legIndex: number;
  /** Neighboring cell outside this straight leg. */
  readonly nx: number;
  readonly ny: number;
  /** Local cell offset inside the tile [0..w-1, 0..h-1] that owns this straight unit segment. */
  readonly dx: number;
  readonly dy: number;
  /** Outward unit step from the tile into the neighboring hull cell. */
  readonly ox: number;
  readonly oy: number;
  /** Midpoint and two 0.35 m offset points just inside the neighboring cell (0.05 m past the edge). */
  readonly probes: readonly (readonly [number, number])[];
}

const straightLegCache = new Map<string, readonly StraightLegUnit[]>();

/** Axis-aligned 1 m straight leg segments on the boundary of a tile placed at (0, 0). */
function straightLegUnits(spec: HullTileSpec): readonly StraightLegUnit[] {
  const k = `${spec.shape}:${spec.rot}:${spec.reflected ? 1 : 0}`;
  const hit = straightLegCache.get(k);
  if (hit) return hit;
  const poly = placedTilePolygon({
    x: 0,
    y: 0,
    shape: spec.shape,
    rot: spec.rot,
    reflected: spec.reflected,
  });
  const out: StraightLegUnit[] = [];
  let legIndex = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    if (Math.abs(a[1] - b[1]) < 1e-6) {
      // CCW polygon: b.x > a.x => bottom edge (outward normal [0, -1]); b.x < a.x => top ([0, +1]).
      const y = Math.round(a[1]);
      const dir = b[0] > a[0] ? -1 : 1;
      const x0 = Math.round(Math.min(a[0], b[0]));
      const x1 = Math.round(Math.max(a[0], b[0]));
      const thisLeg = legIndex++;
      for (let cx = x0; cx < x1; cx++) {
        const ny = dir < 0 ? y - 1 : y;
        const dy = dir < 0 ? y : y - 1;
        const py = y + dir * 0.05;
        out.push({
          legIndex: thisLeg,
          nx: cx,
          ny,
          dx: cx,
          dy,
          ox: 0,
          oy: dir,
          probes: [
            [cx + 0.5, py],
            [cx + 0.15, py],
            [cx + 0.85, py],
          ],
        });
      }
    } else if (Math.abs(a[0] - b[0]) < 1e-6) {
      // CCW polygon: b.y > a.y => right edge (outward normal [+1, 0]); b.y < a.y => left ([-1, 0]).
      const x = Math.round(a[0]);
      const dir = b[1] > a[1] ? 1 : -1;
      const y0 = Math.round(Math.min(a[1], b[1]));
      const y1 = Math.round(Math.max(a[1], b[1]));
      const thisLeg = legIndex++;
      for (let cy = y0; cy < y1; cy++) {
        const nx = dir > 0 ? x : x - 1;
        const dx = dir > 0 ? x - 1 : x;
        const px = x + dir * 0.05;
        out.push({
          legIndex: thisLeg,
          nx,
          ny: cy,
          dx,
          dy: cy,
          ox: dir,
          oy: 0,
          probes: [
            [px, cy + 0.5],
            [px, cy + 0.15],
            [px, cy + 0.85],
          ],
        });
      }
    }
  }
  straightLegCache.set(k, out);
  return out;
}

/** True when any corner of `outer` forms an acute concave notch tighter than 45° (-137.5° bend). */
function hasSharpConcaveNotch(outer: readonly Pt[]): boolean {
  for (let i = 0; i < outer.length; i++) {
    if (bendAt(outer, i) < -2.4) return true;
  }
  return false;
}

/** An end that runs out to nothing: a curve that bends inwards with no hull beside its tip. */
const TOO_THIN: VesselProblem = {
  code: "hull.tip",
  text: "The thin end of a piece that curves inwards needs hull beside it",
};
const hasKnifeTip = (outer: readonly Pt[]) =>
  outer.some((_, i) => bendAt(outer, i) > 2.95);

/** Number of contiguous hull runs along the 1-cell perimeter ring around [x..x+w-1, y..y+h-1]. */
function hullRunsAroundRect(
  hullCells: ReadonlyMap<string, number>,
  x: number,
  y: number,
  w: number,
  h: number,
): number {
  if (w === 1 && h === 1) return hullRunsInRing8(hullCells, x, y);
  const ring: [number, number][] = [];
  for (let cx = x - 1; cx <= x + w; cx++) ring.push([cx, y - 1]);
  for (let cy = y; cy <= y + h; cy++) ring.push([x + w, cy]);
  for (let cx = x + w - 1; cx >= x - 1; cx--) ring.push([cx, y + h]);
  for (let cy = y + h - 1; cy >= y; cy--) ring.push([x - 1, cy]);
  let runs = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    if (hullCells.has(`${a[0]},${a[1]}`) && !hullCells.has(`${b[0]},${b[1]}`))
      runs++;
  }
  return runs;
}

function keepsCanopyVertices(
  outer: readonly Pt[] | undefined,
  canopyEndpoints: readonly (readonly [number, number])[],
): boolean {
  if (!canopyEndpoints.length) return true;
  if (!outer) return false;
  return canopyEndpoints.every(([px, py]) =>
    outer.some((q) => Math.abs(q[0] - px) < 1e-6 && Math.abs(q[1] - py) < 1e-6),
  );
}

/** Deck-0 hull tile covering `cell`, if any (#940). */
export function hullTileAtCell(
  doc: ShipPrefabDocumentV1,
  cell: readonly [number, number],
  catalog: Catalog,
): ShapeTilePlacement | undefined {
  const a = hullAnalysisOf(doc, catalog);
  if (!a.hull) return undefined;
  const idx = a.hullTileAt.get(`${cell[0]},${cell[1]}`);
  return idx !== undefined ? a.hull.tiles[idx] : undefined;
}

/** Plain-words check for adding or removing a hull tile (square, slope, or arc) (#940). */
export function hullTileReason(
  doc: ShipPrefabDocumentV1,
  mode: "add" | "remove",
  cell: readonly [number, number],
  catalog: Catalog,
  profile: VesselProfile = PLAYER_PROFILE,
  spec: HullTileSpec = { shape: "square", rot: 0, reflected: false },
): VesselProblem | undefined {
  const [x, y] = cell;
  const a = hullAnalysisOf(doc, catalog);
  if (a.hullIdx < 0 || !a.hull)
    return { code: "hull.missing", text: "This ship has no deck hull" };
  const key = `${x},${y}`;

  if (mode === "add") {
    const tileSpec = G.shapeTiles[spec.shape];
    if (!tileSpec)
      return { code: "hull.shape", text: "There is no such hull tile" };
    const tile: ShapeTilePlacement = {
      shape: spec.shape,
      x,
      y,
      rot: spec.rot,
      reflected: spec.reflected,
    };
    const [w, h] = placedTileSize(tile);
    const plan = profile.withinPlan && vesselPlan(doc);
    if (plan && outsidePlan(plan, [x, y, x + w, y + h]))
      return {
        code: "plan.outside",
        text: `Outside your plan of ${plan.length} × ${plan.width} m`,
      };
    for (let dx = 0; dx < w; dx++) {
      for (let dy = 0; dy < h; dy++) {
        const ck = `${x + dx},${y + dy}`;
        if (a.hullTileAt.has(ck))
          return {
            code: "hull.occupied",
            text: "A hull tile already stands here",
          };
        if (a.otherVolumeCells.has(ck))
          return {
            code: "hull.occupied",
            text: "Another part of the hull stands here",
          };
        const addBlock = a.addBlockers.get(ck);
        if (addBlock) return addBlock;
      }
    }
    // Must touch an existing straight solid edge along one of this tile's straight legs.
    const outline = a.hullGeom?.outline;
    const legs = straightLegUnits(spec);
    let touchesStraight = false;
    let maxLegContact = 0;
    let hasWideNeck = false;
    const legContacts = new Map<number, number>();
    const straightNeighborKeys = new Set<string>();
    for (const leg of legs) {
      const nx = x + leg.nx;
      const ny = y + leg.ny;
      const nk = `${nx},${ny}`;
      straightNeighborKeys.add(nk);
      if (!a.hullTileAt.has(nk)) continue;
      if (
        !outline ||
        leg.probes.every(([px, py]) => insideOutline(outline, x + px, y + py))
      ) {
        touchesStraight = true;
        const count = (legContacts.get(leg.legIndex) ?? 0) + 1;
        legContacts.set(leg.legIndex, count);
        if (count > maxLegContact) maxLegContact = count;
        if (!hasWideNeck) {
          // Check that the hull behind this touching edge is wider than a 1 m protruding neck.
          const tx = -leg.oy;
          const ty = leg.ox;
          const sideSolid = (cx: number, cy: number) =>
            a.hullTileAt.has(`${cx},${cy}`) &&
            (!outline || insideOutline(outline, cx + 0.5, cy + 0.5));
          const flanked =
            sideSolid(nx + tx, ny + ty) || sideSolid(nx - tx, ny - ty);
          const backed = sideSolid(nx + leg.ox, ny + leg.oy);
          if (flanked && (backed || count >= 2)) hasWideNeck = true;
        }
      }
    }
    if (!touchesStraight) {
      if (spec.shape !== "square") {
        let nearHull = false;
        for (let dx = 0; dx < w && !nearHull; dx++) {
          if (
            a.hullTileAt.has(`${x + dx},${y - 1}`) ||
            a.hullTileAt.has(`${x + dx},${y + h}`)
          )
            nearHull = true;
        }
        for (let dy = 0; dy < h && !nearHull; dy++) {
          if (
            a.hullTileAt.has(`${x - 1},${y + dy}`) ||
            a.hullTileAt.has(`${x + w},${y + dy}`)
          )
            nearHull = true;
        }
        if (nearHull)
          return {
            code: "hull.turn",
            text: "Turn this hull tile (R) so a straight side meets the hull",
          };
      }
      return {
        code: "hull.disconnected",
        text: "A hull tile must touch a straight side of the hull",
      };
    }
    // Refuse loose wedges dangling off a 1 m short leg or a 1 m-wide hull neck (#940).
    if (spec.shape !== "square") {
      if (Math.max(w, h) >= 2 && maxLegContact < 2) {
        return {
          code: "hull.neck",
          text: "Attach this piece along at least 2 m of hull side, or add hull tiles beside it first",
        };
      }
      if (!hasWideNeck) {
        return {
          code: "hull.neck",
          text: "Hull behind this piece is only 1 m wide — add hull tiles beside it first",
        };
      }
    }
    // Check whether adding this tile could enclose a hole, kiss a non-straight side, create a sharp notch, or alter a canopy vertex.
    const nearCanopy =
      spec.shape !== "square" &&
      a.canopyEndpoints.some(
        ([px, py]) =>
          px >= x - 1 && px <= x + w + 1 && py >= y - 1 && py <= y + h + 1,
      );
    let nonStraightTouch = false;
    let touchesShapedNeighbor = false;
    if (spec.shape !== "square") {
      for (let dx = -1; dx <= w && !touchesShapedNeighbor; dx++) {
        for (const ny of [y - 1, y + h]) {
          const nk = `${x + dx},${ny}`;
          if (!a.hullTileAt.has(nk)) continue;
          if (!a.squareCells.has(nk)) touchesShapedNeighbor = true;
          if (dx >= 0 && dx < w && !straightNeighborKeys.has(nk))
            nonStraightTouch = true;
        }
      }
      for (
        let dy = 0;
        dy < h && (!nonStraightTouch || !touchesShapedNeighbor);
        dy++
      ) {
        for (const nx of [x - 1, x + w]) {
          const nk = `${nx},${y + dy}`;
          if (!a.hullTileAt.has(nk)) continue;
          if (!a.squareCells.has(nk)) touchesShapedNeighbor = true;
          if (!straightNeighborKeys.has(nk)) nonStraightTouch = true;
        }
      }
    }
    if (
      tileSpec.concave ||
      nearCanopy ||
      nonStraightTouch ||
      touchesShapedNeighbor ||
      hullRunsAroundRect(a.hullTileAt, x, y, w, h) >= 2
    ) {
      const geom = volumeGeometry({
        ...a.hull,
        tiles: [...a.hull.tiles, tile],
      });
      if (!geom.outline || geom.outline.holes.length > 0)
        return {
          code: "hull.not-closed",
          text: "The hull must stay one closed shape with no holes",
        };
      if (spec.shape !== "square" && hasSharpConcaveNotch(geom.outline.outer))
        return {
          code: "hull.pinch",
          text: "This leaves too sharp a notch in the hull — turn the piece (R) or fill the corner first",
        };
      if (tileSpec.concave && hasKnifeTip(geom.outline.outer)) return TOO_THIN;
      if (
        nearCanopy &&
        !keepsCanopyVertices(geom.outline.outer, a.canopyEndpoints)
      )
        return {
          code: "hull.wall",
          text: "A bridge window opens onto this tile",
        };
    }
    return undefined;
  }

  // mode === "remove"
  const tileIdx = a.hullTileAt.get(key);
  if (tileIdx === undefined)
    return { code: "hull.empty", text: "There is no hull tile here to remove" };
  if (a.hull.tiles.length <= 1)
    return {
      code: "hull.not-closed",
      text: "The ship cannot lose its last hull tile",
    };
  const tile = a.hull.tiles[tileIdx]!;
  const [w, h] = placedTileSize(tile);
  let touchesAir = false;
  for (let dx = 0; dx < w; dx++) {
    for (let dy = 0; dy < h; dy++) {
      const cx = tile.x + dx;
      const cy = tile.y + dy;
      const ck = `${cx},${cy}`;
      const remBlock = a.removeBlockers.get(ck);
      if (remBlock) return remBlock;
      if (
        !touchesAir &&
        DIRS4.some(([ox, oy]) => a.outsideAir.has(`${cx + ox},${cy + oy}`))
      )
        touchesAir = true;
    }
  }
  if (!touchesAir)
    return {
      code: "hull.not-closed",
      text: "The hull must stay one closed shape with no holes",
    };
  if (tile.shape === "square" && w === 1 && h === 1) {
    if (a.articulationPoints.has(key))
      return {
        code: "hull.not-closed",
        text: "Removing this tile would split the hull",
      };
    const touchesShaped = RING8.some(([dx, dy]) => {
      const nk = `${x + dx},${y + dy}`;
      return a.hullTileAt.has(nk) && !a.squareCells.has(nk);
    });
    if (touchesShaped || hullRunsInRing8(a.hullTileAt, x, y) >= 2) {
      const geom = volumeGeometry({
        ...a.hull,
        tiles: swapped(a.hull.tiles, tileIdx, 1),
      });
      if (!geom.outline || geom.outline.holes.length > 0)
        return {
          code: "hull.not-closed",
          text: "The hull must stay one closed shape with no holes",
        };
      if (hasKnifeTip(geom.outline.outer)) return TOO_THIN;
    }
    return undefined;
  }
  const geom = volumeGeometry({
    ...a.hull,
    tiles: swapped(a.hull.tiles, tileIdx, 1),
  });
  if (!geom.outline || geom.outline.holes.length > 0)
    return {
      code: "hull.not-closed",
      text: "The hull must stay one closed shape with no holes",
    };
  if (hasKnifeTip(geom.outline.outer)) return TOO_THIN;
  if (!keepsCanopyVertices(geom.outline.outer, a.canopyEndpoints))
    return {
      code: "hull.wall",
      text: "A bridge window stands on this hull wall",
    };
  return undefined;
}

const hullCandidateCache = new WeakMap<
  ShipPrefabDocumentV1,
  Map<string, readonly [number, number][]>
>();

const hullShapeSpotCache = new WeakMap<
  ShipPrefabDocumentV1,
  Map<string, boolean>
>();

/** Valid adjacent anchor cells inside the hull plan where `spec` can be added (#940). */
export function hullAddCandidates(
  doc: ShipPrefabDocumentV1,
  catalog: Catalog,
  profile: VesselProfile = PLAYER_PROFILE,
  spec: HullTileSpec = { shape: "square", rot: 0, reflected: false },
): [number, number][] {
  const cacheKey = `add|${catalog.revision}|${profile.withinPlan ? 1 : 0}|${spec.shape}|${spec.rot}|${spec.reflected ? 1 : 0}`;
  let byDoc = hullCandidateCache.get(doc);
  if (!byDoc) {
    byDoc = new Map();
    hullCandidateCache.set(doc, byDoc);
  }
  const hit = byDoc.get(cacheKey);
  if (hit) return hit.map(([x, y]) => [x, y]);

  const a = hullAnalysisOf(doc, catalog);
  if (!a.hull) return [];
  const legs = straightLegUnits(spec);
  const tried = new Set<string>();
  const out: [number, number][] = [];
  for (const key of a.hullTileAt.keys()) {
    const [tx, ty] = key.split(",").map(Number) as [number, number];
    for (const leg of legs) {
      const ax = tx - leg.nx;
      const ay = ty - leg.ny;
      const ak = `${ax},${ay}`;
      if (tried.has(ak)) continue;
      tried.add(ak);
      if (a.hullTileAt.has(ak) || a.otherVolumeCells.has(ak)) continue;
      if (!hullTileReason(doc, "add", [ax, ay], catalog, profile, spec))
        out.push([ax, ay]);
    }
  }
  out.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  byDoc.set(cacheKey, out);
  return out.map(([x, y]) => [x, y]);
}

/** Fast check whether at least one valid spot exists for `shape` in any orientation (#940). */
export function hasHullAddSpot(
  doc: ShipPrefabDocumentV1,
  shape: ShapeTileId,
  catalog: Catalog,
  profile: VesselProfile = PLAYER_PROFILE,
): boolean {
  const cacheKey = `${catalog.revision}|${profile.withinPlan ? 1 : 0}|${shape}`;
  let byDoc = hullShapeSpotCache.get(doc);
  if (!byDoc) {
    byDoc = new Map();
    hullShapeSpotCache.set(doc, byDoc);
  }
  const hit = byDoc.get(cacheKey);
  if (hit !== undefined) return hit;

  const a = hullAnalysisOf(doc, catalog);
  if (!a.hull) {
    byDoc.set(cacheKey, false);
    return false;
  }
  for (const orient of hullTileOrientations(shape)) {
    const spec: HullTileSpec = { shape, ...orient };
    const legs = straightLegUnits(spec);
    const tried = new Set<string>();
    for (const key of a.hullTileAt.keys()) {
      const [tx, ty] = key.split(",").map(Number) as [number, number];
      for (const leg of legs) {
        const ax = tx - leg.nx;
        const ay = ty - leg.ny;
        const ak = `${ax},${ay}`;
        if (tried.has(ak)) continue;
        tried.add(ak);
        if (a.hullTileAt.has(ak) || a.otherVolumeCells.has(ak)) continue;
        if (!hullTileReason(doc, "add", [ax, ay], catalog, profile, spec)) {
          byDoc.set(cacheKey, true);
          return true;
        }
      }
    }
  }
  byDoc.set(cacheKey, false);
  return false;
}

/** Valid exterior hull tiles (square, slope, or arc) outside rooms, mounts, and walls that can be removed cleanly (#940). */
export function hullRemoveCandidateTiles(
  doc: ShipPrefabDocumentV1,
  catalog: Catalog,
  profile: VesselProfile = PLAYER_PROFILE,
): ShapeTilePlacement[] {
  const a = hullAnalysisOf(doc, catalog);
  if (!a.hull) return [];
  const out: ShapeTilePlacement[] = [];
  for (const tile of a.hull.tiles) {
    if (!hullTileReason(doc, "remove", [tile.x, tile.y], catalog, profile))
      out.push(tile);
  }
  out.sort((p, q) => p.x - q.x || p.y - q.y);
  return out;
}

/** Valid exterior hull tile anchor cells that can be removed cleanly (#940). */
export function hullRemoveCandidates(
  doc: ShipPrefabDocumentV1,
  catalog: Catalog,
  profile: VesselProfile = PLAYER_PROFILE,
): [number, number][] {
  const cacheKey = `remove|${catalog.revision}|${profile.withinPlan ? 1 : 0}`;
  let byDoc = hullCandidateCache.get(doc);
  if (!byDoc) {
    byDoc = new Map();
    hullCandidateCache.set(doc, byDoc);
  }
  const hit = byDoc.get(cacheKey);
  if (hit) return hit.map(([x, y]) => [x, y]);

  const out: [number, number][] = hullRemoveCandidateTiles(
    doc,
    catalog,
    profile,
  ).map((tile) => [tile.x, tile.y]);
  byDoc.set(cacheKey, out);
  return out.map(([x, y]) => [x, y]);
}

export interface EngineSocket {
  readonly at: [number, number];
  readonly turn: Turn;
  readonly rect: Rect;
  readonly z: readonly [number, number];
}

function engineCandidates(
  doc: ShipPrefabDocumentV1,
  what: string,
  catalog: Catalog,
): { at: [number, number]; turn: Turn }[] {
  const spec = catalog.get(what);
  if (!spec || spec.category !== "propulsion") return [];
  const span = spec.cells[0];
  const allowsSide = spec.attach.includes("face");
  const allowsRear = spec.attach.includes("rear") || allowsSide;
  const { geoms } = benchOf(doc, catalog);
  const seen = new Set<string>();
  const out: { at: [number, number]; turn: Turn }[] = [];
  for (const g of geoms) {
    const outer = g.outline?.outer;
    if (!outer || outer.length < 3) continue;
    for (let i = 0; i < outer.length; i++) {
      const a = outer[i]!,
        b = outer[(i + 1) % outer.length]!;
      const horiz = Math.abs(a[1] - b[1]) <= 1e-6;
      const vert = Math.abs(a[0] - b[0]) <= 1e-6;
      if (horiz && allowsSide) {
        const y = round(a[1], 0.5);
        const xMin = Math.min(a[0], b[0]),
          xMax = Math.max(a[0], b[0]);
        if (xMax - xMin + 1e-6 < span) continue;
        const midX = (xMin + xMax) / 2;
        const portIn = insideOutline(g.outline!, midX, y + 0.1);
        const stbdIn = insideOutline(g.outline!, midX, y - 0.1);
        const turn: Turn | undefined =
          stbdIn && !portIn
            ? "port"
            : portIn && !stbdIn
              ? "starboard"
              : undefined;
        if (!turn) continue;
        for (let x = xMin + span / 2; x <= xMax - span / 2 + 1e-6; x += 1) {
          const at: [number, number] = [round(x, 0.5), y];
          const key = `${turn}:${at[0]}:${at[1]}`;
          if (!seen.has(key)) {
            seen.add(key);
            out.push({ at, turn });
          }
        }
      } else if (vert) {
        const x = round(a[0], 0.5);
        const yMin = Math.min(a[1], b[1]),
          yMax = Math.max(a[1], b[1]);
        if (yMax - yMin + 1e-6 < span) continue;
        const midY = (yMin + yMax) / 2;
        const foreIn = insideOutline(g.outline!, x + 0.1, midY);
        const aftIn = insideOutline(g.outline!, x - 0.1, midY);
        const turn: Turn | undefined =
          aftIn && !foreIn
            ? allowsSide
              ? "fore"
              : undefined
            : foreIn && !aftIn
              ? allowsRear
                ? "aft"
                : undefined
              : undefined;
        if (!turn) continue;
        for (let y = yMin + span / 2; y <= yMax - span / 2 + 1e-6; y += 1) {
          const at: [number, number] = [x, round(y, 0.5)];
          const key = `${turn}:${at[0]}:${at[1]}`;
          if (!seen.has(key)) {
            seen.add(key);
            out.push({ at, turn });
          }
        }
      }
    }
  }
  return out;
}

const engineSocketCache = new WeakMap<
  ShipPrefabDocumentV1,
  Map<string, readonly EngineSocket[]>
>();

/** Fast check whether at least one valid free engine socket exists (stops at first hit). */
export function hasEngineSocket(
  doc: ShipPrefabDocumentV1,
  what: string,
  {
    catalog,
    profile,
    ignoreId,
  }: { catalog: Catalog; profile?: VesselProfile; ignoreId?: string },
): boolean {
  const spec = catalog.get(what);
  if (!spec || spec.category !== "propulsion") return false;
  const cacheKey = `${catalog.revision}|${profile?.withinPlan ? 1 : 0}|${what}|${ignoreId ?? ""}`;
  const hit = engineSocketCache.get(doc)?.get(cacheKey);
  if (hit) return hit.length > 0;
  const probeId = ignoreId ?? "__engine-probe";
  for (const { at, turn } of engineCandidates(doc, what, catalog)) {
    if (
      canPlace(doc, { id: probeId, what, at, turn }, { catalog, profile })
        .length === 0
    )
      return true;
  }
  return false;
}

/** Valid hull face sockets for a propulsion engine/thruster (including free exhaust check, #940). */
export function engineSockets(
  doc: ShipPrefabDocumentV1,
  what: string,
  {
    catalog,
    profile,
    ignoreId,
  }: { catalog: Catalog; profile?: VesselProfile; ignoreId?: string },
): EngineSocket[] {
  const spec = catalog.get(what);
  if (!spec || spec.category !== "propulsion") return [];
  const cacheKey = `${catalog.revision}|${profile?.withinPlan ? 1 : 0}|${what}|${ignoreId ?? ""}`;
  let byDoc = engineSocketCache.get(doc);
  if (!byDoc) {
    byDoc = new Map();
    engineSocketCache.set(doc, byDoc);
  }
  const hit = byDoc.get(cacheKey);
  if (hit) return [...hit];
  const { geoms } = benchOf(doc, catalog);
  const probeId = ignoreId ?? "__engine-probe";
  const out: EngineSocket[] = [];
  for (const { at, turn } of engineCandidates(doc, what, catalog)) {
    const problems = canPlace(
      doc,
      { id: probeId, what, at, turn },
      { catalog, profile },
    );
    if (problems.length) continue;
    const p = placeMount(
      { id: probeId, component: what, attach: "face", at, normal: turn },
      spec,
      geoms,
      doc,
    );
    out.push({ at, turn, rect: p.rect, z: [p.z[0] / 16, p.z[1] / 16] });
  }
  byDoc.set(cacheKey, out);
  return [...out];
}

/** Snaps pointer to the nearest hull socket for an engine/thruster (#940). */
export function snapEngine(
  doc: ShipPrefabDocumentV1,
  what: string,
  near: readonly [number, number],
  { catalog }: { catalog: Catalog },
): { at: [number, number]; turn: Turn } {
  const candidates = engineCandidates(doc, what, catalog);
  if (candidates.length) {
    let best = candidates[0]!;
    let bestD2 = Infinity;
    for (const c of candidates) {
      const d2 = (c.at[0] - near[0]) ** 2 + (c.at[1] - near[1]) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = c;
      }
    }
    return best;
  }
  return { at: [round(near[0], 0.5), round(near[1], 0.5)], turn: "aft" };
}

// ---------------------------------------------------------------- stamped rooms (#940)

export interface RoomDoorChoice {
  readonly a: [number, number];
  readonly b: [number, number];
  readonly neighborId: string;
  readonly neighborLabel: string;
}

export type RoomStampCheck =
  | {
      readonly ok: true;
      readonly rect: Rect;
      /** Undefined for the first room of a ship: there is nothing yet to open a door to. */
      readonly door?: RoomDoorChoice;
      /** Where the parts of an airlock go. */
      readonly lock?: LockPlace;
    }
  | {
      readonly ok: false;
      readonly rect: Rect;
      readonly problem: VesselProblem;
    };

interface WallSpot {
  readonly at: [number, number];
  readonly normal: Turn;
}
interface LockPlace {
  readonly component: string;
  readonly outer: WallSpot;
  readonly hullButton: WallSpot;
  readonly hallButton: WallSpot;
}

/** The outer door of an airlock room with its buttons and wires, as every approved plan has them. All
 * of it begins with the name of the room, so that it leaves with the room. */
function lockParts(roomId: string, inner: string, place: LockPlace) {
  const outer: PrefabMount = {
    id: `${roomId}-outer`,
    component: place.component,
    attach: "edge",
    at: place.outer.at,
    normal: place.outer.normal,
  };
  const { devices, links } = lockControls(roomId, {
    inner,
    outer: outer.id,
    normal: place.hullButton.normal,
    hullButton: place.hullButton.at,
    hallButton: place.hallButton.at,
    hallNormal: place.hallButton.normal,
  });
  return {
    outer,
    devices,
    links: links.map((link, i) => ({ ...link, id: `${roomId}-wire-${i}` })),
  };
}

const glassId = (roomId: string) => `${roomId}-glass-`;
const isGlassOf = (e: PrefabEdge, roomId: string) =>
  e.id.startsWith(glassId(roomId));
/** The windows that a bridge brings to the bow of its hull. */
const glassOf = (stamp: ShipRoomStamp, roomId: string): PrefabEdge[] =>
  (stamp.bow?.glass ?? []).map(({ type, a, b }, i) => {
    const [x, y] = stamp.bow!.at;
    return {
      ...{ id: `${glassId(roomId)}${i + 1}`, deck: 0, type },
      a: [x + a[0], y + a[1]],
      b: [x + b[0], y + b[1]],
    };
  });

interface RoomAnalysis {
  /** Full 1 × 1 m cells inside the deck-0 hull outline where rooms can stand. */
  readonly fullHullCells: ReadonlySet<string>;
  /** Full hull cells not currently covered by any deck-0 room. */
  readonly freeHullCells: readonly [number, number][];
  /** Deck-0 room occupying each "x,y" cell. */
  readonly cellRoom: ReadonlyMap<string, PrefabRoom>;
  /** Existing deck-0 edge unit segments ("x0,y0|x1,y1"). */
  readonly edgeKeys: ReadonlySet<string>;
  /** Exclusion rects (fixtures, mounts, cargoGrids, buttons, pilot/wake zones) bucketed per cell. */
  readonly blockedCells: ReadonlyMap<
    string,
    readonly { id: string; roomId?: string; rect: Rect }[]
  >;
  /** Rooms that are airlocks or hold exterior openings (cannot auto-door into them). */
  readonly airlockRoomIds: ReadonlySet<string>;
  /** Rooms bordering a logic-wired door (e.g. airlock inner door; cannot be moved or removed). */
  readonly logicLockedRoomIds: ReadonlySet<string>;
  /** Rooms touching a bridge/observation canopy edge. */
  readonly canopyRoomIds: ReadonlySet<string>;
  /** Deck-0 room adjacency graph across doors and open edges. */
  readonly adjacency: ReadonlyMap<string, ReadonlySet<string>>;
  /** ID of the deck-0 room holding the pilot helm console, if any. */
  readonly helmRoomId: string | undefined;
  /** Deck-0 rooms holding a crew bunk mount. */
  readonly bunkRoomCounts: ReadonlyMap<string, number>;
}

const roomAnalyses = new WeakMap<
  ShipPrefabDocumentV1,
  { catalog: Catalog; analysis: RoomAnalysis }
>();

const roomSpotCache = new WeakMap<ShipPrefabDocumentV1, Map<string, boolean>>();

const coordTag = (n: number) => (n < 0 ? `m${Math.abs(n)}` : String(n));

function unitEdgeKey(
  a: readonly [number, number],
  b: readonly [number, number],
): string {
  const [p, q] =
    a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]) ? [a, b] : [b, a];
  return `${p[0]},${p[1]}|${q[0]},${q[1]}`;
}

function edgeUnitSegments(
  a: readonly [number, number],
  b: readonly [number, number],
): [[number, number], [number, number]][] {
  const out: [[number, number], [number, number]][] = [];
  if (Math.abs(a[1] - b[1]) < 1e-6) {
    const y = Math.round(a[1]);
    const lo = Math.round(Math.min(a[0], b[0]));
    const hi = Math.round(Math.max(a[0], b[0]));
    for (let x = lo; x < hi; x++)
      out.push([
        [x, y],
        [x + 1, y],
      ]);
  } else if (Math.abs(a[0] - b[0]) < 1e-6) {
    const x = Math.round(a[0]);
    const lo = Math.round(Math.min(a[1], b[1]));
    const hi = Math.round(Math.max(a[1], b[1]));
    for (let y = lo; y < hi; y++)
      out.push([
        [x, y],
        [x, y + 1],
      ]);
  }
  return out;
}

function rectCenterInside(r: Rect, roomRect: Rect): boolean {
  const cx = (r[0] + r[2]) / 2;
  const cy = (r[1] + r[3]) / 2;
  return (
    cx >= roomRect[0] - 1e-6 &&
    cx <= roomRect[2] + 1e-6 &&
    cy >= roomRect[1] - 1e-6 &&
    cy <= roomRect[3] + 1e-6
  );
}

function translateLocalRect(r: Rect, dx: number, dy: number): Rect {
  return [
    round(r[0] + dx, 1e-6),
    round(r[1] + dy, 1e-6),
    round(r[2] + dx, 1e-6),
    round(r[3] + dy, 1e-6),
  ];
}

function makeRoomDoorEdge(
  doc: ShipPrefabDocumentV1,
  roomId: string,
  a: [number, number],
  b: [number, number],
): PrefabEdge {
  const base =
    `${roomId}-d-${coordTag(a[0])}-${coordTag(a[1])}-${coordTag(b[0])}-${coordTag(b[1])}`.slice(
      0,
      74,
    );
  let id = base;
  for (let n = 2; doc.edges.some((e) => e.id === id); n++) id = `${base}-${n}`;
  return { id, deck: 0, a, b, type: "door.standard" };
}

function cellSidesOfSegment(
  a: readonly [number, number],
  b: readonly [number, number],
): [[number, number], [number, number]] {
  if (a[1] === b[1]) {
    const x = Math.min(a[0], b[0]);
    const y = a[1];
    return [
      [x, y],
      [x, y - 1],
    ];
  }
  const x = a[0];
  const y = Math.min(a[1], b[1]);
  return [
    [x, y],
    [x - 1, y],
  ];
}

function cellInRect(cell: readonly [number, number], rect: Rect): boolean {
  return (
    cell[0] >= rect[0] &&
    cell[0] < rect[2] &&
    cell[1] >= rect[1] &&
    cell[1] < rect[3]
  );
}

/** Removes deck-0 non-canopy edges bordering `room`, preserving any segments still between two other rooms. */
function stripRoomEdges(
  edges: readonly PrefabEdge[],
  room: PrefabRoom,
  otherRooms: readonly PrefabRoom[],
): { kept: PrefabEdge[]; removed: PrefabEdge[] } {
  const kept: PrefabEdge[] = [];
  const removed: PrefabEdge[] = [];
  const otherHas = (cell: readonly [number, number]) =>
    otherRooms.some((r) => (r.deck ?? 0) === 0 && cellInRect(cell, r.rect));

  for (const e of edges) {
    if ((e.deck ?? 0) !== 0 || G.edgeTypes[e.type].exterior) {
      kept.push(e);
      continue;
    }
    const segs = edgeUnitSegments(e.a, e.b);
    const touchesRoom = segs.some(([p, q]) => {
      const [c1, c2] = cellSidesOfSegment(p, q);
      return cellInRect(c1, room.rect) || cellInRect(c2, room.rect);
    });
    if (!touchesRoom) {
      kept.push(e);
      continue;
    }
    removed.push(e);
    // Keep any surviving non-door segments that still lie between two remaining rooms.
    if (!G.edgeTypes[e.type].door) {
      const surviving = segs.filter(([p, q]) => {
        const [c1, c2] = cellSidesOfSegment(p, q);
        if (cellInRect(c1, room.rect) || cellInRect(c2, room.rect))
          return false;
        return otherHas(c1) && otherHas(c2);
      });
      if (surviving.length) {
        const first = surviving[0]!;
        const last = surviving[surviving.length - 1]!;
        kept.push({ ...e, a: first[0], b: last[1] });
      }
    }
  }
  return { kept, removed };
}

function doorApproachForSide(
  a: readonly [number, number],
  b: readonly [number, number],
  cell: readonly [number, number],
): Rect {
  const depth = 0.75;
  const inset = 0.1;
  if (a[1] === b[1]) {
    const x = Math.min(a[0], b[0]);
    const y = a[1];
    return cell[1] >= y
      ? [x + inset, y, x + 1 - inset, y + depth]
      : [x + inset, y - depth, x + 1 - inset, y];
  }
  const x = a[0];
  const y = Math.min(a[1], b[1]);
  return cell[0] >= x
    ? [x, y + inset, x + depth, y + 1 - inset]
    : [x - depth, y + inset, x, y + 1 - inset];
}

/** What stands where the door to the next room would open, by name, so that somebody can move it. */
function doorwayText(
  doc: ShipPrefabDocumentV1,
  catalog: Catalog,
  blockers: ReadonlySet<string>,
) {
  const pieces = vesselPieces(doc, catalog),
    names = [
      ...new Set(
        [...blockers].flatMap((id) => {
          if (id.startsWith("cargo:")) return ["The cargo grid"];
          const piece = pieces.find((p) => p.id === id);
          return piece ? [piece.name] : [];
        }),
      ),
    ];
  return names.length === 1
    ? `${names[0]} in the neighbouring room blocks the doorway`
    : names.length === 2
      ? `${names[0]} and ${names[1]} in the neighbouring room block the doorway`
      : "The things along this wall of the neighbouring room block the doorway";
}

function roomAnalysisOf(
  doc: ShipPrefabDocumentV1,
  catalog: Catalog,
): RoomAnalysis {
  const cached = roomAnalyses.get(doc);
  if (cached?.catalog === catalog) return cached.analysis;

  const hull = hullAnalysisOf(doc, catalog);
  const { interior, taken, geoms } = benchOf(doc, catalog);
  const fullHullCells = new Set<string>();
  if (hull.hullGeom?.outline) {
    for (const [x, y] of fullCells(hull.hullGeom.outline)) {
      fullHullCells.add(`${x},${y}`);
    }
  }

  const deckRooms = doc.rooms.filter((r) => (r.deck ?? 0) === 0);
  const cellRoom = new Map<string, PrefabRoom>();
  for (const r of deckRooms) {
    for (let x = Math.floor(r.rect[0]); x < Math.ceil(r.rect[2]); x++) {
      for (let y = Math.floor(r.rect[1]); y < Math.ceil(r.rect[3]); y++) {
        const k = `${x},${y}`;
        if (fullHullCells.has(k) && !cellRoom.has(k)) cellRoom.set(k, r);
      }
    }
  }

  const freeHullCells: [number, number][] = [];
  for (const k of fullHullCells) {
    if (!cellRoom.has(k)) {
      const [x, y] = k.split(",").map(Number) as [number, number];
      freeHullCells.push([x, y]);
    }
  }
  freeHullCells.sort((p, q) => p[0] - q[0] || p[1] - q[1]);

  const edgeKeys = new Set<string>();
  const canopyRoomIds = new Set<string>();
  const airlockRoomIds = new Set<string>();
  for (const r of deckRooms) {
    if (r.type === "airlock") airlockRoomIds.add(r.id);
  }
  for (const w of interior.exteriorWalls) {
    if (w.type === "canopy" && w.rooms[0]) canopyRoomIds.add(w.rooms[0]);
  }
  for (const s of interior.exteriorSlopes) {
    if (s.glass && s.room) canopyRoomIds.add(s.room);
  }
  for (const e of doc.edges) {
    if ((e.deck ?? 0) !== 0 || G.edgeTypes[e.type].exterior) continue;
    for (const [p, q] of edgeUnitSegments(e.a, e.b)) {
      edgeKeys.add(unitEdgeKey(p, q));
    }
  }

  // Exterior airlock/cargo openings mark their rooms as airlocks; logic-wired doors lock their rooms against move/remove.
  const logicLockedRoomIds = new Set<string>();
  for (const d of interior.doors) {
    if (d.exterior) {
      if (d.rooms[0]) airlockRoomIds.add(d.rooms[0]);
      if (d.rooms[1]) airlockRoomIds.add(d.rooms[1]);
    }
  }
  const logicDoors = new Set(
    (doc.logic?.devices ?? []).flatMap((d) =>
      "door" in d && d.door ? [d.door] : [],
    ),
  );
  for (const d of interior.doors) {
    if (logicDoors.has(d.id)) {
      if (d.rooms[0]) logicLockedRoomIds.add(d.rooms[0]);
      if (d.rooms[1]) logicLockedRoomIds.add(d.rooms[1]);
    }
  }

  // Bucket interior obstacles per cell for O(1) doorway clearance checks.
  const blockedCells = new Map<
    string,
    { id: string; roomId?: string; rect: Rect }[]
  >();
  const addBlocked = (id: string, rect: Rect, roomId?: string) => {
    const x0 = Math.floor(rect[0]);
    const y0 = Math.floor(rect[1]);
    const x1 = Math.ceil(rect[2]);
    const y1 = Math.ceil(rect[3]);
    for (let x = x0; x < x1; x++) {
      for (let y = y0; y < y1; y++) {
        const k = `${x},${y}`;
        let list = blockedCells.get(k);
        if (!list) {
          list = [];
          blockedCells.set(k, list);
        }
        list.push({ id, roomId, rect });
      }
    }
  };

  for (const f of doc.fixtures ?? []) {
    const r = fixtureRect(f);
    const owner = deckRooms.find((rm) => rectCenterInside(r, rm.rect))?.id;
    addBlocked(f.id, r, owner);
  }
  const bunkRoomCounts = new Map<string, number>();
  let helmRoomId: string | undefined;
  const helm = helmOf(doc, catalog);
  for (const m of doc.mounts) {
    if (m.attach !== "interior") continue;
    const spec = catalog.get(m.component);
    if (!spec) continue;
    const placed = placeMount(m, spec, geoms, doc);
    const owner = deckRooms.find((rm) =>
      rectCenterInside(placed.rect, rm.rect),
    )?.id;
    if (helm && m.id === helm.id) helmRoomId = owner;
    if ((spec.berths ?? 0) > 0 && owner) {
      bunkRoomCounts.set(owner, (bunkRoomCounts.get(owner) ?? 0) + 1);
    }
    for (const r of [
      ...mountOccupiedRects(placed),
      ...mountClearanceRects(placed),
    ])
      addBlocked(m.id, r, owner);
  }
  for (const r of deckRooms) {
    if (r.cargoGrid) addBlocked(`cargo:${r.id}`, r.cargoGrid, r.id);
  }
  for (const b of taken.buttons) addBlocked(b.id, b.rect);
  for (const z of taken.zones) {
    if (z.id === "pilot-approach" || z.id === WAKE_ZONE_ID)
      addBlocked(z.id, z.rect);
  }

  // Room connectivity graph over interior doors and open edges.
  const adjacency = new Map<string, Set<string>>();
  const link = (a: string | null | undefined, b: string | null | undefined) => {
    if (!a || !b || a === b) return;
    if (!adjacency.has(a)) adjacency.set(a, new Set());
    if (!adjacency.has(b)) adjacency.set(b, new Set());
    adjacency.get(a)!.add(b);
    adjacency.get(b)!.add(a);
  };
  for (const d of interior.doors) link(d.rooms[0], d.rooms[1]);
  for (const e of doc.edges) {
    if ((e.deck ?? 0) !== 0 || e.type !== "open") continue;
    for (const [p, q] of edgeUnitSegments(e.a, e.b)) {
      const [c1, c2] = cellSidesOfSegment(p, q);
      link(
        cellRoom.get(`${c1[0]},${c1[1]}`)?.id,
        cellRoom.get(`${c2[0]},${c2[1]}`)?.id,
      );
    }
  }

  const analysis: RoomAnalysis = {
    fullHullCells,
    freeHullCells,
    cellRoom,
    edgeKeys,
    blockedCells,
    airlockRoomIds,
    logicLockedRoomIds,
    canopyRoomIds,
    adjacency,
    helmRoomId,
    bunkRoomCounts,
  };
  roomAnalyses.set(doc, { catalog, analysis });
  return analysis;
}

const NEIGHBOR_PRIORITY: Readonly<Record<RoomTypeId, number>> = {
  corridor: 0,
  lounge: 1,
  galley: 2,
  cargo: 3,
  workshop: 4,
  hydro: 5,
  quarters: 6,
  medbay: 7,
  engineering: 8,
  armory: 9,
  bridge: 10,
  cockpit: 11,
  airlock: 99,
};

/** Checks if all remaining deck-0 rooms stay reachable from the bridge/anchor without `removedRoomId`. */
function disconnectedAfterRemoving(
  doc: ShipPrefabDocumentV1,
  analysis: RoomAnalysis,
  removedRoomId: string,
): PrefabRoom | undefined {
  const remaining = doc.rooms.filter(
    (r) => (r.deck ?? 0) === 0 && r.id !== removedRoomId,
  );
  if (remaining.length <= 1) return undefined;
  const anchor =
    remaining.find((r) => G.roomTypes[r.type].control) ?? remaining[0]!;
  const seen = new Set<string>([anchor.id]);
  const queue: string[] = [anchor.id];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const next of analysis.adjacency.get(cur) ?? []) {
      if (next === removedRoomId || seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return remaining.find((r) => !seen.has(r.id));
}

function checkRoomPlacement(
  doc: ShipPrefabDocumentV1,
  rect: Rect,
  ownObstacles: readonly Rect[],
  catalog: Catalog,
  profile: VesselProfile,
  ignoreRoomId?: string,
  door?: readonly [number, number],
  special: {
    /** The bow has slopes: a bridge covers them too. */
    slopes?: true;
    /** The only walls that may hold the door, each with the button beside it. */
    doors?: ReadonlyMap<string, readonly LockButton[]>;
  } = {},
): RoomStampCheck & { readonly hallButton?: WallSpot } {
  const a = roomAnalysisOf(doc, catalog);
  const plan = profile.withinPlan && vesselPlan(doc);
  if (plan && outsidePlan(plan, rect)) {
    return {
      ok: false,
      rect,
      problem: {
        code: "plan.outside",
        text: `Outside your plan of ${plan.length} × ${plan.width} m`,
      },
    };
  }
  const [x0, y0, x1, y1] = rect;
  for (let x = x0; x < x1; x++) {
    for (let y = y0; y < y1; y++) {
      const k = `${x},${y}`;
      if (!a.fullHullCells.has(k)) {
        if (special.slopes) continue;
        return {
          ok: false,
          rect,
          problem: {
            code: "room.outside",
            text: "A room has to stand on full hull tiles",
          },
        };
      }
      const existing = a.cellRoom.get(k);
      if (existing && existing.id !== ignoreRoomId) {
        return {
          ok: false,
          rect,
          problem: {
            code: "room.overlap",
            text: `Overlaps ${existing.label}`,
          },
        };
      }
    }
  }

  if (!special.doors && !doc.rooms.some((r) => (r.deck ?? 0) === 0))
    return { ok: true, rect };

  // Scan the perimeter for valid 1 m shared walls with adjacent rooms for an automatic door.
  let touchedAnyNonAirlock = false;
  const blockers = new Set<string>();
  let blockedBySelfOnly = false;
  let touchedAirlockOnly = false;
  interface DoorCandidate {
    a: [number, number];
    b: [number, number];
    neighbor: PrefabRoom;
    centerDist: number;
    button?: WallSpot;
  }
  const candidates: DoorCandidate[] = [];
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;

  const trySegment = (
    sa: [number, number],
    sb: [number, number],
    insideCell: [number, number],
    outsideCell: [number, number],
  ) => {
    const outKey = `${outsideCell[0]},${outsideCell[1]}`;
    const neighbor = a.cellRoom.get(outKey);
    if (!neighbor || neighbor.id === ignoreRoomId) return;
    const buttons = special.doors?.get(unitEdgeKey(sa, sb));
    if (special.doors && !buttons) return;
    if (a.airlockRoomIds.has(neighbor.id)) {
      touchedAirlockOnly = true;
      return;
    }
    touchedAnyNonAirlock = true;
    // Ignore old edges of the moved room, reject existing edges on other room walls.
    if (!ignoreRoomId && a.edgeKeys.has(unitEdgeKey(sa, sb))) return;
    const outApproach = doorApproachForSide(sa, sb, outsideCell);
    const neighborBlockers = a.blockedCells.get(outKey);
    const inTheWay = neighborBlockers?.find(
      (b) => b.roomId !== ignoreRoomId && planRectsOverlap(b.rect, outApproach),
    );
    if (inTheWay) {
      blockers.add(inTheWay.id);
      return;
    }
    const inApproach = doorApproachForSide(sa, sb, insideCell);
    if (ownObstacles.some((obs) => planRectsOverlap(obs, inApproach))) {
      blockedBySelfOnly = true;
      return;
    }
    const button = buttons?.find(({ cell, approach }) => {
      const k = cell.join();
      return (
        a.cellRoom.has(k) &&
        !a.airlockRoomIds.has(a.cellRoom.get(k)!.id) &&
        !a.blockedCells.get(k)?.some((b) => planRectsOverlap(b.rect, approach))
      );
    });
    if (buttons && !button) return;
    const mx = (sa[0] + sb[0]) / 2;
    const my = (sa[1] + sb[1]) / 2;
    candidates.push({
      ...(button ? { button: button.spot } : {}),
      a: sa,
      b: sb,
      neighbor,
      centerDist: Math.hypot(mx - cx, my - cy),
    });
  };

  for (let x = x0; x < x1; x++) {
    trySegment([x, y0], [x + 1, y0], [x, y0], [x, y0 - 1]);
    trySegment([x, y1], [x + 1, y1], [x, y1 - 1], [x, y1]);
  }
  for (let y = y0; y < y1; y++) {
    trySegment([x0, y], [x0, y + 1], [x0, y], [x0 - 1, y]);
    trySegment([x1, y], [x1, y + 1], [x1 - 1, y], [x1, y]);
  }

  if (!candidates.length) {
    return {
      ok: false,
      rect,
      problem: special.doors
        ? {
            code: "room.lock-door",
            text: touchedAnyNonAirlock
              ? "Something blocks the inner door of the airlock or the button beside it"
              : "The inner door of the airlock has to open into a room. Turn it (R), or place a room beside it first",
          }
        : blockedBySelfOnly
          ? {
              code: "room.door-blocked",
              text: "Turn this room (R) so its doorway faces the neighbouring room",
            }
          : touchedAnyNonAirlock
            ? {
                code: "room.door-blocked",
                text: doorwayText(doc, catalog, blockers),
              }
            : touchedAirlockOnly
              ? {
                  code: "room.airlock-only",
                  text: "Connect rooms to a corridor or cabin, not directly to the airlock",
                }
              : {
                  code: "room.disconnected",
                  text: "A room must touch an existing room so a door can open into it",
                },
    };
  }

  candidates.sort((p, q) => {
    const prio =
      NEIGHBOR_PRIORITY[p.neighbor.type] - NEIGHBOR_PRIORITY[q.neighbor.type];
    if (prio !== 0) return prio;
    if (Math.abs(p.centerDist - q.centerDist) > 1e-6)
      return p.centerDist - q.centerDist;
    return p.a[0] - q.a[0] || p.a[1] - q.a[1];
  });
  const best =
    (door &&
      candidates.find(
        ({ a: [ax, ay], b: [bx, by] }) =>
          ax + bx === 2 * door[0] && ay + by === 2 * door[1],
      )) ||
    candidates[0]!;
  return {
    ok: true,
    rect,
    door: {
      a: best.a,
      b: best.b,
      neighborId: best.neighbor.id,
      neighborLabel: best.neighbor.label,
    },
    ...(best.button ? { hallButton: best.button } : {}),
  };
}

/** A bridge fills the bow of its own hull, once. */
function bowProblem(
  doc: ShipPrefabDocumentV1,
  stamp: ShipRoomStamp,
  at: readonly [number, number],
  turn: Turn,
): string | undefined {
  const bow = stamp.bow!;
  if (doc.id !== bow.hull) return "This bridge belongs to another hull";
  if (doc.rooms.some((r) => G.roomTypes[r.type].control))
    return "The ship has a bridge already";
  if (turn !== "fore" || at[0] !== bow.at[0] || at[1] !== bow.at[1])
    return `The ${stamp.name.toLowerCase()} goes into the bow of the ship`;
  const outer = cachedVolumeGeoms(doc).find(
    (g) => g.volume.kind === "hull" && g.volume.deck === 0,
  )?.outline?.outer;
  const glass = glassOf(stamp, "probe");
  return outer &&
    glass.every(
      (e) => canopySegments({ ...doc, edges: [e] }, ccw(outer)).length,
    )
    ? undefined
    : `The bow of the hull has to be as it was for the ${stamp.name.toLowerCase()}`;
}

interface LockButton {
  readonly cell: readonly [number, number];
  readonly approach: Rect;
  readonly spot: WallSpot;
}

/** Everything about an airlock that follows from where it stands and how it is turned. */
function lockPlaceOf(
  { lock, size: [w, h] }: ShipRoomStamp,
  at: readonly [number, number],
  turn: Turn,
) {
  const q = turnQuarterSteps(turn),
    spot = (x: number, y: number): [number, number] => {
      const [px, py] = rotateLocalRect([x, y, x, y], w, h, q);
      return [at[0] + px, at[1] + py];
    },
    box = (rect: Rect): Rect =>
      translateLocalRect(rotateLocalRect(rect, w, h, q), at[0], at[1]),
    outward = rotateFaceNormal("starboard", q);
  /** The inner door is in any other wall: `n` metres long, `at` along it, `out` of it by so much. */
  const wall = (
    n: number,
    normal: Turn,
    on: (at: number, out: number) => [number, number],
  ) => {
    const area = (a: number, b: number, out: number) => {
      const [p, r] = [on(a, 0), on(b, out)];
      return box([
        Math.min(p[0], r[0]),
        Math.min(p[1], r[1]),
        Math.max(p[0], r[0]),
        Math.max(p[1], r[1]),
      ]);
    };
    const button = (i: number): LockButton => {
      const [x, y] = area(i, i + 1, 1);
      return {
        cell: [x, y],
        approach: area(i + 0.2, i + 0.8, 0.9),
        spot: {
          at: spot(...on(i + 0.5, 0)),
          normal: rotateFaceNormal(normal, q),
        },
      };
    };
    return Array.from({ length: n }, (_, i): [string, LockButton[]] => [
      unitEdgeKey(spot(...on(i, 0)), spot(...on(i + 1, 0))),
      [i - 1, i + 1].filter((k) => k >= 0 && k < n).map(button),
    ]);
  };
  return {
    place: {
      component: lock!.outer,
      outer: { at: spot(lock!.outerAt, 0), normal: outward },
      hullButton: { at: spot(lock!.buttonAt, 0), normal: outward },
    },
    /** Just outside of the hull along the whole outer side, and where a station docks its collar. */
    outside: [
      ...Array.from({ length: w * 4 }, (_, i) => [(i + 0.5) / 4, -0.2]),
      ...[-0.9, 0, 0.9].flatMap((x) =>
        Array.from(
          { length: Math.ceil(STATION_DOCKING.collarMinM * 2) },
          (_, i) => [lock!.outerAt + x, -(i + 0.5) / 2],
        ),
      ),
    ].map(([x, y]) => spot(x!, y!)),
    doors: new Map([
      ...wall(w, "port", (at, out) => [at, h + out]),
      ...wall(h, "aft", (at, out) => [-out, at]),
      ...wall(h, "fore", (at, out) => [w + out, at]),
    ]),
  };
}

/** O(w × h) check for stamping a predefined room at integer corner `at` with orientation `turn` (#940). */
export function roomStampCheck(
  doc: ShipPrefabDocumentV1,
  stamp: ShipRoomStamp,
  at: readonly [number, number],
  turn: Turn,
  catalog: Catalog,
  profile: VesselProfile = PLAYER_PROFILE,
  door?: readonly [number, number],
): RoomStampCheck {
  const [rw, rh] = roomStampSize(stamp, turn);
  const rect: Rect = [at[0], at[1], at[0] + rw, at[1] + rh];
  const built = buildStampedRoom(stamp, "__probe", at, turn, catalog);
  const ownObstacles: Rect[] = [
    ...built.fixtures.map(fixtureRect),
    ...built.mounts.flatMap((m) => {
      const p = placeMount(m, catalog.get(m.component), [], doc);
      return [...mountOccupiedRects(p), ...mountClearanceRects(p)];
    }),
  ];
  const refuse = (code: string, text: string): RoomStampCheck => ({
    ok: false,
    rect,
    problem: { code, text },
  });
  const wrongBow = stamp.bow && bowProblem(doc, stamp, at, turn);
  if (wrongBow) return refuse("room.bow", wrongBow);
  const lock = stamp.lock && lockPlaceOf(stamp, at, turn);
  const res = checkRoomPlacement(
    doc,
    rect,
    ownObstacles,
    catalog,
    profile,
    undefined,
    door,
    {
      ...(stamp.bow ? { slopes: true as const } : {}),
      ...(lock ? { doors: lock.doors } : {}),
    },
  );
  if (!res.ok || !lock) return res;
  if (
    cachedVolumeGeoms(doc).some(
      ({ outline, z }) =>
        outline &&
        z[0] < G.deck.wallTopTexels &&
        z[1] > 0 &&
        lock.outside.some(([x, y]) => insideOutline(outline, x, y)),
    )
  )
    return refuse(
      "room.lock-hull",
      "The outer door of the airlock needs a straight side of the hull with free space before it. Turn it (R)",
    );
  return {
    ...res,
    lock: { ...lock.place, hallButton: res.hallButton! },
  };
}

/** O(w × h + R) check for moving an existing deck-0 room to integer corner `at` with orientation `turn` (#940). */
export function roomMoveCheck(
  doc: ShipPrefabDocumentV1,
  roomId: string,
  at: readonly [number, number],
  turn: Turn,
  catalog: Catalog,
  profile: VesselProfile = PLAYER_PROFILE,
  door?: readonly [number, number],
): RoomStampCheck {
  const room = doc.rooms.find((r) => r.id === roomId && (r.deck ?? 0) === 0);
  if (!room) {
    return {
      ok: false,
      rect: [at[0], at[1], at[0] + 1, at[1] + 1],
      problem: { code: "room.gone", text: "This room is not there" },
    };
  }
  const a = roomAnalysisOf(doc, catalog);
  const prevTurn = room.stampTurn ?? "fore";
  const q = ((turnQuarterSteps(turn) - turnQuarterSteps(prevTurn) + 4) % 4) as
    0 | 1 | 2 | 3;
  const [ox0, oy0, ox1, oy1] = room.rect;
  const ow = ox1 - ox0;
  const oh = oy1 - oy0;
  const [nw, nh] = q % 2 === 1 ? [oh, ow] : [ow, oh];
  const rect: Rect = [at[0], at[1], at[0] + nw, at[1] + nh];

  if (a.airlockRoomIds.has(room.id) || a.logicLockedRoomIds.has(room.id)) {
    return {
      ok: false,
      rect,
      problem: {
        code: "room.fixed",
        text: "This room holds the ship's airlock",
      },
    };
  }
  if (a.canopyRoomIds.has(room.id)) {
    return {
      ok: false,
      rect,
      problem: {
        code: "room.fixed",
        text: "This room has a hull window",
      },
    };
  }
  const cut = disconnectedAfterRemoving(doc, a, room.id);
  if (cut) {
    return {
      ok: false,
      rect,
      problem: {
        code: "room.disconnects",
        text: `Moving ${room.label} would cut off ${cut.label} from the rest of the ship`,
      },
    };
  }
  const ownObstacles: Rect[] = [];
  for (const f of doc.fixtures ?? []) {
    const r = fixtureRect(f);
    if (!rectCenterInside(r, room.rect)) continue;
    ownObstacles.push(
      translateLocalRect(
        rotateLocalRect(
          [r[0] - ox0, r[1] - oy0, r[2] - ox0, r[3] - oy0],
          ow,
          oh,
          q,
        ),
        at[0],
        at[1],
      ),
    );
  }
  for (const m of doc.mounts) {
    if (m.attach !== "interior") continue;
    const spec = catalog.get(m.component);
    const p = placeMount(m, spec, [], doc);
    if (!rectCenterInside(p.rect, room.rect)) continue;
    for (const r of [...mountOccupiedRects(p), ...mountClearanceRects(p)]) {
      ownObstacles.push(
        translateLocalRect(
          rotateLocalRect(
            [r[0] - ox0, r[1] - oy0, r[2] - ox0, r[3] - oy0],
            ow,
            oh,
            q,
          ),
          at[0],
          at[1],
        ),
      );
    }
  }
  return checkRoomPlacement(
    doc,
    rect,
    ownObstacles,
    catalog,
    profile,
    room.id,
    door,
  );
}

/** Walls and doors as the tools of the ship builder see them (#1494). */
export const wallAt = (
  doc: ShipPrefabDocumentV1,
  catalog: Catalog,
  a: WallPoint,
  b: WallPoint,
) => wallStretch(doc, roomAnalysisOf(doc, catalog), [a, b]);
export const roomOnTile = (
  doc: ShipPrefabDocumentV1,
  catalog: Catalog,
  x: number,
  y: number,
) => roomAnalysisOf(doc, catalog).cellRoom.get(`${x},${y}`);

/** Middle of the door a stamped or moved room was given, so that a replay opens the same one. */
export function roomDoorOf(
  doc: ShipPrefabDocumentV1,
  roomId: string,
): [number, number] | undefined {
  const edge = doc.edges.find(({ id }) => id.startsWith(roomId + "-d-"));
  return edge && [(edge.a[0] + edge.b[0]) / 2, (edge.a[1] + edge.b[1]) / 2];
}

/** O(R) plain-words check whether an existing deck-0 room can be removed cleanly (#940). */
export function roomRemoveReason(
  doc: ShipPrefabDocumentV1,
  roomId: string,
  catalog: Catalog,
  profile: VesselProfile = PLAYER_PROFILE,
): VesselProblem | undefined {
  const room = doc.rooms.find((r) => r.id === roomId && (r.deck ?? 0) === 0);
  if (!room) return { code: "room.gone", text: "This room is not there" };
  const a = roomAnalysisOf(doc, catalog);
  const { unbuilt } = profile;
  if (
    !unbuilt &&
    G.roomTypes[room.type].control &&
    doc.rooms.filter(
      (r) =>
        (r.deck ?? 0) === 0 && r.id !== roomId && G.roomTypes[r.type].control,
    ).length === 0
  ) {
    return {
      code: "room.control",
      text: "The ship needs a bridge or cockpit room",
    };
  }
  const holdsLock = a.airlockRoomIds.has(room.id);
  if (holdsLock ? !unbuilt : a.logicLockedRoomIds.has(room.id)) {
    return {
      code: "room.fixed",
      text: holdsLock
        ? "This room holds the ship's airlock"
        : `The airlock opens into this room${unbuilt ? ". Take the airlock out first" : ""}`,
    };
  }
  if (a.helmRoomId === room.id && !unbuilt) {
    return {
      code: "room.helm",
      text: "Move the helm out of this room first",
    };
  }
  if (doc.wakeBeside) {
    const wakeMount = doc.mounts.find((m) => m.id === doc.wakeBeside);
    if (wakeMount && wakeMount.attach === "interior") {
      const p = placeMount(
        wakeMount,
        catalog.get(wakeMount.component),
        [],
        doc,
      );
      if (rectCenterInside(p.rect, room.rect)) {
        const otherBunks = [...a.bunkRoomCounts.entries()].some(
          ([rid, count]) => rid !== room.id && count > 0,
        );
        if (!otherBunks) {
          return {
            code: "wake.bunk",
            text: "People wake in this room. Place a bunk in another room first",
          };
        }
      }
    }
  }
  const cut = disconnectedAfterRemoving(doc, a, room.id);
  if (cut) {
    return {
      code: "room.disconnects",
      text: `Removing ${room.label} would cut off ${cut.label} from the rest of the ship`,
    };
  }
  return undefined;
}

/** Fast cached check whether at least one valid free hull spot exists for this room stamp (stops at first hit). */
export function hasRoomStampSpot(
  doc: ShipPrefabDocumentV1,
  stamp: ShipRoomStamp,
  catalog: Catalog,
  profile: VesselProfile = PLAYER_PROFILE,
): boolean {
  const key = `${catalog.revision}|${profile.withinPlan ? 1 : 0}|${stamp.id}`;
  let byDoc = roomSpotCache.get(doc);
  if (!byDoc) {
    byDoc = new Map();
    roomSpotCache.set(doc, byDoc);
  }
  const hit = byDoc.get(key);
  if (hit !== undefined) return hit;

  if (stamp.bow) {
    const { ok } = roomStampCheck(
      ...([doc, stamp, stamp.bow.at, "fore", catalog, profile] as const),
    );
    byDoc.set(key, ok);
    return ok;
  }
  const a = roomAnalysisOf(doc, catalog);
  const minCells = stamp.size[0] * stamp.size[1];
  if (a.freeHullCells.length < minCells) {
    byDoc.set(key, false);
    return false;
  }
  const freeSet = new Set(a.freeHullCells.map(([x, y]) => `${x},${y}`));
  const turns: readonly Turn[] = ["fore", "port", "aft", "starboard"];
  for (const turn of turns) {
    const [rw, rh] = roomStampSize(stamp, turn);
    const tried = new Set<string>();
    for (const [fx, fy] of a.freeHullCells) {
      // Only consider origins where at least one cell covers (fx, fy) and fits free cells.
      for (let ox = fx - rw + 1; ox <= fx; ox++) {
        for (let oy = fy - rh + 1; oy <= fy; oy++) {
          const ok = `${ox},${oy}`;
          if (tried.has(ok)) continue;
          tried.add(ok);
          let allFree = true;
          for (let dx = 0; dx < rw && allFree; dx++) {
            for (let dy = 0; dy < rh; dy++) {
              if (!freeSet.has(`${ox + dx},${oy + dy}`)) {
                allFree = false;
                break;
              }
            }
          }
          if (!allFree) continue;
          if (roomStampCheck(doc, stamp, [ox, oy], turn, catalog, profile).ok) {
            byDoc.set(key, true);
            return true;
          }
        }
      }
    }
  }
  byDoc.set(key, false);
  return false;
}

/** Free full deck-0 hull cells where rooms can stand (optionally treating `ignoreRoomId` as free). */
export function roomFreeHullCells(
  doc: ShipPrefabDocumentV1,
  catalog: Catalog,
  ignoreRoomId?: string,
): [number, number][] {
  const a = roomAnalysisOf(doc, catalog);
  if (!ignoreRoomId) return a.freeHullCells.map(([x, y]) => [x, y]);
  const out: [number, number][] = a.freeHullCells.map(([x, y]) => [x, y]);
  const room = doc.rooms.find(
    (r) => r.id === ignoreRoomId && (r.deck ?? 0) === 0,
  );
  if (room) {
    for (let x = Math.floor(room.rect[0]); x < Math.ceil(room.rect[2]); x++) {
      for (let y = Math.floor(room.rect[1]); y < Math.ceil(room.rect[3]); y++) {
        if (a.fullHullCells.has(`${x},${y}`)) out.push([x, y]);
      }
    }
  }
  return out;
}
