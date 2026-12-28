import type { DbConnection } from "@sidereal/net";
import { shipPart } from "@sidereal/content/ship-part-items";
import {
  isSideGun,
  mountTileAccepts,
  mountTileSizes,
} from "@sidereal/content/ship-mount-tiles";
import {
  prefabBounds,
  tileMounts,
  volumeGeometry,
} from "@sidereal/content/ship-prefab";
import { shipBuildCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  canPlaceOnRoof,
  editVessel,
  PLAYER_PROFILE,
  roofMountCells,
  hasSideGunSlot,
} from "@sidereal/sim/vessel-edit";
import { systemsDesignSource } from "./systems-design-source";

export const unknownFit = "Fit unknown. Check the ship in the builder.";

/** Check only one gun and one owned design. Yield between builder probes so a
 * full roof doesn't hold up the shop. This never changes the delivery quote. */
export function* gunFit(
  definitionId: string,
  documentJson: string,
): Generator<void, string> {
  const gun = shipPart(definitionId);
  const source = systemsDesignSource(documentJson);
  if (gun?.family !== "weapon" || !source) return unknownFit;
  const { doc, catalogRevision } = source;
  const catalog = shipBuildCatalogFor(catalogRevision);
  const spec = catalog.get(gun.id);
  if (!spec || doc.authoredGameplay || spec.category !== "weapon")
    return unknownFit;
  const options = { catalog, profile: PLAYER_PROFILE };
  const side = isSideGun(spec);
  const what = gun.id;
  const size = spec.sizeClass;
  if (side) {
    if (hasSideGunSlot(doc, what, options))
      return `Space for the ${size} side mount. Fit in the builder.`;
  } else {
    const [x0, y0, x1, y1] = prefabBounds(doc.volumes.map(volumeGeometry));
    for (const kind of ["fixed", "turret"] as const) {
      const mount = mountTileSizes(kind).find((s) =>
        mountTileAccepts(kind, s, 1, size),
      );
      if (!mount) continue;
      const roof = { kind, facing: "fore" as const };
      const cells = roofMountCells(what, roof, catalog);
      for (let x = Math.ceil(x0); x <= x1 - cells; x++)
        for (let y = Math.ceil(y0); y <= y1 - cells; y++) {
          yield;
          if (
            !canPlaceOnRoof(
              doc,
              { id: "shop-gun", what, at: [x, y] },
              roof,
              options,
            ).length
          ) {
            const place = (x + cells / 2 - x0) / (x1 - x0);
            const where =
              place < 1 / 3 ? "aft" : place > 2 / 3 ? "forward" : "amidships";
            return `Free roof space ${where}. Add the ${mount} ${kind} mount in the builder.`;
          }
        }
    }
  }
  // Same-size swaps only. The builder replaces every gun on a linked tile together.
  for (const old of doc.mounts) {
    const part = catalog.get(old.component);
    if (
      part?.category !== "weapon" ||
      part.sizeClass !== size ||
      isSideGun(part) !== side
    )
      continue;
    const tile = doc.mountTiles?.find((t) => t.id === old.tile);
    const group = tile ? tileMounts(doc, tile.id) : [old];
    if (group[0] !== old) continue;
    yield;
    if (
      !editVessel(
        doc,
        group.map((m, i) => ({
          do: "replace",
          id: m.id,
          newId: "shop-gun-" + i,
          what,
        })),
        options,
      ).ok
    )
      continue;
    const where = tile
      ? `${tile.size} ${tile.kind} mount`
      : `${size} side mount`;
    return `Taken by ${part.label}. Swap ${group.length === 1 ? "it" : `all ${group.length} guns`} on the ${where} in the builder.`;
  }
  return `No clear ${size} ${side ? "side" : "roof"} space or matching swap. Change the layout first.`;
}

/** Scope cached advice to the selected quote and the exact owned plan. */
export function checkGunFit(db: DbConnection["db"], invalidate: () => void) {
  let last:
    | {
        shipId: string;
        documentJson: string;
        definitionId: string;
        hint: string;
      }
    | undefined;
  function clear() {
    last = undefined;
  }
  function read(definitionId: string, shipId: string) {
    if (shipPart(definitionId)?.family !== "weapon") return;
    const owned =
      shipId && [...(db.ownShips?.iter() ?? [])].some((s) => s.id === shipId);
    const documentJson =
      owned &&
      [...(db.ownConstructionInstances?.iter() ?? [])].find(
        (s) => s.id === shipId,
      )?.documentJson;
    if (!documentJson) {
      clear();
      return unknownFit;
    }
    if (
      last?.documentJson === documentJson &&
      last.shipId === shipId &&
      last.definitionId === definitionId
    )
      return last.hint;
    const entry = {
      shipId,
      documentJson,
      definitionId,
      hint: "Checking gun fit…",
    };
    last = entry;
    const probe = gunFit(definitionId, documentJson);
    const step = () => {
      if (last !== entry) return;
      const start = performance.now();
      try {
        do {
          const next = probe.next();
          if (next.done) {
            entry.hint = next.value;
            invalidate();
            return;
          }
        } while (performance.now() - start < 4);
        requestAnimationFrame(step);
      } catch {
        entry.hint = unknownFit;
        invalidate();
      }
    };
    requestAnimationFrame(step);
    return entry.hint;
  }
  return { clear, read };
}
