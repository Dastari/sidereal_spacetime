import { createRenderDiagnostics } from "../diagnostics";
import { notifySceneViewTransition } from "../session-resources";
import { afterStudioPrefilter } from "../studio-prefilter";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { CharacterPreviewAppearance } from "../character-preview";
import { createArenaCrew, supportsArenaFlashlight } from "../crew-arena";
import { practiceItems } from "./arena-practice";
import {
  arenaAim,
  cursorOffset,
  ramp,
  spawn,
  stepArena,
  type Lane,
} from "./crew-arena";
import { createRange, type Reading } from "./arena-range";
import { course } from "./course";
import { FACTORY_LAYER } from "../conveyor/layer";
import type { FactoryHall, FactoryReading } from "./factory-hall";

export { LANES, stores, type Lane } from "./crew-arena";
export { arenaOutfitGroups, arenaOutfits } from "./arena-outfits";
export { practiceItems };
export { storeItems, type Reading } from "./arena-range";
export type { FactoryReading } from "./factory-hall";

export function canCarryFlashlight(selected: string) {
  return supportsArenaFlashlight(practiceItems.get(selected)?.crewItemId);
}

export type Settings = {
  selected: string;
  combat: boolean;
  secondaryHandOccupied?: boolean;
  crouching: boolean;
  /** Open the visor of a helmet that has one. */
  visorOpen?: boolean;
  pitch: number;
  lane: Lane;
  revision: number;
  targetRate: number;
};

export type TrainingStation = ReturnType<typeof createTrainingStation>;

/** Local practice only. The host owns the canvas, input routing and all HUD controls. */
export function createTrainingStation(
  canvas: HTMLCanvasElement,
  appearance: CharacterPreviewAppearance,
  options: {
    variant?: "studio" | "station";
    report: (message: string) => void;
    reportRange: (reading: Reading) => void;
    reportFactory?: (reading: FactoryReading | undefined) => void;
    footstep?: () => void;
    readout?: (text: string) => void;
  },
) {
  const { variant = "station", report, reportRange, readout } = options;
  const engine = new Engine(canvas, true, { useHighPrecisionMatrix: true });
  const scene = new Scene(engine);
  const diagnostics = createRenderDiagnostics(scene);
  const withSettings = (data: ReturnType<typeof diagnostics.read>) => {
    return (
      data && {
        ...data,
        renderBackend: "webgl" as const,
        sceneKind: "training" as const,
      }
    );
  };
  function draw(start: number) {
    const submit = performance.now();
    scene.render();
    const end = performance.now();
    diagnostics.recordFrameCpu(
      end - start,
      submit - start,
      start,
      end - submit,
    );
  }
  scene.useRightHandedSystem = true;
  scene.clearColor = new Color4(0.035, 0.06, 0.1, 1);
  scene.skipPointerMovePicking =
    scene.skipPointerDownPicking =
    scene.skipPointerUpPicking =
      true;
  const target = new Vector3(0, 1.08, 0);
  const camera = new ArcRotateCamera(
    "follow",
    Math.PI / 2,
    0.75,
    24,
    target,
    scene,
  );
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  const key = new DirectionalLight("key", new Vector3(0.5, -1, -0.65), scene);
  key.intensity = 1.15;
  const sky = new HemisphericLight("fill", Vector3.Up(), scene);
  sky.intensity = 0.6;
  sky.groundColor = new Color3(0.32, 0.35, 0.44);
  // The factory hall has lights of its own.
  for (const light of [key, sky]) light.excludeWithLayerMask = FACTORY_LAYER;
  const shadow = course(scene, variant);
  let stride = 0;
  const range = createRange(scene, appearance, reportRange);
  let firing = false,
    click = false;
  let factory: FactoryHall | undefined,
    factoryLoad: Promise<void> | undefined,
    factoryRead = "";
  // The hall and its models load on the first visit only.
  const openFactory = () => {
    factoryLoad ??= import("./factory-hall")
      .then(({ createFactoryHall }) => createFactoryHall(scene))
      .then((hall) => {
        if (closed) hall.dispose();
        else factory = hall;
      })
      .catch(() => {
        factoryLoad = undefined;
        if (!closed)
          report("The test factory could not load. Choose it again to retry.");
      });
  };
  const readFactory = () => {
    const reading = factory?.ready ? factory.read() : undefined;
    const stamp = JSON.stringify(reading) ?? "";
    if (stamp === factoryRead) return;
    factoryRead = stamp;
    options.reportFactory?.(reading);
  };
  let pending = true,
    closed = false;
  let crew: Awaited<ReturnType<typeof createArenaCrew>> | undefined;
  const release = () => {
    range.dispose();
    crew?.dispose();
    afterStudioPrefilter(scene, () => {
      scene.dispose();
      engine.dispose();
    });
  };
  let look = appearance;
  let controls: Settings | undefined;
  /** Held actions, and the stick with down as positive. */
  const keys = new Set<string>();
  let stick = { x: 0, y: 0 };
  let point: { x: number; y: number } | undefined;
  const defaultHalfHeight = 3.55;
  let halfHeight = defaultHalfHeight;
  let position = spawn("Corridor"),
    yaw = Math.PI,
    travelYaw = yaw;
  let last = 0,
    sampled = 0;
  const render = () => {
    const start = performance.now();
    const time = start / 1000;
    const dt = last ? Math.min(0.1, time - last) : 0;
    last = time;
    camera.orthoLeft = -(camera.orthoRight =
      halfHeight * engine.getAspectRatio(camera));
    camera.orthoBottom = -(camera.orthoTop = halfHeight);
    const inFactory = controls?.lane === "Factory";
    factory?.update(dt, inFactory);
    if (inFactory) readFactory();
    // Render the host's canvas HUD even while crew assets load or fail.
    // Keep simulation and action input inactive until the player exists.
    if (!controls || !crew) {
      target.set(position.x, 1.08, -position.y);
      draw(start);
      return;
    }
    const { pitch, crouching, combat } = controls;
    const sprinting = !crouching && keys.has("sprint");
    const targets = range.advance(position, dt, controls.targetRate);
    const next = stepArena(
      position,
      Number(keys.has("right")) - Number(keys.has("left")) || stick.x,
      Number(keys.has("forward")) - Number(keys.has("back")) || 0 - stick.y,
      sprinting,
      crouching,
      // Nobody walks through a hall that is not there yet.
      inFactory && !factory?.ready ? 0 : dt,
      inFactory ? factory?.blocks : targets,
      inFactory ? factory?.bounds : undefined,
    );
    stride += Math.hypot(next.x - position.x, next.y - position.y);
    const stepLength = sprinting ? 0.91 : 0.67;
    if (stride >= stepLength) {
      stride %= stepLength;
      options.footstep?.();
    }
    position = next;
    const { x, y, height, speed } = next;
    travelYaw = next.travelYaw ?? travelYaw;
    const offset =
      combat && point
        ? cursorOffset(point.x * halfHeight, point.y * halfHeight, pitch)
        : undefined;
    yaw = (combat ? offset?.yaw : next.travelYaw) ?? yaw;
    crew.update({
      x,
      y: height,
      z: -y,
      dt,
      time,
      speed,
      yaw,
      travelYaw,
      sprinting,
      crouching,
      secondaryHandOccupied:
        !!controls.secondaryHandOccupied &&
        canCarryFlashlight(controls.selected),
      ...arenaAim(combat, next, offset),
    });
    if (combat && (click || firing) && offset?.yaw !== undefined)
      range.fire(
        crew,
        position,
        controls.selected,
        { x: offset.x, y: -offset.z },
        height,
      );
    click = false;
    range.update(position, controls.selected, time * 1000);
    crew.setEmpty(range.spent(controls.selected, time * 1000));
    shadow.position.set(x, height + 0.01, -y);
    const slope =
      height > 0 && height < ramp.rise
        ? -Math.sign(y) * Math.atan2(ramp.rise, ramp.run)
        : 0;
    shadow.rotation.x = Math.PI / 2 + slope;
    camera.beta = Math.PI / 2 - pitch;
    target.set(x, height + 1.08, -y);
    draw(start);
    if (readout && time - sampled > 0.08) {
      sampled = time;
      const pace =
        speed < 0.01
          ? "Idle"
          : crouching
            ? "Crouch walk"
            : sprinting
              ? "Sprint"
              : "Walk";
      readout(
        pace +
          "   ·   " +
          speed.toFixed(2) +
          " m/s   ·   " +
          height.toFixed(2) +
          " m elevation",
      );
    }
  };
  const observer = new ResizeObserver(() => engine.resize());
  observer.observe(canvas);
  const zoom = (event: { readonly deltaY: number }) => {
    halfHeight = Math.max(
      1.6,
      Math.min(
        controls?.lane === "Factory" ? 20 : 14,
        halfHeight * Math.exp(0.001 * event.deltaY),
      ),
    );
  };
  const wheel = (event: WheelEvent) => {
    event.preventDefault();
    zoom(event);
  };
  canvas.addEventListener("wheel", wheel, { passive: false });
  const blur = () => {
    keys.clear();
    stick = { x: 0, y: 0 };
    firing = click = false;
  };
  // The host routes presses. Release input even over a HUD control that
  // stops bubbling or when the pointer has left the render canvas.
  const pointerUp = (event: PointerEvent) => {
    if (event.button === 0) firing = false;
  };
  window.addEventListener("pointerup", pointerUp, true);
  window.addEventListener("pointercancel", blur, true);
  window.addEventListener("blur", blur);
  engine.runRenderLoop(render);
  void createArenaCrew(scene, appearance)
    .then((result) => {
      crew = result;
      if (closed) return;
      crew.setAppearance(range.layer(look));
      report("");
    })
    .catch(() => {
      if (!closed) report("The crew model could not load. Reopen to retry.");
    })
    .finally(async () => {
      if (!(await range.ready) && !closed && crew)
        report("A display asset could not load. Reopen to retry.");
      pending = false;
      if (closed) release();
    });
  return {
    scene,
    getDiagnostics: (enabled: boolean) =>
      withSettings(diagnostics.read(enabled)),
    frameCapture: diagnostics.controls(() =>
      withSettings(diagnostics.latest()),
    ),
    zoom,
    keys,
    setStick(next: { x: number; y: number }) {
      stick = next;
    },
    blur,
    trigger(on: boolean) {
      firing = on;
      if (on) click = true;
    },
    use(choose: (id: string) => void, choice?: string, supply = false) {
      if (!controls) return;
      range.use(
        crew,
        position,
        controls.selected,
        look,
        supply ? "supply" : "use",
        choose,
        choice,
      );
    },
    /** Controls of the test factory. They change this visit's copy only. */
    get factory() {
      return factory;
    },
    reset(full: boolean) {
      position = range.reset(full, position);
      notifySceneViewTransition(
        scene,
        full ? "training:reset-full" : "training:reset",
      );
    },
    wear(id: string) {
      range.wear(crew, look, id);
    },
    reload() {
      if (crew && controls) range.reload(crew, controls.selected);
    },
    pointer(x: number, y: number) {
      const r = canvas.getBoundingClientRect();
      if (!r.height) return;
      point = {
        x: (2 * (x - r.left - r.width / 2)) / r.height,
        y: (2 * (y - r.top)) / r.height - 1,
      };
    },
    /** Aim from the body, which stands in the middle, in a screen direction. */
    aimTowards(x: number, y: number) {
      const length = Math.hypot(x, y);
      if (length) point = { x: (x / length) * 0.7, y: (y / length) * 0.7 };
    },
    configure(next: Settings, nextLook: CharacterPreviewAppearance) {
      if (controls?.revision !== next.revision || controls.lane !== next.lane) {
        const laneChanged = controls?.lane !== next.lane;
        position = spawn(next.lane);
        yaw = travelYaw =
          next.lane === "Range"
            ? 0
            : next.lane === "Factory"
              ? -Math.PI / 2
              : Math.PI;
        point = undefined;
        halfHeight =
          next.lane === "Range"
            ? 4.85
            : next.lane === "Factory"
              ? 7
              : defaultHalfHeight;
        if (next.lane === "Factory") openFactory();
        blur();
        if (laneChanged) {
          notifySceneViewTransition(
            scene,
            `training:${next.lane.toLowerCase()}`,
          );
        }
      }
      controls = next;
      if (nextLook !== look) {
        look = nextLook;
        crew?.setAppearance(range.layer(look));
      }
    },
    dispose() {
      if (closed) return;
      closed = true;
      blur();
      window.removeEventListener("pointerup", pointerUp, true);
      window.removeEventListener("pointercancel", blur, true);
      window.removeEventListener("blur", blur);
      canvas.removeEventListener("wheel", wheel);
      observer.disconnect();
      engine.stopRenderLoop();
      diagnostics.dispose();
      if (!pending) release();
    },
  };
}
