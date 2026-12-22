import type { Scene } from "@babylonjs/core/scene";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import {
  signCharacters,
  signFontMetrics,
  type SignFont,
} from "@sidereal/content/station-sign-text";

/**
 * One texture holds every letter and mark on every station sign. It is white
 * with the shape in the alpha channel; the colour comes from the vertices.
 */
type Paint = CanvasRenderingContext2D;
export type UvRect = readonly [u0: number, v0: number, u1: number, v1: number];
export interface SignGlyph {
  uv: UvRect;
  /** In ems: cell box relative to the pen position and the baseline. */
  x: number;
  y: number;
  w: number;
  h: number;
  advance: number;
}
export type SignMark =
  | "solid"
  | "round"
  | "arrow"
  | "slashes"
  | "stripe"
  | "shield"
  | "lift"
  | "stair"
  | "no-entry"
  | "up"
  | "glow";
export interface SignAtlas {
  glyph(font: SignFont, char: string): SignGlyph | undefined;
  mark(name: SignMark): UvRect;
  cap(font: SignFont): number;
}

const SIZE = 2048;
const EM: Record<SignFont, number> = { label: 150, body: 84 };
const FONT: Record<SignFont, (px: number) => string> = {
  label: (px) => `700 ${px}px Rajdhani, "Arial Narrow", sans-serif`,
  body: (px) => `400 ${px}px "Fira Sans", "Segoe UI", sans-serif`,
};
const PAD = 6;
const MARK = 160;

/** Marks are drawn in a 100 x 100 box, y down. */
const marks: Record<SignMark, (c: Paint) => void> = {
  solid: (c) => c.fillRect(-10, -10, 120, 120),
  round: (c) => {
    c.beginPath();
    c.roundRect(0, 0, 100, 100, 16);
    c.fill();
  },
  // A bold wayfinding arrow, pointing up.
  arrow: (c) => {
    polygon(
      c,
      50,
      2,
      95,
      47,
      95,
      71,
      60,
      36,
      60,
      98,
      40,
      98,
      40,
      36,
      5,
      71,
      5,
      47,
    );
  },
  slashes: (c) => {
    for (const x of [0, 34, 68])
      polygon(c, x + 14, 0, x + 32, 0, x + 18, 100, x, 100);
  },
  stripe: (c) => {
    polygon(c, 0, 100, 50, 0, 100, 0, 50, 100);
  },
  shield: (c) => {
    c.lineWidth = 8;
    c.lineJoin = "miter";
    c.strokeStyle = "#fff";
    c.beginPath();
    c.moveTo(50, 5);
    c.lineTo(91, 19);
    c.lineTo(91, 52);
    c.quadraticCurveTo(88, 80, 50, 96);
    c.quadraticCurveTo(12, 80, 9, 52);
    c.lineTo(9, 19);
    c.closePath();
    c.stroke();
    c.lineWidth = 11;
    c.beginPath();
    c.moveTo(29, 49);
    c.lineTo(45, 65);
    c.lineTo(73, 34);
    c.stroke();
  },
  lift: (c) => {
    c.lineWidth = 8;
    c.strokeStyle = "#fff";
    c.strokeRect(6, 6, 88, 88);
    polygon(c, 50, 18, 74, 43, 26, 43);
    polygon(c, 50, 82, 74, 57, 26, 57);
  },
  stair: (c) => {
    polygon(
      c,
      4,
      96,
      4,
      76,
      27,
      76,
      27,
      54,
      50,
      54,
      50,
      32,
      73,
      32,
      73,
      10,
      96,
      10,
      96,
      96,
    );
  },
  "no-entry": (c) => {
    c.beginPath();
    c.arc(50, 50, 48, 0, Math.PI * 2);
    c.rect(20, 40, 60, 20);
    c.fill("evenodd");
  },
  up: (c) => polygon(c, 50, 12, 94, 84, 6, 84),
  glow: (c) => {
    const g = c.createLinearGradient(0, 0, 0, 100);
    for (let i = 0; i <= 10; i++) {
      const t = Math.abs(i / 5 - 1);
      g.addColorStop(
        i / 10,
        `rgba(255,255,255,${((1 - t * t) ** 2).toFixed(3)})`,
      );
    }
    c.fillStyle = g;
    c.fillRect(-10, 0, 120, 100);
  },
};
function polygon(c: Paint, ...p: number[]) {
  c.beginPath();
  for (let i = 0; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]);
  c.closePath();
  c.fill();
}

/** Draws the atlas. Call it after the two fonts have loaded. */
export function drawSignAtlas(c: Paint): SignAtlas {
  c.clearRect(0, 0, SIZE, SIZE);
  c.fillStyle = "#fff";
  c.textBaseline = "alphabetic";
  c.textAlign = "left";
  let x = PAD,
    y = PAD,
    row = 0;
  const cell = (w: number, h: number) => {
    if (x + w + PAD > SIZE) {
      x = PAD;
      y += row + PAD;
      row = 0;
    }
    if (y + h + PAD > SIZE) throw new Error("The sign atlas is full");
    const at = { x, y };
    x += w + PAD;
    row = Math.max(row, h);
    return at;
  };
  // The canvas is flipped on upload, so v runs up from the bottom edge.
  const uv = (px: number, py: number, w: number, h: number): UvRect => [
    px / SIZE,
    1 - (py + h) / SIZE,
    (px + w) / SIZE,
    1 - py / SIZE,
  ];
  const found = new Map<string, UvRect>();
  for (const [name, draw] of Object.entries(marks)) {
    const at = cell(MARK, MARK);
    c.save();
    c.beginPath();
    c.rect(at.x, at.y, MARK, MARK);
    c.clip();
    c.translate(at.x, at.y);
    c.scale(MARK / 100, MARK / 100);
    draw(c);
    c.restore();
    c.fillStyle = "#fff";
    // Stay off the cell edge where the mark itself fills it.
    const inset = ["solid", "stripe", "glow"].includes(name) ? 3 : 0;
    found.set(
      name,
      uv(at.x + inset, at.y + inset, MARK - 2 * inset, MARK - 2 * inset),
    );
  }
  const glyphs = new Map<string, SignGlyph>();
  for (const font of ["label", "body"] as const) {
    const em = EM[font];
    c.font = FONT[font](em);
    const up = Math.ceil(em * 0.86),
      down = Math.ceil(em * 0.26),
      side = Math.ceil(em * 0.04);
    const advance = signFontMetrics[font].advance as Record<string, number>;
    for (const char of signCharacters(font)) {
      if (char === " ") continue;
      const w = Math.ceil(advance[char] * em) + side * 2,
        h = up + down;
      const at = cell(w, h);
      c.fillText(char, at.x + side, at.y + up);
      glyphs.set(font + char, {
        uv: uv(at.x, at.y, w, h),
        x: -side / em,
        y: -down / em,
        w: w / em,
        h: h / em,
        advance: advance[char],
      });
    }
  }
  return {
    glyph: (font, char) => glyphs.get(font + char),
    mark: (name) => found.get(name)!,
    cap: (font) => signFontMetrics[font].cap,
  };
}

export function createSignAtlas(scene: Scene) {
  const texture = new DynamicTexture(
    "station-sign-atlas",
    { width: SIZE, height: SIZE },
    scene,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  texture.hasAlpha = true;
  texture.anisotropicFilteringLevel = 16;
  texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
  const atlas = drawSignAtlas(texture.getContext() as unknown as Paint);
  texture.update();
  return { texture, atlas };
}

/** Wear for floor paint: mostly whole, with scuffs. Tiles every few metres. */
export function createWearTexture(scene: Scene) {
  const size = 512;
  const texture = new DynamicTexture(
    "station-floor-wear",
    { width: size, height: size },
    scene,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  const c = texture.getContext() as unknown as Paint;
  c.clearRect(0, 0, size, size);
  c.fillStyle = "rgba(255,255,255,0.95)";
  c.fillRect(0, 0, size, size);
  c.globalCompositeOperation = "destination-out";
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const wrap = (draw: () => void) => {
    for (const dx of [-size, 0, size])
      for (const dy of [-size, 0, size]) {
        c.save();
        c.translate(dx, dy);
        draw();
        c.restore();
      }
  };
  for (let i = 0; i < 46; i++) {
    const [x, y, a, l] = [
      random() * size,
      random() * size,
      random() * Math.PI,
      14 + random() * 60,
    ];
    const w = 1 + random() * 2.4,
      alpha = 0.18 + random() * 0.4;
    wrap(() => {
      c.strokeStyle = `rgba(0,0,0,${alpha})`;
      c.lineWidth = w;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      c.stroke();
    });
  }
  for (let i = 0; i < 240; i++) {
    const [x, y, r] = [
      random() * size,
      random() * size,
      0.8 + random() ** 3 * 5,
    ];
    const alpha = 0.2 + random() * 0.45;
    wrap(() => {
      c.fillStyle = `rgba(0,0,0,${alpha})`;
      c.beginPath();
      c.ellipse(x, y, r, r * 0.6, x, 0, Math.PI * 2);
      c.fill();
    });
  }
  c.globalCompositeOperation = "source-over";
  texture.hasAlpha = true;
  texture.update();
  return texture;
}
