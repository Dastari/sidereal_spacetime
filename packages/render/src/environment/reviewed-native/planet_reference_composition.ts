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
  const ridgePhase = phase + 0.28;
  emit(
    ["ground-sphere", "ground-sphere-medium", "ground-sphere-low"][lod],
    "ground",
  );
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
    const angle = (random() - 0.5) * 1.21;
    const frame = reliefFrame(anchor, angle, 0.85);
    if (i % 2 === 0) {
      const scale = [0.39, 0.4, 0.42][i % 3];
      emit(i % 4 === 0 ? ridge[i % 3] : "broken-cliff-shelves", "region-" + i, {
        frame,
        scale,
        height: 0.405,
        offset: [0, 0, -0.012],
      });
    } else {
      emit(mesa[i % 3], "region-" + i, {
        frame,
        scale: 0.295,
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
  for (let i = 0; !unitOnly && i < 18; i++) {
    let anchor = candidates[0],
      best = Infinity;
    for (const point of candidates) {
      let closest = -1;
      for (const a of anchors)
        closest = Math.max(
          closest,
          a[0] * point[0] + a[1] * point[1] + a[2] * point[2],
        );
      if (closest < best) {
        best = closest;
        anchor = point;
      }
    }
    anchors.push(anchor);
    const frame = reliefFrame(anchor, random() * Math.PI * 2, 0.8);
    emit("tower-group", "outcrop-" + i, {
      frame,
      scale: 0.175 + 0.085 * random(),
      height: 0.18 + random() * 0.18,
      offset: [0, 0, -0.01],
    });
    if (i % 3 === 0)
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
  return finish();
}
