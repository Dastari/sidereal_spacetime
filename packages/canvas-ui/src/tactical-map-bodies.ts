import {
  celestialAsset,
  portraitRadiusFraction,
  portraitUrl,
} from "@sidereal/content/celestial-assets";
import { drawnTimes } from "@sidereal/content/body-size";
import type { GameUIState } from "./index";
import type { CanvasUI } from "./toolkit";
import { palette } from "./toolkit";
import { drawText, textWidth } from "./kit/display/text";
import type { Rect } from "./layout";

type Body = GameUIState["destinations"][number];
export type ChartPoint = { x: number; y: number };
export type ChartTarget = {
  id: string;
  name: string;
  point: ChartPoint;
  pixel: ChartPoint;
  radius: number;
  nearby?: number;
};

/** Into so many directions the light on a planet is painted. */
const LIGHT_STEPS = 64;
/** So many lit pictures are kept: more than a system has planets and moons. */
const LIT_KEPT = 64;

// Only approved appearance IDs can select a portrait. Keep the cache local to
// one chart, bounded by the celestial catalog, and leave a dot on load failure.
export function chartPortraits(ui: CanvasUI) {
  const images = new Map<string, HTMLImageElement>(),
    lit = new Map<string, HTMLCanvasElement>();
  const plain = (id: string) => {
    let image = images.get(id);
    if (!image) {
      image = new Image();
      image.onload = () => ui.invalidate();
      image.src = portraitUrl(id);
      images.set(id, image);
    }
    return image.complete && image.naturalWidth ? image : undefined;
  };
  /**
   * With a planet of `radius` in its middle, `half` from the middle to the edge. With `light`, the way to its star,
   * the light is painted once for each of a few directions and kept, not again for each picture of the map.
   */
  return (id: string, radius: number, half: number, light?: ChartPoint) => {
    const image = plain(id);
    if (!image || !light) return image;
    const step = Math.round(
        (Math.atan2(light.y, light.x) / 2 / Math.PI) * LIGHT_STEPS,
      ),
      // Twice as fine as the screen: it is drawn between its points.
      size = Math.ceil(half * 4 * (globalThis.devicePixelRatio || 1)),
      key = `${id} ${size} ${step}`;
    let canvas = lit.get(key);
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      const c = canvas.getContext("2d");
      if (!c) return image;
      const angle = (step / LIGHT_STEPS) * 2 * Math.PI,
        towards = { x: Math.cos(angle), y: Math.sin(angle) },
        middle = { x: size / 2, y: size / 2 },
        // The rings of a gas giant stay as they are; blocks and crystals over the edge belong to the ground.
        reach = celestialAsset(id)?.style === "gas" ? 1.02 : 1.5;
      c.imageSmoothingQuality = "high";
      c.drawImage(image, 0, 0, size, size);
      drawLight(c, middle, (radius / half) * (size / 2), towards, reach);
      // Only where the picture is: no ghost of a round shade beside crystals.
      c.globalCompositeOperation = "destination-in";
      c.drawImage(image, 0, 0, size, size);
      if (lit.size >= LIT_KEPT) lit.delete(lit.keys().next().value!);
      lit.set(key, canvas);
    }
    return canvas;
  };
}

/** Towards the nearest star on the map, as long as one. */
function lightFrom(
  stars: readonly ChartPoint[],
  { x, y }: ChartPoint,
): ChartPoint | undefined {
  let near = Infinity,
    light: ChartPoint | undefined;
  for (const star of stars) {
    const far = Math.hypot(star.x - x, star.y - y);
    if (far < near && far > 0) {
      near = far;
      light = { x: (star.x - x) / far, y: (star.y - y) / far };
    }
  }
  return light;
}
/**
 * The pictures are lit from the front, so the map says where the star of a planet is. The side towards it is as
 * colourful as the picture and a little brighter, only the far part is dark, and its rim is still seen on the map.
 */
function drawLight(
  c: CanvasRenderingContext2D,
  { x, y }: ChartPoint,
  r: number,
  light: ChartPoint,
  reach: number,
) {
  // Rings round a place that lies `at` radii towards the star: how far each is from there, and how much of the colour.
  const rings = (
    at: number,
    colour: string,
    ...stops: readonly (readonly [far: number, share: number])[]
  ) => {
    const cx = x + light.x * r * at,
      cy = y + light.y * r * at,
      from = stops[0][0],
      to = stops[stops.length - 1][0],
      fill = c.createRadialGradient(cx, cy, r * from, cx, cy, r * to);
    for (const [far, share] of stops)
      fill.addColorStop((far - from) / (to - from), `rgba(${colour},${share})`);
    c.fillStyle = fill;
    c.fill();
  };
  c.save();
  c.beginPath();
  c.arc(x, y, r * reach, 0, 2 * Math.PI);
  rings(
    1.2,
    "3,5,14",
    [1.28, 0],
    [1.46, 0.09],
    [1.65, 0.28],
    [2, 0.76],
    [2.2, 0.66],
  );
  rings(
    0.25,
    "120,165,225",
    [1.08, 0],
    [1.19, 0.11],
    [1.26, 0.28],
    [1.36, 0.06],
  );
  // Brighter without a veil: dark ground stays dark.
  c.globalCompositeOperation = "color-dodge";
  rings(1.2, "138,122,92", [0.1, 1], [0.46, 0.63], [0.83, 0.33], [1.55, 0]);
  c.restore();
}

/** Half the size of a sign: a star over its planets, a planet over its moons. What is drawn larger in space (#3153)
 * has a larger sign too, but far less so, or names and ships would have no room. */
function signRadius(body: Body) {
  const style = body.appearance && celestialAsset(body.appearance)?.style,
    size = body.kind === "star" ? 26 : style === "moon" ? 10 : 18;
  return (
    size *
    drawnTimes({ kind: body.kind, appearance: body.appearance ?? "" }) ** 0.25
  );
}
export function layoutBodies(
  bodies: readonly Body[],
  project: (p: ChartPoint) => ChartPoint,
  width: number,
  height: number,
) {
  const stars = bodies
    .filter((body) => body.kind === "star")
    .map(project)
    .filter(({ x, y }) => Number.isFinite(x + y));
  const ranked = bodies
    .map((body) => {
      const asset = body.appearance && celestialAsset(body.appearance);
      const radius = signRadius(body);
      const pixel = project(body);
      return {
        id: body.id,
        name: body.name,
        point: body,
        pixel,
        radius,
        asset: asset || undefined,
        light: body.kind === "star" ? undefined : lightFrom(stars, pixel),
      };
    })
    .sort((a, b) => b.radius - a.radius);
  const marks: ((typeof ranked)[number] & ChartTarget)[] = [];
  for (const body of ranked) {
    const { x, y } = body.pixel;
    if (!Number.isFinite(x + y) || x < 0 || x > width || y < 0 || y > height)
      continue;
    // At system scale moons often land within a few pixels of the planet.
    // Fold them under the larger mark until zoom separates the true positions.
    const parent = marks.find(
      (m) =>
        Math.hypot(x - m.pixel.x, y - m.pixel.y) < m.radius + body.radius + 9,
    );
    if (parent) {
      parent.nearby = (parent.nearby ?? 0) + 1;
      continue;
    }

    marks.push(body);
  }
  return marks;
}

/** The planets, with their names clear of `avoid`. The map of the player writes the names itself. */
export function drawBodies(
  ui: CanvasUI,
  marks: ReturnType<typeof layoutBodies>,
  portrait: ReturnType<typeof chartPortraits>,
  avoid?: ChartPoint[],
) {
  const c = ui.ctx;
  c.save();
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = "high";
  const labels: ChartPoint[] = [];
  for (const {
    pixel: { x, y },
    radius,
    asset,
    name,
    nearby,
    light,
  } of marks) {
    const r = asset ? radius / portraitRadiusFraction(asset.id) : radius,
      image = asset && portrait(asset.id, radius, r, light);
    if (image) {
      c.drawImage(image, x - r, y - r, r * 2, r * 2);
    } else {
      c.beginPath();
      c.arc(x, y, 5, 0, 2 * Math.PI);
      c.fillStyle = palette.muted;
      c.fill();
    }
    if (!avoid) continue;
    const label = name + (nearby ? "  +" + nearby : "");
    const lx = Math.max(50, Math.min(ui.width - 50, x));
    for (const ly of [y + radius + 10, y - radius - 25]) {
      if (
        ly < 5 ||
        ly + 16 > ui.height ||
        labels.some(
          (q) => Math.abs(q.x - lx) < 93 && Math.abs(q.y - ly) < 17,
        ) ||
        avoid.some((q) => Math.abs(q.x - lx) < 88 && Math.abs(q.y - ly) < 35) ||
        marks.some(
          (m) =>
            m.name !== name &&
            Math.abs(m.pixel.x - lx) < m.radius + 48 &&
            Math.abs(m.pixel.y - ly - 7) < m.radius + 10,
        )
      )
        continue;
      drawText(ui, label, lx, ly, { size: 13, width: 96, align: "center" });
      labels.push({ x: lx, y: ly });
      break;
    }
  }
  c.restore();
}
