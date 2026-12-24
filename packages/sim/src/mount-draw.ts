/**
 * The drive of a large gun mount (owner, 2026-12-24: XL 1,200 kW, XXL 3,600 kW). No rule says which
 * hull may carry one: the draw, the heat, the mass and the room decide. It belongs to the guns on
 * the mount, half each on a double one, so that everything that counts a gun counts it too.
 * Mounts up to LG have no rest draw in the grammar, and are not counted, as before.
 */
import {
  MOUNT_SIZE_IDS,
  type MountSizeId,
  type MountTileKind,
} from "@sidereal/content/construction-grammar";
import { mountTileSpec } from "@sidereal/content/ship-mount-tiles";
import type { ShipComponentDefinition } from "@sidereal/content/ship-components";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";

export interface MountDraw {
  restKw: number;
  activeKw: number;
  heatKw: number;
}

/** What each of `count` guns on this mount draws for it. */
export function mountDraw(
  kind: MountTileKind,
  size: MountSizeId,
  count = 1,
): MountDraw | undefined {
  const tile = mountTileSpec(kind, size);
  return tile?.restKw === undefined
    ? undefined
    : {
        restKw: tile.restKw / count,
        activeKw: tile.powerKw / count,
        heatKw: tile.heatKw / count,
      };
}
/** The same for a gun that stands on a mount of this ship. */
export function mountedDraw(
  doc: Pick<ShipPrefabDocumentV1, "mounts" | "mountTiles">,
  mountId: string,
): MountDraw | undefined {
  const id = doc.mounts.find((m) => m.id === mountId)?.tile,
    tile = id && doc.mountTiles?.find((t) => t.id === id);
  return tile
    ? mountDraw(
        tile.kind,
        tile.size,
        doc.mounts.filter((m) => m.tile === id).length,
      )
    : undefined;
}
/** A turret carries a gun one size smaller than itself. */
export function turretDraw(gun: ShipComponentDefinition) {
  const size =
    MOUNT_SIZE_IDS[MOUNT_SIZE_IDS.indexOf(gun.sizeClass as never) + 1];
  return gun.weapon && size ? mountDraw("turret", size) : undefined;
}

/** The gun with the drive of its mount. A destroyed one drives nothing. */
export function withMount(
  gun: ShipComponentDefinition,
  draw: MountDraw | undefined,
  performance = 1,
): ShipComponentDefinition {
  if (!draw || !(performance > 0)) return gun;
  const { restKw, activeKw, heatKw } = draw,
    restHeatKw = (heatKw * restKw) / activeKw;
  return {
    ...gun,
    power: {
      ...gun.power,
      idleKw: gun.power.idleKw + restKw,
      activeKw: gun.power.activeKw + activeKw,
      peakKw: gun.power.peakKw + activeKw,
    },
    heat: {
      ...gun.heat,
      idleKw: gun.heat.idleKw + restHeatKw,
      activeKw: gun.heat.activeKw + heatKw,
      peakKw: gun.heat.peakKw + heatKw,
    },
  };
}

const kw = (n: number) => `${Math.round(n).toLocaleString("en-US")} kW`;
/** Why a gun on a large mount does not run. Undefined: there is power enough. */
export function gunPowerLack(
  needsKw: number,
  makesKw: number,
  /** Share of its need that is left after engines and shields. */
  share: number,
  whose = "ship",
): string | undefined {
  if (share >= 1) return undefined;
  return makesKw < needsKw
    ? `Needs ${kw(needsKw)}, ${whose} makes ${kw(makesKw)}`
    : `Needs ${kw(needsKw)}, ${kw(needsKw * share)} left after engines and shields`;
}
