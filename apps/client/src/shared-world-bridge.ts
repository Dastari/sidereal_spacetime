/** Pure helpers for version-cached client->renderer projections, startup preloading,
 * and idempotent world/UI disposal. Presentation & lifecycle wiring only. */

export interface VersionedCache<S, V> {
  get(source: S, version: number): V;
  reset(): void;
}

/** Caches a derived projection against `(source, version)` so 60 fps renderer reads
 * reuse the last computed snapshot between SpacetimeDB table updates. */
export function createVersionedCache<S, V>(
  compute: (source: S) => V,
): VersionedCache<S, V> {
  let hasValue = false;
  let lastSource: S | undefined;
  let lastVersion = -1;
  let lastValue!: V;
  return {
    get(source: S, version: number): V {
      if (
        hasValue &&
        Object.is(lastSource, source) &&
        lastVersion === version
      ) {
        return lastValue;
      }
      lastValue = compute(source);
      lastSource = source;
      lastVersion = version;
      hasValue = true;
      return lastValue;
    },
    reset() {
      hasValue = false;
      lastSource = undefined;
      lastVersion = -1;
    },
  };
}

export interface ConstructionDoorRow {
  id: string;
  instanceId: string;
  deckId: string;
  fraction: number;
}
export interface ConstructionPressureRow {
  doorId: string;
  sealRetraction: number;
}
export interface NativeAirlockRow {
  id: string;
  deckId: string;
  innerDoorId: string;
  outerDoorId: string;
  innerSealRetraction: number;
  outerSealRetraction: number;
}
export interface ConstructionDoorSceneRow {
  openingId: string;
  fraction: number;
  sealRetraction: number | undefined;
}

/** Single-pass door projection avoiding O(Doors * (Pressures + Airlocks)) table spreads. */
export function buildConstructionDoors(
  doors: Iterable<ConstructionDoorRow>,
  pressures: Iterable<ConstructionPressureRow>,
  airlocks: Iterable<NativeAirlockRow>,
  instanceId: string,
  deckId: string,
): ConstructionDoorSceneRow[] {
  let matchingDoors: ConstructionDoorRow[] | undefined;
  for (const door of doors) {
    if (door.instanceId === instanceId && door.deckId === deckId) {
      if (!matchingDoors) matchingDoors = [];
      matchingDoors.push(door);
    }
  }
  if (!matchingDoors) return [];
  let pressureByDoor: Map<string, number> | undefined;
  for (const pressure of pressures) {
    if (!pressureByDoor) pressureByDoor = new Map();
    if (!pressureByDoor.has(pressure.doorId)) {
      pressureByDoor.set(pressure.doorId, pressure.sealRetraction);
    }
  }
  let airlock: NativeAirlockRow | undefined;
  for (const row of airlocks) {
    if (row.id === instanceId && row.deckId === deckId) {
      airlock = row;
      break;
    }
  }
  const out: ConstructionDoorSceneRow[] = new Array(matchingDoors.length);
  for (let i = 0; i < matchingDoors.length; i++) {
    const door = matchingDoors[i]!;
    const pressureSeal = pressureByDoor?.get(door.id);
    const sealRetraction =
      pressureSeal !== undefined
        ? pressureSeal
        : airlock?.innerDoorId === door.id
          ? airlock.innerSealRetraction
          : airlock?.outerDoorId === door.id
            ? airlock.outerSealRetraction
            : undefined;
    out[i] = {
      openingId: door.id,
      fraction: door.fraction,
      sealRetraction,
    };
  }
  return out;
}

export interface Disposable {
  dispose(): void;
}

/** Idempotent lifecycle guard for one async `createWorld` + `createGameUI` effect mount.
 * Ensures each resource is disposed at most once even across StrictMode / rapid remount races. */
export function createWorldLifecycleGuard<
  G extends Disposable,
  W extends Disposable,
>() {
  let disposed = false;
  let gui: G | undefined;
  let world: W | undefined;
  let guiDisposed = false;
  let worldDisposed = false;

  const disposeGui = () => {
    if (gui && !guiDisposed) {
      guiDisposed = true;
      gui.dispose();
    }
    gui = undefined;
  };
  const disposeWorld = () => {
    if (world && !worldDisposed) {
      worldDisposed = true;
      world.dispose();
    }
    world = undefined;
  };

  return {
    get disposed() {
      return disposed;
    },
    get gui() {
      return gui;
    },
    get world() {
      return world;
    },
    attachGui(next: G): boolean {
      if (disposed) {
        next.dispose();
        return false;
      }
      if (gui && gui !== next) disposeGui();
      gui = next;
      guiDisposed = false;
      return true;
    },
    attachWorld(next: W): boolean {
      if (disposed) {
        next.dispose();
        return false;
      }
      if (world && world !== next) disposeWorld();
      world = next;
      worldDisposed = false;
      return true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      disposeGui();
      disposeWorld();
    },
  };
}

/** Shares one in-flight dynamic import across preload & mount; clears on failure so retries work. */
export function createModulePreloader<T>(loader: () => Promise<T>) {
  let pending: Promise<T> | undefined;
  return {
    load(): Promise<T> {
      if (!pending) {
        const next = loader().catch((error) => {
          if (pending === next) pending = undefined;
          throw error;
        });
        pending = next;
      }
      return pending;
    },
    preload(): void {
      void this.load().catch(() => undefined);
    },
  };
}
