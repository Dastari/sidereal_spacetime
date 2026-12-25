import {
  globeAnchor,
  seeded,
  unit,
  type Vec,
} from "./native_reference_assembly";
import { reliefAssembly, reliefFrame } from "./native-relief";
import { exposedRelief } from "./native-scree";
import type { ReviewedComposerInput } from "./reviewed-composer-input";

/** Keep the authored ridges continuous at every distance. Alternate the wider
 * sandstone shelves with upright mesas and narrow towers from the same kit. */
export function composeDesertReference(
  kit: ReviewedComposerInput,
  seed: number,
  lod: 0 | 1 | 2,
  unitOnly = false,
) {
  // The native base sphere encloses radius 0.998 at all detail levels.
  // Each of these groups has a negative chart offset of at least 0.004.
  const { emit, finish } = reliefAssembly(
    unitOnly
      ? kit
      : exposedRelief(kit, (name) =>
          name.startsWith("regional-") ||
          name === "broken-cliff-shelves" ||
          name === "sand-plateau" ||
          name === "tiny-rock-group"
            ? -0.005
            : undefined,
        ),
    undefined,
    // The mesas and towers stand deep in the ball, and no list names them.
    (x, y, z) => x * x + y * y + z * z < 0.985 ** 2,
  );
  const random = seeded(seed);
  const phase = random() * Math.PI * 2;
  const ridgePhase = phase - 1.28;
  // Spend the subdivision of the smooth underlay on actual relief. The low
  // sphere still has 5,120 faces; its edge is a tenth of a pixel off a circle.
  const ground = ["ground-sphere", "ground-sphere-medium", "ground-sphere-low"];
  emit(ground[unitOnly ? lod : 2], "ground");
  const ridge = [
    "regional-cliff-head",
    "regional-cliff-continuation",
    "regional-cliff-end",
  ];
  const anchors: Vec[] = [];
  const mesa = ["mesa-group-a", "mesa-group-b", "mesa-group-c"];
  for (let i = 0; i < (unitOnly ? 1 : 12); i++) {
    const anchor = unitOnly
      ? unit([0.452, 0.388, 0.794])
      : globeAnchor(i, 12, ridgePhase);
    anchors.push(anchor);
    const angle = (random() - 0.5) * (unitOnly ? 1.21 : 0.75);
    const frame = reliefFrame(anchor, angle, unitOnly ? 0.85 : 0.74);
    if (i % 2 === 0) {
      const scale = unitOnly ? 0.39 : [0.334, 0.35, 0.36][i % 3];
      emit(i % 4 === 0 ? ridge[i % 3] : "broken-cliff-shelves", "region-" + i, {
        frame,
        scale,
        height: unitOnly ? 0.405 : 0.362,
        offset: [0, 0, -0.012],
      });
    } else {
      emit(mesa[i % 3], "region-" + i, {
        frame,
        scale: 0.231,
        height: 0.35,
        offset: [0, 0, -0.009],
      });
    }
    // Pair a narrow butte with every other shelf and mesa.
    if (!unitOnly && i % 4 < 2) {
      emit("tower-group", "butte-" + i, {
        frame,
        scale: 0.169,
        height: 0.435,
        offset: [0.19, 0.046, -0.012],
        spin: angle,
      });
    }
  }
  // Greedily fill gaps between broad shelves. Choose from a bounded set of
  // evenly spaced directions; the largest cosine gives the nearest neighbour.
  const candidates = Array.from({ length: 192 }, (_, i) =>
    globeAnchor(i, 192, phase + 0.73),
  );
  // Update only the distance to the newest site. The first eighteen sites
  // are unchanged when the finer layers add additional basin shelves.
  const nearest = new Float64Array(candidates.length).fill(-1);
  function mark(a: Vec) {
    for (let i = 0; i < candidates.length; i++) {
      const p = candidates[i];
      nearest[i] = Math.max(
        nearest[i],
        a[0] * p[0] + a[1] * p[1] + a[2] * p[2],
      );
    }
  }
  anchors.forEach(mark);
  function gap() {
    let best = 0;
    for (let i = 1; i < candidates.length; i++)
      if (nearest[i] < nearest[best]) best = i;
    const point = candidates[best];
    mark(point);
    return point;
  }
  const faults = seeded(seed ^ 0x53eb);
  for (let i = 0; !unitOnly && i < 18; i++) {
    const anchor = gap();
    // Reserve the original gap sites for talus at close range. Keep the six
    // strongest lowland outcrops in three staggered pairs at every distance.
    const angle = random() * Math.PI * 2,
      width = random(),
      rise = random();
    const slot = i % 6;
    if (slot === 3 || slot === 5) {
      const high = slot === 5;
      const longitude =
        phase +
        Math.floor(i / 6) * ((2 * Math.PI) / 3) +
        (high ? 0.436 : 0.084) +
        0.09 * faults();
      const site = unit([
        Math.cos(longitude),
        -0.116 + 0.13 * faults(),
        Math.sin(longitude),
      ]);
      emit("tower-group", "outcrop-" + i, {
        frame: reliefFrame(
          site,
          (faults() - 0.5) * 0.88,
          high ? 0.806 : 0.921,
          0.023,
        ),
        scale: (high ? 0.352 : 0.321) + 0.072 * width,
        height: (high ? 0.347 : 0.251) + 0.067 * rise,
        offset: [0, 0, -0.009],
      });
      if (lod < 2)
        emit("tiny-rock-group", "talus-" + i, {
          frame: reliefFrame(anchor, angle),
          scale: 0.18,
          height: 0.194,
          offset: [0, 0, -0.006],
        });
      continue;
    }
    const massif = slot === 0;
    const bench = i % 3 === 1;
    const frame = reliefFrame(anchor, angle, 0.8, bench ? 0.026 : 0);
    const rock = massif
      ? mesa[i / 6]
      : bench
        ? i % 2
          ? "broad-shelf-a"
          : "broad-shelf-b"
        : "tower-group";
    emit(rock, "outcrop-" + i, {
      frame,
      scale: massif
        ? 0.286
        : bench
          ? 0.303 + 0.057 * width
          : 0.177 + 0.087 * width,
      height: massif
        ? 0.43 + 0.1 * rise
        : bench
          ? 0.57 + 0.22 * rise
          : 0.085 + 0.138 * rise,
      offset: [0, 0, -0.01],
    });
    if (massif)
      emit("tiny-rock-group", "talus-" + i, {
        frame,
        scale: 0.115,
        height: 0.174,
        offset: [0.21, -0.11, -0.006],
        spin: i,
      });
  }
  for (let i = 0; i < [12, 6, 0][lod]; i++) {
    const anchor = globeAnchor(i, 12, phase + 0.86);
    const scale = 0.09 + random() * 0.065;
    emit("tiny-rock-group", "rock-" + i, {
      frame: reliefFrame(anchor, i),
      scale,
      height: scale,
      offset: [0, 0, -0.004],
    });
  }
  // The common six shelves use a separate stream, so fading out smaller
  // rock groups does not move their anchors or alter their profile.
  if (!unitOnly) {
    const basin = seeded(seed ^ 0x3f712);
    for (let i = 0; i < 12; i++) {
      const frame = reliefFrame(
        gap(),
        (basin() - 0.5) * 1.08,
        0.78 + basin() * 0.25,
        0.025,
      );
      const scale = 0.292 + basin() * 0.124;
      const shelf =
        i >= 8
          ? "broken-cliff-shelves"
          : i % 2
            ? "broad-shelf-a"
            : "broad-shelf-b";
      emit(shelf, "shelf-" + i, {
        frame,
        scale,
        height: (i < 8 ? 0.63 : 0.49) + 0.12 * basin(),
        offset: [0, 0, -0.004],
      });
    }
    // Seen from further off only the widest banks are more than a few pixels.
    if (lod < 2)
      for (let i = 0; i < 19; i++) {
        const frame = reliefFrame(gap(), basin() * Math.PI * 2),
          scale = 0.12 + basin() * 0.17,
          height = 0.22 + basin() * 0.2;
        if (lod === 0 || scale > 0.19)
          emit("tiny-rock-group", "bank-" + i, {
            frame,
            scale,
            height,
            offset: [0, 0, -0.006],
          });
      }
  }
  if (!unitOnly) {
    // Repeat the same staggered escarpments in all three meshes. The
    // neighbouring rock groups run along their fault instead of spreading
    // uniformly through the open sand.
    const erosion = seeded(seed ^ 0x8416e);
    for (let i = 0; i < 7; i++) {
      const n = globeAnchor(i, 7, phase + 1.51);
      const frame = reliefFrame(n, (erosion() - 0.5) * 1.26, 0.61, 0.017);
      emit("sand-plateau", "terrace-" + i, {
        frame,
        scale: 0.28 + 0.11 * erosion(),
        height: 1.02 + 0.44 * erosion(),
        offset: [0, 0, -0.005],
      });
      emit("tiny-rock-group", "talus-ridge-" + i, {
        frame,
        scale: 0.26 + erosion() * 0.14,
        height: 0.53 + erosion() * 0.28,
        offset: [-0.04, -0.11, -0.006],
        spin: erosion() - 0.5,
      });
    }
    // Low benches and trails of rubble break up the open basins (#240). The
    // benches and the first stones of a trail are the same at every distance.
    const basin = seeded(seed ^ 0x2d9e7);
    for (let i = 0; i < 6; i++) {
      const site = globeAnchor(i, 6, phase + 2.62);
      const angle = (basin() - 0.5) * 1.7;
      const frame = reliefFrame(site, angle, 0.56 + 0.2 * basin(), 0.03);
      emit("sand-plateau", "bench-" + i, {
        frame,
        scale: 0.25 + 0.1 * basin(),
        height: 0.56 + 0.3 * basin(),
        offset: [0, 0, -0.005],
      });
      const side = basin() < 0.5 ? -1 : 1;
      for (let k = 0; k < 5; k++) {
        const along = -0.3 + 0.15 * k + 0.07 * basin();
        const stone = {
          frame,
          scale: (0.15 + 0.13 * basin()) * (1 - 0.1 * k),
          height: 0.2 + 0.34 * basin(),
          offset: [along, side * (0.16 + 0.12 * basin()), -0.006] as Vec,
          spin: basin() * Math.PI * 2,
        };
        if (k < [5, 3, 1][lod])
          emit("tiny-rock-group", "rubble-" + i + "-" + k, stone);
      }
    }
  }
  return finish();
}
