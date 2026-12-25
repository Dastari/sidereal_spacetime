/** Leaves out of the factory machines the triangles that nobody can see: what
 * lies inside the other shapes of the same part. Undersides stay (owner,
 * 2026-12-23: every object holds up from every angle, even from below).
 *   npx tsx scripts/art_library/industry/lean.ts FILE...          rewrites these GLB files
 *   npx tsx scripts/art_library/industry/lean.ts --slim FILE...   and drops bevels too small to see
 * A part that moves is only compared with itself, so nothing opens up while the
 * machine works. Nodes, clips, connectors, materials and outlines stay the same. */
import { readFileSync, writeFileSync } from "node:fs";
import { MeshoptSimplifier } from "meshoptimizer/simplifier";
import { rayIndex, raysToward } from "../../triangle-rays";

const { accessorData, readGlb } = await import(
  new URL("../../build-authored-template-lod.mjs", import.meta.url).href
);
type Accessor = {
  bufferView: number;
  componentType: number;
  type: string;
  count: number;
  min?: number[];
  max?: number[];
};
type Primitive = {
  material: number;
  indices: number;
  attributes: Record<string, number>;
};
type Doc = {
  nodes: { mesh?: number; translation?: number[] }[];
  meshes: { name: string; primitives: Primitive[] }[];
  animations: {
    channels: { target: { node: number } }[];
    samplers: { input: number; output: number }[];
  }[];
  accessors: Accessor[];
  bufferViews: {
    buffer: number;
    byteOffset: number;
    byteLength: number;
    target?: number;
  }[];
  buffers: { byteLength: number }[];
};
const DIRECTIONS = 512,
  /** Between the points of one triangle, and how far they stand off its surface. */
  SPACING_M = 0.02,
  OFFSET_M = 1e-5,
  /** Rays from outside in one round of the second search. */
  ROUND = 300_000;

/** Bevels below this are an eighth of a pixel in the normal view. */
const SLIM_M = 0.004;

const directions = Array.from({ length: DIRECTIONS }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / DIRECTIONS,
    r = Math.sqrt(1 - y * y),
    a = i * Math.PI * (3 - Math.sqrt(5));
  return [r * Math.cos(a), y, r * Math.sin(a)] as const;
});

/** Which of the triangles can be seen past all the others. */
function seen(triangles: number[][]) {
  const { escapes, first, struck } = rayIndex(triangles),
    shown = triangles.map(() => false);
  const look = (rounds: number) => {
    for (let more = true; more && rounds; rounds--) {
      more = false;
      for (const ray of raysToward(triangles, ROUND, (rounds + 1) * 7919))
        if (first(...ray) < Infinity && !shown[struck()])
          more = shown[struck()] = true;
    }
  };
  look(1);
  let turn = 0;
  const visible = (v: number[]) => {
    const u = [v[3] - v[0], v[4] - v[1], v[5] - v[2]],
      w = [v[6] - v[0], v[7] - v[1], v[8] - v[2]],
      n = [
        u[1] * w[2] - u[2] * w[1],
        u[2] * w[0] - u[0] * w[2],
        u[0] * w[1] - u[1] * w[0],
      ],
      length = Math.hypot(...n);
    if (!(length > 0)) return false;
    const steps = Math.min(
      16,
      Math.max(
        3,
        Math.ceil(Math.max(Math.hypot(...u), Math.hypot(...w)) / SPACING_M),
      ),
    );
    for (let i = 0; i <= steps; i++)
      for (let j = 0; i + j <= steps; j++) {
        // Points close to the corners and edges, never on them.
        const a = 0.01 + (0.97 * i) / steps,
          b = 0.01 + (0.97 * j) / steps,
          at = OFFSET_M / length;
        turn = 1 - turn;
        for (let q = turn; q < DIRECTIONS; q += 2) {
          const d = directions[q]!;
          if (
            d[0] * n[0] + d[1] * n[1] + d[2] * n[2] > 0 &&
            escapes(
              v[0] + u[0] * a + w[0] * b + n[0] * at,
              v[1] + u[1] * a + w[1] * b + n[1] * at,
              v[2] + u[2] * a + w[2] * b + n[2] * at,
              ...d,
            )
          )
            return true;
        }
      }
    return false;
  };
  triangles.forEach((v, i) => (shown[i] ||= visible(v)));
  look(8);
  return shown;
}

/** The same outline within `SLIM_M`, with fewer triangles. */
function slimmer(indices: number[], positions: number[], normals: number[]) {
  const [out] = MeshoptSimplifier.simplifyWithAttributes(
    Uint32Array.from(indices),
    Float32Array.from(positions),
    3,
    Float32Array.from(normals),
    3,
    [0.02, 0.02, 0.02],
    null,
    3,
    SLIM_M,
    ["ErrorAbsolute", "Permissive"],
  );
  return out.length ? [...out] : indices;
}

export function lean(bytes: Uint8Array, slim = false) {
  const { json, binary } = readGlb(bytes) as { json: Doc; binary: Buffer },
    values = (i: number): number[] => accessorData(json, binary, i).values,
    accessors: Accessor[] = [],
    views: Doc["bufferViews"] = [],
    parts: Buffer[] = [],
    kept = new Map<string, number>();
  let size = 0;
  const add = (
    like: Accessor,
    target: number | undefined,
    data: Buffer,
    over: Partial<Accessor>,
  ) => {
    // Equal data is stored once, as in the source.
    const key = `${like.componentType} ${like.type} ${target} ${data.toString("latin1")}`,
      had = kept.get(key);
    if (had !== undefined) return had;
    const padded = Buffer.concat([data, Buffer.alloc(-data.length & 3)]);
    views.push({
      buffer: 0,
      byteOffset: size,
      byteLength: data.length,
      ...(target ? { target } : {}),
    });
    parts.push(padded);
    size += padded.length;
    accessors.push({ ...like, ...over, bufferView: views.length - 1 });
    kept.set(key, accessors.length - 1);
    return accessors.length - 1;
  };
  let before = 0,
    after = 0;
  json.meshes.forEach((mesh, m) => {
    const nodes = json.nodes.filter((n) => n.mesh === m),
      triangles: number[][] = [];
    const sources = mesh.primitives.map((p) => {
      const position = values(p.attributes.POSITION!),
        indices = values(p.indices),
        from = triangles.length;
      for (let i = 0; i < indices.length; i += 3)
        triangles.push(
          [0, 1, 2].flatMap((k) =>
            position.slice(indices[i + k]! * 3, indices[i + k]! * 3 + 3),
          ),
        );
      return { p, indices, from };
    });
    const count = triangles.length;
    const shown = seen(triangles);
    before += count * nodes.length;
    for (const { p, indices, from } of sources) {
      const place = new Map<number, number>();
      let next: number[] = [];
      for (let i = 0; i < indices.length; i++)
        if (shown[from + Math.floor(i / 3)]) {
          const v = indices[i]!;
          if (!place.has(v)) place.set(v, place.size);
          next.push(place.get(v)!);
        }
      // A material that is hidden altogether keeps one triangle: the clips and tints look for it.
      if (!next.length) {
        for (let k = 0; k < 3; k++) (place.set(indices[k]!, k), next.push(k));
      }
      const of = (name: string) => {
        const all = values(p.attributes[name]!);
        return [...place.keys()].flatMap((v) => all.slice(v * 3, v * 3 + 3));
      };
      if (slim) {
        const source = [...place.keys()],
          fewer = slimmer(next, of("POSITION"), of("NORMAL"));
        place.clear();
        next = fewer.map((v) => {
          if (!place.has(source[v]!)) place.set(source[v]!, place.size);
          return place.get(source[v]!)!;
        });
      }
      after += (next.length / 3) * nodes.length;
      const order = [...place.keys()];
      for (const [name, i] of Object.entries(p.attributes)) {
        const a = json.accessors[i]!,
          all = values(i),
          wide = all.length / a.count,
          out = order.flatMap((v) => all.slice(v * wide, v * wide + wide));
        if (a.componentType !== 5126) throw Error(name + " is not in floats");
        const span = (pick: (...n: number[]) => number) =>
          Array.from({ length: wide }, (_, k) =>
            out.reduce((x, y, j) => (j % wide === k ? pick(x, y) : x), out[k]!),
          );
        p.attributes[name] = add(
          a,
          34962,
          Buffer.from(Float32Array.from(out).buffer),
          {
            count: order.length,
            ...(a.min ? { min: span(Math.min), max: span(Math.max) } : {}),
          },
        );
      }
      p.indices = add(
        { bufferView: 0, componentType: 5123, type: "SCALAR", count: 0 },
        34963,
        Buffer.from(Uint16Array.from(next).buffer),
        { count: next.length },
      );
    }
  });
  for (const { samplers } of json.animations)
    for (const s of samplers)
      for (const key of ["input", "output"] as const) {
        const a = json.accessors[s[key]]!;
        s[key] = add(
          a,
          undefined,
          Buffer.from(Float32Array.from(values(s[key])).buffer),
          {},
        );
      }
  json.accessors = accessors;
  json.bufferViews = views;
  json.buffers = [{ byteLength: size }];
  const head = Buffer.from(JSON.stringify(json)),
    text = Buffer.concat([head, Buffer.alloc(-head.length & 3, " ")]),
    chunk = (kind: number, data: Buffer) => {
      const h = Buffer.alloc(8);
      h.writeUInt32LE(data.length, 0);
      h.writeUInt32LE(kind, 4);
      return Buffer.concat([h, data]);
    },
    body = Buffer.concat([
      chunk(0x4e4f534a, text),
      chunk(0x004e4942, Buffer.concat(parts)),
    ]),
    start = Buffer.alloc(12);
  start.write("glTF", 0, "latin1");
  start.writeUInt32LE(2, 4);
  start.writeUInt32LE(12 + body.length, 8);
  return { bytes: Buffer.concat([start, body]), before, after };
}

await MeshoptSimplifier.ready;
const slim = process.argv[2] === "--slim";
for (const file of process.argv.slice(slim ? 3 : 2)) {
  const source = readFileSync(file),
    { bytes, before, after } = lean(source, slim);
  writeFileSync(file, bytes);
  console.log(
    `${file}: ${before} -> ${after} triangles, ${source.length} -> ${bytes.length} bytes`,
  );
}
