import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { SurfacePattern } from "@sidereal/content/ship-themes";

/**
 * A two-colour pattern in the paint: no texture, no UVs and no extra draw call.
 *
 * Where the pattern goes is worked out once, on the model's own vertices, and stored as one
 * attribute: cells along the band, cells up the band, and the number of rows (0 = plain paint).
 * The shader never asks where the object is, so any number of ships, drones or people can be in
 * view, moving and turning, and copies that share a mesh share the pattern.
 *
 * Bands go on whole flat plates. A plate that is too small, mostly holes, mostly hidden behind
 * other parts, or alone, stays plain: half a square on a pipe bracket reads as dirt.
 */
type Vec3 = readonly [number, number, number];
export const PATTERN_ATTRIBUTE = "patternAt";
const PLAIN: Vec3 = [0, 0, 0];

export interface PatternSource {
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
  /** Index ranges that may be painted. Everything in the mesh still hides what is behind it. */
  painted: readonly { start: number; count: number }[];
}
export interface SurfacePlate {
  centre: Vec3;
  normal: Vec3;
  /** Smallest and largest distance of the plate along a direction. */
  span(direction: Vec3): [number, number];
}
/** One straight band. A point lies `dot(p, along)` metres along it and `dot(p, up) - base` up it. */
export interface PatternBand {
  id: string;
  along: Vec3;
  up: Vec3;
  base: number;
  rows: number;
  cell: number;
  /** Share the rows over the whole plate instead, for a rail narrower than the band. */
  fit?: boolean;
}
export interface PlateLimits {
  /** Metres of the plate inside the band: along it, up it, and in area. */
  along: number;
  up: number;
  area: number;
  /** Shares: solid part of the plate's rectangle, and part that is not behind something else. */
  solid: number;
  exposed: number;
  /** Shortest unbroken line of plates, and the largest gap that does not break it. */
  run: number;
  gap: number;
}
/** Set for a ship hull with 0.5 m squares; `scaleLimits` fits them to smaller models. */
export const SHIP_PLATES: PlateLimits = {
  along: 0.45,
  up: 0.25,
  area: 0.25,
  solid: 0.7,
  exposed: 0.6,
  run: 1.9,
  gap: 0.35,
};
export const scaleLimits = (limits: PlateLimits, by: number): PlateLimits => ({
  ...limits,
  along: limits.along * by,
  up: limits.up * by,
  area: limits.area * by * by,
  run: limits.run * by,
  gap: limits.gap * by,
});

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

interface Plate extends SurfacePlate {
  mesh: number;
  triangles: number[];
  area: number;
}
interface Placed {
  plate: Plate;
  band: PatternBand;
  from: number;
  to: number;
}

/**
 * Triangles joined along an edge and within a few degrees of one plane, over the painted ranges of
 * one mesh. The small allowance keeps slightly twisted quads, such as a raked bow panel, whole.
 */
function findPlates(
  source: PatternSource,
  mesh: number,
  weld: number,
  reach: (centre: Vec3, normal: Vec3) => boolean,
) {
  const { positions: p, indices } = source;
  const corner = (i: number): Vec3 => {
    const j = 3 * indices[i];
    return [p[j], p[j + 1], p[j + 2]];
  };
  const parent: number[] = [];
  const root = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const welded = new Map<number, number>();
  const vertexAt = (j: number) => {
    const x = Math.round(p[j] / weld) + 65536,
      y = Math.round(p[j + 1] / weld) + 65536,
      z = Math.round(p[j + 2] / weld) + 65536;
    const key = (x * 131072 + y) * 131072 + z;
    let id = welded.get(key);
    if (id === undefined) welded.set(key, (id = welded.size));
    return id;
  };
  const edges = new Map<number, number>();
  const middle: [number, number, number] = [0, 0, 0],
    facing: [number, number, number] = [0, 0, 0];
  const triangles: { at: number; normal: Vec3; area: number }[] = [];
  for (const range of source.painted)
    for (let at = range.start; at < range.start + range.count; at += 3) {
      // Most of a ship is nowhere near a band, so nothing is allocated before `reach`.
      const i = 3 * indices[at],
        j = 3 * indices[at + 1],
        k = 3 * indices[at + 2];
      const ux = p[j] - p[i],
        uy = p[j + 1] - p[i + 1],
        uz = p[j + 2] - p[i + 2],
        vx = p[k] - p[i],
        vy = p[k + 1] - p[i + 1],
        vz = p[k + 2] - p[i + 2];
      const nx = uy * vz - uz * vy,
        ny = uz * vx - ux * vz,
        nz = ux * vy - uy * vx;
      const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (length < 1e-9) continue;
      middle[0] = (p[i] + p[j] + p[k]) / 3;
      middle[1] = (p[i + 1] + p[j + 1] + p[k + 1]) / 3;
      middle[2] = (p[i + 2] + p[j + 2] + p[k + 2]) / 3;
      facing[0] = nx / length;
      facing[1] = ny / length;
      facing[2] = nz / length;
      if (!reach(middle, facing)) continue;
      const normal: Vec3 = [facing[0], facing[1], facing[2]];
      const self = triangles.length;
      parent.push(self);
      triangles.push({ at, normal, area: length / 2 });
      const ids = [vertexAt(i), vertexAt(j), vertexAt(k)];
      for (let n = 0; n < 3; n++) {
        const u = ids[n],
          v = ids[(n + 1) % 3];
        const key = Math.min(u, v) * 67108864 + Math.max(u, v);
        const beside = edges.get(key);
        if (
          beside !== undefined &&
          dot(triangles[beside].normal, normal) > 0.995
        )
          parent[root(self)] = root(beside);
        else edges.set(key, self);
      }
    }
  const groups = new Map<number, typeof triangles>();
  for (const [i, t] of triangles.entries()) {
    const key = root(i);
    const group = groups.get(key);
    if (group) group.push(t);
    else groups.set(key, [t]);
  }
  return [...groups.values()].map((group): Plate => {
    let area = 0;
    const centre = [0, 0, 0],
      normal = [0, 0, 0];
    for (const t of group) {
      area += t.area;
      for (let i = 0; i < 3; i++) normal[i] += t.normal[i] * t.area;
      for (let k = 0; k < 3; k++) {
        const v = corner(t.at + k);
        for (let i = 0; i < 3; i++) centre[i] += (v[i] * t.area) / 3;
      }
    }
    return {
      mesh,
      triangles: group.map((t) => t.at),
      area,
      normal: unit(normal as unknown as Vec3),
      centre: centre.map((v) => v / area) as unknown as Vec3,
      span(direction) {
        let low = Infinity,
          high = -Infinity;
        for (const t of group)
          for (let k = 0; k < 3; k++) {
            const d = dot(corner(t.at + k), direction);
            low = Math.min(low, d);
            high = Math.max(high, d);
          }
        return [low, high];
      },
    };
  });
}

/** Share of each plate that is in front, seen straight on from the side it faces. */
function exposure(
  sources: readonly PatternSource[],
  placed: readonly Placed[],
  facing: Vec3,
  texel: number,
) {
  const right = unit(
    Math.abs(facing[1]) > 0.9 ? [1, 0, 0] : cross([0, 1, 0], facing),
  );
  const top = cross(facing, right);
  // Only the part of the model near the plates matters.
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { plate } of placed) {
    const [u0, u1] = plate.span(right),
      [v0, v1] = plate.span(top);
    box[0] = Math.min(box[0], u0);
    box[1] = Math.min(box[1], v0);
    box[2] = Math.max(box[2], u1);
    box[3] = Math.max(box[3], v1);
  }
  const width = Math.ceil((box[2] - box[0]) / texel) + 1,
    height = Math.ceil((box[3] - box[1]) / texel) + 1;
  const depth = new Float32Array(width * height).fill(-Infinity);
  const [rx, ry, rz] = right,
    [tx, ty, tz] = top,
    [fx, fy, fz] = facing;
  // Runs over every triangle of the ship, so it works on plain numbers and leaves early.
  const visit = (
    source: PatternSource,
    at: number,
    paint: (cell: number, d: number) => void,
  ) => {
    const p = source.positions,
      i = 3 * source.indices[at],
      j = 3 * source.indices[at + 1],
      k = 3 * source.indices[at + 2];
    const ax = (p[i] * rx + p[i + 1] * ry + p[i + 2] * rz - box[0]) / texel,
      bx = (p[j] * rx + p[j + 1] * ry + p[j + 2] * rz - box[0]) / texel,
      cx = (p[k] * rx + p[k + 1] * ry + p[k + 2] * rz - box[0]) / texel;
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx))),
      x1 = Math.min(width - 1, Math.max(ax, bx, cx));
    if (x0 > x1) return;
    const ay = (p[i] * tx + p[i + 1] * ty + p[i + 2] * tz - box[1]) / texel,
      by = (p[j] * tx + p[j + 1] * ty + p[j + 2] * tz - box[1]) / texel,
      cy = (p[k] * tx + p[k + 1] * ty + p[k + 2] * tz - box[1]) / texel;
    const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy))),
      y1 = Math.min(height - 1, Math.max(ay, by, cy));
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (y0 > y1 || area < 1e-9) return;
    const ad = p[i] * fx + p[i + 1] * fy + p[i + 2] * fz,
      bd = p[j] * fx + p[j + 1] * fy + p[j + 2] * fz - ad,
      cd = p[k] * fx + p[k + 1] * fy + p[k + 2] * fz - ad;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const u = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area,
          v = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area;
        if (u >= 0 && v >= 0 && u + v <= 1)
          paint(y * width + x, ad + u * bd + v * cd);
      }
  };
  for (const source of sources)
    for (let at = 0; at < source.indices.length; at += 3)
      visit(source, at, (cell, d) => {
        if (d > depth[cell]) depth[cell] = d;
      });
  return placed.map(({ plate }) => {
    let seen = 0,
      all = 0;
    for (const at of plate.triangles)
      visit(sources[plate.mesh], at, (cell, d) => {
        all++;
        if (d >= depth[cell] - texel / 10) seen++;
      });
    return all ? seen / all : 0;
  });
}

/**
 * The vertex attribute for each mesh (three numbers a vertex), or undefined where no plate is
 * painted. `place` chooses the band for a plate from where it is and which way it faces.
 */
export function patternCoordinates(
  sources: readonly PatternSource[],
  place: (plate: SurfacePlate) => PatternBand | undefined,
  limits: PlateLimits = SHIP_PLATES,
  /** Quick test on one triangle that skips everything far from any band. */
  reach: (centre: Vec3, normal: Vec3) => boolean = () => true,
): (Float32Array | undefined)[] {
  let placed: Placed[] = [];
  const weld = limits.up / 250;
  for (const [mesh, source] of sources.entries())
    for (const plate of findPlates(source, mesh, weld, reach)) {
      if (plate.area < limits.area) continue;
      const band = place(plate);
      if (!band) continue;
      const [from, to] = plate.span(band.along),
        [low, high] = plate.span(band.up);
      const top = band.base + band.rows * band.cell;
      const inside = Math.min(high, top) - Math.max(low, band.base);
      if (
        to - from < limits.along ||
        inside < limits.up ||
        plate.area < limits.solid * (to - from) * (high - low)
      )
        continue;
      placed.push({ plate, band, from, to });
    }

  const facings = new Map<string, { facing: Vec3; plates: Placed[] }>();
  for (const p of placed) {
    // Eight compass directions and up are enough to tell what is in front.
    const n = p.plate.normal;
    const turn = Math.round(Math.atan2(n[2], n[0]) / (Math.PI / 4));
    const facing: Vec3 =
      Math.abs(n[1]) > 0.7
        ? [0, Math.sign(n[1]), 0]
        : [Math.cos((turn * Math.PI) / 4), 0, Math.sin((turn * Math.PI) / 4)];
    const key = facing.map((v) => v.toFixed(2)).join();
    const group = facings.get(key);
    if (group) group.plates.push(p);
    else facings.set(key, { facing, plates: [p] });
  }
  placed = [...facings.values()].flatMap(({ facing, plates }) => {
    const shares = exposure(sources, plates, facing, limits.up / 5);
    return plates.filter((_, i) => shares[i] >= limits.exposed);
  });

  // A band is a line. Drop pieces of it that are too short to read as one.
  const bands = new Map<string, Placed[]>();
  for (const p of placed) {
    const list = bands.get(p.band.id);
    if (list) list.push(p);
    else bands.set(p.band.id, [p]);
  }
  placed = [];
  for (const list of bands.values()) {
    list.sort((a, b) => a.from - b.from);
    let line: Placed[] = [],
      end = -Infinity;
    const close = () => {
      if (line.length && end - line[0].from >= limits.run) placed.push(...line);
      line = [];
    };
    for (const p of list) {
      if (p.from > end + limits.gap) {
        close();
        end = -Infinity;
      }
      line.push(p);
      end = Math.max(end, p.to);
    }
    close();
  }

  const result: (Float32Array | undefined)[] = sources.map(() => undefined);
  const owners = sources.map(() => new Map<number, string>());
  for (const { plate, band } of placed) {
    const [low, high] = band.fit ? plate.span(band.up) : [band.base, 0];
    const row = band.fit ? (high - low) / band.rows : band.cell;
    const { positions: p, indices } = sources[plate.mesh];
    const owner = owners[plate.mesh];
    const vertices = plate.triangles.flatMap((at) => [
      indices[at],
      indices[at + 1],
      indices[at + 2],
    ]);
    // Smooth-shaded neighbours may share corners. One corner can only be in one band.
    if (vertices.some((v) => (owner.get(v) ?? band.id) !== band.id)) continue;
    const values = (result[plate.mesh] ??= new Float32Array(p.length));
    for (const v of vertices) {
      owner.set(v, band.id);
      const at: Vec3 = [p[3 * v], p[3 * v + 1], p[3 * v + 2]];
      values[3 * v] = dot(at, band.along) / band.cell;
      values[3 * v + 1] = (dot(at, band.up) - low) / row;
      values[3 * v + 2] = band.rows;
    }
  }
  return result;
}

/**
 * One level band round a model that is built from flat plates: a drone, a guard booth, a wall panel.
 * It starts `base` metres up and counts squares from the model's own origin, so wall panels a whole
 * number of squares wide run on from one to the next.
 */
export function levelBand(
  base: number,
  { rows, cell }: { rows: number; cell: number },
  upright: Vec3 = [0, 1, 0],
) {
  return ({ centre, normal }: SurfacePlate): PatternBand | undefined => {
    if (Math.abs(dot(normal, upright)) > 0.3) return undefined;
    const along = unit(cross(upright, normal));
    // Plates that face the same way in the same plane are one line.
    const id = [...along, dot(centre, normal)].map((v) => v.toFixed(1)).join();
    return { id, along, up: upright, base, rows, cell };
  };
}

/**
 * Works out the marks for a set of meshes that belong together and stores them on the vertices.
 * Meshes that are drawn as instances need this once. Returns the meshes that carry a band; every
 * other mesh that shares a material with one of them gets plain marks, because the material reads them.
 */
export function bakePattern(
  parts: readonly { mesh: Mesh; painted?: PatternSource["painted"] }[],
  place: (plate: SurfacePlate) => PatternBand | undefined,
  limits: PlateLimits,
  reach?: (centre: Vec3, normal: Vec3) => boolean,
): Mesh[] {
  const values = patternCoordinates(
    parts.map(({ mesh, painted }) => ({
      positions: mesh.getVerticesData("position")!,
      indices: mesh.getIndices()!,
      painted: painted ?? [{ start: 0, count: mesh.getTotalIndices() }],
    })),
    place,
    limits,
    reach,
  );
  const marked = parts.flatMap(({ mesh }, i) => (values[i] ? [mesh] : []));
  const materials = new Set(marked.map((mesh) => mesh.material));
  for (const [i, { mesh }] of parts.entries()) {
    if (mesh.isVerticesDataPresent(PATTERN_ATTRIBUTE))
      mesh.removeVerticesData(PATTERN_ATTRIBUTE);
    const marks =
      values[i] ??
      (materials.has(mesh.material)
        ? new Float32Array(3 * mesh.getTotalVertices())
        : undefined);
    if (marks) mesh.setVerticesData(PATTERN_ATTRIBUTE, marks, false, 3);
  }
  return marked;
}

/**
 * For smooth shapes such as a sleeve or a chest, where the band goes round and nothing is flat.
 * People share one garment mesh: bake it once from the rest pose, and give each wearer's material its
 * own colours. `at` gives metres along and up the band for a vertex, or undefined off it.
 */
export function patternAround(
  positions: ArrayLike<number>,
  band: { rows: number; cell: number },
  at: (p: Vec3, vertex: number) => readonly [number, number] | undefined,
) {
  const values = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const uv = at([positions[i], positions[i + 1], positions[i + 2]], i / 3);
    if (!uv) continue;
    values[i] = uv[0] / band.cell;
    values[i + 1] = uv[1] / band.cell;
    values[i + 2] = band.rows;
  }
  return values;
}

/** Paints the vertices marked by `patternCoordinates` or `patternAround`. */
export class PatternPaint extends MaterialPluginBase {
  constructor(
    material: PBRMaterial,
    private pattern: SurfacePattern | undefined,
  ) {
    super(material, "PatternPaint", 189, {}, true, true);
    this.doNotSerialize = true;
  }
  /** Without a pattern the paint is plain; the marks stay on the vertices. */
  setPattern(pattern: SurfacePattern | undefined) {
    this.pattern = pattern;
  }
  /** What the band looks like when its squares are smaller than a pixel. */
  mean(): [number, number, number] | undefined {
    if (!this.pattern) return undefined;
    const { a, b } = this.pattern;
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  }
  override getClassName() {
    return "PatternPaint";
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getAttributes(attributes: string[]) {
    attributes.push(PATTERN_ATTRIBUTE);
  }
  override getUniforms(language = ShaderLanguage.GLSL) {
    return {
      ubo: [
        { name: "patternA", size: 4, type: "vec4" },
        { name: "patternB", size: 4, type: "vec4" },
      ],
      fragment:
        language === ShaderLanguage.GLSL
          ? "uniform vec4 patternA; uniform vec4 patternB;"
          : "",
    };
  }
  override bindForSubMesh(buffer: UniformBuffer) {
    const { a, b } = this.pattern ?? { a: PLAIN, b: PLAIN };
    buffer.updateFloat4("patternA", a[0], a[1], a[2], this.pattern ? 1 : 0);
    buffer.updateFloat4("patternB", b[0], b[1], b[2], 0);
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const gpu = language === ShaderLanguage.WGSL;
    if (type === "vertex")
      return {
        CUSTOM_VERTEX_DEFINITIONS: gpu
          ? `attribute ${PATTERN_ATTRIBUTE}: vec3f;\nvarying vPatternAt: vec3f;`
          : `attribute vec3 ${PATTERN_ATTRIBUTE}; varying vec3 vPatternAt;`,
        CUSTOM_VERTEX_MAIN_END: gpu
          ? `vertexOutputs.vPatternAt=vertexInputs.${PATTERN_ATTRIBUTE};`
          : `vPatternAt=${PATTERN_ATTRIBUTE};`,
      };
    if (type !== "fragment") return null;
    const at = gpu ? "fragmentInputs.vPatternAt" : "vPatternAt",
      f = gpu ? "let" : "float",
      v2 = gpu ? "let" : "vec2",
      two = gpu ? "vec2f" : "vec2",
      a = gpu ? "uniforms.patternA" : "patternA",
      b = gpu ? "uniforms.patternB" : "patternB";
    // Squares are averaged over the pixel, so a far band turns into an even grey instead of
    // flickering. `rows` is the same whole number over a painted plate and changes across the
    // edge triangles beside it, which stay plain.
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: gpu
        ? "varying vPatternAt: vec3f;"
        : "varying vec3 vPatternAt;",
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
        ${v2} patternP=${at}.xy;
        ${v2} patternW=max(fwidth(patternP),${two}(0.0001));
        ${f} patternRows=floor(${at}.z+0.5);
        ${f} patternOn=${a}.w*step(0.5,patternRows)*step(abs(${at}.z-patternRows),0.002)
          *clamp(patternP.y/patternW.y+0.5,0.0,1.0)*clamp((patternRows-patternP.y)/patternW.y+0.5,0.0,1.0);
        ${v2} patternI=2.0*(abs(fract((patternP-0.5*patternW)*0.5)-0.5)-abs(fract((patternP+0.5*patternW)*0.5)-0.5))/patternW;
        ${v2} patternS=mix(patternI,${two}(0.0),step(${two}(1.0),patternW*0.5));
        surfaceAlbedo=mix(surfaceAlbedo,mix(${b}.rgb,${a}.rgb,0.5-0.5*patternS.x*patternS.y),patternOn);
      `,
    };
  }
}

/** For simplified far models that keep one colour a vertex. */
export function patternTint(mesh: Mesh, material: PBRMaterial) {
  const paint = material.pluginManager?.getPlugin<PatternPaint>("PatternPaint");
  const colour = paint?.mean();
  const marks = colour && mesh.getVerticesData(PATTERN_ATTRIBUTE);
  if (!marks) return undefined;
  return { colour, on: (vertex: number) => marks[3 * vertex + 2] > 0 };
}
