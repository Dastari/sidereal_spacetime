/** The ship seen from above, with any of its parts lit. Roof and inside come from the game's own renderer; a part
 * that is lit is cut out of its own picture, so an inside part shows through a dimmed roof. */
import type { Rect } from "../../packages/canvas-ui/src/layout";
import type { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import { part, parts, type Box, type Part } from "./ship";

const W = 2400,
  H = 1200,
  K = W / 52;
/** The ship in the picture, in metres of the plan: from behind the engines to the bow. */
export const BOUNDS: Box = [-8.4, -11.1, 41, 11.1];
const px = (u: number) => W / 2 + (u - 16.2) * K,
  py = (v: number) => H / 2 - v * K;
type Mask = {
  x: number;
  y: number;
  w: number;
  h: number;
  image: CanvasImageSource;
};
export type Layer = "roof" | "inside";
const pictures = {} as Record<Layer, HTMLCanvasElement>,
  masks = new Map<string, { layer: Layer; mask?: Mask }>();
const load = (src: string) =>
  new Promise<HTMLImageElement>((done, fail) => {
    const i = new Image();
    i.onload = () => done(i);
    i.onerror = fail;
    i.src = src;
  });
const sheet = (w: number, h: number) =>
  Object.assign(document.createElement("canvas"), {
    width: Math.ceil(w),
    height: Math.ceil(h),
  });
/** A picture on black and one on white give the picture with its true edges. */
async function cut(name: string) {
  const [dark, light] = await Promise.all([
      load(`/raw/${name}-dark.png`),
      load(`/raw/${name}-light.png`),
    ]),
    data = [dark, light].map((i) => {
      const c = sheet(W, H).getContext("2d", { willReadFrequently: true })!;
      c.drawImage(i!, 0, 0);
      return c.getImageData(0, 0, W, H);
    }),
    [d, l] = data as [ImageData, ImageData];
  for (let i = 0; i < d.data.length; i += 4) {
    const a =
      255 -
      Math.max(
        l.data[i]! - d.data[i]!,
        l.data[i + 1]! - d.data[i + 1]!,
        l.data[i + 2]! - d.data[i + 2]!,
        0,
      );
    for (let k = 0; k < 3; k++)
      d.data[i + k] = a ? Math.min(255, (d.data[i + k]! * 255) / a) : 0;
    d.data[i + 3] = a < 12 ? 0 : a;
  }
  const c = sheet(W, H);
  c.getContext("2d")!.putImageData(d, 0, 0);
  return c;
}
/** The large engines reach four metres further aft than their place on the plan. */
function withNozzles(p: Part, m: Mask): Mask {
  const [, v0, u1, v1] = p.box,
    x = Math.floor(px(BOUNDS[0])),
    y = Math.floor(py(v1 + 0.1)),
    w = Math.ceil(px(u1)) - x,
    h = Math.ceil(py(v0 - 0.1)) - y,
    image = sheet(w, h),
    g = image.getContext("2d")!,
    aft = Math.ceil(px(p.box[0] + 0.1)) - x;
  g.drawImage(pictures.roof, x, y, aft, h, 0, 0, aft, h);
  g.drawImage(m.image, m.x - x, m.y - y, m.w, m.h);
  return { x, y, w, h, image };
}
export async function loadMap() {
  const [roof, inside, found] = await Promise.all([
    cut("out"),
    cut("in"),
    fetch("/raw/masks.json").then((r) => r.json()),
  ]);
  Object.assign(pictures, { roof, inside });
  for (const p of parts) {
    const layer: Layer = p.attach === "interior" ? "inside" : "roof",
      m = (layer === "inside" ? found.in : found.out)[p.id];
    if (m) m.image = await load(m.png);
    masks.set(p.id, {
      layer,
      mask: m && p.kind === "ion-drive.xl" ? withNozzles(p, m) : m,
    });
  }
}
export interface MapView {
  layer: Layer;
  /** Light up these; everything else goes dim. Nothing: the whole ship in its colours. */
  lit?: readonly { id: string; color?: string; strong?: boolean }[];
  /** 0 to 1: how much of the rest stays. */
  rest?: number;
  tint?: string;
}
export interface Placed {
  at(u: number, v: number): readonly [number, number];
  /** The part on the page, in page pixels. */
  box(p: Part): Rect;
  k: number;
  rect: Rect;
}
/** Where the ship lands when it fills `r`. */
export function placeShip(
  r: Rect,
  zoom = 1,
  focus?: readonly [number, number],
): Placed {
  const [u0, v0, u1, v1] = BOUNDS,
    k = Math.min(r.w / (u1 - u0), r.h / (v1 - v0)) * zoom,
    [fu, fv] = focus ?? [(u0 + u1) / 2, 0],
    cx = r.x + r.w / 2,
    cy = r.y + r.h / 2,
    at = (u: number, v: number) =>
      [cx + (u - fu) * k, cy - (v - fv) * k] as const;
  return {
    at,
    k,
    rect: r,
    box(p) {
      const m = masks.get(p.id)?.mask;
      if (m) {
        const s = k / K,
          [x, y] = at((m.x - W / 2) / K + 16.2, (H / 2 - m.y) / K);
        return { x, y, w: m.w * s, h: m.h * s };
      }
      const [a, b, c, d] = p.box,
        // A door fills only the inner half of its place on the plan.
        out = p.attach === "edge" ? 0.5 : 0,
        low = b < 0 ? b + out : b,
        high = b < 0 ? d : d - out,
        [x, y] = at(a, high);
      return { x, y, w: (c - a) * k, h: (high - low) * k };
    },
  };
}
const cache = new Map<string, HTMLCanvasElement>();
export function drawShip(
  ui: CanvasUI,
  r: Rect,
  view: MapView,
  placed = placeShip(r),
): Placed {
  const dpr = ui.ctx.getTransform().a,
    s = placed.k / K,
    key = JSON.stringify([view, r, placed.k, dpr, placed.at(0, 0)]);
  let page = cache.get(key);
  if (!page) {
    page = sheet(r.w * dpr, r.h * dpr);
    const c = page.getContext("2d")!,
      [ox, oy] = placed.at(16.2 - W / 2 / K, H / 2 / K);
    c.imageSmoothingQuality = "high";
    c.setTransform(dpr, 0, 0, dpr, -r.x * dpr, -r.y * dpr);
    const paint = (layer: Layer) =>
      c.drawImage(pictures[layer], ox, oy, W * s, H * s);
    if (view.lit) {
      c.filter = "saturate(.55) brightness(.62)";
      paint(view.layer);
      c.filter = "none";
      c.globalCompositeOperation = "source-atop";
      c.globalAlpha = 1 - (view.rest ?? 0.42);
      c.fillStyle = view.tint ?? "#0d1a42";
      c.fillRect(r.x, r.y, r.w, r.h);
      c.globalCompositeOperation = "source-over";
      c.globalAlpha = 1;
      for (const one of view.lit) {
        const p = part(one.id),
          { layer, mask } = masks.get(one.id)!,
          color = one.color ?? "#6fd8ff";
        const m: Mask =
          mask ??
          (() => {
            const [a, b, e, d] = p.box,
              grow = 0.12;
            const box = {
              x: px(a - grow),
              y: py(d + grow),
              w: (e - a + 2 * grow) * K,
              h: (d - b + 2 * grow) * K,
            };
            const f = sheet(box.w, box.h),
              g = f.getContext("2d")!;
            // The part of the ship that lies there, not the space beside it.
            g.drawImage(pictures[layer], -box.x, -box.y);
            return { ...box, image: f };
          })();
        // The silhouette in the colour of the light, a little larger, then the part itself.
        const pad = 14,
          shape = sheet(m.w * s * dpr + pad * 2, m.h * s * dpr + pad * 2),
          g = shape.getContext("2d")!;
        g.drawImage(m.image, pad, pad, m.w * s * dpr, m.h * s * dpr);
        g.globalCompositeOperation = "source-in";
        g.fillStyle = color;
        g.fillRect(0, 0, shape.width, shape.height);
        const X = ox + m.x * s - pad / dpr,
          Y = oy + m.y * s - pad / dpr,
          SW = shape.width / dpr,
          SH = shape.height / dpr,
          line = one.strong ? 3.2 : 1.8;
        c.save();
        c.shadowColor = color;
        c.shadowBlur = (one.strong ? 26 : 7) * dpr;
        for (let i = 0; i < 12; i++) {
          c.drawImage(
            shape,
            X + Math.cos((i * Math.PI) / 6) * line,
            Y + Math.sin((i * Math.PI) / 6) * line,
            SW,
            SH,
          );
          if (i === 1) c.shadowBlur = 0;
        }
        c.restore();
        const own = sheet(m.w, m.h),
          o = own.getContext("2d")!;
        o.drawImage(m.image, 0, 0, m.w, m.h);
        o.globalCompositeOperation = "source-in";
        o.drawImage(pictures[layer], -m.x, -m.y);
        c.filter = one.strong ? "brightness(1.12)" : "brightness(.94)";
        c.drawImage(own, ox + m.x * s, oy + m.y * s, m.w * s, m.h * s);
        c.filter = "none";
      }
    } else paint(view.layer);
    cache.set(key, page);
  }
  ui.ctx.drawImage(page, r.x, r.y, r.w, r.h);
  return placed;
}
