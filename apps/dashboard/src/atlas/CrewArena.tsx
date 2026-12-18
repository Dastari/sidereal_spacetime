import { useEffect, useRef, useState } from "react";
import {
  Activity,
  Footprints,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateDisc } from "@babylonjs/core/Meshes/Builders/discBuilder";
import { HANDHELD_DEFINITIONS } from "@sidereal/content/inventory";
import { createArenaCrew } from "@sidereal/render/crew-arena";
import type { CharacterPreviewAppearance } from "@sidereal/render/character-preview";
import {
  barriers,
  stores,
  cursorOffset,
  EDGE,
  LANES,
  ramp,
  spawn,
  stepArena,
  type Lane,
} from "./crew-arena";
import { practiceItems } from "./arena-practice";
import { createRange, storeItems, type Reading } from "./arena-range";
import "./crew-arena.css";

function course(scene: Scene) {
  function matte(name: string, color: string) {
    const m = new StandardMaterial(name, scene);
    m.diffuseColor = Color3.FromHexString(color);
    m.specularColor = Color3.Black();
    return m;
  }
  const floor = matte("floor", "#3a4654");
  const seam = matte("seam", "#303b48");
  const wall = matte("block", "#657281");
  const cap = matte("edge", "#8290a0");
  function box(
    x: number,
    y: number,
    h: number,
    width: number,
    depth: number,
    height: number,
    material: StandardMaterial,
  ) {
    const mesh = CreateBox(material.name, { width, depth, height }, scene);
    mesh.position.set(x, h, -y);
    mesh.material = material;
    return mesh;
  }
  const span = 2 * EDGE;
  box(0, 0, -0.1, span, span, 0.2, floor);
  for (let i = -EDGE + 1; i < EDGE; i++) {
    box(i, 0, 0.001, 0.012, span, 0.002, seam);
    box(0, i, 0.001, span, 0.012, 0.002, seam);
  }
  for (const side of [-1, 1]) {
    box(side * EDGE, 0, 0.07, 0.08, span, 0.14, cap);
    box(0, side * EDGE, 0.07, span, 0.08, 0.14, cap);
  }
  for (const { x, y, width, depth, height } of barriers) {
    box(x, y, (height - 0.06) / 2, width, depth, height - 0.06, wall);
    box(x, y, height - 0.03, width, depth, 0.06, cap);
    box(x, y, -0.006, width + 0.09, depth + 0.09, 0.035, seam);
  }
  const { x, width, rise, run, landing } = ramp;
  box(x, 0, rise / 2, width, 2 * landing, rise, wall);
  for (const sign of [-1, 1]) {
    // Anchor the upper surface to the same slope used by the feet.
    const angle = -sign * Math.atan2(rise, run);
    const half = 0.05;
    box(
      x,
      sign * (landing + run / 2) + half * Math.sin(angle),
      rise / 2 - half * Math.cos(angle),
      width,
      Math.hypot(run, rise),
      half * 2,
      wall,
    ).rotation.x = angle;
  }
  const shadow = CreateDisc("foot contact", { radius: 0.37 }, scene);
  const shade = matte("contact", "#121a24");
  shade.alpha = 0.5;
  shade.backFaceCulling = false;
  shadow.material = shade;
  return shadow;
}

type Pose = "hip" | "aim" | "scoped";
type Settings = {
  selected: string;
  combat: boolean;
  crouching: boolean;
  pose: Pose;
  pitch: number;
  lane: Lane;
  revision: number;
};
function createStage(
  canvas: HTMLCanvasElement,
  appearance: CharacterPreviewAppearance,
  report: (message: string) => void,
  readout: HTMLElement,
  reportRange: (reading: Reading) => void,
) {
  const engine = new Engine(canvas, true, { useHighPrecisionMatrix: true });
  const scene = new Scene(engine);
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
  const shadow = course(scene);
  const range = createRange(scene, appearance, reportRange);
  let firing = false,
    click = false;
  let pending = true,
    closed = false;
  let crew: Awaited<ReturnType<typeof createArenaCrew>> | undefined;
  const release = () => {
    range.dispose();
    crew?.dispose();
    scene.dispose();
    engine.dispose();
  };
  let look = appearance;
  let controls: Settings;
  const keys = new Set<string>();
  let point: { x: number; y: number } | undefined;
  const defaultHalfHeight = 3.55;
  let halfHeight = defaultHalfHeight;
  let position = spawn("Corridor"),
    yaw = Math.PI,
    travelYaw = yaw;
  let last = 0,
    sampled = 0;
  const render = () => {
    const time = performance.now() / 1000;
    const dt = last ? Math.min(0.1, time - last) : 0;
    last = time;
    const { pitch, crouching, combat, pose } = controls;
    const sprinting =
      !crouching && (keys.has("ShiftLeft") || keys.has("ShiftRight"));
    const next = stepArena(
      position,
      Number(keys.has("KeyD")) - Number(keys.has("KeyA")),
      Number(keys.has("KeyW")) - Number(keys.has("KeyS")),
      sprinting,
      crouching,
      dt,
    );
    position = next;
    const { x, y, height, speed } = next;
    travelYaw = next.travelYaw ?? travelYaw;
    const offset =
      combat && point
        ? cursorOffset(point.x * halfHeight, point.y * halfHeight, pitch)
        : undefined;
    yaw = (combat ? offset?.yaw : next.travelYaw) ?? yaw;
    crew?.update({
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
      combat,
      holdPose: combat ? pose : undefined,
      aimPoint: offset
        ? { x: x + offset.x, y: height + 1.08, z: -y + offset.z }
        : undefined,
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
    shadow.position.set(x, height + 0.01, -y);
    const slope =
      height > 0 && height < ramp.rise
        ? -Math.sign(y) * Math.atan2(ramp.rise, ramp.run)
        : 0;
    shadow.rotation.x = Math.PI / 2 + slope;
    camera.beta = Math.PI / 2 - pitch;
    target.set(x, height + 1.08, -y);
    camera.orthoLeft = -(camera.orthoRight =
      halfHeight * engine.getAspectRatio(camera));
    camera.orthoBottom = -(camera.orthoTop = halfHeight);
    scene.render();
    if (time - sampled > 0.08) {
      sampled = time;
      const pace =
        speed < 0.01
          ? "Idle"
          : crouching
            ? "Crouch walk"
            : sprinting
              ? "Sprint"
              : "Walk";
      readout.textContent =
        pace +
        "   ·   " +
        speed.toFixed(2) +
        " m/s   ·   " +
        height.toFixed(2) +
        " m elevation";
    }
  };
  const observer = new ResizeObserver(() => engine.resize());
  observer.observe(canvas);
  const zoom = (event: WheelEvent) => {
    event.preventDefault();
    halfHeight = Math.max(
      1.6,
      Math.min(14, halfHeight * Math.exp(0.001 * event.deltaY)),
    );
  };
  canvas.addEventListener("wheel", zoom, { passive: false });
  const blur = () => {
    keys.clear();
    firing = click = false;
  };
  window.addEventListener("blur", blur);
  void createArenaCrew(scene, appearance)
    .then((result) => {
      crew = result;
      if (closed) return;
      if (look !== appearance) crew.setAppearance(range.layer(look));
      report("");
      engine.runRenderLoop(render);
    })
    .catch(() => {
      if (!closed)
        report("The crew model could not load. Reopen the arena to retry.");
    })
    .finally(async () => {
      if (!(await range.ready) && !closed && crew)
        report("A display asset could not load. Reopen to retry.");
      pending = false;
      if (closed) release();
    });
  return {
    keys,
    blur,
    trigger(on: boolean) {
      firing = on;
      if (on) click = true;
    },
    use(choose: (id: string) => void, choice?: string, supply = false) {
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
    reset: range.reset,
    reload() {
      range.reload(crew, controls.selected);
    },
    pointer(x: number, y: number) {
      const r = canvas.getBoundingClientRect();
      point = {
        x: (2 * (x - r.left - r.width / 2)) / r.height,
        y: (2 * (y - r.top)) / r.height - 1,
      };
    },
    configure(next: Settings, nextLook: CharacterPreviewAppearance) {
      if (!controls || controls.revision !== next.revision) {
        position = spawn(next.lane);
        yaw = travelYaw = next.lane === "Range" ? 0 : Math.PI;
        point = undefined;
        halfHeight = next.lane === "Range" ? 4.85 : defaultHalfHeight;
        blur();
      }
      controls = next;
      if (nextLook !== look) {
        look = nextLook;
        crew?.setAppearance(range.layer(look));
      }
    },
    dispose() {
      closed = true;
      window.removeEventListener("blur", blur);
      canvas.removeEventListener("wheel", zoom);
      observer.disconnect();
      engine.stopRenderLoop();
      if (!pending) release();
    },
  };
}

export default function CrewArena({
  appearance,
  selected,
  changeItem,
}: {
  appearance: CharacterPreviewAppearance;
  selected: string;
  changeItem: (id: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const readout = useRef<HTMLSpanElement>(null);
  const stage = useRef<ReturnType<typeof createStage> | null>(null);
  const [message, report] = useState("Loading crew…");
  const [combat, setCombat] = useState(false);
  const [crouching, setCrouch] = useState(false);
  const [pose, setPose] = useState<Pose>("aim");
  const [pitch, setPitch] = useState(0.82);
  const [{ lane, revision }, jump] = useState<{ lane: Lane; revision: number }>(
    { lane: "Corridor", revision: 0 },
  );
  const [reading, reportRange] = useState<Reading>();
  const store = stores[reading?.near ?? -1];
  function choose(id: string) {
    changeItem(id);
    setCombat(true);
    setPose("aim");
    canvas.current?.focus();
  }
  const item =
    practiceItems.get(selected) ??
    HANDHELD_DEFINITIONS.find((o) => o.id === selected);
  function reset(to: Lane) {
    if (to === "Range") {
      setCombat(true);
      if (!practiceItems.has(selected)) choose("compact-carbine");
    }
    jump((s) => ({ lane: to, revision: s.revision + 1 }));
    canvas.current?.focus();
  }
  const initial = useRef(appearance);
  useEffect(() => {
    const node = canvas.current!;
    try {
      stage.current = createStage(
        node,
        initial.current,
        report,
        readout.current!,
        reportRange,
      );
    } catch {
      report("WebGL is unavailable.");
      return;
    }
    node.focus();
    return () => {
      stage.current?.dispose();
      stage.current = null;
    };
  }, []);
  useEffect(() => {
    stage.current?.configure(
      { selected, combat, crouching, pose, pitch, lane, revision },
      appearance,
    );
  }, [selected, combat, crouching, pose, pitch, lane, revision, appearance]);
  return (
    <>
      <div className="arena-stage">
        <canvas
          ref={canvas}
          tabIndex={0}
          aria-label="Motion arena. WASD to move, Shift to sprint, V to switch combat stance."
          onPointerDown={(e) => {
            e.currentTarget.focus();
            stage.current?.pointer(e.clientX, e.clientY);
            if (e.button === 0 && combat) {
              e.currentTarget.setPointerCapture(e.pointerId);
              stage.current?.trigger(true);
            }
          }}
          onPointerUp={() => stage.current?.trigger(false)}
          onLostPointerCapture={() => stage.current?.trigger(false)}
          onPointerCancel={() => stage.current?.blur()}
          onPointerMove={(e) => stage.current?.pointer(e.clientX, e.clientY)}
          onKeyDown={(e) => {
            if (
              e.ctrlKey ||
              e.metaKey ||
              e.altKey ||
              ![
                "KeyW",
                "KeyA",
                "KeyS",
                "KeyD",
                "ShiftLeft",
                "ShiftRight",
                "KeyC",
                "KeyV",
                "KeyR",
                "KeyE",
              ].includes(e.code)
            )
              return;
            e.preventDefault();
            if (e.repeat) return;
            if (e.code === "KeyC") setCrouch((v) => !v);
            else if (e.code === "KeyV") setCombat((v) => !v);
            else if (e.code === "KeyE")
              stage.current?.use(
                choose,
                undefined,
                store?.model === "supply-crate",
              );
            else if (e.code === "KeyR") {
              if (combat && reading?.supply) stage.current?.reload();
              else reset(lane);
            } else stage.current?.keys.add(e.code);
          }}
          onKeyUp={(e) => stage.current?.keys.delete(e.code)}
          onBlur={() => stage.current?.blur()}
        />
        {message && <p role="status">{message}</p>}
        <div className="arena-stats">
          <Activity />
          <span ref={readout} />
        </div>
        {reading && (
          <div
            className="arena-actions"
            onClick={() => canvas.current?.focus()}
          >
            {reading.notice && <strong role="status">{reading.notice}</strong>}
            {store && (
              <div className="arena-store">
                <b>{store.label}</b>
                {store.model === "supply-crate" && (
                  <button
                    onClick={() => stage.current?.use(choose, undefined, true)}
                  >
                    E · Take spare ({reading.count})
                  </button>
                )}
                {"index" in store ? (
                  storeItems(store).map((id) => (
                    <button
                      key={id}
                      aria-pressed={selected === id}
                      onClick={() => stage.current?.use(choose, id)}
                    >
                      {practiceItems.get(id)!.name}
                    </button>
                  ))
                ) : (
                  <button onClick={() => stage.current?.use(choose)}>
                    E · Swap with {reading.outfit}
                  </button>
                )}
              </div>
            )}
            {combat && reading.supply && (
              <span>
                {item?.name} ·{" "}
                {reading.supply.reloading
                  ? "Reloading…"
                  : reading.supply.loaded +
                    " / " +
                    reading.supply.capacity}{" "}
                {reading.supply.supply === "ammo" ? "rounds" : "charge"} ·{" "}
                {reading.supply.reserve} spare
              </span>
            )}
          </div>
        )}
        <div className="arena-focus">
          Click the floor to resume keyboard controls
        </div>
      </div>
      <div
        className="wb-properties arena-settings"
        onClick={(e) => {
          if ((e.target as Element).closest("button")) canvas.current?.focus();
        }}
      >
        <h3>
          <Footprints />
          Start point
        </h3>
        <div className="wb-row arena-lanes">
          {(Object.keys(LANES) as Lane[]).map((name) => (
            <button
              key={name}
              aria-pressed={lane === name}
              onClick={() => reset(name)}
            >
              {name}
            </button>
          ))}
        </div>
        <button onClick={() => reset(lane)}>
          <RotateCcw /> Reset position
        </button>
        <h3>Practice range</h3>
        <div className="arena-hp">
          {reading?.hp.map((hp, i) => (
            <span key={i}>
              T{i + 1} · {hp} <meter min={0} max={100} value={hp} />
            </span>
          ))}
        </div>
        <div className="wb-row">
          <button onClick={() => stage.current?.reset(false)}>
            Reset targets
          </button>
          <button onClick={() => stage.current?.reset(true)}>Restock</button>
        </div>
        <small>
          Walk up to a rack, crate or suit display to use it. Gear changes last
          for this session.
        </small>
        <h3>
          <SlidersHorizontal />
          Pose preview
        </h3>
        <label>
          Held item
          <select
            value={selected}
            onChange={(e) => {
              changeItem(e.target.value);
              setPose("aim");
              canvas.current?.focus();
            }}
          >
            <option value="">None</option>
            {[
              ...practiceItems.values(),
              ...HANDHELD_DEFINITIONS.filter(
                (d) => d.crewItemId && !practiceItems.has(d.id),
              ),
            ].map((d) => (
              <option value={d.id} key={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <div className="wb-row">
          <button aria-pressed={combat} onClick={() => setCombat(!combat)}>
            Combat
          </button>
          <button
            aria-pressed={crouching}
            onClick={() => setCrouch(!crouching)}
          >
            Crouch
          </button>
        </div>
        {item?.pose && (
          <div className="wb-row">
            {(["hip", "aim", "scoped"] as const)
              .filter((p) => p !== "scoped" || item.pose === "rifle")
              .map((p) => (
                <button
                  key={p}
                  aria-pressed={combat && pose === p}
                  onClick={() => {
                    setCombat(true);
                    setPose(p);
                  }}
                >
                  {p[0].toUpperCase() + p.slice(1)}
                </button>
              ))}
          </div>
        )}
        <label>
          Camera angle · {Math.round((pitch * 180) / Math.PI)}°
          <input
            type="range"
            min={0.52}
            max={1.45}
            step={0.01}
            value={pitch}
            onChange={(e) => setPitch(+e.target.value)}
            onPointerUp={() => canvas.current?.focus()}
          />
        </label>
        <h3>Controls</h3>
        <dl>
          {[
            ["WASD", "Move"],
            ["Shift", "Sprint"],
            ["C", "Toggle crouch"],
            ["V", "Toggle combat"],
            ["Cursor", "Turn in combat"],
            ["Wheel", "Zoom"],
            ["Click", "Fire in combat"],
            ["E", "Use nearby display"],
            ["R", combat && reading?.supply ? "Reload" : "Reset position"],
          ].map(([key, label]) => (
            <div key={key}>
              <dt>{label}</dt>
              <dd>
                <kbd>{key}</kbd>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </>
  );
}
