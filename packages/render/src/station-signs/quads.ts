import {
  signTextWidth,
  type SignFont,
} from "@sidereal/content/station-sign-text";
import type { SignAtlas, UvRect } from "./atlas";

export type Rgba = readonly [number, number, number, number];
export type Vec3 = readonly [number, number, number];
/** Sign colours are written as they should look; vertices are not graded. */
export function signColor(hex: string, alpha = 1): Rgba {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, alpha];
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
  constructor(readonly atlas: SignAtlas) {}
  get empty() {
    return this.indices.length === 0;
  }
  get triangles() {
    return this.indices.length / 3;
  }
  /** Corners anticlockwise from bottom left as the reader sees them. */
  quad(corners: readonly Vec3[], uv: UvRect, color: Rgba, normal: Vec3) {
    const base = this.positions.length / 3;
    const [u0, v0, u1, v1] = uv;
    corners.forEach(([x, y, z], i) => {
      this.positions.push(x, z, -y);
      this.normals.push(normal[0], normal[2], -normal[1]);
      this.uvs.push(i === 0 || i === 3 ? u0 : u1, i < 2 ? v0 : v1);
      // World scale for wear, the same on every piece.
      this.uvs2.push(x / 5.3, y / 5.3);
      this.colors.push(...color);
    });
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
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
  ) {
    const [r, u] = [right, up];
    this.normal = [
      r[1] * u[2] - r[2] * u[1],
      r[2] * u[0] - r[0] * u[2],
      r[0] * u[1] - r[1] * u[0],
    ];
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
    const c = Math.cos(turn),
      s = Math.sin(turn);
    const p = (dx: number, dy: number) =>
      this.at(x + dx * c + dy * s, y - dx * s + dy * c, layer);
    this.out.quad(
      [p(-w / 2, -h / 2), p(w / 2, -h / 2), p(w / 2, h / 2), p(-w / 2, h / 2)],
      uv,
      color,
      this.normal,
    );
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
    this.box(this.out.atlas.mark(name), x, y, w, h, color, layer, turn);
  }
  /** Text with its baseline at y. Returns the width drawn. */
  text(
    text: string,
    x: number,
    y: number,
    capM: number,
    color: Rgba,
    {
      font = "label" as SignFont,
      align = "left" as "left" | "center" | "right",
      /** Letter width against height. */
      stretch = 1,
      layer = 0,
    } = {},
  ) {
    const { atlas } = this.out;
    const em = capM / atlas.cap(font),
      wide = em * stretch;
    const width = signTextWidth(text, capM, font) * stretch;
    let pen =
      align === "left" ? x : align === "right" ? x - width : x - width / 2;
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
        (glyph?.advance ?? signTextWidth(char, atlas.cap(font), font)) * wide;
    }
    return width;
  }
}
