import { prefabIdOfExterior } from "@sidereal/sim/ship-exterior";
import { FED_SENTINEL, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { proxySurface } from "./hull-proxy";

type Design = { doc: ShipPrefabDocumentV1; catalog: PrefabComponentCatalog };
const images = new WeakMap<ShipPrefabDocumentV1, HTMLCanvasElement>();
let chartCatalog: PrefabComponentCatalog | undefined;
export function publishedChartHull(asset: string, revision: bigint) {
  const id = prefabIdOfExterior(asset);
  const doc = id && prefabById(id);
  if (doc && BigInt(doc.revision) === revision)
    return chartHull("ship", {
      doc,
      catalog: (chartCatalog ??= defaultPrefabComponentCatalog()),
    });
}

// Reuse the distant fleet's public hull and mount paint. Project only upward
// faces, once per immutable design, with fore at the top and port at left.
export function chartHull(kind: "ship" | "sentinel", ship?: Design) {
  const design =
    kind === "ship"
      ? ship
      : {
          doc: FED_SENTINEL,
          catalog: (chartCatalog ??= defaultPrefabComponentCatalog()),
        };
  if (!design) return;
  const { doc, catalog } = design;
  const existing = images.get(doc);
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
  if (!faces.length) return;
  faces.sort((a, b) => p[indices[a] * 3 + 2] - p[indices[b] * 3 + 2]);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 192;
  const c = canvas.getContext("2d");
  if (!c) return;
  const scale = 186 / Math.max(right - left, bottom - top);
  c.translate(96, 96);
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
  images.set(doc, canvas);
  return canvas;
}
