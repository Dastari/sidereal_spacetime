import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { voxelToMetresCenter } from "@sidereal/sim/ship-voxel-damage";
import type { DbConnection } from "@sidereal/net";

export type DroneBox = { x: number; y: number; w: number; h: number };
type Point = { x: number; y: number };
type Projection = {
  dronePoint(
    at: readonly [number, number, number],
    box: DroneBox,
  ): Point | undefined;
  targetFrames(
    tracks: { key: string }[],
  ):
    ({ x: number; y: number; size: number } | "gone" | undefined)[] | undefined;
};

export function droneSelection(
  box: DroneBox,
  canvas: Pick<HTMLCanvasElement, "clientWidth" | "clientHeight">,
  view: Projection,
  db: DbConnection["db"],
  shipId: string,
  ship: {
    doc: Parameters<typeof prefabShipObjects>[0];
    catalog: Parameters<typeof prefabShipObjects>[1];
  },
) {
  const hit = (point: Point | undefined) =>
    !!point &&
    point.x >= box.x &&
    point.y >= box.y &&
    point.x <= box.x + box.w &&
    point.y <= box.y + box.h;
  const damage = new Set<string>();
  const mounts = new Map(
    prefabShipObjects(ship.doc, ship.catalog).map((o) => [o.id, o]),
  );
  const local = prefabToShipMetres(ship.doc);
  for (const row of db.ownShipComponentDamage.iter()) {
    if (
      row.shipId !== shipId ||
      row.hp >= row.maxHp ||
      row.state === "detached"
    )
      continue;
    const mount = mounts.get(row.objectId);
    if (
      !mount ||
      mount.attach === "interior" ||
      mount.componentId !== row.componentId
    )
      continue;
    const { min, max } = mount;
    const [x, y] = local([(min[0] + max[0]) / 2, (min[1] + max[1]) / 2]);
    if (hit(view.dronePoint([x, y, max[2]], box))) damage.add(row.id);
  }
  for (const row of db.ownShipVoxelDamage.iter()) {
    if (row.shipId !== shipId || row.integrity >= 1) continue;
    if (hit(view.dronePoint(voxelToMetresCenter(row), box))) damage.add(row.id);
  }
  // A key alone requires an actual rendered contact. Never fall back to a stale world position.
  const ships = [...db.visibleShipMotion.iter()].filter(
    (s) => s.shipId !== shipId,
  );
  const frames = view.targetFrames(
    ships.map((s) => ({ key: "space:ship:" + s.shipId })),
  );
  const targets = ships.flatMap(({ shipId }, i) => {
    const f = frames?.[i];
    return f &&
      f !== "gone" &&
      hit({ x: f.x * canvas.clientWidth, y: f.y * canvas.clientHeight })
      ? [shipId]
      : [];
  });
  return { damageIds: [...damage], targets };
}
