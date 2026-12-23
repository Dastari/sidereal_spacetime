import { factionUnique } from "@sidereal/content/faction-uniques";
import { crewItem } from "@sidereal/content/crew-items";
import {
  inventoryDefinition,
  type InventoryDefinition,
} from "@sidereal/content/inventory";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import { pelletAngles } from "@sidereal/sim/combat";
import {
  castCharacterBeam,
  CHARACTER_MAX_HEALTH,
} from "@sidereal/sim/combat-damage";
import { castSegmentBeam } from "@sidereal/sim/prefab-beam";
import { dummySize, EDGE } from "./crew-arena";

type Point = { x: number; y: number };
type Block = Point & { width: number; depth: number };

// Match the 0.3 m crew radius used by walk. Targets move horizontally only.
function occupied(x: number, y: number, crew: Point) {
  return (
    Math.abs(crew.x - x) < dummySize.width / 2 + 0.3 &&
    Math.abs(crew.y - y) < dummySize.depth / 2 + 0.3
  );
}

// Keep the original inventory IDs even where two loadouts share one crew model. Faction Uniques are
// not handed out here.
const ids = Object.keys(LAB_WEAPONS).filter(
  (id) => LAB_WEAPONS[id].reloadMs && !factionUnique(id),
);
export const practiceItems: ReadonlyMap<string, InventoryDefinition> = new Map(
  ids.map((id) => [id, inventoryDefinition(id)]),
);
export const racks = ["ballistic", "energy"].map((family) =>
  ids.filter(
    (id) => crewItem(practiceItems.get(id)!.crewItemId!).category === family,
  ),
);

function outline({ x, y, width, depth }: Block, index: number) {
  const w = width / 2,
    d = depth / 2;
  const corners = [
    [x - w, y - d],
    [x + w, y - d],
    [x + w, y + d],
    [x - w, y + d],
  ];
  return corners.map((a, i) => ({
    id: String(index),
    a,
    b: corners[(i + 1) % 4],
  }));
}

function initialStock(id: string, crate: number) {
  const { capacity, shotCost } = LAB_WEAPONS[id];
  const supply: "ammo" | "battery" = crate === 0 ? "ammo" : "battery";
  const loaded = supply === "ammo" ? Math.floor(capacity / shotCost) : capacity;
  return {
    supply,
    loaded,
    capacity: loaded,
    shotCost: supply === "ammo" ? 1 : shotCost,
    reserve: 1,
    readyAt: 0,
    reloadAt: 0,
    crate,
  };
}

// One isolated practice session. The caller supplies monotonic milliseconds and
// deck-space coordinates, and decides when a crate is within reach.
export function createPractice(
  dummies: readonly Point[],
  blocks: readonly Block[],
) {
  const targets = dummies.map(({ x, y }, i) => ({
    ...dummySize,
    id: String(i),
    x,
    y,
    phase: 0,
  }));
  // The lowered base remains on the floor. Keep one obstacle per target,
  // sharing its live coordinates with the hit test and the scene.
  const obstacles = [...blocks, ...targets];
  const hp = targets.map(() => CHARACTER_MAX_HEALTH);
  const walls = [
    ...blocks,
    { x: 0, y: 0, width: 2 * EDGE, depth: 2 * EDGE },
  ].flatMap(outline);
  const crates = [12, 12];
  const stock = new Map(
    racks.flatMap((rack, i) =>
      rack.map((id) => [id, initialStock(id, i)] as const),
    ),
  );

  function current(id: string, nowMs: number) {
    const item = stock.get(id);
    if (item && item.reloadAt && nowMs >= item.reloadAt) {
      item.loaded =
        item.supply === "ammo"
          ? item.capacity
          : Math.min(item.capacity, item.loaded + 60);
      item.reloadAt = 0;
    }
    return item;
  }

  return {
    hp,
    crates,
    targets,
    obstacles,
    advanceTargets(dt: number, rate: number, crew: Point) {
      if (rate <= 0 || dt <= 0) return;
      targets.forEach((target, i) => {
        if (!hp[i]) return;
        // Each rail spans two metres. Vary the period and initial direction
        // while keeping neighbouring targets in their own lanes.
        const phase = target.phase + dt * rate * (1.2 + 0.3 * i);
        const x = dummies[i].x + (i % 2 ? -1 : 1) * Math.sin(phase);
        if (occupied(x, target.y, crew)) return;
        target.phase = phase;
        target.x = x;
      });
    },
    resetTargets() {
      hp.fill(CHARACTER_MAX_HEALTH);
      targets.forEach((target, i) => {
        target.phase = 0;
        target.x = dummies[i].x;
      });
    },
    // A reset may put a base under the crew. Clear the nearest edge
    // so the next walk step cannot start inside an obstacle.
    clearTargets(crew: Point) {
      const overlap = targets.find(({ x, y }) => occupied(x, y, crew));
      if (!overlap) return crew;
      const side = crew.y > overlap.y ? 1 : -1;
      return { x: crew.x, y: overlap.y + side * (dummySize.depth / 2 + 0.31) };
    },
    status(id: string, nowMs: number) {
      const item = current(id, nowMs);
      if (!item) return;
      const { loaded, capacity, shotCost, reserve, supply, reloadAt } = item;
      return {
        loaded,
        capacity,
        shotCost,
        reserve,
        supply,
        reloading: !!reloadAt,
      };
    },
    take(id: string, crate: number) {
      const item = stock.get(id);
      if (!item || item.crate !== crate || !crates[crate]) return false;
      crates[crate]--;
      item.reserve++;
      return true;
    },
    reload(id: string, nowMs: number) {
      const item = current(id, nowMs);
      if (
        !item ||
        item.reloadAt ||
        !item.reserve ||
        item.loaded === item.capacity
      )
        return false;
      item.reserve--;
      item.reloadAt = nowMs + LAB_WEAPONS[id].reloadMs!;
      return true;
    },
    fire(id: string, nowMs: number, origin: Point, aim: Point) {
      const item = current(id, nowMs);
      if (
        !item ||
        item.reloadAt ||
        nowMs < item.readyAt ||
        item.loaded < item.shotCost ||
        ![origin.x, origin.y, aim.x, aim.y].every(Number.isFinite) ||
        (!aim.x && !aim.y)
      )
        return [];
      const profile = LAB_WEAPONS[id];
      item.loaded -= item.shotCost;
      item.readyAt = nowMs + profile.cooldownMs;
      const start = [origin.x, origin.y] as const;
      const standing = targets.filter((_, i) => hp[i] > 0);
      const angles = pelletAngles(
        Math.atan2(aim.x, aim.y),
        profile.pellets ?? 1,
        profile.spreadRad ?? 0,
      );
      return angles.map((angle) => {
        const wall = castSegmentBeam(walls, start, angle, profile.rangeMeters);
        const hit = castCharacterBeam(start, angle, wall.distanceM, standing);
        const [x, y] = hit?.point ?? wall.point;
        if (!hit)
          return {
            x,
            y,
            target: undefined,
            damage: 0,
            struck:
              wall.kind !== "none" && wall.targetId !== String(blocks.length),
          };
        const target = Number(hit.id);
        const damage = Math.min(hp[target], profile.damage);
        hp[target] -= damage;
        return { x, y, target, damage, struck: true };
      });
    },
  };
}
