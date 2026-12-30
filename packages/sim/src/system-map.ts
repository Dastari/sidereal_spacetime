import { compileZonePath } from "./zone-path";
import { compileZones, zoneContains } from "./zones";
import {
  estimateFieldStats,
  fieldOrigin,
  fieldWorldBounds,
  validateProceduralField,
} from "./asteroid-fields";
import { STAR_LIMITS } from "@sidereal/content/stars";
import { gateLook } from "@sidereal/content/jump-gates";
import {
  isProceduralField,
  systemCenter,
  MAP_BACKGROUNDS,
  MAP_RESOURCES,
  type AsteroidField,
  type FieldAsteroid,
  type MapPoint,
  type SystemMapDocument,
} from "@sidereal/content/system-map";
export const MAP_LIMITS = {
  bodies: 64,
  fields: 16,
  gates: 16,
  depots: 16,
  vertices: 64,
  perField: 2048,
  asteroids: 8192,
  jsonBytes: 128000,
  coordinate: 1e9,
};
const finite = (n: number, min: number, max: number, label: string) => {
  if (typeof n !== "number" || !Number.isFinite(n) || n < min || n > max)
    throw Error(`${label} must be between ${min} and ${max}`);
};
const id = (s: string) => {
  if (typeof s !== "string" || !/^[a-zA-Z0-9:_-]{1,100}$/.test(s))
    throw Error("Invalid map ID");
};
const name = (s: string) => {
  if (typeof s !== "string" || !s.trim() || s.length > 80)
    throw Error("Name must contain 1–80 characters");
};
const point = (p: MapPoint) => {
  for (const k of ["x", "y", "height"] as const)
    finite(p[k], -MAP_LIMITS.coordinate, MAP_LIMITS.coordinate, k);
};
type XY = { x: number; y: number };
const cross = (a: XY, b: XY, c: XY) =>
  (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const between = (a: XY, b: XY, c: XY) =>
  cross(a, b, c) === 0 &&
  c.x >= Math.min(a.x, b.x) &&
  c.x <= Math.max(a.x, b.x) &&
  c.y >= Math.min(a.y, b.y) &&
  c.y <= Math.max(a.y, b.y);
function intersects(a: XY, b: XY, c: XY, d: XY) {
  return (
    (cross(a, b, c) * cross(a, b, d) < 0 &&
      cross(c, d, a) * cross(c, d, b) < 0) ||
    between(a, b, c) ||
    between(a, b, d) ||
    between(c, d, a) ||
    between(c, d, b)
  );
}
export function polygonArea(vertices: XY[]) {
  return (
    Math.abs(
      vertices.reduce((sum, a, i) => {
        const b = vertices[(i + 1) % vertices.length];
        return sum + a.x * b.y - b.x * a.y;
      }, 0),
    ) / 2
  );
}
export function insidePolygon(p: XY, vertices: XY[]) {
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const a = vertices[i],
      b = vertices[j];
    if (between(a, b, p)) return true;
    if (
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
    )
      inside = !inside;
  }
  return inside;
}
export function fieldBounds(
  f: AsteroidField,
  bodies?: readonly Pick<
    SystemMapDocument["bodies"][number],
    "id" | "x" | "y" | "height"
  >[],
) {
  if (isProceduralField(f)) {
    const b = fieldWorldBounds(f, bodies);
    const o = fieldOrigin(f, bodies);
    return {
      minX: b.minX - o.x,
      maxX: b.maxX - o.x,
      minY: b.minY - o.y,
      maxY: b.maxY - o.y,
    };
  }
  if (f.shape === "polygon" && f.vertices.some((v) => v.in || v.out))
    f = { ...f, vertices: compileZonePath(f.vertices) };
  return f.shape === "polygon"
    ? {
        minX: Math.min(...f.vertices.map((p) => p.x)),
        maxX: Math.max(...f.vertices.map((p) => p.x)),
        minY: Math.min(...f.vertices.map((p) => p.y)),
        maxY: Math.max(...f.vertices.map((p) => p.y)),
      }
    : {
        minX: -f.width / 2,
        maxX: f.width / 2,
        minY: -f.length / 2,
        maxY: f.length / 2,
      };
}
export function fieldVolume(f: AsteroidField) {
  return f.shape === "ellipsoid"
    ? (Math.PI / 6) * f.width * f.length * f.depth
    : f.shape === "box"
      ? f.width * f.length * f.depth
      : polygonArea(
          f.vertices.some((v) => v.in || v.out)
            ? compileZonePath(f.vertices)
            : f.vertices,
        ) * f.depth;
}
export const fieldCount = (
  f: AsteroidField,
  bodies?: readonly Pick<
    SystemMapDocument["bodies"][number],
    "id" | "x" | "y" | "height"
  >[],
) =>
  isProceduralField(f)
    ? estimateFieldStats(f, bodies).estimatedRocks
    : Math.round((fieldVolume(f) / 1e9) * f.density);
export function containsFieldPoint(f: AsteroidField, p: MapPoint) {
  const x = p.x - f.x,
    y = p.y - f.y,
    h = p.height - f.height;
  if (Math.abs(h) > f.depth / 2) return false;
  if (f.shape === "ellipsoid")
    return (
      ((2 * x) / f.width) ** 2 +
        ((2 * y) / f.length) ** 2 +
        ((2 * h) / f.depth) ** 2 <=
      1
    );
  if (f.shape === "polygon")
    return insidePolygon(
      { x, y },
      f.vertices.some((v) => v.in || v.out)
        ? compileZonePath(f.vertices)
        : f.vertices,
    );
  return Math.abs(x) <= f.width / 2 && Math.abs(y) <= f.length / 2;
}
export function validateSystemMap(doc: SystemMapDocument) {
  if (!doc || doc.version !== 1) throw Error("Unsupported system map version");
  id(doc.id);
  compileZones(doc);
  name(doc.name);
  point(doc.center);
  if (
    !Array.isArray(doc.bodies) ||
    doc.bodies.length > MAP_LIMITS.bodies ||
    !Array.isArray(doc.fields) ||
    doc.fields.length > MAP_LIMITS.fields
  )
    throw Error("System body or field budget exceeded");

  if (
    doc.primaryStarId !== undefined &&
    !doc.bodies.some((b) => b.id === doc.primaryStarId && b.kind === "star")
  )
    throw Error("Primary star must belong to this system");
  if (doc.law !== undefined && doc.law !== "watch" && doc.law !== "wild")
    throw Error("Unknown law of the system");
  const center = systemCenter(doc);
  if (doc.feather !== undefined)
    finite(doc.feather, 0, doc.radius, "System feather");
  finite(doc.radius, 1, 1e8, "System radius");
  for (const key of ["x", "y", "height"] as const)
    if (Math.abs(center[key]) + doc.radius > MAP_LIMITS.coordinate)
      throw Error("System exceeds world coordinate bounds");
  if (!MAP_BACKGROUNDS.some((b) => b.id === doc.backgroundId))
    throw Error("Unknown space background");
  const ids = new Set<string>();
  const unique = (s: string) => {
    id(s);
    if (ids.has(s)) throw Error("Duplicate map ID");
    ids.add(s);
  };
  const contained = (p: MapPoint, r = 0) => {
    if (
      Math.hypot(p.x - center.x, p.y - center.y, p.height - center.height) + r >
      doc.radius + 1e-7
    )
      throw Error("Body or field is outside the system sphere");
  };
  for (const b of doc.bodies) {
    unique(b.id);
    name(b.name);
    point(b);
    if (!["star", "planet", "moon"].includes(b.kind))
      throw Error("Only celestial bodies may be edited");
    finite(b.radius, 0.01, 1e7, "Body radius");
    contained(b, b.radius);
  }
  const byId = new Map(doc.bodies.map((b) => [b.id, b]));
  for (const b of doc.bodies) {
    if (b.parentId != null) {
      const parent = byId.get(b.parentId);
      if (
        !parent ||
        parent.id === b.id ||
        b.kind === "star" ||
        (b.kind === "moon" && parent.kind === "star")
      )
        throw Error("Invalid celestial parent");
      const visited = new Set([b.id]);
      let next = parent;
      while (next) {
        if (visited.has(next.id)) throw Error("Celestial hierarchy cycle");
        visited.add(next.id);
        if (!next.parentId) break;
        next = byId.get(next.parentId)!;
      }
    }
    if (b.seed !== undefined) {
      finite(b.seed, 0, 2147483647, "Body seed");
      if (!Number.isInteger(b.seed))
        throw Error("Body seed must be an integer");
    }
    if (
      b.appearance !== undefined &&
      (typeof b.appearance !== "string" || b.appearance.length > 100)
    )
      throw Error("Invalid body appearance");
    if (b.star !== undefined) {
      if (b.kind !== "star") throw Error(`${b.name} is not a star`);
      const { temperatureK, ageGyr, colour } = b.star;
      for (const [key, what] of [
        ["intensityPct", "Radiation intensity"],
        ["rimPct", "Soft radiation edge"],
        ["radiationM", "Reach of the radiation"],
        ["radiationPerS", "Strength of the radiation"],
      ] as const) {
        const value = b.star[key],
          { min, max } = STAR_LIMITS[key];
        if (value !== undefined) finite(value, min, max, what);
      }
      if (temperatureK !== undefined)
        finite(
          ...([temperatureK, STAR_LIMITS.temperatureK.min] as const),
          ...([STAR_LIMITS.temperatureK.max, "Star temperature"] as const),
        );
      if (ageGyr !== undefined)
        finite(
          ageGyr,
          STAR_LIMITS.ageGyr.min,
          STAR_LIMITS.ageGyr.max,
          "Star age",
        );
      if (
        colour !== undefined &&
        (typeof colour !== "string" || !/^#[0-9a-f]{6}$/i.test(colour))
      )
        throw Error("Invalid star colour");
    }
  }
  let count = 0;
  for (const f of doc.fields) {
    unique(f.id);
    if (
      f.backgroundId !== undefined &&
      !MAP_BACKGROUNDS.some((b) => b.id === f.backgroundId)
    )
      throw Error("Unknown field background");
    if (f.feather !== undefined) finite(f.feather, 0, 1e8, "Field feather");
    if (f.priority !== undefined) {
      finite(f.priority, -100, 100, "Field priority");
      if (!Number.isInteger(f.priority))
        throw Error("Field priority must be an integer");
    }
    name(f.name);
    point(f);
    for (const k of ["width", "length", "depth"] as const)
      finite(f[k], 1, 1e8, k);
    finite(f.seed, 0, 4294967295, "Seed");
    if (!Number.isInteger(f.seed)) throw Error("Seed must be an integer");
    finite(f.minRadius, 0.1, 1000, "Minimum asteroid radius");
    finite(f.maxRadius, f.minRadius, 1000, "Maximum asteroid radius");
    if (isProceduralField(f)) {
      validateProceduralField(f, doc, byId);
      if (f.resources.length > MAP_RESOURCES.length)
        throw Error("Resource budget exceeded");
      continue;
    }
    if (!["ellipsoid", "box", "polygon"].includes(f.shape))
      throw Error("Unknown field shape");
    finite(f.density, 0, 1e9, "Density");
    if (!Array.isArray(f.vertices) || f.vertices.length > MAP_LIMITS.vertices)
      throw Error("Vertex budget exceeded");
    if (f.shape === "polygon") {
      const v = compileZonePath(f.vertices);
      if (v.length < 3) throw Error("Draw at least three vertices");
      for (const p of v) {
        finite(p.x, -1e8, 1e8, "Vertex X");
        finite(p.y, -1e8, 1e8, "Vertex Y");
      }
      for (let i = 0; i < v.length; i++) {
        const a = v[i],
          b = v[(i + 1) % v.length];
        if (Math.hypot(a.x - b.x, a.y - b.y) < 0.01)
          throw Error("Polygon has repeated vertices");
        for (let j = i + 1; j < v.length; j++) {
          if (j === i + 1 || (i === 0 && j === v.length - 1)) continue;
          if (intersects(a, b, v[j], v[(j + 1) % v.length]))
            throw Error("Polygon edges intersect");
        }
      }
      const bb = fieldBounds(f);
      if (
        polygonArea(v) < 1 ||
        polygonArea(v) / ((bb.maxX - bb.minX) * (bb.maxY - bb.minY)) < 0.01
      )
        throw Error("Polygon is too thin for bounded population");
    }
    const bounds = fieldBounds(f);
    // Exact prism corners; ellipsoids use a conservative enclosing sphere.
    // A concave footprint's empty bounding-box corners are not part of its volume.
    if (f.shape === "ellipsoid")
      contained(f, Math.max(f.width, f.length, f.depth) / 2 + f.maxRadius);
    else {
      const corners =
        f.shape === "polygon"
          ? compileZonePath(f.vertices)
          : [
              { x: bounds.minX, y: bounds.minY },
              { x: bounds.maxX, y: bounds.minY },
              { x: bounds.maxX, y: bounds.maxY },
              { x: bounds.minX, y: bounds.maxY },
            ];
      for (const p of corners)
        for (const h of [-f.depth / 2, f.depth / 2])
          contained(
            { x: f.x + p.x, y: f.y + p.y, height: f.height + h },
            f.maxRadius,
          );
    }
    if (
      !Array.isArray(f.resources) ||
      f.resources.length > MAP_RESOURCES.length
    )
      throw Error("Resource budget exceeded");
    const resources = new Set<string>();
    for (const r of f.resources) {
      if (
        !MAP_RESOURCES.some((s) => s === r.resource) ||
        resources.has(r.resource)
      )
        throw Error("Unknown or duplicate resource");
      resources.add(r.resource);
      finite(r.chance, 0, 100, "Resource chance");
    }
    const n = fieldCount(f);
    if (n > MAP_LIMITS.perField)
      throw Error(
        `Field exceeds ${MAP_LIMITS.perField} asteroids; reduce density or volume`,
      );
    count += n;
  }
  if (count > MAP_LIMITS.asteroids)
    throw Error("System asteroid budget exceeded");
  if (doc.gates !== undefined) {
    if (!Array.isArray(doc.gates) || doc.gates.length > MAP_LIMITS.gates)
      throw Error("Jump gate budget exceeded");
    for (const g of doc.gates) {
      unique(g.id);
      name(g.name);
      finite(g.x, -MAP_LIMITS.coordinate, MAP_LIMITS.coordinate, "Gate X");
      finite(g.y, -MAP_LIMITS.coordinate, MAP_LIMITS.coordinate, "Gate Y");
      finite(g.heading, -Math.PI * 4, Math.PI * 4, "Gate heading");
      if (Math.hypot(g.x - center.x, g.y - center.y) > doc.radius + 1e-7)
        throw Error("Jump gate is outside the system sphere");
      if (g.look !== undefined && g.look !== "" && !gateLook(g.look))
        throw Error("Unknown jump gate look");
      if (g.destinationSystemId) id(g.destinationSystemId);
      if (g.destinationGateId) id(g.destinationGateId);
    }
  }
  if (doc.depots !== undefined) {
    if (!Array.isArray(doc.depots) || doc.depots.length > MAP_LIMITS.depots)
      throw Error("Service depot budget exceeded");
    for (const d of doc.depots) {
      unique(d.id);
      name(d.name);
      finite(d.x, -MAP_LIMITS.coordinate, MAP_LIMITS.coordinate, "Depot X");
      finite(d.y, -MAP_LIMITS.coordinate, MAP_LIMITS.coordinate, "Depot Y");
      finite(d.radiusM, 10, 100_000, "Depot radius");
      if (
        Math.hypot(d.x - center.x, d.y - center.y) + d.radiusM >
        doc.radius + 1e-7
      )
        throw Error("Service depot is outside the system sphere");
    }
  }
  return count;
}
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Call only after validation. Fixed bounded work; never silently underpopulate. */
export function generateField(f: AsteroidField): FieldAsteroid[] {
  if (f.shape === "polygon" && f.vertices.some((v) => v.in || v.out))
    f = { ...f, vertices: compileZonePath(f.vertices) };
  const count = fieldCount(f);
  if (!Number.isSafeInteger(count) || count < 0 || count > MAP_LIMITS.perField)
    throw Error("Invalid population budget");
  const rng = random(f.seed),
    b = fieldBounds(f),
    result: FieldAsteroid[] = [];
  for (
    let attempt = 0;
    result.length < count && attempt < Math.max(1, count) * 1000;
    attempt++
  ) {
    const p = {
      x: f.x + b.minX + rng() * (b.maxX - b.minX),
      y: f.y + b.minY + rng() * (b.maxY - b.minY),
      height: f.height + (rng() - 0.5) * f.depth,
    };
    if (!containsFieldPoint(f, p)) continue;
    const index = result.length;
    result.push({
      ...p,
      id: `${f.id}:${index}`,
      fieldId: f.id,
      radius: f.minRadius + rng() * (f.maxRadius - f.minRadius),
      seed: Math.floor(rng() * 4294967296),
      resources: [...f.resources]
        .sort((a, b) => a.resource.localeCompare(b.resource))
        .filter((r) => rng() * 100 < r.chance)
        .map((r) => r.resource),
    });
  }
  if (result.length !== count)
    throw Error("Population sampling budget exhausted");
  return result;
}
export function readSystemMap(json: string) {
  if (new TextEncoder().encode(json).length > MAP_LIMITS.jsonBytes)
    throw Error("Map document too large");
  let doc: SystemMapDocument;
  try {
    doc = JSON.parse(json);
  } catch {
    throw Error("Invalid map JSON");
  }
  validateSystemMap(doc);
  return doc;
}

/** Clip populated legacy fields by ancestors without changing legacy seeded identities.
 * Procedural fields generate deterministically per cell on demand and need zero static rows. */
export function generateMapFields(doc: SystemMapDocument): FieldAsteroid[] {
  const zones = compileZones(doc),
    byId = new Map(zones.map((z) => [z.id, z]));
  return doc.fields
    .filter((f) => !isProceduralField(f))
    .flatMap((f) => {
      const ancestors = byId.get(f.id)!.ancestors.map((id) => byId.get(id)!);
      return generateField(f).filter((p) =>
        ancestors.every((z) => zoneContains(z, p)),
      );
    });
}
