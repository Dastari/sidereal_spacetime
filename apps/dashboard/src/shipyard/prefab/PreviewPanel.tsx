/**
 * Draft editor for the 3D prefab. Owns one Babylon engine and right-handed scene; the ship
 * itself comes from `@sidereal/render/prefab-ship` (loaded on demand). Edits are debounced
 * into `update(doc)`. Pointer gestures use the same draft commands as the plan.
 */
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Engine } from "@babylonjs/core/Engines/engine";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  deriveInterior,
  prefabOrigin,
  prefabStats,
} from "@sidereal/content/ship-prefab";
import { useMemo, useEffect, useReducer, useRef, useState } from "react";
import type { ArcRotateCameraPointersInput } from "@babylonjs/core/Cameras/Inputs/arcRotateCameraPointersInput";
import type { LocalTemplate } from "@sidereal/render/prefab-ship";
import { bindSpatialInput, type SpatialTools } from "./spatial-input";
import {
  DECK_PITCH,
  EXPLODED_PITCH,
  deckOffset,
  projectDeck,
  topDeck,
} from "./deck-draft";
import { readOrbitalKit } from "@sidereal/render/orbital-kit";
import { RoomDressing } from "./RoomDressing";
import { setRoomDressing, nextVariation } from "./room-dressing";
import { OrbitalFinish } from "./orbital-finish";
import { withPalette, type AtlasPalette } from "../../atlas/finishes";
import {
  initialRoute,
  routeHistory,
  type ServiceGrid,
  type ServiceMode,
} from "./orbital-service-edit";
import { bindOutfitInput, type OutfitTool } from "./outfit-input";
import type { ShipDraftExtensions } from "@sidereal/sim/ship-draft-ops";
import { bindServiceInput } from "./orbital-service-input";
import { mountEditorCanvas } from "../../editor/mountEditorCanvas";
import { configureOrbitScenePicking } from "../../editor/orbitScenePicking";

type Doc = ShipPrefabDocumentV1;
type ShipViewModule = typeof import("@sidereal/render/prefab-ship");
type ShipView = Awaited<ReturnType<ShipViewModule["createPrefabShipView"]>>;
export type PreviewMode = "flight" | "deck";

async function loadShipView(): Promise<ShipViewModule> {
  return import("@sidereal/render/prefab-ship");
}

export default function PreviewPanel({
  extensions,
  outfit,
  seed,
  setSeed,
  doc,
  draft,
  deck,
  catalog,
  mode,
  onMode,
  tools,
  layers,
  select,
  apply,
}: SpatialTools & {
  extensions?: ShipDraftExtensions;
  outfit?: OutfitTool;
  seed: number;
  setSeed: (seed: number) => void;
  doc: Doc;
  draft: Doc;
  deck: number;
  catalog: PrefabComponentCatalog;
  mode: PreviewMode;
  onMode: (m: PreviewMode) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState("Starting the 3D preview");
  const [failed, setFailed] = useState(false);
  const [metrics, setMetrics] = useState("");
  const [expanded, setExpanded] = useState(false);
  const motion = useRef<NonNullable<LocalTemplate["playback"]>>({
    state: "running",
    paused: false,
  });
  const [kit, setLocalTemplate] = useState<LocalTemplate>();
  const [palette, setPalette] = useState<AtlasPalette>();
  const [displayKit, setDisplayKit] = useState<LocalTemplate>();
  const savedRoutes = extensions?.servicePipes;
  const persistent = !!savedRoutes || !!outfit?.pipes;
  const installations = useMemo(
    () => ({
      ...extensions,
      deckIndex: deck,
      ...(persistent && { servicePipes: savedRoutes ?? [] }),
    }),
    [deck, extensions, persistent, savedRoutes],
  );
  const [services, setServices] = useState(false);
  const [routeMode, setRouteMode] = useState<ServiceMode>("orbit");
  const [routes, editRoute] = useReducer(routeHistory, new Map());
  const routeId = draft.id + ":" + deck;
  const history = routes.get(routeId) ?? initialRoute;
  const [support, setSupport] = useState<ServiceGrid & { doc: Doc }>();
  const servicesShown =
    services && displayKit?.services && displayKit.level === deck;
  const grid = servicesShown && support?.doc === doc ? support : undefined;
  const edits = services && !persistent ? history.present : undefined;
  const tileCount = useMemo(
    () =>
      grid &&
      [...grid.slots].filter(
        (key) => history.present.get(key) ?? grid.automatic.has(key),
      ).length,
    [grid, history.present],
  );
  const [selected, setSelected] = useState("");
  const [dressing, setDressing] = useState<"study" | "surfaces" | "hidden">(
    "study",
  );
  const room = doc.rooms.find((r) => r.id === selected) ?? doc.rooms[0];
  const localTemplate = useMemo<LocalTemplate | undefined>(
    () =>
      kit && {
        // The utility deck uses fixed channel colours as a routing legend.
        ...(palette && !services ? withPalette(kit, palette) : kit),
        playback: motion.current,
        level: deck,
        covered: deck < topDeck(draft),
        above: deck < topDeck(draft) ? projectDeck(draft, deck + 1) : undefined,
        services,
        serviceEdits: edits,
        decor:
          dressing === "hidden" ? undefined : { placement: dressing, seed },
        stair: landingOf(draft, deck),
      },
    [kit, deck, dressing, seed, draft, services, edits, palette, persistent],
  );
  const latestTemplate = useRef(localTemplate);
  latestTemplate.current = localTemplate;

  const [webGPU, setWebGPU] = useState(false);
  const [fallback, setFallback] = useState("");
  const [overview, setOverview] = useState(false);
  useEffect(() => {
    if (!outfit) return;
    setOverview(false);
    setServices(outfit.pipes && !!kit);
    onMode("deck");
    setRouteMode("orbit");
  }, [outfit?.pipes, kit]);
  const stack = overview && draft.decks.length > 1;
  const [stackError, setStackError] = useState("");
  const [hint, setHint] = useState("");
  const [kitError, setKitError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const [shown, setShown] = useState<Doc>();
  const ctx = useRef<{
    canvas: HTMLCanvasElement;
    scene: Scene;
    camera: ArcRotateCamera;
    view: ShipView | null;
    otherDecks: Map<number, ShipView>;
    busy: Promise<void>;
    refreshShadows: () => void;
    disposed: boolean;
  } | null>(null);
  const latestMode = useRef(mode);
  latestMode.current = mode;
  const latest = useRef(doc);
  latest.current = doc;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    setFailed(false);
    setMetrics("");
    setShown(undefined);
    const canvas = mountEditorCanvas(el, "3D prefab ship preview");
    let cancelled = false;
    let release: (() => void) | undefined;
    const retryGL = (reason: string) => {
      if (cancelled) return;
      setFallback("Using WebGL2 · " + reason);
      setWebGPU(false);
    };
    const start = (engine: AbstractEngine) => {
      if (cancelled) return engine.dispose();
      const scene = new Scene(engine);
      scene.useRightHandedSystem = true;
      scene.clearColor = new Color4(0.023, 0.034, 0.093, 1);
      const camera = new ArcRotateCamera(
        "prefab-preview-camera",
        Math.PI + 0.34,
        localTemplate && latestMode.current === "deck" ? 0.84 : Math.PI / 3,
        40,
        new Vector3(0, 1.55, 0),
        scene,
      );
      camera.minZ = 0.05;
      camera.maxZ = 2000;
      camera.lowerRadiusLimit = 3;
      camera.upperRadiusLimit = 400;
      camera.wheelDeltaPercentage = 0.01;
      camera.attachControl(false, false, 1);
      configureOrbitScenePicking(scene, { skipPointerMovePicking: true });
      const fill = new HemisphericLight(
        "prefab-fill",
        new Vector3(0.2, 1, 0.1),
        scene,
      );
      fill.diffuse = new Color3(0.83, 0.88, 1);
      fill.groundColor = new Color3(0.25, 0.21, 0.44);
      fill.intensity = 0.76;
      const key = new DirectionalLight(
        "prefab-key",
        new Vector3(0.5, -1, 0.35),
        scene,
      );
      key.diffuse = new Color3(1, 0.88, 0.8);
      key.intensity = 2.05;
      const rim = new DirectionalLight(
        "prefab-rim",
        new Vector3(-1, -0.28, -0.6),
        scene,
      );
      rim.diffuse = new Color3(0.37, 0.52, 1);
      rim.intensity = 1.35;
      // Draft geometry is static between edits. Rebuild the caster list only on a
      // draft or cutaway change, and let Babylon retry until all shaders are ready.
      key.position = key.direction.scale(-90);
      key.autoCalcShadowZBounds = true;
      const shadows = new ShadowGenerator(1024, key);
      shadows.usePercentageCloserFiltering = true;
      shadows.filteringQuality = ShadowGenerator.QUALITY_LOW;
      shadows.normalBias = 0.018;
      shadows.bias = 0.00035;
      const shadowMap = shadows.getShadowMap()!;
      shadowMap.refreshRate = 0;
      const state = {
        refreshShadows() {
          if (!this.view) return;
          shadowMap.renderList = [this.view, ...this.otherDecks.values()]
            .flatMap((v) => v.root.getChildMeshes())
            .filter((mesh) => {
              if (
                !mesh.isEnabled() ||
                mesh.metadata?.role === "effect" ||
                mesh.material?.needAlphaBlendingForMesh(mesh)
              )
                return false;
              mesh.receiveShadows = true;
              return true;
            });
          shadowMap.resetRefreshCounter();
        },
        canvas,
        scene,
        camera,
        view: null as ShipView | null,
        otherDecks: new Map<number, ShipView>(),
        busy: Promise.resolve(),
        disposed: false,
      };
      ctx.current = state;
      engine.runRenderLoop(() => scene.render());
      const resize = new ResizeObserver(() => engine.resize());
      resize.observe(el);
      const frame = (d: Doc) => {
        const s = prefabStats(d, catalog);
        const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
        camera.radius = Math.max(
          8,
          1.52 *
            Math.max(
              (s.lengthM + 0.35 * s.beamM) / aspect,
              s.beamM + 0.2 * s.lengthM,
            ),
        );
      };
      setStatus("Loading the ship view and kit");
      loadShipView()
        .then(async (mod) => {
          if (state.disposed) return;
          // Each glTF completion raises every scene material's light count, even
          // on earlier decks. Install the engine's synchronous cap before loading.
          // The scene releases it on disposal. Keep current receiver ordering.
          mod.createPbrLightBudget(scene);
          if (localTemplate) {
            const { createOrbitalLighting } =
              await import("@sidereal/render/prefab-ship/orbital-lighting");
            if (state.disposed) return;
            createOrbitalLighting(scene);
          }
          const initial = latest.current;
          const view = await mod.createPrefabShipView(scene, initial, {
            installations,
            localTemplate,
            catalog,
            view: mode,
          });
          if (state.disposed) return view.dispose();
          state.view = view;
          view.setView(latestMode.current);
          state.refreshShadows();
          frame(initial);
          setShown(initial);
          setDisplayKit(localTemplate);
          setStatus("");
          setMetrics(describe(view));
        })
        .catch((e) => {
          if (state.disposed) return;
          setFailed(true);
          setStatus(
            `The 3D ship view is not available yet: ${String(e instanceof Error ? e.message : e)}`,
          );
        });
      release = () => {
        state.disposed = true;
        resize.disconnect();
        for (const view of state.otherDecks.values()) view.dispose();
        state.otherDecks.clear();
        state.view?.dispose();
        engine.stopRenderLoop();
        scene.dispose();
        engine.dispose();
        ctx.current = null;
      };
    };
    if (webGPU) {
      setStatus("Starting WebGPU");
      void import("@sidereal/render/webgpu-backend")
        .then(({ createWebGPUEngine }) =>
          cancelled
            ? undefined
            : createWebGPUEngine(canvas, retryGL, "fallback"),
        )
        .then((engine) => {
          if (engine) start(engine);
          else retryGL("WebGPU is unavailable here");
        })
        .catch((e) => retryGL(e instanceof Error ? e.message : String(e)));
    } else {
      try {
        start(
          new Engine(canvas, true, {
            preserveDrawingBuffer: false,
            stencil: true,
          }),
        );
      } catch (e) {
        setFailed(true);
        setStatus(
          "WebGL is unavailable here · " +
            (e instanceof Error ? e.message : String(e)),
        );
      }
    }
    return () => {
      cancelled = true;
      release?.();
      canvas.remove();
    };
  }, [catalog, kit, webGPU]);

  // Debounced document updates, serialised so rebuilds never overlap.
  useEffect(() => {
    const c = ctx.current;
    if (!c?.view || !shown) return;
    if (shown === doc && displayKit === localTemplate) {
      setStatus("");
      return;
    }
    const t = window.setTimeout(() => {
      c.busy = c.busy
        .then(async () => {
          if (c.disposed || !c.view) return;
          if (latest.current !== doc) return;
          if (
            localTemplate?.services &&
            latestTemplate.current !== localTemplate
          )
            return;
          setStatus("Rebuilding");
          await c.view.update(doc, localTemplate, installations);
          if (c.disposed) return;
          c.view.setTheme(doc.theme);
          c.refreshShadows();
          setShown(doc);
          setDisplayKit(localTemplate);
          setStatus("");
          setMetrics(describe(c.view));
        })
        .catch((e) => {
          if (!c.disposed)
            setStatus(
              `Preview update failed: ${String(e instanceof Error ? e.message : e)}`,
            );
        });
    }, 180);
    return () => window.clearTimeout(t);
  }, [doc, shown, displayKit, localTemplate]);

  // Reuse the renderer's exact cell and socket rules. Recompute only when the
  // underlying hull changes, never on pointer movement or route history edits.
  useEffect(() => {
    const c = ctx.current;
    if (!servicesShown || !c?.view || doc !== shown) return;
    let cancelled = false;
    const stair = landingOf(draft, deck);
    loadShipView()
      .then(({ orbitalServiceGrid }) => {
        if (cancelled || c.disposed || !c.view) return;
        const { cells, automatic } = orbitalServiceGrid(
          doc,
          c.view.dressed,
          deriveInterior(doc, 0, catalog),
          stair?.upper ? stair.at : undefined,
        );
        const key = ({ x, y }: { x: number; y: number }) => x + "," + y;
        setSupport({
          doc,
          slots: new Set(cells.map(key)),
          automatic: new Set(automatic.map(key)),
        });
      })
      .catch((e) => {
        if (!cancelled) setStatus("Service grid unavailable · " + String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [doc, shown, servicesShown, draft, deck, catalog]);

  useEffect(() => {
    const c = ctx.current;
    if (!c?.view || doc !== shown) return;
    const input = c.camera.inputs.attached
      .pointers as ArcRotateCameraPointersInput;
    if (
      outfit &&
      mode === "deck" &&
      !stack &&
      outfit.pipes === services &&
      (!services || servicesShown)
    ) {
      input.buttons = [1, 2];
      return bindOutfitInput(
        c,
        prefabOrigin(doc),
        deck * DECK_PITCH + (services ? 0.165 : 0.1875),
        outfit,
      );
    }
    if ((services && persistent) || outfit) {
      input.buttons = [0, 1, 2];
      return;
    }
    if (services) {
      input.buttons = routeMode === "orbit" ? [0, 1, 2] : [1, 2];
      if (!grid || routeMode === "orbit") return;
      return bindServiceInput(
        c,
        prefabOrigin(doc),
        deck * DECK_PITCH,
        grid.slots,
        routeMode,
        (stroke) =>
          editRoute({ id: routeId, action: { type: routeMode, grid, stroke } }),
        setHint,
      );
    }
    input.buttons = stack || tools.tool === "select" ? [0, 1, 2] : [1, 2];
    if (stack) return;
    return bindSpatialInput(
      c.canvas,
      c.scene,
      c.camera,
      doc,
      catalog,
      mode,
      { tools, layers, select, apply },
      setHint,
      deck * DECK_PITCH,
    );
  }, [
    doc,
    shown,
    catalog,
    mode,
    tools,
    layers,
    select,
    apply,
    deck,
    stack,
    services,
    routeMode,
    routeId,
    grid,
    outfit,
    persistent,
    servicesShown,
  ]);

  // Keep the working view alive. Build the remaining layers only while inspecting the
  // stack. Mode changes just move the roots and toggle the existing cutaway meshes.
  useEffect(() => {
    const c = ctx.current;
    if (!c?.view || shown !== doc || displayKit !== localTemplate) return;
    setStackError("");
    if (!stack) return;
    let cancelled = false;
    const build = async () => {
      const mod = await loadShipView();
      for (const { index } of draft.decks) {
        if (cancelled || c.disposed) return;
        if (index === deck) continue;
        const slice = projectDeck(draft, index);
        if (!slice.volumes.some((v) => v.tiles.length)) continue;
        const view = await mod.createPrefabShipView(c.scene, slice, {
          installations: { ...extensions, deckIndex: index },
          // The active deck owns the local light budget. Additional decks keep their
          // emissive surfaces without compiling more per-room lights into every shader.
          roomLights: 0,
          localTemplate: localTemplate && {
            ...localTemplate,
            level: index,
            covered: index < topDeck(draft),
            above:
              index < topDeck(draft)
                ? projectDeck(draft, index + 1)
                : undefined,
            stair: landingOf(draft, index),
          },
          catalog,
          view: latestMode.current,
        });
        if (cancelled || c.disposed) return view.dispose();
        view.setView(latestMode.current);
        view.root.position.set(
          ...deckOffset(doc, slice, index, latestMode.current === "deck"),
        );
        c.otherDecks.set(index, view);
        c.refreshShadows();
        if (c.view) setMetrics(describe(c.view, ...c.otherDecks.values()));
      }
    };
    build().catch((e) => {
      if (!cancelled && !c.disposed)
        setStackError(
          `Stack unavailable · ${e instanceof Error ? e.message : String(e)}`,
        );
    });
    return () => {
      cancelled = true;
      for (const view of c.otherDecks.values()) view.dispose();
      c.otherDecks.clear();
      if (!c.disposed) c.refreshShadows();
    };
  }, [catalog, doc, draft, shown, deck, stack, localTemplate, displayKit]);

  // A route edit swaps the utility meshes in place. Keep the camera at the
  // selected deck's elevation while those meshes are being rebuilt.
  const frameReady = servicesShown || displayKit === localTemplate;
  useEffect(() => {
    const c = ctx.current;
    if (!c?.view || shown !== doc || !frameReady) return;
    if (stack && mode === "deck" && c.camera.beta > 0.95) c.camera.beta = 0.95;
    const pitch = stack && mode === "deck" ? EXPLODED_PITCH : DECK_PITCH;
    const height = stack ? topDeck(draft) * pitch : 0;
    const centre = stack ? height / 2 : deck * pitch;
    c.camera.target.y += centre;
    const radius = c.camera.radius;
    const zoom =
      Math.max(radius, Math.min(400, radius + height * 1.15)) / radius;
    c.camera.radius *= zoom;
    c.view.root.position.y = deck * pitch;
    c.view.setView(mode);
    for (const [index, view] of c.otherDecks) {
      view.root.position.y = index * pitch;
      view.setView(mode);
    }
    c.refreshShadows();
    setMetrics(describe(c.view, ...c.otherDecks.values()));
    return () => {
      c.camera.target.y -= centre;
      c.camera.radius /= zoom;
    };
  }, [mode, deck, draft, doc, shown, stack, frameReady]);

  return (
    <section
      className="prefab-preview"
      data-expanded={expanded}
      aria-label="3D preview"
      onKeyDown={(event) => {
        if (!services || persistent || !(event.ctrlKey || event.metaKey))
          return;
        const key = event.key.toLowerCase();
        if (key !== "z" && key !== "y") return;
        event.stopPropagation();
        event.preventDefault();
        editRoute({
          id: routeId,
          action: { type: key === "y" || event.shiftKey ? "redo" : "undo" },
        });
      }}
    >
      <header>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-pressed={expanded}
        >
          {expanded ? "Split view" : "Expand"}
        </button>
        <div
          className="pf-segmented"
          role="radiogroup"
          aria-label="Preview view"
        >
          {(["flight", "deck"] as const).map((m) => (
            <button
              key={m}
              role="radio"
              aria-checked={!services && mode === m}
              onClick={() => {
                setServices(false);
                onMode(m);
              }}
            >
              {m === "flight" ? "Flight" : "Deck"}
            </button>
          ))}
          {kit && (
            <button
              role="radio"
              aria-checked={services}
              onClick={() => {
                setServices(true);
                onMode("deck");
                setOverview(false);
              }}
            >
              Services
            </button>
          )}
        </div>
        {draft.decks.length > 1 && !services && (
          <button
            type="button"
            aria-pressed={stack}
            title="Inspect all decks. Flight assembles the hull, Deck separates the cutaways."
            onClick={() => setOverview(!stack)}
          >
            Stack
          </button>
        )}
        <button
          type="button"
          aria-pressed={webGPU}
          title="Switch rendering backend"
          onClick={() => {
            setFallback("");
            setWebGPU(!webGPU);
          }}
        >
          {webGPU ? "WebGPU" : "WebGL2"}
        </button>
        <input
          hidden
          ref={file}
          type="file"
          aria-label="Local Orbital kit"
          accept=".gz"
          onChange={async (event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            if (!files.length) return;
            try {
              setLocalTemplate(await readOrbitalKit(files));
              setKitError("");
            } catch (e) {
              setKitError(e instanceof Error ? e.message : String(e));
            }
          }}
        />
        <button
          type="button"
          title="Choose assets/source/ship-kit/orbital-r001/orbital.kit.gz"
          aria-pressed={!!localTemplate}
          onClick={() => {
            setKitError("");
            if (localTemplate) {
              setServices(false);
              setPalette(undefined);
              setLocalTemplate(undefined);
            } else file.current?.click();
          }}
        >
          {localTemplate ? "Orbital · Reset" : "Load kit"}
        </button>
        {kit && (
          <div hidden={services}>
            <OrbitalFinish value={palette} change={setPalette} />
          </div>
        )}
        <span className="pf-preview-metrics" title={metrics}>
          {metrics}
        </span>
      </header>
      {kit && !services && mode === "deck" && (
        <div className="pf-deckstrip">
          <label>
            Machinery{" "}
            <select
              aria-label="Machinery preview"
              defaultValue={motion.current.state}
              onChange={(e) => {
                motion.current.state = e.target
                  .value as typeof motion.current.state;
              }}
            >
              <option value="off">Off</option>
              <option value="running">Running</option>
              <option value="overload">Overload</option>
            </select>
          </label>
          <select
            aria-label="Décor preview"
            value={dressing}
            onChange={(e) => setDressing(e.target.value as typeof dressing)}
          >
            <option value="study">Furnishing ideas</option>
            <option value="surfaces">
              {seed === 1 ? "As aboard" : "Room finishes"}
            </option>
            <option value="hidden">Hide décor</option>
          </select>
          {dressing !== "hidden" && room && !doc.authoredGameplay && (
            <>
              <select
                aria-label="Room to dress"
                value={room.id}
                onChange={(e) => setSelected(e.target.value)}
              >
                {doc.rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
              <RoomDressing
                compact
                room={room}
                previewSeed={seed}
                change={(choice) =>
                  apply("Change room décor", {
                    doc: setRoomDressing(doc, room.id, choice),
                  })
                }
              />
              <button
                type="button"
                title="Preview a new variation for automatic rooms. Pin a variation to prioritize its room."
                disabled={!doc.rooms.some((r) => r.dressingSeed === undefined)}
                onClick={() => setSeed(nextVariation(seed))}
              >
                Shuffle · {seed}
              </button>
              {seed !== 1 && (
                <button type="button" onClick={() => setSeed(1)}>
                  Reset preview
                </button>
              )}
            </>
          )}
          <span>
            {dressing === "study"
              ? "Preview furniture · pinned rooms first"
              : dressing === "surfaces"
                ? seed === 1
                  ? "Installed fittings and room finishes"
                  : "Shuffled preview · pin a variation to save it"
                : "Décor hidden in preview"}
          </span>
        </div>
      )}
      {services && persistent && (
        <div className="pf-deckstrip pf-service-tools">
          <span>
            {savedRoutes?.filter((p) => p.deckIndex === deck).length ?? 0} saved
            routes · Outfit → Piping
          </span>
        </div>
      )}
      {services && !persistent && (
        <div
          className="pf-deckstrip pf-service-tools"
          role="group"
          aria-label="Service routing"
        >
          {(["orbit", "draw", "erase"] as const).map((tool) => (
            <button
              key={tool}
              type="button"
              aria-pressed={routeMode === tool}
              disabled={tool !== "orbit" && !grid?.slots.size}
              onClick={() => setRouteMode(tool)}
            >
              {tool === "draw"
                ? "Lay bundle"
                : tool === "erase"
                  ? "Erase"
                  : "Orbit"}
            </button>
          ))}
          <button
            type="button"
            disabled={!history.past.length}
            title="Undo route (Ctrl+Z)"
            onClick={() => editRoute({ id: routeId, action: { type: "undo" } })}
          >
            Undo
          </button>
          <button
            type="button"
            disabled={!history.future.length}
            title="Redo route (Ctrl+Shift+Z)"
            onClick={() => editRoute({ id: routeId, action: { type: "redo" } })}
          >
            Redo
          </button>
          <button
            type="button"
            disabled={!tileCount}
            title="Remove all bundles on this deck"
            onClick={() =>
              grid &&
              editRoute({ id: routeId, action: { type: "clear", grid } })
            }
          >
            Clear deck
          </button>
          <button
            type="button"
            disabled={!history.present.size}
            title="Restore automatic routing on this deck"
            onClick={() =>
              editRoute({ id: routeId, action: { type: "automatic" } })
            }
          >
            Auto route
          </button>
          <span>
            {tileCount ?? "…"} {tileCount === 1 ? "cell" : "cells"} · Preview
            only
          </span>
        </div>
      )}
      <div
        className="prefab-preview-canvas"
        data-route={services ? routeMode : undefined}
      >
        <div className="pf-engine" ref={host} />
        {(status || kitError || stackError) && (
          <p
            className={`prefab-preview-status${failed ? " failed" : ""}`}
            role="status"
          >
            {kitError || stackError || status}
          </p>
        )}
      </div>
      <footer>
        {outfit
          ? outfit.pipes && !kit
            ? "Load the local Orbital kit to edit pipe runs in 3D"
            : outfit.pipes !== services || stack || mode !== "deck"
              ? "Return to the working deck to place items"
              : outfit.pipes
                ? "Click to set route points · Right drag to orbit"
                : "Click to set the prop centre · Right drag to orbit"
          : services && persistent
            ? "Open Outfit → Piping to edit routes"
            : services
              ? hint ||
                (routeMode === "orbit"
                  ? "Bundled services · Red power · Blue data · Yellow air · Silver coolant"
                  : "Click or drag over full cells · Right drag to orbit · Esc cancels")
              : stack
                ? `${mode === "deck" ? "Exploded cutaway" : "Assembled hull"} · ${draft.decks.length} decks · Turn off Stack to edit in 3D`
                : hint ||
                  fallback ||
                  "Right drag to orbit · Middle drag to pan · Wheel to zoom"}
      </footer>
    </section>
  );
}

/** A stair requires two coincident landings, both explicitly labelled in the draft. */
function landingOf(draft: Doc, index: number): LocalTemplate["stair"] {
  const isLanding = (r: Doc["rooms"][number]) =>
    r.type === "corridor" &&
    r.label === "LIFT" &&
    r.rect[2] - r.rect[0] === 4 &&
    r.rect[3] - r.rect[1] === 4;
  const local = draft.rooms.find((r) => r.deck === index && isLanding(r));
  if (!local) return;
  const mate = draft.rooms.find(
    (r) =>
      Math.abs(r.deck - index) === 1 &&
      isLanding(r) &&
      r.rect.every((v, i) => v === local.rect[i]),
  );
  if (!mate) return;
  return { at: [local.rect[0], local.rect[1] + 1], upper: mate.deck < index };
}

function describe(...views: ShipView[]): string {
  try {
    const m = {
      meshes: 0,
      instances: 0,
      triangles: 0,
      componentGlbs: 0,
      componentStandins: 0,
    };
    for (const view of views) {
      const value = view.metrics();
      for (const key of Object.keys(m) as (keyof typeof m)[])
        m[key] += value[key];
    }
    return `${m.meshes} meshes · ${m.instances} instances · ${(m.triangles / 1000).toFixed(0)}k triangles · ${m.componentGlbs} GLB / ${m.componentStandins} stand-in parts`;
  } catch {
    return "";
  }
}
