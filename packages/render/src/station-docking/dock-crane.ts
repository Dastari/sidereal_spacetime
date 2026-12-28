import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { StationPlan } from "@sidereal/content/station-plan";
import {
  dockCrane,
  parkedDockHook,
  type dockTrip,
} from "@sidereal/sim/station-cargo";
import { setMeshRole } from "../mesh-roles";
import { opensForShip } from "../see-player";
import { fadeableMaterial } from "../station/fade";
import { createStationGeometry } from "../station/geometry";
import {
  createStationMaterials,
  STATION_OUTSIDE_ROW,
} from "../station/materials";
import {
  stationFurnishPaintSets,
  stationFurnishRow,
} from "../station-furnish/furnish";
import { stationFurnishPiece } from "../station-furnish/game-furnish";
import { createStationKit } from "../station-kit/kit-file";
import { createAtRest } from "../station/at-rest";

type Frame = ReturnType<ReturnType<typeof dockTrip>["frame"]>;
/** Draw the machinery only. The existing freight batch draws the single crate
 * throughout the beam and hook legs, using the same frame. */
export function createDockCrane(
  scene: Scene,
  root: TransformNode,
  plan: StationPlan,
  dock: NonNullable<ReturnType<typeof dockCrane>>,
  factionId?: string,
) {
  let disposed = false,
    dirty = false;
  let made: ReturnType<typeof assemble> | undefined;
  const rest = createAtRest("dock-crane", root);
  const ids = [
    "crane.track.2",
    "crane.portal",
    "crane.trolley",
    "crane.grab",
    "crane.rope",
  ];
  const kit = createStationKit([], stationFurnishRow);
  void Promise.all(ids.map(stationFurnishPiece)).then((pieces) => {
    if (disposed || pieces.some((p) => !p)) return;
    kit.add(pieces.flatMap((p) => (p ? [p] : [])));
    made = assemble();
    dirty = true;
  });
  function assemble() {
    const materials = createStationMaterials(
      scene,
      plan,
      stationFurnishPaintSets(),
      factionId,
    );
    fadeableMaterial(materials.solid);
    const build = (id: string) => {
      const geometry = createStationGeometry(STATION_OUTSIDE_ROW);
      if (id === "crane.track.2") {
        for (const y of [dock.railY - 3, dock.railY])
          for (let x = dock.grid[0] - 1; x < dock.grid[2] + 2; x += 2)
            kit.stamp(geometry, id, x, y);
      } else kit.stamp(geometry, id);
      geometry.light([], 1);
      const mesh = geometry.build("dock-" + id, scene)!;
      mesh.material = materials.solid;
      mesh.parent = root;
      mesh.isPickable = false;
      opensForShip(mesh);
      return mesh;
    };
    const [track, portal, trolley, grab, rope] = ids.map(build);
    const lamp = CreateSphere(
      "dock-crane-lamp",
      { diameter: 0.22, segments: 6 },
      scene,
    );
    const light = new StandardMaterial("dock-crane-warning", scene);
    lamp.material = light;
    lamp.isPickable = false;
    lamp.parent = root;
    light.disableLighting = true;
    setMeshRole(lamp, "effect");
    // C1 has a four metre clear ceiling. Keep the trolley above the
    // girders, and the jaws clear of the beam at handover.
    const boom = 3.48;
    portal!.rotation.y = Math.PI / 2;
    portal!.scaling.y = boom / 4.44;
    trolley!.rotation.y = Math.PI / 2;
    trolley!.scaling.y = 0.86;
    const parts = [track!, portal!, trolley!, grab!, rope!, lamp];
    let visible = true,
      parked = false;
    return {
      parts,
      update(frame: Frame | undefined, paused: boolean, show: boolean) {
        if (show !== visible) {
          for (const part of parts) part.setEnabled(show);
          visible = show;
          dirty = true;
        }
        if (!show || (!frame && parked)) return;
        parked = !frame;
        const {
          hook: [x, y],
          top,
        } = frame ?? parkedDockHook;
        portal!.position.set(x, 0, -dock.railY);
        trolley!.position.set(x, boom, -y);
        grab!.position.set(x, top, -y);
        grab!.scaling.set(frame?.jaws[0] ?? 1.17, 1, frame?.jaws[1] ?? 1);
        rope!.position.set(x, top + 0.4, -y);
        rope!.scaling.y = boom - top - 0.39;
        lamp.position.set(x - 0.56, boom + 0.21, -y);
        light.emissiveColor.set(
          paused || frame ? 1 : 0.09,
          paused ? 0.05 : frame ? 0.55 : 0.23,
          paused ? 0.01 : frame ? 0.04 : 0.1,
        );
      },
      dispose() {
        for (const part of parts) part.dispose();
        light.dispose();
        materials.dispose();
      },
    };
  }
  return {
    update(frame: Frame | undefined, paused: boolean, show: boolean) {
      made?.update(frame, paused, show);
      if (made && rest.update(made.parts)) dirty = true;
      const changed = dirty;
      dirty = false;
      return changed;
    },
    dispose() {
      disposed = true;
      rest.dispose();
      made?.dispose();
    },
  };
}
