import {
  FACE_NORMALS,
  insideOutline,
  placedTileSize,
  type FaceNormal,
} from "@sidereal/content/construction-grammar";
import { cabinPiece } from "@sidereal/content/cabin-furniture";
import { ROOM_PROPS } from "@sidereal/content/ship-furniture";
import {
  isSideGun,
  mountTileRequired,
} from "@sidereal/content/ship-mount-tiles";
import {
  FIXTURE_WALL_GAP_M,
  COMMAND_POST,
  PILOT_CHAIR,
  PREFAB_FIXTURE_DESIGNS,
  WAKE_ZONE_ID,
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
  type PrefabFixture,
  type PrefabFixtureDesign,
  type PrefabIssue,
  type PrefabMount,
  type ShipPrefabDocumentV1,
  type VolumeGeometry,
} from "@sidereal/content/ship-prefab";
import { engineExhaustBlocked } from "./ship-build-check";
import { outsidePlan, vesselPlan } from "./vessel-plan";

/**
 * The shared core of the vessel designer (developer mode, #876) and the ship builder of the
 * players (#985): a design changes only through commands of plain data, and client and server run
 * the same function. It never writes to the document it is given.
 */
export type Turn = FaceNormal;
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
  /** Add one 1 × 1 m hull tile inside the hull plan border (#940). */
  | { do: "hull-add"; cell: [number, number] }
  /** Remove one 1 × 1 m exterior hull tile outside rooms (#940). */
  | { do: "hull-remove"; cell: [number, number] };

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
const NAMES: Readonly<Record<string, string>> = {
  "shipyard.equipment.wall-locker": "Wall locker",
  "cargo.standard.medium": "Cargo crate",
  "shipyard.equipment.bridge-bank": "Bridge screens",
  [PILOT_CHAIR]: "Pilot chair",
  "shipyard.equipment.command-console": "Command console",
  "pale-studless.kitchen.standard": "Kitchen cupboard",
  ...Object.fromEntries(ROOM_PROPS.map(({ id, name }) => [id, name])),
};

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
  catalog.get(what)?.label ?? cabinPiece(what)?.name ?? NAMES[what] ?? what;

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
      if (engineExhaustBlocked(all, m, catalog, geoms))
        said.push({
          code: "engine.exhaust-blocked",
          text: `${name} exhaust is blocked by the hull`,
          piece: m.id,
        });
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
  if (isSideGun(spec))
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
const wantedFields = (o: Record<string, unknown>): Wanted => ({
  id: idText(o.id),
  what: text(o.what),
  at: spot(o.at),
  ...(o.turn === undefined ? {} : { turn: turnOf(o.turn) }),
  ...(o.on === undefined ? {} : { on: idText(o.on) }),
});

function readCommand(value: unknown): VesselCommand {
  const kind = (value as { do?: unknown } | null)?.do;
  switch (kind) {
    case "place":
      return {
        do: "place",
        ...wantedFields(
          fields(value, ["do", "id", "what", "at"], ["turn", "on"]),
        ),
      };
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
        ["turn", "on", "wake"],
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
        },
      };
    }
    case "hull-add":
    case "hull-remove": {
      const cell = spot(fields(value, ["do", "cell"]).cell);
      if (!Number.isInteger(cell[0]) || !Number.isInteger(cell[1]))
        throw new Refused("command", "A hull tile must stand on whole metres");
      return { do: kind, cell };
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
  if (w.profile.allowed && !w.profile.allowed.includes(what))
    throw new Refused(
      "profile",
      `${vesselPieceName(what, w.catalog)} is not available`,
      id,
    );
}
function newId(doc: ShipPrefabDocumentV1, id: string) {
  // A roof mount may have the name of the gun on it, as on the Wren.
  if (find(doc, id) || doc.edges.some((e) => e.id === id))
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
    if (spec && isSideGun(spec)) {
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
    case "place":
    case "restore": {
      const piece = c.do === "place" ? c : c.piece;
      newId(w.doc, piece.id);
      mayPlace(w, piece.what, piece.id);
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
        (isSideGun(spec) || spec.category === "propulsion");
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
      if (c.do === "move" && was.on !== undefined && c.on === undefined)
        throw new Refused(
          "mount.tile-required",
          "This piece needs a mount",
          c.id,
        );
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
        (isSideGun(spec) || spec.category === "propulsion");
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
      w.changed.add(c.id);
      undo({
        do: "restore",
        piece: {
          ...stored(found),
          order: found.index,
          ...(wake ? { wake: true as const } : {}),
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
      const why = hullTileReason(w.doc, "add", [x, y], w.catalog, w.profile);
      if (why) throw new Refused(why.code, why.text);
      const { hullIdx, hull } = hullAnalysisOf(w.doc, w.catalog);
      const nextHull = {
        ...hull!,
        tiles: [
          ...hull!.tiles,
          {
            shape: "square" as const,
            x,
            y,
            rot: 0 as const,
            reflected: false,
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
      const nextHull = {
        ...hull!,
        tiles: swapped(hull!.tiles, tileIdx, 1),
      };
      w.doc = {
        ...w.doc,
        volumes: swapped(w.doc.volumes, hullIdx, 1, nextHull),
      };
      undo({ do: "hull-add", cell: [x, y] });
      return;
    }
  }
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
        !MAY_LACK.has(i.code)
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
  if (!spec || !isSideGun(spec)) return [];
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
  if (!spec || !isSideGun(spec)) return false;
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
  if (!spec || !isSideGun(spec)) return [];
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
          else
            removeBlockers.set(k, {
              code: "hull.shaped",
              text: "Shaped bow and stern pieces cannot be removed one tile at a time",
            });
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
    const touchingHull = new Set<string>();
    for (const t of v.tiles) {
      const [w, h] = placedTileSize(t);
      for (let dx = 0; dx < w; dx++) {
        for (let dy = 0; dy < h; dy++) {
          const cx = t.x + dx;
          const cy = t.y + dy;
          otherVolumeCells.add(`${cx},${cy}`);
          for (const [ox, oy] of DIRS4) {
            const nk = `${cx + ox},${cy + oy}`;
            if (hullTileAt.has(nk)) touchingHull.add(nk);
          }
        }
      }
    }
    // Any hull tile that is the sole attachment for a wing/plate must stay.
    if (touchingHull.size === 1) {
      const [only] = touchingHull;
      const [hx, hy] = only!.split(",").map(Number) as [number, number];
      blockRemove(
        hx,
        hy,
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
    articulationPoints,
    outsideAir,
    removeBlockers,
    addBlockers,
  };
  hullAnalyses.set(doc, { catalog, analysis });
  return analysis;
}

/** O(1) plain-words check for adding or removing a single 1 x 1 m hull tile (#940). */
export function hullTileReason(
  doc: ShipPrefabDocumentV1,
  mode: "add" | "remove",
  cell: readonly [number, number],
  catalog: Catalog,
  profile: VesselProfile = PLAYER_PROFILE,
): VesselProblem | undefined {
  const [x, y] = cell;
  const a = hullAnalysisOf(doc, catalog);
  if (a.hullIdx < 0 || !a.hull)
    return { code: "hull.missing", text: "This ship has no deck hull" };
  const key = `${x},${y}`;

  if (mode === "add") {
    const plan = profile.withinPlan && vesselPlan(doc);
    if (plan && outsidePlan(plan, [x, y, x + 1, y + 1]))
      return {
        code: "plan.outside",
        text: `Outside your plan of ${plan.length} × ${plan.width} m`,
      };
    if (a.hullTileAt.has(key))
      return { code: "hull.occupied", text: "A hull tile already stands here" };
    if (a.otherVolumeCells.has(key))
      return {
        code: "hull.occupied",
        text: "Another part of the hull stands here",
      };
    const addBlock = a.addBlockers.get(key);
    if (addBlock) return addBlock;
    // Must touch an existing solid edge of the deck-0 hull outline (not just a diagonal slope corner).
    const outline = a.hullGeom?.outline;
    const touchesFullEdge = DIRS4.some(([dx, dy]) => {
      if (!a.hullTileAt.has(`${x + dx},${y + dy}`)) return false;
      if (!outline) return true;
      const ex = x + 0.5 + dx * 0.55;
      const ey = y + 0.5 + dy * 0.55;
      return (
        insideOutline(outline, ex, ey) &&
        insideOutline(outline, ex - dy * 0.35, ey + dx * 0.35) &&
        insideOutline(outline, ex + dy * 0.35, ey - dx * 0.35)
      );
    });
    if (!touchesFullEdge)
      return {
        code: "hull.disconnected",
        text: "A hull tile must touch a straight side of the hull",
      };
    // Only run volumeGeometry when adding this tile bridges two separate hull runs (potential hole).
    if (hullRunsInRing8(a.hullTileAt, x, y) >= 2) {
      const geom = volumeGeometry({
        ...a.hull,
        tiles: [
          ...a.hull.tiles,
          { shape: "square", x, y, rot: 0, reflected: false },
        ],
      });
      if (!geom.outline || geom.outline.holes.length > 0)
        return {
          code: "hull.not-closed",
          text: "The hull must stay one closed shape with no holes",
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
  const remBlock = a.removeBlockers.get(key);
  if (remBlock) return remBlock;
  if (a.articulationPoints.has(key))
    return {
      code: "hull.not-closed",
      text: "Removing this tile would split the hull",
    };
  const touchesAir = DIRS4.some(([dx, dy]) =>
    a.outsideAir.has(`${x + dx},${y + dy}`),
  );
  if (!touchesAir)
    return {
      code: "hull.not-closed",
      text: "The hull must stay one closed shape with no holes",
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
  }
  return undefined;
}

const hullCandidateCache = new WeakMap<
  ShipPrefabDocumentV1,
  Map<string, readonly [number, number][]>
>();

/** Valid adjacent 1 × 1 m cells inside the hull plan where a hull tile can be added (#940). */
export function hullAddCandidates(
  doc: ShipPrefabDocumentV1,
  catalog: Catalog,
  profile: VesselProfile = PLAYER_PROFILE,
): [number, number][] {
  const cacheKey = `add|${catalog.revision}|${profile.withinPlan ? 1 : 0}`;
  let byDoc = hullCandidateCache.get(doc);
  if (!byDoc) {
    byDoc = new Map();
    hullCandidateCache.set(doc, byDoc);
  }
  const hit = byDoc.get(cacheKey);
  if (hit) return hit.map(([x, y]) => [x, y]);

  const a = hullAnalysisOf(doc, catalog);
  if (!a.hull) return [];
  const tried = new Set<string>();
  const out: [number, number][] = [];
  for (const key of a.hullTileAt.keys()) {
    const [tx, ty] = key.split(",").map(Number) as [number, number];
    for (const [dx, dy] of DIRS4) {
      const nx = tx + dx;
      const ny = ty + dy;
      const nk = `${nx},${ny}`;
      if (a.hullTileAt.has(nk) || a.otherVolumeCells.has(nk) || tried.has(nk))
        continue;
      tried.add(nk);
      if (!hullTileReason(doc, "add", [nx, ny], catalog, profile))
        out.push([nx, ny]);
    }
  }
  out.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  byDoc.set(cacheKey, out);
  return out.map(([x, y]) => [x, y]);
}

/** Valid exterior 1 × 1 m hull cells outside rooms, mounts, and walls that can be removed cleanly (#940). */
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

  const a = hullAnalysisOf(doc, catalog);
  if (!a.hull) return [];
  const out: [number, number][] = [];
  for (const key of a.squareCells) {
    const [x, y] = key.split(",").map(Number) as [number, number];
    if (!hullTileReason(doc, "remove", [x, y], catalog, profile))
      out.push([x, y]);
  }
  out.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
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
