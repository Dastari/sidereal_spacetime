import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import "@babylonjs/core/Materials/standardMaterial";
import { Scene } from "@babylonjs/core/scene";
import { createPlanetNight } from "./environment/planet-night";
import { createWebGPUPipelinePrewarm } from "./webgpu-pipeline-prewarm";
import {
  createTargetView,
  holdsPile,
  isPartOf,
  leftOut,
  placeOnScreen,
  underPanels,
} from "./target-view";

it("takes the parts of the target, not the sky around it or its neighbour", () => {
  const gate = { x: 100, y: 0, z: 0, radius: 50 };
  expect(isPartOf(gate, { x: 120, y: 5, z: 10 }, 20)).toBe(true);
  expect(isPartOf(gate, { x: 100, y: 0, z: 0 }, 5000)).toBe(false);
  expect(isPartOf(gate, { x: 220, y: 0, z: 0 }, 10)).toBe(false);
});

it("leaves out the sky and the signs that show a pilot the way, not the station", () => {
  expect(leftOut("nebula-bank")).toBe(true);
  expect(leftOut("station-berth-numbers")).toBe(true);
  expect(leftOut("station-lane-gates")).toBe(false);
  // Black all over the picture while the ship stands in its hangar.
  expect(leftOut("station-surround")).toBe(true);
});

it("shows a wreck although all wrecks of a livery are one mesh", () => {
  expect(holdsPile("salvage", "salvage-hull")).toBe(true);
  expect(holdsPile("ship", "salvage-hull")).toBe(false);
  expect(holdsPile("salvage", "prefab-ship-hull")).toBe(false);
});

it("puts the picture where the window has its hole, also when it is scrolled", () => {
  const screen = { w: 1000, h: 500 },
    at = { x: 100, y: 50, w: 200, h: 100 },
    whole = placeOnScreen(at, at, screen)!;
  // The layer maps the whole screen to [0, 1] from the bottom left; the picture must span its box.
  const u = (x: number) => (x / screen.w) * whole.u.scale + whole.u.offset,
    v = (y: number) => (1 - y / screen.h) * whole.v.scale + whole.v.offset;
  expect([u(100), u(300), v(150), v(50)].map((n) => +n.toFixed(9))).toEqual([
    0, 1, 0, 1,
  ]);
  const half = placeOnScreen(at, { x: 0, y: 100, w: 400, h: 300 }, screen)!;
  expect(half.scale.y).toBeCloseTo(whole.scale.y / 2);
  expect(half.v).toEqual(whole.v);
  expect(
    placeOnScreen(at, { x: 0, y: 200, w: 400, h: 100 }, screen),
  ).toBeUndefined();
});

it("lies over the aim lines and under the panels", () => {
  const own = { name: "target-view" },
    layers = [
      { name: "last-picture" },
      { name: "game-interface-marks" },
      { name: "game-interface" },
      own,
    ];
  underPanels(layers, own);
  expect(layers.map(({ name }) => name)).toEqual([
    "last-picture",
    "game-interface-marks",
    "target-view",
    "game-interface",
  ]);
  const alone = [{ name: "other" }, own];
  underPanels(alone, own);
  expect(alone[0]).toBe(own);
});

it("shows the chosen ship alone, also when others touch it", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new ArcRotateCamera("game", 0, 1, 20, Vector3.Zero(), scene),
    ship = (name: string, x: number, metadata?: object) => {
      const root = new TransformNode(name, scene),
        inner = new TransformNode("full", scene),
        hull = CreateBox(`hull of ${name}`, { size: 8 }, scene);
      root.metadata = metadata ?? null;
      root.position.x = x;
      inner.parent = root;
      hull.parent = inner;
      return root;
    },
    own = ship("own", 0);
  ship("target", 9, { remoteShipId: "a" });
  ship("neighbour", 18, { remoteShipId: "b" });
  CreateBox("hit", { size: 1 }, scene).position.x = 9;
  scene.render();
  const box = { x: 0, y: 0, w: 60, h: 40 },
    view = createTargetView(
      ...([scene, camera] as const),
      () => ({ x: 9, y: 0, z: 0, radius: 12 }),
      undefined,
      () => own,
    ),
    seen = (key: string, now: number) => {
      expect(view.show(key, box, box)).toBe(true);
      view.frame(now);
      return scene.customRenderTargets[0]!.renderList!.map((m) => m.name);
    };
  engine.getRenderingCanvasClientRect = () =>
    ({ width: 512, height: 256 }) as DOMRect;
  expect(seen("space:ship:a", 0)).toEqual(["hull of target", "hit"]);
  // Nor are ships a part of the rock behind them.
  expect(seen("space:asteroid:r", 5000)).toEqual(["hit"]);
  engine.dispose();
});

it("shows the outside of a station that the scene hides from a ship in its hangar", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new ArcRotateCamera("game", 0, 1, 20, Vector3.Zero(), scene),
    station = new TransformNode("station", scene),
    outside = new TransformNode("outside", scene),
    hull = CreateBox("hull", { size: 20 }, scene);
  outside.parent = station;
  hull.parent = outside;
  scene.render();
  outside.setEnabled(false);
  // It has risen round the ship since it was drawn last.
  station.position.set(200, 15, 0);
  const box = { x: 0, y: 0, w: 60, h: 40 },
    view = createTargetView(
      scene,
      camera,
      () => ({ x: 200, y: 15, z: 0, radius: 20 }),
      () => outside,
    );
  engine.getRenderingCanvasClientRect = () =>
    ({ width: 512, height: 256 }) as DOMRect;
  expect(view.show("space:station:k", box, box)).toBe(true);
  view.frame(0);
  const picture = scene.customRenderTargets[0]!,
    drawn: boolean[] = [];
  expect(picture.renderList!.map(({ name }) => name)).toEqual(["hull"]);
  picture.onBeforeRenderObservable.add(() => drawn.push(outside.isEnabled()));
  scene.render();
  expect(drawn).toEqual([true]);
  // The game's own picture never has it.
  expect(outside.isEnabled()).toBe(false);
  engine.dispose();
});

it("opens the card before preparing the picture and only waits for its first draw", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new ArcRotateCamera("game", 0, 1, 20, Vector3.Zero(), scene),
    gate = CreateBox("gate", {}, scene),
    box = { x: 0, y: 0, w: 60, h: 40 },
    view = createTargetView(scene, camera, () => ({
      x: 0,
      y: 0,
      z: 0,
      radius: 5,
    })),
    prewarm = createWebGPUPipelinePrewarm(scene);
  Object.defineProperty(engine, "isStencilEnable", { value: true });
  engine.getRenderingCanvasClientRect = () =>
    ({ width: 512, height: 256 }) as DOMRect;
  Object.assign(prewarm, { supported: true });
  const ready = vi.spyOn(prewarm, "ensureTargetReady").mockReturnValue(false);

  expect(view.show("space:gate:a", box, box)).toBe(true);
  expect(scene.getCameraByName("target-view")).toBeNull();
  view.frame(0);
  expect(ready.mock.calls[0]![0][0]).toBe(gate);
  const picture = ready.mock.calls[0]![1];
  expect(picture.renderTarget?._generateStencilBuffer).toBe(true);
  expect(scene.customRenderTargets).toHaveLength(0);
  expect(gate.isEnabled()).toBe(true);

  ready.mockReturnValue(true);
  view.frame(16);
  expect(scene.customRenderTargets[0]).toBe(picture);
  ready.mockReturnValue(false);
  view.frame(1200);
  expect(ready).toHaveBeenCalledTimes(2);
  expect(scene.customRenderTargets[0]).toBe(picture);

  view.show("space:gate:b", box, box);
  view.frame(1216);
  expect(scene.customRenderTargets).toHaveLength(0);
  view.hide();
  view.frame(1232);
  expect(scene.getCameraByName("target-view")).toBeNull();
  prewarm.dispose();
  engine.dispose();
});

it.each([
  {
    label: "ultrawide 2752x991 with 2:1 box",
    sw: 2752,
    sh: 991,
    bw: 312,
    bh: 150,
  },
  {
    label: "ultrawide 2752x991 with 1:1 box",
    sw: 2752,
    sh: 991,
    bw: 180,
    bh: 180,
  },
  {
    label: "1080p 1920x1080 with 2:1 box",
    sw: 1920,
    sh: 1080,
    bw: 312,
    bh: 150,
  },
  { label: "phone 390x844 with 2:1 box", sw: 390, sh: 844, bw: 312, bh: 150 },
  { label: "phone 390x844 with 1:1 box", sw: 390, sh: 844, bw: 150, bh: 150 },
])(
  "keeps a sphere round and frames every target kind ($label)",
  ({ sw, sh, bw, bh }) => {
    const engine = new NullEngine({
        renderWidth: sw,
        renderHeight: sh,
        textureSize: 512,
        deterministicLockstep: false,
        lockstepMaxSteps: 1,
      }),
      scene = new Scene(engine),
      camera = new ArcRotateCamera("game", 0, 1, 90, Vector3.Zero(), scene);
    scene.useRightHandedSystem = true;
    engine.getRenderingCanvasClientRect = () =>
      ({ width: sw, height: sh }) as DOMRect;
    CreateBox("subject", { size: 10 }, scene);

    const radius = 36;
    const view = createTargetView(scene, camera, () => ({
      x: 0,
      y: 0,
      z: 0,
      radius,
    }));
    const box = { x: 12, y: 80, w: bw, h: bh };

    // Check roundness using the eye's actual forced projection matrix (as ObjectRenderer.initRender uses).
    expect(view.show("space:body:planet", box, box)).toBe(true);
    view.frame(0);
    const picture = scene.customRenderTargets[0]!;
    const eye = picture.activeCamera!;
    const vp = eye.getViewMatrix(true).multiply(eye.getProjectionMatrix(true));
    const at = (point: Vector3) => {
      const p = Vector3.TransformCoordinates(point, vp);
      return [(p.x * bw) / 2, (p.y * bh) / 2] as const;
    };
    const [cx, cy] = at(Vector3.Zero());
    const [rx] = at(eye.getDirection(Vector3.Right()).scale(radius));
    const [, uy] = at(eye.getDirection(Vector3.Up()).scale(radius));
    expect(Math.abs(rx - cx) / Math.abs(uy - cy)).toBeCloseTo(1, 3);

    // Check framing across all target kinds: whole target visible (<= 0.96 of box) and not tiny (>= 0.30).
    const kinds = ["body", "ship", "station", "gate", "salvage"] as const;
    kinds.forEach((kind, idx) => {
      expect(view.show(`space:${kind}:t${idx}`, box, box)).toBe(true);
      view.frame((idx + 1) * 5000);
      const tEye = scene.customRenderTargets[0]!.activeCamera!;
      const tVp = tEye
        .getViewMatrix(true)
        .multiply(tEye.getProjectionMatrix(true));
      const rightNdc = Math.abs(
        Vector3.TransformCoordinates(
          tEye.getDirection(Vector3.Right()).scale(radius),
          tVp,
        ).x,
      );
      const upNdc = Math.abs(
        Vector3.TransformCoordinates(
          tEye.getDirection(Vector3.Up()).scale(radius),
          tVp,
        ).y,
      );
      // Horizontal extent (ships/stations can span full radius horizontally) must never clip.
      expect(rightNdc).toBeLessThanOrEqual(0.96);
      // Vertical extent for spherical bodies/gates/salvage must never clip.
      if (kind === "body" || kind === "gate" || kind === "salvage") {
        expect(upNdc).toBeLessThanOrEqual(0.96);
      }
      // Target must remain clearly visible, not tiny.
      expect(Math.max(rightNdc, upNdc)).toBeGreaterThanOrEqual(0.35);
    });

    view.dispose();
    engine.dispose();
  },
);

it("includes a planet's night shade, re-aims it for the target eye, and restores it after unbind", () => {
  const engine = new NullEngine({
      renderWidth: 2752,
      renderHeight: 991,
      textureSize: 512,
      deterministicLockstep: false,
      lockstepMaxSteps: 1,
    }),
    scene = new Scene(engine),
    camera = new ArcRotateCamera("game", 0, 1, 120, Vector3.Zero(), scene),
    planet = new TransformNode("planet:ice", scene);
  planet.position.set(10, -80, 0);
  planet.scaling.setAll(36);
  const globe = CreateBox("globe", { size: 1 }, scene);
  globe.parent = planet;
  const night = createPlanetNight(scene, "ice", planet, false, "ice-r026");
  // Main camera sees the planet from straight above.
  const mainCamPos = new Vector3(10, 120, 0);
  night.update(mainCamPos, new Vector3(0, 0.6, 0.8).normalize());
  scene.render();
  const mainNightPos = night.mesh.position.clone();
  const mainNightScale = night.mesh.scaling.x;

  const box = { x: 12, y: 80, w: 312, h: 150 },
    view = createTargetView(scene, camera, () => ({
      x: 10,
      y: -80,
      z: 0,
      radius: 36,
    }));
  engine.getRenderingCanvasClientRect = () =>
    ({ width: 2752, height: 991 }) as DOMRect;
  expect(view.show("space:body:ice", box, box)).toBe(true);
  view.frame(0);
  const picture = scene.customRenderTargets[0]!;
  expect(picture.renderList).toContain(night.mesh);

  let posDuringBind: Vector3 | undefined;
  picture.onBeforeRenderObservable.add(() => {
    posDuringBind = night.mesh.position.clone();
  });
  scene.render();

  // During the target-view pass, the night shade aimed toward the target-view eye (tilted, not straight up).
  expect(posDuringBind).toBeDefined();
  expect(posDuringBind!.equalsWithEpsilon(mainNightPos, 1e-3)).toBe(false);
  // After unbind, the night shade was restored for the main camera pass.
  expect(night.mesh.position.x).toBeCloseTo(mainNightPos.x, 5);
  expect(night.mesh.position.y).toBeCloseTo(mainNightPos.y, 5);
  expect(night.mesh.position.z).toBeCloseTo(mainNightPos.z, 5);
  expect(night.mesh.scaling.x).toBeCloseTo(mainNightScale, 5);

  view.dispose();
  night.dispose();
  engine.dispose();
});
