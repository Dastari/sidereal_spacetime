import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { stationStructure } from "@sidereal/sim/station-structure";
import { createStationExteriors } from "./exterior";

const pose = {
  id: "k",
  planId: "keystone",
  planRevision: 3,
  x: 0,
  y: 0,
  heading: 0,
};
const plan = stationStructure(pose.planId, pose.planRevision)!.plan;
const pad = plan.berths.find((b) => b.id === "P1")!;
const closed = new Set<string>();
function setup() {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const camera = new FreeCamera("flight", new Vector3(0, 200, 0), scene);
  const view = createStationExteriors(scene, { glassFadeMs: 0 });
  const show = (x = 290) =>
    view.update([pose], { x: 0, y: 0 }, undefined, camera, 720, { x, y: -3 });
  show();
  const rooms = () =>
    scene.transformNodes.filter((n) => n.name.startsWith("station-room:"));
  const reveal = () => {
    view.setOpenRoofs("k", new Set([pad.room]));
    view.setHangar("k", {
      room: pad.hangar!,
      liftM: 5,
      dark: false,
      alone: false,
    });
    show(29.875);
    return rooms()
      .filter((r) => r.isEnabled())
      .flatMap((r) =>
        r
          .getChildMeshes()
          .map((m) => [
            m.name,
            m.getTotalVertices(),
            m.getTotalIndices(),
            m.isEnabled(),
          ]),
      )
      .sort();
  };
  return { view, rooms, reveal, engine };
}
it("keeps prepared rooms dark until their own roof, glass or pad opens", () => {
  const cold = setup(),
    expected = cold.reveal();
  cold.engine.dispose();
  const { view, rooms, reveal, engine } = setup();
  try {
    for (let i = 0; i < 300; i++) view.setOpenRoofs("k", closed, "P1");
    const warm = rooms().filter((r) => !r.isEnabled());
    expect(warm.map((r) => r.name)).toEqual(
      expect.arrayContaining([
        "station-room:" + pad.room,
        "station-room:" + pad.hangar,
        "station-room:atrium",
      ]),
    );
    expect(view.roomsSeen("k").size).toBe(0);
    expect(view.floorSeen("k", pad.room)).toBe(false);
    expect(
      warm.every((r) => r.getChildMeshes().every((m) => !m.isEnabled())),
    ).toBe(true);
    expect(reveal()).toEqual(expected);
    for (const root of warm) expect(root.isEnabled()).toBe(true);
  } finally {
    engine.dispose();
  }
});
it("continues the same room when the pilot arrives mid-build", () => {
  const { view, rooms, reveal, engine } = setup();
  try {
    let clock = 0;
    const timer = vi
      .spyOn(performance, "now")
      .mockImplementation(() => ++clock);
    view.setOpenRoofs("k", closed, "P1");
    timer.mockRestore();
    const bay = rooms().find((r) => r.name === "station-room:" + pad.room)!;
    expect(bay.isEnabled()).toBe(false);
    expect(bay.getChildMeshes()).toHaveLength(0);
    view.setOpenRoofs("k", closed);
    expect(bay.isEnabled()).toBe(false);
    reveal();
    expect(rooms().filter((r) => r.name === bay.name)).toEqual([bay]);
    expect(bay.isEnabled()).toBe(true);
    expect(bay.getChildMeshes().length).toBeGreaterThan(0);
  } finally {
    vi.restoreAllMocks();
    engine.dispose();
  }
});
