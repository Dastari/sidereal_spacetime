import {
  G,
  insideOutline,
  type FaceNormal,
} from "@sidereal/content/construction-grammar";
import { isSideGun, mountArc } from "@sidereal/content/ship-mount-tiles";
import {
  isJumpDrivePart,
  isJumpPart,
  isQuantumTankPart,
} from "@sidereal/content/jump-parts";
import {
  deriveInterior,
  placeMount,
  prefabOrigin,
  prefabPilotChair,
  prefabStats,
  sideGunArc,
  validateShipPrefab,
  volumeGeometry,
  type PrefabComponentCatalog,
  type PrefabIssue,
  type PrefabIssueRef,
  type PrefabMount,
  type ShipPrefabDocumentV1,
  type VolumeGeometry,
} from "@sidereal/content/ship-prefab";
import { barrelHeight, clearsOwnHull, type OwnHull } from "./own-hull";
import { STATION_DOCKING } from "./station-docking";
import {
  canOccupyDeck,
  type DeckCollisionFrame,
} from "./construction-collision";
import {
  OPEN_TECHNOLOGY,
  TECHNOLOGIES,
  technologyPartId,
} from "@sidereal/content/technology";
import { isJumpDriveSizeAllowed, JUMP_DRIVE_MIN_POWER_KW } from "./jump-drive";
import { compileLayout } from "./layout-compiler";
import { prefabLayout, prefabWalkFrame } from "./prefab-construction";
import {
  prefabComponentDefinition,
  prefabShipObjects,
} from "./prefab-deck-objects";
import { prefabBedSeats, qualifyPrefabBed } from "./prefab-seats";
import { shipPowerDemandKw, shipPowerPriority } from "./ship-systems";

type Point = readonly [number, number];
/** What is wrong with the floor that the rooms make together (`compileLayout`). */
const APART: Record<string, string> = {
  "unclassified-hole":
    "The rooms stand around an empty place: put a room or a corridor there",
  "point-contact":
    "Two rooms touch only at a corner: put a room or a corridor beside it",
  islands: "Some rooms stand apart from the others: join them with a corridor",
};
const BODY_M = 0.3;
/** How far away the other ship is that a roof gun aims at: near, so the shot points down most. */
const TARGET_M = 60;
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

type Rect = readonly [number, number, number, number];

export interface ExteriorClearanceZone {
  readonly kind: "airlock" | "docking-collar" | "cargo-door";
  readonly code: string;
  readonly id: string;
  readonly label: string;
  readonly rect: Rect;
  readonly z: readonly [number, number];
  readonly hullMessage: string;
  readonly mountMessage: (pieceName: string) => string;
}

const DECK0_HULL_Z: readonly [number, number] = [0, G.deck.wallTopTexels];

function rectsOverlap(a: Rect, b: Rect, eps = 1e-6): boolean {
  return (
    a[0] < b[2] - eps &&
    a[2] > b[0] + eps &&
    a[1] < b[3] - eps &&
    a[3] > b[1] + eps
  );
}

function zRangesOverlap(
  a: readonly [number, number],
  b: readonly [number, number],
): boolean {
  return a[0] < b[1] && b[0] < a[1];
}

function corridorRect(
  at: readonly [number, number],
  normal: FaceNormal,
  halfSpan: number,
  nearDist: number,
  farDist: number,
): Rect {
  const [nx, ny] = OUTWARD[normal];
  const [cx, cy] = at;
  if (nx !== 0) {
    const xA = cx + nx * nearDist;
    const xB = cx + nx * farDist;
    return [Math.min(xA, xB), cy - halfSpan, Math.max(xA, xB), cy + halfSpan];
  }
  const yA = cy + ny * nearDist;
  const yB = cy + ny * farDist;
  return [cx - halfSpan, Math.min(yA, yB), cx + halfSpan, Math.max(yA, yB)];
}

function volumeIntersectsRect(
  g: VolumeGeometry,
  rect: Rect,
  z: readonly [number, number],
): boolean {
  if (!g.outline || !zRangesOverlap(g.z, z)) return false;
  if (!rectsOverlap(g.bounds, rect)) return false;
  const [x0, y0, x1, y1] = rect;
  const stepsX = Math.max(2, Math.ceil((x1 - x0) * 2));
  const stepsY = Math.max(2, Math.ceil((y1 - y0) * 2));
  for (let ix = 0; ix <= stepsX; ix++) {
    const px = x0 + ((x1 - x0) * (ix + 0.5)) / (stepsX + 1);
    for (let iy = 0; iy <= stepsY; iy++) {
      const py = y0 + ((y1 - y0) * (iy + 0.5)) / (stepsY + 1);
      if (insideOutline(g.outline, px, py)) return true;
    }
  }
  return false;
}

/**
 * Exterior clearance corridors that must stay free of hull tiles and exterior mounts:
 * airlocks, docking collar approaches / clamps, and cargo doors.
 */
export function exteriorClearanceZones(
  ship: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  precomputedGeoms?: readonly VolumeGeometry[],
): ExteriorClearanceZone[] {
  const geoms = precomputedGeoms ?? ship.volumes.map(volumeGeometry);
  const zones: ExteriorClearanceZone[] = [];

  for (const m of ship.mounts) {
    const spec = catalog.get(m.component);
    const label = spec?.label ?? m.component;
    if (m.attach === "edge" && m.normal) {
      const span = spec?.cells[0] ?? 1;
      const half = Math.max(0.25, span / 2 - 0.05);
      if (m.component.startsWith("cargo-door.")) {
        zones.push({
          kind: "cargo-door",
          code: "clearance.cargo-door",
          id: m.id,
          label,
          rect: corridorRect(
            m.at,
            m.normal,
            half,
            0.05,
            STATION_DOCKING.cargoGapM,
          ),
          z: DECK0_HULL_Z,
          hullMessage: "Blocks the cargo door",
          mountMessage: (pieceName) => `${pieceName} blocks the cargo door`,
        });
      } else if (m.component.startsWith("airlock.")) {
        zones.push({
          kind: "airlock",
          code: "clearance.airlock",
          id: m.id,
          label,
          rect: corridorRect(m.at, m.normal, half, 0.05, 0.98),
          z: DECK0_HULL_Z,
          hullMessage: "Blocks the airlock opening",
          mountMessage: (pieceName) => `${pieceName} blocks the airlock`,
        });
        zones.push({
          kind: "docking-collar",
          code: "clearance.docking-collar",
          id: m.id,
          label,
          rect: corridorRect(
            m.at,
            m.normal,
            half,
            1.02,
            STATION_DOCKING.collarMinM,
          ),
          z: DECK0_HULL_Z,
          hullMessage: "Blocks the docking collar approach",
          mountMessage: (pieceName) =>
            `${pieceName} blocks the docking collar approach`,
        });
      }
    } else if (m.component.startsWith("docking-clamp.")) {
      const placed = placeMount(m, spec, geoms, ship);
      const pad = 0.5;
      zones.push({
        kind: "docking-collar",
        code: "clearance.docking-collar",
        id: m.id,
        label,
        rect: [
          placed.rect[0] - pad,
          placed.rect[1] - pad,
          placed.rect[2] + pad,
          placed.rect[3] + pad,
        ],
        z: placed.z,
        hullMessage: "Blocks the docking clamp",
        mountMessage: (pieceName) => `${pieceName} blocks the docking clamp`,
      });
    }
  }

  const hullOutline = geoms.find(
    (g) => g.volume.kind === "hull" && g.volume.deck === 0,
  )?.outline;
  for (const d of ship.logic?.devices ?? []) {
    if (d.kind !== "button" || !d.at || !d.normal) continue;
    const [nx, ny] = OUTWARD[d.normal];
    // Only exterior hull buttons require exterior clearance; interior hall/lock buttons sit inside rooms.
    if (
      hullOutline &&
      insideOutline(hullOutline, d.at[0] + nx * 0.25, d.at[1] + ny * 0.25)
    )
      continue;
    zones.push({
      kind: "airlock",
      code: "clearance.airlock",
      id: d.id,
      label: "Airlock button",
      rect: corridorRect(d.at, d.normal, 0.2, 0.05, 0.95),
      z: DECK0_HULL_Z,
      hullMessage: "Blocks the airlock button",
      mountMessage: (pieceName) => `${pieceName} blocks the airlock button`,
    });
  }

  return zones;
}

/** Checks whether a propulsion mount's exhaust plume is blocked by hull/wing volumes or another exterior mount (#940). */
export function engineExhaustBlocker(
  ship: ShipPrefabDocumentV1,
  mount: PrefabMount,
  catalog: PrefabComponentCatalog,
  precomputedGeoms?: readonly VolumeGeometry[],
): { kind: "hull" | "mount"; blockerName?: string } | undefined {
  if (mount.attach !== "face") return undefined;
  const spec = catalog.get(mount.component);
  if (!spec || spec.category !== "propulsion") return undefined;
  const normal = mount.normal ?? "aft";
  const [nx, ny] = OUTWARD[normal];
  const geoms = precomputedGeoms ?? ship.volumes.map(volumeGeometry);
  const place = placeMount(mount, spec, geoms, ship);
  const half = Math.max(0.15, spec.cells[0] / 2 - 0.1);
  const plumeM = Math.max(4, spec.cells[0] * 3);
  const activeVols = geoms.filter(
    (g) => g.outline && zRangesOverlap(g.z, place.z),
  );
  const activeMounts = ship.mounts
    .filter((m) => m.id !== mount.id && m.attach !== "interior")
    .map((m) => {
      const sp = catalog.get(m.component);
      const p = placeMount(m, sp, geoms, ship);
      return {
        label: sp?.label ?? m.component,
        rect: p.rect,
        z: p.z,
      };
    })
    .filter((o) => zRangesOverlap(o.z, place.z));

  const mountHalf = Math.max(0.15, spec.cells[0] * 0.25);
  const mountPlumeM = Math.max(4, spec.cells[0] * 2);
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
        return { kind: "hull" };
    }
    if (dist <= mountPlumeM) {
      for (const across of [-mountHalf, 0, mountHalf]) {
        const px = mount.at[0] + nx * dist - ny * across;
        const py = mount.at[1] + ny * dist + nx * across;
        const hitMount = activeMounts.find(
          (o) =>
            px >= o.rect[0] &&
            px <= o.rect[2] &&
            py >= o.rect[1] &&
            py <= o.rect[3],
        );
        if (hitMount) return { kind: "mount", blockerName: hitMount.label };
      }
    }
  }
  return undefined;
}

/** Checks whether a propulsion mount's exhaust plume is clear of hull/wing volumes and exterior mounts (#940). */
export function engineExhaustBlocked(
  ship: ShipPrefabDocumentV1,
  mount: PrefabMount,
  catalog: PrefabComponentCatalog,
  precomputedGeoms?: readonly VolumeGeometry[],
): boolean {
  return (
    engineExhaustBlocker(ship, mount, catalog, precomputedGeoms) !== undefined
  );
}

/**
 * Checks whether an exterior weapon mount's firing arc (side gun, fixed roof gun, or roof turret)
 * is blocked. A side gun: by hull volumes or another exterior mount overlapping its Z band. A roof
 * gun: only by hull that stands higher than its barrels, as the server decides a shot
 * (`clearsOwnHull`, #815): it fires past every part that a ship carries on its roof.
 */
export function gunArcBlocker(
  ship: ShipPrefabDocumentV1,
  mount: PrefabMount,
  catalog: PrefabComponentCatalog,
  precomputedGeoms?: readonly VolumeGeometry[],
): { blocked: true; kind: "hull" | "mount"; blockerName?: string } | undefined {
  if (mount.attach === "interior") return undefined;
  const spec = catalog.get(mount.component);
  if (!spec || spec.category !== "weapon") return undefined;

  const geoms = precomputedGeoms ?? ship.volumes.map(volumeGeometry);
  const placed = placeMount(mount, spec, geoms, ship);
  const gunZ = placed.z;

  let origin: readonly [number, number];
  let boresightRad: number;
  let arcDeg: number;
  let isTurret = false;
  const startDist = 0.45;
  let barrels: { roofs: OwnHull; heightM: number } | undefined;

  if (mount.attach === "face" && isSideGun(spec)) {
    const arc = sideGunArc(
      ship.mountTiles ? ship : { ...ship, mountTiles: [] },
      mount,
      spec,
      geoms,
    );
    if (!arc || arc.arcDeg <= 0) return undefined;
    origin = arc.at;
    boresightRad = arc.boresightRad;
    arcDeg = arc.arcDeg;
  } else if (mount.attach === "top") {
    const tile = mount.tile
      ? ship.mountTiles?.find((t) => t.id === mount.tile)
      : undefined;
    const facing: FaceNormal = tile?.facing ?? mount.normal ?? "fore";
    const kind = tile?.kind ?? "fixed";
    const size = tile?.size ?? spec.sizeClass;
    const arc = mountArc(kind, size, facing, spec);
    if (!arc || arc.arcDeg <= 0) return undefined;
    origin = [
      (placed.rect[0] + placed.rect[2]) * 0.5,
      (placed.rect[1] + placed.rect[3]) * 0.5,
    ];
    boresightRad = arc.boresightRad;
    arcDeg = arc.arcDeg;
    isTurret = kind === "turret" || arcDeg >= 360;
    const roofs = geoms.flatMap(({ outline, z }) =>
      outline ? [{ outline, roofM: z[1] / 16 }] : [],
    );
    barrels = {
      roofs,
      heightM:
        Math.max(
          0,
          ...roofs
            .filter(({ outline }) => insideOutline(outline, ...origin))
            .map(({ roofM }) => roofM),
        ) + barrelHeight(mount.component, kind),
    };
  } else {
    return undefined;
  }

  let bx0 = Infinity,
    by0 = Infinity,
    bx1 = -Infinity,
    by1 = -Infinity;
  for (const g of geoms) {
    if (g.bounds[0] < bx0) bx0 = g.bounds[0];
    if (g.bounds[1] < by0) by0 = g.bounds[1];
    if (g.bounds[2] > bx1) bx1 = g.bounds[2];
    if (g.bounds[3] > by1) by1 = g.bounds[3];
  }
  const shipSpan = Number.isFinite(bx0) ? Math.hypot(bx1 - bx0, by1 - by0) : 16;
  const maxDist = Math.max(8, shipSpan + 2);

  const activeVols = geoms.filter(
    (g) => g.outline && zRangesOverlap(g.z, gunZ),
  );
  const activeMounts = ship.mounts
    .filter(
      (m) =>
        m.id !== mount.id &&
        m.attach !== "interior" &&
        (!mount.tile || m.tile !== mount.tile),
    )
    .map((m) => {
      const sp = catalog.get(m.component);
      const p = placeMount(m, sp, geoms, ship);
      return {
        label: sp?.label ?? m.component,
        rect: p.rect,
        z: p.z,
      };
    })
    .filter((o) => zRangesOverlap(o.z, gunZ));

  const castRay = (
    angleRad: number,
  ): { kind: "hull" | "mount"; blockerName?: string } | null => {
    const dx = Math.cos(angleRad);
    const dy = Math.sin(angleRad);
    if (barrels)
      return clearsOwnHull(
        barrels.roofs,
        origin,
        barrels.heightM,
        [dx, dy],
        TARGET_M,
      )
        ? null
        : { kind: "hull" };
    for (let dist = startDist; dist <= maxDist; dist += 0.25) {
      const px = origin[0] + dx * dist;
      const py = origin[1] + dy * dist;
      if (
        (px < bx0 - 2 && dx <= 0) ||
        (px > bx1 + 2 && dx >= 0) ||
        (py < by0 - 2 && dy <= 0) ||
        (py > by1 + 2 && dy >= 0)
      )
        break;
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
        return { kind: "hull" };
      const hitMount = activeMounts.find(
        (o) =>
          px >= o.rect[0] &&
          px <= o.rect[2] &&
          py >= o.rect[1] &&
          py <= o.rect[3],
      );
      if (hitMount) return { kind: "mount", blockerName: hitMount.label };
    }
    return null;
  };

  if (isTurret) {
    const count = 24;
    let blockedCount = 0;
    let firstBlocker:
      { kind: "hull" | "mount"; blockerName?: string } | undefined;
    for (let i = 0; i < count; i++) {
      const hit = castRay(boresightRad + (i / count) * Math.PI * 2);
      if (hit) {
        blockedCount++;
        firstBlocker ??= { kind: hit.kind, blockerName: hit.blockerName };
      }
    }
    if (blockedCount / count > 0.5 && firstBlocker) {
      return { blocked: true, ...firstBlocker };
    }
    return undefined;
  }

  // Fixed gun or side gun: boresight must stay clear and at least 50% of the firing arc must be open.
  const centerHit = castRay(boresightRad);
  if (centerHit) {
    return {
      blocked: true,
      kind: centerHit.kind,
      blockerName: centerHit.blockerName,
    };
  }
  const halfRad = (arcDeg * Math.PI) / 360;
  const count = mount.attach === "face" ? 15 : 9;
  let blockedCount = 0;
  let firstBlocker:
    { kind: "hull" | "mount"; blockerName?: string } | undefined;
  for (let i = 0; i < count; i++) {
    const t = (i / (count - 1)) * 2 - 1;
    const hit = castRay(boresightRad + t * halfRad);
    if (hit) {
      blockedCount++;
      firstBlocker ??= { kind: hit.kind, blockerName: hit.blockerName };
    }
  }
  if (blockedCount / count > 0.5 && firstBlocker) {
    return { blocked: true, ...firstBlocker };
  }
  return undefined;
}

/** What `validateShipPrefab` only warns of, so that every ship that exists still loads, and what
 * stops a new design from being built. */
export const STOPS_FLYING: ReadonlySet<string> = new Set([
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

/** Why a drive or its tank is nothing for a hull of this size. */
export function jumpPartHullProblem(
  component: string,
  size: string,
): string | undefined {
  if (!isJumpPart(component)) return undefined;
  if (!isJumpDriveSizeAllowed(size))
    return "Only ships of size L and XL can have a jump drive";
  const fits = size === "L" ? "lg" : "xl";
  return isJumpDrivePart(component) && component !== `warp-drive.${fits}`
    ? `A ship of size ${size} needs the jump drive of size ${fits.toUpperCase()}`
    : undefined;
}

/** The jump drive (#1203): one drive of the size of the hull, one tank, and enough power and cooling
 * for the charge. While it charges everything runs but engines, shields and guns, and batteries help. */
export function jumpDriveBuildProblems(
  ship: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): PrefabIssue[] {
  const drives = ship.mounts.filter((m) => isJumpDrivePart(m.component)),
    tanks = ship.mounts.filter((m) => isQuantumTankPart(m.component));
  if (!drives.length && !tanks.length) return [];
  const problems: PrefabIssue[] = [];
  const stop = (code: string, message: string, on?: PrefabMount) =>
    problems.push({
      severity: "error",
      code: `jump-drive.${code}`,
      message,
      ref: on ? { kind: "mount", id: on.id } : { kind: "document" },
    });
  const [drive] = drives,
    wrong = drive ?? tanks[0]!,
    problem = jumpPartHullProblem(wrong.component, ship.sizeClass);
  if (problem) stop("hull-size", problem, wrong);
  if (drives.length > 1)
    stop("one-drive", "A ship can have only one jump drive", drives[1]);
  if (tanks.length > 1)
    stop("one-tank", "A ship can have only one quantum fuel tank", tanks[1]);
  if (!tanks.length)
    stop("no-tank", "The jump drive needs a quantum fuel tank", drive);
  if (!drive)
    return (
      stop("no-drive", "A quantum fuel tank needs a jump drive", tanks[0]),
      problems
    );

  let powerKw = 0,
    coolingKw = 0;
  for (const { component } of ship.mounts) {
    const part = prefabComponentDefinition(component, catalog.revision);
    if (!part) continue;
    const { power, heat } = part;
    powerKw += power.generationKw + power.maxDischargeKw;
    coolingKw += heat.rejectionKw;
    if (component === drive.component) {
      coolingKw -= heat.activeKw;
      continue;
    }
    // Lower numbers are served before the drive.
    if (shipPowerPriority(part) > 2) continue;
    powerKw -= shipPowerDemandKw(part, "combat");
    coolingKw -= heat.activeKw;
  }
  if (powerKw < JUMP_DRIVE_MIN_POWER_KW)
    stop(
      "power",
      `The jump drive needs ${JUMP_DRIVE_MIN_POWER_KW} kW to charge, this ship has ${Math.max(0, Math.floor(powerKw))} kW left for it`,
      drive,
    );
  if (coolingKw < 0)
    stop(
      "heat",
      `The jump drive gets too hot: ${Math.ceil(-coolingKw)} kW of cooling is missing`,
      drive,
    );
  return problems;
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

  // Airlocks, docking collar approaches / clamps, and cargo doors must stay clear.
  const zones = exteriorClearanceZones(ship, catalog, geoms);
  for (const z of zones) {
    if (geoms.some((g) => volumeIntersectsRect(g, z.rect, z.z))) {
      stop(z.code, z.hullMessage, { kind: "mount", id: z.id });
      continue;
    }
    for (const m of ship.mounts) {
      if (m.id === z.id || m.attach === "interior") continue;
      const sp = catalog.get(m.component);
      const placed = placeMount(m, sp, geoms, ship);
      if (zRangesOverlap(placed.z, z.z) && rectsOverlap(placed.rect, z.rect)) {
        const pieceName = sp?.label ?? m.component;
        stop(z.code, z.mountMessage(pieceName), { kind: "mount", id: m.id });
      }
    }
  }

  // Engines need free exhaust space behind their nozzles.
  for (const m of ship.mounts) {
    const blocker = engineExhaustBlocker(ship, m, catalog, geoms);
    if (!blocker) continue;
    const label = catalog.get(m.component)?.label ?? m.component;
    stop(
      "engine.exhaust-blocked",
      blocker.kind === "mount" && blocker.blockerName
        ? `${label} exhaust is blocked by ${blocker.blockerName}`
        : `${label} exhaust is blocked by the hull`,
      {
        kind: "mount",
        id: m.id,
      },
    );
  }

  // Weapons need an unobstructed firing arc.
  for (const m of ship.mounts) {
    const blocked = gunArcBlocker(ship, m, catalog, geoms);
    if (!blocked) continue;
    const label = catalog.get(m.component)?.label ?? m.component;
    stop(
      "gun.arc-blocked",
      blocked.kind === "mount" && blocked.blockerName
        ? `${label} firing arc is blocked by ${blocked.blockerName}`
        : `${label} firing arc is blocked by the hull`,
      { kind: "mount", id: m.id },
    );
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
  problems.push(...jumpDriveBuildProblems(ship, catalog));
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
      .filter((i) => STOPS_FLYING.has(i.code))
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
  // Nobody can walk through rooms that do not make one floor.
  const apart = compileLayout(prefabLayout(ship, catalog)).diagnostics.filter(
    (d) => d.severity === "error",
  );
  if (apart.length) {
    for (const code of new Set(apart.map((d) => d.code)))
      stop(
        `rooms.${code}`,
        APART[code] ?? "The rooms do not fit together to one floor",
        { kind: "document" },
      );
    return problems;
  }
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

/** A new ship stands at its berth before everything is in it (#1491). */
export const isUnfinishedShip = (
  ship: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) => {
  const { thrustN, powerGenerationW } = prefabStats(ship, catalog);
  return (
    !thrustN ||
    !powerGenerationW ||
    !ship.mounts.some(
      (m) => (catalog.get(m.component)?.maneuverThrustN ?? 0) > 0,
    ) ||
    !ship.mounts.some(
      (m) =>
        (prefabComponentDefinition(m.component, catalog.revision)?.fluids
          .fuelCapacityL ?? 0) > 0,
    )
  );
};

/** Why a changed ship cannot be built. What was wrong with it before is no reason, and neither is
 * what a ship that cannot fly yet is still short of. */
export function newBuildProblem(
  before: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): string | undefined {
  const wrong = shipBuildProblems(after, catalog);
  if (!wrong.length) return undefined;
  const old = new Set(shipBuildProblems(before, catalog).map((p) => p.message));
  const unfinished = isUnfinishedShip(before, catalog);
  const problem = wrong.find(
    (p) => !old.has(p.message) && !(unfinished && STOPS_FLYING.has(p.code)),
  );
  return problem?.code === "heat.surplus"
    ? heatProblem(before, after, catalog)
    : problem?.message;
}

/** A better reactor gives more power and more heat: which part it is, how much too much, and what would
 * carry it away. */
function heatProblem(
  before: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) {
  const surplusW = prefabStats(after, catalog).heatBalanceW,
    kw = Math.ceil(surplusW / 1000),
    was = new Map(before.mounts.map((m) => [m.id, m.component])),
    heatOf = (id: string | undefined) => (id && catalog.get(id)?.heatW) || 0;
  // What went in or was exchanged, the one that brings the most heat.
  const [hottest] = after.mounts
      .filter((m) => was.get(m.id) !== m.component && heatOf(m.component) > 0)
      .sort((a, b) => heatOf(b.component) - heatOf(a.component)),
    radiators = after.mounts.filter((m) => m.component.startsWith("radiator.")),
    // The lowest technology that is enough when all of them are exchanged.
    enough = TECHNOLOGIES.find(
      (t) =>
        t <= OPEN_TECHNOLOGY &&
        radiators.reduce((sum, { component }) => {
          const away = (id: string) => catalog.get(id)?.heatRejectionW ?? 0;
          return (
            sum +
            Math.max(0, away(technologyPartId(component, t)) - away(component))
          );
        }, 0) >= surplusW,
    );
  const reason = hottest
    ? `${catalog.get(hottest.component)!.label} makes ${kw} kW more heat than your radiators carry away`
    : `The ship makes ${kw} kW more heat than its radiators carry away`;
  return enough
    ? `${reason}. First put in ${radiators.length > 1 ? "radiators" : "a radiator"} of technology ${enough}, or one more`
    : `${reason}. First put in another radiator`;
}
