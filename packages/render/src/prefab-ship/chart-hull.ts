import {
  applyExteriorSwaps,
  exteriorSwapsOf,
  prefabIdOfExterior,
} from "@sidereal/sim/ship-exterior";
import {
  FED_SENTINEL,
  prefabById,
  publishedPrefab,
} from "@sidereal/content/prefabs";
import {
  defaultPrefabComponentCatalog,
  prefabComponentCatalogAt,
} from "@sidereal/content/ship-prefab-catalog";
import { SHIP_BUILD_CATALOG_REVISION } from "@sidereal/content/ship-components-source";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { proxySurface } from "./hull-proxy";

type Design = { doc: ShipPrefabDocumentV1; catalog: PrefabComponentCatalog };
const images = new WeakMap<
  ShipPrefabDocumentV1,
  Map<number, HTMLCanvasElement>
>();
/** Designs with changes of their owner, so that each is worked out and drawn once. */
const changed = new Map<string, ShipPrefabDocumentV1>();
const MOST_CHANGED = 64;
let chartCatalog: PrefabComponentCatalog | undefined;
/** The design behind a public outside, with what its owner changed on it. */
export function chartDesign(asset: string, revision: bigint) {
  const id = prefabIdOfExterior(asset),
    base = id && (publishedPrefab(id, revision) ?? prefabById(id, revision)),
    swaps = exteriorSwapsOf(asset);
  if (!base || !swaps) return base || undefined;
  const key = `${asset}@${revision}`;
  let doc = changed.get(key);
  if (!doc) {
    if (changed.size >= MOST_CHANGED) changed.clear();
    changed.set(key, (doc = applyExteriorSwaps(base, swaps)));
  }
  return doc;
}
export function publishedChartHull(
  asset: string,
  revision: bigint,
  px?: number,
) {
  const doc = chartDesign(asset, revision);
  if (doc)
    return chartHull(
      "ship",
      { doc, catalog: prefabComponentCatalogAt(SHIP_BUILD_CATALOG_REVISION) },
      px,
    );
}

// Reuse the distant fleet's public hull and mount paint. Project only upward
// faces, once per immutable design, with fore at the top and port at left.
export function chartHull(kind: "ship" | "sentinel", ship?: Design, px = 192) {
  const design =
    kind === "ship"
      ? ship
      : {
          doc: FED_SENTINEL,
          catalog: (chartCatalog ??= defaultPrefabComponentCatalog()),
        };
  if (!design) return;
  const { doc, catalog } = design;
  const existing = images.get(doc)?.get(px);
  if (existing) return existing;
  const hull = proxySurface(doc, catalog);
  if (!hull) return;
  const { positions: p, indices, normals, colors } = hull;
  const faces: number[] = [];
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity;
  for (let i = 0; i < indices.length; i += 3) {
    if (normals[indices[i] * 3 + 2] <= 0) continue;
    faces.push(i);
    for (let j = i; j < i + 3; j++) {
      const k = indices[j] * 3;
      left = Math.min(left, -p[k + 1]);
      right = Math.max(right, -p[k + 1]);
      top = Math.min(top, -p[k]);
      bottom = Math.max(bottom, -p[k]);
    }
  }
  if (!faces.length || typeof document === "undefined") return;
  faces.sort((a, b) => p[indices[a] * 3 + 2] - p[indices[b] * 3 + 2]);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = px;
  const c = canvas.getContext("2d");
  if (!c) return;
  const scale = (px - 6) / Math.max(right - left, bottom - top);
  c.translate(px / 2, px / 2);
  c.scale(scale, scale);
  c.translate(-(left + right) / 2, -(top + bottom) / 2);
  c.lineWidth = 1 / scale;
  c.lineJoin = "round";
  for (const i of faces) {
    const offset = indices[i] * 4;
    const channel = (j: number) =>
      Math.round(255 * Math.min(1, colors[offset + j]) ** (1 / 2.2));
    c.strokeStyle =
      c.fillStyle = `rgb(${channel(0)},${channel(1)},${channel(2)})`;
    c.beginPath();
    for (let j = i; j < i + 3; j++) {
      const k = indices[j] * 3;
      c.lineTo(-p[k + 1], -p[k]);
    }
    c.closePath();
    c.fill();
    c.stroke();
  }
  images.set(doc, (images.get(doc) ?? new Map()).set(px, canvas));
  return canvas;
}
