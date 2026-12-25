import { reliefFrame } from "./native-relief";
import {
  craterAssembly,
  craterDebris,
  craterGround,
  craterRegion,
  youngCraters,
} from "./crater-moon-composition";
import { globeAnchor, seeded } from "./native_reference_assembly";
import type { ReviewedComposerInput } from "./reviewed-composer-input";

const SCALES = [
  0.43, 0.39, 0.42, 0.4, 0.44, 0.39, 0.41, 0.4, 0.43, 0.39, 0.42, 0.4,
];

/** Native battered regions retain their two crater cavities. Keep narrow
 * seams on the opposing shelves, clear of the depressions and their rims. */
export function composeRockyReference(
  kit: ReviewedComposerInput,
  seed: number,
  _lod: 0 | 1 | 2,
) {
  const random = seeded(seed),
    phase = random() * Math.PI * 2;
  const regions = SCALES.map((scale, i) =>
    craterRegion(
      reliefFrame(globeAnchor(i, 12, phase), random() * Math.PI * 2),
      scale,
      i % 2 === 1,
    ),
  );
  const assembly = craterAssembly(kit, regions),
    { emit, finish } = assembly;
  emit("ground-sphere", "ground", craterGround(regions));
  const debris = seeded(seed ^ 0x2a945);
  for (const [i, region] of regions.entries()) {
    const { frame, scale, second } = region;
    emit(second ? "battered-region-b" : "battered-region-a", "region-" + i, {
      frame,
      scale,
      height: scale,
    });
    // Anchor heights come from the two variant-specific planar shelf tops.
    emit("mineral-seam", "seam-" + i, {
      frame,
      scale: scale * (0.72 + 0.14 * random()),
      height: scale * 0.88,
      offset: [-0.35 * scale, -0.92 * scale, (second ? 0.105 : 0.125) * scale],
      spin: (random() - 0.5) * 0.25,
    });
    emit("angular-outcrops", "outcrop-" + i, {
      frame,
      scale: scale * 0.4,
      height: scale * (0.38 + 0.24 * random()),
      offset: [-0.5 * scale, 0.74 * scale, (second ? 0.125 : 0.105) * scale],
      spin: random() * Math.PI,
    });
    craterDebris(assembly, i, region, debris);
  }
  youngCraters(assembly, regions, phase, seeded(seed ^ 0x6b1d5));
  return finish();
}
