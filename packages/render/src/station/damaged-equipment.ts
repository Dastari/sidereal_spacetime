import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import {
  stationFixtureSize,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { damagedCover } from "../machine-damage";
import { dress } from "../station-shops/bake";
import { createStationGeometry } from "./geometry";
import type { StationPieceSet } from "./pieces";
import type { StationView } from "./station-view";

/** A power cut looks just like a stop. Only explicit broken device ids
 * from the staff projection identify failures in a room's fixed geometry. */
export function stationDamage(
  view: Pick<StationView, "rooms" | "station">,
  fixtures: StationPieceSet["fixture"],
) {
  const drawn = new Map<string, Mesh>();
  const { plan } = view.station;
  return (ids: readonly string[] = []) => {
    let changed = false;
    for (const [id, mesh] of drawn) {
      if (ids.includes(id) && !mesh.isDisposed()) continue;
      mesh.dispose();
      drawn.delete(id);
      changed = true;
    }
    for (const id of ids) {
      if (drawn.has(id)) continue;
      const f = plan.fixtures.find((f) => f.id === id);
      if (!f?.kind.startsWith("equipment:")) continue;
      const draw = fixtures[f.kind],
        root = view.rooms.node(f.room);
      if (!root || !draw) continue;
      const wing = plan.wings.find((w) => w.id === f.wing)!;
      const [x, y] = wingToStation(wing, f.at);
      const geometry = createStationGeometry(0);
      draw(geometry, {
        id,
        kind: f.kind,
        size: stationFixtureSize(f) ?? [1, 1, 1],
        far: false,
      });
      const mesh = damagedCover(root, [geometry.raw()], true, id);
      if (!mesh) continue;
      mesh.position.set(x, f.raisedM ?? 0, -y);
      mesh.rotation.y = ((wing.angleDeg + f.rotationDeg) * Math.PI) / 180;
      dress(mesh);
      drawn.set(id, mesh);
      changed = true;
    }
    return changed;
  };
}
