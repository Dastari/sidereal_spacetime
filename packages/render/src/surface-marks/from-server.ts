/** (#3024, #3025) What the server keeps of hits (`visible_surface_damage`), as this package draws it. */
import { HIT_MATERIAL } from "@sidereal/content/surface-materials";
import type { HitMaterial } from "@sidereal/content/weapon-feel";
import type { SurfaceMark } from "./index";
import type { ScreenHurt } from "../world-screens/screen-hurt";
import type { Pane, PaneNow, PaneStage } from "./panes";

/** `SurfaceImpact` of the rules: metres of the ship or station, the height over the floor of its deck. */
export interface Impact {
  targetId: string;
  kind: string;
  weaponId: string;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  /** For a pane: 1 starred, 2 cracked, 3 broken. */
  hits: number;
  atMs: number;
  expiresMs: number;
}
export interface DamageRow {
  id: string;
  shipId: string;
  deckId: string;
  marks: readonly Impact[];
  panes: readonly Impact[];
}
/** What stops a shot, in the words of the hit effects. */
const MET: Readonly<Record<string, HitMaterial>> = {
  ...{ hull: "hull", ship: "hull", canopy: "glass", glass: "glass" },
  ...{ wall: "wall", hatch: "door", door: "door", floor: "floor" },
  ...{ object: "machine", crate: "crate" },
};
/** How far off a hull the drawn plates may lie. */
const HULL_REACH_M = 0.5;
const STAGES: readonly PaneStage[] = ["star", "cracked", "broken"];

/** A hit on a pane, along it and up in its glass: one that leans is hit as far behind its lower edge as it is high. */
function hitOn({ middle, way, low, leanDeg = 0 }: Pane, { x, y, z }: Impact) {
  const [wx, wz] = way,
    [right, front] = [x - middle[0], -y - middle[2]],
    lean = (leanDeg * Math.PI) / 180;
  return [
    right * wx + front * wz,
    low +
      (z - low) * Math.cos(lean) +
      (right * wz - front * wx) * Math.sin(lean),
  ] as const;
}
const share = (at: number) => Math.min(0.97, Math.max(0.03, at));

export function damageOf(
  rows: Iterable<DamageRow>,
  {
    floorOf,
    paneOf,
    materialOf,
  }: {
    /** Height of a deck in its ship or station; nothing for a deck that is not here. */
    floorOf(shipId: string, deckId: string): number | undefined;
    paneOf(row: DamageRow, id: string): Pane | undefined;
    /** What is drawn there, when the picture knows it better than the kind of hit does. */
    materialOf?(
      row: DamageRow,
      hit: Impact,
      id: string,
    ): SurfaceMark["material"] | undefined;
  },
): {
  marks: SurfaceMark[];
  panes: PaneNow[];
  /** Screens show their cracks themselves, by their id: only what flies off a broken one is among the panes. */
  screens: Map<string, ScreenHurt>;
} {
  const marks: SurfaceMark[] = [],
    panes: PaneNow[] = [],
    screens = new Map<string, ScreenHurt>();
  for (const row of rows) {
    const floor = floorOf(row.shipId, row.deckId);
    if (floor === undefined) continue;
    const add = (at: Impact, material: SurfaceMark["material"] | undefined) => {
      const { x, y, z, nx, ny, nz, weaponId, hits, atMs, expiresMs } = at,
        // The first hit of a place gives it its place for good, so the same mark keeps its picture.
        id = [row.id, at.targetId]
          .concat([x, y, z].map((v) => v.toFixed(3)))
          .join();
      material = materialOf?.(row, at, id) ?? material;
      if (!material) return;
      marks.push({
        id,
        // Armour and slopes stand off the plain outline that the server knows of a hull.
        ...(!row.deckId && { reachM: HULL_REACH_M }),
        ...{ on: row.shipId, material, weaponId, x, y, z: floor + z },
        ...{ nx, ny, nz, hits, atMs, expiresMs },
      });
    };
    for (const hit of row.marks)
      add(hit, HIT_MATERIAL[MET[hit.kind] ?? "wall"]);
    for (const hit of row.panes) {
      const stage = STAGES[Math.min(3, Math.max(1, hit.hits)) - 1]!,
        pane = paneOf(row, hit.targetId);
      if (pane?.kind === "screen") {
        const [along, up] = hitOn(pane, hit),
          tall = pane.tallM ?? pane.high - pane.low,
          at = [
            (share(along / (2 * pane.half) + 0.5) - 0.5) * 2 * pane.half,
            pane.low + share((up - pane.low) / tall) * tall,
          ] as const;
        const hurt: ScreenHurt = {
          stage: stage === "broken" ? 3 : stage === "cracked" ? 2 : 1,
          u: at[0] / (2 * pane.half) + 0.5,
          v: 1 - (at[1] - pane.low) / tall,
          atMs: hit.atMs,
        };
        if (!pane.paint)
          screens.set(hit.targetId.slice("screen:".length), hurt);
        if (stage === "broken" || pane.paint)
          panes.push({
            ...{ ...pane, stage, atMs: hit.atMs, hit: at, from: 1 },
            ...(pane.paint && { painted: hurt }),
          });
        continue;
      }
      // Without its place in the picture a pane is a mark as well.
      if (stage === "star" || !pane) add({ ...hit, hits: 1 }, "glass");
      if (!pane) continue;
      const [wx, wz] = pane.way;
      panes.push({
        ...{ ...pane, stage, atMs: hit.atMs, hit: hitOn(pane, hit) },
        from: -wz * hit.nx - wx * hit.ny < 0 ? -1 : 1,
      });
    }
  }
  return { marks, panes, screens };
}

/** The pane of a window or glass wall between two places on a deck, in metres of its ship or station. */
export function paneBetween(
  a: readonly [number, number],
  b: readonly [number, number],
  rest: Pick<Pane, "id" | "on" | "low" | "high" | "kind"> & { floor: number },
): Pane {
  const { floor, ...of } = rest,
    [x, y] = [b[0] - a[0], b[1] - a[1]],
    long = Math.hypot(x, y) || 1;
  return {
    ...of,
    middle: [(a[0] + b[0]) / 2, floor, -(a[1] + b[1]) / 2],
    way: [x / long, -y / long],
    half: long / 2,
  };
}
