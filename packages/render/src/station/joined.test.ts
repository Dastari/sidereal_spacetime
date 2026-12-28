import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import { pointsOf } from "../compact-geometry";
import { createStationExteriors } from "./exterior";

/** Where a mesh has its triangles, by square metre of the station and height, and their light. */
function spots(meshes: readonly Mesh[], root: Mesh["parent"]) {
  const out = new Map<string, number>();
  for (const mesh of meshes) {
    const { positions, colors, uvs2, indices } = pointsOf(mesh),
      place = mesh.computeWorldMatrix(true);
    expect(mesh.isDescendantOf(root!)).toBe(true);
    const at = new Vector3();
    for (let i = 0; i < indices!.length; i++) {
      const p = indices![i]!;
      Vector3.TransformCoordinatesFromFloatsToRef(
        ...(positions!.slice(p * 3, p * 3 + 3) as unknown as [
          number,
          number,
          number,
        ]),
        place,
        at,
      );
      const key = [
        ...at.asArray().map(Math.round),
        // The paint, and roughly how bright it is.
        ...Array.from(uvs2!.slice(p * 2, p * 2 + 2), (v) =>
          Math.round(v * 1024),
        ),
      ].join();
      out.set(key, (out.get(key) ?? 0) + 1 + colors![p * 4]!);
    }
  }
  return out;
}

it("draws all that can open as one mesh from far above, and apart again before it opens (#766)", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new FreeCamera("camera", new Vector3(110, 215, -70), scene);
  camera.fov = 0.5;
  const outside = createStationExteriors(scene, { glassFadeMs: 0 }),
    pose = {
      ...{ id: "k", planId: "keystone", planRevision: 3 },
      ...{ x: 40, y: -30, heading: 0.4 },
    };
  const show = (height: number, viewer = { x: 5000, y: 0 }) => {
    camera.position.y = height;
    camera.computeWorldMatrix();
    outside.update([pose], { x: 0, y: 0 }, undefined, camera, ...[720, viewer]);
    const drawn = (scene.meshes as Mesh[]).filter(
      (m) => m.isEnabled() && m.layerMask && m.isVisible && m.getTotalIndices(),
    );
    return {
      drawn,
      joined: drawn.find((m) => m.name === "station-exterior:joined"),
    };
  };
  try {
    const before = show(400);
    expect(before.joined).toBeUndefined();
    let now = before;
    // It is put together over many pictures, after the far version.
    for (let i = 0; i < 5000 && !now.joined; i++) now = show(400);
    const { joined } = now,
      root = outside.root("k")!;
    expect(joined).toBeDefined();
    const apart = before.drawn.filter((m) => !now.drawn.includes(m));
    expect(apart.length).toBeGreaterThan(5);
    // The same triangles in the same places, with the same paint and light.
    const was = spots(apart, root),
      is = spots([joined!], root);
    let off = 0,
      all = 0;
    for (const key of new Set([...was.keys(), ...is.keys()])) {
      off += Math.abs((was.get(key) ?? 0) - (is.get(key) ?? 0));
      all += was.get(key) ?? 0;
    }
    expect(off / all).toBeLessThan(0.01);
    const names = (of: { drawn: Mesh[] }) => of.drawn.map((m) => m.name).sort();
    // Near by, under an opened roof and beside open glass each part is itself again.
    expect(show(120).joined).toBeUndefined();
    expect(show(400).joined).toBe(joined);
    outside.setOpenRoofs("k", new Set(["pad-bay-P1"]));
    expect(show(400).joined).toBeUndefined();
    outside.setOpenRoofs("k", new Set());
    show(400);
    expect(show(400).joined).toBe(joined);
    const c = Math.cos(pose.heading),
      s = Math.sin(pose.heading),
      beside = {
        x: pose.x + 100 * c - 160 * s,
        y: pose.y + 100 * s + 160 * c,
      };
    expect(show(400, beside).joined).toBeUndefined();
    show(400);
    show(400);
    expect(names(show(400))).toEqual(names(now));
  } finally {
    outside.dispose();
    engine.dispose();
  }
}, 120_000);
