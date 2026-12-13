import { reliefAssembly, reliefFrame } from "./native-relief";
import {
  globeAnchor,
  seeded,
  unit,
  type Vec,
} from "./native_reference_assembly";
import type { ReviewedComposerInput } from "./reviewed-composer-input";

function bowl(
  p: Vec,
  centre: Vec,
  scale: number,
  inner: number,
  falloff: number,
) {
  const dx = p[0] - centre[0],
    dy = p[1] - centre[1],
    dz = p[2] - centre[2];
  const squared = dx * dx + dy * dy + dz * dz;
  if (squared >= ((inner + falloff) * scale) ** 2) return 0;
  const t = Math.max(0, (Math.sqrt(squared) / scale - inner) / falloff);
  return 1 - t * t * (3 - 2 * t);
}

/** Native battered regions retain their two crater cavities. Keep narrow
 * seams on the opposing shelves, clear of the depressions and their rims. */
export function composeRockyReference(
  kit: ReviewedComposerInput,
  seed: number,
  _lod: 0 | 1 | 2,
  diagnostic = false,
) {
  const { emit, finish } = reliefAssembly(kit);
  const random = seeded(seed),
    phase = random() * Math.PI * 2;
  const scales = [
    0.43, 0.39, 0.42, 0.4, 0.44, 0.38, 0.41, 0.4, 0.43, 0.39, 0.42, 0.4,
  ];
  const regions = Array.from({ length: diagnostic ? 1 : 12 }, (_, i) => {
    const scale = diagnostic ? 0.32 : scales[i];
    const frame = diagnostic
      ? reliefFrame([0.452, 0.388, 0.794], 0)
      : reliefFrame(globeAnchor(i, 12, phase), random() * Math.PI * 2);
    const pit = unit(
      frame.n.map(
        (v, k) => v + (1.22 * frame.u[k] + 0.07 * frame.v[k]) * scale,
      ) as Vec,
    );
    return { scale, frame, pit };
  });
  emit("ground-sphere", "ground", (v: Vec): Vec => {
    const p = unit(v);
    let depression = 0;
    for (const { scale, frame, pit } of regions) {
      depression = Math.max(
        depression,
        scale * 0.37 * bowl(p, frame.n, scale, 0.47, 0.4),
        scale * 0.22 * bowl(p, pit, scale, 0.22, 0.2),
      );
    }
    return [
      p[0] * (1 - depression),
      p[1] * (1 - depression),
      p[2] * (1 - depression),
    ];
  });
  for (const [i, { scale, frame }] of regions.entries()) {
    const second = i % 2 === 1;
    emit(
      second ? "battered-region-b" : "battered-region-a",
      diagnostic ? "region-diagnostic" : "region-" + i,
      { frame, scale, height: scale },
    );
    if (diagnostic) continue;
    // Anchor heights come from the two variant-specific planar shelf tops.
    emit("mineral-seam", "seam-" + i, {
      frame,
      scale: scale * (0.57 + 0.21 * random()),
      height: scale * 0.63,
      offset: [-0.35 * scale, -0.92 * scale, (second ? 0.105 : 0.125) * scale],
      spin: (random() - 0.5) * 0.25,
    });
    emit("angular-outcrops", "outcrop-" + i, {
      frame,
      scale: scale * 0.4,
      height: scale * (0.22 + 0.18 * random()),
      offset: [-0.5 * scale, 0.74 * scale, (second ? 0.125 : 0.105) * scale],
      spin: random() * Math.PI,
    });
  }
  return finish();
}
