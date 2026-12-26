import { Color3 } from "@babylonjs/core/Maths/math.color";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Scene } from "@babylonjs/core/scene";
import { setMeshRole } from "../mesh-roles";
import { alwaysOpens } from "../see-player";
import type { Point3 } from "./glow";

/** Collects simple coloured solids, in metres with +z up, into one mesh. */
export function solidBuilder() {
  const positions: number[] = [],
    normals: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const face = (corners: readonly Point3[], hex: string) => {
    const color = Color3.FromHexString(hex).toLinearSpace(),
      [a, b, c] = corners as [Point3, Point3, Point3];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const,
      v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
    const n = [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
    const l = Math.hypot(...n) || 1,
      start = positions.length / 3;
    for (const [x, y, up] of corners) {
      positions.push(x, up, -y);
      normals.push(n[0]! / l, n[2]! / l, -n[1]! / l);
      colors.push(color.r, color.g, color.b, 1);
    }
    // Babylon's front faces are clockwise in its left-handed frame.
    for (let i = 2; i < corners.length; i++)
      indices.push(start, start + i, start + i - 1);
  };
  return {
    /** A box: centre of its floor, size along `dir`, across it, and up. */
    box(
      [x, y, up]: Point3,
      [length, width, height]: Point3,
      hex: string,
      dir: readonly [number, number] = [1, 0],
      taper = 0,
    ) {
      const corner = (a: number, b: number, h: number): Point3 => {
        const s = h ? 1 - taper : 1,
          p = (a * length * s) / 2,
          q = (b * width * s) / 2;
        return [
          x + dir[0] * p - dir[1] * q,
          y + dir[1] * p + dir[0] * q,
          up + h * height,
        ];
      };
      const ring = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as const;
      face(
        ring.map(([a, b]) => corner(a, b, 1)),
        hex,
      );
      face(
        [...ring].reverse().map(([a, b]) => corner(a, b, 0)),
        hex,
      );
      ring.forEach(([a, b], i) => {
        const [c, d] = ring[(i + 1) % 4]!;
        face(
          [corner(a, b, 0), corner(c, d, 0), corner(c, d, 1), corner(a, b, 1)],
          hex,
        );
      });
    },
    /** An upright drum. */
    drum(
      [x, y, up]: Point3,
      radius: number,
      height: number,
      hex: string,
      sides = 12,
      topRadius = radius,
    ) {
      const ring = (r: number, h: number) =>
        Array.from({ length: sides }, (_, i): Point3 => {
          const a = (i * 2 * Math.PI) / sides;
          return [x + r * Math.cos(a), y + r * Math.sin(a), up + h];
        });
      const low = ring(radius, 0),
        high = ring(topRadius, height);
      face(high, hex);
      low.forEach((p, i) => {
        const j = (i + 1) % sides;
        face([p, low[j]!, high[j]!, high[i]!], hex);
      });
    },
    build(name: string, scene: Scene, material: PBRMaterial) {
      const mesh = setMeshRole(new Mesh(name, scene), "environment");
      alwaysOpens(mesh);
      const data = new VertexData();
      Object.assign(data, { positions, normals, colors, indices });
      data.applyToMesh(mesh);
      mesh.material = material;
      mesh.isPickable = false;
      return mesh;
    },
  };
}
export function solidMaterial(scene: Scene) {
  const material = new PBRMaterial("station-docking-solid", scene);
  material.metallic = 0.25;
  material.roughness = 0.62;
  return material;
}
