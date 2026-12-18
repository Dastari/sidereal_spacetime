import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  prefabOrigin,
  type ShipPrefabDocumentV1,
  type PrefabComponentCatalog,
} from "@sidereal/content/ship-prefab";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";

export type MountEvent = {
  key: string;
  shipId: string;
  mountId: string;
  sequence: bigint;
  activatedMicros: bigint;
};
type Target = {
  root: TransformNode;
  doc: ShipPrefabDocumentV1;
  catalog: PrefabComponentCatalog;
};

// Use accepted events only. Keep one short-lived pool across pilot/view changes.
// There are no scene light allocations or simulated impacts in this effect.
export function createMountEffects(scene: Scene) {
  const seen = new Map<string, bigint>();
  const active = new Set<string>();
  let initialized = false;
  let material: StandardMaterial | undefined;
  function make() {
    if (!material) {
      material = new StandardMaterial("mount-pulse", scene);
      material.disableLighting = true;
      material.emissiveColor = new Color3(1, 0.72, 0.28);
    }
    const mesh = CreateSphere(
      "mount-pulse",
      { segments: 4, diameter: 1 },
      scene,
    );
    mesh.isPickable = false;
    mesh.metadata = { role: "effect" };
    mesh.material = material;
    return {
      mesh,
      start: 0,
      event: undefined as MountEvent | undefined,
      x: 0,
      y: 0,
      z: 0,
      dx: 0,
      dz: 0,
    };
  }
  const pool: ReturnType<typeof make>[] = [];
  return {
    active,
    update(
      events: readonly MountEvent[],
      own: string | undefined,
      resolve: (id: string) => Target | undefined,
      now: number,
      reduced: boolean,
      wallMs = Date.now(),
    ) {
      let changed = false;
      active.clear();
      for (const event of events) {
        if (seen.get(event.key) === event.sequence) continue;
        seen.set(event.key, event.sequence);
        if (
          !initialized ||
          Math.abs(wallMs - Number(event.activatedMicros) / 1000) > 1500
        )
          continue;
        const target = resolve(event.shipId);
        if (!target) continue;
        const { doc, catalog, root } = target;
        const mount = doc.mounts.find(
          (m) => m.id === event.mountId && m.attach === "top",
        );
        const obj = prefabShipObjects(doc, catalog).find(
          (o) => o.id === "mount:" + event.mountId,
        );
        if (!mount || !obj) continue;
        const [ox, oy] = prefabOrigin(doc);
        const facing =
          doc.mountTiles?.find((t) => t.id === mount.tile)?.facing ?? "fore";
        let slot = pool.find((p) => !p.event);
        if (!slot && pool.length < 24) pool.push((slot = make()));
        if (!slot) continue;
        slot.start = now;
        slot.event = event;
        slot.dx = facing === "port" ? -1 : facing === "starboard" ? 1 : 0;
        slot.dz = facing === "fore" ? -1 : facing === "aft" ? 1 : 0;
        slot.x = oy - (obj.max[1] + obj.min[1]) / 2;
        slot.y = obj.max[2] - 0.12;
        slot.z = ox - (obj.max[0] + obj.min[0]) / 2;
        slot.mesh.parent = root;
        slot.mesh.setEnabled(true);
        changed = true;
      }
      initialized = true;
      if (seen.size > events.length)
        for (const key of seen.keys())
          if (!events.some((e) => e.key === key)) seen.delete(key);
      for (const p of pool) {
        if (!p.event) continue;
        const t = (now - p.start) / 210;
        if (
          t >= 1 ||
          resolve(p.event.shipId)?.root !== p.mesh.parent ||
          p.mesh.isDisposed()
        ) {
          p.event = undefined;
          if (!p.mesh.isDisposed()) {
            p.mesh.setEnabled(false);
            p.mesh.parent = null;
          }
          changed = true;
          continue;
        }
        if (own === p.event.shipId && !reduced)
          active.add("mount:" + p.event.mountId);
        const distance = reduced ? 0.65 : 0.65 + 18 * t,
          width = reduced ? 0.38 : 0.08 + 0.55 * Math.max(0, 1 - t * 5),
          length = reduced ? 0.38 : 1 + 3 * t;
        p.mesh.position.set(p.x + p.dx * distance, p.y, p.z + p.dz * distance);
        p.mesh.scaling.set(p.dx ? length : width, width, p.dz ? length : width);
      }
      for (let i = pool.length - 1; i >= 0; i--)
        if (pool[i].mesh.isDisposed()) pool.splice(i, 1);
      return changed;
    },
  };
}
