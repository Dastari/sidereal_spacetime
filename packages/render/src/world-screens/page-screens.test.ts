import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { canvasPixels } from "@sidereal/content/screen-fit";
import { afterEach, expect, test, vi } from "vitest";
import { SCREEN_GLASS } from "@sidereal/content/station-screen-glass";
import { attachPageScreens, type PageScreen } from "./page-screens";
import { showScreenHurts } from "./screen-hurt";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const run of cleanup.splice(0)) run();
  vi.unstubAllGlobals();
});
const screen = (more: Partial<PageScreen>): PageScreen => ({
  ...{ id: "a", owner: { kind: "station", id: "s" }, deck: 1, room: "r" },
  ...{ at: [3, 2, 1.6], facingDeg: 180, leanDeg: 0, widthM: 1.8 },
  ...{ heightM: 1, pixelsWide: 0, shape: "flat", theme: "plain" },
  ...{ shows: { kind: "page", page: "jobs", about: "" }, brightness: 1 },
  ...{ readM: 3, viewer: "own", mount: "wall" },
  ...more,
});

/** One picture is drawn; then every corner of the grid on the glass has to be found
 * again from where the picture shows it. */
function setup(own: PageScreen, scaling: number) {
  const pen = new Proxy({}, { get: () => () => ({ width: 1 }) });
  vi.stubGlobal("document", {
    createElement: () => ({ width: 1, height: 1, getContext: () => pen }),
    removeEventListener() {},
  });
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
  const engine = new NullEngine({
    ...{ renderWidth: 1366, renderHeight: 768, textureSize: 512 },
    ...{ deterministicLockstep: false, lockstepMaxSteps: 4 },
  });
  engine.setHardwareScalingLevel(scaling);
  const scene = new Scene(engine),
    camera = new ArcRotateCamera(
      "camera",
      ...([1.9, 0.95, 5.2, new Vector3(3.1, 1.2, -2.2), scene] as const),
    ),
    // The ship or station lies and turns somewhere in the world.
    parent = new TransformNode("place", scene);
  camera.fov = 0.5;
  parent.position.set(0.4, 0.2, -0.3);
  parent.rotation.y = 0.2;
  const pages = attachPageScreens(scene, parent, {
    elevationM: () => 0,
    drawing: () => ({ paint: () => undefined }),
  });
  cleanup.push(() => {
    scene.dispose();
    engine.dispose();
  });
  pages.frame({
    ...{ list: [own], screen: (at: PageScreen) => at, camera, nowMs: 0 },
    inView: () => true,
  });
  scene.render();
  const seen = camera.getTransformationMatrix().clone(),
    mesh = scene.meshes.find(({ name }) => name === "page-screen:a:page")!,
    world = mesh.getWorldMatrix(),
    at = mesh.getVerticesData("position")!,
    uv = mesh.getVerticesData("uv")!;
  /** Where the picture shows this part of the page, 0..1. */
  const shown = (u: number, v: number) => {
    const pieces = at.length / 6 - 1,
      i = Math.min(pieces - 1, Math.floor(u * pieces)),
      part = u * pieces - i,
      corner = (n: number) => Vector3.FromArray(at, n * 3),
      // Two corners stand above each other: the lower one first.
      [low, high] = uv[i * 4 + 1]! < 0.5 ? [0, 1] : [1, 0],
      side = (n: number) =>
        Vector3.Lerp(corner(i * 2 + n), corner(i * 2 + 2 + n), part),
      p = Vector3.TransformCoordinates(
        Vector3.TransformCoordinates(
          Vector3.Lerp(side(high), side(low), v),
          world,
        ),
        seen,
      );
    return [(p.x + 1) / 2, (1 - p.y) / 2] as const;
  };
  return { pages, camera, shown };
}

test.each([
  ["on a wall", {}],
  [
    "flat on a table",
    {
      leanDeg: 90,
      facingDeg: 191,
      widthM: 0.17,
      heightM: 0.124,
      mount: "built",
    },
  ],
  [
    "small till",
    { leanDeg: 32.275, widthM: 0.19, heightM: 0.17, mount: "built" },
  ],
  ["leaning on a desk", { leanDeg: 18, facingDeg: 205, mount: "desk" }],
  ["bent", { shape: "curved", facingDeg: 160, leanDeg: 6 }],
] as [string, Partial<PageScreen>][])(
  "the pointer meets the pixel that the picture shows there: %s",
  (_, more) => {
    for (const scaling of [0.5, 1, 1.7]) {
      const own = screen(more),
        { pages, camera, shown } = setup(own, scaling),
        { width: w, height: h } = canvasPixels(own, "use");
      // The camera goes on, and the picture on the monitor is still the old one.
      camera.alpha += 0.05;
      camera.getViewMatrix(true);
      let checked = 0;
      for (let u = 0.01; u < 1; u += 0.07)
        for (let v = 0.01; v < 1; v += 0.07) {
          const hit = pages.point(...shown(u, v))!;
          expect(hit.id).toBe("a");
          expect(Math.abs(hit.x - u * w)).toBeLessThan(1);
          expect(Math.abs(hit.y - v * h)).toBeLessThan(1);
          checked++;
        }
      expect(checked).toBe(225);
      for (const u of [0, 1])
        for (const v of [0, 1]) {
          const hit = pages.point(...shown(u, v))!;
          expect(hit.x).toBeGreaterThanOrEqual(0);
          expect(hit.y).toBeGreaterThanOrEqual(0);
          expect(hit.x).toBeLessThan(w);
          expect(hit.y).toBeLessThan(h);
          expect(Math.hypot(hit.x - u * w, hit.y - v * h)).toBeLessThan(1);
        }
      // Beside it: nothing, unless a press that began there is held.
      expect(pages.point(...shown(1.05, 0.5))).toBeUndefined();
      expect(pages.point(...shown(1.05, 0.5), "a")!.x).toBeGreaterThan(w);
    }
  },
);

/** Points of a circle of a page or picture, on the glass, metres from its middle. */
const circle = (
  size: { width: number; height: number },
  glass: { widthM: number; heightM: number },
) =>
  Array.from({ length: 24 }, (_, i) => {
    const turn = (i / 24) * Math.PI * 2,
      r = Math.min(size.width, size.height) * 0.4;
    return Math.hypot(
      ((Math.cos(turn) * r) / size.width) * glass.widthM,
      ((Math.sin(turn) * r) / size.height) * glass.heightM,
    );
  });
const round = (radii: number[]) => Math.max(...radii) / Math.min(...radii) - 1;
test("a circle of a page is a circle on the glass", () => {
  for (const [id, glass] of Object.entries(SCREEN_GLASS))
    for (const use of ["room", "use"] as const)
      expect(round(circle(canvasPixels(glass, use), glass)), id).toBeLessThan(
        0.01,
      );
});

test("a large panel turned away cannot capture live input", () => {
  expect(setup(screen({}), 1).pages.high("a")).toBeGreaterThan(0);
  expect(setup(screen({ facingDeg: 0 }), 1).pages.high("a")).toBe(0);
});

test.each(["station", "ship"] as const)(
  "turning around a %s display keeps public and interactive scales fixed",
  (kind) => {
    const owner = { kind, id: "s" };
    const front = setup(screen({ owner }), 1).pages.high("a");
    expect(front).toBeGreaterThan(0);
    for (const facingDeg of [145, 210, 245]) {
      const panel = screen({ owner, facingDeg, viewer: "nobody" });
      expect(setup(panel, 1).pages.high("a")).toBeCloseTo(front, 8);
      expect(panel.highPx).toBeCloseTo(front * 768, 5);
    }
  },
);

test("a broken display is dark from as far as its painted light is seen, and only while it is broken", () => {
  // The display of a machine, 0.1 m high.
  const own = screen({ mount: "built", widthM: 0.29, heightM: 0.1 }),
    { pages, camera } = setup(own, 1),
    scene = camera.getScene(),
    look = (radius: number, stage?: 2 | 3) => {
      showScreenHurts(
        scene,
        new Map(
          stage
            ? [["a", { stage, u: 0.5, v: 0.5, atMs: Date.now() - 5000 }]]
            : [],
        ),
      );
      camera.radius = radius;
      camera.getViewMatrix(true);
      const frame = () =>
        pages.frame({
          ...{ list: [own], screen: (at: PageScreen) => at, camera },
          ...{ nowMs: 100, inView: () => true },
        });
      frame();
      // It went out long ago: the picture rests.
      if (stage === 3) expect(frame()).toBe(false);
      return scene.meshes
        .filter(({ parent }) => parent?.name === "page-screen:a")
        .map(({ name }) => name)
        .filter((name) => /page$|housing/.test(name));
    };
  const page = "page-screen:a:page",
    inside = "page-screen housing";
  expect(look(5)).toEqual([page]);
  // Too small to read there: only the paint of the machine is left.
  expect(look(25)).toEqual([]);
  expect(look(25, 2)).toEqual([]);
  expect(look(25, 3).sort()).toEqual([inside, page].sort());
  expect(look(5, 3).sort()).toEqual([inside, page].sort());
  expect(look(5)).toEqual([page]);
});
