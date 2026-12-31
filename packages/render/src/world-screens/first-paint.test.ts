import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, test, vi } from "vitest";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { quietMeshes } from "../shader-keeping";
import { attachPageScreens, type PageScreen } from "./page-screens";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const run of cleanup.splice(0)) run();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const screen = (id: string, more: Partial<PageScreen> = {}): PageScreen => ({
  ...{ id, owner: { kind: "station", id: "s" }, deck: 1, room: "r" },
  ...{ at: [0, 0, 1], facingDeg: 180, leanDeg: 0, widthM: 1.8, heightM: 1 },
  ...{ pixelsWide: 0, shape: "flat", theme: "plain", brightness: 1 },
  ...{ shows: { kind: "page", page: "jobs", about: "" }, readM: 3 },
  ...{ viewer: "nobody", mount: "wall" },
  ...more,
});
function setup(paint: (id: string) => void) {
  const pen = new Proxy({}, { get: () => () => ({ width: 1 }) });
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(
        public width: number,
        public height: number,
      ) {}
      getContext = () => pen;
    },
  );
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new ArcRotateCamera(
      ...(["player", 1.57, 1.2, 6, new Vector3(0, 1, 0), scene] as const),
    ),
    pages = attachPageScreens(scene, new TransformNode("place", scene), {
      elevationM: () => 0,
      drawing: ({ id }) => ({
        paint(_, { width, height }) {
          paint(id);
          return { x: 0, y: 0, w: width, h: height };
        },
      }),
    });
  camera.getViewMatrix(true);
  camera.getTransformationMatrix();
  cleanup.push(() => {
    pages.dispose();
    scene.dispose();
    engine.dispose();
  });
  /** Whose state was asked for. */
  const asked: string[] = [],
    now = (at: PageScreen) => (asked.push(at.id), at);
  let frameId = 0;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frameId);
  return {
    scene,
    asked,
    frame: (
      list: PageScreen[],
      inView: (at: PageScreen) => boolean = () => true,
    ) => {
      frameId++;
      return pages.frame({
        ...{ list, screen: now, camera, nowMs: 0, inView },
      });
    },
  };
}
const canvases = (scene: Scene) =>
  scene.textures
    .map(({ name }) => name)
    .filter((name) => name.startsWith("page-screen:"));

test("a page that nobody can read has no canvas: the loading screen would wait for it", () => {
  const painted: string[] = [],
    { scene, frame } = setup((id) => painted.push(id)),
    // Behind the camera, too far away, and switched off.
    list = [
      screen("near"),
      screen("behind", { at: [0, -40, 1] }),
      screen("back", { facingDeg: 0 }),
      screen("edge", { facingDeg: 90 }),
      screen("far", { at: [0, 900, 1] }),
      screen("off", { shows: { kind: "off" } }),
    ];
  frame(list);
  expect(painted).toEqual(["near"]);
  expect(canvases(scene)).toEqual(["page-screen:near"]);
});

test("many pages that change at once are painted over some frames, the one in use at once", () => {
  let clock = 0,
    painted: string[] = [];
  const { frame } = setup((id) => {
    painted.push(id);
    clock += 0.1;
  });
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  const ids = ["a", "b", "c", "d", "e"],
    list = [...ids.map((id) => screen(id)), screen("own", { viewer: "own" })],
    frames = [0, 1, 2, 3, 4].map(() => {
      painted = [];
      frame(list);
      return painted;
    });
  expect(frames).toEqual([
    ["own", "a"],
    ["own", "b"],
    ["own", "c"],
    ["own", "d"],
    ["own", "e"],
  ]);
});

test("a distant page owns no scene resources and wakes on return", () => {
  const painted: string[] = [];
  const { scene, asked, frame } = setup((id) => painted.push(id));
  const near = screen("reader"),
    far = screen("reader", { at: [0, 900, 1] });
  frame([far]);
  expect(scene.meshes).toHaveLength(0);
  expect(asked).toEqual([]);
  frame([near]);
  expect(canvases(scene)).toHaveLength(1);
  frame([far]);
  expect(scene.meshes).toHaveLength(0);
  expect(canvases(scene)).toHaveLength(0);
  frame([near]);
  expect(painted).toEqual(["reader", "reader"]);
});

test("the quiet housing has the same material and vertex data as a desk", () => {
  const { scene, frame } = setup(() => {});
  const parent = scene.getTransformNodeByName("place")!;
  parent.setEnabled(false);
  expect(
    quietMeshes(scene).some((m) => m.name === "page-screen housing sample"),
  ).toBe(false);
  parent.setEnabled(true);
  const sample = quietMeshes(scene).find(
    (m) => m.name === "page-screen housing sample",
  ) as Mesh;
  expect(sample.isEnabled()).toBe(false);
  frame([screen("till", { mount: "desk" })]);
  const live = scene.getMeshByName("page-screen housing") as Mesh;
  expect(sample.material).toBe(live.material);
  expect(sample.getVerticesDataKinds().sort()).toEqual(
    live.getVerticesDataKinds().sort(),
  );
  expect(sample.metadata.role).toBe(live.metadata.role);
  frame([]);
  expect(sample.isEnabled()).toBe(false);
});

test("a till too small to read keeps its housing, and a glass of a wall panel goes", () => {
  const painted: string[] = [],
    { scene, frame } = setup((id) => painted.push(id)),
    // About four pixels high.
    small = { widthM: 0.08, heightM: 0.08 },
    names = () => scene.meshes.map(({ name }) => name);
  frame([screen("till", { ...small, mount: "desk" })]);
  expect(names()).toContain("page-screen housing");
  expect(painted).toEqual([]);
  expect(canvases(scene)).toHaveLength(0);
  frame([screen("panel", { ...small, mount: "panel" })]);
  expect(names()).toEqual([]);
  // About eight: still not to be read, but it has light.
  const lit = { widthM: 0.16, heightM: 0.16 };
  frame([
    screen("till", { ...lit, mount: "desk" }),
    screen("panel", { ...lit, mount: "panel" }),
  ]);
  expect(painted).toEqual(["till"]);
});

test("a disabled room takes no turns and its pages catch up two at a time", () => {
  const painted: string[] = [];
  const { scene, frame } = setup((id) => painted.push(id));
  vi.spyOn(performance, "now").mockReturnValue(0);
  const parent = scene.getTransformNodeByName("place")!;
  const list = ["a", "b", "c"].map((id) => screen(id));
  parent.setEnabled(false);
  frame(list);
  expect(painted).toEqual([]);
  parent.setEnabled(true);
  frame(list);
  expect(painted).toEqual(["a", "b"]);
  frame(list);
  expect(painted).toEqual(["a", "b", "c", "a"]);
});

test("a screen on a cut wall hides without destroying its canvas and skips full-scene dirty scans", () => {
  const painted: string[] = [];
  const { scene, frame } = setup((id) => painted.push(id));
  const panel = screen("cut-panel", { mount: "wall" });
  // Spy on scene.meshes reads during screen material creation/disposal via ShaderMaterial.
  let dirtyScans = 0;
  frame([panel]);
  expect(painted).toEqual(["cut-panel"]);
  const canvasBefore = canvases(scene);
  const pageMeshBefore = scene.getMeshByName("page-screen:cut-panel:page")!;
  expect(pageMeshBefore.isEnabled()).toBe(true);
  // Hide behind a cut wall: stays alive and disabled without destroying canvas.
  frame([panel], () => false);
  expect(pageMeshBefore.isDisposed()).toBe(false);
  expect(pageMeshBefore.isEnabled()).toBe(false);
  expect(canvases(scene)).toEqual(canvasBefore);
  // Wall rises again: re-enables the exact same mesh without re-creating.
  frame([panel], () => true);
  expect(pageMeshBefore.isDisposed()).toBe(false);
  expect(pageMeshBefore.isEnabled()).toBe(true);
  expect(scene.getMeshByName("page-screen:cut-panel:page")).toBe(
    pageMeshBefore,
  );
  // Adding a second screen must not trigger _markAllSubMeshesAsDirty across scene meshes.
  const panel2 = screen("cut-panel-2", { mount: "wall", at: [2, 0, 1] });
  const origForEach = Array.prototype[Symbol.iterator];
  const meshesRef = scene.meshes;
  const spy = vi.spyOn(meshesRef, Symbol.iterator).mockImplementation(function (
    this: typeof meshesRef,
  ) {
    dirtyScans++;
    return origForEach.call(this);
  });
  frame([panel, panel2], () => true);
  // Only our own setup/babylon internal hooks, never material setup scans.
  spy.mockRestore();
  expect(dirtyScans).toBeLessThanOrEqual(1);
});
