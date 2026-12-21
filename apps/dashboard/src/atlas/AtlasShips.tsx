import { AtlasBar } from "./AtlasShell";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { prefabStats } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  createPrefabShipView,
  createPbrLightBudget,
} from "@sidereal/render/prefab-ship";
import { createOrbitalLighting } from "@sidereal/render/prefab-ship/orbital-lighting";
import type { Finish, MachineryState } from "@sidereal/render/atlas";
import { OutputSlider } from "./OutputSlider";
import { styles, withPalette } from "./finishes";
import type { Source } from "./library";
import { configureOrbitScenePicking } from "../editor/orbitScenePicking";

const catalog = defaultPrefabComponentCatalog();
export default function AtlasShips({
  source,
  finish,
  faction,
  choose,
  close,
}: {
  source: Source;
  finish: Finish;
  faction: string;
  choose: (style: (typeof styles)[number]) => void;
  close: () => void;
}) {
  const pane = useRef<HTMLDialogElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const [ship, setShip] = useState(PREFAB_SHIPS[0]);
  const [mode, setMode] = useState<"flight" | "deck" | "services">("deck");
  const [kit, setKit] = useState(source.kit);
  const [status, setStatus] = useState("Streaming the ship kit…");
  const motion = useRef({ state: "running" as MachineryState, paused: false });
  useLayoutEffect(() => {
    const dialog = pane.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useEffect(() => {
    if (kit || !source.host) return;
    const stop = new AbortController();
    void source.host
      .assembly(stop.signal, "ship")
      .then((data) => {
        if (!stop.signal.aborted) setKit(data);
      })
      .catch(() => {
        if (!stop.signal.aborted)
          setStatus("Ship kit unavailable. Reopen the viewer to retry.");
      });
    return () => stop.abort();
  }, [source, kit]);
  useEffect(() => {
    if (!kit) return;
    const element = canvas.current!;
    setStatus("Assembling " + ship.name + "…");
    const engine = new Engine(element, true, { stencil: true });
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    const camera = new ArcRotateCamera(
      "fleet",
      Math.PI + 0.36,
      mode === "flight" ? 1.07 : 0.76,
      40,
      new Vector3(0, 1, 0),
      scene,
    );
    camera.minZ = 0.05;
    camera.maxZ = 2000;
    camera.lowerRadiusLimit = 2;
    camera.wheelDeltaPercentage = 0.03;
    camera.attachControl(element, false);
    configureOrbitScenePicking(scene);
    const stats = prefabStats(ship, catalog);
    const size = () =>
      Math.max(
        8,
        1.55 *
          Math.max(
            (stats.lengthM + 0.35 * stats.beamM) /
              Math.max(
                0.25,
                element.clientWidth / Math.max(1, element.clientHeight),
              ),
            stats.beamM + 0.2 * stats.lengthM,
          ),
      );
    let radius = size();
    camera.radius = radius;
    const observer = new ResizeObserver(() => {
      engine.resize();
      camera.radius *= size() / radius;
      radius = size();
    });
    observer.observe(element);
    const key = new DirectionalLight("key", new Vector3(0.5, -1, 0.35), scene);
    key.intensity = 2.05;
    key.diffuse = new Color3(1, 0.88, 0.8);
    const fill = new HemisphericLight("fill", Vector3.Up(), scene);
    fill.intensity = 0.76;
    fill.groundColor = new Color3(0.25, 0.21, 0.44);
    const rim = new DirectionalLight(
      "rim",
      new Vector3(-1, -0.28, -0.6),
      scene,
    );
    rim.diffuse = new Color3(0.37, 0.52, 1);
    rim.intensity = 1.35;
    createPbrLightBudget(scene);
    const lights = createOrbitalLighting(scene);
    let disposed = false;
    let active: Awaited<ReturnType<typeof createPrefabShipView>> | undefined;
    const localTemplate = {
      ...(finish.original ? kit : withPalette(kit, { id: faction, ...finish })),
      services: mode === "services",
      playback: motion.current,
      decor: { seed: 713, placement: "study" as const },
    };
    void createPrefabShipView(scene, ship, {
      catalog,
      view: mode === "flight" ? "flight" : "deck",
      localTemplate,
    })
      .then((view) => {
        if (disposed) {
          view.dispose();
          return;
        }
        active = view;
        setStatus("");
        engine.runRenderLoop(() => scene.render());
      })
      .catch((error) => {
        if (!disposed)
          setStatus("Unable to assemble " + ship.name + " · " + String(error));
      });
    return () => {
      disposed = true;
      observer.disconnect();
      engine.stopRenderLoop();
      active?.dispose();
      lights.dispose();
      scene.dispose();
      engine.dispose();
    };
  }, [ship, mode, kit, finish, faction]);
  return createPortal(
    <dialog className="at-ships" ref={pane} aria-label="Ships" onCancel={close}>
      <AtlasBar>
        <select
          aria-label="Ship"
          value={ship.id}
          onChange={(e) =>
            setShip(PREFAB_SHIPS.find((p) => p.id === e.target.value)!)
          }
        >
          {PREFAB_SHIPS.map((p) => (
            <option value={p.id} key={p.id}>
              {p.name} · {p.id}
            </option>
          ))}
        </select>
        {(["flight", "deck", "services"] as const).map((m) => (
          <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
            {m}
          </button>
        ))}
        <select
          aria-label="Ship finish"
          value={faction}
          onChange={(e) => choose(styles.find((s) => s.id === e.target.value)!)}
        >
          {styles.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Ship power preview"
          defaultValue="running"
          onChange={(e) =>
            (motion.current.state = e.target.value as MachineryState)
          }
        >
          <option value="running">Running</option>
          <option value="off">Off</option>
          <option value="overload">Overcharged</option>
          <option value="damaged">Damaged</option>
        </select>
      </AtlasBar>
      <canvas ref={canvas} aria-label="Orbit assembled ship" />
      <footer role="status">
        {mode !== "services" && (
          <>
            {mode === "deck" && (
              <OutputSlider controls={motion.current} channel="load" />
            )}
            <OutputSlider controls={motion.current} channel="thrust" />
          </>
        )}
        {status || "Drag to orbit · Scroll to zoom · Right-drag to pan"}
      </footer>
    </dialog>,
    document.body,
  );
}
