import { reliefAssembly, reliefFrame } from "./native-relief";
import { exposedRelief } from "./native-scree";
import {
  globeAnchor,
  seeded,
  unit,
  type Vec,
} from "./native_reference_assembly";
import type { ReviewedComposerInput } from "./reviewed-composer-input";

type Region = {
  scale: number;
  frame: ReturnType<typeof reliefFrame>;
  /** The second, smaller hole beside the middle of a region. */
  pit: Vec;
  /** The two authored regions have shelves of different heights. */
  second: boolean;
};
type Assembly = ReturnType<typeof reliefAssembly>;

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

/** How deep under the ball a face must lie to be left out: more than its flat
 * triangles sink below the curve they stand for. */
const COVER = 0.975;
/** The crater kit without what lies inside the closed ball. The deepest bowl
 * is 0.44 × 0.37 deep. The ground triangles still enclose radius 0.835. At the
 * smallest chart scale (0.37) the undersides at -0.43 reach radius 0.841.
 * Eight faces of the small crater have a finish that nothing else here uses.
 * As part of its sunlit rim they do not ask for a draw of their own. */
export function craterAssembly(
  kit: ReviewedComposerInput,
  regions: readonly Region[],
) {
  const exposed = exposedRelief(kit, (name) =>
    name.startsWith("battered-region-") ? -0.429 : undefined,
  );
  const surface = craterGround(regions);
  const covered = (x: number, y: number, z: number) => {
    const r2 = x * x + y * y + z * z;
    if (r2 >= COVER * COVER) return false;
    const [a, b, c] = surface([x, y, z]);
    return Math.sqrt(r2) < Math.hypot(a, b, c) - 1 + COVER;
  };
  return reliefAssembly(
    {
      ...exposed,
      variants: exposed.variants.map((mesh) =>
        mesh.name === "crater-small"
          ? {
              ...mesh,
              triangleMaterials: Array.from(mesh.triangleMaterials, (role) =>
                role === 5 ? 1 : role,
              ),
            }
          : mesh,
      ),
    },
    undefined,
    covered,
  );
}

export function craterRegion(
  frame: Region["frame"],
  scale: number,
  second: boolean,
): Region {
  const pit = unit(
    frame.n.map(
      (v, k) => v + (1.22 * frame.u[k] + 0.07 * frame.v[k]) * scale,
    ) as Vec,
  );
  return { scale, frame, pit, second };
}

/** The ball under the regions, pressed in below both holes of each. */
export const craterGround =
  (regions: readonly Region[]) =>
  (v: Vec): Vec => {
    const p = unit(v);
    let depression = 0;
    for (const { scale, frame, pit } of regions)
      depression = Math.max(
        depression,
        scale * 0.37 * bowl(p, frame.n, scale, 0.47, 0.4),
        scale * 0.22 * bowl(p, pit, scale, 0.22, 0.2),
      );
    return [
      p[0] * (1 - depression),
      p[1] * (1 - depression),
      p[2] * (1 - depression),
    ];
  };

/** Broken ledges and rocks thrown out onto the shelves of a region. */
export function craterDebris(
  { emit }: Pick<Assembly, "emit">,
  i: number,
  { frame, scale, second }: Region,
  debris: () => number,
  { ledges = 0.56, tall = 1 } = {},
) {
  for (const [j, [x, y, a, b, angle]] of rimSites.entries()) {
    const ledge = debris() < ledges;
    emit(
      ledge ? "fractured-shelf" : "angular-outcrops",
      "ejecta-" + i + "-" + j,
      {
        frame,
        scale: scale * (ledge ? 0.14 : 0.2) * (0.75 + 0.5 * debris()),
        height: scale * (ledge ? 0.59 : 0.28 * tall) * (0.72 + 0.55 * debris()),
        offset: [x * scale, y * scale, (second ? b : a) * scale],
        spin: angle + (debris() - 0.5) * 0.54,
      },
    );
  }
}

/** The widest plains lie between the regions (#240). Give each a young crater
 * of the kit with broken ledges thrown up around its rim. Bases reach below
 * the lowest shelf, so nothing floats where the ground dips. */
export function youngCraters(
  { emit }: Pick<Assembly, "emit">,
  regions: readonly Region[],
  phase: number,
  young: () => number,
  { count = 7, rise = 0.8, ledges = 0.6 } = {},
) {
  const taken = regions.flatMap(({ frame, pit }) => [frame.n, pit]);
  const sites = Array.from({ length: 192 }, (_, i) =>
    globeAnchor(i, 192, phase + 0.73),
  );
  for (let i = 0; i < count; i++) {
    const near = (p: Vec) =>
      Math.max(...taken.map((t) => t[0] * p[0] + t[1] * p[1] + t[2] * p[2]));
    const site = sites.reduce((a, b) => (near(b) < near(a) ? b : a));
    taken.push(site);
    const frame = reliefFrame(site, young() * Math.PI * 2);
    const scale = 0.27 + 0.1 * young();
    emit("crater-small", "young-crater-" + i, {
      frame,
      scale,
      height: scale * rise,
      offset: [0, 0, 0.052],
    });
    for (let k = 0; k < 4; k++) {
      const angle = (k + 0.3 + 0.5 * young()) * (Math.PI / 2),
        reach = scale * (0.62 + 0.42 * young()),
        ledge = young() < ledges;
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

type MoonRecipe = {
  referenceId: string;
  layoutSeed: number;
  scales: number[];
  variantOffset: number;
  warmEdgeRegions?: number[];
};
/** What grows, erupts or erodes on a moon. The same few rocks of its own kit. */
const CHARACTER = {
  "solid-moon-craters": { rise: 0.8, ledges: 0.56, tall: 1.2, seams: 1 },
  // Steep young cones over the faults, with the caldera of the small crater.
  "volcanic-moon-craters": { rise: 1.7, ledges: 0.4, tall: 1.5, seams: 2 },
  // Chimneys stand together where the crust leaks.
  "toxic-moon-craters": { rise: 1, ledges: 0.3, tall: 2, seams: 2 },
  "hybrid-moon-craters": { rise: 0.75, ledges: 0.7, tall: 0.9, seams: 0 },
} as const;
export type CraterMoonLayout = keyof typeof CHARACTER;

/** Moons of the shared crater kit: twelve authored regions around a closed
 * ball, each in its reviewed place. Loose rocks, seams and young craters come
 * from the pieces that every one of these kits already carries (#240). */
export function composeCraterMoon(
  kit: ReviewedComposerInput,
  seed: number,
  layout: CraterMoonLayout,
) {
  const recipe = (
    kit as ReviewedComposerInput & { compositionRecipe?: MoonRecipe }
  ).compositionRecipe;
  if (
    !recipe ||
    !/^planets--[a-z-]+-moon-\d$/.test(recipe.referenceId) ||
    !Number.isInteger(recipe.layoutSeed) ||
    recipe.scales.length !== 12 ||
    recipe.scales.some((v) => !Number.isFinite(v) || v < 0.3 || v > 0.46)
  )
    throw new Error("Explicit crater moon composition recipe required");
  const random = seeded(seed ^ recipe.layoutSeed),
    phase = random() * Math.PI * 2,
    { rise, ledges, tall, seams } = CHARACTER[layout];
  const regions = recipe.scales.map((scale, i) => {
    const volcanic = layout === "volcanic-moon-craters";
    const second =
      volcanic && recipe.referenceId.endsWith("-2")
        ? i % 4 !== 0
        : (i + recipe.variantOffset) % 2 === 1;
    return craterRegion(
      reliefFrame(globeAnchor(i, 12, phase), random() * Math.PI * 2),
      scale,
      second,
    );
  });
  const assembly = craterAssembly(kit, regions),
    { emit, finish } = assembly;
  emit("ground-sphere", "ground", craterGround(regions));
  // A stream of its own: the reviewed regions stay where they were.
  const debris = seeded(seed ^ recipe.layoutSeed ^ 0x2a945);
  for (const [i, region] of regions.entries()) {
    const { frame, scale, second } = region;
    emit(
      recipe.warmEdgeRegions?.includes(i)
        ? "battered-region-b-edge"
        : second
          ? "battered-region-b"
          : "battered-region-a",
      "crust-" + i,
      { frame, scale, height: scale },
    );
    craterDebris(assembly, i, region, debris, { ledges, tall });
    for (let k = 0; k < seams; k++)
      emit("mineral-seam", "seam-" + i + "-" + k, {
        frame,
        scale: scale * (0.72 + 0.14 * debris()),
        height: scale * 0.88,
        offset: [
          (k ? 0.52 : -0.35) * scale,
          (k ? 0.78 : -0.92) * scale,
          (second ? 0.105 : k ? 0.1 : 0.125) * scale,
        ],
        spin: (debris() - 0.5) * 0.25,
      });
    emit("angular-outcrops", "outcrop-" + i, {
      frame,
      scale: scale * 0.36,
      height: scale * (0.32 + 0.24 * debris()) * tall,
      offset: [-0.5 * scale, 0.74 * scale, (second ? 0.125 : 0.105) * scale],
      spin: debris() * Math.PI,
    });
  }
  youngCraters(
    assembly,
    regions,
    phase,
    seeded(seed ^ recipe.layoutSeed ^ 0x6b1d5),
    {
      rise,
      ledges,
    },
  );
  return finish();
}
