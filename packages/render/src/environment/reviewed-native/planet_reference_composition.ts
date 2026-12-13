import {
  globeAnchor,
  seeded,
  unit,
  type Vec,
} from "./native_reference_assembly";
import { reliefAssembly, reliefFrame } from "./native-relief";
import type { ReviewedComposerInput } from "./reviewed-composer-input";

/** Keep the authored ridges continuous at every distance. Alternate the wider
 * sandstone shelves with upright mesas and narrow towers from the same kit. */
export function composeDesertReference(
  kit: ReviewedComposerInput,
  seed: number,
  lod: 0 | 1 | 2,
  unitOnly = false,
) {
  const { emit, finish } = reliefAssembly(kit);
  const random = seeded(seed);
  const phase = random() * Math.PI * 2;
  const ridgePhase = phase + 0.53;
  // Spend the smooth underlay's highest subdivision on actual relief.
  const ground = ["ground-sphere", "ground-sphere-medium", "ground-sphere-low"];
  emit(ground[unitOnly ? lod : Math.min(2, lod + 1)], "ground");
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
        height: 0.405,
        offset: [0, 0, -0.012],
      });
    } else {
      emit(mesa[i % 3], "region-" + i, {
        frame,
        scale: 0.256,
        height: 0.55,
        offset: [0, 0, -0.009],
      });
    }
    // Pair a narrow butte with every other shelf and mesa.
    if (!unitOnly && i % 4 < 2) {
      emit("tower-group", "butte-" + i, {
        frame,
        scale: 0.16,
        height: 0.435,
        offset: [0.32, 0.14, -0.012],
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
  for (let i = 0; !unitOnly && i < 18; i++) {
    const anchor = gap();
    const frame = reliefFrame(anchor, random() * Math.PI * 2, 0.8);
    emit("tower-group", "outcrop-" + i, {
      frame,
      scale: 0.17 + 0.066 * random(),
      height: 0.205 + random() * 0.164,
      offset: [0, 0, -0.01],
    });
    if (i % (lod === 2 ? 6 : 3) === 0)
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
  if (!unitOnly && lod < 2) {
    const basin = seeded(seed ^ 0x3f712);
    for (let i = 0; i < (lod === 0 ? 12 : 6); i++) {
      const frame = reliefFrame(
        gap(),
        (basin() - 0.5) * 1.08,
        0.78 + basin() * 0.25,
        0.025,
      );
      const scale = 0.25 + basin() * 0.1;
      const shelf =
        i >= 8
          ? "broken-cliff-shelves"
          : i % 2
            ? "broad-shelf-a"
            : "broad-shelf-b";
      emit(shelf, "shelf-" + i, {
        frame,
        scale,
        height: 0.49 + 0.08 * basin(),
        offset: [0, 0, -0.004],
      });
    }
    if (lod === 0)
      for (let i = 0; i < 22; i++) {
        const frame = reliefFrame(gap(), basin() * Math.PI * 2);
        emit("tiny-rock-group", "bank-" + i, {
          frame,
          scale: 0.128 + basin() * 0.123,
          height: 0.22 + basin() * 0.2,
          offset: [0, 0, -0.006],
        });
      }
  }
  return finish();
}
