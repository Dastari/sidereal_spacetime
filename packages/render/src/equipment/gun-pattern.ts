import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { CrewItemDefinition } from "@sidereal/content/crew-items";
import { readGunLook } from "@sidereal/content/gun-looks";
import { shipTheme, type SurfacePattern } from "@sidereal/content/ship-themes";
import { PATTERN_ATTRIBUTE, PatternPaint } from "../surface-pattern";

/** Checks in one line along both flanks of the shell, or a weave over the whole shell. */
interface GunPattern {
  over: "flanks" | "shell";
  paint: SurfacePattern;
  /** Edge of one square in metres. */
  cell: number;
}
const checks = shipTheme("security").pattern!;
/** Two steps of the same grey, so fine that it reads as cloth. */
const WEAVE: SurfacePattern = {
  kind: "checker",
  a: [0.06, 0.0677, 0.0846],
  b: [0.0242, 0.0278, 0.0356],
  // Enough to cover any gun, counted from well below it.
  rows: 400,
  cell: { ship: 0, drone: 0, crew: 0.0045, station: 0 },
};
const PATTERNS: Readonly<Record<string, GunPattern>> = {
  security: { over: "flanks", paint: checks, cell: 0.02 },
  covert: { over: "shell", paint: WEAVE, cell: WEAVE.cell.crew },
};
/** The band starts this far under the top edge of the shell. */
const EDGE = 0.008;

interface Face {
  mesh: Mesh;
  corners: readonly number[];
  /** Distance from the gun's middle, height and area. */
  x: number;
  top: number;
  area: number;
}

/** Faces of the shell that look straight to one side, one plane a flank: the one with the most paint. */
function flank(faces: readonly Face[]) {
  const area = (list: readonly Face[]) =>
    list.reduce((sum, f) => sum + f.area, 0);
  let best: readonly Face[] = [];
  for (const f of faces) {
    const plane = faces.filter(
      (o) => o.mesh === f.mesh && Math.abs(o.x - f.x) < 0.004,
    );
    if (area(plane) > area(best) + 1e-6) best = plane;
  }
  return best;
}

/**
 * The pattern some factions have on their guns (`gun-looks.ts`), worked out from the model's own shell,
 * so that every gun, mark and level of detail takes it without art of its own. Call it once on a freshly
 * loaded model. Returns the meshes that carry it.
 */
export function paintGunPattern(
  item: CrewItemDefinition,
  meshes: readonly AbstractMesh[],
): Mesh[] {
  const pattern = PATTERNS[readGunLook(item.look).skin];
  if (!pattern) return [];
  const { cell, paint } = pattern;
  const shell = meshes.filter(
    (m): m is Mesh =>
      m instanceof Mesh &&
      m.getTotalVertices() > 0 &&
      !!m.material?.name.startsWith("slot:primary@"),
  );
  const faces: Face[] = [];
  for (const mesh of shell) {
    const p = mesh.getVerticesData("position")!,
      n = mesh.getVerticesData("normal")!,
      indices = mesh.getIndices()!;
    const marks = new Float32Array(p.length);
    if (pattern.over === "shell")
      for (let i = 0; i < p.length; i += 3) {
        // Flat on whichever side of the gun the vertex faces.
        const [u, v] =
          Math.abs(n[i]) > 0.6
            ? [2, 1]
            : Math.abs(n[i + 1]) > 0.6
              ? [2, 0]
              : [0, 1];
        marks.set(
          [p[i + u] / cell, p[i + v] / cell + paint.rows / 2, paint.rows],
          i,
        );
      }
    else
      for (let i = 0; i < indices.length; i += 3) {
        const corners = [indices[i], indices[i + 1], indices[i + 2]];
        const x = p[3 * corners[0]];
        const side = corners.reduce((sum, v) => sum + n[3 * v], 0) / 3;
        if (Math.abs(side) < 0.95 || side * x < 0 || Math.abs(x) < 0.02)
          continue;
        const [y, z] = [1, 2].map((k) => corners.map((v) => p[3 * v + k]));
        faces.push({
          mesh,
          corners,
          x,
          top: Math.max(...y),
          area:
            Math.abs(
              (y[1] - y[0]) * (z[2] - z[0]) - (y[2] - y[0]) * (z[1] - z[0]),
            ) / 2,
        });
      }
    mesh.setVerticesData(PATTERN_ATTRIBUTE, marks, false, 3);
  }
  for (const side of [1, -1]) {
    const plane = flank(faces.filter((f) => f.x * side > 0));
    const base =
      Math.max(...plane.map((f) => f.top)) - EDGE - paint.rows * cell;
    for (const { mesh, corners } of plane) {
      const p = mesh.getVerticesData("position")!,
        marks = mesh.getVerticesData(PATTERN_ATTRIBUTE)!;
      for (const v of corners) {
        marks[3 * v] = p[3 * v + 2] / cell;
        marks[3 * v + 1] = (p[3 * v + 1] - base) / cell;
        marks[3 * v + 2] = paint.rows;
      }
      mesh.setVerticesData(PATTERN_ATTRIBUTE, marks, false, 3);
    }
  }
  for (const material of new Set(shell.map((mesh) => mesh.material)))
    if (material instanceof PBRMaterial) new PatternPaint(material, paint);
  return shell;
}
