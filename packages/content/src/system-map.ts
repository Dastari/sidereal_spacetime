import type { AreaAmbience } from "./ambience";
import type { MapZone, ZoneAnchor } from "./zones";
import type { StarTraits } from "./stars";
import { NAMED_BODIES } from "./star-systems";
import { SPACE_VISTAS, DEFAULT_SPACE_VISTA } from "./environment";
import type {
  AsteroidFieldShape,
  FieldBrushStroke,
  FieldFindEntry,
  FieldMaterialEntry,
  FieldSizeDistribution,
} from "./asteroid-fields";
export * from "./asteroid-fields";
export const MAP_WORKSPACE = "universe-map";
export const MAP_BACKGROUNDS = SPACE_VISTAS.map(
  ({ id, name, nebulaAsset }) => ({
    id,
    name,
    asset: id === "deep-space" ? null : (nebulaAsset ?? "veil-nebula-v1.png"),
  }),
);
export const MAP_RESOURCES = [
  "iron",
  "nickel",
  "copper",
  "silicate",
  "ice",
  "uranium",
] as const;
export interface MapPoint {
  x: number;
  y: number;
  height: number;
}
export interface MapBody extends MapPoint {
  parentId?: string | null;
  appearance?: string;
  seed?: number;
  id: string;
  name: string;
  kind: string;
  radius: number;
  /** Only a star, and only what it has of its own (#1716). */
  star?: StarTraits;
}
export interface AsteroidField extends MapPoint {
  parentId?: string;
  color?: string;
  backgroundId?: string;
  feather?: number;
  priority?: number;
  ambience?: AreaAmbience;
  id: string;
  name: string;
  shape: AsteroidFieldShape;
  /** Full dimensions, metres. Polygon XY dimensions come from vertices. */
  width: number;
  length: number;
  depth: number;
  vertices: ZoneAnchor[];
  density: number;
  seed: number;
  minRadius: number;
  maxRadius: number;
  resources: { resource: string; chance: number }[];
  /** Deterministic cell-generated field entity (#1180): zero static rock rows. */
  procedural?: boolean;
  /** Optional body ID that anchors a ring/arc or disc field. */
  anchorBodyId?: string;
  /** Inner radius (m) for ring/arc fields. */
  innerRadius?: number;
  /** Outer radius (m) for ring/arc and disc fields. */
  outerRadius?: number;
  /** Start angle (radians, 0 = +X) for ring arcs. */
  arcStartRad?: number;
  /** Sweep angle (radians, 2*PI = full ring) for ring arcs. */
  arcSweepRad?: number;
  /** Orientation angle (radians) for ellipse fields. */
  rotationRad?: number;
  /** Full ribbon width (m) for belt fields along `vertices`. */
  beltWidth?: number;
  /** Soft-edge density taper fraction (0..1; 0 = hard edge, 0.25 = outer 25% fades smoothly). */
  edgeFalloff?: number;
  /** Radius curve between `minRadius` and `maxRadius`. */
  sizeDistribution?: FieldSizeDistribution;
  /** Painted brush strokes for `blob` fields (local XY relative to field origin). */
  strokes?: FieldBrushStroke[];
  /** Approved raw material vein table with % chance and richness per rock size. */
  materials?: FieldMaterialEntry[];
  /** Loot crate, wreck, and scrap find table with % chance and rarity. */
  finds?: FieldFindEntry[];
  /** Danger level (0..100, higher = more dangerous). */
  dangerLevel?: number;
  /** Police presence (0..100, higher = stronger patrol response). */
  policeLevel?: number;
  /** Seconds before an emptied rock respawns at another spot in the field (default ~3 days). */
  respawnSeconds?: number;
}
export interface MapGate {
  id: string;
  name: string;
  x: number;
  y: number;
  /** Direction ships face on arrival/departure, radians (0 = +Y). */
  heading: number;
  /** Look ID from `@sidereal/content/jump-gates` ("halves" | "ring"). */
  look?: string;
  destinationSystemId?: string;
  destinationGateId?: string;
}
export interface MapDepot {
  id: string;
  name: string;
  x: number;
  y: number;
  /** Service radius in metres (fuel and station ammo shop). */
  radiusM: number;
}
export interface SystemMapDocument {
  zones?: MapZone[];
  gates?: MapGate[];
  depots?: MapDepot[];
  color?: string;
  version: 1;
  id: string;
  name: string;
  center: MapPoint;
  primaryStarId?: string;
  feather?: number;
  radius: number;
  backgroundId: string;
  /** What space is like everywhere in the system where no area says otherwise. */
  ambience?: AreaAmbience;
  bodies: MapBody[];
  fields: AsteroidField[];
}
export interface FieldAsteroid extends MapPoint {
  id: string;
  fieldId: string;
  radius: number;
  seed: number;
  resources: string[];
}
export function newSystemMap(
  id: string,
  bodies: MapBody[] = [],
): SystemMapDocument {
  bodies = bodies.map((b) => ({ ...mapBodyMetadata(b.id), ...b }));
  const primary = bodies.find((b) => b.kind === "star");
  const center = primary
    ? { x: primary.x, y: primary.y, height: primary.height }
    : { x: 0, y: 0, height: 0 };
  const radius = Math.max(
    10000,
    ...bodies.map(
      (b) =>
        Math.hypot(b.x - center.x, b.y - center.y, b.height - center.height) +
        b.radius +
        1000,
    ),
  );
  return {
    version: 1,
    id,
    name: "New system",
    center,
    primaryStarId: primary?.id,
    radius,
    backgroundId: DEFAULT_SPACE_VISTA,
    bodies,
    fields: [],
  };
}
export function newMapGate(id: string, x = 0, y = 0): MapGate {
  return {
    id,
    name: "New jump gate",
    x,
    y,
    heading: 0,
    look: "halves",
  };
}
export function newMapDepot(id: string, x = 0, y = 0): MapDepot {
  return {
    id,
    name: "New service depot",
    x,
    y,
    radiusM: 250,
  };
}
export function newAsteroidField(id: string, x = 0, y = 0): AsteroidField {
  return {
    id,
    name: "Asteroid field",
    shape: "ellipsoid",
    x,
    y,
    height: 0,
    width: 1000,
    length: 1000,
    depth: 500,
    vertices: [],
    density: 100,
    seed: 1,
    minRadius: 2,
    maxRadius: 8,
    resources: [
      { resource: "iron", chance: 35 },
      { resource: "ice", chance: 15 },
    ],
  };
}

export function mapBodyName(id: string, fallback: string) {
  return NAMED_BODIES.find((b) => b.id === id)?.name ?? fallback;
}
export function mapBodyRole(
  body: Pick<MapBody, "id" | "kind" | "parentId">,
  bodies?: readonly MapBody[],
) {
  const source = NAMED_BODIES.find((b) => b.id === body.id);
  const parentId =
    body.parentId === undefined ? source?.parentId : body.parentId;
  const parent =
    bodies?.find((b) => b.id === parentId) ??
    NAMED_BODIES.find((b) => b.id === parentId);
  return parent && parent.kind !== "star" ? "moon" : body.kind;
}
/** Stable parent-first outline, including malformed/orphan local drafts without hiding data. */
export function mapBodyOutline(bodies: readonly MapBody[]) {
  const result: MapBody[] = [],
    seen = new Set<string>();
  const visit = (b: MapBody) => {
    if (seen.has(b.id)) return;
    seen.add(b.id);
    result.push(b);
    bodies.filter((c) => c.parentId === b.id).forEach(visit);
  };
  bodies
    .filter((b) => !b.parentId || !bodies.some((p) => p.id === b.parentId))
    .forEach(visit);
  bodies.forEach(visit);
  return result;
}

export function mapBodyMetadata(id: string) {
  const b = NAMED_BODIES.find((b) => b.id === id);
  return b
    ? { parentId: b.parentId, appearance: b.appearance, seed: b.seed }
    : {};
}

/** Move a parent and descendants as one draft operation; orbit guides stay relative. */
export function moveMapBody(
  doc: SystemMapDocument,
  id: string,
  point: MapPoint,
) {
  const body = doc.bodies.find((b) => b.id === id);
  if (!body) return;
  const dx = point.x - body.x,
    dy = point.y - body.y,
    dz = point.height - body.height;
  const moving = new Set([id]);
  for (let i = 0; i < doc.bodies.length; i++)
    for (const b of doc.bodies)
      if (b.parentId && moving.has(b.parentId)) moving.add(b.id);
  for (const b of doc.bodies)
    if (moving.has(b.id)) {
      b.x += dx;
      b.y += dy;
      b.height += dz;
    }
  if (doc.primaryStarId && moving.has(doc.primaryStarId)) {
    const star = doc.bodies.find((b) => b.id === doc.primaryStarId)!;
    doc.center = { x: star.x, y: star.y, height: star.height };
    // Fields are authored in world space and move only through their own controls.
  }
}

export function systemCenter(
  doc: Pick<SystemMapDocument, "center" | "primaryStarId" | "bodies">,
): MapPoint {
  return (
    doc.bodies.find((b) => b.id === doc.primaryStarId && b.kind === "star") ??
    doc.center
  );
}
