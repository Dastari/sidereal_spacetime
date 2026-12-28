import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { hostedStation } from "@sidereal/sim/station-structure";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createStationGeometry } from "./geometry";
import { createStationTilt, roofCover, viewLean } from "./tilt";

let engine: NullEngine, scene: Scene;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});
const station = hostedStation({
  stationId: "k",
  planId: plan.id,
  planRevision: plan.revision,
})!;
const ROOF_M = plan.deckPitchM - 0.1;
/** One box, 12 triangles, from x, y in the station's frame. */
const box = (x = 0, y = 0, size = 1, height = 1): Mesh => {
  const geometry = createStationGeometry(0);
  geometry.box("primary", [x, y, 0], [x + size, y + size, height]);
  return geometry.build("box", scene)!;
};
const drawn = (mesh: Mesh) =>
  mesh.isVisible ? mesh.subMeshes[0]!.indexCount / 3 : 0;

describe("what the camera can see from where it leans", () => {
  it("pauses during classification and packing without publishing a partial order", () => {
    const tilt = createStationTilt(),
      mesh = box(),
      original = Array.from(mesh.getIndices()!),
      repeat = (indices: number[]) => Array(200).fill(indices).flat();
    mesh.setIndices(new Uint16Array(repeat(original)));
    const before = mesh.getIndices();
    let faces = 0;
    const work = tilt.addSteps(mesh, () => {
      faces++;
      return 0;
    });
    let pauses = 0;
    while (!work.next().done) {
      expect(mesh.getIndices()).toBe(before);
      if (!pauses) expect(faces).toBeLessThanOrEqual(1024);
      pauses++;
    }
    // At least two breaks in each pass over 2,400 triangles.
    expect(pauses).toBeGreaterThanOrEqual(4);
    const single = box();
    tilt.add(single);
    const order = Array.from(single.getIndices()!);
    expect(Array.from(mesh.getIndices()!)).toEqual([
      ...repeat(order.slice(0, 30)),
      ...repeat(order.slice(30)),
    ]);
    tilt.update(0.5, 0);
    tilt.update(0.5, 1000);
    expect(drawn(mesh)).toBe(200 * drawn(single));
  });

  it("never draws an underside from above", () => {
    const tilt = createStationTilt(),
      mesh = box();
    tilt.add(mesh);
    expect(drawn(mesh)).toBe(12);
    // The first step back waits, so that a swinging camera changes little.
    expect(tilt.update(0.5, 0)).toBe(false);
    expect(tilt.update(0.5, 1000)).toBe(true);
    expect(drawn(mesh)).toBe(10);
    expect(tilt.update(0.5, 1100)).toBe(false);
    // From below everything is drawn again, at once.
    expect(tilt.update(2, 1200)).toBe(true);
    expect(drawn(mesh)).toBe(12);
  });

  it("draws a hall no deeper than one can look in under its roof", () => {
    const cover = roofCover(station, "wharf", ROOF_M)!,
      // The wharf reaches from y 128 to its glass at y 138.
      near = cover(140, -137.5, 0, 0),
      deep = cover(140, -129, 0, 0),
      high = cover(140, -129, 4, 0);
    expect(near).toBeCloseTo(Math.atan(0.5 / ROOF_M), 3);
    expect(deep).toBeGreaterThan(near);
    expect(high).toBeGreaterThan(deep);
    // Something large shows as soon as its near edge does.
    expect(cover(140, -129, 0, 3)).toBeLessThan(deep);
    // The glass wall shows its back only to the hall, so to a far gap.
    const outward = cover(140, -137.5, 0, 0, [0, -1]),
      inward = cover(140, -137.5, 0, 0, [0, 1]);
    expect(outward).toBeCloseTo(near, 6);
    expect(inward).toBeGreaterThan(1);
    // What stands above the roof is not under it.
    expect(cover(140, -129, ROOF_M, 0)).toBe(0);
    // One looks into the arrivals hall only through the wharf in front of it.
    expect(
      roofCover(station, "arrivals", ROOF_M)!(134, -120, 0, 0),
    ).toBeGreaterThan(deep);
  });

  it("leaves halls under glass and open bays whole", () => {
    for (const { id, kind, roof } of plan.rooms)
      if (kind !== "room" || roof === "glass")
        expect(roofCover(station, id, ROOF_M), id).toBeUndefined();
    expect(roofCover(station, "atrium", ROOF_M)).toBeUndefined();
  });

  it("sorts what is under a roof by how far in it stands", () => {
    const tilt = createStationTilt(),
      cover = roofCover(station, "wharf", ROOF_M)!,
      front = box(140, 136.5),
      back = box(140, 128.5);
    for (const mesh of [front, back]) tilt.add(mesh, cover);
    tilt.update(0.5, 0);
    tilt.update(0.5, 1000);
    expect(drawn(front)).toBeGreaterThan(0);
    expect(drawn(back)).toBe(0);
    tilt.update(1.4, 1100);
    expect(drawn(back)).toBeGreaterThan(0);
  });

  it("knows the farthest line of sight of a camera", () => {
    const camera = new ArcRotateCamera("c", 1, 0.2, 100, Vector3.Zero(), scene);
    camera.fov = 0.5;
    expect(viewLean(camera, 0)).toBeCloseTo(0.45);
    expect(viewLean(camera, 16 / 9)).toBeGreaterThan(0.65);
    camera.beta = Math.PI - 0.1;
    camera.getViewMatrix(true);
    expect(viewLean(camera, 0)).toBeGreaterThan(Math.PI - 0.1);
  });
});
