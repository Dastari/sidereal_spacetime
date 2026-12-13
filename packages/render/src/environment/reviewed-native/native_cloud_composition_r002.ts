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
) {
  if (![seed, coverage, phase].every(Number.isFinite))
    throw new Error("Native cloud inputs must be finite");
  for (const name of new Set(BANKS))
    if (!kit.variants.some((v) => v.name === name))
      throw new Error(`Missing native cloud variant ${name}`);
  const assembly = nativeAssembly(kit),
    random = seeded((seed >>> 0) ^ 0x6d2b79f5),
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
  const directionPhase = random() * Math.PI * 2,
    c = Math.cos(phase),
    s = Math.sin(phase);
  for (let i = 0; i < count; i++) {
    // The fixed anchor population preserves every existing bank when coverage rises.
    // Unequal sweep scale and thickness avoid a continuous planetary ribbon.
    const scale = 0.225 + random() * 0.125,
      rotation = (random() - 0.5) * 1.15,
      altitude = 0.125 + random() * 0.012;
    const name = BANKS[i % BANKS.length],
      heightScale = name === "cloud-towering-bank" ? 0.076 : 0.084;
    const place = tangent(
      globeAnchor(ANCHOR_ORDER[i], NATIVE_CLOUD_BANK_LIMIT, directionPhase),
      scale,
      rotation,
      altitude,
      true,
      heightScale,
    );
    assembly.emit(name, `cloud-bank-${String(i).padStart(3, "0")}`, (v) => {
      // Shear across the local wind axis to arc the long authored banks.
      const p = place([
        v[0],
        v[1] + 0.32 * Math.sin(v[0] * 2.2 + rotation),
        v[2],
      ]);
      return [c * p[0] + s * p[2], p[1], -s * p[0] + c * p[2]] as Vec;
    });
  }
  return assembly.finish();
}
