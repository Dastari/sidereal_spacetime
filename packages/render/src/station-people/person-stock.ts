/**
 * Bounded per-scene reuse stock for station people (#3074).
 *
 * When a moving person leaves the player's range or a still person's room
 * closes or visitor moves on, their built Babylon nodes are parked in a
 * bounded LRU stock instead of being disposed and rebuilt from scratch.
 * Every parked node is detached from its room and disabled (stopping animations
 * and IK observers) and disposed on LRU eviction or scene/keeper teardown.
 */
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { LivingBody } from "./body";

/** Maximum parked moving bodies kept ready for reuse per scene. */
export const DEFAULT_MAX_PARKED_LIVING = 4;
/** Maximum parked still bodies kept ready for reuse per scene. */
export const DEFAULT_MAX_PARKED_STILL = 32;

export interface PersonStockStats {
  readonly parkedLiving: number;
  readonly parkedStill: number;
  readonly maxLiving: number;
  readonly maxStill: number;
  readonly livingHits: number;
  readonly livingMisses: number;
  readonly livingEvictions: number;
  readonly stillHits: number;
  readonly stillMisses: number;
  readonly stillEvictions: number;
}

interface StockEntry<T> {
  readonly key: string;
  readonly item: T;
}

function createLruStock<T>(
  maxItems: number,
  isDisposed: (item: T) => boolean,
  onDispose: (item: T) => void,
) {
  const order = new Map<symbol, StockEntry<T>>();
  const buckets = new Map<string, symbol[]>();
  let hits = 0;
  let misses = 0;
  let evictions = 0;

  function removeToken(token: symbol, key: string) {
    order.delete(token);
    const list = buckets.get(key);
    if (!list) return;
    const idx = list.indexOf(token);
    if (idx !== -1) list.splice(idx, 1);
    if (list.length === 0) buckets.delete(key);
  }

  function evictOldest() {
    const oldest = order.entries().next().value as
      | [symbol, StockEntry<T>]
      | undefined;
    if (!oldest) return;
    const [token, entry] = oldest;
    removeToken(token, entry.key);
    if (!isDisposed(entry.item)) onDispose(entry.item);
    evictions++;
  }

  return {
    park(key: string, item: T): boolean {
      if (maxItems <= 0 || !key || isDisposed(item)) {
        if (!isDisposed(item)) onDispose(item);
        return false;
      }
      while (order.size >= maxItems) evictOldest();
      const token = Symbol();
      order.set(token, { key, item });
      let list = buckets.get(key);
      if (!list) {
        list = [];
        buckets.set(key, list);
      }
      list.push(token);
      return true;
    },
    take(key: string): T | undefined {
      const list = buckets.get(key);
      if (!list || list.length === 0) {
        misses++;
        return undefined;
      }
      while (list.length > 0) {
        const token = list.pop()!;
        const entry = order.get(token);
        order.delete(token);
        if (list.length === 0) buckets.delete(key);
        if (entry && !isDisposed(entry.item)) {
          hits++;
          return entry.item;
        }
      }
      buckets.delete(key);
      misses++;
      return undefined;
    },
    dispose() {
      for (const { item } of order.values()) {
        if (!isDisposed(item)) onDispose(item);
      }
      order.clear();
      buckets.clear();
    },
    get size() {
      return order.size;
    },
    get hits() {
      return hits;
    },
    get misses() {
      return misses;
    },
    get evictions() {
      return evictions;
    },
  };
}

export function createPersonStock(options?: {
  maxLiving?: number;
  maxStill?: number;
}) {
  const maxLiving = options?.maxLiving ?? DEFAULT_MAX_PARKED_LIVING;
  const maxStill = options?.maxStill ?? DEFAULT_MAX_PARKED_STILL;
  let disposed = false;

  const living = createLruStock<LivingBody>(
    maxLiving,
    (body) => body.node.isDisposed(),
    (body) => body.dispose(),
  );

  const still = createLruStock<TransformNode>(
    maxStill,
    (node) => node.isDisposed(),
    (node) => node.dispose(),
  );

  return {
    parkLiving(key: string, body: LivingBody): boolean {
      if (disposed || body.node.isDisposed()) {
        if (!body.node.isDisposed()) body.dispose();
        return false;
      }
      body.park();
      return living.park(key, body);
    },
    takeLiving(key: string): LivingBody | undefined {
      if (disposed) return undefined;
      const body = living.take(key);
      if (!body) return undefined;
      body.reset();
      return body;
    },
    parkStill(key: string, node: TransformNode): boolean {
      if (disposed || node.isDisposed() || !key) {
        if (!node.isDisposed()) node.dispose();
        return false;
      }
      node.parent = null;
      node.setEnabled(false);
      node.position.setAll(0);
      node.rotation.setAll(0);
      node.scaling.setAll(1);
      for (const mesh of node.getChildMeshes(false)) {
        if (!mesh.isDisposed()) {
          mesh.setEnabled(true);
          mesh.layerMask = 0x0fffffff;
        }
      }
      return still.park(key, node);
    },
    takeStill(key: string, name: string): TransformNode | undefined {
      if (disposed) return undefined;
      const node = still.take(key);
      if (!node) return undefined;
      node.name = name;
      node.setEnabled(true);
      for (const mesh of node.getChildMeshes(false)) {
        if (!mesh.isDisposed()) {
          mesh.setEnabled(true);
          mesh.layerMask = 0x0fffffff;
        }
      }
      return node;
    },
    stats: (): PersonStockStats => ({
      parkedLiving: living.size,
      parkedStill: still.size,
      maxLiving,
      maxStill,
      livingHits: living.hits,
      livingMisses: living.misses,
      livingEvictions: living.evictions,
      stillHits: still.hits,
      stillMisses: still.misses,
      stillEvictions: still.evictions,
    }),
    dispose() {
      if (disposed) return;
      disposed = true;
      living.dispose();
      still.dispose();
    },
  };
}

export type PersonStock = ReturnType<typeof createPersonStock>;
