import type { Rect } from "./layout";

type Point = readonly [x: number, y: number];
/** Calls that leave no ink of their own. */
const SILENT = new Set([
  "measureText",
  "getLineDash",
  "getTransform",
  "createPattern",
  "isPointInPath",
  "isPointInStroke",
  "getContextAttributes",
  "isContextLost",
  "getImageData",
  "createImageData",
]);
/** These also change what lies outside the shape. */
const OUTSIDE = /^(copy|source-in|source-out|destination-in|destination-atop)$/;
/** Each piece is a transfer of its own: no more than these, and two are joined
 * where that adds fewer pixels than this. */
const PIECES = 4,
  SMALL = 16_384;
/** How far to look for the next call that both pictures share. */
const AHEAD = 6 * 64;
/** Added to the first hash of a call that lies behind all others: see `ground`. */
const BEHIND = 2 ** 33;
/** Ink behind all that stands at its place, painted by one `draw` from its own settings. */
type Ground = {
  /** The call it was. */
  i: number;
  /** Its settings, without which it cannot be painted a second time. */
  begin: Settings & { at: Matrix };
  draw(): void;
};

const shapes = new WeakMap<object, Rect>();
/** A `Path2D` that never changes, with the area of its lines. */
export function fixedShape(path: Path2D, area: Rect) {
  shapes.set(path, area);
  return path;
}
const still = new WeakSet<object>();
/** A canvas that nobody draws on again. */
export function fixedPicture<T extends object>(canvas: T) {
  still.add(canvas);
  return canvas;
}

/** Numbers for texts and objects. Each number is given once, also after the
 * texts were forgotten. */
let given = 0;
const texts = new Map<string, number>(),
  objects = new WeakMap<object, number>();
function numberOf(value: string | object) {
  const known: {
    get(key: unknown): number | undefined;
    set(key: unknown, value: number): unknown;
  } = typeof value === "string" ? texts : objects;
  let id = known.get(value);
  if (id === undefined) {
    if (texts.size > 8192) texts.clear();
    known.set(value, (id = ++given));
  }
  return id;
}
const float = new Float64Array(1),
  words = new Int32Array(float.buffer);

const grow = (box: number[], x: number, y: number, margin: number) => {
  if (!Number.isFinite(x + y)) return;
  if (x - margin < box[0]!) box[0] = x - margin;
  if (y - margin < box[1]!) box[1] = y - margin;
  if (x + margin > box[2]!) box[2] = x + margin;
  if (y + margin > box[3]!) box[3] = y + margin;
};
const empty = (box: number[]) => {
  box[0] = box[1] = Infinity;
  box[2] = box[3] = -Infinity;
};

/** The settings of a context that ink depends on. */
const SETTINGS = [
  "fillStyle",
  "strokeStyle",
  "lineWidth",
  "lineJoin",
  "lineCap",
  "miterLimit",
  "lineDashOffset",
  "globalAlpha",
  "globalCompositeOperation",
  "filter",
  "shadowBlur",
  "shadowOffsetX",
  "shadowOffsetY",
  "shadowColor",
  "font",
  "textAlign",
  "textBaseline",
  "letterSpacing",
  "imageSmoothingEnabled",
  "imageSmoothingQuality",
] as const;
type Setting = (typeof SETTINGS)[number];
type Settings = Pick<CanvasRenderingContext2D, Setting>;
/** Two valid values of a setting. A text that both leave behind differently was refused. */
const PROBES: Partial<Record<Setting, readonly [string, string]>> = {
  fillStyle: ["#000000", "#ffffff"],
  strokeStyle: ["#000000", "#ffffff"],
  shadowColor: ["#000000", "#ffffff"],
  font: ["10px serif", "11px serif"],
  textAlign: ["left", "right"],
  textBaseline: ["top", "bottom"],
  letterSpacing: ["0px", "1px"],
  lineJoin: ["miter", "round"],
  lineCap: ["butt", "round"],
  globalCompositeOperation: ["source-over", "lighter"],
};
/** The numbers a setting takes; all others are ignored. */
const TAKES: Partial<Record<Setting, (value: number) => boolean>> = {
  globalAlpha: (value) => value >= 0 && value <= 1,
  lineWidth: (value) => value > 0 && value < Infinity,
  miterLimit: (value) => value > 0 && value < Infinity,
  shadowBlur: (value) => value >= 0 && value < Infinity,
  lineDashOffset: Number.isFinite,
  shadowOffsetX: Number.isFinite,
  shadowOffsetY: Number.isFinite,
};
/** Reading a setting back from the browser costs as much as drawing a line. This keeps what was set,
 * through `save` and `restore`, and does not set again what is set already. */
function keepSettings(c: CanvasRenderingContext2D) {
  const real = {} as Record<
    Setting,
    { get(): unknown; set(value: unknown): void }
  >;
  const now = {} as Record<Setting, unknown>;
  const stack: Record<Setting, unknown>[] = [];
  let depth = 0;
  for (const name of SETTINGS) {
    let from: object | null = c,
      found: PropertyDescriptor | undefined;
    while (from && !found) {
      found = Object.getOwnPropertyDescriptor(from, name);
      from = Object.getPrototypeOf(from) as object | null;
    }
    let plain: unknown = found && "value" in found ? found.value : undefined;
    const accessor =
      found?.get && found.set
        ? {
            get: () => found.get!.call(c) as unknown,
            set: (value: unknown) => found.set!.call(c, value),
          }
        : { get: () => plain, set: (value: unknown) => void (plain = value) };
    real[name] = accessor;
    now[name] = accessor.get();
    const probes = PROBES[name];
    const numberCheck = TAKES[name];
    const valid = probes ? new Map<string, boolean>() : undefined;
    Object.defineProperty(c, name, {
      configurable: true,
      enumerable: true,
      // A number is what was set; a colour comes back in the browser's own spelling.
      get: () => (numberCheck ? now[name] : accessor.get()),
      set(value: unknown) {
        if (value === now[name]) return;
        if (numberCheck && typeof value === "number") {
          if (!numberCheck(value)) return;
          accessor.set(value);
          now[name] = value;
          return;
        }
        if (probes && typeof value === "string") {
          let known = valid!.get(value);
          if (known === undefined) {
            const saved = accessor.get();
            accessor.set(probes[0]);
            accessor.set(value);
            const a = accessor.get();
            accessor.set(probes[1]);
            accessor.set(value);
            const b = accessor.get();
            if (valid!.size > 512) valid!.clear();
            valid!.set(value, (known = a === b));
            if (!known) accessor.set(saved);
          }
          if (known) {
            accessor.set(value);
            now[name] = value;
          }
          return;
        }
        accessor.set(value);
        now[name] = value && typeof value === "object" ? value : accessor.get();
      },
    });
  }
  return {
    get now() {
      return now as Settings;
    },
    save() {
      let slot = stack[depth];
      if (!slot) {
        slot = {} as Record<Setting, unknown>;
        stack[depth] = slot;
      }
      for (let i = 0; i < SETTINGS.length; i++) {
        const key = SETTINGS[i]!;
        slot[key] = now[key];
      }
      depth++;
    },
    restore() {
      if (depth <= 0) return;
      const slot = stack[--depth]!;
      for (let i = 0; i < SETTINGS.length; i++) {
        const key = SETTINGS[i]!;
        now[key] = slot[key];
      }
    },
    /** The canvas was emptied and has its first settings again. */
    reset() {
      depth = 0;
      for (let i = 0; i < SETTINGS.length; i++) {
        const key = SETTINGS[i]!;
        now[key] = real[key].get();
      }
    },
    /** A font has arrived: the next one is set again, though it has the same name. */
    refresh() {
      now.font = undefined;
      for (let i = 0; i < depth; i++) stack[i]!.font = undefined;
    },
  };
}
type Matrix = readonly [number, number, number, number, number, number];

/**
 * Stands in front of the drawing calls of this one context and tells, after a
 * picture was painted again from the start, which areas differ from the picture
 * before. A call with the same shape, style, place and clip leaves the same
 * ink, so only the areas of the other calls can differ. An area may be too
 * large, never too small: what is not known counts as changed.
 */
export function measureInk(c: CanvasRenderingContext2D) {
  // Two hashes, so that a mistake is out of the question. In a typed list, as a
  // variable would be a new object for each large number.
  const hash = new Int32Array(2);
  const mix = (word: number) => {
    const h1 = Math.imul(hash[0]! ^ word, 0x9e3779b1),
      h2 = Math.imul(hash[1]! + word, 0x85ebca6b);
    hash[0] = h1 ^ (h1 >>> 15);
    hash[1] = h2 ^ (h2 >>> 13);
  };
  const begin = (a = 0, b = 0) => {
    hash[0] = a;
    hash[1] = b;
  };
  const number = (value: number) => {
    float[0] = value;
    mix(words[0]!);
    mix(words[1]!);
  };
  const add = (value: unknown) => {
    if (typeof value === "number") number(value);
    else if (typeof value === "string") mix(numberOf(value));
    else if (Array.isArray(value)) {
      mix(value.length);
      value.forEach(add);
    } else if (value && typeof value === "object") object(value);
    else mix(value ? 1 : 2);
  };
  const gradients = new WeakMap<object, [number, number]>();
  function object(value: object) {
    const gradient = gradients.get(value);
    if (gradient) {
      mix(gradient[0]);
      mix(gradient[1]);
    } else if (shapes.has(value) || still.has(value)) mix(numberOf(value));
    else if (
      typeof HTMLImageElement !== "undefined" &&
      value instanceof HTMLImageElement
    ) {
      mix(numberOf(value));
      add(value.src);
      number(value.naturalWidth);
      // Another object, or this one with something else on it.
    } else mix(++given);
  }

  const settings = keepSettings(c);
  /** Clip and dashes, two hashes each, then the empty-clip flag. */
  const state = [0, 0, 0, 0, 0];
  const kept: { state: number[]; at: number[]; zoom: number }[] = [];
  let keptDepth = 0;
  /** The transform, counted along: to ask for it makes an object each time. */
  const at: number[] = [1, 0, 0, 1, 0, 0];
  let zoom = 1;
  const setAt = (
    a: number,
    b: number,
    skew: number,
    d: number,
    e: number,
    f: number,
  ) => {
    at[0] = a;
    at[1] = b;
    at[2] = skew;
    at[3] = d;
    at[4] = e;
    at[5] = f;
    zoom = Math.max(Math.hypot(a, b), Math.hypot(skew, d));
  };
  const times = (
    a: number,
    b: number,
    skew: number,
    d: number,
    e: number,
    f: number,
  ) => {
    const a0 = at[0]!,
      a1 = at[1]!,
      a2 = at[2]!,
      a3 = at[3]!,
      a4 = at[4]!,
      a5 = at[5]!;
    setAt(
      a0 * a + a2 * b,
      a1 * a + a3 * b,
      a0 * skew + a2 * d,
      a1 * skew + a3 * d,
      a0 * e + a2 * f + a4,
      a1 * e + a3 * f + a5,
    );
  };
  const setMatrix = (args: readonly unknown[]) => {
    const [first] = args;
    if (first && typeof first === "object") {
      const {
        a = 1,
        b = 0,
        c: skew = 0,
        d = 1,
        e = 0,
        f = 0,
      } = first as DOMMatrix;
      setAt(a, b, skew, d, e, f);
    } else if (args.length === 6) {
      setAt(
        args[0] as number,
        args[1] as number,
        args[2] as number,
        args[3] as number,
        args[4] as number,
        args[5] as number,
      );
    } else setAt(1, 0, 0, 1, 0, 0);
  };
  const moves: Record<string, (args: number[]) => void> = {
    translate: ([x, y]) => {
      at[4] = at[0]! * x! + at[2]! * y! + at[4]!;
      at[5] = at[1]! * x! + at[3]! * y! + at[5]!;
    },
    rotate: ([angle]) => {
      const cos = Math.cos(angle!),
        sin = Math.sin(angle!);
      times(cos, sin, -sin, cos, 0, 0);
    },
    scale: ([x, y]) => times(x!, 0, 0, y!, 0, 0),
    transform: ([a, b, skew, d, e, f]) => times(a!, b!, skew!, d!, e!, f!),
    setTransform: setMatrix,
    resetTransform: () => setAt(1, 0, 0, 1, 0, 0),
  };
  /** The path: its two hashes and its area. */
  const drawn = new Int32Array(2);
  const path = [0, 0, 0, 0],
    all = [0, 0, 0, 0];
  empty(path);
  empty(all);
  /** For each call that left ink: two hashes and four edges. The two lists take
   * turns and keep their room, as a list that is emptied loses it. */
  let now = { data: new Float64Array(6 * 256), length: 0 },
    before: typeof now | undefined,
    spare: typeof now | undefined;
  const box = [0, 0, 0, 0];
  let whole = false;
  let clipped = false;
  /** Nothing is painted: only what would be painted is wanted. */
  let dry = false;
  /** Second pass of `again`: verify every paint call matches the dry pass. */
  let verifying = false;
  let verifyAt = 0;
  let verifyFailed = false;
  let loose: Rect | undefined;
  /** The grounds of the picture before, and those met since the last start. */
  let grounds: Ground[] = [],
    met: Ground[] = [];
  let behind = false;

  const place = () => {
    for (let i = 0; i < 6; i++) number(at[i]!);
  };
  const point = (box: number[], x: number, y: number, margin = 0) => {
    grow(
      box,
      at[0] * x + at[2] * y + at[4],
      at[1] * x + at[3] * y + at[5],
      margin,
    );
  };
  const corners = (
    box: number[],
    x: number,
    y: number,
    w: number,
    h: number,
    margin = 0,
  ) => {
    point(box, x, y, margin);
    point(box, x + w, y, margin);
    point(box, x + w, y + h, margin);
    point(box, x, y + h, margin);
  };
  const line = () => {
    const { lineWidth, lineJoin, miterLimit, lineCap, lineDashOffset } =
      settings.now;
    number(lineWidth);
    number(miterLimit);
    add(lineJoin);
    add(lineCap);
    number(lineDashOffset ?? 0);
    mix(state[2]!);
    mix(state[3]!);
    return lineWidth * zoom * (lineJoin === "miter" ? miterLimit / 2 : 1);
  };
  /** Ends a call that left ink inside `box` (already populated before calling). */
  const commitInk = (kind: number, args: readonly unknown[]) => {
    mix(kind);
    for (let i = 0; i < args.length; i++) add(args[i]);
    place();
    mix(state[0]!);
    mix(state[1]!);
    const { now: set } = settings;
    number(set.globalAlpha);
    const mode = set.globalCompositeOperation;
    add(mode);
    if (mode !== "source-over" && OUTSIDE.test(mode)) whole = true;
    add(set.filter);
    const { shadowBlur, shadowOffsetX, shadowOffsetY } = set;
    if (box[2]! < box[0]!) return;
    if (shadowBlur || shadowOffsetX || shadowOffsetY) {
      number(shadowBlur);
      number(shadowOffsetX);
      number(shadowOffsetY);
      add(set.shadowColor);
      // Union the original ink with its displaced shadow. Offsets and the
      // three-sigma blur allowance are in device pixels, even under zoom.
      const spread = 1.5 * shadowBlur + 2;
      box[0] = box[0]! - Math.max(0, spread - shadowOffsetX);
      box[1] = box[1]! - Math.max(0, spread - shadowOffsetY);
      box[2] = box[2]! + Math.max(0, spread + shadowOffsetX);
      box[3] = box[3]! + Math.max(0, spread + shadowOffsetY);
    }
    const h1 = behind ? hash[0]! + BEHIND : hash[0]!;
    if (verifying) {
      if (
        verifyAt + 6 > now.length ||
        now.data[verifyAt] !== h1 ||
        now.data[verifyAt + 1] !== hash[1]!
      )
        verifyFailed = true;
      verifyAt += 6;
      return;
    }
    if (now.length === now.data.length) {
      const more = new Float64Array(2 * now.length);
      more.set(now.data);
      now.data = more;
    }
    const { data, length } = now;
    data[length] = h1;
    data[length + 1] = hash[1]!;
    data[length + 2] = box[0]!;
    data[length + 3] = box[1]!;
    data[length + 4] = box[2]!;
    data[length + 5] = box[3]!;
    now.length += 6;
    grow(all, box[0]!, box[1]!, 0);
    grow(all, box[2]!, box[3]!, 0);
  };
  const onPath = (kind: number, args: readonly unknown[]) => {
    hash.set(drawn);
    mix(kind);
    for (let i = 0; i < args.length; i++) add(args[i]);
    place();
    drawn.set(hash);
  };
  const usePath = () => {
    mix(drawn[0]!);
    mix(drawn[1]!);
  };
  const shape = (kind: number, args: readonly unknown[], width: number) => {
    const own = args[0] && typeof args[0] === "object" ? args[0] : undefined,
      known = own && shapes.get(own);
    if (own && !known) whole = true;
    else if (known) {
      empty(box);
      corners(box, known.x, known.y, known.w, known.h, 1 + width);
      commitInk(kind, args);
    } else {
      usePath();
      empty(box);
      if (path[2]! >= path[0]!) {
        grow(box, path[0]!, path[1]!, 1 + width);
        grow(box, path[2]!, path[3]!, 1 + width);
      }
      commitInk(kind, args);
    }
  };
  /** For each font and spacing: its size and the width of each text. */
  let widths = new Map<string, { size: number; of: Map<string, number> }>();
  const text = (kind: number, args: readonly unknown[], margin: number) => {
    const [value, x, y] = args as [string, number, number];
    const { font, textAlign, textBaseline, letterSpacing } = settings.now;
    add(font);
    add(textAlign);
    add(textBaseline);
    add(letterSpacing);
    const key = letterSpacing ? font + letterSpacing : font;
    let letters = widths.get(key);
    if (!letters)
      widths.set(
        key,
        (letters = {
          size: Number(/([\d.]+)px/.exec(font)?.[1] ?? 40),
          of: new Map(),
        }),
      );
    let width = letters.of.get(value);
    if (width === undefined) {
      if (letters.of.size > 1024) letters.of.clear();
      letters.of.set(value, (width = c.measureText(value).width));
    }
    const { size } = letters,
      // Some letters lean out of their width.
      lean = size / 3,
      from =
        textAlign === "left" ? 0 : textAlign === "center" ? width / 2 : width,
      room = textAlign === "left" || textAlign === "right" ? width : 2 * width,
      up =
        textBaseline === "top"
          ? 0.4
          : textBaseline === "alphabetic"
            ? 1.3
            : 1.5,
      down =
        textBaseline === "top"
          ? 1.5
          : textBaseline === "alphabetic"
            ? 0.6
            : 1.5;
    empty(box);
    corners(
      box,
      x - from - lean,
      y - up * size,
      (textAlign === "center" ? width : room) + 2 * lean,
      (up + down) * size,
      margin + 1,
    );
    commitInk(kind, args);
  };
  const round = (x: number, y: number, r: number, r2: number) => {
    const reach = Math.max(r, r2);
    corners(path, x - reach, y - reach, 2 * reach, 2 * reach);
  };
  const EMPTY_ARGS: readonly unknown[] = [];
  const noted: Record<string, (args: number[]) => void> = {
    save: () => {
      let slot = kept[keptDepth];
      if (!slot) {
        slot = { state: [0, 0, 0, 0, 0], at: [1, 0, 0, 1, 0, 0], zoom: 1 };
        kept[keptDepth] = slot;
      }
      for (let i = 0; i < 5; i++) slot.state[i] = state[i]!;
      for (let i = 0; i < 6; i++) slot.at[i] = at[i]!;
      slot.zoom = zoom;
      keptDepth++;
      settings.save();
    },
    restore: () => {
      if (keptDepth > 0) {
        const back = kept[--keptDepth]!;
        for (let i = 0; i < 5; i++) state[i] = back.state[i]!;
        for (let i = 0; i < 6; i++) at[i] = back.at[i]!;
        zoom = back.zoom;
      }
      settings.restore();
    },
    setLineDash: (args) => {
      for (let i = 0; i < args.length; i++) add(args[i]);
      state[2] = hash[0]!;
      state[3] = hash[1]!;
    },
    clip: (args) => {
      // measureHeight draws under a zero-size rectangle. These calls
      // cannot change a pixel, even if the measured text changes.
      if (!whole && !args.length && path[0] === path[2] && path[1] === path[3])
        state[4] = 1;
      mix(state[0]!);
      mix(state[1]!);
      usePath();
      place();
      for (let i = 0; i < args.length; i++) add(args[i]);
      state[0] = hash[0]!;
      state[1] = hash[1]!;
    },
    beginPath: () => {
      drawn[0] = 0;
      drawn[1] = 0;
      empty(path);
    },
    closePath: () => onPath(1, EMPTY_ARGS),
    moveTo: (args) => {
      onPath(2, args);
      point(path, args[0]!, args[1]!);
    },
    lineTo: (args) => {
      onPath(3, args);
      point(path, args[0]!, args[1]!);
    },
    quadraticCurveTo: (args) => {
      onPath(4, args);
      for (let i = 0; i < 4; i += 2) point(path, args[i]!, args[i + 1]!);
    },
    bezierCurveTo: (args) => {
      onPath(5, args);
      for (let i = 0; i < 6; i += 2) point(path, args[i]!, args[i + 1]!);
    },
    arc: (args) => {
      onPath(6, args);
      round(args[0]!, args[1]!, args[2]!, args[2]!);
    },
    ellipse: (args) => {
      onPath(7, args);
      round(args[0]!, args[1]!, args[2]!, args[3]!);
    },
    rect: (args) => {
      onPath(8, args);
      corners(path, args[0]!, args[1]!, args[2]!, args[3]!);
    },
    roundRect: (args) => {
      onPath(9, args);
      corners(path, args[0]!, args[1]!, args[2]!, args[3]!);
    },
    fill: (args) => {
      add(settings.now.fillStyle);
      shape(10, args, 0);
    },
    stroke: (args) => {
      add(settings.now.strokeStyle);
      shape(11, args, line());
    },
    fillRect: (args) => {
      add(settings.now.fillStyle);
      empty(box);
      corners(box, args[0]!, args[1]!, args[2]!, args[3]!, 1);
      commitInk(12, args);
    },
    strokeRect: (args) => {
      add(settings.now.strokeStyle);
      const width = line();
      empty(box);
      corners(box, args[0]!, args[1]!, args[2]!, args[3]!, 1 + width);
      commitInk(13, args);
    },
    fillText: (args) => {
      add(settings.now.fillStyle);
      text(14, args, 0);
    },
    strokeText: (args) => {
      add(settings.now.strokeStyle);
      text(15, args, line());
    },
    clearRect: (args) => {
      empty(box);
      corners(box, args[0]!, args[1]!, args[2]!, args[3]!, 1);
      commitInk(17, args);
    },
    drawImage: (args) => {
      // Of nine values the last four are the place, of five all but the first.
      const base = args.length === 9 ? 5 : 1;
      const x = args[base],
        y = args[base + 1],
        w = args[base + 2],
        h = args[base + 3];
      if (h === undefined) return void (whole = true);
      add(settings.now.imageSmoothingEnabled);
      add(settings.now.imageSmoothingQuality);
      empty(box);
      corners(box, x!, y!, w!, h, 1);
      commitInk(16, args);
    },
  };
  const own = c as unknown as Record<string, unknown>;
  const names = new Set<string>();
  for (let o: object | null = c; o; o = Object.getPrototypeOf(o))
    for (const name of Object.getOwnPropertyNames(o)) names.add(name);
  for (const name of names) {
    if (name in Object.prototype || SILENT.has(name)) continue;
    const real = own[name];
    if (typeof real !== "function") continue;
    const note = noted[name];
    // A partial paint already knows its upload bounds. Keep tracking the path,
    // clip and state stack, but don't measure or hash the ink we will discard.
    const paint =
      /^(fill|stroke|clearRect|drawImage|fillRect|strokeRect|fillText|strokeText)$/.test(
        name,
      );
    own[name] = /^create\w+Gradient$/.test(name)
      ? (...args: number[]) => {
          const gradient = real.apply(c, args) as CanvasGradient | undefined;
          if (!gradient) return gradient;
          begin();
          add(name);
          args.forEach(number);
          const made: [number, number] = [hash[0]!, hash[1]!];
          gradients.set(gradient, made);
          const stop = gradient.addColorStop;
          gradient.addColorStop = (offset, color) => {
            begin(...made);
            number(offset);
            add(color);
            made[0] = hash[0]!;
            made[1] = hash[1]!;
            stop?.call(gradient, offset, color);
          };
          return gradient;
        }
      : moves[name]
        ? (...args: number[]) => {
            moves[name]!(args);
            return real.apply(c, args);
          }
        : (...args: number[]) => {
            if (paint && state[4]) return;
            if (clipped && paint) return real.apply(c, args);
            begin();
            if (note) note(args);
            else whole = true;
            if (dry && paint) return;
            return real.apply(c, args);
          };
  }

  const pixels = (
    edges: ArrayLike<number>,
    width: number,
    height: number,
    i = 0,
  ): Rect | undefined => {
    const x = Math.max(0, Math.floor(edges[i]!)),
      y = Math.max(0, Math.floor(edges[i + 1]!)),
      w = Math.min(width, Math.ceil(edges[i + 2]!)) - x,
      h = Math.min(height, Math.ceil(edges[i + 3]!)) - y;
    return w > 0 && h > 0 ? { x, y, w, h } : undefined;
  };
  /** The areas in which this picture differs from calls `from` to `to` of an earlier one. */
  const differing = (
    { data: b }: typeof now,
    from: number,
    to: number,
    width: number,
    height: number,
    first?: Rect,
  ) => {
    const { data: a, length } = now,
      changed = first ? [first] : [];
    const take = (list: Float64Array, i: number) => {
      const r = pixels(list, width, height, i + 2);
      if (r) join(changed, r);
    };
    const same = (i: number, j: number) =>
      i < length && j < to && a[i] === b[j] && a[i + 1] === b[j + 1];
    let i = 0,
      j = from;
    const fresh = (to: number) => {
        for (; i < to; i += 6) take(a, i);
      },
      gone = (to: number) => {
        for (; j < to; j += 6) take(b, j);
      };
    // The insertion of a whole window can exceed the local look-ahead.
    // Extend just one search by the difference in length. This still
    // bounds the total work when no calls match at all.
    let extra = Math.abs(length - (to - from));
    while (i < length && j < to) {
      if (same(i, j)) {
        i += 6;
        j += 6;
        continue;
      }
      // One call replaced, or some new ones or old ones in between.
      const reach = AHEAD + extra;
      let by = 6;
      if (!same(i + 6, j + 6)) {
        while (by < reach && !same(i + by, j) && !same(i, j + by)) by += 6;
        if (by >= AHEAD) extra = 0;
      } else by = reach;
      if (by < reach && same(i + by, j)) fresh(i + by);
      else if (by < reach) gone(j + by);
      else {
        fresh(i + 6);
        gone(j + 6);
      }
    }
    fresh(length);
    gone(to);
    return changed;
  };
  /** The area of the calls `from` to `to`. */
  const areaOf = ({ data }: typeof now, from: number, to: number) => {
    const edges = [0, 0, 0, 0];
    empty(edges);
    for (let i = from; i < to; i += 6) {
      grow(edges, data[i + 2]!, data[i + 3]!, 0);
      grow(edges, data[i + 4]!, data[i + 5]!, 0);
    }
    return edges;
  };
  const forget = (emptied = false) => {
    before = undefined;
    grounds = [];
    widths = new Map();
    settings.refresh();
    if (!emptied) return;
    state.fill(0);
    keptDepth = 0;
    setAt(1, 0, 0, 1, 0, 0);
    settings.reset();
  };
  // A browser that lost its graphics gives the canvas back empty.
  c.canvas?.addEventListener?.("contextrestored", () => forget(true));
  return {
    /** Whose calls are measured. */
    of: c,
    /** The canvas is clean, and a new picture begins. */
    start(partial = false) {
      clipped = partial;
      now.length = 0;
      met = [];
      empty(all);
      whole = false;
    },
    /** The picture is complete. Returns the area of all its ink, the areas that
     * differ from the one before and the bands outside of which there is none, in
     * whole device pixels. */
    end(
      width: number,
      height: number,
      transparent = false,
    ): { ink?: Rect; changed: Rect[]; bands?: Rect[] } {
      const full = { x: 0, y: 0, w: width, h: height };
      const area = whole ? full : pixels(all, width, height);
      const old = before;
      const changed =
        whole || (!old && !(transparent && area))
          ? [full]
          : differing(old ?? now, 0, old?.length ?? 0, width, height, loose);
      const bands = whole ? undefined : bandsOf(now, width, height);
      const last = now;
      before = whole ? undefined : last;
      grounds = met;
      met = [];
      now = old ??
        spare ?? { data: new Float64Array(now.data.length), length: 0 };
      spare = whole ? last : undefined;
      loose = undefined;
      return { ink: area, changed, bands };
    },
    /** One filled shape behind all that stands there already (`destination-over`). A piece that
     * reaches over it can still be painted alone, as `draw` fills it in again; so `draw` must do
     * the same each time. */
    ground(draw: () => void) {
      // Under a clip it would come back in another shape.
      if (clipped || verifying || behind || state.some(Boolean)) {
        const was = behind;
        behind = !clipped && !state.some(Boolean);
        try {
          return draw();
        } finally {
          behind = was;
        }
      }
      const i = now.length,
        begin = {
          ...settings.now,
          at: [at[0]!, at[1]!, at[2]!, at[3]!, at[4]!, at[5]!] as Matrix,
        };
      behind = true;
      try {
        draw();
      } finally {
        behind = false;
      }
      if (now.length > i) met.push({ i, begin, draw });
    },
    /** How many calls the picture has so far, to name a piece of it. */
    at: () => now.length,
    /** The last picture is still on the canvas, and what it is made of is known. */
    get known() {
      return !!before;
    },
    /** The area of the calls `from` to `to` of the last whole picture, also where it reaches over the
     * edge. Nothing when that is not known. */
    areaOf: (from: number, to: number): Rect | undefined => {
      if (!before || from >= to || to > before.length) return;
      const edges = areaOf(before, from, to),
        x = Math.floor(edges[0]!),
        y = Math.floor(edges[1]!),
        w = Math.ceil(edges[2]!) - x,
        h = Math.ceil(edges[3]!) - y;
      return w > 0 && h > 0 ? { x, y, w, h } : undefined;
    },
    /** The settings a piece begins with, or nothing where it stands in a clip or moved. */
    setting: (inset?: Rect) => {
      if (clipped) return;
      if (!inset)
        return state.some(Boolean)
          ? undefined
          : {
              ...settings.now,
              at: [at[0]!, at[1]!, at[2]!, at[3]!, at[4]!, at[5]!] as Matrix,
            };
      // A fixed opaque inset restores its own background. Only ink drawn
      // later can cover it. Stay strictly inside the caller's clip.
      if (
        at[1] ||
        at[2] ||
        at[0] <= 0 ||
        at[3] <= 0 ||
        settings.now.globalAlpha !== 1 ||
        (settings.now.globalCompositeOperation &&
          settings.now.globalCompositeOperation !== "source-over") ||
        settings.now.shadowBlur ||
        settings.now.shadowOffsetX ||
        settings.now.shadowOffsetY
      )
        return;
      const x = Math.ceil(inset.x * at[0] + at[4]),
        y = Math.ceil(inset.y * at[3] + at[5]);
      const w = Math.floor((inset.x + inset.w) * at[0] + at[4]) - x,
        h = Math.floor((inset.y + inset.h) * at[3] + at[5]) - y;
      if (w > 0 && h > 0 && x >= 0 && y >= 0)
        return {
          ...settings.now,
          at: [at[0]!, at[1]!, at[2]!, at[3]!, at[4]!, at[5]!] as Matrix,
          opaque: { x, y, w, h },
        };
    },
    /** Paints the calls `from` to `to` of the picture again and leaves the rest. `draw` runs once to
     * see what differs, and once more only for these places. Tells them, and by how many calls the
     * piece grew. Nothing when that cannot be done: something else stands at such a place, and the
     * whole picture must be painted. */
    again(
      from: number,
      to: number,
      begin: Partial<Settings> & { at: Matrix; opaque?: Rect },
      width: number,
      height: number,
      draw: (opaque?: Rect) => void,
      canCommit?: () => boolean,
    ): { changed: Rect[]; grew: number; ink?: Rect } | undefined {
      const old = before;
      if (!old || loose || from < 0 || to < from || to > old.length) return;
      const free = (area: Rect) => {
        const { data, length } = old,
          right = area.x + area.w,
          bottom = area.y + area.h;
        for (let i = 0; i < length; i += 6)
          if (
            ((!begin.opaque && i < from) || i >= to) &&
            data[i]! < BEHIND / 2 &&
            data[i + 2]! < right &&
            data[i + 4]! > area.x &&
            data[i + 3]! < bottom &&
            data[i + 5]! > area.y
          )
            return false;
        return true;
      };
      const { at: turned, opaque, ...set } = begin;
      if (
        opaque &&
        (opaque.x + opaque.w > width || opaque.y + opaque.h > height)
      )
        return;
      const run = () => {
        c.setTransform(...turned);
        Object.assign(c, set);
        drawn.fill(0);
        empty(path);
        draw(dry ? undefined : opaque);
      };
      /** The grounds of the rest that reach into the emptied places, in the order in which they
       * were painted: the result is the same as of the whole picture. */
      const fill = (first: number, last: number) => {
        for (const { i, begin, draw } of grounds) {
          if (i < first || i >= last) continue;
          const { data } = old;
          if (
            !changed.some(
              ({ x, y, w, h }) =>
                data[i + 2]! < x + w &&
                data[i + 4]! > x &&
                data[i + 3]! < y + h &&
                data[i + 5]! > y,
            )
          )
            continue;
          const { at, ...set } = begin;
          c.save();
          c.setTransform(...at);
          Object.assign(c, set);
          draw();
          c.restore();
        }
      };
      now.length = 0;
      met = [];
      whole = false;
      // A fixed inset occupies the same place on every frame. Its
      // previous footprint remains valid without measuring a second time.
      if (!opaque) {
        dry = true;
        c.save();
        try {
          if (state[2] || state[3]) c.setLineDash([]);
          state.fill(0);
          run();
        } finally {
          dry = false;
          c.restore();
        }
        if (whole || (canCommit && !canCommit())) return;
      }
      const changed = opaque
        ? [opaque]
        : differing(old, from, to, width, height);
      if (!changed.every(free)) return;
      if (changed.length) {
        c.save();
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.beginPath();
        for (const { x, y, w, h } of changed) c.rect(x, y, w, h);
        c.clip();
        clipped = true;
        if (!opaque)
          for (const { x, y, w, h } of changed) c.clearRect(x, y, w, h);
        try {
          if (opaque) {
            run();
          } else {
            fill(0, from);
            clipped = false;
            c.save();
            try {
              if (state[2] || state[3]) c.setLineDash([]);
              state.fill(0);
              verifying = true;
              verifyAt = 0;
              verifyFailed = false;
              whole = false;
              run();
            } finally {
              verifying = false;
              c.restore();
            }
            clipped = true;
            fill(to, Infinity);
          }
        } finally {
          verifying = false;
          clipped = false;
          c.restore();
        }
        const diverged =
          !opaque && (whole || verifyFailed || verifyAt !== now.length);
        if (diverged || (canCommit && !canCommit())) {
          // The 2D canvas inside `changed` was modified without uploading.
          // Mark `changed` as loose without mutating `old`, so the fallback
          // full paint uploads every affected pixel.
          for (const area of changed) loose = unite(loose, area);
          return;
        }
      }
      if (opaque) return { changed, grew: 0, ink: opaque };
      const grew = now.length - (to - from),
        length = old.length + grew;
      if (length > old.data.length) {
        const more = new Float64Array(2 * length);
        more.set(old.data);
        old.data = more;
      }
      old.data.copyWithin(to + grew, to, old.length);
      old.data.set(now.data.subarray(0, now.length), from);
      old.length = length;
      grounds = [
        ...grounds.filter(({ i }) => i < from),
        ...met.map((ground) => ({ ...ground, i: ground.i + from })),
        ...grounds
          .filter(({ i }) => i >= to)
          .map((ground) => ({ ...ground, i: ground.i + grew })),
      ];
      met = [];
      return {
        ...{ changed, grew },
        ink: pixels(areaOf(now, 0, now.length), width, height),
      };
    },
    /** Only `part` was painted, and the picture outside it stays. */
    drop(part: Rect) {
      clipped = false;
      loose = unite(loose, part);
    },
    /** The next picture counts as new: the canvas was emptied, or the same
     * calls draw something else, as with a font that has arrived. */
    forget,
  };
}

/** So many bands at most, and the picture in so many rows to find them. */
const BANDS = 3,
  ROWS = 64;
/** The parts of the height that hold ink. Most of the picture is empty while
 * nothing is open, and the empty parts need not be drawn. */
function bandsOf(
  { data, length }: { data: Float64Array; length: number },
  width: number,
  height: number,
) {
  const row = Math.max(1, Math.ceil(height / ROWS)),
    left = new Float64Array(ROWS).fill(Infinity),
    right = new Float64Array(ROWS).fill(-Infinity);
  for (let i = 0; i < length; i += 6) {
    const from = Math.max(0, Math.floor(data[i + 3]! / row)),
      to = Math.min(ROWS - 1, Math.floor(data[i + 5]! / row));
    for (let n = from; n <= to; n++) {
      left[n] = Math.min(left[n]!, data[i + 2]!);
      right[n] = Math.max(right[n]!, data[i + 4]!);
    }
  }
  const bands: Rect[] = [];
  let open: Rect | undefined;
  for (let n = 0; n < ROWS && n * row < height; n++) {
    const x = Math.max(0, Math.floor(left[n]!)),
      w = Math.min(width, Math.ceil(right[n]!)) - x;
    if (!(w > 0)) {
      open = undefined;
      continue;
    }
    const part = { x, y: n * row, w, h: Math.min(row, height - n * row) };
    if (open) Object.assign(open, unite(open, part));
    else bands.push((open = part));
  }
  while (bands.length > BANDS) {
    const gap = (i: number) => bands[i + 1]!.y - bands[i]!.y - bands[i]!.h;
    let least = 0;
    for (let i = 1; i < bands.length - 1; i++)
      if (gap(i) < gap(least)) least = i;
    bands.splice(least, 2, unite(bands[least], bands[least + 1])!);
  }
  return bands;
}

/** With a part that was painted later. Bands never lie on each other: ink that is
 * drawn twice shines too much. */
export function widenBands(bands: readonly Rect[], part: Rect): Rect[] {
  let all = part;
  const apart: Rect[] = [];
  for (const band of [...bands].sort((a, b) => a.y - b.y))
    if (band.y <= all.y + all.h && all.y <= band.y + band.h)
      all = unite(all, band)!;
    else apart.push(band);
  // It has grown, and may now reach one that was passed.
  return apart.some((b) => b.y <= all.y + all.h && all.y <= b.y + b.h)
    ? widenBands(apart, all)
    : [...apart, all];
}

export const unite = (a: Rect | undefined, b: Rect | undefined) => {
  if (!a || !b) return a ?? b;
  const x = Math.min(a.x, b.x),
    y = Math.min(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(a.x + a.w, b.x + b.w) - x,
    h: Math.max(a.y + a.h, b.y + b.h) - y,
  };
};
/** What two pieces cost more as one. */
const waste = (a: Rect, b: Rect) => {
  const both = unite(a, b)!;
  return both.w * both.h - a.w * a.h - b.w * b.h;
};
/** Adds a piece to a short list of pieces that lie apart. */
function join(pieces: Rect[], piece: Rect) {
  for (;;) {
    let best = -1,
      least = Infinity;
    pieces.forEach((p, i) => {
      const more = waste(p, piece);
      if (more < least) [best, least] = [i, more];
    });
    if (best < 0 || (least > SMALL && pieces.length < PIECES)) break;
    piece = unite(pieces[best], piece)!;
    pieces.splice(best, 1);
  }
  pieces.push(piece);
}
