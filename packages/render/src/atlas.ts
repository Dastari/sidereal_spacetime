import { atlasEffect, canFire } from "./orbital-effects";
import { isRotor, machineryMotion, playback } from "./orbital-motion";
export * from "./orbital-motion";
export { canFire };
import { previewPlumes } from "./prefab-ship/orbital-exhaust";
import kit from "./prefab-ship/orbital-kit.json";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import "@babylonjs/loaders/glTF";
import { loadAtlasPiece, type AtlasPiece } from "./atlas-pieces";
import { orbitalSurface } from "./prefab-ship/orbital-surface";
import { panelLayer, panelRole } from "./prefab-ship/panel-coating";
import {
  cleanPanels,
  finishColour,
  type Finish,
  type PanelFinish,
} from "./atlas-paint";
export * from "./atlas-paint";
import {
  finishFreight,
  freightMaterial,
  freightFinishKey,
} from "./freight-paint";
export { materialAssignments } from "./freight-paint";

export type AtlasView = "quarter" | "side" | "aft" | "top";
export type AtlasMeasure = {
  /** Component frame, in metres. GLB coordinates are X, Z, -Y. */
  size: [number, number, number];
  /** Width of the entire image in metres, including the transparent margin. */
  frameWidth: number;
  /** Optional projected socket corners in normalized device coordinates. */
  outline?: [number, number][];
};

/** Lines on whole metres of the model's own frame, one metre further than it. */
function floorUnder(world: Scene, min: Vector3, max: Vector3, shown: boolean) {
  const x0 = Math.floor(min.x) - 1,
    x1 = Math.ceil(max.x) + 1,
    z0 = Math.floor(min.z) - 1,
    z1 = Math.ceil(max.z) + 1,
    y = min.y - 0.002,
    // A whole station wall needs no thousand lines.
    step = Math.max(1, Math.ceil(Math.max(x1 - x0, z1 - z0) / 60)),
    lines: Vector3[][] = [];
  for (let x = x0; x <= x1; x += step)
    lines.push([new Vector3(x, y, z0), new Vector3(x, y, z1)]);
  for (let z = z0; z <= z1; z += step)
    lines.push([new Vector3(x0, y, z), new Vector3(x1, y, z)]);
  const mesh = CreateLineSystem("metres", { lines }, world);
  mesh.color = new Color3(0.2, 0.45, 0.7);
  mesh.alpha = 0.7;
  mesh.setEnabled(shown);
  return mesh;
}
/** Share a single context across a page of stills. Only the selected model accepts input. */
export function createAtlasStage(
  canvas: HTMLCanvasElement,
  interactive: boolean,
  /** After each picture, for a canvas that somebody else draws from. */
  drawn: () => void = () => {},
) {
  const engine = new Engine(canvas, true, {
    alpha: true,
    preserveDrawingBuffer: true,
    stencil: true,
  });
  let scene: Scene | undefined;
  let panels: ReturnType<typeof panelLayer> | undefined;
  let panelFinish = cleanPanels;
  let measure: AtlasMeasure | undefined;
  let extent: [number, number, number] | undefined;
  let floor: AbstractMesh | undefined;
  let floorShown = false;
  const controls = playback();
  let animate: ReturnType<typeof machineryMotion>;
  let activeClip: Scene["animationGroups"][number] | undefined;
  let last = 0;
  let frame = 0;
  let stopped = false;
  let reset = () => {};
  const draw = () => {
    if (!scene || frame || !interactive) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!scene) return;
      const now = performance.now();
      animate?.((now - last) / 1000);
      last = now;
      scene.render();
      drawn();
      if (
        activeClip?.isPlaying ||
        (animate && !controls.paused && controls.state !== "off")
      )
        draw();
      const c = scene.activeCamera;
      if (
        c instanceof ArcRotateCamera &&
        (c.inertialAlphaOffset ||
          c.inertialBetaOffset ||
          c.inertialRadiusOffset ||
          c.inertialPanningX ||
          c.inertialPanningY)
      )
        draw();
    });
  };
  const resize = interactive
    ? new ResizeObserver(() => {
        engine.resize();
        draw();
      })
    : undefined;
  if (interactive) {
    engine.setHardwareScalingLevel(1 / Math.min(2, devicePixelRatio));
    resize?.observe(canvas);
    for (const event of ["pointermove", "wheel", "keydown", "pointerdown"])
      canvas.addEventListener(event, draw);
  }
  return {
    controls,
    get animated() {
      return !!animate;
    },
    get supportsPanels() {
      return !!panels;
    },
    setPanels(value: PanelFinish) {
      panelFinish = value;
      if (panels) {
        panels.update(value);
        draw();
      }
    },
    get measure() {
      return measure;
    },
    /** Length, width and height in metres. */
    get size() {
      return extent;
    },
    draw,
    /** A canvas outside of the page has no size and no pointer of its own. */
    resize(width: number, height: number) {
      const [w, h] = [width, height].map((v) => Math.max(1, Math.round(v)));
      if (canvas.width === w && canvas.height === h) return;
      canvas.width = w;
      canvas.height = h;
      engine.setHardwareScalingLevel(1);
      engine.resize();
      draw();
    },
    turn(dx: number, dy: number) {
      const camera = scene?.activeCamera;
      if (!(camera instanceof ArcRotateCamera)) return;
      camera.alpha += dx;
      camera.beta = Math.min(3.1, Math.max(0.04, camera.beta + dy));
      draw();
    },
    zoom(factor: number) {
      const camera = scene?.activeCamera;
      if (!(camera instanceof ArcRotateCamera)) return;
      camera.radius = Math.min(
        camera.upperRadiusLimit ?? Infinity,
        Math.max(camera.lowerRadiusLimit ?? 0, camera.radius * factor),
      );
      draw();
    },
    lookFrom(view: AtlasView) {
      const camera = scene?.activeCamera;
      if (!(camera instanceof ArcRotateCamera)) return;
      reset();
      if (view !== "quarter") camera.alpha = view === "side" ? 0 : Math.PI / 2;
      if (view !== "quarter") camera.beta = view === "top" ? 0.04 : Math.PI / 2;
      draw();
    },
    /** Squares of one metre under the model. */
    showFloor(on: boolean) {
      floorShown = on;
      floor?.setEnabled(on);
      draw();
    },
    reset() {
      reset();
      draw();
    },
    get clips() {
      return scene?.animationGroups.map((g) => g.name) ?? [];
    },
    play(index: number) {
      if (!interactive || !scene) return;
      if (activeClip) {
        activeClip.reset();
        activeClip.stop();
      }
      activeClip = scene.animationGroups[index];
      activeClip?.start(true);
      draw();
    },
    pause(paused: boolean) {
      if (paused) activeClip?.pause();
      else activeClip?.restart();
      draw();
    },
    clear() {
      panels = undefined;
      measure = undefined;
      extent = undefined;
      floor = undefined;
      activeClip = undefined;
      animate = undefined;
      scene?.dispose();
      scene = undefined;
    },
    async load(
      bytes: Uint8Array,
      finish: Finish,
      maps?: Uint8Array,
      reverse = false,
      view?: AtlasView,
      footprint?: [number, number, number][],
      floorCentered = false,
      kitId?: string,
      piece?: AtlasPiece,
    ) {
      if (stopped) return;
      panels = undefined;
      measure = undefined;
      extent = undefined;
      floor = undefined;
      activeClip = undefined;
      scene?.dispose();
      animate = undefined;
      const world = (scene = new Scene(engine));
      world.useRightHandedSystem = true;
      world.clearColor = new Color4(0, 0, 0, 0);
      const camera = new ArcRotateCamera(
        "inspection",
        0,
        1,
        4,
        Vector3.Zero(),
        world,
      );
      camera.wheelDeltaPercentage = 0.09;
      const fill = new HemisphericLight("softbox", Vector3.Up(), world);
      const study = !!kitId;
      fill.intensity = study ? 0.56 : 0.86;
      fill.groundColor = new Color3(0.46, 0.5, 0.72);
      if (study) fill.groundColor.set(0.28, 0.33, 0.56);
      const key = new DirectionalLight(
        "key",
        new Vector3(0.6, -0.94, -0.65),
        world,
      );
      key.intensity = 1.8;
      if (study) {
        key.direction.set(0.91, -0.84, -0.49);
        key.diffuse.set(1, 0.91, 0.84);
      }
      const rim = new DirectionalLight(
        "edge",
        new Vector3(-0.65, -0.34, 1),
        world,
      );
      rim.diffuse = new Color3(0.53, 0.73, 1);
      rim.intensity = 3.2;
      const model = piece
        ? await loadAtlasPiece(world, bytes, piece)
        : await LoadAssetContainerAsync(bytes, world, {
            pluginExtension: ".glb",
          });
      if (world !== scene) {
        model.dispose();
        return;
      }
      model.addAllToScene();
      world.activeCamera = camera;
      for (const a of model.animationGroups) a.stop();
      const surface = maps && orbitalSurface(world, maps);
      for (const mesh of model.meshes) {
        const m = mesh.material;
        if (m instanceof PBRMaterial && mesh instanceof Mesh) {
          if (kitId && m.name.includes("~") && !isRotor(m.name)) {
            const [slot, tag] = m.name.split("~");
            mesh.metadata = {
              ...mesh.metadata,
              orbitalJoint: tag,
              orbitalPiece: kitId,
            };
            m.name = slot;
          }
          if (m.name === freightMaterial) {
            finishFreight(mesh, freightFinishKey(finish));
          } else {
            surface?.(mesh, m);
            if (interactive && kitId && panelRole(kitId, m.name)) {
              panels ??= panelLayer(world, panelFinish);
              panels.apply(mesh, m, kitId);
            }
            const colour = finishColour(finish, m.name);
            if (colour) {
              // Multiplication in linear space preserves the baked texture, AO, relief and emissive mask.
              m.albedoColor.copyFrom(
                Color3.FromHexString(colour).toLinearSpace(),
              );
            }
          }
        }
        mesh.computeWorldMatrix(true);
      }
      const { min, max } = world.getWorldExtends(
        (m) => m.getTotalVertices() > 0,
      );
      const size = max.subtract(min);
      // A socket can extend beyond a small housing. Frame the union while
      // keeping the mesh measurements independent from its mounting area.
      const corners =
        !interactive && view
          ? footprint?.map((point) => Vector3.FromArray(point))
          : undefined;
      // Loose furniture is placed by its floor bounds, even if the authored
      // mesh origin is off-centre. Component socket origins stay untouched.
      if (floorCentered && corners) {
        const base = Vector3.Center(min, max);
        base.y = min.y;
        for (const point of corners) point.addInPlace(base);
      }
      for (const point of corners ?? []) {
        min.minimizeInPlace(point);
        max.maximizeInPlace(point);
      }
      extent = [size.x, size.z, size.y];
      if (interactive) floor = floorUnder(world, min, max, floorShown);
      const span = Vector3.Distance(min, max);
      if (!Number.isFinite(span) || span < 0.00001 || span > 1e6)
        throw Error("Empty geometry");
      const center = Vector3.Center(min, max);
      // Fit the entire bounding sphere through an orbit. A fixed three-quarter
      // thumbnail can crop closer than the interactive perspective camera.
      const aspect = engine.getRenderWidth() / engine.getRenderHeight();
      const halfAngle = Math.atan(
        Math.tan(camera.fov / 2) * Math.min(1, aspect),
      );
      const radius = interactive
        ? (span * 0.54) / Math.sin(halfAngle)
        : span * 1.14 * Math.max(1, 1 / aspect);
      camera.lowerRadiusLimit = span * 0.15;
      camera.upperRadiusLimit = radius * 5;
      camera.minZ = span * 0.003;
      camera.maxZ = radius * 12;
      camera.panningSensibility = 1200 / span;
      reset = () => {
        camera.setTarget(center.clone());
        camera.alpha = study
          ? reverse
            ? -0.76
            : 0.76
          : reverse
            ? -1.05
            : 1.03;
        camera.beta = 1.12;
        camera.radius = study ? radius * 0.88 : radius;
      };
      reset();
      if (!interactive && view) {
        // An orthographic still has one scale, even at the far end of a long
        // nozzle. Fit the projected world bounds without altering the asset.
        const { x, y, z } = max.subtract(min);
        camera.alpha =
          view === "quarter"
            ? reverse
              ? -0.72
              : 0.72
            : view === "side"
              ? 0
              : Math.PI / 2;
        camera.beta =
          view === "quarter" ? 1.12 : view === "top" ? 0.001 : Math.PI / 2;
        const a = Math.abs(Math.sin(camera.alpha)),
          b = Math.abs(Math.cos(camera.alpha));
        const width = a * x + b * z;
        const height =
          y * Math.sin(camera.beta) + (b * x + a * z) * Math.cos(camera.beta);
        const frameWidth = 1.12 * Math.max(width, height * aspect);
        camera.mode = ArcRotateCamera.ORTHOGRAPHIC_CAMERA;
        camera.orthoRight = frameWidth / 2;
        camera.orthoLeft = -camera.orthoRight;
        camera.orthoTop = frameWidth / (2 * aspect);
        camera.orthoBottom = -camera.orthoTop;
        measure = { size: [size.x, size.z, size.y], frameWidth };
      }
      if (interactive) camera.attachControl(canvas, false);
      if (controls.state === "firing" && !canFire(kitId))
        controls.state = "running";
      const machinery = machineryMotion(
        model.meshes,
        controls,
        interactive ? kitId : undefined,
      );
      const fx =
        interactive && kitId
          ? atlasEffect(world, kitId, min, max, controls)
          : undefined;
      // Share the flight review shader and authored outlet coordinates.
      // The GLB root already carries the scene handedness conversion.
      if (interactive && kitId?.startsWith("drive.")) {
        const sockets = kit.pieces.find((p) => p.id === kitId)?.exits;
        const emitter = model.materials.find((m) => m.name.endsWith("@high"));
        if (sockets?.length && model.meshes.length)
          previewPlumes(
            model.meshes[0],
            sockets.map(([x, y, z, radius]) => ({
              center: new Vector3(x, z, -y),
              outward: Vector3.Forward(),
              up: Vector3.Up(),
              offset: 0,
              radius,
            })),
            emitter instanceof PBRMaterial
              ? emitter.emissiveColor.clone()
              : new Color3(0.2, 0.62, 1),
            controls,
          );
      }
      const ion = model.materials.some((m) => m.name === "ion");
      const glow =
        interactive &&
        machinery &&
        (ion ||
          (study && model.materials.some((m) => m.name.startsWith("emit_"))))
          ? new GlowLayer("inspection-glow", world, {
              mainTextureRatio: 0.5,
              blurKernelSize: ion ? 40 : 22,
            })
          : undefined;
      if (glow) {
        glow.intensity = ion ? 0.54 : 0.36;
        // Opaque panels also participate in depth so recessed emitters
        // cannot bleed through the back of a cabinet.
        for (const mesh of model.meshes)
          if (mesh instanceof Mesh) glow.addIncludedOnlyMesh(mesh);
      }
      animate =
        fx || machinery
          ? (delta) => {
              machinery?.(delta);
              fx?.(delta);
              if (glow)
                glow.isEnabled =
                  controls.effects !== false && controls.state !== "off";
            }
          : undefined;
      last = performance.now();
      animate?.(0);
      world.render();
      await world.whenReadyAsync();
      if (world !== scene) return;
      world.render();
      if (measure && corners) {
        const matrix = world.getTransformMatrix();
        measure.outline = corners.map((point) => {
          const p = Vector3.TransformCoordinates(point, matrix);
          return [p.x, p.y];
        });
      }
      drawn();
      if (animate) draw();
      return model.materials
        .filter((m) => m instanceof PBRMaterial)
        .map((m) => m.name);
    },
    dispose() {
      stopped = true;
      cancelAnimationFrame(frame);
      resize?.disconnect();
      for (const event of ["pointermove", "wheel", "keydown", "pointerdown"])
        canvas.removeEventListener(event, draw);
      scene?.dispose();
      scene = undefined;
      engine.dispose();
    },
  };
}
