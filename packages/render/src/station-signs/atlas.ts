import { MEDICAL_MARK } from "@sidereal/content/station-medical-mark";
import type { Scene } from "@babylonjs/core/scene";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import {
  neonPictures,
  pictureStrokes,
} from "@sidereal/content/station-neon-strokes";
import {
  drawFactionEmblem,
  FACTION_MARKS,
  type FactionMark,
} from "./faction-marks";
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
  | "badge"
  | "medical"
  | "glow"
  | "chevron"
  | "run"
  | "warn"
  | "cycle"
  | "hourglass"
  | "tick"
  | `icon-${string}`
  | FactionMark;
/** "stencil" is the label font with bridges cut in it, for codes in paint. */
export type SignFace = SignFont | "stencil";
export interface SignAtlas {
  icon(name: string): UvRect;
  glyph(font: SignFace, char: string): SignGlyph | undefined;
  mark(name: SignMark): UvRect;
  cap(font: SignFace): number;
}

const SIZE = 2048;
/** For a small picture: only these stencil letters and marks, nothing else. */
export interface SignAtlasPart {
  letters: string;
  marks: readonly SignMark[];
}
const LABEL = (px: number) =>
  `700 ${px}px Rajdhani, "Arial Narrow", sans-serif`;
const EM = { label: 148, stencil: 196 } as const;
const STENCIL = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-";
/** Letters with a closed middle: a stencil needs a bridge to hold it. */
const BRIDGED = new Set("ABDOPQR046890");
const metricsOf = (font: SignFace) =>
  signFontMetrics[font === "stencil" ? "label" : font];
const PAD = 6;
const SHAPE = 144,
  FLAT = 24,
  ICON = 112;

/** Marks are drawn in a 100 x 100 box, y down. */
const marks: Record<
  Exclude<SignMark, FactionMark | `icon-${string}`>,
  (c: Paint) => void
> = {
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
  medical: (c) => {
    for (const shape of MEDICAL_MARK)
      polygon(c, ...shape.flatMap(([x, y]) => [50 + 50 * x, 50 - 50 * y]));
  },
  up: (c) => polygon(c, 50, 12, 94, 84, 6, 84),
  // The station's own badge: a keystone with a star of light in it.
  badge: (c) => {
    c.lineWidth = 7;
    c.lineJoin = "round";
    c.strokeStyle = "#fff";
    c.beginPath();
    c.moveTo(6, 10);
    c.lineTo(94, 10);
    c.lineTo(72, 92);
    c.lineTo(28, 92);
    c.closePath();
    c.stroke();
    polygon(c, 50, 22, 57, 43, 77, 50, 57, 57, 50, 82, 43, 57, 23, 50, 43, 43);
  },
  // One of a row of them; they light up one after the other.
  chevron: (c) => polygon(c, 50, 14, 98, 58, 98, 90, 50, 46, 2, 90, 2, 58),
  // Somebody runs out through a door.
  run: (c) => {
    c.lineWidth = 9;
    c.lineCap = c.lineJoin = "round";
    c.strokeStyle = "#fff";
    c.beginPath();
    c.arc(47, 14, 9, 0, Math.PI * 2);
    c.fill();
    const line = (...p: number[]) => {
      c.beginPath();
      for (let i = 0; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]);
      c.stroke();
    };
    c.lineWidth = 14;
    line(41, 33, 35, 57);
    c.lineWidth = 9;
    line(42, 32, 57, 45, 69, 41);
    line(40, 33, 23, 38, 17, 53);
    line(36, 58, 51, 70, 50, 93);
    line(34, 58, 28, 77, 7, 82);
    c.lineWidth = 8;
    c.lineCap = "butt";
    line(66, 4, 95, 4, 95, 97, 66, 97);
  },
  warn: (c) => {
    c.beginPath();
    c.moveTo(50, 5);
    c.lineTo(98, 93);
    c.lineTo(2, 93);
    c.closePath();
    c.rect(44, 34, 12, 30);
    c.rect(44, 71, 12, 11);
    c.fill("evenodd");
  },
  // An airlock at work: round and round.
  cycle: (c) => {
    c.lineWidth = 11;
    c.strokeStyle = "#fff";
    for (const turn of [0, Math.PI]) {
      c.save();
      c.translate(50, 50);
      c.rotate(turn);
      c.beginPath();
      c.arc(0, 0, 35, -2.7, -0.55);
      c.stroke();
      polygon(c, 42, -36, 40, -4, 13, -21);
      c.restore();
    }
  },
  hourglass: (c) => {
    polygon(c, 14, 4, 86, 4, 86, 16, 14, 16);
    polygon(c, 14, 84, 86, 84, 86, 96, 14, 96);
    polygon(c, 24, 16, 76, 16, 54, 50, 76, 84, 24, 84, 46, 50);
  },
  tick: (c) => {
    c.lineWidth = 15;
    c.strokeStyle = "#fff";
    c.beginPath();
    c.moveTo(12, 52);
    c.lineTo(39, 78);
    c.lineTo(88, 22);
    c.stroke();
  },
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

/** Some thirty letters fit in the small one. */
const atlasSize = (part?: SignAtlasPart) =>
  part && new Set(part.letters).size <= 24 ? SIZE / 2 : SIZE;

/** Is the typeface of the signs here? Ours is narrower than what stands in. */
export function signFontReady(c: Paint) {
  c.font = LABEL(EM.stencil);
  const width = c.measureText("P")?.width,
    own = signFontMetrics.label.advance.P * EM.stencil;
  return width === undefined || Math.abs(width - own) < own * 0.02;
}

/** Draws the atlas. The places in it are the same with every typeface. */
export function drawSignAtlas(
  c: Paint,
  part?: SignAtlasPart,
  SIZE = atlasSize(part),
): SignAtlas {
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
  const factions = FACTION_MARKS.map(
    (name) => [name, (c: Paint) => drawFactionEmblem(c, name)] as const,
  );
  for (const [name, draw] of [...Object.entries(marks), ...factions]) {
    if (part && !part.marks.includes(name as SignMark)) continue;
    // Flat colour needs no room.
    const MARK = name === "solid" ? FLAT : SHAPE;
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
    const inset = name === "solid" ? 10 : /stripe|glow/.test(name) ? 3 : 0;
    found.set(
      name,
      uv(at.x + inset, at.y + inset, MARK - 2 * inset, MARK - 2 * inset),
    );
  }
  // Pictures: the same bent strokes as the neon, printed.
  for (const name of part ? [] : neonPictures) {
    // Printed, the medical mark is filled: it is one of the marks above.
    if (name === "medical") continue;
    const { width, strokes } = pictureStrokes(name)!;
    const at = cell(ICON, ICON);
    c.save();
    c.beginPath();
    c.rect(at.x, at.y, ICON, ICON);
    c.clip();
    const k = (ICON * 0.84) / 10;
    c.lineWidth = ICON * 0.085;
    c.lineCap = c.lineJoin = "round";
    c.strokeStyle = "#fff";
    c.beginPath();
    for (const points of strokes)
      points.forEach(([px, py], i) => {
        const X = at.x + ICON / 2 + (px - width / 2) * k,
          Y = at.y + ICON / 2 - (py - 4.5) * k;
        if (i) c.lineTo(X, Y);
        else c.moveTo(X, Y);
      });
    c.stroke();
    c.restore();
    found.set(`icon-${name}`, uv(at.x, at.y, ICON, ICON));
  }
  const glyphs = new Map<string, SignGlyph>();
  for (const font of part
    ? (["stencil"] as const)
    : (["label", "stencil"] as const)) {
    const em = EM[font];
    c.font = LABEL(em);
    const up = Math.ceil(em * 0.86),
      down = Math.ceil(em * 0.26),
      side = Math.ceil(em * 0.04);
    const advance = metricsOf(font).advance as Record<string, number>;
    for (const char of font === "stencil" ? STENCIL : signCharacters("label")) {
      if (char === " " || (part && !part.letters.includes(char))) continue;
      const w = Math.ceil(advance[char] * em) + side * 2,
        h = up + down;
      const at = cell(w, h);
      // A wider letter of another typeface would run into the next cell, and
      // the letter there would then show a slice of this one.
      const room = Math.ceil(advance[char] * em);
      c.fillText(char, at.x + side, at.y + up, room);
      if (font === "stencil" && BRIDGED.has(char))
        c.clearRect(at.x + w / 2 - em * 0.022, at.y, em * 0.044, h);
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
    icon: (name) => {
      const uv = found.get(`icon-${name}`);
      if (!uv) throw new Error(`No sign picture called "${name}"`);
      return uv;
    },
    cap: (font) => metricsOf(font).cap,
  };
}

/** Release Babylon's CPU recovery copy; the deterministic atlas and wear textures repaint on restore. */
function dropRecoveryCopy(texture: Texture) {
  const internal = texture.getInternalTexture() as
    | (ReturnType<Texture["getInternalTexture"]> & {
        _bufferView?: ArrayBufferView | null;
        _bufferViewArray?: (ArrayBufferView | null)[] | null;
      })
    | null;
  if (!internal) return;
  internal._bufferView = null;
  internal._bufferViewArray = null;
}

/** Paint into an ephemeral 2D canvas, read RGBA bytes, and release its backing store immediately. */
function paintToPixels<T>(
  size: number,
  draw: (paint: Paint) => T,
): { data: Uint8ClampedArray; fontReady: boolean; result: T } | undefined {
  if (typeof document === "undefined") return undefined;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  try {
    const paint = canvas.getContext("2d", {
      willReadFrequently: true,
    }) as Paint | null;
    if (!paint) return undefined;
    const result = draw(paint);
    const fontReady = signFontReady(paint);
    const { data } = paint.getImageData(0, 0, size, size);
    return { data, fontReady, result };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function fontsReadyNow(): boolean {
  if (typeof document === "undefined") return true;
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  try {
    const paint = canvas.getContext("2d") as Paint | null;
    return !paint || signFontReady(paint);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** On WebGPU, upload from CPU pixel bytes via RawTexture (writeTexture) instead of
 * DynamicTexture (copyExternalImageToTexture), avoiding a >500 ms readback stall on 2048x2048.
 * Neither the scratch canvas nor Babylon's recovery buffer is retained after upload; context
 * restore repaints deterministically on demand. */
function createPaintedTexture<T>(
  scene: Scene,
  name: string,
  size: number,
  draw: (paint: Paint) => T,
): {
  texture: Texture;
  fontReady: boolean;
  repaint(): void;
  result: T;
} {
  const engine = scene.getEngine();
  if (engine.isWebGPU) {
    const painted = paintToPixels(size, draw);
    if (painted) {
      const texture = RawTexture.CreateRGBATexture(
        painted.data,
        size,
        size,
        scene,
        true,
        true,
        Texture.TRILINEAR_SAMPLINGMODE,
      );
      texture.name = name;
      texture.hasAlpha = true;
      dropRecoveryCopy(texture);
      let disposed = false;
      const repaint = () => {
        if (disposed) return;
        const next = paintToPixels(size, draw);
        if (!next) return;
        texture.update(next.data);
        dropRecoveryCopy(texture);
      };
      const restored = engine.onContextRestoredObservable?.add(repaint);
      texture.onDisposeObservable.addOnce(() => {
        disposed = true;
        if (restored) engine.onContextRestoredObservable?.remove(restored);
      });
      return {
        texture,
        fontReady: painted.fontReady,
        repaint,
        result: painted.result,
      };
    }
  }
  const texture = new DynamicTexture(
    name,
    { width: size, height: size },
    scene,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  texture.hasAlpha = true;
  const paint = texture.getContext() as unknown as Paint;
  const result = draw(paint);
  const fontReady = signFontReady(paint);
  texture.update();
  return {
    texture,
    fontReady,
    repaint: () => {
      draw(paint);
      texture.update();
    },
    result,
  };
}

export function createSignAtlas(scene: Scene, part?: SignAtlasPart) {
  const size = atlasSize(part);
  const {
    texture,
    fontReady,
    repaint,
    result: atlas,
  } = createPaintedTexture(scene, "station-sign-atlas", size, (c) =>
    drawSignAtlas(c, part),
  );
  texture.anisotropicFilteringLevel = 16;
  texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
  // The typeface may come after the signs. Every letter keeps its place, so
  // only the picture is drawn again.
  const fonts = globalThis.document?.fonts;
  if (fonts?.addEventListener && !fontReady) {
    let disposeObserver:
      ReturnType<Texture["onDisposeObservable"]["addOnce"]> | undefined;
    const again = () => {
      if (!fontsReadyNow()) return;
      fonts.removeEventListener("loadingdone", again);
      if (disposeObserver) {
        texture.onDisposeObservable.remove(disposeObserver);
        disposeObserver = undefined;
      }
      repaint();
    };
    fonts.addEventListener("loadingdone", again);
    disposeObserver = texture.onDisposeObservable.addOnce(() => {
      disposeObserver = undefined;
      fonts.removeEventListener("loadingdone", again);
    });
  }
  return { texture, atlas };
}

/** Wear for floor paint: mostly whole, with scuffs. Tiles every few metres. */
export function createWearTexture(scene: Scene) {
  const size = 512;
  return createPaintedTexture(scene, "station-floor-wear", size, (c) => {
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
    for (let i = 0; i < 90; i++) {
      const [x, y, a, l] = [
        random() * size,
        random() * size,
        random() * Math.PI,
        14 + random() * 60,
      ];
      const w = 1 + random() * 2.4,
        alpha = 0.3 + random() * 0.45;
      wrap(() => {
        c.strokeStyle = `rgba(0,0,0,${alpha})`;
        c.lineWidth = w;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
        c.stroke();
      });
    }
    for (let i = 0; i < 420; i++) {
      const [x, y, r] = [
        random() * size,
        random() * size,
        0.8 + random() ** 3 * 5,
      ];
      const alpha = 0.3 + random() * 0.5;
      wrap(() => {
        c.fillStyle = `rgba(0,0,0,${alpha})`;
        c.beginPath();
        c.ellipse(x, y, r, r * 0.6, x, 0, Math.PI * 2);
        c.fill();
      });
    }
    c.globalCompositeOperation = "source-over";
  }).texture;
}
