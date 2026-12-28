import { Constants } from "@babylonjs/core/Engines/constants";
import type { SignPainter } from "./print";
import type { Material } from "@babylonjs/core/Materials/material";
import type { Scene } from "@babylonjs/core/scene";
import {
  isMedicalLetter,
  MEDICAL_MARK_SHARE,
  MEDICAL_MINT,
} from "@sidereal/content/station-medical-mark";
import { signTextWidth } from "@sidereal/content/station-sign-text";
import type { SignAtlas, SignFace, UvRect } from "./atlas";

/** Long before the first picture: the page stands. */
const NEVER = -1000;

export type Rgba = readonly [number, number, number, number];
export type Vec3 = readonly [number, number, number];
/** Sign colours are written as they should look; vertices are not graded. */
export function signColor(hex: string, alpha = 1): Rgba {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, alpha];
}

/**
 * Draws pieces from the reader's side only. Signs never turn, so the camera
 * also comes behind them, and print must not show there in mirror writing.
 */
export function frontOnly(material: Material, scene: Scene) {
  material.backFaceCulling = true;
  // A piece runs anticlockwise for its reader; a left-handed scene mirrors it.
  material.sideOrientation = scene.useRightHandedSystem
    ? Constants.MATERIAL_CounterClockWiseSideOrientation
    : Constants.MATERIAL_ClockWiseSideOrientation;
}

/** One piece on a panel and the room it takes there, metres from the middle of the panel. */
export interface SignInk {
  /** The case itself, letters, a picture, a plate that others lie on, a thin line, or the row of
   * stripes along the edge. */
  kind: "panel" | "text" | "picture" | "plate" | "line" | "edge";
  what: string;
  box: readonly [x0: number, y0: number, x1: number, y1: number];
  /** Of a panel: how much of its corners is cut off. */
  cut?: number;
}
/** Capitals and digits are 1 high; these letters reach further, in parts of that. */
const TALL_INK = /[bdfhijkl]/,
  DEEP_INK = /[gjpqyQ,()]/;
export const INK_ABOVE = 0.09,
  INK_BELOW = 0.26;
/** Outlines of what is drawn turned: x and y in hundredths of its square, y down. */
export const TURNED_INK: Partial<Record<string, readonly number[]>> = {
  arrow: [50, 2, 95, 47, 95, 71, 60, 98, 40, 98, 5, 71, 5, 47],
  chevron: [50, 14, 98, 58, 98, 90, 2, 90, 2, 58],
};
/** The room that a picture takes, turned clockwise in radians, with 1 for its size. */
export function pictureInk(name: string, turn = 0) {
  const shape = TURNED_INK[name] ?? [4, 4, 96, 4, 96, 96, 4, 96],
    [c, s] = [Math.cos(turn), Math.sin(turn)],
    xs: number[] = [],
    ys: number[] = [];
  for (let i = 0; i < shape.length; i += 2) {
    const [x, y] = [shape[i]! / 100 - 0.5, 0.5 - shape[i + 1]! / 100];
    xs.push(x * c + y * s);
    ys.push(y * c - x * s);
  }
  return [
    Math.min(...xs),
    Math.min(...ys),
    Math.max(...xs),
    Math.max(...ys),
  ] as const;
}

/**
 * Collects flat pieces for one mesh. Positions go in as station metres
 * (+X east, +Y north, +Z up) and come out in the renderer's axes.
 */
export class SignQuads {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly uvs2: number[] = [];
  readonly colors: number[] = [];
  readonly indices: number[] = [];
  /** For the shader of the panels: how far along its panel, when that page came on (seconds), and
   * its turn in a row of running arrows, or -1. */
  readonly display: number[] = [];
  cameOn = NEVER;
  turn = -1;
  /** Set by the test that measures the panels: every piece on them is written down here. */
  ink?: SignInk[];
  constructor(
    readonly atlas: SignAtlas,
    readonly painter?: SignPainter,
  ) {}
  get empty() {
    return this.indices.length === 0;
  }
  get triangles() {
    return this.indices.length / 3;
  }
  /** A vertex in wing coordinates. Only paint needs a second UV for wear. */
  vertex(
    x: number,
    y: number,
    z: number,
    u: number,
    v: number,
    color: Rgba,
    normal: Vec3,
    along?: number,
  ) {
    this.positions.push(x, z, -y);
    this.normals.push(normal[0], normal[2], -normal[1]);
    this.uvs.push(u, v);
    // Height counts too, or a wall print takes one row of scuffs from top to bottom.
    if (!this.painter) this.uvs2.push((x + z * 0.8) / 5.3, (y + z * 0.6) / 5.3);
    this.colors.push(color[0], color[1], color[2], color[3]);
    this.display.push(
      along ?? 0,
      along === undefined ? NEVER : this.cameOn,
      this.turn,
    );
  }
  /** Corners anticlockwise from bottom left as the reader sees them. */
  quad(
    corners: readonly Vec3[],
    uv: UvRect,
    color: Rgba,
    normal: Vec3,
    along?: readonly number[],
  ) {
    const base = this.positions.length / 3;
    const [u0, v0, u1, v1] = uv;
    corners.forEach(([x, y, z], i) =>
      this.vertex(
        x,
        y,
        z,
        i === 0 || i === 3 ? u0 : u1,
        i < 2 ? v0 : v1,
        color,
        normal,
        along?.[i],
      ),
    );
    for (const [i, j] of [
      [1, 2],
      [2, 3],
    ] as const) {
      // A line folds over itself inside a sharp bend: that bit faces up too.
      const folded = faces(corners[0]!, corners[i]!, corners[j]!, normal) < 0;
      this.indices.push(base, base + (folded ? j : i), base + (folded ? i : j));
    }
  }
}

/** Above zero if a, b, c run anticlockwise seen from where `n` points. */
function faces(a: Vec3, b: Vec3, c: Vec3, n: Vec3) {
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
    [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return (
    (uy * vz - uz * vy) * n[0] +
    (uz * vx - ux * vz) * n[1] +
    (ux * vy - uy * vx) * n[2]
  );
}

/** A flat page to write on: its middle, and unit vectors to the right and up. */
export class SignPage {
  private readonly normal: Vec3;
  constructor(
    readonly out: SignQuads,
    readonly origin: Vec3,
    readonly right: Vec3,
    readonly up: Vec3,
    /** Step off the page for each layer, against flicker on solid signs. */
    readonly lift = 0,
    /** Width of the panel, metres. */
    readonly width = 0,
  ) {
    const [r, u] = [right, up];
    this.normal = [
      r[1] * u[2] - r[2] * u[1],
      r[2] * u[0] - r[0] * u[2],
      r[0] * u[1] - r[1] * u[0],
    ];
  }
  /** Four places on the page, as `SignQuads.quad` wants them. */
  private four(
    points: readonly (readonly [number, number])[],
    layer: number,
    uv: UvRect,
    color: Rgba,
  ) {
    const { width } = this;
    this.out.quad(
      points.map(([x, y]) => this.at(x, y, layer)),
      uv,
      color,
      this.normal,
      width ? points.map(([x]) => x / width + 0.5) : undefined,
    );
  }
  private at(x: number, y: number, layer: number): Vec3 {
    const { origin: o, right: r, up: u, normal: n } = this;
    const z = layer * this.lift;
    return [
      o[0] + r[0] * x + u[0] * y + n[0] * z,
      o[1] + r[1] * x + u[1] * y + n[1] * z,
      o[2] + r[2] * x + u[2] * y + n[2] * z,
    ];
  }
  /** Rectangle around (x, y), optionally turned clockwise in radians. */
  box(
    uv: UvRect,
    x: number,
    y: number,
    w: number,
    h: number,
    color: Rgba,
    layer = 0,
    turn = 0,
  ) {
    // Rectangular glyphs and markers always face forward. Emit the four
    // vertices directly, without allocating corner arrays or testing folds.
    const { out, origin: o, right: r, up: u, normal: n, width } = this,
      base = out.positions.length / 3,
      z = layer * this.lift,
      c = Math.cos(turn),
      s = Math.sin(turn);
    for (let i = 0; i < 4; i++) {
      const left = i === 0 || i === 3,
        low = i < 2,
        dx = (left ? -w : w) / 2,
        dy = (low ? -h : h) / 2,
        a = x + dx * c + dy * s,
        b = y - dx * s + dy * c;
      out.vertex(
        o[0] + r[0] * a + u[0] * b + n[0] * z,
        o[1] + r[1] * a + u[1] * b + n[1] * z,
        o[2] + r[2] * a + u[2] * b + n[2] * z,
        uv[left ? 0 : 2],
        uv[low ? 1 : 3],
        color,
        n,
        width ? a / width + 0.5 : undefined,
      );
    }
    out.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  /** For the test that measures the panels. */
  note(kind: SignInk["kind"], what: string, box: SignInk["box"], cut?: number) {
    this.out.ink?.push({ kind, what, box, cut });
  }
  mark(
    name: Parameters<SignAtlas["mark"]>[0],
    x: number,
    y: number,
    w: number,
    h: number,
    color: Rgba,
    layer = 0,
    turn = 0,
  ) {
    if (this.out.ink) {
      const kind =
        name === "solid"
          ? "line"
          : name === "round"
            ? "plate"
            : name === "stripe"
              ? "edge"
              : "picture";
      const [x0, y0, x1, y1] =
        kind === "picture" ? pictureInk(name, turn) : [-0.5, -0.5, 0.5, 0.5];
      this.note(kind, name, [x + x0 * w, y + y0 * h, x + x1 * w, y + y1 * h]);
    }
    this.box(this.out.atlas.mark(name), x, y, w, h, color, layer, turn);
  }
  icon(
    name: string,
    x: number,
    y: number,
    size: number,
    color: Rgba,
    layer = 0,
  ) {
    const half = size * 0.46;
    if (this.out.ink)
      this.note("picture", name, [x - half, y - half, x + half, y + half]);
    this.box(this.out.atlas.icon(name), x, y, size, size, color, layer);
  }
  /** Rectangle with its corners cut at 45 degrees. */
  plate(
    x: number,
    y: number,
    w: number,
    h: number,
    cut: number,
    color: Rgba,
    layer = 0,
  ) {
    // Layer 0 is the case itself.
    if (layer)
      this.note("plate", "plate", [x - w / 2, y - h / 2, x + w / 2, y + h / 2]);
    const uv = this.out.atlas.mark("solid");
    const [r, t] = [w / 2, h / 2];
    type At = readonly [number, number];
    const p = (px: number, py: number): At => [x + px, y + py];
    const add = (...four: [At, At, At, At]) =>
      this.four(four, layer, uv, color);
    add(p(-r, cut - t), p(r, cut - t), p(r, t - cut), p(-r, t - cut));
    add(p(cut - r, -t), p(r - cut, -t), p(r, cut - t), p(-r, cut - t));
    add(p(-r, t - cut), p(r, t - cut), p(r - cut, t), p(cut - r, t));
  }
  /** A thin line along the edge of such a plate. */
  rim(
    w: number,
    h: number,
    cut: number,
    thick: number,
    color: Rgba,
    layer: number,
  ) {
    const uv = this.out.atlas.mark("solid");
    const ring = (i: number) => {
      const [r, t] = [w / 2 - i, h / 2 - i],
        c = cut - i * 0.586;
      return [
        [c - r, -t],
        [r - c, -t],
        [r, c - t],
        [r, t - c],
        [r - c, t],
        [c - r, t],
        [-r, t - c],
        [-r, c - t],
      ] as const;
    };
    const [a, b] = [ring(0), ring(thick)];
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      this.four([a[i], a[j], b[j], b[i]], layer, uv, color);
    }
  }
  /** Text with its baseline at y. Returns the width drawn. */
  text(
    text: string,
    x: number,
    y: number,
    capM: number,
    color: Rgba,
    {
      font = "label" as SignFace,
      align = "left" as "left" | "center" | "right",
      /** Letter width against height. */
      stretch = 1,
      layer = 0,
    } = {},
  ) {
    const { atlas } = this.out;
    const em = capM / atlas.cap(font),
      wide = em * stretch;
    const metrics = font === "stencil" ? "label" : font;
    const width = signTextWidth(text, capM, metrics) * stretch;
    let pen =
      align === "left" ? x : align === "right" ? x - width : x - width / 2;
    if (this.out.ink)
      this.note("text", text, [
        pen,
        y - (DEEP_INK.test(text) ? capM * INK_BELOW : 0),
        pen + width,
        y + capM * (TALL_INK.test(text) ? 1 + INK_ABOVE : 1),
      ]);
    for (const char of text) {
      const glyph = atlas.glyph(font, char);
      if (glyph)
        this.box(
          glyph.uv,
          pen + (glyph.x + glyph.w / 2) * wide,
          y + (glyph.y + glyph.h / 2) * em,
          glyph.w * wide,
          glyph.h * em,
          color,
          layer,
        );
      pen +=
        (glyph?.advance ?? signTextWidth(char, atlas.cap(font), metrics)) *
        wide;
    }
    return width;
  }
}

const TILE_INK = signColor("#0b0e13"),
  MINT = signColor(MEDICAL_MINT);
export { MINT };
/** An area's tile: its letter on its colour, or the medical mark on dark. */
export function areaTile(
  page: SignPage,
  { letter, color }: { letter: string; color: string },
  x: number,
  y: number,
  [w, h]: readonly [number, number],
  cap: number,
  { layer = 0, stretch = 1 } = {},
) {
  if (isMedicalLetter(letter)) {
    const rim = Math.min(w, h) * 0.07,
      size = Math.min(w, h) * MEDICAL_MARK_SHARE;
    page.mark("round", x, y, w, h, MINT, layer);
    page.mark("round", x, y, w - rim * 2, h - rim * 2, TILE_INK, layer + 1);
    page.mark("medical", x, y, size, size, MINT, layer + 2);
    return;
  }
  page.mark("round", x, y, w, h, signColor(color), layer);
  page.text(letter, x, y - cap / 2, cap, TILE_INK, {
    align: "center",
    stretch,
    layer: layer + 1,
  });
}
