// Low-sided, cut-tip crystals share the host column's vertex colours,
// material and fragment transform. One attachment per occupied vein site.
type Point = [number, number, number];
export interface RockGeometry {
  positions: number[];
  indices: number[];
  normals: number[];
  colors: number[];
}

export function crystalCluster(
  data: RockGeometry,
  x: number,
  y: number,
  z: number,
  scale: number,
  seed: number,
) {
  const { positions, indices, normals, colors } = data;
  const face = (
    a: Point,
    b: Point,
    c: Point,
    d: Point,
    shine: number,
    cap: boolean,
  ) => {
    const u = b.map((v, i) => v - a[i]),
      v = d.map((v, i) => v - a[i]);
    const nx = u[1] * v[2] - u[2] * v[1],
      ny = u[2] * v[0] - u[0] * v[2],
      nz = u[0] * v[1] - u[1] * v[0];
    const length = Math.hypot(nx, ny, nz);
    const base = positions.length / 3;
    for (const [i, p] of [a, b, c, d].entries()) {
      positions.push(...p);
      normals.push(nx / length, ny / length, nz / length);
      const k = shine * (i > 1 ? 1 : 0.45);
      colors.push(
        k * (cap ? 1.94 : 1.33),
        k * (cap ? 0.85 : 0.11),
        k * 2.15,
        1,
      );
    }
    indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  };
  for (let j = 0; j < 3; j++) {
    const angle = seed * 6.28 + j * 2.1;
    const a = Math.cos(angle),
      b = Math.sin(angle);
    const height = scale * (j === 0 ? 1 : 0.54),
      radius = height * 0.219;
    const offset = j === 0 ? 0 : scale * 0.13;
    const tilt = j === 0 ? 0.07 + 0.62 * Math.abs(Math.sin(seed * 18)) : 0.7;
    const point = (i: number, t: number, r: number): Point => {
      const u = (i * Math.PI) / 3 + angle,
        drift = offset + tilt * t * height;
      return [
        x + drift * a + Math.cos(u) * r * radius,
        y + t * height,
        z + drift * b + Math.sin(u) * r * radius,
      ];
    };
    for (let i = 0; i < 6; i++) {
      const shine = 0.73 + 0.51 * Math.cos(i * 3 + seed);
      const lower = point(i, 0.73, 1),
        upper = point(i + 1, 0.73, 1);
      face(
        point(i + 1, -0.16, 0.84),
        point(i, -0.16, 0.84),
        lower,
        upper,
        shine,
        false,
      );
      face(
        upper,
        lower,
        point(i, 1, 0.045),
        point(i + 1, 1, 0.045),
        shine,
        true,
      );
    }
  }
}
