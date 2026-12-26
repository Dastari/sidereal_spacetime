/** The picture of a ship from above: a photograph of its design, or a chart of one its owner changed. */
import type { ShipPicture } from "@sidereal/canvas-ui/hull-outline";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { prefabById } from "@sidereal/content/prefabs";
import { shipPictureFile } from "@sidereal/content/ship-pictures";
import { chartHull, publishedChartHull } from "@sidereal/render/chart-hull";
import {
  exteriorSwapsOf,
  prefabExteriorAssetId,
  prefabExteriorAssetIdForDocument,
  prefabIdOfExterior,
} from "@sidereal/sim/ship-exterior";

/** Sharp at the size of a page, on a phone as well. */
const CHART_PX = 512;
type Size = { readonly lengthM: number; readonly beamM: number };

/** By the id under which everybody may see its outside. */
export function pictureOfExterior(
  asset: string,
  revision: number,
  size: Size,
): ShipPicture | undefined {
  const id = prefabIdOfExterior(asset),
    file = id && !exteriorSwapsOf(asset) ? shipPictureFile(id) : undefined;
  if (file) return file;
  const chart = publishedChartHull(asset, BigInt(revision), CHART_PX);
  return chart && { chart, ...size };
}
/** By its design, for a ship of the player or one that is only planned. */
export function pictureOfDesign(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  size: Size,
): ShipPicture | undefined {
  const base = prefabById(doc.id);
  if (
    base &&
    prefabExteriorAssetIdForDocument(base, doc) ===
      prefabExteriorAssetId(doc.id)
  ) {
    const file = shipPictureFile(doc.id);
    if (file) return file;
  }
  const chart = chartHull("ship", { doc, catalog }, CHART_PX);
  return chart && { chart, ...size };
}
