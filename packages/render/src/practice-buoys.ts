import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { gateLook } from "@sidereal/content/jump-gates";
import { appearFades, canAppear } from "./appear-fade";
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
    const root = canAppear(new TransformNode("practice-buoys", scene));
    for (const mesh of meshes) {
      mesh.parent = root;
      mesh.material = paint.solid;
      mesh.isPickable = false;
    }
    return {
      root,
      dispose() {
        root.dispose();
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
      const fades = appearFades(scene),
        root = line?.root;
      root?.position.set(-at.x, 0, at.y);
      if (!wanted) {
        if (!active && !root) return false;
        active = false;
        if (root && fades) {
          if (!fades.leaving(root)) fades.leave(root, dispose);
        } else dispose();
        return line?.root !== root;
      }
      active = true;
      if (root && fades?.leaving(root)) fades.arrive(root);
      if (!line && !pending) {
        pending = true;
        void kit()
          .then((parts) => {
            if (active) {
              line = build(parts);
              appearFades(scene)?.arrive(line.root);
              dirty = true;
            }
          })
          .catch(() => {})
          .finally(() => {
            pending = false;
          });
      }
      const changed = dirty;
      dirty = false;
      return changed;
    },
  };
}
