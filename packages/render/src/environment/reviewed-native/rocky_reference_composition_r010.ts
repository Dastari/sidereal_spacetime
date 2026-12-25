import { reliefAssembly, reliefFrame } from "./native-relief";
import { exposedRelief } from "./native-scree";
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

// Landing sites in the two authored charts, in local kit units. The first
// three sit on the same shelf around the secondary pit. The other four
// follow district top heights in build_rocky_native_kit_r010.py. Leave the
// weathered lip and the recessed central bowl clear on both variants.
const rimSites = [
  // X, Y, shelf A, shelf B, along-strike angle
  [1.22, -0.46, 0.124, 0.124, 0],
  [0.86, 0.42, 0.124, 0.124, 0.76],
  [1.59, -0.25, 0.124, 0.124, 1.04],
  [-1.35, -0.53, 0.17, 0.136, 0.32],
  [-0.67, 0.77, 0.11, 0.1265, 0.15],
  [0.08, -0.87, 0.13, 0.1105, -0.45],
  [1.21, 0.89, 0.09, 0.099, 0.97],
] as const;

/** Eight faces of the small crater have a finish that nothing else here uses.
 * As part of its sunlit rim they do not ask for a draw of their own. */
function rimmed(
  mesh: ReviewedComposerInput["variants"][number],
): ReviewedComposerInput["variants"][number] {
  return mesh.name === "crater-small"
    ? {
        ...mesh,
        triangleMaterials: Array.from(mesh.triangleMaterials, (role) =>
          role === 5 ? 1 : role,
        ),
      }
    : mesh;
}

/** Native battered regions retain their two crater cavities. Keep narrow
 * seams on the opposing shelves, clear of the depressions and their rims. */
export function composeRockyReference(
  kit: ReviewedComposerInput,
  seed: number,
  _lod: 0 | 1 | 2,
  diagnostic = false,
) {
  // The deepest bowl is 0.44 × 0.37 deep. The ground triangles still
  // enclose radius 0.835. At the smallest chart scale (0.39) the district
  // undersides at -0.43 cannot reach radius 0.833.
  const exposed = exposedRelief(kit, (name) =>
    name.startsWith("battered-region-") ? -0.429 : undefined,
  );
  const { emit, finish } = reliefAssembly(
    diagnostic ? kit : { ...exposed, variants: exposed.variants.map(rimmed) },
  );
  const random = seeded(seed),
    phase = random() * Math.PI * 2;
  const scales = [
    0.43, 0.39, 0.42, 0.4, 0.44, 0.39, 0.41, 0.4, 0.43, 0.39, 0.42, 0.4,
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
  const debris = seeded(seed ^ 0x2a945);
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
    for (const [j, [x, y, a, b, angle]] of rimSites.entries()) {
      const ledge = debris() < 0.56;
      emit(
        ledge ? "fractured-shelf" : "angular-outcrops",
        "ejecta-" + i + "-" + j,
        {
          frame,
          scale: scale * (ledge ? 0.14 : 0.2) * (0.75 + 0.5 * debris()),
          height: scale * (ledge ? 0.59 : 0.28) * (0.72 + 0.55 * debris()),
          offset: [x * scale, y * scale, (second ? b : a) * scale],
          spin: angle + (debris() - 0.5) * 0.54,
        },
      );
    }
  }
  if (!diagnostic) {
    // The widest plains lie between the regions (#240). Give each a young
    // crater of the kit with broken ledges thrown up around its rim. Bases
    // reach below the lowest shelf, so nothing floats where the ground dips.
    const taken = regions.flatMap(({ frame, pit }) => [frame.n, pit]);
    const sites = Array.from({ length: 192 }, (_, i) =>
      globeAnchor(i, 192, phase + 0.73),
    );
    const young = seeded(seed ^ 0x6b1d5);
    for (let i = 0; i < 7; i++) {
      const near = (p: Vec) =>
        Math.max(...taken.map((t) => t[0] * p[0] + t[1] * p[1] + t[2] * p[2]));
      const site = sites.reduce((a, b) => (near(b) < near(a) ? b : a));
      taken.push(site);
      const frame = reliefFrame(site, young() * Math.PI * 2);
      const scale = 0.27 + 0.1 * young();
      emit("crater-small", "young-crater-" + i, {
        frame,
        scale,
        height: scale * 0.8,
        offset: [0, 0, 0.052],
      });
      for (let k = 0; k < 4; k++) {
        const angle = (k + 0.3 + 0.5 * young()) * (Math.PI / 2),
          reach = scale * (0.62 + 0.42 * young()),
          ledge = young() < 0.6;
        emit(
          ledge ? "fractured-shelf" : "angular-outcrops",
          "young-ejecta-" + i + "-" + k,
          {
            frame,
            scale: (ledge ? 0.075 : 0.1) * (0.8 + 0.5 * young()),
            height: (ledge ? 0.27 : 0.17) * (0.8 + 0.6 * young()),
            offset: [Math.cos(angle) * reach, Math.sin(angle) * reach, 0.046],
            spin: angle + Math.PI / 2,
          },
        );
      }
    }
  }
  return finish();
}
