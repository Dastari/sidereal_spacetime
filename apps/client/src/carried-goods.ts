/** What a player has with them: in the pack, in pockets, in bags inside those. */
import type { DbConnection } from "@sidereal/net";

export function carriedStacks(db: DbConnection["db"]) {
  const items = [...db.ownInventoryItems.iter()];
  const containers = new Map(
    [...db.ownInventoryContainers.iter()].map((c) => [c.id, c]),
  );
  const carried = (id: string, depth = 0): boolean => {
    const container = containers.get(id);
    if (!container || depth > 6) return false;
    if (!container.parentItemId) return container.carried;
    const parent = items.find((item) => item.id === container.parentItemId);
    return (
      !!parent &&
      (!!parent.equipmentSlot || carried(parent.containerId, depth + 1))
    );
  };
  return items.filter(
    (item) => !item.equipmentSlot && carried(item.containerId),
  );
}
