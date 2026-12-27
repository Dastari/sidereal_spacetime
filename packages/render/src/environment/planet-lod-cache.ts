import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { appearFades, takeTurns } from "../appear-fade";
import type { PlanetLOD } from "./layered-planet";
/** Ready-only publication. Completion never changes the visible LOD: update commits
 * both enabled states together, retains tiny LOD 2 as instant fallback, and evicts
 * superseded heavy LODs (0/1) to reclaim GPU geometry VRAM. In a scene with fades the
 * two take turns, and the old one is kept until nothing of it is left. */
export function createPlanetLODCache<T extends { root: TransformNode }>(
  build: (lod: PlanetLOD) => Promise<T>,
  release: (value: T) => void,
) {
  const levels = new Map<PlanetLOD, T>(),
    pending = new Set<PlanetLOD>(),
    failed = new Set<PlanetLOD>();
  let active: PlanetLOD | undefined,
    desiredLOD: PlanetLOD | undefined,
    wantPrefetch1 = false,
    wantPrefetch0 = false,
    disposed = false,
    error: string | undefined;
  const fading = (lod: PlanetLOD) => {
    const root = levels.get(lod)?.root;
    return !!root && !!appearFades(root.getScene())?.fades(root);
  };
  function keep(lod: PlanetLOD) {
    return (
      fading(lod) ||
      lod === 2 ||
      lod === active ||
      lod === desiredLOD ||
      (lod === 1 && wantPrefetch1) ||
      (lod === 0 && wantPrefetch0)
    );
  }
  function evictSuperseded() {
    for (const [lod, value] of [...levels]) {
      if (!keep(lod)) {
        levels.delete(lod);
        release(value);
      }
    }
  }
  function request(lod: PlanetLOD) {
    if (disposed || levels.has(lod) || pending.has(lod) || failed.has(lod))
      return;
    pending.add(lod);
    void build(lod).then(
      (value) => {
        pending.delete(lod);
        if (disposed || (active !== undefined && !keep(lod))) {
          release(value);
          return;
        }
        value.root.setEnabled(false);
        levels.set(lod, value);
      },
      (e) => {
        pending.delete(lod);
        if (!disposed) {
          error = String(e);
          failed.add(lod);
        }
      },
    );
  }
  return {
    request,
    update(desired: PlanetLOD, projected: number) {
      desiredLOD = desired;
      wantPrefetch1 = projected > 38 && desired === 2;
      wantPrefetch0 = projected > 140 && desired !== 0;
      request(desired);
      if (wantPrefetch1) request(1);
      if (wantPrefetch0) request(0);
      const next = levels.get(desired);
      if (next && active !== desired) {
        // No render may interleave this synchronous commit. A third one waits for the two.
        if ([...levels.keys()].some(fading) && !fading(desired))
          return levels.get(active!);
        takeTurns(
          active === undefined ? undefined : levels.get(active)?.root,
          next.root,
        );
        active = desired;
      }
      if (active !== undefined) evictSuperseded();
      return active === undefined ? undefined : levels.get(active);
    },
    snapshot: () => ({
      active,
      pendingBuilds: pending.size,
      retained: [...levels.keys()],
      error,
    }),
    dispose() {
      disposed = true;
      for (const value of levels.values()) release(value);
      levels.clear();
    },
  };
}
