/**
 * Roof mount tiles (owner decision 2026-09-29, wiki `Decisions/2026-09-29 Sensors Mounts and
 * Starter Handling` items 3-4): every ship weapon and sensor mounts on the ROOF through a special
 * roof tile. Engines are the only side/aft-mounted equipment, with one exception (#940): side guns,
 * which bring their own mount and stand on whole tiles of a straight hull face.
 *
 * - FIXED directional mounts carry full-size items along a fixed boresight with a narrow cone.
 * - TURRET mounts rotate, but carry one size smaller: a size-2 (LG) turret holds one size-1 (MD)
 *   item or two size-0 (SM) items. Dual and quad configurations are linked identical items.
 *
 * The data (sizes, mass, power, heat, arcs, capacity) lives in `construction-grammar.v1.json`
 * `mountTiles`; this module is the pure rulebook over it. Proposed balance, not owner-approved.
 * The shared fire-control profile below applies to mounted weapons without rewriting pinned art.
 */
import {
  G,
  MOUNT_SIZE_IDS,
  mountSizeRank,
  type FaceNormal,
  type MountSizeId,
  type MountTileKind,
  type MountTileSpec,
} from "./construction-grammar";
import { hasShipHead } from "./ship-cameras";

export type MountTileCount = 1 | 2 | 4;
export const MOUNT_TILE_COUNTS: readonly MountTileCount[] = [1, 2, 4];

/** Tile sizes offered per kind (turrets start at MD: an SM turret could carry nothing). */
export function mountTileSizes(kind: MountTileKind): MountSizeId[] {
  return MOUNT_SIZE_IDS.filter((s) => G.mountTiles.kinds[kind][s]);
}

export function mountTileSpec(
  kind: MountTileKind,
  size: MountSizeId,
): MountTileSpec | undefined {
  return G.mountTiles.kinds[kind][size];
}

/** Largest item size for `count` linked items on this tile, or undefined when not allowed. */
export function mountTileCapacity(
  kind: MountTileKind,
  size: MountSizeId,
  count: number,
): MountSizeId | undefined {
  const row = G.mountTiles.capacity[kind][size];
  return row ? row[String(count) as "1" | "2" | "4"] : undefined;
}

/** Every allowed configuration of a tile, e.g. turret LG -> [{1, MD}, {2, SM}]. */
export function mountTileConfigs(
  kind: MountTileKind,
  size: MountSizeId,
): { count: MountTileCount; maxItem: MountSizeId }[] {
  return MOUNT_TILE_COUNTS.flatMap((count) => {
    const maxItem = mountTileCapacity(kind, size, count);
    return maxItem ? [{ count, maxItem }] : [];
  });
}

/** True when `count` items of `item` size fit the tile (undersized items are allowed).
 * XXL parts stand on open roof and fit no tile. */
export function mountTileAccepts(
  kind: MountTileKind,
  size: MountSizeId,
  count: number,
  item: MountSizeId,
): boolean {
  const max = mountTileCapacity(kind, size, count);
  return !!max && mountSizeRank(item) <= mountSizeRank(max);
}

export const mountTileRequired = (category: string): boolean =>
  G.mountTiles.families.includes(category);

/** A gun for the side of a hull: side cannons and torpedo launchers. */
export const isSideGun = (item: {
  category: string;
  attach: readonly string[];
}): boolean => item.category === "weapon" && !item.attach.includes("top");

/** What a builder can put on the side of a hull: those guns, and lamps and cameras, which also stand on a roof. */
export const isSidePart = (item: {
  id: string;
  category: string;
  attach: readonly string[];
}): boolean => isSideGun(item) || hasShipHead(item.id);

/** From the hull to the axis that a side gun turns on, metres. */
export const sideGunAxisM = (size: MountSizeId): number =>
  0.45 * G.mountSizes[size].cells;

/** From the hull to the end of the barrels, metres. */
export const sideGunLengthM = (size: MountSizeId): number =>
  2.15 * G.mountSizes[size].cells;

export const mountTileHeightTexels = (kind: MountTileKind): number =>
  G.mountTiles.heightTexels[kind];

/** Kit piece id of the Blender-authored tile (bundle `mount-tiles.glb`). A gun of size XL stands
 * on the same plate as one of size LG; the wide bed around it belongs to the roof of the ship. */
export const mountTilePiece = (kind: MountTileKind, size: MountSizeId) =>
  `mount.${kind}.${(size === "XXL" ? "XL" : size).toLowerCase()}`;

/** Plan heading of a facing (radians, 0 = fore (+X), counter-clockwise towards port (+Y)). */
export const FACING_RADIANS: Record<FaceNormal, number> = {
  fore: 0,
  port: Math.PI / 2,
  aft: Math.PI,
  starboard: -Math.PI / 2,
};

/**
 * Item slot centres on a tile, in the tile frame [across, along] (m) relative to the tile centre:
 * along = the boresight, across = to its left (counter-clockwise). Single items sit at the centre;
 * dual items side by side across the boresight; quad items in a 2 x 2 block.
 */
export function mountTileSlots(
  size: MountSizeId,
  count: number,
): [number, number][] {
  const q = G.mountSizes[size].cells / 4;
  if (count === 2)
    return [
      [q, 0],
      [-q, 0],
    ];
  if (count === 4)
    return [
      [q, q],
      [-q, q],
      [q, -q],
      [-q, -q],
    ];
  return [[0, 0]];
}

export interface MountArc {
  kind: MountTileKind;
  /** Plan boresight (fixed) or rest direction (turret), radians as FACING_RADIANS. */
  boresightRad: number;
  /** Full width of the field of fire (or sensor coverage) centred on the boresight (deg). */
  arcDeg: number;
  /** How fast the item can slew within its arc (deg/s); 0 = no traverse (fixed sensors). */
  traverseDegPerS: number;
}

/** Instant stabilisation is explicit so no non-finite rates enter snapshots. */
export const INSTANT_TRAVERSE = 36000;

/**
 * Field of fire of an item on a tile.
 * - Fixed: the narrower of the tile cone and the item's own arc; the item's tracking gimbals it
 *   within the cone.
 * - Weapon turret: unrestricted, with response set by the fitted weapon size.
 * - Sensors: an omnidirectional sensor (360 degrees) covers everything on either tile; a
 *   directional sensor (dish) looks along the boresight on a fixed tile and sweeps 360 degrees
 *   on a turret.
 */
export function mountArc(
  kind: MountTileKind,
  size: MountSizeId,
  facing: FaceNormal,
  item: {
    id?: string;
    sizeClass?: MountSizeId;
    category: string;
    arcDeg?: number;
    trackingDegPerS?: number;
  },
): MountArc {
  const tile = mountTileSpec(kind, size);
  const own = item.arcDeg ?? 360;
  const tracking = item.trackingDegPerS ?? 0;
  const boresightRad = FACING_RADIANS[facing];
  if (item.category === "sensor")
    return {
      kind,
      boresightRad,
      arcDeg: own >= 360 || kind === "turret" ? 360 : own,
      traverseDegPerS: kind === "turret" ? (tile?.traverseDegPerS ?? 0) : 0,
    };
  if (kind === "fixed")
    return {
      kind,
      boresightRad,
      arcDeg: Math.min(own, tile?.arcDeg ?? 0),
      traverseDegPerS: tracking,
    };
  return {
    kind,
    boresightRad,
    arcDeg: 360,
    traverseDegPerS: item.id?.startsWith("point-defense.")
      ? INSTANT_TRAVERSE
      : { SM: 1800, MD: 1080, LG: 540, XL: 360, XXL: 360 }[
          item.sizeClass ?? size
        ],
  };
}

/** Whether a plan bearing (radians, same convention) lies inside the arc. */
export function arcAllows(arc: MountArc, bearingRad: number): boolean {
  if (arc.arcDeg >= 360) return true;
  const d = Math.atan2(
    Math.sin(bearingRad - arc.boresightRad),
    Math.cos(bearingRad - arc.boresightRad),
  );
  return Math.abs(d) <= (arc.arcDeg * Math.PI) / 360 + 1e-9;
}
