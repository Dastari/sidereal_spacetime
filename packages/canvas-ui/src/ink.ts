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
const MOVES = new Set([
  "translate",
  "rotate",
  "scale",
  "transform",
  "setTransform",
  "resetTransform",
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

  /** Clip and dashes, which `save` keeps: two hashes each. */
  let state = [0, 0, 0, 0];
  let kept: number[][] = [];
  let at: DOMMatrix | undefined;
  let zoom = 1;
  const matrix = () => {
    if (!at) {
      at = c.getTransform();
      zoom = Math.max(Math.hypot(at.a, at.b), Math.hypot(at.c, at.d));
    }
    return at;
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
  let loose: Rect | undefined;

  const place = () => {
    const { a, b, c: skew, d, e, f } = matrix();
    number(a);
    number(b);
    number(skew);
    number(d);
    number(e);
    number(f);
  };
  const point = (box: number[], x: number, y: number, margin = 0) => {
    const m = matrix();
    grow(box, m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f, margin);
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
    const { lineWidth, lineJoin, miterLimit } = c;
    number(lineWidth);
    number(miterLimit);
    add(lineJoin);
    add(c.lineCap);
    number(c.lineDashOffset ?? 0);
    mix(state[2]!);
    mix(state[3]!);
    matrix();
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
    number(c.globalAlpha);
    const mode = c.globalCompositeOperation;
    add(mode);
    if (OUTSIDE.test(mode)) whole = true;
    add(c.filter);
    const { shadowBlur, shadowOffsetX, shadowOffsetY } = c;
    let margin = 1;
    if (shadowBlur || shadowOffsetX || shadowOffsetY) {
      number(shadowBlur);
      number(shadowOffsetX);
      number(shadowOffsetY);
      add(c.shadowColor);
      // The transform does not scale a shadow. Its blur ends well inside twice
      // its size.
      margin +=
        2 * shadowBlur +
        Math.max(Math.abs(shadowOffsetX), Math.abs(shadowOffsetY));
    }
    empty(box);
    area(box, margin);
    if (box[2]! < box[0]!) return;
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
  let widths = new Map<string, number>();
  const text = (kind: number, args: readonly unknown[], margin: number) => {
    const [value, x, y] = args as [string, number, number];
    const { font } = c;
    add(font);
    add(c.textAlign);
    add(c.textBaseline);
    add(c.letterSpacing);
    const key = font + c.letterSpacing + "\n" + value;
    let width = widths.get(key);
    if (width === undefined) {
      if (widths.size > 4096) widths.clear();
      widths.set(key, (width = c.measureText(value).width));
    }
    const size = Number(/([\d.]+)px/.exec(font)?.[1] ?? 40);
    ink(kind, args, (box, more) =>
      corners(
        box,
        x - width,
        y - 1.5 * size,
        2 * width,
        3 * size,
        margin + more,
      ),
    );
  };
  const round = (x: number, y: number, r: number, r2: number) => {
    const reach = Math.max(r, r2);
    corners(path, x - reach, y - reach, 2 * reach, 2 * reach);
  };
  const noted: Record<string, (args: number[]) => void> = {
    save: () => void kept.push([...state]),
    restore: () => {
      state = kept.pop() ?? state;
      at = undefined;
    },
    setLineDash: (args) => {
      args.forEach(add);
      state[2] = hash[0]!;
      state[3] = hash[1]!;
    },
    clip: (args) => {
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
      add(c.fillStyle);
      shape(10, args, 0);
    },
    stroke: (args) => {
      add(c.strokeStyle);
      shape(11, args, line());
    },
    fillRect: (args) => {
      add(c.fillStyle);
      ink(12, args, (box, margin) =>
        corners(box, args[0]!, args[1]!, args[2]!, args[3]!, margin),
      );
    },
    strokeRect: (args) => {
      add(c.strokeStyle);
      const width = line();
      ink(13, args, (box, margin) =>
        corners(box, args[0]!, args[1]!, args[2]!, args[3]!, margin + width),
      );
    },
    fillText: (args) => {
      add(c.fillStyle);
      text(14, args, 0);
    },
    strokeText: (args) => {
      add(c.strokeStyle);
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
      add(c.imageSmoothingEnabled);
      add(c.imageSmoothingQuality);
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
      : MOVES.has(name)
        ? (...args: number[]) => {
            at = undefined;
            return real.apply(c, args);
          }
        : (...args: number[]) => {
            if (clipped && paint) return real.apply(c, args);
            begin();
            if (note) note(args);
            else whole = true;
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
    ): { ink?: Rect; changed: Rect[]; bands?: Rect[] } {
      const full = { x: 0, y: 0, w: width, h: height };
      const area = whole ? full : pixels(all, width, height);
      let changed: Rect[] = [];
      const old = before;
      if (whole || !old) changed = [full];
      else {
        if (loose) changed.push(loose);
        const take = (list: Float64Array, i: number) => {
          const r = pixels(list, width, height, i + 2);
          if (r) join(changed, r);
        };
        const a = now.data,
          b = old.data;
        const same = (i: number, j: number) =>
          i < now.length &&
          j < old.length &&
          a[i] === b[j] &&
          a[i + 1] === b[j + 1];
        let i = 0,
          j = 0;
        const fresh = (to: number) => {
            for (; i < to; i += 6) take(a, i);
          },
          gone = (to: number) => {
            for (; j < to; j += 6) take(b, j);
          };
        while (i < now.length && j < old.length) {
          if (same(i, j)) {
            i += 6;
            j += 6;
            continue;
          }
          // One call replaced, or some new ones or old ones in between.
          let by = 6;
          if (!same(i + 6, j + 6))
            while (by < AHEAD && !same(i + by, j) && !same(i, j + by)) by += 6;
          else by = AHEAD;
          if (by < AHEAD && same(i + by, j)) fresh(i + by);
          else if (by < AHEAD) gone(j + by);
          else {
            fresh(i + 6);
            gone(j + 6);
          }
        }
        fresh(now.length);
        gone(old.length);
      }
      const bands = whole ? undefined : bandsOf(now, width, height);
      const last = now;
      before = whole ? undefined : last;
      now = old ??
        spare ?? { data: new Float64Array(now.data.length), length: 0 };
      spare = whole ? last : undefined;
      loose = undefined;
      return { ink: area, changed, bands };
    },
    /** Only `part` was painted, and the picture outside it stays. */
    drop(part: Rect) {
      clipped = false;
      loose = unite(loose, part);
    },
    /** The next picture counts as new: the canvas was emptied, or the same
     * calls draw something else, as with a font that has arrived. */
    forget(emptied = false) {
      before = undefined;
      widths = new Map();
      if (!emptied) return;
      state = [0, 0, 0, 0];
      kept = [];
      at = undefined;
    },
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
    if (band.y < all.y + all.h && all.y < band.y + band.h)
      all = unite(all, band)!;
    else apart.push(band);
  // It has grown, and may now reach one that was passed.
  return apart.some((b) => b.y < all.y + all.h && all.y < b.y + b.h)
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
