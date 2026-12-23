import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { ARSENAL_PARTS } from "@sidereal/content/crew-arsenal";
import { SHIP_THEMES, type ShipTheme } from "@sidereal/content/ship-themes";
import { bakePattern, PatternPaint } from "../surface-pattern";

/** Crew models are built on a grid of 32 voxels to a metre, and face -Z in the rest pose. */
const VOXEL = 1 / 32;

/** Index ranges of the triangles in the given paint slots. */
function paintedRanges(mesh: Mesh, slots: readonly string[]) {
  const spans: [string, number][] | undefined =
    mesh.material?.metadata?.gltf?.extras?.crewPaint;
  const indices = mesh.getIndices();
  if (!spans || !indices) return [];
  const allowed: [number, number][] = [];
  let from = 0;
  for (const [slot, count] of spans) {
    if (slots.includes(slot)) allowed.push([from, from + count]);
    from += count;
  }
  const ranges: { start: number; count: number }[] = [];
  for (let at = 0; at < indices.length; at += 3) {
    const v = indices[at];
    if (!allowed.some(([low, high]) => v >= low && v < high)) continue;
    const last = ranges.at(-1);
    if (last && last.start + last.count === at) last.count += 3;
    else ranges.push({ start: at, count: 3 });
  }
  return ranges;
}

/**
 * The faction's check band on an issued garment, worked out from the rest pose so that it moves with
 * the cloth. Call it once on freshly loaded meshes, before the garment is attached. Returns the
 * meshes that carry it; other garments are left alone.
 */
export function paintCheckBand(id: string, meshes: readonly AbstractMesh[]) {
  const { check, issue } = ARSENAL_PARTS[id] ?? {};
  // Not every faction has ships of its own.
  const themes: Readonly<Partial<Record<string, ShipTheme>>> = SHIP_THEMES;
  const pattern = issue && themes[issue]?.pattern;
  if (!check || !pattern) return [];
  const { rows } = pattern;
  const base = check.bottom * VOXEL,
    cell = ((check.top - check.bottom) * VOXEL) / rows;
  const along = (check.along ?? 4) * VOXEL,
    up = (check.up ?? 1.8) * VOXEL;
  const marked = bakePattern(
    meshes.flatMap((mesh) =>
      mesh instanceof Mesh
        ? [{ mesh, painted: paintedRanges(mesh, check.slots) }]
        : [],
    ),
    ({ centre, normal: [x, y, z] }) => {
      if (
        Math.abs(y) > 0.75 ||
        (check.look === "front" && z > -0.8) ||
        (check.look === "arms" && Math.abs(centre[0]) < 7.5 * VOXEL)
      )
        return undefined;
      const flat = Math.hypot(x, z);
      const line = [z / flat, 0, -x / flat] as const;
      return {
        id: line.map((v) => v.toFixed(1)).join(),
        along: line,
        up: [0, 1, 0],
        base,
        rows,
        cell,
      };
    },
    {
      along,
      up,
      area: along * up,
      solid: check.solid ?? 0.55,
      exposed: check.exposed ?? 0.6,
      // A garment has no long side, so one good plate is enough.
      run: 0,
      gap: 0,
    },
  );
  for (const material of new Set(marked.map((mesh) => mesh.material)))
    if (material instanceof PBRMaterial) new PatternPaint(material, pattern);
  return marked;
}
