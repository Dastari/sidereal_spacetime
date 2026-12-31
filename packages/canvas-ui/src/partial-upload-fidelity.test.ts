import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CanvasTexture } from "@sidereal/render/canvas-texture";
import { BandLayer } from "./band-layer";
import { drawActionTip } from "./kit/overlays/action-tip";
import type { Rect } from "./layout";
import { CanvasUI, type CanvasSurface } from "./toolkit";

/** Deterministic PRNG (Mulberry32) so randomized pixel proofs are reproducible. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseColor(color: unknown): [number, number, number, number] {
  if (typeof color !== "string") return [180, 210, 255, 255];
  if (color.startsWith("#")) {
    const hex = color.slice(1);
    if (hex.length === 3) {
      return [
        parseInt(hex[0]! + hex[0]!, 16),
        parseInt(hex[1]! + hex[1]!, 16),
        parseInt(hex[2]! + hex[2]!, 16),
        255,
      ];
    }
    if (hex.length === 6 || hex.length === 8) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
        hex.length === 8 ? parseInt(hex.slice(6, 8), 16) : 255,
      ];
    }
  }
  const m =
    /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/.exec(
      color,
    );
  if (m) {
    return [
      Math.round(Number(m[1])),
      Math.round(Number(m[2])),
      Math.round(Number(m[3])),
      m[4] !== undefined ? Math.round(Number(m[4]) * 255) : 255,
    ];
  }
  return [200, 200, 200, 255];
}

type Matrix = [number, number, number, number, number, number];
interface DrawState {
  at: Matrix;
  /** Intersected clip mask in backing pixels (1 = drawable, 0 = clipped). Undefined = full canvas. */
  clip?: Uint8Array;
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  lineJoin: CanvasLineJoin;
  lineCap: CanvasLineCap;
  miterLimit: number;
  lineDashOffset: number;
  globalAlpha: number;
  globalCompositeOperation: GlobalCompositeOperation;
  filter: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  shadowColor: string;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  letterSpacing: string;
  imageSmoothingEnabled: boolean;
  imageSmoothingQuality: ImageSmoothingQuality;
}

function createPixelCanvas(initialWidth: number, initialHeight: number) {
  let width = Math.max(1, Math.floor(initialWidth));
  let height = Math.max(1, Math.floor(initialHeight));
  let pixels = new Uint8ClampedArray(width * height * 4);
  let stack: DrawState[] = [];
  let pathRects: { x0: number; y0: number; x1: number; y1: number }[] = [];
  let pathPts: [number, number][] = [];

  const defaultState = (): DrawState => ({
    at: [1, 0, 0, 1, 0, 0],
    clip: undefined,
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    lineJoin: "miter",
    lineCap: "butt",
    miterLimit: 10,
    lineDashOffset: 0,
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    filter: "none",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    shadowColor: "rgba(0, 0, 0, 0)",
    font: "10px sans-serif",
    textAlign: "start",
    textBaseline: "alphabetic",
    letterSpacing: "0px",
    imageSmoothingEnabled: true,
    imageSmoothingQuality: "low",
  });

  let state = defaultState();

  const resize = (w: number, h: number) => {
    width = Math.max(1, Math.floor(w));
    height = Math.max(1, Math.floor(h));
    pixels = new Uint8ClampedArray(width * height * 4);
    stack = [];
    state = defaultState();
    pathRects = [];
    pathPts = [];
  };

  const pt = (x: number, y: number): [number, number] => {
    const [a, b, c, d, e, f] = state.at;
    return [a * x + c * y + e, b * x + d * y + f];
  };

  const currentBoxes = () => {
    const out = [...pathRects];
    if (pathPts.length) {
      let x0 = Infinity,
        y0 = Infinity,
        x1 = -Infinity,
        y1 = -Infinity;
      for (const [x, y] of pathPts) {
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
      }
      out.push({ x0, y0, x1, y1 });
    }
    return out;
  };

  const blendPixel = (
    px: number,
    py: number,
    r: number,
    g: number,
    b: number,
    a: number,
  ) => {
    if (px < 0 || py < 0 || px >= width || py >= height) return;
    const idx = py * width + px;
    if (state.clip && !state.clip[idx]) return;
    const sa = (a / 255) * state.globalAlpha;
    if (sa <= 0) return;
    const i = idx * 4;
    const da = pixels[i + 3]! / 255;
    if (state.globalCompositeOperation === "destination-over") {
      const outA = da + sa * (1 - da);
      if (outA <= 0) return;
      pixels[i] = Math.round((pixels[i]! * da + r * sa * (1 - da)) / outA);
      pixels[i + 1] = Math.round(
        (pixels[i + 1]! * da + g * sa * (1 - da)) / outA,
      );
      pixels[i + 2] = Math.round(
        (pixels[i + 2]! * da + b * sa * (1 - da)) / outA,
      );
      pixels[i + 3] = Math.round(outA * 255);
      return;
    }
    const outA = sa + da * (1 - sa);
    if (outA <= 0) return;
    pixels[i] = Math.round((r * sa + pixels[i]! * da * (1 - sa)) / outA);
    pixels[i + 1] = Math.round(
      (g * sa + pixels[i + 1]! * da * (1 - sa)) / outA,
    );
    pixels[i + 2] = Math.round(
      (b * sa + pixels[i + 2]! * da * (1 - sa)) / outA,
    );
    pixels[i + 3] = Math.round(outA * 255);
  };

  const paintBox = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    style: unknown,
  ) => {
    const [r, g, b, a] = parseColor(
      style && typeof style === "object" && "stops" in style
        ? (style as { stops: string[] }).stops[0]
        : style,
    );
    if (state.shadowBlur > 0 || state.shadowOffsetX || state.shadowOffsetY) {
      const [sr, sg, sb, sa] = parseColor(state.shadowColor);
      const spread = Math.ceil(state.shadowBlur * 1.2);
      const sx0 = Math.max(0, Math.floor(x0 + state.shadowOffsetX - spread));
      const sy0 = Math.max(0, Math.floor(y0 + state.shadowOffsetY - spread));
      const sx1 = Math.min(width, Math.ceil(x1 + state.shadowOffsetX + spread));
      const sy1 = Math.min(
        height,
        Math.ceil(y1 + state.shadowOffsetY + spread),
      );
      for (let py = sy0; py < sy1; py++) {
        for (let px = sx0; px < sx1; px++) {
          blendPixel(px, py, sr, sg, sb, Math.max(1, sa >> 2));
        }
      }
    }
    const ix0 = Math.max(0, Math.floor(x0));
    const iy0 = Math.max(0, Math.floor(y0));
    const ix1 = Math.min(width, Math.ceil(x1));
    const iy1 = Math.min(height, Math.ceil(y1));
    for (let py = iy0; py < iy1; py++) {
      for (let px = ix0; px < ix1; px++) {
        blendPixel(px, py, r, g, b, a);
      }
    }
  };

  const measureWidth = (text: string) => {
    const size = Number(/([\d.]+)px/.exec(state.font)?.[1] ?? 10);
    return text.length * size * 0.6;
  };

  const canvas = {
    get width() {
      return width;
    },
    set width(v: number) {
      resize(v, height);
    },
    get height() {
      return height;
    },
    set height(v: number) {
      resize(width, v);
    },
    addEventListener() {},
    removeEventListener() {},
  };

  const ctx = {
    canvas,
    get fillStyle() {
      return state.fillStyle;
    },
    set fillStyle(v) {
      state.fillStyle = v;
    },
    get strokeStyle() {
      return state.strokeStyle;
    },
    set strokeStyle(v) {
      state.strokeStyle = v;
    },
    get lineWidth() {
      return state.lineWidth;
    },
    set lineWidth(v) {
      state.lineWidth = v;
    },
    get lineJoin() {
      return state.lineJoin;
    },
    set lineJoin(v) {
      state.lineJoin = v;
    },
    get lineCap() {
      return state.lineCap;
    },
    set lineCap(v) {
      state.lineCap = v;
    },
    get miterLimit() {
      return state.miterLimit;
    },
    set miterLimit(v) {
      state.miterLimit = v;
    },
    get lineDashOffset() {
      return state.lineDashOffset;
    },
    set lineDashOffset(v) {
      state.lineDashOffset = v;
    },
    get globalAlpha() {
      return state.globalAlpha;
    },
    set globalAlpha(v) {
      state.globalAlpha = v;
    },
    get globalCompositeOperation() {
      return state.globalCompositeOperation;
    },
    set globalCompositeOperation(v) {
      state.globalCompositeOperation = v;
    },
    get filter() {
      return state.filter;
    },
    set filter(v) {
      state.filter = v;
    },
    get shadowBlur() {
      return state.shadowBlur;
    },
    set shadowBlur(v) {
      state.shadowBlur = v;
    },
    get shadowOffsetX() {
      return state.shadowOffsetX;
    },
    set shadowOffsetX(v) {
      state.shadowOffsetX = v;
    },
    get shadowOffsetY() {
      return state.shadowOffsetY;
    },
    set shadowOffsetY(v) {
      state.shadowOffsetY = v;
    },
    get shadowColor() {
      return state.shadowColor;
    },
    set shadowColor(v) {
      state.shadowColor = v;
    },
    get font() {
      return state.font;
    },
    set font(v) {
      state.font = v;
    },
    get textAlign() {
      return state.textAlign;
    },
    set textAlign(v) {
      state.textAlign = v;
    },
    get textBaseline() {
      return state.textBaseline;
    },
    set textBaseline(v) {
      state.textBaseline = v;
    },
    get letterSpacing() {
      return state.letterSpacing;
    },
    set letterSpacing(v) {
      state.letterSpacing = v;
    },
    get imageSmoothingEnabled() {
      return state.imageSmoothingEnabled;
    },
    set imageSmoothingEnabled(v) {
      state.imageSmoothingEnabled = v;
    },
    get imageSmoothingQuality() {
      return state.imageSmoothingQuality;
    },
    set imageSmoothingQuality(v) {
      state.imageSmoothingQuality = v;
    },
    getContextAttributes() {
      return { willReadFrequently: false };
    },
    save() {
      stack.push({
        ...state,
        at: [...state.at] as Matrix,
        clip: state.clip ? new Uint8Array(state.clip) : undefined,
      });
    },
    restore() {
      const prev = stack.pop();
      if (prev) state = prev;
    },
    setTransform(a: number, b: number, c: number, d: number, e = 0, f = 0) {
      state.at = [a, b, c, d, e, f];
    },
    resetTransform() {
      state.at = [1, 0, 0, 1, 0, 0];
    },
    translate(x: number, y: number) {
      const [a, b, c, d, e, f] = state.at;
      state.at = [a, b, c, d, a * x + c * y + e, b * x + d * y + f];
    },
    scale(sx: number, sy: number) {
      const [a, b, c, d, e, f] = state.at;
      state.at = [a * sx, b * sx, c * sy, d * sy, e, f];
    },
    rotate(angle: number) {
      const cos = Math.cos(angle),
        sin = Math.sin(angle);
      const [a, b, c, d, e, f] = state.at;
      state.at = [
        a * cos + c * sin,
        b * cos + d * sin,
        -a * sin + c * cos,
        -b * sin + d * cos,
        e,
        f,
      ];
    },
    transform(
      a2: number,
      b2: number,
      c2: number,
      d2: number,
      e2: number,
      f2: number,
    ) {
      const [a, b, c, d, e, f] = state.at;
      state.at = [
        a * a2 + c * b2,
        b * a2 + d * b2,
        a * c2 + c * d2,
        b * c2 + d * d2,
        a * e2 + c * f2 + e,
        b * e2 + d * f2 + f,
      ];
    },
    getTransform() {
      const [a, b, c, d, e, f] = state.at;
      return { a, b, c, d, e, f };
    },
    setLineDash() {},
    createLinearGradient() {
      const stops: string[] = [];
      return {
        stops,
        addColorStop(_offset: number, color: string) {
          stops.push(color);
        },
      };
    },
    createRadialGradient() {
      const stops: string[] = [];
      return {
        stops,
        addColorStop(_offset: number, color: string) {
          stops.push(color);
        },
      };
    },
    measureText(text: string) {
      return { width: measureWidth(text) };
    },
    beginPath() {
      pathRects = [];
      pathPts = [];
    },
    closePath() {},
    moveTo(x: number, y: number) {
      pathPts.push(pt(x, y));
    },
    lineTo(x: number, y: number) {
      pathPts.push(pt(x, y));
    },
    rect(x: number, y: number, w: number, h: number) {
      const [x0, y0] = pt(x, y);
      const [x1, y1] = pt(x + w, y + h);
      pathRects.push({
        x0: Math.min(x0, x1),
        y0: Math.min(y0, y1),
        x1: Math.max(x0, x1),
        y1: Math.max(y0, y1),
      });
    },
    roundRect(x: number, y: number, w: number, h: number) {
      const [x0, y0] = pt(x, y);
      const [x1, y1] = pt(x + w, y + h);
      pathRects.push({
        x0: Math.min(x0, x1),
        y0: Math.min(y0, y1),
        x1: Math.max(x0, x1),
        y1: Math.max(y0, y1),
      });
    },
    arc(x: number, y: number, r: number) {
      const [x0, y0] = pt(x - r, y - r);
      const [x1, y1] = pt(x + r, y + r);
      pathRects.push({
        x0: Math.min(x0, x1),
        y0: Math.min(y0, y1),
        x1: Math.max(x0, x1),
        y1: Math.max(y0, y1),
      });
    },
    ellipse(x: number, y: number, rx: number, ry: number) {
      const [x0, y0] = pt(x - rx, y - ry);
      const [x1, y1] = pt(x + rx, y + ry);
      pathRects.push({
        x0: Math.min(x0, x1),
        y0: Math.min(y0, y1),
        x1: Math.max(x0, x1),
        y1: Math.max(y0, y1),
      });
    },
    quadraticCurveTo(_cx: number, _cy: number, x: number, y: number) {
      pathPts.push(pt(x, y));
    },
    bezierCurveTo(
      _c1x: number,
      _c1y: number,
      _c2x: number,
      _c2y: number,
      x: number,
      y: number,
    ) {
      pathPts.push(pt(x, y));
    },
    clip() {
      const mask = new Uint8Array(width * height);
      for (const r of currentBoxes()) {
        const x0 = Math.max(0, Math.floor(r.x0));
        const y0 = Math.max(0, Math.floor(r.y0));
        const x1 = Math.min(width, Math.ceil(r.x1));
        const y1 = Math.min(height, Math.ceil(r.y1));
        for (let py = y0; py < y1; py++) {
          mask.fill(1, py * width + x0, py * width + x1);
        }
      }
      if (state.clip) {
        for (let i = 0; i < mask.length; i++) mask[i] &= state.clip[i]!;
      }
      state.clip = mask;
    },
    clearRect(x: number, y: number, w: number, h: number) {
      const [x0, y0] = pt(x, y);
      const [x1, y1] = pt(x + w, y + h);
      const ix0 = Math.max(0, Math.floor(Math.min(x0, x1)));
      const iy0 = Math.max(0, Math.floor(Math.min(y0, y1)));
      const ix1 = Math.min(width, Math.floor(Math.max(x0, x1)));
      const iy1 = Math.min(height, Math.floor(Math.max(y0, y1)));
      for (let py = iy0; py < iy1; py++) {
        for (let px = ix0; px < ix1; px++) {
          const idx = py * width + px;
          if (state.clip && !state.clip[idx]) continue;
          const i = idx * 4;
          pixels[i] = 0;
          pixels[i + 1] = 0;
          pixels[i + 2] = 0;
          pixels[i + 3] = 0;
        }
      }
    },
    fillRect(x: number, y: number, w: number, h: number) {
      const [x0, y0] = pt(x, y);
      const [x1, y1] = pt(x + w, y + h);
      paintBox(
        Math.min(x0, x1),
        Math.min(y0, y1),
        Math.max(x0, x1),
        Math.max(y0, y1),
        state.fillStyle,
      );
    },
    strokeRect(x: number, y: number, w: number, h: number) {
      const pad = state.lineWidth * 0.5;
      const [x0, y0] = pt(x - pad, y - pad);
      const [x1, y1] = pt(x + w + pad, y + h + pad);
      paintBox(
        Math.min(x0, x1),
        Math.min(y0, y1),
        Math.max(x0, x1),
        Math.max(y0, y1),
        state.strokeStyle,
      );
    },
    fill() {
      for (const r of currentBoxes()) {
        paintBox(r.x0, r.y0, r.x1, r.y1, state.fillStyle);
      }
    },
    stroke() {
      const zoom = Math.max(
        Math.hypot(state.at[0], state.at[1]),
        Math.hypot(state.at[2], state.at[3]),
      );
      const pad = state.lineWidth * zoom * 0.5;
      for (const r of currentBoxes()) {
        paintBox(
          r.x0 - pad,
          r.y0 - pad,
          r.x1 + pad,
          r.y1 + pad,
          state.strokeStyle,
        );
      }
    },
    fillText(text: string, x: number, y: number) {
      const size = Number(/([\d.]+)px/.exec(state.font)?.[1] ?? 10);
      const w = measureWidth(text);
      const align = state.textAlign;
      const dx =
        align === "center"
          ? -w / 2
          : align === "right" || align === "end"
            ? -w
            : 0;
      const dy =
        state.textBaseline === "top"
          ? 0
          : state.textBaseline === "middle"
            ? -size / 2
            : -size;
      const [r, g, b, a] = parseColor(state.fillStyle);
      const step = text.length ? w / text.length : 0;
      for (let k = 0; k < text.length; k++) {
        const code = text.charCodeAt(k);
        const cx = x + dx + k * step;
        const [x0, y0] = pt(cx, y + dy);
        const [x1, y1] = pt(cx + step, y + dy + size);
        const cr = (r + code * 17) & 255;
        const cg = (g + code * 31) & 255;
        const cb = (b + code * 47) & 255;
        paintBox(
          Math.min(x0, x1),
          Math.min(y0, y1),
          Math.max(x0, x1),
          Math.max(y0, y1),
          `rgba(${cr},${cg},${cb},${a / 255})`,
        );
      }
    },
    strokeText(text: string, x: number, y: number) {
      ctx.fillText(text, x, y);
    },
    drawImage() {},
    getImageData(x: number, y: number, w: number, h: number) {
      const out = new Uint8ClampedArray(w * h * 4);
      for (let row = 0; row < h; row++) {
        const sy = y + row;
        if (sy < 0 || sy >= height) continue;
        for (let col = 0; col < w; col++) {
          const sx = x + col;
          if (sx < 0 || sx >= width) continue;
          const si = (sy * width + sx) * 4;
          const di = (row * w + col) * 4;
          out[di] = pixels[si]!;
          out[di + 1] = pixels[si + 1]!;
          out[di + 2] = pixels[si + 2]!;
          out[di + 3] = pixels[si + 3]!;
        }
      }
      return { data: out, width: w, height: h };
    },
  };

  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    get pixels() {
      return pixels;
    },
    get width() {
      return width;
    },
    get height() {
      return height;
    },
    resize,
  };
}

/**
 * Simulated GPU texture (stored bottom-up, matching Babylon's DynamicTexture)
 * wired through the real CanvasTexture.send() for both WebGPU and WebGL2 paths.
 */
function createSimulatedSurface(
  backend: "webgpu" | "webgl2",
  w: number,
  h: number,
) {
  const backing = createPixelCanvas(w, h);
  const ctx = backing.ctx;
  let texW = w,
    texH = h;
  let gpuPixels = new Uint8ClampedArray(w * h * 4); // bottom-up storage
  let internalTexture: {
    width: number;
    height: number;
    isReady: boolean;
    generateMipMaps: boolean;
    invertY?: boolean;
    _premulAlpha?: boolean;
    _dynamicTextureSource?: unknown;
    _hardwareTexture: {
      underlyingResource: { format: string; width: number; height: number };
    };
  } = {
    width: w,
    height: h,
    isReady: false,
    generateMipMaps: false,
    _hardwareTexture: {
      underlyingResource: { format: "rgba8unorm", width: w, height: h },
    },
  };
  let unpackFlipY = false;
  let unpackSkipPixels = 0;
  let unpackSkipRows = 0;
  let scissor: { x: number; y: number; w: number; h: number } | undefined;

  const engine = {
    isWebGPU: backend === "webgpu",
    getRenderWidth: () => texW,
    getRenderHeight: () => texH,
    enableScissor(x: number, y: number, sw: number, sh: number) {
      if (
        x < 0 ||
        y < 0 ||
        sw <= 0 ||
        sh <= 0 ||
        x + sw > texW ||
        y + sh > texH
      ) {
        throw new Error(
          `Scissor out of bounds: (${x},${y},${sw},${sh}) in ${texW}x${texH}`,
        );
      }
      scissor = { x, y, w: sw, h: sh };
    },
    disableScissor() {
      scissor = undefined;
    },
    _bindTextureDirectly: () => true,
    _unpackFlipY: (v: boolean) => {
      unpackFlipY = v;
    },
    _gl: {
      TEXTURE_2D: 0x0de1,
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      UNPACK_SKIP_PIXELS: 0x0cf4,
      UNPACK_SKIP_ROWS: 0x0cf3,
      pixelStorei(pname: number, val: number) {
        if (pname === 0x0cf4) unpackSkipPixels = val;
        if (pname === 0x0cf3) unpackSkipRows = val;
      },
      texImage2D(
        _t: number,
        _l: number,
        _if: number,
        tw: number,
        th: number,
        _b: number,
        _f: number,
        _ty: number,
        data: unknown,
      ) {
        texW = tw;
        texH = th;
        gpuPixels = new Uint8ClampedArray(tw * th * 4);
        if (data === null) return;
      },
      texSubImage2D(
        _t: number,
        _l: number,
        dx: number,
        dy: number,
        sw: number,
        sh: number,
        _f: number,
        _ty: number,
        src: unknown,
      ) {
        if (src instanceof Uint8ClampedArray) {
          for (let row = 0; row < sh; row++) {
            const dstRow = dy + row;
            for (let col = 0; col < sw; col++) {
              const si = (row * sw + col) * 4;
              const di = (dstRow * texW + (dx + col)) * 4;
              gpuPixels[di] = src[si]!;
              gpuPixels[di + 1] = src[si + 1]!;
              gpuPixels[di + 2] = src[si + 2]!;
              gpuPixels[di + 3] = src[si + 3]!;
            }
          }
          return;
        }
        // Source is canvas; WebGL2 with UNPACK_FLIP_Y_WEBGL=true flips canvas then skips unpackSkipRows from bottom.
        for (let row = 0; row < sh; row++) {
          const dstRow = dy + row;
          const srcCanvasY = unpackFlipY
            ? backing.height - 1 - (unpackSkipRows + row)
            : unpackSkipRows + row;
          for (let col = 0; col < sw; col++) {
            const srcCanvasX = unpackSkipPixels + col;
            const si = (srcCanvasY * backing.width + srcCanvasX) * 4;
            const di = (dstRow * texW + (dx + col)) * 4;
            gpuPixels[di] = backing.pixels[si]!;
            gpuPixels[di + 1] = backing.pixels[si + 1]!;
            gpuPixels[di + 2] = backing.pixels[si + 2]!;
            gpuPixels[di + 3] = backing.pixels[si + 3]!;
          }
        }
      },
    },
    _device: {
      queue: {
        writeTexture(
          target: { origin: { x: number; y: number } },
          data: Uint8ClampedArray,
          layout: { bytesPerRow: number },
          size: { width: number; height: number },
        ) {
          const { x: dx, y: dy } = target.origin;
          for (let row = 0; row < size.height; row++) {
            const dstRow = dy + row;
            for (let col = 0; col < size.width; col++) {
              const si = row * layout.bytesPerRow + col * 4;
              const di = (dstRow * texW + (dx + col)) * 4;
              gpuPixels[di] = data[si]!;
              gpuPixels[di + 1] = data[si + 1]!;
              gpuPixels[di + 2] = data[si + 2]!;
              gpuPixels[di + 3] = data[si + 3]!;
            }
          }
        },
        copyExternalImageToTexture(
          source: { origin?: { x: number; y: number }; flipY?: boolean },
          target: { origin?: { x: number; y: number } },
          size: { width: number; height: number },
        ) {
          const sx = source.origin?.x ?? 0;
          const sy = source.origin?.y ?? 0;
          const dx = target.origin?.x ?? 0;
          const dy = target.origin?.y ?? 0;
          const flipY = !!source.flipY;
          for (let row = 0; row < size.height; row++) {
            const srcRow = flipY ? sy + size.height - 1 - row : sy + row;
            const dstRow = dy + row;
            for (let col = 0; col < size.width; col++) {
              const si = (srcRow * backing.width + (sx + col)) * 4;
              const di = (dstRow * texW + (dx + col)) * 4;
              gpuPixels[di] = backing.pixels[si]!;
              gpuPixels[di + 1] = backing.pixels[si + 1]!;
              gpuPixels[di + 2] = backing.pixels[si + 2]!;
              gpuPixels[di + 3] = backing.pixels[si + 3]!;
            }
          }
        },
      },
    },
  };

  const texture = Object.assign(Object.create(CanvasTexture.prototype), {
    hasAlpha: true,
    getInternalTexture: () => internalTexture,
    getContext: () => ctx,
    getSize: () => ({ width: texW, height: texH }),
    _getEngine: () => engine,
    scaleTo(nw: number, nh: number) {
      backing.resize(nw, nh);
      texW = nw;
      texH = nh;
      gpuPixels = new Uint8ClampedArray(nw * nh * 4);
      internalTexture = {
        width: nw,
        height: nh,
        isReady: false,
        generateMipMaps: false,
        _hardwareTexture: {
          underlyingResource: { format: "rgba8unorm", width: nw, height: nh },
        },
      };
    },
    update(invertY = true) {
      texW = backing.width;
      texH = backing.height;
      gpuPixels = new Uint8ClampedArray(texW * texH * 4);
      for (let y = 0; y < texH; y++) {
        const dstY = invertY ? texH - 1 - y : y;
        gpuPixels.set(
          backing.pixels.subarray(y * texW * 4, (y + 1) * texW * 4),
          dstY * texW * 4,
        );
      }
      internalTexture.isReady = true;
      internalTexture.invertY = invertY;
    },
    dispose() {},
  }) as CanvasTexture & {
    scaleTo: (w: number, h: number) => void;
    getSize: () => { width: number; height: number };
  };

  const layer = {
    isEnabled: true,
    bands: undefined as readonly Rect[] | undefined,
    dispose() {},
  };

  /** Read GPU texture back top-down (matching canvas orientation). */
  const readGpuTopDown = () => {
    const out = new Uint8ClampedArray(texW * texH * 4);
    for (let y = 0; y < texH; y++) {
      const srcY = texH - 1 - y;
      out.set(
        gpuPixels.subarray(srcY * texW * 4, (srcY + 1) * texW * 4),
        y * texW * 4,
      );
    }
    return out;
  };

  /** Composite GPU texture through BandLayer's scissor logic onto a clean framebuffer. */
  const readBandComposited = () => {
    const topDown = readGpuTopDown();
    if (!layer.bands) return topDown;
    const out = new Uint8ClampedArray(texW * texH * 4);
    const seen = new Uint8Array(texW * texH);
    const across = engine.getRenderWidth() / texW;
    const down = engine.getRenderHeight() / texH;
    for (const { x, y, w: bw, h: bh } of layer.bands) {
      const left = Math.floor(x * across);
      const foot = Math.floor((texH - y - bh) * down);
      const sw = Math.ceil((x + bw) * across) - left;
      const sh = Math.ceil((texH - y) * down) - foot;
      engine.enableScissor(left, foot, sw, sh);
      const sc = scissor!;
      // Convert bottom-up scissor (foot) back to top-down pixel rows
      const top = texH - sc.y - sc.h;
      for (let py = top; py < top + sc.h; py++) {
        for (let px = sc.x; px < sc.x + sc.w; px++) {
          const idx = py * texW + px;
          // Bands must never draw the same pixel twice!
          if (seen[idx]) {
            throw new Error(`BandLayer drew pixel (${px},${py}) twice`);
          }
          seen[idx] = 1;
          const i = idx * 4;
          out[i] = topDown[i]!;
          out[i + 1] = topDown[i + 1]!;
          out[i + 2] = topDown[i + 2]!;
          out[i + 3] = topDown[i + 3]!;
        }
      }
      engine.disableScissor();
    }
    return out;
  };

  return {
    backing,
    ctx,
    texture,
    layer,
    readGpuTopDown,
    readBandComposited,
    size: () => ({ w: texW, h: texH }),
  };
}

type Quad = [number, number, number, number];
function firstDiff(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  w: number,
): string | undefined {
  if (a.length !== b.length) return `length ${a.length} !== ${b.length}`;
  for (let i = 0; i < a.length; i += 4) {
    if (
      a[i] !== b[i] ||
      a[i + 1] !== b[i + 1] ||
      a[i + 2] !== b[i + 2] ||
      a[i + 3] !== b[i + 3]
    ) {
      const px = (i / 4) % w;
      const py = Math.floor(i / 4 / w);
      return `pixel (${px},${py}): actual=[${a[i]},${a[i + 1]},${a[i + 2]},${a[i + 3]}] expected=[${b[i]},${b[i + 1]},${b[i + 2]},${b[i + 3]}]`;
    }
  }
  return undefined;
}

let now = 1000;
let currentDpr = 1.25;

beforeEach(() => {
  now = 1000;
  currentDpr = 1.25;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("window", {
    get devicePixelRatio() {
      return currentDpr;
    },
    addEventListener() {},
    removeEventListener() {},
  });
  vi.stubGlobal("document", {
    fonts: { ready: Promise.resolve() },
    addEventListener() {},
    removeEventListener() {},
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("piece repaint that invalidates during draw (docked tip change) must never leave stale pixels on GPU", () => {
  const sim = createSimulatedSurface("webgpu", 200, 120);
  const surface = (() => ({
    texture: sim.texture,
    layer: sim.layer,
    stop() {},
  })) as unknown as CanvasSurface;
  const ui = new CanvasUI(
    {
      style: {},
      clientWidth: 160,
      clientHeight: 96,
      addEventListener() {},
      removeEventListener() {},
      setAttribute() {},
    } as unknown as HTMLCanvasElement,
    surface,
  );

  let tipX = 90,
    tipY = 18,
    docked = false;
  let rev = "0";
  ui.followByPiece = () => ({ beside: rev });
  const renderScene = (c: CanvasRenderingContext2D, allowPiece: boolean) => {
    const drawTip = () => {
      c.fillStyle = "#0a1628";
      c.fillRect(tipX, tipY, 55, 22);
      c.strokeStyle = "#38d8ff";
      c.lineWidth = 1;
      c.strokeRect(tipX, tipY, 55, 22);
      c.fillStyle = "#ffffff";
      c.font = "12px sans-serif";
      c.textBaseline = "top";
      c.fillText("Leave the helm", tipX + 4, tipY + 4);
      // Matches drawBeside in packages/canvas-ui/src/index.ts:4354:
      // when `docked` changes during piece draw, it calls ui.invalidate().
      if (allowPiece && docked) {
        docked = false;
        ui.invalidate();
      }
    };
    if (allowPiece) ui.piece("beside", drawTip);
    else drawTip();
  };
  ui.draw = () => renderScene(ui.ctx, true);

  // Frame 1: initial full paint at (90, 18)
  ui.paint();

  // Frame 2: tip moves down-left AND triggers ui.invalidate() inside drawBeside
  now += 50;
  tipX = 30;
  tipY = 44;
  docked = true;
  rev = "1";
  ui.paint();

  // Oracle full paint
  const { w, h } = sim.size();
  const oracle = createPixelCanvas(w, h);
  oracle.ctx.setTransform(
    currentDpr * ui.scale,
    0,
    0,
    currentDpr * ui.scale,
    0,
    0,
  );
  renderScene(oracle.ctx, false);

  expect(firstDiff(sim.readGpuTopDown(), oracle.pixels, w)).toBeUndefined();
  expect(firstDiff(sim.readBandComposited(), oracle.pixels, w)).toBeUndefined();
});

test("empty earlier piece before a growing/shrinking piece never corrupts ink or hit ranges", () => {
  const sim = createSimulatedSurface("webgpu", 200, 120);
  const surface = (() => ({
    texture: sim.texture,
    layer: sim.layer,
    stop() {},
  })) as unknown as CanvasSurface;
  const ui = new CanvasUI(
    {
      style: {},
      clientWidth: 160,
      clientHeight: 96,
      addEventListener() {},
      removeEventListener() {},
      setAttribute() {},
    } as unknown as HTMLCanvasElement,
    surface,
  );

  let groundVisible = false;
  let groundX = 12;
  let besideLines = 1;
  let besideX = 80;
  ui.followByPiece = () => ({
    ground: groundVisible ? `${groundX}` : "",
    beside: `${besideX}:${besideLines}`,
  });
  const drawScene = (c: CanvasRenderingContext2D, live: boolean) => {
    const drawGround = () => {
      if (!groundVisible) return;
      c.fillStyle = "#225588";
      c.fillRect(groundX, 10, 30, 14);
      if (live)
        ui.hits.push({
          id: "ground-hit",
          label: "Crate",
          rect: { x: groundX, y: 10, w: 30, h: 14 },
        } as never);
    };
    const drawBeside = () => {
      for (let i = 0; i < besideLines; i++) {
        c.fillStyle = i % 2 ? "#0a2038" : "#183858";
        c.fillRect(besideX, 20 + i * 14, 52, 12);
      }
      if (live)
        ui.hits.push({
          id: "beside-hit",
          label: "Leave the helm",
          rect: { x: besideX, y: 20, w: 52, h: besideLines * 14 },
        } as never);
    };
    if (live) {
      ui.piece("ground", drawGround);
      ui.piece("beside", drawBeside);
    } else {
      drawGround();
      drawBeside();
    }
  };
  ui.draw = () => drawScene(ui.ctx, true);

  const checkOracle = (label: string) => {
    const { w, h } = sim.size();
    const oracle = createPixelCanvas(w, h);
    oracle.ctx.setTransform(
      currentDpr * ui.scale,
      0,
      0,
      currentDpr * ui.scale,
      0,
      0,
    );
    drawScene(oracle.ctx, false);
    expect(
      firstDiff(sim.readGpuTopDown(), oracle.pixels, w),
      label,
    ).toBeUndefined();
    expect(
      firstDiff(sim.readBandComposited(), oracle.pixels, w),
      label,
    ).toBeUndefined();
  };

  ui.paint();
  checkOracle("initial");

  // Ground is empty (from===to===0), beside grows from 1 to 3 draw calls!
  now += 50;
  besideLines = 3;
  besideX = 72;
  ui.paint();
  checkOracle("beside grew while ground empty");

  // Now ground appears, then moves, then beside shrinks and disappears.
  now += 50;
  groundVisible = true;
  ui.paint();
  checkOracle("ground appeared");

  now += 50;
  groundX = 18;
  besideLines = 1;
  besideX = 95;
  ui.paint();
  checkOracle("both moved and beside shrank");

  now += 50;
  groundVisible = false;
  besideLines = 0;
  ui.paint();
  checkOracle("both disappeared");
});

test("a part between soft grounds is painted alone, and the grounds lie behind it in their old order", () => {
  const sim = createSimulatedSurface("webgpu", 200, 120);
  const ui = new CanvasUI(
    {
      style: {},
      clientWidth: 160,
      clientHeight: 96,
      addEventListener() {},
      removeEventListener() {},
      setAttribute() {},
    } as unknown as HTMLCanvasElement,
    (() => ({
      texture: sim.texture,
      layer: sim.layer,
      stop() {},
    })) as unknown as CanvasSurface,
  );
  type Ground = (draw: (c: CanvasRenderingContext2D) => void) => void;
  let long = 40,
    cover = false;
  const draw = (
    c: CanvasRenderingContext2D,
    ground: Ground,
    piece: (id: string, draw: () => void) => void,
  ) => {
    // Three colours, so that another order gives another picture.
    const shade = (color: string, ...[x, y, w, h]: Quad) =>
      ground((c) => {
        c.save();
        c.globalCompositeOperation = "destination-over";
        c.fillStyle = color;
        c.fillRect(x, y, w, h);
        c.restore();
      });
    c.fillStyle = "#ffffff";
    c.fillRect(4, 4, 90, 8);
    shade("rgba(200,40,40,0.5)", 0, 0, 160, 60);
    piece("number", () => {
      shade("rgba(40,40,200,0.5)", 20, 20, 100, 40);
      c.fillStyle = "#ffcc66";
      c.fillRect(30, 30, long, 10);
    });
    shade("rgba(40,200,40,0.5)", 10, 26, 140, 60);
    if (cover) c.fillRect(60, 28, 20, 20);
  };
  ui.draw = () =>
    draw(
      ui.ctx,
      (paint) => ui.ground(paint),
      (id, paint) => ui.piece(id, paint),
    );
  const same = (label: string) => {
    const { w, h } = sim.size(),
      { ctx, pixels } = createPixelCanvas(w, h),
      zoom = currentDpr * ui.scale;
    ctx.setTransform(zoom, 0, 0, zoom, 0, 0);
    draw(
      ctx,
      (paint) => paint(ctx),
      (_, paint) => paint(),
    );
    expect(firstDiff(sim.readGpuTopDown(), pixels, w), label).toBeUndefined();
  };
  ui.paint();
  same("whole");
  for (const next of [55, 25, 70]) {
    now += 50;
    long = next;
    ui.repaint("number", 0);
    ui.paint();
    same(`number ${next}`);
  }
  expect(ui.paintMetrics()).toMatchObject({ repaints: 1, pieces: 3 });
  // What really stands in front still has everything painted again.
  now += 50;
  cover = true;
  ui.invalidate();
  ui.paint();
  now += 50;
  long = 40;
  ui.repaint("number", 0);
  ui.paint();
  same("covered");
  expect(ui.paintMetrics()).toMatchObject({ repaints: 3, pieces: 3 });
});

test("real drawActionTip (two hints, camera motion, width changes, dpr 1.25, scales 1/1.25/1.5) matches full canvas pixel-by-pixel", () => {
  for (const scale of [1, 1.25, 1.5]) {
    currentDpr = 1.25;
    const sim = createSimulatedSurface("webgpu", 400, 250);
    const surface = (() => ({
      texture: sim.texture,
      layer: sim.layer,
      stop() {},
    })) as unknown as CanvasSurface;
    const ui = new CanvasUI(
      {
        style: {},
        clientWidth: 320,
        clientHeight: 200,
        addEventListener() {},
        removeEventListener() {},
        setAttribute() {},
      } as unknown as HTMLCanvasElement,
      surface,
    );
    ui.scale = scale;

    let anchorX = 120;
    let anchorY = 70;
    let label = "Leave the helm";
    let showSecond = false;
    let showTip = true;
    let rev = "0";
    ui.followByPiece = () => ({ beside: rev });

    const paintTip = (targetUi: CanvasUI, isLive: boolean) => {
      const draw = () => {
        if (!showTip) return;
        const bounds = { x: 0, y: 0, w: targetUi.width, h: targetUi.height };
        const leaveRect = showSecond
          ? drawActionTip(targetUi, "leave-tip", {
              id: "helm-seat",
              name: "Seat",
              brief: true,
              rows: [
                {
                  id: "leave",
                  label: "Leave the helm",
                  key: "E",
                  allowed: true,
                },
              ],
              dock: {
                x: targetUi.width - 140,
                y: targetUi.height - 34,
                w: 132,
                h: 28,
              },
              choose: () => {},
            })
          : undefined;
        drawActionTip(targetUi, "object-tip", {
          id: "helm",
          name: "Helm",
          brief: true,
          anchor: { x: anchorX, y: anchorY, w: 28, h: 22 },
          bounds,
          avoid: leaveRect ? [leaveRect] : [],
          rows: [{ id: "leave", label, key: "E", allowed: true }],
          choose: () => {},
        });
      };
      if (isLive) targetUi.piece("beside", draw);
      else draw();
    };

    ui.draw = () => paintTip(ui, true);
    ui.paint();

    // Reuse one oracle CanvasUI with full-paint invalidation so both share identical
    // placeActionTip side hysteresis (`local(ui, id).side`).
    const oracleSim = createSimulatedSurface("webgpu", 400, 250);
    const oracleUi = new CanvasUI(
      {
        style: {},
        clientWidth: 320,
        clientHeight: 200,
        addEventListener() {},
        removeEventListener() {},
        setAttribute() {},
      } as unknown as HTMLCanvasElement,
      (() => ({
        texture: oracleSim.texture,
        layer: oracleSim.layer,
        stop() {},
      })) as unknown as CanvasSurface,
    );
    oracleUi.scale = scale;
    oracleUi.draw = () => paintTip(oracleUi, false);
    oracleUi.paint();

    const steps = [
      { ax: 135, ay: 60, lbl: "Leave the helm", second: false, show: true },
      { ax: 105, ay: 82, lbl: "Open hatch", second: true, show: true },
      { ax: 90, ay: 86, lbl: "Leave the helm", second: true, show: true },
      {
        ax: 145,
        ay: 48,
        lbl: "Use airlock controls",
        second: false,
        show: true,
      },
      { ax: 145, ay: 48, lbl: "Use", second: false, show: true },
      { ax: 145, ay: 48, lbl: "Use", second: false, show: false },
      { ax: 112, ay: 74, lbl: "Leave the helm", second: false, show: true },
    ];
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i]!;
      now += 40;
      anchorX = s.ax;
      anchorY = s.ay;
      label = s.lbl;
      showSecond = s.second;
      showTip = s.show;
      rev = `${i + 1}`;
      ui.paint();
      oracleUi.invalidate();
      oracleUi.paint();

      const { w } = sim.size();
      expect(
        firstDiff(sim.readGpuTopDown(), oracleSim.backing.pixels, w),
        `scale=${scale} step=${i}: GPU texture vs full paint`,
      ).toBeUndefined();
      expect(
        firstDiff(sim.readBandComposited(), oracleSim.backing.pixels, w),
        `scale=${scale} step=${i}: BandLayer vs full paint`,
      ).toBeUndefined();
    }
    // Verify partial piece repaints were actually used in the ordinary case.
    expect(ui.paintMetrics().pieces).toBeGreaterThan(0);
  }
});

test("BandLayer clamps fractional render scaling without out-of-bounds scissors or double-blended seams, and LineLayer clears stale state when empty", () => {
  const scissors: { x: number; y: number; w: number; h: number }[] = [];
  const renderW = 2580; // 75% of 3440
  const renderH = 929; // ~75% of 1239
  const fakeEngine = {
    getRenderWidth: () => renderW,
    getRenderHeight: () => renderH,
    enableScissor(x: number, y: number, w: number, h: number) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(w).toBeGreaterThan(0);
      expect(h).toBeGreaterThan(0);
      expect(x + w).toBeLessThanOrEqual(renderW);
      expect(y + h).toBeLessThanOrEqual(renderH);
      scissors.push({ x, y, w, h });
    },
    disableScissor: vi.fn(),
  };
  const fakeLayer = Object.assign(Object.create(BandLayer.prototype), {
    over: { getEngine: () => fakeEngine },
    texture: { getSize: () => ({ width: 3440, height: 1239 }) },
    // Intentionally unsorted, touching at y=101, and reaching exact bottom/right edges
    bands: [
      { x: 0, y: 101, w: 3440, h: 99 },
      { x: 0, y: 0, w: 3440, h: 101 },
      { x: 0, y: 1100, w: 3440, h: 139 },
    ],
  }) as BandLayer;
  const superRender = vi
    .spyOn(Object.getPrototypeOf(BandLayer.prototype), "render")
    .mockImplementation(() => {});
  try {
    fakeLayer.render();
  } finally {
    superRender.mockRestore();
  }
  expect(scissors.length).toBe(3);
  // Verify pairwise vertical non-overlap in render pixels (no double-blended seam row).
  for (let i = 0; i < scissors.length; i++) {
    for (let j = i + 1; j < scissors.length; j++) {
      const a = scissors[i]!,
        b = scissors[j]!;
      const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      expect(overlapY).toBeLessThanOrEqual(0);
    }
  }

  // Parts that moved: each is cut out at its new place, and read from where it was painted.
  scissors.length = 0;
  const own = () => undefined,
    shifts: number[][] = [];
  const texture = Object.assign(fakeLayer.texture!, { getTextureMatrix: own });
  fakeLayer.placed = [
    { from: { x: 400, y: 100, w: 80, h: 40 }, dx: 344, dy: -100 },
    { from: { x: 3400, y: 1200, w: 80, h: 80 }, dx: 0, dy: 0 },
  ];
  const placedRender = vi
    .spyOn(Object.getPrototypeOf(BandLayer.prototype), "render")
    .mockImplementation(() => {
      const { m } = texture.getTextureMatrix() as unknown as {
        m: ArrayLike<number>;
      };
      shifts.push([m[8]! * 3440, m[9]! * 1239]);
    });
  try {
    fakeLayer.render();
  } finally {
    placedRender.mockRestore();
  }
  expect(scissors[0]).toEqual({ x: 558, y: 899, w: 60, h: 30 });
  expect(shifts[0]![0]).toBeCloseTo(-344, 3);
  expect(shifts[0]![1]).toBeCloseTo(-100, 3);
  expect(scissors).toHaveLength(2);
  expect(texture.getTextureMatrix).toBe(own);

  // LineLayer: disabling lines clears corners and guards against external re-enable.
  const sim = createSimulatedSurface("webgpu", 200, 120);
  const lineSends: number[] = [];
  let lineCount = 0;
  const linesLayer = {
    isEnabled: false,
    pen: {
      clear() {
        lineCount = 0;
      },
      stroke() {
        lineCount += 6;
      },
      fill() {
        lineCount += 3;
      },
    },
    send() {
      lineSends.push(lineCount);
      return lineCount * 44;
    },
    dispose() {},
  };
  const ui = new CanvasUI(
    {
      style: {},
      clientWidth: 160,
      clientHeight: 96,
      addEventListener() {},
      removeEventListener() {},
      setAttribute() {},
    } as unknown as HTMLCanvasElement,
    (() => ({
      texture: sim.texture,
      layer: sim.layer,
      marks: {
        texture: createSimulatedSurface("webgpu", 200, 120).texture,
        layer: { isEnabled: false, dispose() {} },
      },
      lines: linesLayer,
      stop() {},
    })) as unknown as CanvasSurface,
  );
  let lineRev = "1";
  ui.marks = {
    revision: () => "",
    draw: () => {},
    lines: {
      revision: () => lineRev,
      draw: (pen) =>
        pen.stroke(
          [
            { x: 0, y: 0 },
            { x: 10, y: 10 },
          ],
          { color: "#fff", alpha: 1 },
        ),
    },
  };
  ui.paint();
  expect(linesLayer.isEnabled).toBe(true);
  expect(lineSends).toEqual([6]);

  lineRev = "";
  ui.paint();
  expect(linesLayer.isEnabled).toBe(false);
  // Corners cleared on transition to empty!
  expect(lineSends).toEqual([6, 0]);
  // External re-enable while still empty must be turned back off on next paint.
  linesLayer.isEnabled = true;
  ui.paint();
  expect(linesLayer.isEnabled).toBe(false);
});

test("randomized stress: 2500 frames of moving, resizing, overlapping, disappearing pieces at dpr 1/1.25/1.5/2 and scale 1/1.25/1.5 match whole canvas pixel-by-pixel on WebGPU and WebGL2", () => {
  for (const backend of ["webgpu", "webgl2"] as const) {
    const rand = mulberry32(backend === "webgpu" ? 0x89a1c3 : 0x89b2d4);
    let clientW = 160;
    let clientH = 99;
    currentDpr = 1.25;
    const sim = createSimulatedSurface(
      backend,
      Math.round(clientW * currentDpr),
      Math.round(clientH * currentDpr),
    );
    const surface = (() => ({
      texture: sim.texture,
      layer: sim.layer,
      stop() {},
    })) as unknown as CanvasSurface;
    const canvasEl = {
      style: {},
      get clientWidth() {
        return clientW;
      },
      get clientHeight() {
        return clientH;
      },
      addEventListener() {},
      removeEventListener() {},
      setAttribute() {},
    };
    const ui = new CanvasUI(canvasEl as unknown as HTMLCanvasElement, surface);

    interface Tip {
      visible: boolean;
      x: number;
      y: number;
      w: number;
      h: number;
      text: string;
      color: string;
      shadow: boolean;
      triggerInvalidate: boolean;
      triggerOverlay: boolean;
    }
    const tips: Record<string, Tip> = {
      ground: {
        visible: false,
        x: 20,
        y: 20,
        w: 36,
        h: 14,
        text: "Crate",
        color: "#224466",
        shadow: false,
        triggerInvalidate: false,
        triggerOverlay: false,
      },
      beside: {
        visible: true,
        x: 80,
        y: 30,
        w: 58,
        h: 20,
        text: "Leave the helm",
        color: "#0b223a",
        shadow: true,
        triggerInvalidate: false,
        triggerOverlay: false,
      },
      readings: {
        visible: true,
        x: 6,
        y: 68,
        w: 44,
        h: 18,
        text: "12 m/s",
        color: "#112233",
        shadow: false,
        triggerInvalidate: false,
        triggerOverlay: false,
      },
    };
    let staticHudX = 4;
    let staticHudW = 30;
    let extraStaticVisible = false;
    let pendingInvalidateOnBeside = false;
    let pendingOverlayOnBeside = false;
    let pendingDivergeOnBeside = false;
    let fullCanvasBytes = 0;

    const revOf = (t: Tip) =>
      t.visible
        ? `${t.x},${t.y},${t.w},${t.h},${t.text},${t.color},${t.shadow ? 1 : 0},${t.triggerOverlay ? 1 : 0}`
        : "";
    ui.followByPiece = () => ({
      ground: revOf(tips.ground!),
      beside: revOf(tips.beside!),
    });

    const drawTipBox = (
      c: CanvasRenderingContext2D,
      t: Tip,
      isLive: boolean,
      id: string,
    ) => {
      if (!t.visible) return;
      if (isLive && id === "beside" && pendingOverlayOnBeside) {
        ui.overlay({
          id: "passive-tip",
          capture: false,
          rect: { x: t.x, y: t.y, w: t.w, h: t.h },
          dismiss: () => {},
          draw: () => {
            ui.ctx.fillStyle = t.color;
            ui.ctx.fillRect(t.x, t.y, t.w, t.h);
          },
        });
        return;
      }
      if (!isLive && id === "beside" && t.triggerOverlay) {
        return;
      }
      if (isLive && id === "beside" && pendingDivergeOnBeside) {
        // Mutate on Pass 1 so Pass 2 draws at a shifted X, testing dry/real divergence recovery.
        pendingDivergeOnBeside = false;
        t.x = Math.max(0, t.x - 5);
      }
      c.save();
      if (t.shadow) {
        c.shadowColor = "rgba(2,9,27,0.9)";
        c.shadowBlur = 6;
        c.shadowOffsetY = 2;
      }
      c.fillStyle = t.color;
      c.fillRect(t.x, t.y, t.w, t.h);
      c.restore();
      c.strokeStyle = "#38d8ff";
      c.lineWidth = 1;
      c.strokeRect(t.x, t.y, t.w, t.h);
      c.fillStyle = "#ffffff";
      c.font = "11px sans-serif";
      c.textBaseline = "top";
      c.fillText(t.text, t.x + 3, t.y + 3);
      if (isLive) {
        ui.hits.push({
          id: `${id}-hit`,
          label: t.text,
          rect: { x: t.x, y: t.y, w: t.w, h: t.h },
        } as never);
      }
      if (isLive && id === "beside" && pendingInvalidateOnBeside) {
        pendingInvalidateOnBeside = false;
        ui.invalidate();
      }
    };

    const drawAll = (c: CanvasRenderingContext2D, isLive: boolean) => {
      c.fillStyle = "#182838";
      c.fillRect(staticHudX, 4, staticHudW, 12);
      if (extraStaticVisible) {
        c.fillStyle = "#332211";
        c.fillRect(60, 40, 26, 20);
      }
      for (const id of ["ground", "beside", "readings"] as const) {
        const run = () => drawTipBox(c, tips[id]!, isLive, id);
        if (isLive) ui.piece(id, run);
        else run();
      }
      // Overlays submitted via ui.overlay() are painted after draw() in CanvasUI.paintOverlays().
      if (!isLive && tips.beside!.visible && tips.beside!.triggerOverlay) {
        const t = tips.beside!;
        c.fillStyle = t.color;
        c.fillRect(t.x, t.y, t.w, t.h);
      }
    };

    ui.draw = () => drawAll(ui.ctx, true);

    const LABELS = [
      "Leave the helm",
      "Open door",
      "Use",
      "Sit in pilot seat",
      "12 m/s",
      "99 m/s",
      "Airlock",
    ];
    const COLORS = ["#0b223a", "#1a3048", "#2d1838", "#103020"];
    const DPRS = [1, 1.25, 1.5, 2];
    const SCALES = [1, 1.25, 1.5];

    // Initial frame
    ui.paint();

    const FRAMES = 1250; // 2500 total across both backends
    for (let step = 0; step < FRAMES; step++) {
      // Advance time: sometimes < 33 ms (throttled), sometimes >= 33 ms
      now += rand() < 0.35 ? 16 : 40;

      // Occasional resize / dpr / scale change
      if (rand() < 0.04) {
        currentDpr = DPRS[Math.floor(rand() * DPRS.length)]!;
        clientW = 120 + Math.floor(rand() * 81); // includes odd widths like 161, 199
        clientH = 85 + Math.floor(rand() * 35); // includes odd heights like 99
      }
      if (rand() < 0.04) {
        ui.scale = SCALES[Math.floor(rand() * SCALES.length)]!;
      }

      // Mutate ground & beside tips (appear, move, resize, change text, overlap, disappear)
      for (const id of ["ground", "beside"] as const) {
        const t = tips[id]!;
        if (rand() < 0.55) {
          t.visible = rand() < 0.78;
          if (t.visible) {
            t.x = Math.floor(rand() * Math.max(10, clientW / ui.scale - 30));
            t.y = Math.floor(rand() * Math.max(10, clientH / ui.scale - 20));
            t.w = 24 + Math.floor(rand() * 50);
            t.h = 12 + Math.floor(rand() * 18);
            t.text = LABELS[Math.floor(rand() * LABELS.length)]!;
            t.color = COLORS[Math.floor(rand() * COLORS.length)]!;
            t.shadow = rand() < 0.5;
          }
          t.triggerOverlay = id === "beside" && t.visible && rand() < 0.06;
          if (id === "beside") {
            pendingOverlayOnBeside = t.triggerOverlay;
            pendingInvalidateOnBeside =
              t.visible && !t.triggerOverlay && rand() < 0.1;
            pendingDivergeOnBeside =
              t.visible &&
              !t.triggerOverlay &&
              !pendingInvalidateOnBeside &&
              rand() < 0.04;
          }
        }
      }

      // Mutate readings piece via ui.repaint (sometimes throttled)
      if (rand() < 0.25) {
        tips.readings!.text = LABELS[Math.floor(rand() * LABELS.length)]!;
        tips.readings!.w = 34 + Math.floor(rand() * 20);
        ui.repaint("readings", rand() < 0.5 ? 0 : 100);
      }

      // Occasional static HUD change + invalidate (full or invalidatePart)
      if (rand() < 0.12) {
        extraStaticVisible = !extraStaticVisible;
        staticHudX = 4 + Math.floor(rand() * 12);
        staticHudW = 24 + Math.floor(rand() * 18);
        ui.invalidate();
      } else if (rand() < 0.05) {
        ui.invalidatePart({ x: 4, y: 4, w: 40, h: 16 });
      }

      // Occasional visibility toggle
      if (rand() < 0.03) {
        ui.setVisible(false);
        ui.paint();
        ui.setVisible(true);
      }

      // Paint (if throttled, advance clock to let pending dirty settle before checking)
      ui.paint();
      const { w, h } = sim.size();
      fullCanvasBytes += w * h * 4;
      const gpuTopDown = sim.readGpuTopDown();
      const canvasVsGpu = firstDiff(gpuTopDown, sim.backing.pixels, w);
      expect(
        canvasVsGpu,
        `${backend} step ${step} (dpr=${currentDpr}, scale=${ui.scale}, ${clientW}x${clientH}): GPU texture disagrees with 2D canvas`,
      ).toBeUndefined();

      const bandDiff = firstDiff(
        sim.readBandComposited(),
        sim.backing.pixels,
        w,
      );
      expect(
        bandDiff,
        `${backend} step ${step} (dpr=${currentDpr}, scale=${ui.scale}, ${clientW}x${clientH}): BandLayer composited output disagrees with 2D canvas`,
      ).toBeUndefined();

      // And whenever we flush past throttle, GPU texture must match a fresh whole-canvas oracle!
      if (rand() < 0.4) {
        now += 120;
        ui.paint();
        const s2 = sim.size();
        const oracle = createPixelCanvas(s2.w, s2.h);
        oracle.ctx.setTransform(
          currentDpr * ui.scale,
          0,
          0,
          currentDpr * ui.scale,
          0,
          0,
        );
        drawAll(oracle.ctx, false);
        const oracleDiff = firstDiff(sim.readGpuTopDown(), oracle.pixels, s2.w);
        expect(
          oracleDiff,
          `${backend} step ${step} (dpr=${currentDpr}, scale=${ui.scale}, ${clientW}x${clientH}): GPU texture disagrees with whole-canvas oracle`,
        ).toBeUndefined();
      }
    }
    const metrics = ui.paintMetrics();
    expect(metrics.pieces).toBeGreaterThan(25);
    expect(metrics.uploadedBytes!).toBeLessThan(fullCanvasBytes * 0.6);
  }
});
