/** The lamps and screens of a part that is switched off, has no power or is destroyed are out.
 * All lamps of one colour on a ship are one mesh, so the triangles of such a part are taken out of
 * it and drawn with a dark lens for as long as the part rests. */
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";

/** Lamps of sensors, engines, guns, shields, instruments and stores follow the state of their own machine. */
export const drivesItsLamps = ({ metadata }: AbstractMesh) =>
  !!(
    metadata?.sensorLamp ||
    metadata?.driveSource ||
    metadata?.gunLamp ||
    metadata?.shieldLamp ||
    metadata?.instrumentLamp ||
    metadata?.chargeLamp
  );
/** The other lamps and screens: they go out with the part they stand on. */
export const restsWithPart = (mesh: AbstractMesh) =>
  !drivesItsLamps(mesh) &&
  /^(emit_[abcgw]|scr_|SR_tex_bridge_scr)/.test(mesh.material?.name ?? "");
type Range = { object: string; indexStart: number; indexCount: number };
interface Lamp {
  mesh: Mesh;
  ranges: readonly (Range & { mount: string })[];
  all?: Uint32Array;
  dark?: Mesh;
}

export function offLamps(meshes: readonly AbstractMesh[]) {
  const lamps = meshes.flatMap((mesh): Lamp[] => {
    const ranges = mesh.metadata?.authoredStudy?.placementRanges as
      readonly Range[] | undefined;
    return mesh instanceof Mesh && ranges
      ? [
          {
            mesh,
            ranges: ranges.map((r) => ({
              ...r,
              mount: r.object.replace(/^(?:propulsion|core):/, "mount:"),
            })),
          },
        ]
      : [];
  });
  let shown = "";
  /** Says whether something looks different now. */
  return (off: ReadonlySet<string>) => {
    const key = [...off].sort().join();
    if (key === shown) return false;
    shown = key;
    let changed = false;
    for (const lamp of lamps) {
      const { mesh, ranges } = lamp,
        out = ranges.filter(({ mount }) => off.has(mount));
      if (mesh.isDisposed() || (!out.length && !lamp.all)) continue;
      lamp.dark?.dispose();
      lamp.dark = undefined;
      const all = (lamp.all ??= Uint32Array.from(mesh.getIndices() ?? []));
      const lit = Uint32Array.from(all);
      for (const { indexStart: at, indexCount } of out)
        // Triangles without a surface: the places of the others stay what they were.
        lit.fill(all[at]!, at, at + indexCount);
      mesh.setIndices(lit, null, true);
      changed = true;
      if (out.length) lamp.dark = darkLens(mesh, all, out);
      else lamp.all = undefined;
    }
    return changed;
  };
}

function darkLens(lamp: Mesh, all: Uint32Array, out: readonly Range[]) {
  const from = {
      positions: lamp.getVerticesData("position")!,
      normals: lamp.getVerticesData("normal"),
    },
    data = new VertexData(),
    corners = out.flatMap(({ indexStart: at, indexCount }) => [
      ...all.subarray(at, at + indexCount),
    ]),
    of = (list: ArrayLike<number>) =>
      corners.flatMap((c) => [
        list[c * 3]!,
        list[c * 3 + 1]!,
        list[c * 3 + 2]!,
      ]);
  data.positions = of(from.positions);
  if (from.normals) data.normals = of(from.normals);
  data.indices = corners.map((_, i) => i);
  const mesh = new Mesh("resting-lamps", lamp.getScene());
  data.applyToMesh(mesh);
  mesh.parent = lamp.parent;
  mesh.position.copyFrom(lamp.position);
  mesh.rotation.copyFrom(lamp.rotation);
  mesh.rotationQuaternion = lamp.rotationQuaternion?.clone() ?? null;
  mesh.scaling.copyFrom(lamp.scaling);
  mesh.sideOrientation = lamp.sideOrientation;
  mesh.layerMask = lamp.layerMask;
  mesh.isPickable = false;
  const lens = new PBRMaterial("resting-lens", mesh.getScene());
  lens.albedoColor.set(0.03, 0.035, 0.045);
  lens.metallic = 0.1;
  lens.roughness = 0.45;
  mesh.material = lens;
  mesh.metadata = { role: "equipment" };
  const stop = lamp.onDisposeObservable.addOnce(() => mesh.dispose());
  mesh.onDisposeObservable.addOnce(() => {
    lamp.onDisposeObservable.remove(stop);
    lens.dispose();
  });
  return mesh;
}
