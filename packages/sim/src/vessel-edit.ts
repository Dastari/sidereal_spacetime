import {
  FACE_NORMALS,
  insideOutline,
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

/** Every piece of a design, for lists, for drawing and for picking. */
export function vesselPieces(
  doc: ShipPrefabDocumentV1,
  catalog: Catalog,
): VesselPiece[] {
  const geoms = doc.volumes.map(volumeGeometry);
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
    const interior = deriveInterior(doc, 0, catalog);
    return {
      run,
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
  const { run, interior, taken } = benchOf(doc, catalog);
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
  const bodies = newMounts
    .filter((m) => m.attach === "interior" && catalog.get(m.component))
    .flatMap((m) => {
      const own = placeMount(m, catalog.get(m.component), [], doc);
      return [...mountOccupiedRects(own), ...mountClearanceRects(own)].map(
        (rect) => ({ id: m.id, rect }),
      );
    });
  // The floor in front of the helm and beside the bunk goes with them.
  const chair = prefabPilotChair(all, catalog);
  const helm = helmOf(all, catalog);
  const own = [
    ...(helm
      ? deckApproachZones(
          [],
          chair?.at ?? placeMount(helm, catalog.get(helm.component), []).anchor,
          () => false,
        )
      : []),
    ...storageExclusions(
      { ...all, logic: undefined },
      { ...interior, doors: [], station: null },
      0,
      catalog,
    ).zones,
  ];
  const zones = [
    ...taken.zones.filter((z) => !own.some((o) => o.id === z.id)),
    ...own,
  ];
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
      const geoms = doc.volumes.map(volumeGeometry);
      const tile = doc.mountTiles?.find((t) => t.id === m.tile);
      const others = all.mounts.filter((x) => x.id !== m.id);
      for (const i of [
        ...validateMount(doc, m, catalog, geoms, others),
        ...(tile
          ? validateMountTile(all, tile, catalog, geoms).filter(
              (x) => x.severity === "error",
            )
          : []),
      ])
        said.push(say(all, i, m.id, name, catalog));
      if (engineExhaustBlocked(all, m, catalog))
        said.push({
          code: "engine.exhaust-blocked",
          text: `${name} exhaust is blocked by the hull`,
          piece: m.id,
        });
    });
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
      const hullIdx = w.doc.volumes.findIndex(
        (v) => v.kind === "hull" && v.deck === 0,
      );
      if (hullIdx < 0)
        throw new Refused("hull.missing", "This ship has no deck hull");
      const plan = w.profile.withinPlan && vesselPlan(w.doc);
      if (plan && outsidePlan(plan, [x, y, x + 1, y + 1]))
        throw new Refused(
          "plan.outside",
          `Outside your plan of ${plan.length} × ${plan.width} m`,
        );
      const hull = w.doc.volumes[hullIdx]!;
      const cellKey = (cx: number, cy: number) => `${cx},${cy}`;
      const existingCells = new Set(hull.tiles.map((t) => cellKey(t.x, t.y)));
      if (existingCells.has(cellKey(x, y)))
        throw new Refused("hull.occupied", "A hull tile already stands here");
      const otherHit = w.doc.volumes.some(
        (v, idx) =>
          idx !== hullIdx && v.tiles.some((t) => t.x === x && t.y === y),
      );
      if (otherHit)
        throw new Refused(
          "hull.occupied",
          "Another part of the hull stands here",
        );
      const touches = [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ].some(([nx, ny]) => existingCells.has(cellKey(nx!, ny!)));
      if (!touches)
        throw new Refused(
          "hull.disconnected",
          "A hull tile must touch the rest of the hull",
        );
      const nextHull = {
        ...hull,
        tiles: [
          ...hull.tiles,
          {
            shape: "square" as const,
            x,
            y,
            rot: 0 as const,
            reflected: false,
          },
        ],
      };
      const geom = volumeGeometry(nextHull);
      if (!geom.outline || geom.outline.holes.length > 0)
        throw new Refused(
          "hull.not-closed",
          "The hull must stay one closed shape with no holes",
        );
      w.doc = {
        ...w.doc,
        volumes: swapped(w.doc.volumes, hullIdx, 1, nextHull),
      };
      undo({ do: "hull-remove", cell: [x, y] });
      return;
    }
    case "hull-remove": {
      const [x, y] = c.cell;
      const hullIdx = w.doc.volumes.findIndex(
        (v) => v.kind === "hull" && v.deck === 0,
      );
      if (hullIdx < 0)
        throw new Refused("hull.missing", "This ship has no deck hull");
      const hull = w.doc.volumes[hullIdx]!;
      const tileIdx = hull.tiles.findIndex((t) => t.x === x && t.y === y);
      if (tileIdx < 0)
        throw new Refused("hull.empty", "There is no hull tile here to remove");
      if (hull.tiles.length <= 1)
        throw new Refused(
          "hull.not-closed",
          "The ship cannot lose its last hull tile",
        );
      const inRoom = w.doc.rooms.some(
        (r) =>
          (r.deck ?? 0) === 0 &&
          x >= r.rect[0] &&
          x < r.rect[2] &&
          y >= r.rect[1] &&
          y < r.rect[3],
      );
      if (inRoom) throw new Refused("hull.room", "A room stands on this tile");
      const nextTiles = swapped(hull.tiles, tileIdx, 1);
      // Verify remaining tiles stay 4-connected and closed with no holes.
      const cellKey = (cx: number, cy: number) => `${cx},${cy}`;
      const remaining = new Set(nextTiles.map((t) => cellKey(t.x, t.y)));
      const seen = new Set<string>();
      const queue: [number, number][] = [[nextTiles[0]!.x, nextTiles[0]!.y]];
      seen.add(cellKey(queue[0]![0], queue[0]![1]));
      while (queue.length) {
        const [cx, cy] = queue.shift()!;
        for (const [nx, ny] of [
          [cx + 1, cy],
          [cx - 1, cy],
          [cx, cy + 1],
          [cx, cy - 1],
        ]) {
          const k = cellKey(nx!, ny!);
          if (remaining.has(k) && !seen.has(k)) {
            seen.add(k);
            queue.push([nx!, ny!]);
          }
        }
      }
      if (seen.size !== remaining.size)
        throw new Refused(
          "hull.not-closed",
          "Removing this tile would split the hull",
        );
      const nextHull = { ...hull, tiles: nextTiles };
      const geom = volumeGeometry(nextHull);
      if (!geom.outline || geom.outline.holes.length > 0)
        throw new Refused(
          "hull.not-closed",
          "The hull must stay one closed shape with no holes",
        );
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
  const geoms = doc.volumes.map(volumeGeometry);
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
  const geoms = doc.volumes.map(volumeGeometry);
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
  return out;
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
  const [, y0, , y1] = prefabBounds(doc.volumes.map(volumeGeometry));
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
  const geoms = doc.volumes.map(volumeGeometry);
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

  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0 : (i / (count - 1)) * 2 - 1;
    const angleRad = arc.boresightRad + t * halfRad;
    const dx = Math.cos(angleRad),
      dy = Math.sin(angleRad);
    let blockedAtM: number | null = null;
    for (let dist = 0.35; dist <= maxDist; dist += 0.25) {
      const px = arc.at[0] + dx * dist,
        py = arc.at[1] + dy * dist;
      const hitVol = geoms.some(
        (g) =>
          g.outline &&
          g.z[0] < gunZ[1] &&
          gunZ[0] < g.z[1] &&
          insideOutline(g.outline, px, py),
      );
      const hitMount =
        !hitVol &&
        otherMounts.some(
          (o) =>
            o.z[0] < gunZ[1] &&
            gunZ[0] < o.z[1] &&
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

/** Valid adjacent 1 × 1 m cells inside the hull plan where a hull tile can be added (#940). */
export function hullAddCandidates(
  doc: ShipPrefabDocumentV1,
  catalog: Catalog,
  profile: VesselProfile = PLAYER_PROFILE,
): [number, number][] {
  const hull = doc.volumes.find((v) => v.kind === "hull" && v.deck === 0);
  if (!hull) return [];
  const plan = profile.withinPlan ? vesselPlan(doc) : undefined;
  const occupied = new Set(
    doc.volumes.flatMap((v) => v.tiles.map((t) => `${t.x},${t.y}`)),
  );
  const tried = new Set<string>();
  const out: [number, number][] = [];
  for (const tile of hull.tiles) {
    const [tx, ty] = [tile.x, tile.y];
    for (const [nx, ny] of [
      [tx + 1, ty],
      [tx - 1, ty],
      [tx, ty + 1],
      [tx, ty - 1],
    ]) {
      const key = `${nx},${ny}`;
      if (occupied.has(key) || tried.has(key)) continue;
      tried.add(key);
      if (plan && outsidePlan(plan, [nx!, ny!, nx! + 1, ny! + 1])) continue;
      const test = editVessel(doc, [{ do: "hull-add", cell: [nx!, ny!] }], {
        catalog,
        profile,
      });
      if (test.ok) out.push([nx!, ny!]);
    }
  }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

/** Valid exterior 1 × 1 m hull cells outside rooms that can be removed cleanly (#940). */
export function hullRemoveCandidates(
  doc: ShipPrefabDocumentV1,
  catalog: Catalog,
  profile: VesselProfile = PLAYER_PROFILE,
): [number, number][] {
  const hull = doc.volumes.find((v) => v.kind === "hull" && v.deck === 0);
  if (!hull) return [];
  const out: [number, number][] = [];
  for (const tile of hull.tiles) {
    const [x, y] = [tile.x, tile.y];
    const inRoom = doc.rooms.some(
      (r) =>
        (r.deck ?? 0) === 0 &&
        x >= r.rect[0] &&
        x < r.rect[2] &&
        y >= r.rect[1] &&
        y < r.rect[3],
    );
    if (inRoom) continue;
    const test = editVessel(doc, [{ do: "hull-remove", cell: [x, y] }], {
      catalog,
      profile,
    });
    if (test.ok) out.push([x, y]);
  }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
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
  const geoms = doc.volumes.map(volumeGeometry);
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
  const geoms = doc.volumes.map(volumeGeometry);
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
  return out;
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
