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
  let now = {} as Record<Setting, unknown>,
    stack: (typeof now)[] = [];
  const valid = new Map<string, boolean>();
  /** The browser ignores a value it does not know. */
  const takes = (name: Setting, value: unknown) => {
    const probes = PROBES[name];
    if (typeof value !== "string" || !probes) return false;
    const key = name + value;
    let known = valid.get(key);
    if (known === undefined) {
      const saved = real[name].get();
      const [a, b] = probes.map((probe) => {
        real[name].set(probe);
        real[name].set(value);
        return real[name].get();
      });
      if (valid.size > 4096) valid.clear();
      valid.set(key, (known = a === b));
      if (!known) real[name].set(saved);
    }
    return known;
  };
  for (const name of SETTINGS) {
    let from: object | null = c,
      found: PropertyDescriptor | undefined;
    while (from && !found) {
      found = Object.getOwnPropertyDescriptor(from, name);
      from = Object.getPrototypeOf(from) as object | null;
    }
    let plain: unknown = found && "value" in found ? found.value : undefined;
    real[name] =
      found?.get && found.set
        ? {
            get: () => found.get!.call(c) as unknown,
            set: (value) => found.set!.call(c, value),
          }
        : { get: () => plain, set: (value) => void (plain = value) };
    now[name] = real[name].get();
    Object.defineProperty(c, name, {
      configurable: true,
      enumerable: true,
      // A number is what was set; a colour comes back in the browser's own spelling.
      get: () => (TAKES[name] ? now[name] : real[name].get()),
      set(value: unknown) {
        if (value === now[name]) return;
        const number = TAKES[name];
        if (number && typeof value === "number") {
          if (!number(value)) return;
          real[name].set(value);
          now[name] = value;
          return;
        }
        if (takes(name, value)) {
          real[name].set(value);
          now[name] = value;
        } else if (!PROBES[name] || typeof value !== "string") {
          real[name].set(value);
          now[name] =
            value && typeof value === "object" ? value : real[name].get();
        }
      },
    });
  }
  return {
    get now() {
      return now as Settings;
    },
    save: () => void stack.push({ ...now }),
    restore: () => void (now = stack.pop() ?? now),
    /** The canvas was emptied and has its first settings again. */
    reset() {
      stack = [];
      for (const name of SETTINGS) now[name] = real[name].get();
    },
    /** A font has arrived: the next one is set again, though it has the same name. */
    refresh() {
      now.font = undefined;
      for (const kept of stack) kept.font = undefined;
    },
  };
}
type Matrix = readonly [number, number, number, number, number, number];
const PLAIN: Matrix = [1, 0, 0, 1, 0, 0];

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
  let state = [0, 0, 0, 0, 0];
  let kept: { state: number[]; at: Matrix; zoom: number }[] = [];
  /** The transform, counted along: to ask for it makes an object each time. */
  let at: Matrix = PLAIN;
  let zoom = 1;
  const turn = (next: Matrix) => {
    at = next;
    zoom = Math.max(Math.hypot(at[0], at[1]), Math.hypot(at[2], at[3]));
  };
  const times = (
    a: number,
    b: number,
    skew: number,
    d: number,
    e: number,
    f: number,
  ) =>
    turn([
      at[0] * a + at[2] * b,
      at[1] * a + at[3] * b,
      at[0] * skew + at[2] * d,
      at[1] * skew + at[3] * d,
      at[0] * e + at[2] * f + at[4],
      at[1] * e + at[3] * f + at[5],
    ]);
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
      turn([a, b, skew, d, e, f]);
    } else turn(args.length === 6 ? (args as unknown as Matrix) : PLAIN);
  };
  const moves: Record<string, (args: number[]) => void> = {
    translate: ([x, y]) => {
      const [a, b, skew, d, e, f] = at;
      at = [a, b, skew, d, a * x! + skew * y! + e, b * x! + d * y! + f];
    },
    rotate: ([angle]) => {
      const cos = Math.cos(angle!),
        sin = Math.sin(angle!);
      times(cos, sin, -sin, cos, 0, 0);
    },
    scale: ([x, y]) => times(x!, 0, 0, y!, 0, 0),
    transform: ([a, b, skew, d, e, f]) => times(a!, b!, skew!, d!, e!, f!),
    setTransform: setMatrix,
    resetTransform: () => turn(PLAIN),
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
  /** Ends a call that left ink inside what `area` adds to the box. */
  const ink = (
    kind: number,
    args: readonly unknown[],
    area: (box: number[], margin: number) => void,
  ) => {
    mix(kind);
    for (const arg of args) add(arg);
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
    empty(box);
    area(box, 1);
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
    if (verifying) {
      if (
        verifyAt + 6 > now.length ||
        now.data[verifyAt] !== hash[0]! ||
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
    data[length] = hash[0]!;
    data[length + 1] = hash[1]!;
    for (let i = 0; i < 4; i++) data[length + 2 + i] = box[i]!;
    now.length += 6;
    grow(all, box[0]!, box[1]!, 0);
    grow(all, box[2]!, box[3]!, 0);
  };
  const onPath = (kind: number, args: readonly unknown[]) => {
    hash.set(drawn);
    mix(kind);
    for (const arg of args) add(arg);
    place();
    drawn.set(hash);
  };
  const usePath = () => {
    mix(drawn[0]!);
    mix(drawn[1]!);
  };
  const pathArea = (width: number) => (box: number[], margin: number) => {
    if (path[2]! < path[0]!) return;
    grow(box, path[0]!, path[1]!, margin + width);
    grow(box, path[2]!, path[3]!, margin + width);
  };
  const shape = (kind: number, args: readonly unknown[], width: number) => {
    const own = args[0] && typeof args[0] === "object" ? args[0] : undefined,
      known = own && shapes.get(own);
    if (own && !known) whole = true;
    else if (known)
      ink(kind, args, (box, margin) =>
        corners(box, known.x, known.y, known.w, known.h, margin + width),
      );
    else {
      usePath();
      ink(kind, args, pathArea(width));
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
      [up, down] =
        textBaseline === "top"
          ? [0.4, 1.5]
          : textBaseline === "alphabetic"
            ? [1.3, 0.6]
            : [1.5, 1.5];
    ink(kind, args, (box, more) =>
      corners(
        box,
        x - from - lean,
        y - up * size,
        (textAlign === "center" ? width : room) + 2 * lean,
        (up + down) * size,
        margin + more,
      ),
    );
  };
  const round = (x: number, y: number, r: number, r2: number) => {
    const reach = Math.max(r, r2);
    corners(path, x - reach, y - reach, 2 * reach, 2 * reach);
  };
  const noted: Record<string, (args: number[]) => void> = {
    save: () => {
      kept.push({ state: [...state], at, zoom });
      settings.save();
    },
    restore: () => {
      const back = kept.pop();
      if (back) ({ state, at, zoom } = back);
      settings.restore();
    },
    setLineDash: (args) => {
      args.forEach(add);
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
      args.forEach(add);
      state[0] = hash[0]!;
      state[1] = hash[1]!;
    },
    beginPath: () => {
      drawn.fill(0);
      empty(path);
    },
    closePath: () => onPath(1, []),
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
      ink(12, args, (box, margin) =>
        corners(box, args[0]!, args[1]!, args[2]!, args[3]!, margin),
      );
    },
    strokeRect: (args) => {
      add(settings.now.strokeStyle);
      const width = line();
      ink(13, args, (box, margin) =>
        corners(box, args[0]!, args[1]!, args[2]!, args[3]!, margin + width),
      );
    },
    fillText: (args) => {
      add(settings.now.fillStyle);
      text(14, args, 0);
    },
    strokeText: (args) => {
      add(settings.now.strokeStyle);
      text(15, args, line());
    },
    clearRect: (args) =>
      ink(17, args, (box, margin) =>
        corners(box, args[0]!, args[1]!, args[2]!, args[3]!, margin),
      ),
    drawImage: (args) => {
      // Of nine values the last four are the place, of five all but the first.
      const [x, y, w, h] = args.slice(args.length === 9 ? 5 : 1);
      if (h === undefined) return void (whole = true);
      add(settings.now.imageSmoothingEnabled);
      add(settings.now.imageSmoothingQuality);
      ink(16, args, (box, margin) => corners(box, x!, y!, w!, h, margin));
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
    widths = new Map();
    settings.refresh();
    if (!emptied) return;
    state = [0, 0, 0, 0, 0];
    kept = [];
    turn(PLAIN);
    settings.reset();
  };
  // A browser that lost its graphics gives the canvas back empty.
  c.canvas?.addEventListener?.("contextrestored", () => forget(true));
  return {
    /** The canvas is clean, and a new picture begins. */
    start(partial = false) {
      clipped = partial;
      now.length = 0;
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
      now = old ??
        spare ?? { data: new Float64Array(now.data.length), length: 0 };
      spare = whole ? last : undefined;
      loose = undefined;
      return { ink: area, changed, bands };
    },
    /** How many calls the picture has so far, to name a piece of it. */
    at: () => now.length,
    /** The settings a piece begins with, or nothing where it stands in a clip or moved. */
    setting: (inset?: Rect) => {
      if (clipped) return;
      if (!inset)
        return state.some(Boolean) ? undefined : { ...settings.now, at };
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
        return { ...settings.now, at, opaque: { x, y, w, h } };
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
      now.length = 0;
      whole = false;
      // A fixed inset occupies the same place on every frame. Its
      // previous footprint remains valid without measuring a second time.
      if (!opaque) {
        dry = true;
        c.save();
        try {
          if (state[2] || state[3]) c.setLineDash([]);
          state = [0, 0, 0, 0, 0];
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
            clipped = false;
            if (state[2] || state[3]) c.setLineDash([]);
            state = [0, 0, 0, 0, 0];
            verifying = true;
            verifyAt = 0;
            verifyFailed = false;
            whole = false;
            run();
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
