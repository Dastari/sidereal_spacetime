import { insideOutline } from "@sidereal/content/construction-grammar";
import {
  deriveInterior,
  placeMount,
  prefabOrigin,
  prefabPilotChair,
  validateShipPrefab,
  volumeGeometry,
  type PrefabComponentCatalog,
  type PrefabIssue,
  type PrefabIssueRef,
  type PrefabMount,
  type ShipPrefabDocumentV1,
  type VolumeGeometry,
} from "@sidereal/content/ship-prefab";
import {
  canOccupyDeck,
  type DeckCollisionFrame,
} from "./construction-collision";
import { prefabWalkFrame } from "./prefab-construction";
import { prefabShipObjects } from "./prefab-deck-objects";
import { prefabBedSeats, qualifyPrefabBed } from "./prefab-seats";

type Point = readonly [number, number];
const BODY_M = 0.3;
/** Finds every way at least 0.7 m wide; a single door leaves 0.75 m. Less than a body, so that two
 * free places side by side have nothing between them. */
const STEP_M = 0.1;
const INWARD = {
  fore: [-1, 0],
  aft: [1, 0],
  port: [0, -1],
  starboard: [0, 1],
} as const;
const OUTWARD = {
  fore: [1, 0],
  aft: [-1, 0],
  port: [0, 1],
  starboard: [0, -1],
} as const;

/** Checks whether a propulsion mount's exhaust plume is clear of hull/wing volumes (#940). */
export function engineExhaustBlocked(
  ship: ShipPrefabDocumentV1,
  mount: PrefabMount,
  catalog: PrefabComponentCatalog,
  precomputedGeoms?: readonly VolumeGeometry[],
): boolean {
  if (mount.attach !== "face") return false;
  const spec = catalog.get(mount.component);
  if (!spec || spec.category !== "propulsion") return false;
  const normal = mount.normal ?? "aft";
  const [nx, ny] = OUTWARD[normal];
  const geoms = precomputedGeoms ?? ship.volumes.map(volumeGeometry);
  const place = placeMount(mount, spec, geoms, ship);
  const half = Math.max(0.15, spec.cells[0] / 2 - 0.1);
  const plumeM = Math.max(4, spec.cells[0] * 3);
  const activeVols = geoms.filter(
    (g) => g.outline && g.z[0] < place.z[1] && place.z[0] < g.z[1],
  );
  for (let dist = 0.4; dist <= plumeM; dist += 0.25) {
    for (const across of [-half, 0, half]) {
      const px = mount.at[0] + nx * dist - ny * across;
      const py = mount.at[1] + ny * dist + nx * across;
      if (
        activeVols.some(
          (g) =>
            px >= g.bounds[0] &&
            px <= g.bounds[2] &&
            py >= g.bounds[1] &&
            py <= g.bounds[3] &&
            insideOutline(g.outline!, px, py),
        )
      )
        return true;
    }
  }
  return false;
}

/** What `validateShipPrefab` only warns of, so that every ship that exists still loads, and what
 * stops a new design from being built. */
const STOPS = new Set([
  "flight.no-thrust",
  "flight.no-maneuver",
  "power.deficit",
  "heat.surplus",
]);

type Place = [i: number, j: number];
/** Every place somebody gets to on foot from `start`, on a grid of `STEP_M` over the ship. */
export function walkFrom(frame: DeckCollisionFrame, start: Point) {
  const seen = new Set<string>();
  const places: Place[] = [];
  const visit = (i: number, j: number) => {
    const key = `${i},${j}`;
    if (seen.has(key)) return;
    seen.add(key);
    const position: [number, number] = [i * STEP_M, j * STEP_M];
    const { shipId, deckId } = frame;
    if (canOccupyDeck(frame, { shipId, deckId, position }, BODY_M))
      places.push([i, j]);
  };
  const near = (n: number, by: number) => Math.round(n / STEP_M) + by;
  for (let r = 0; r <= 4 && !places.length; r++)
    for (let i = -r; i <= r && !places.length; i++)
      for (let j = -r; j <= r && !places.length; j++)
        visit(near(start[0], i), near(start[1], j));
  // Forget what was tried around the start: some of it may be reached from elsewhere.
  seen.clear();
  for (const [i, j] of places) seen.add(`${i},${j}`);
  for (let n = 0; n < places.length; n++) {
    const [i, j] = places[n];
    visit(i + 1, j);
    visit(i - 1, j);
    visit(i, j + 1);
    visit(i, j - 1);
  }
  return places.map(([i, j]): Point => [i * STEP_M, j * STEP_M]);
}

/** Fast structural/systems build checks without the 0.1 m deck walk (safe on every edit click). */
export function fastShipBuildProblems(
  ship: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): PrefabIssue[] {
  const problems: PrefabIssue[] = [];
  const stop = (code: string, message: string, ref: PrefabIssueRef) =>
    problems.push({ severity: "error", code, message, ref });
  const geoms = ship.volumes.map(volumeGeometry);

  // Closed hull check: every deck hull volume must stay a single closed shape with no holes.
  for (let i = 0; i < ship.volumes.length; i++) {
    const vol = ship.volumes[i]!;
    if (vol.kind !== "hull") continue;
    const geom = geoms[i]!;
    if (
      !geom.outline ||
      geom.outline.outer.length < 3 ||
      geom.outline.holes.length > 0
    )
      stop(
        "hull.not-closed",
        "The hull must stay one closed shape with no holes or split parts",
        { kind: "volume", id: vol.id },
      );
  }

  // Engines need free exhaust space behind their nozzles.
  for (const m of ship.mounts) {
    if (!engineExhaustBlocked(ship, m, catalog, geoms)) continue;
    const label = catalog.get(m.component)?.label ?? m.component;
    stop("engine.exhaust-blocked", `${label} exhaust is blocked by the hull`, {
      kind: "mount",
      id: m.id,
    });
  }

  // Helm console must have its pilot chair standing right in front of it.
  const hasHelm = ship.mounts.some(
    (m) =>
      m.attach === "interior" && catalog.get(m.component)?.station === "pilot",
  );
  if (!hasHelm)
    stop(
      "helm.missing",
      "The ship needs a helm console so somebody can fly it",
      { kind: "document" },
    );
  else if (!prefabPilotChair(ship, catalog))
    stop(
      "helm.no-chair",
      "The helm needs a pilot chair standing right in front of it",
      { kind: "document" },
    );

  if (!ship.mounts.some((m) => m.component.startsWith("computer-core.")))
    stop(
      "flight.no-computer",
      "Nobody can fly the ship without a computer core",
      { kind: "document" },
    );
  return problems;
}

/** Why this design cannot be built yet, in words for whoever designs it; empty when it can. Asked
 * once, before a design becomes a ship: walking through it costs too much for every step of the
 * mouse. Never asked for a ship that exists. */
export function shipBuildProblems(
  ship: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): PrefabIssue[] {
  const rules = validateShipPrefab(ship, catalog);
  const errors = rules.filter((i) => i.severity === "error");
  // Without a sound hull there is nothing to walk through.
  if (errors.length) return errors;
  const problems: PrefabIssue[] = [
    ...rules
      .filter((i) => STOPS.has(i.code))
      .map((i) => ({ ...i, severity: "error" as const })),
    ...fastShipBuildProblems(ship, catalog),
  ];
  const stop = (code: string, message: string, ref: PrefabIssueRef) =>
    problems.push({ severity: "error", code, message, ref });
  const interior = deriveInterior(ship, 0, catalog);
  const rooms = ship.rooms.filter((r) => (r.deck ?? 0) === 0);
  // A room of its own, or a hold that is wired as one.
  const lock = interior.doors.find(
    (d) =>
      d.exterior &&
      d.type === "door.airlock" &&
      (rooms.some((r) => r.id === d.rooms[0] && r.type === "airlock") ||
        ship.logic?.devices.some((o) => "door" in o && o.door === d.id)),
  );
  if (!lock)
    stop(
      "lock.missing",
      "The ship has no airlock to the outside: nobody can come aboard",
      { kind: "document" },
    );

  const [ox, oy] = prefabOrigin(ship);
  const toShip = ([x, y]: Point): Point => [-(y - oy), x - ox];
  let start = interior.station?.at;
  const hatch = lock && ship.mounts.find((m) => m.id === lock.id);
  if (hatch?.normal) {
    const [nx, ny] = INWARD[hatch.normal];
    start = [hatch.at[0] + nx * 0.5, hatch.at[1] + ny * 0.5];
  }
  if (!start) return problems;
  const from = hatch ? "the airlock" : "the helm";
  const frame = prefabWalkFrame(ship, catalog);
  const reached = walkFrom(frame, toShip(start));

  const roomAt = new Map(
    interior.floors.map((f) => [f.cell.join(), f.room] as const),
  );
  const entered = new Set(
    reached.map(([x, y]) =>
      roomAt.get(`${Math.floor(y + ox)},${Math.floor(oy - x)}`),
    ),
  );
  for (const r of rooms)
    if (!entered.has(r.id))
      stop("room.no-way", `Nobody can walk from ${from} to ${r.label}`, {
        kind: "room",
        id: r.id,
      });

  const objects = prefabShipObjects(ship, catalog);
  for (const bed of prefabBedSeats(ship, catalog)) {
    const object = objects.find((o) => `prefab:${o.id}` === bed.placementId);
    const room = rooms.find((r) => r.id === object?.room);
    // A room nobody gets into has said so already.
    if (room && !entered.has(room.id)) continue;
    if (
      qualifyPrefabBed(frame, bed) &&
      reached.some(
        ([x, y]) =>
          Math.hypot(x - bed.approachX, y - bed.approachY) <= 2 * STEP_M,
      )
    )
      continue;
    stop(
      "bunk.no-way",
      `Something stands in front of a bunk${room ? ` in ${room.label}` : ""}: nobody can get in`,
      object?.kind === "component"
        ? { kind: "mount", id: object.sourceId }
        : room
          ? { kind: "room", id: room.id }
          : { kind: "document" },
    );
  }
  return problems;
}

/** Why a changed ship cannot be built. What was wrong with it before is no reason. */
export function newBuildProblem(
  before: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): string | undefined {
  const wrong = shipBuildProblems(after, catalog);
  if (!wrong.length) return undefined;
  const old = new Set(shipBuildProblems(before, catalog).map((p) => p.message));
  return wrong.find((p) => !old.has(p.message))?.message;
}
