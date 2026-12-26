import type { Scene } from "@babylonjs/core/scene";
import { gateLook } from "@sidereal/content/jump-gates";
import { createStationGeometry } from "./station/geometry";
import {
  createStationMaterials,
  STATION_OUTSIDE_ROW,
} from "./station/materials";
import type { StationKit } from "./station-kit/kit-file";

/** Use the same lane markers and signal layer as the jump gates. */
export function createPracticeBuoys(
  scene: Scene,
  kit: () => Promise<StationKit>,
) {
  function build(parts: StationKit) {
    const look = gateLook("wild")!;
    const paint = createStationMaterials(scene, look.plan);
    const geometry = createStationGeometry(STATION_OUTSIDE_ROW);
    for (let i = 0; i <= 20; i++)
      for (const side of [-1, 1])
        for (const layer of ["solid", "signal"] as const)
          parts.stamp(geometry, "dock.buoy", side * 17, i * 25, 0, 0, {
            lod: 0,
            layer,
          });
    const meshes = geometry.buildParts("practice-buoys", scene);
    for (const mesh of meshes) {
      mesh.material = paint.solid;
      mesh.isPickable = false;
    }
    return {
      meshes,
      dispose() {
        for (const m of meshes) m.dispose();
        paint.dispose();
      },
    };
  }
  let pending = false,
    active = false,
    line: ReturnType<typeof build> | undefined,
    dirty = false;
  const dispose = () => {
    active = false;
    line?.dispose();
    line = undefined;
  };
  return {
    dispose,
    update(wanted: boolean, at: { x: number; y: number }) {
      if (!wanted) {
        if (!active) return false;
        dispose();
        return true;
      }
      active = true;
      if (!line && !pending) {
        pending = true;
        void kit()
          .then((parts) => {
            if (active) {
              line = build(parts);
              dirty = true;
            }
          })
          .catch(() => {})
          .finally(() => {
            pending = false;
          });
      }
      if (line) for (const m of line.meshes) m.position.set(-at.x, 0, at.y);
      const changed = dirty;
      dirty = false;
      return changed;
    },
  };
}
