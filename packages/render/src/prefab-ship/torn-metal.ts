/** Shapes of torn metal with the light in their corners, and the paints they share. */
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3, type Quaternion } from "@babylonjs/core/Maths/math.vector";
import { canAppear } from "../appear-fade";

/** The same noise on every machine. */
export const noise = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

export type Paint = readonly [number, number, number, number];
export const SOOT: Paint = [0.012, 0.01, 0.012, 0.78],
  CLEAR: Paint = [0.012, 0.01, 0.012, 0],
  BLACK: Paint = [0.004, 0.004, 0.007, 1],
  EMBER: Paint = [1.5, 0.3, 0.03, 1],
  HOT: Paint = [2.4, 0.95, 0.2, 1],
  STEEL: Paint = [0.075, 0.075, 0.085, 1],
  STEEL_DIM: Paint = [0.2, 0.195, 0.205, 1],
  STEEL_LIT: Paint = [0.34, 0.33, 0.35, 1],
  FRAME: Paint = [0.13, 0.13, 0.15, 1];

export class Shape {
  positions: number[] = [];
  colors: number[] = [];
  indices: number[] = [];
  point(x: number, y: number, z: number, c: Paint) {
    this.positions.push(x, y, z);
    this.colors.push(...c);
    return this.positions.length / 3 - 1;
  }
  tri(a: number, b: number, c: number) {
    this.indices.push(a, b, c);
  }
  mesh(name: string, scene: Scene, material: StandardMaterial) {
    const data = new VertexData();
    data.positions = this.positions;
    data.indices = this.indices;
    data.colors = this.colors;
    const mesh = canAppear(new Mesh(name, scene));
    data.applyToMesh(mesh);
    mesh.hasVertexAlpha = material.metadata?.blended === true;
    mesh.material = material;
    mesh.isVisible = false;
    mesh.isPickable = false;
    return mesh;
  }
}

export const LIGHT = new Vector3(0.35, 0.85, 0.4).normalize();
export type BarOf = [
  a: Vector3,
  b: Vector3,
  wide: number,
  deep: number,
  shade: number,
  hot?: boolean,
];
/** A bar from a to b; its far end is torn and may still glow. */
export function addBar(
  s: Shape,
  ...[a, b, wide, deep, shade, hot = false]: BarOf
) {
  const along = b.subtract(a).normalize(),
    side = Vector3.Cross(
      along,
      Math.abs(along.y) > 0.9 ? Vector3.Right() : Vector3.Up(),
    ).normalize(),
    up = Vector3.Cross(side, along).normalize();
  const corner = (end: Vector3, i: number, torn: number) =>
    end
      .add(side.scale(i === 0 || i === 3 ? -wide : wide))
      .add(up.scale(i < 2 ? -deep : deep))
      .add(along.scale(torn));
  const low = [0, 1, 2, 3].map((i) => corner(a, i, 0)),
    high = [0, 1, 2, 3].map((i) =>
      corner(b, i, hot ? 0.09 * (noise(i + b.x * 17) - 0.5) : 0),
    );
  const quad = (p: Vector3[], glow: boolean) => {
    const n = Vector3.Cross(
        p[1]!.subtract(p[0]!),
        p[2]!.subtract(p[0]!),
      ).normalize(),
      k = shade * (0.3 + 0.7 * Math.abs(Vector3.Dot(n, LIGHT))),
      c: Paint = [k, k, k * 1.08, 1],
      [i, j, l, m] = p.map((v, at) =>
        s.point(v.x, v.y, v.z, glow && at === 2 ? EMBER : c),
      );
    s.tri(i!, j!, l!);
    s.tri(i!, l!, m!);
  };
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    quad([low[i]!, low[j]!, high[j]!, high[i]!], hot && i === 1);
  }
  quad(high, hot);
  quad(low, false);
}

/** The outline of a torn plate: a bitten off corner and a tongue. */
const OUTLINE = [
  [-1, -0.7],
  [-0.55, -1],
  [0.35, -0.86],
  [0.6, -0.5],
  [1, -0.62],
  [0.9, 0.55],
  [0.4, 1],
  [0.1, 0.72],
  [-0.8, 0.88],
] as const;
/** Black paint is still seen: a black plate on a floor would look like a hole in it. */
const LEAST = 0.03;
/** A piece of armour that came off: thick, in the paint of its ship, burnt all along its edge. */
export function tornPlate(
  middle: Vector3,
  turn: Quaternion,
  size: number,
  seed: number,
) {
  const ring = (scale: number, y: number) =>
      OUTLINE.map(([u, w], i) => {
        const far = size * scale * (0.86 + 0.28 * noise(seed + i));
        return new Vector3(u * far, y, w * far)
          .applyRotationQuaternion(turn)
          .add(middle);
      }),
    edge = ring(1, 0.05);
  return {
    edge,
    /** `lowest`: no corner of it goes below this. */
    add(s: Shape, [r, g, b]: Paint, light: number, lowest = -Infinity) {
      const tone = (k: number): Paint => [
          (r * light + LEAST) * k,
          (g * light + LEAST) * k,
          (b * light + LEAST) * k,
          1,
        ],
        layer = (points: readonly Vector3[], c: Paint) =>
          points.map(({ x, y, z }) => s.point(x, Math.max(lowest, y), z, c)),
        band = (a: readonly number[], to: readonly number[]) =>
          a.forEach((_, i) => {
            const j = (i + 1) % a.length;
            s.tri(a[i]!, a[j]!, to[j]!);
            s.tri(a[i]!, to[j]!, to[i]!);
          }),
        fan = (a: readonly number[]) => {
          for (let i = 2; i < a.length; i++) s.tri(a[0]!, a[i - 1]!, a[i]!);
        },
        under = ring(1, -0.035),
        inner = layer(ring(0.74, 0.05), tone(1)),
        top = layer(ring(0.4, 0.075), tone(1.25));
      band(layer(under, STEEL), layer(edge, STEEL_DIM));
      fan(layer(under, STEEL));
      band(layer(edge, BLACK), inner);
      fan(inner);
      // The panel that is raised on it.
      band(layer(ring(0.46, 0.062), tone(0.6)), top);
      fan(top);
    },
  };
}
