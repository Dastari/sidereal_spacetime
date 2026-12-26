/**
 * Decal masks for prefab ships (docs/shipyard_player_builder_design.md §12.4): white alpha masks
 * drawn on a 2D canvas (text, and one procedural emblem for each faction). One mask
 * serves every theme; the ink colour is applied by the material.
 */
import type { EmblemId } from "@sidereal/content/ship-prefab";

type Ctx = CanvasRenderingContext2D;

/** The most of the height and of the width that a word fills. */
export const TEXT_FILL = { high: 0.78, wide: 0.92 };

/** Draw a centred text mask filling the canvas with a small margin. A long name is
 * drawn smaller, never cut. Returns how large the word came out. */
export function drawTextMask(ctx: Ctx, w: number, h: number, text: string) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  let size = Math.floor(h * TEXT_FILL.high);
  const font = (s: number) =>
    `800 ${s}px "Arial Black", "Helvetica Neue", Arial, sans-serif`;
  ctx.font = font(size);
  const maxW = w * TEXT_FILL.wide;
  const shown = text.toUpperCase(),
    measured = ctx.measureText(shown).width;
  if (measured > maxW) size = Math.max(1, Math.floor((size * maxW) / measured));
  ctx.font = font(size);
  ctx.fillText(shown, w / 2, h / 2 + size * 0.04, maxW);
  return { size, width: Math.min(measured, maxW) };
}

/** A name of several words in two lines, where a high board gives it larger letters. */
export function nameLines(ctx: Ctx, w: number, h: number, name: string) {
  const words = name.toUpperCase().split(" ").filter(Boolean),
    size = (lines: readonly string[]) => {
      ctx.font = `800 100px "Arial Black", "Helvetica Neue", Arial, sans-serif`;
      return Math.min(
        (h / lines.length) * 0.78,
        ...lines.map(
          (line) =>
            (100 * w * TEXT_FILL.wide) /
            Math.max(1, ctx.measureText(line).width),
        ),
      );
    };
  let best = [words.join(" ")],
    // Much larger, or a name keeps its one line.
    most = size(best) * 1.25;
  for (let k = 1; k < words.length; k++) {
    const lines = [words.slice(0, k).join(" "), words.slice(k).join(" ")],
      now = size(lines);
    if (now > most) [best, most] = [lines, now];
  }
  return best;
}

/** The name of a ship on its board. */
export function drawNameMask(ctx: Ctx, w: number, h: number, name: string) {
  const lines = nameLines(ctx, w, h, name);
  if (lines.length > 1) drawLinesMask(ctx, w, h, lines, "center");
  else drawTextMask(ctx, w, h, name);
}

/** A few words under each other, all as large as the longest allows. */
export function drawLinesMask(
  ctx: Ctx,
  w: number,
  h: number,
  lines: readonly string[],
  align: "left" | "center" = "left",
) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = "#fff";
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  const step = h / lines.length,
    font = (s: number) =>
      `800 ${s}px "Arial Black", "Helvetica Neue", Arial, sans-serif`;
  let size = Math.floor(step * 0.8);
  ctx.font = font(size);
  const wide = Math.max(
    ...lines.map((line) => ctx.measureText(line.toUpperCase()).width),
  );
  if (wide > w * 0.94) size = Math.floor((size * w * 0.94) / wide);
  ctx.font = font(size);
  lines.forEach((line, k) =>
    ctx.fillText(
      line.toUpperCase(),
      w * (align === "left" ? 0.03 : 0.5),
      (k + 0.5) * step,
    ),
  );
}

function planet(ctx: Ctx, cx: number, cy: number, r: number) {
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.55, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.35);
  ctx.lineWidth = r * 0.12;
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 0.98, r * 0.3, 0, 0, Math.PI * 2);
  ctx.stroke();
  // Ring gap in front of the planet.
  ctx.globalCompositeOperation = "destination-out";
  ctx.lineWidth = r * 0.05;
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 0.8, r * 0.22, 0, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();
  ctx.restore();
}

function skull(ctx: Ctx, cx: number, cy: number, r: number) {
  ctx.beginPath();
  ctx.arc(cx, cy - r * 0.15, r * 0.62, Math.PI * 0.9, Math.PI * 2.1);
  ctx.lineTo(cx + r * 0.42, cy + r * 0.45);
  ctx.lineTo(cx - r * 0.42, cy + r * 0.45);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(cx - r * 0.34, cy + r * 0.4, r * 0.68, r * 0.3);
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(cx + s * r * 0.25, cy - r * 0.08, r * 0.17, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.moveTo(cx, cy + r * 0.12);
  ctx.lineTo(cx - r * 0.08, cy + r * 0.28);
  ctx.lineTo(cx + r * 0.08, cy + r * 0.28);
  ctx.closePath();
  ctx.fill();
  for (const s of [-0.17, 0, 0.17])
    ctx.fillRect(cx + s * r - r * 0.025, cy + r * 0.45, r * 0.05, r * 0.25);
  ctx.restore();
  // Crossed bones.
  ctx.lineWidth = r * 0.12;
  ctx.lineCap = "round";
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.95, cy + s * r * 0.35 + r * 0.55);
    ctx.lineTo(cx + r * 0.95, cy - s * r * 0.35 + r * 0.55);
    ctx.stroke();
  }
}

function crystal(ctx: Ctx, cx: number, cy: number, r: number) {
  const shard = (x: number, y: number, s: number, lean: number) => {
    ctx.beginPath();
    ctx.moveTo(x + lean * s, y - s);
    ctx.lineTo(x + s * 0.32, y - s * 0.35);
    ctx.lineTo(x + s * 0.22, y + s * 0.6);
    ctx.lineTo(x - s * 0.22, y + s * 0.6);
    ctx.lineTo(x - s * 0.32, y - s * 0.35);
    ctx.closePath();
    ctx.fill();
  };
  shard(cx, cy, r * 0.95, 0);
  shard(cx - r * 0.5, cy + r * 0.25, r * 0.6, -0.35);
  shard(cx + r * 0.5, cy + r * 0.25, r * 0.6, 0.35);
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  ctx.lineWidth = r * 0.04;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r * 0.9);
  ctx.lineTo(cx, cy + r * 0.55);
  ctx.stroke();
  ctx.restore();
}

function gear(ctx: Ctx, cx: number, cy: number, r: number) {
  const teeth = 10;
  ctx.beginPath();
  for (let i = 0; i < teeth * 2; i++) {
    const a0 = (i / (teeth * 2)) * Math.PI * 2;
    const a1 = ((i + 1) / (teeth * 2)) * Math.PI * 2;
    const rr = i % 2 ? r * 0.72 : r * 0.92;
    ctx.lineTo(cx + Math.cos(a0) * rr, cy + Math.sin(a0) * rr);
    ctx.lineTo(cx + Math.cos(a1) * rr, cy + Math.sin(a1) * rr);
  }
  ctx.closePath();
  ctx.fill();
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.32, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** A lit lamp, its two beams and a row of checks under it. */
function lamp(ctx: Ctx, cx: number, cy: number, r: number) {
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(cx + s * r * 0.44, cy - r * 0.4);
    ctx.lineTo(cx + s * r, cy - r * 0.72);
    ctx.lineTo(cx + s * r, cy + r * 0.24);
    ctx.lineTo(cx + s * r * 0.44, cy - r * 0.08);
    ctx.closePath();
    ctx.fill();
  }
  const disc = (radius: number) => {
    ctx.beginPath();
    ctx.arc(cx, cy - r * 0.24, r * radius, 0, Math.PI * 2);
    ctx.fill();
  };
  disc(0.36);
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  disc(0.22);
  ctx.restore();
  disc(0.11);
  for (let i = 0; i < 8; i++)
    ctx.fillRect(
      cx + r * (i * 0.2 - 0.8),
      cy + r * (0.44 + (i % 2) * 0.2),
      r * 0.2,
      r * 0.2,
    );
}

/** The planet and its ring, unlit: the lower half of the globe, a ring that is open at its high end
 * and one mark straight below. */
function eclipse(ctx: Ctx, cx: number, cy: number, r: number) {
  const tilt = (-20 * Math.PI) / 180;
  ctx.save();
  ctx.translate(cx, cy - r * 0.1);
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.66, 0, Math.PI * 2);
  ctx.fill();
  ctx.rotate(tilt);
  // Clear the upper half, down to a gap under the front of the ring.
  ctx.globalCompositeOperation = "destination-out";
  ctx.fillRect(-r * 1.2, -r * 1.2, r * 2.4, r * 1.2);
  ctx.beginPath();
  ctx.ellipse(0, r * 0.125, r, r * 0.3, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalCompositeOperation = "source-over";
  ctx.lineWidth = r * 0.12;
  const gap = (24 * Math.PI) / 180;
  ctx.beginPath();
  ctx.ellipse(0, 0, r, r * 0.3, 0, gap, Math.PI * 2 - gap);
  ctx.stroke();
  ctx.restore();
  ctx.beginPath();
  ctx.moveTo(cx, cy + r * 0.67);
  ctx.lineTo(cx + r * 0.105, cy + r * 0.83);
  ctx.lineTo(cx, cy + r * 0.99);
  ctx.lineTo(cx - r * 0.105, cy + r * 0.83);
  ctx.closePath();
  ctx.fill();
}

type Points = readonly (readonly [number, number])[];
/** A path in units of the emblem's radius, from its middle. */
function path(ctx: Ctx, cx: number, cy: number, r: number, points: Points) {
  ctx.beginPath();
  for (const [x, y] of points) ctx.lineTo(cx + x * r, cy + y * r);
}
function cut(ctx: Ctx, draw: () => void) {
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  draw();
  ctx.restore();
}

/** A naval shield cut by two chevrons. */
function shield(ctx: Ctx, cx: number, cy: number, r: number) {
  path(ctx, cx, cy, r, [
    [-0.72, -0.85],
    [0.72, -0.85],
    [0.72, 0.15],
    [0, 0.95],
    [-0.72, 0.15],
  ]);
  ctx.closePath();
  ctx.fill();
  cut(ctx, () => {
    ctx.lineWidth = r * 0.13;
    for (const y of [-0.28, 0.12]) {
      path(ctx, cx, cy, r, [
        [-0.8, y - 0.24],
        [0, y + 0.34],
        [0.8, y - 0.24],
      ]);
      ctx.stroke();
    }
  });
}

/** Two strands and four rungs. */
function helix(ctx: Ctx, cx: number, cy: number, r: number) {
  ctx.lineWidth = r * 0.17;
  for (const side of [-1, 1]) {
    path(
      ctx,
      cx,
      cy,
      r,
      Array.from({ length: 33 }, (_, i) => [
        side * 0.48 * Math.sin((i / 16) * Math.PI),
        -0.92 + (1.84 * i) / 32,
      ]),
    );
    ctx.stroke();
  }
  ctx.lineWidth = r * 0.09;
  for (const y of [-0.62, -0.3, 0.3, 0.62]) {
    path(ctx, cx, cy, r, [
      [-0.36, y],
      [0.36, y],
    ]);
    ctx.stroke();
  }
}

/** A cargo hook under a ring. */
function hook(ctx: Ctx, cx: number, cy: number, r: number) {
  ctx.lineWidth = r * 0.16;
  ctx.beginPath();
  ctx.arc(cx, cy - r * 0.68, r * 0.2, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = r * 0.2;
  path(ctx, cx, cy, r, [
    [0, -0.46],
    [0, 0],
    ...Array.from({ length: 21 }, (_, i) => {
      const turn = (-0.5 + (i / 20) * 1.4) * Math.PI;
      return [0.46 * Math.cos(turn), 0.44 + 0.44 * Math.sin(turn)] as const;
    }),
  ]);
  ctx.stroke();
  path(ctx, cx, cy, r, [
    [-0.62, 0.62],
    [-0.2, 0.5],
    [-0.42, 0.14],
  ]);
  ctx.closePath();
  ctx.fill();
}

/** One leaf, its midrib and four veins. */
function leaf(ctx: Ctx, cx: number, cy: number, r: number) {
  const half: Points = [
    [0.42, -0.5],
    [0.58, 0.02],
    [0.4, 0.48],
    [0.08, 0.72],
    [0.08, 0.95],
  ];
  path(ctx, cx, cy, r, [
    [0, -0.95],
    ...half,
    ...[...half].reverse().map(([x, y]) => [-x, y] as const),
  ]);
  ctx.closePath();
  ctx.fill();
  cut(ctx, () => {
    ctx.lineWidth = r * 0.07;
    const lines: Points[] = [
      [
        [0, -0.7],
        [0, 0.7],
      ],
    ];
    for (const y of [-0.12, 0.24])
      for (const side of [-0.4, 0.4])
        lines.push([
          [0, y + 0.2],
          [side, y - 0.12],
        ]);
    for (const points of lines) {
      path(ctx, cx, cy, r, points);
      ctx.stroke();
    }
  });
}

/** A crescent round a small dark sun. */
function crescent(ctx: Ctx, cx: number, cy: number, r: number) {
  const disc = (x: number, y: number, radius: number) => {
    ctx.beginPath();
    ctx.arc(cx + x * r, cy + y * r, radius * r, 0, Math.PI * 2);
    ctx.fill();
  };
  disc(0, 0, 0.92);
  cut(ctx, () => disc(0.24, -0.1, 0.72));
  disc(0.26, -0.1, 0.3);
}

/** A sun with eight rays, long and short by turns. */
function sun(ctx: Ctx, cx: number, cy: number, r: number) {
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.456, 0, Math.PI * 2);
  ctx.fill();
  for (let i = 0; i < 8; i++) {
    const turn = (i / 4 - 0.5) * Math.PI;
    const at = (angle: number, far: number) =>
      [far * Math.cos(angle), far * Math.sin(angle)] as const;
    path(ctx, cx, cy, r, [
      at(turn - 0.3, 0.595),
      at(turn, i % 2 ? 0.856 : 1.042),
      at(turn + 0.3, 0.595),
    ]);
    ctx.closePath();
    ctx.fill();
  }
}

/** Draw an emblem mask centred in the canvas. */
export function drawEmblemMask(
  ctx: Ctx,
  w: number,
  h: number,
  emblem: EmblemId,
) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = "#fff";
  ctx.strokeStyle = "#fff";
  const r = Math.min(w, h) * 0.42;
  const draw = {
    planet,
    skull,
    crystal,
    gear,
    lamp,
    eclipse,
    shield,
    helix,
    hook,
    leaf,
    crescent,
    sun,
    none: () => undefined,
  }[emblem];
  draw(ctx, w / 2, h / 2, r);
}
