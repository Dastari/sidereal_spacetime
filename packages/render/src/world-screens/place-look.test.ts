import { expect, test, vi } from "vitest";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import type { StationScreen } from "@sidereal/content/station-screens";
import { FEED_LOOKS } from "./glass";
import { attachScreens } from "./place-screens";

test("a picture has the look of the camera that it comes from, also after a switch", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    screen: StationScreen = {
      ...{ id: "s", deck: 0, room: "r", at: [0, 0, 1], facingDeg: 180 },
      ...{ leanDeg: 0, widthM: 1.6, heightM: 0.9, pixelsWide: 64 },
      ...{ shape: "flat", theme: "plain", hung: false, readM: 3, seeM: 9 },
      // The page of the interface lies over it: no canvas is needed.
      ...{ access: "public", page: "cameras" },
      slots: [{ x: 0, y: 0, w: 1, h: 1, camera: "old", main: true }],
    },
    screens = attachScreens(scene, new TransformNode("place", scene), {
      ...{ owner: { kind: "station", id: "t" }, screens: [screen] },
      ...{ floorM: () => 0, pose: () => undefined, withRoom: () => false },
      ...{ shows: () => true, isLow: () => false, named: () => "" },
      look: (camera) => (camera === "old" ? "phosphor" : "dusk"),
    }),
    camera = new ArcRotateCamera("player", 0, 1, 9, Vector3.Zero(), scene),
    tone = vi.fn();
  const shows = (cameraId: string) => {
    screens.frame({
      ...{ deck: 0, camera, nowMs: 0, dt: 0.1 },
      feeds: [{ screenId: "s", slot: 0, cameraId, state: "live" }],
    });
    const glass = scene.getMaterialByName("world-screen:s:0") as ShaderMaterial;
    vi.spyOn(glass, "setVector3").mockImplementation((name, value) => {
      tone(name, [value.x, value.y, value.z]);
      return glass;
    });
  };
  shows("old");
  shows("new");
  expect(tone).toHaveBeenCalledWith("light", [...FEED_LOOKS.dusk.light]);
  expect(tone).toHaveBeenCalledWith("dark", [...FEED_LOOKS.dusk.dark]);
  tone.mockClear();
  shows("old");
  expect(tone).toHaveBeenCalledWith("light", [...FEED_LOOKS.phosphor.light]);
  screens.dispose();
  engine.dispose();
});

test("a late cut holds the finished picture only until the replacement is ready or access ends", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const camera = new ArcRotateCamera("player", 0, 1, 9, Vector3.Zero(), scene);
  const now = vi.spyOn(performance, "now");
  let built = "a";
  const screens = attachScreens(scene, new TransformNode("place", scene), {
    owner: { kind: "station", id: "t" },
    screens: [
      {
        id: "s",
        deck: 0,
        room: "r",
        at: [0, 0, 1],
        facingDeg: 180,
        leanDeg: 0,
        widthM: 1.6,
        heightM: 0.9,
        pixelsWide: 64,
        shape: "flat",
        theme: "plain",
        hung: false,
        readM: 3,
        seeM: 9,
        access: "public",
        page: "cameras",
        slots: [{ x: 0, y: 0, w: 1, h: 1, camera: "a", main: true }],
      },
    ],
    floorM: () => 0,
    pose: (room) => ({ room, x: 0, y: 0, z: 2, yaw: 0 }),
    withRoom: (room, draw) => room === built && (draw([]), true),
    shows: () => true,
    isLow: () => false,
    named: (id) => id,
    look: () => "colour",
  });
  let time = 0;
  const show = (cameraId: string) => {
    now.mockReturnValue((time += 400));
    screens.frame({
      deck: 0,
      camera,
      nowMs: time,
      dt: 0.1,
      feeds: cameraId
        ? [{ screenId: "s", slot: 0, cameraId, state: "live" }]
        : [],
    });
    return scene
      .getMaterialByName("world-screen:s:0")!
      .getActiveTextures()
      .find((t) => t.name.startsWith("camera-feed:"))?.name;
  };
  try {
    show("a");
    show("a");
    expect(show("a")).toContain("camera-feed:a|");
    expect(screens.pictured("s", "a")).toBe(true);
    expect(show("b")).toContain("camera-feed:a|");
    expect(screens.pictured("s", "b")).toBe(false);
    built = "b";
    show("b");
    show("b");
    expect(show("b")).toContain("camera-feed:b|");
    expect(show("")).toBeUndefined();
    expect(screens.stats().feeds).toBe(0);
  } finally {
    now.mockRestore();
    screens.dispose();
    engine.dispose();
  }
});
