import {
  celestialAsset,
  portraitRadiusFraction,
  portraitUrl,
} from "@sidereal/content/celestial-assets";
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

// Only approved appearance IDs can select a portrait. Keep the cache local to
// one chart, bounded by the celestial catalog, and leave a dot on load failure.
export function chartPortraits(ui: CanvasUI) {
  const images = new Map<string, HTMLImageElement>();
  return (id: string) => {
    let image = images.get(id);
    if (!image) {
      image = new Image();
      image.onload = () => ui.invalidate();
      image.src = portraitUrl(id);
      images.set(id, image);
    }
    return image.complete && image.naturalWidth ? image : undefined;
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
/** The night side of a planet. The pictures are lit from the front, so the map says where its star is. */
function drawNight(
  c: CanvasRenderingContext2D,
  { x, y }: ChartPoint,
  r: number,
  light: ChartPoint,
) {
  const shade = c.createRadialGradient(
    ...([x + light.x * r * 0.9, y + light.y * r * 0.9, r * 0.7] as const),
    ...([x + light.x * r * 0.5, y + light.y * r * 0.5, r * 1.5] as const),
  );
  shade.addColorStop(0, "rgba(3,5,14,0)");
  shade.addColorStop(0.45, "rgba(3,5,14,0.5)");
  shade.addColorStop(1, "rgba(3,5,14,0.86)");
  c.fillStyle = shade;
  c.beginPath();
  c.arc(x, y, r * 1.02, 0, 2 * Math.PI);
  c.fill();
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
      const radius =
        body.kind === "star" ? 26 : asset && asset.style === "moon" ? 10 : 18;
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
    const image = asset && portrait(asset.id);
    if (image && asset) {
      const r = radius / portraitRadiusFraction(asset.id);
      c.drawImage(image, x - r, y - r, r * 2, r * 2);
      if (light) drawNight(c, { x, y }, radius, light);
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
