import type { ReviewedComposerInput as NativePlanetKit } from "./reviewed-composer-input";
import {
  globeAnchor,
  nativeAssembly,
  seeded,
  tangent,
  type Vec,
} from "./native_reference_assembly";

const BANKS = [
  "cloud-towering-bank",
  "cloud-swept-bank",
  "cloud-broken-wisp",
  "cloud-swept-bank",
  "cloud-towering-bank",
] as const;
export const NATIVE_CLOUD_BANK_LIMIT = 16;
// The first seven anchors cover the sphere with caps of about 60°.
// Keep a fixed prefix at every coverage so changing density does not move weather.
const ANCHOR_ORDER = [
  7, 11, 1, 15, 5, 9, 8, 3, 10, 4, 13, 2, 14, 6, 12, 0,
] as const;
// Each Blender cloud contains disconnected puffs. Group by shared indices so
// gusts move and scale whole puffs around their centres without tearing the mesh.
function cloudLobes(mesh: NativePlanetKit["variants"][number]) {
  const parent = Uint32Array.from(
    { length: mesh.positions.length / 3 },
    (_, i) => i,
  );
  function root(index: number) {
    while (parent[index] !== index) {
      parent[index] = parent[parent[index]];
      index = parent[index];
    }
    return index;
  }
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const first = root(mesh.indices[i]);
    parent[root(mesh.indices[i + 1])] = first;
    parent[root(mesh.indices[i + 2])] = first;
  }
  const lower: Vec[] = [],
    upper: Vec[] = [];
  const ids = new Map<number, number>();
  const lobe = parent.map((_, i) => {
    const key = root(i);
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
      lower.push([Infinity, Infinity, Infinity]);
      upper.push([-Infinity, -Infinity, -Infinity]);
    }
    for (let j = 0; j < 3; j++) {
      const v = mesh.positions[i * 3 + j];
      lower[id][j] = Math.min(lower[id][j], v);
      upper[id][j] = Math.max(upper[id][j], v);
    }
    return id;
  });
  const centres = lower.map(
    (min, i) => min.map((v, j) => (v + upper[i][j]) * 0.5) as Vec,
  );
  // Expand the flat facets within each puff's bounds. This monotone
  // cubic keeps both extremes fixed and preserves the narrow bevel faces.
  // Reuse the result for every bank of the same authored Blender shape.
  const corners = new Float32Array(mesh.positions.length);
  for (let i = 0; i < lobe.length; i++) {
    const id = lobe[i];
    for (let axis = 0; axis < 3; axis++) {
      const centre = centres[id][axis];
      const q = mesh.positions[3 * i + axis] - centre;
      const t = Math.abs(q) / Math.max(1e-6, upper[id][axis] - centre);
      corners[3 * i + axis] = centre + q * (1 + (1 - t) * (1.22 - 0.52 * t));
    }
  }
  return { lobe, centres, corners };
}

/** Worker-safe assembly retaining the native cloud topology. No per-frame rebuild or LOD input.
 * Weather uses an independent salted seed and hemisphere-interleaved anchors.
 * Every positive coverage has at least two banks, one in each hemisphere.
 * Coverage adds stable bank IDs; phase is one rigid rotation of the complete field.
 * Runtime drift should rotate the retained cloud root instead of rebuilding buffers.
 * Output batch order is the kit material order, with original linear PBR colors.
 */
export function composeNativeClouds(
  kit: NativePlanetKit,
  seed: number,
  coverage: number,
  phase = 0,
  climate: "temperate" | "ocean" = "temperate",
) {
  if (![seed, coverage, phase].every(Number.isFinite))
    throw new Error("Native cloud inputs must be finite");
  for (const name of new Set(BANKS))
    if (!kit.variants.some((v) => v.name === name))
      throw new Error(`Missing native cloud variant ${name}`);
  const marine = climate === "ocean",
    assembly = nativeAssembly(kit),
    random = seeded((seed >>> 0) ^ (marine ? 0x8cad6467 : 0x6d2b79f5)),
    count =
      coverage <= 0
        ? 0
        : Math.max(
            2,
            Math.ceil(
              (1 - (1 - Math.min(1, coverage)) ** 1.7) *
                NATIVE_CLOUD_BANK_LIMIT,
            ),
          );
  const shapes = new Map<string, ReturnType<typeof cloudLobes>>();
  const directionPhase = random() * Math.PI * 2 + (marine ? 1.05 : -0.67),
    c = Math.cos(phase),
    s = Math.sin(phase);
  for (let i = 0; i < count; i++) {
    // The fixed anchor population preserves every existing bank when coverage rises.
    // Unequal sweep scale and thickness avoid a continuous planetary ribbon.
    // Southern banks follow a separate wind belt. Over water its track
    // also bends toward the equator. tangent normalizes the direction.
    const anchor = globeAnchor(
      ANCHOR_ORDER[i],
      NATIVE_CLOUD_BANK_LIMIT,
      directionPhase + (ANCHOR_ORDER[i] >= 11 ? (marine ? 0.57 : 0.47) : 0),
    );
    if (marine && anchor[1] < 0) anchor[1] *= 0.72;
    const scale = (marine ? 0.27 : 0.28) + random() * 0.103,
      rotation = (random() - 0.5) * (marine ? 0.44 : 0.52) - anchor[1] * 0.18,
      altitude = (marine ? 0.097 : 0.127) + random() * 0.021;
    const name =
        marine && i % 5 === 4 ? "cloud-broken-wisp" : BANKS[i % BANKS.length],
      heightScale = (name === "cloud-towering-bank" ? 0.076 : 0.084) * 1.92;
    let shape = shapes.get(name);
    if (!shape) {
      shape = cloudLobes(kit.variants.find((v) => v.name === name)!);
      shapes.set(name, shape);
    }
    const { lobe, centres, corners } = shape;
    const gust = seeded(
      seed ^ Math.imul(i, 0x9e3779b9) ^ (marine ? 0x96a952c3 : 0xc5a7142f),
    );
    const wind = (i % 2 ? 1 : -1) * (marine ? 0.21 : 0.185);
    const front = (gust() - 0.5) * 0.49;
    // The tallest lobes form a connected core. Peel smaller puffs off
    // both flanks and turn them about their own axes as the wind shifts.
    const drift = centres.map(([x, y, z]) => {
      const size = 0.36 + gust() * 0.4 + Math.max(0, z) * 0.11;
      const gap = x > front ? 0.083 : -0.083;
      const dx = x * 0.707 + gap + (gust() - 0.5) * 0.16;
      const dy =
        y * 0.98 + wind * Math.sin(x * 2.15 + rotation) + (gust() - 0.5) * 0.26;
      const dz = z * 1.14 + (gust() - 0.5) * 0.25;
      const turn = wind * Math.sin(x * 4) + (gust() - 0.5) * 0.86;
      return {
        dx,
        dy,
        dz,
        east: Math.cos(turn) * size,
        north: Math.sin(turn) * size,
        rise: size * 1.18,
      };
    });
    const place = tangent(anchor, scale, rotation, altitude, true, heightScale);
    assembly.emit(name, `cloud-bank-${String(i).padStart(3, "0")}`, (_v, j) => {
      const id = lobe[j],
        centre = centres[id];
      const { dx, dy, dz, east, north, rise } = drift[id];
      const u = corners[3 * j] - centre[0],
        v = corners[3 * j + 1] - centre[1];
      const p = place([
        dx + u * east - v * north,
        dy + u * north + v * east,
        dz + (corners[3 * j + 2] - centre[2]) * rise,
      ]);
      return [c * p[0] + s * p[2], p[1], -s * p[0] + c * p[2]] as Vec;
    });
  }
  return assembly.finish();
}

/** Cool shelf shadows separate white towers from the lower puffs. Use the
 * existing per-corner colour channel, preserving opacity and material roles. */
export function cloudColours(positions: Float32Array, normals: Float32Array) {
  const colours = new Float32Array((positions.length / 3) * 4);
  for (let i = 0, j = 0; i < positions.length; i += 3, j += 4) {
    const up =
      positions[i] * normals[i] +
      positions[i + 1] * normals[i + 1] +
      positions[i + 2] * normals[i + 2];
    const shade = Math.max(0, Math.min(1, 0.63 - 0.7 * up));
    colours[j] = 1 - 0.63 * shade;
    colours[j + 1] = 1 - 0.43 * shade;
    colours[j + 2] = colours[j + 3] = 1;
  }
  return colours;
}
