import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  prefabOrigin,
  prefabMountArcs,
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
  /** Ship XY, zero fore, positive toward port. Absent on legacy events. */
  localHeading?: number;
  distanceM?: number;
  hit?: boolean;
};
type Target = {
  root: TransformNode;
  doc: ShipPrefabDocumentV1;
  catalog: PrefabComponentCatalog;
};

const TRAVEL_MS = 180;
const FLASH_MS = 105;

function mountOrigins(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) {
  const [ox, oy] = prefabOrigin(doc);
  const arcs = new Map(
    prefabMountArcs(doc, catalog).map((arc) => [arc.mount, arc]),
  );
  const origins = new Map<
    string,
    { x: number; y: number; z: number; rest: number; tip: number }
  >();
  for (const obj of prefabShipObjects(doc, catalog)) {
    if (obj.attach !== "top") continue;
    const arc = arcs.get(obj.sourceId);
    // The asymmetric envelope is offset from the authored yaw pivot.
    const [fore, port] = arc?.at ?? [
      (obj.min[0] + obj.max[0]) * 0.5,
      (obj.min[1] + obj.max[1]) * 0.5,
    ];
    const rest = arc?.boresightRad ?? 0;
    const tip =
      Math.abs(Math.cos(rest)) > 0.5
        ? Math.max(obj.max[0] - fore, fore - obj.min[0])
        : Math.max(obj.max[1] - port, port - obj.min[1]);
    origins.set(obj.sourceId, {
      x: oy - port,
      y: obj.min[2] + (obj.max[2] - obj.min[2]) * 0.62,
      z: ox - fore,
      rest,
      tip,
    });
  }
  return { catalog, origins };
}

// Use accepted events only. Keep one short-lived pool across pilot/view changes.
// There are no scene light allocations or simulated impacts in this effect.
export function createMountEffects(scene: Scene) {
  const seen = new Map<string, bigint>();
  const active = new Set<string>();
  const headings = new Map<string, number>();
  const origins = new WeakMap<
    ShipPrefabDocumentV1,
    ReturnType<typeof mountOrigins>
  >();
  let previousOwn: string | undefined;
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
      tip: 0,
      range: 0,
      impact: false,
    };
  }
  const pool: ReturnType<typeof make>[] = [];
  return {
    active,
    headings,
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
      if (previousOwn !== own || reduced) {
        previousOwn = own;
        headings.clear();
      }
      for (const event of events) {
        if ((seen.get(event.key) ?? -1n) >= event.sequence) continue;
        seen.set(event.key, event.sequence);
        if (
          !initialized ||
          Math.abs(wallMs - Number(event.activatedMicros) / 1000) > 1500
        )
          continue;
        const target = resolve(event.shipId);
        if (!target) continue;
        const { doc, catalog, root } = target;
        let layout = origins.get(doc);
        if (layout?.catalog !== catalog) {
          layout = mountOrigins(doc, catalog);
          origins.set(doc, layout);
        }
        const origin = layout.origins.get(event.mountId);
        if (!origin) continue;
        const heading = event.localHeading ?? origin.rest;
        const range = event.distanceM ?? 18.65;
        if (!Number.isFinite(heading) || !Number.isFinite(range) || range < 0)
          continue;
        if (own === event.shipId && !reduced)
          headings.set("mount:" + event.mountId, heading - origin.rest);
        let slot = pool.find((p) => !p.event);
        if (!slot && pool.length < 24) pool.push((slot = make()));
        if (!slot) continue;
        slot.start = now;
        slot.event = event;
        slot.dx = -Math.sin(heading);
        slot.dz = -Math.cos(heading);
        slot.x = origin.x;
        slot.y = origin.y;
        slot.z = origin.z;
        slot.mesh.rotation.y = heading;
        slot.tip = Math.min(origin.tip, range);
        slot.range = range;
        slot.impact = event.hit === true && event.distanceM !== undefined;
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
        const elapsed = Math.max(0, now - p.start);
        const lifetime = TRAVEL_MS + (p.impact ? FLASH_MS : 0);
        if (
          elapsed >= lifetime ||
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
        // Reuse the pulse mesh for the terminal flash. Only a confirmed
        // contact may flash, and the streak never extends past its range.
        const impact = elapsed >= TRAVEL_MS;
        const t = Math.min(1, elapsed / TRAVEL_MS);
        let distance: number, width: number, length: number;
        if (impact) {
          distance = p.range;
          width = length = reduced
            ? 0.3
            : 1.4 * (1 - (elapsed - TRAVEL_MS) / FLASH_MS);
        } else if (reduced) {
          distance = p.tip;
          width = length = 0.35;
        } else {
          const first = Math.min(p.range, p.tip + 0.45);
          const head = first + (p.range - first) * t;
          length = Math.min(head, 0.45 + Math.min(6, p.range * 0.06) * t);
          distance = head - length * 0.5;
          width = 0.095 + 0.48 * Math.max(0, 1 - t * 5);
        }
        p.mesh.position.set(p.x + p.dx * distance, p.y, p.z + p.dz * distance);
        p.mesh.scaling.set(width, width, Math.max(0.001, length));
      }
      for (let i = pool.length - 1; i >= 0; i--)
        if (pool[i].mesh.isDisposed()) pool.splice(i, 1);
      return changed;
    },
  };
}
