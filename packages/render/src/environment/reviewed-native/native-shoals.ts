import { unit, type Vec } from "./native_reference_assembly";
import type { ReviewedComposerInput } from "./reviewed-composer-input";
import type { Placement, reliefAssembly } from "./native-relief";

const SPOKES = 48;
/** Bottoms of islands lie under the water sphere at every level of detail. */
export const BURIED_LAND = -0.1;

/** How far the shallow shelf of an authored island reaches in each direction. */
function shoreline(
  mesh: ReviewedComposerInput["variants"][number],
  shelf: ReadonlySet<number>,
) {
  const { positions: p, indices, triangleMaterials } = mesh,
    reach = new Float64Array(SPOKES);
  for (let i = 0; i < indices.length; i += 3) {
    if (!shelf.has(triangleMaterials[i / 3])) continue;
    for (let k = 0; k < 3; k++) {
      const a = indices[i + k] * 3,
        b = indices[i + ((k + 1) % 3)] * 3,
        ex = p[b] - p[a],
        ey = p[b + 1] - p[a + 1];
      for (let s = 0; s < SPOKES; s++) {
        const c = Math.cos((s / SPOKES) * Math.PI * 2),
          d = Math.sin((s / SPOKES) * Math.PI * 2),
          den = c * ey - d * ex;
        if (Math.abs(den) < 1e-9) continue;
        const along = (d * p[a] - c * p[a + 1]) / den,
          far = (p[a] * ey - p[a + 1] * ex) / den;
        if (along >= 0 && along <= 1 && far > reach[s]) reach[s] = far;
      }
    }
  }
  return reach;
}

/** Shallow water around the authored coasts (#240). A flat skirt lies a hair
 * above the water sphere and belongs to the same material, so it costs no draw.
 * The length of its normals says how shallow the water is: one is open sea, two
 * the beach. The water finish turns that into brick steps, and the outer edge
 * has the colours of the sea around it. All levels of detail share the skirt. */
export function nativeShoals(
  kit: ReviewedComposerInput,
  { batches }: Pick<ReturnType<typeof reliefAssembly>, "batches">,
) {
  const shelf = new Set(
      kit.materials.flatMap((m, i) =>
        m.name.endsWith("shelf-blue") ? [i] : [],
      ),
    ),
    water = kit.materials.findIndex((m) => m.name === "deep-cobalt"),
    cache = new Map<string, Float64Array>();
  return (
    island: string,
    id: string,
    { frame, scale }: Pick<Placement, "frame" | "scale">,
    width: number,
    random: () => number,
  ) => {
    let reach = cache.get(island);
    if (!reach) {
      reach = shoreline(
        kit.variants.find((v) => v.name === island)!,
        shelf,
      );
      cache.set(island, reach);
    }
    const { n, u, v, aspect, bend, angle } = frame,
      batch = batches[water],
      first = batch.indices.length / 3,
      start = batch.positions.length / 3,
      turn = Math.atan2(n[1], n[0]),
      a = random() * 6.3,
      b = random() * 6.3;
    const point = (x: number, y: number, height: number, shallow: number) => {
      let east = x * scale,
        north = y * scale * aspect;
      if (bend) {
        const wa = 17 * north + angle,
          wd = 13 * east - angle;
        east += bend * Math.sin(wa);
        north += bend * Math.sin(wd);
      }
      const q = unit(n.map((k, i) => k + u[i] * east + v[i] * north) as Vec);
      batch.positions.push(...(q.map((k) => k * height) as Vec));
      batch.normals.push(...(q.map((k) => k * (1 + shallow)) as Vec));
      // The authored water sphere maps longitude and latitude about Z.
      const side = Math.atan2(q[1], q[0]) - turn;
      batch.uvs.push(
        0.5 +
          (turn + side - Math.round(side / (2 * Math.PI)) * 2 * Math.PI) /
            (2 * Math.PI),
        Math.acos(q[2]) / Math.PI,
      );
    };
    point(0, 0, 1.0022, 1);
    for (let s = 0; s < SPOKES; s++) {
      const t = (s / SPOKES) * Math.PI * 2,
        c = Math.cos(t),
        d = Math.sin(t),
        // Banks reach further on some sides, as a current leaves them.
        out =
          width * (1 + 0.42 * Math.sin(2 * t + a) + 0.27 * Math.sin(5 * t + b)),
        r = reach[s];
      for (const [far, height, shallow] of [
        [r * 0.94, 1.0022, 1],
        [r + out * 0.4, 1.0018, 0.6],
        [r + out, 1.0012, 0],
      ])
        point(c * far, d * far, height, shallow);
    }
    for (let s = 0; s < SPOKES; s++) {
      const p = start + 1 + s * 3,
        q = start + 1 + ((s + 1) % SPOKES) * 3;
      batch.indices.push(start, p, q);
      for (let k = 0; k < 2; k++)
        batch.indices.push(
          p + k,
          p + k + 1,
          q + k + 1,
          p + k,
          q + k + 1,
          q + k,
        );
    }
    batch.ranges.push({
      firstTriangle: first,
      triangleCount: batch.indices.length / 3 - first,
      partId: id,
    });
  };
}
