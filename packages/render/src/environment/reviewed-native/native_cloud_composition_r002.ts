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
  7, 11, 1, 15, 5, 9, 8, 3, 12, 4, 13, 2, 14, 6, 10, 0,
] as const;
// Each Blender cloud contains disconnected puffs. Group by shared indices so
// gusts move whole puffs without stretching their sides or tearing the mesh.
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
  const centres: number[] = [],
    counts: number[] = [];
  const ids = new Map<number, number>();
  const lobe = parent.map((_, i) => {
    const key = root(i);
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
      centres.push(0);
      counts.push(0);
    }
    centres[id] += mesh.positions[i * 3];
    counts[id]++;
    return id;
  });
  return { lobe, centres: centres.map((v, i) => v / counts[i]) };
}

/** Worker-safe assembly of exact native cloud lobes. No per-frame rebuild or LOD input.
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
  const directionPhase = random() * Math.PI * 2,
    c = Math.cos(phase),
    s = Math.sin(phase);
  for (let i = 0; i < count; i++) {
    // The fixed anchor population preserves every existing bank when coverage rises.
    // Unequal sweep scale and thickness avoid a continuous planetary ribbon.
    const anchor = globeAnchor(
      ANCHOR_ORDER[i],
      NATIVE_CLOUD_BANK_LIMIT,
      directionPhase,
    );
    const scale = (marine ? 0.173 : 0.208) + random() * 0.105,
      rotation = (random() - 0.5) * (marine ? 0.44 : 0.52) - anchor[1] * 0.18,
      altitude = (marine ? 0.129 : 0.136) + random() * 0.012;
    const name =
        marine && i % 5 === 4 ? "cloud-broken-wisp" : BANKS[i % BANKS.length],
      heightScale =
        (name === "cloud-towering-bank" ? 0.076 : 0.084) *
        (marine ? 1.35 : 1.4);
    let shape = shapes.get(name);
    if (!shape) {
      shape = cloudLobes(kit.variants.find((v) => v.name === name)!);
      shapes.set(name, shape);
    }
    const { lobe, centres } = shape;
    const gust = seeded(
      seed ^ Math.imul(i, 0x9e3779b9) ^ (marine ? 0x96a952c3 : 0xc5a7142f),
    );
    const wind = (i % 2 ? 1 : -1) * (marine ? 0.16 : 0.1);
    const drift = centres.map((x) => [
      x * (marine ? -0.02 : -0.035) + (gust() - 0.5) * 0.16,
      wind * Math.sin(x * 2.15 + rotation) + (gust() - 0.5) * 0.25,
      (gust() - 0.5) * 0.1,
    ]);
    const place = tangent(anchor, scale, rotation, altitude, true, heightScale);
    assembly.emit(name, `cloud-bank-${String(i).padStart(3, "0")}`, (v, j) => {
      const [dx, dy, dz] = drift[lobe[j]];
      const p = place([v[0] + dx, v[1] + dy, v[2] + dz]);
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
    colours[j] = 1 - 0.47 * shade;
    colours[j + 1] = 1 - 0.33 * shade;
    colours[j + 2] = colours[j + 3] = 1;
  }
  return colours;
}
