import { nativeShadersRequested } from "@sidereal/render/native-shaders";
import type {
  CaptureControls,
  RenderDiagnostics,
} from "@sidereal/render/diagnostics";
import type { DebugFeature } from "@sidereal/render/debug-features";
import {
  steadyCrewDetails,
  shareCrewBounds,
  mergeFurniture,
  prepareRooms,
  skipCoveredGaitTracks,
  RENDER_QUALITY_DEFAULTS,
  RENDER_SCALES,
  type RenderQuality,
} from "@sidereal/render/render-quality";
import {
  choiceRowHeight,
  drawSegmented,
  drawSwitch,
} from "./kit/choices/toggles";
import { drawFactList, type Fact } from "./kit/data/facts";
import { drawStatusMessage } from "./kit/data/paint";
import { createScrollArea } from "./kit/data/scroll-area";
import {
  drawButton,
  drawPlate,
  drawSectionHeading,
  drawText,
  iconPainter,
} from "./kit/display";
import { iconButton } from "./kit/overlays/parts";
import { drawTabs } from "./kit/overlays/tabs";
import { contains, type Rect } from "./layout";
import {
  drawRendererSetting,
  renderBackendReadout,
  type RenderBackendControls,
} from "./render-backend-menu";
import { CanvasUI, palette } from "./toolkit";
import { createWindowManager } from "./window-manager";
export type { DebugFeature } from "@sidereal/render/debug-features";

const features: readonly [DebugFeature, string][] = [
  ["lighting", "Lighting"],
  ["equipment", "Equipment"],
  ["shadows", "Shadows"],
  ["planets", "Planets"],
  ["characters", "Characters"],
  ["globalIllumination", "Global illumination"],
  ["powerLights", "Room lights follow power"],
];
const overlays: readonly [DebugFeature, string][] = [
  ["skeleton", "Rig skeleton"],
  ["lightBounds", "Light volumes"],
  ["collision", "Collision"],
];
const experiments: readonly [DebugFeature, string][] = [
  ["directFxaa", "Direct FXAA"],
  ["fullGlowBlur", "Full ship glow blur"],
  ["earlySky", "Draw sky first"],
  ["fullIceCopy", "Full ice refraction"],
];
type Finish = Exclude<keyof RenderQuality, "renderScale" | "fogMotion">;
const finishes: readonly [Finish, string][] = [
  ["plastic", "Plastic finish"],
  ["ssao", "SSAO"],
  ["clearCoat", "Clear coat"],
  ["glow", "Glow and bloom"],
  ["fogDots", "Soft shapes in fog"],
];
const FOG_KINDS = [
  { value: "auto", label: "By place" },
  { value: "streaks", label: "Streaks" },
  { value: "smoke", label: "Smoke" },
] as const;
const ID = "diagnostics";
const known = (v: number | undefined, unit: string, digits = 2) =>
  v === undefined ? undefined : `${v.toFixed(digits)}\u00a0${unit}`;

/** Every reading of the renderer, by subject. */
function measured(
  data: RenderDiagnostics,
  backend?: RenderBackendControls,
): readonly (readonly [string, readonly Fact[]])[] {
  const { planetBuild, localLightBudget: local, sceneCapture: scene } = data;
  const snapshot = data.snapshotRendering;
  const roles = Object.entries(data.meshesByRole ?? {}).filter(
    ([, count]) => count.total > 0,
  );
  return [
    [
      "Frame",
      [
        {
          label: "Frame rate",
          value: known(data.fps, "fps", 1),
          tone: "primary",
        },
        { label: "Frame interval", value: known(data.frameMs, "ms") },
        { label: "Frame CPU", value: known(data.frameCpuMs, "ms") },
        { label: "Update CPU", value: known(data.updateCpuMs, "ms") },
        { label: "Render CPU", value: known(data.renderCpuMs, "ms") },
        {
          label: "GPU frame",
          value: known(data.gpuFrameMs, "ms") ?? "Unavailable",
        },
        {
          label: "WebGPU frames in flight",
          value:
            data.webgpuFramesInFlight === undefined
              ? undefined
              : data.webgpuFramesInFlight
                ? "Limit " + data.webgpuFramesInFlight
                : "Unlimited",
        },
        { label: "Draw calls", value: data.drawCalls },
        // Only after something went wrong. Its words are without private data already.
        ...(data.frameErrors?.kinds ?? []).slice(0, 4).map((kind): Fact => ({
          label: "Unfinished frames",
          value: `${kind.count} × ${kind.message}${kind.place ? ` (${kind.place})` : ""}`,
          tone: "danger",
        })),
      ],
    ],
    [
      "Meshes",
      [
        {
          label: "Active / total",
          value: `${data.activeMeshes} / ${data.totalMeshes}`,
        },
        ...roles.map(([label, count]): Fact => ({
          label,
          value: `${count.active} / ${count.total}`,
        })),
        { label: "Transparent", value: data.transparentMeshes },
        { label: "Active indices", value: data.activeIndices.toLocaleString() },
        {
          label: "Materials / textures",
          value: `${data.materials} / ${data.textures}`,
        },
        {
          label: "Last planet build",
          value: known(planetBuild?.lastBuildMs, "ms"),
        },
        {
          label: "Pending planet builds",
          value: planetBuild?.pendingBuilds ?? 0,
        },
      ],
    ],
    [
      "Lights",
      [
        {
          label: "Lit lights / eligible maps",
          value: `${data.lights} / ${data.shadowMaps}`,
        },
        {
          label: "Local light limit",
          value: local?.limit === "all" ? "All" : local?.limit,
        },
        {
          label: "Local enabled / eligible",
          value: local && `${local.enabledLights} / ${local.eligibleLights}`,
        },
        { label: "Local shadow lights", value: local?.enabledShadowLights },
        { label: "Allocated shadow maps", value: data.allocatedShadowMaps },
      ],
    ],
    [
      "Picture",
      [
        {
          label: "Renderer",
          value: backend
            ? renderBackendReadout(backend.state)
            : data.renderBackend === "webgpu"
              ? "WebGPU"
              : "WebGL2",
        },
        {
          label: "Render resolution",
          value: `${data.renderWidth} × ${data.renderHeight}`,
        },
        { label: "Hardware scale", value: data.hardwareScale.toFixed(2) },
        {
          label: "Scene IBL texture",
          value:
            data.environmentTexturePresent === undefined
              ? undefined
              : data.environmentTexturePresent
                ? "Present"
                : "None",
        },
        {
          label: "Camera passes",
          value: data.cameraPostProcesses?.length,
        },
        {
          label: "Pass names",
          value: data.cameraPostProcesses?.join(", ") || "None",
        },
        { label: "Scene capture", value: scene?.name ?? "None" },
        {
          label: "Capture size / MSAA",
          value: !scene
            ? "None"
            : scene.width === undefined
              ? "Awaiting allocation"
              : `${scene.width} × ${scene.height} / ${scene.samples}×`,
        },
        { label: "Custom targets", value: data.customRenderTargets },
        {
          label: "Snapshot rendering",
          value: !snapshot
            ? "Unavailable"
            : snapshot.enabled
              ? "Enabled"
              : snapshot.armed
                ? "Preparing"
                : snapshot.reason,
        },
        {
          label: "Camera radius / elevation",
          value:
            data.cameraRadius === undefined ||
            data.cameraElevationDegrees === undefined
              ? undefined
              : `${data.cameraRadius.toFixed(1)} m / ${data.cameraElevationDegrees.toFixed(1)}°`,
        },
      ],
    ],
  ];
}

/** The F3 window. It asks the renderer to measure only while it is open. */
export function createDiagnosticsUI(
  ui: CanvasUI,
  sample?: (enabled: boolean) => RenderDiagnostics | undefined,
  controls?: {
    metricsOnly?: boolean;
    capture?: CaptureControls;
    frameReport?: () =>
      | {
          label(): string;
          jumpLabel?(): string;
          start(travel?: boolean): boolean;
        }
      | undefined;
    toggle?: (key: DebugFeature) => void;
    reset?: () => void;
    quality?: (patch: Partial<RenderQuality>) => void;
    backend?: () => RenderBackendControls | undefined;
  },
) {
  let parts:
    | {
        manager: ReturnType<typeof createWindowManager>;
        page: ReturnType<typeof createScrollArea>;
      }
    | undefined;
  const kit = () =>
    (parts ??= {
      manager: createWindowManager(ui),
      page: createScrollArea(ui, "diagnostics-page", { label: "readings" }),
    });
  let refresh: ReturnType<typeof setInterval> | undefined;
  let cachedData: RenderDiagnostics | undefined;
  let lastSampledAt = -Infinity;
  let sampleDue = true;
  let phoneRect: Rect | undefined;
  let enabled: Partial<Record<DebugFeature, boolean>> = {};
  let quality: RenderQuality = { ...RENDER_QUALITY_DEFAULTS };
  let tab: "metrics" | "visuals" | "pipelines" = "metrics";
  let copied: "" | "Copied" | "Copy failed" = "";
  const remember = (data: RenderDiagnostics | undefined) => {
    if (data?.debugFeatures) enabled = { ...data.debugFeatures };
    if (data?.renderQuality) quality = { ...data.renderQuality };
  };
  const disabled = () => [
    ...features
      .filter(([key]) => enabled[key] === false)
      .map(([, label]) => label.toLowerCase()),
    // Glow is a render cost, and a player still sees that it is off.
    ...(enabled.glow === false ? ["glow"] : []),
  ];
  const changed = () =>
    disabled().length > 0 ||
    [...overlays, ...experiments].some(([key]) => enabled[key] === true) ||
    (Object.keys(RENDER_QUALITY_DEFAULTS) as (keyof RenderQuality)[]).some(
      (key) => quality[key] !== RENDER_QUALITY_DEFAULTS[key],
    );
  const close = () => {
    parts?.manager.close(ID);
    if (refresh !== undefined) clearInterval(refresh);
    refresh = undefined;
    cachedData = undefined;
    lastSampledAt = -Infinity;
    sampleDue = true;
    phoneRect = undefined;
    sample?.(false);
    ui.invalidate();
  };
  const refreshNow = () => {
    sampleDue = true;
    ui.repaint(ID, 0);
  };
  const isOpen = () => refresh !== undefined;

  type Column = { readonly x: number; y: number; readonly w: number };
  const heading = (at: Column, title: string, trailing?: string) => {
    at.y +=
      drawSectionHeading(ui, { ...at, h: 18 }, title, { trailing, size: 15 }) +
      8;
  };
  const write = (at: Column, text: string) => {
    for (const line of ui.wrap(text, at.w, 13, "body")) {
      drawText(ui, line.trimEnd(), at.x, at.y, {
        size: 13,
        color: palette.muted,
        face: "body",
      });
      at.y += 18;
    }
    at.y += 5;
  };
  const toggle = (
    at: Column,
    id: string,
    label: string,
    on: boolean,
    change?: (on: boolean) => void,
  ) => {
    const row = { label, on, disabled: !change, change: change ?? (() => {}) };
    drawSwitch(ui, id, { x: at.x - 8, y: at.y, w: at.w + 16, h: 0 }, row);
    at.y += choiceRowHeight(ui, row, at.w + 16) + 2;
  };

  function report(at: Column, capture: CaptureControls) {
    const remaining = capture.remainingMs(),
      json = capture.json(),
      w = (at.w - 12) / 3,
      h = ui.phone ? 40 : 34,
      fontSize = ui.phone ? 13 : 14;
    const box = (i: number) => ({ x: at.x + i * (w + 6), y: at.y, w, h });
    drawButton(
      ui,
      "diagnostics-record",
      remaining ? `Recording ${Math.ceil(remaining / 1000)} s` : "Capture 10 s",
      box(0),
      () => {
        copied = "";
        capture.start();
        refreshNow();
      },
      { disabled: remaining > 0, variant: "primary", fontSize },
    );
    drawButton(
      ui,
      "diagnostics-copy",
      copied || "Copy JSON",
      box(1),
      async () => {
        if (!json) return;
        try {
          await navigator.clipboard.writeText(json);
          copied = "Copied";
        } catch {
          copied = "Copy failed";
        }
        if (capture.json() === json) refreshNow();
      },
      { disabled: !json, fontSize },
    );
    drawButton(ui, "diagnostics-save", "Save JSON", box(2), capture.download, {
      disabled: !json,
      fontSize,
    });
    at.y += h + 12;
  }

  function visuals(at: Column, data: RenderDiagnostics) {
    const setQuality = controls?.quality;
    at.y += drawRendererSetting(ui, at, controls?.backend?.()) + 14;
    if (data.renderBackend === "webgpu" && globalThis.location) {
      // A fresh engine keeps Babylon's cached effects separate between the two runs.
      const url = new URL(location.href);
      const native = nativeShadersRequested(url.searchParams);
      drawButton(
        ui,
        "diagnostics-wgsl",
        native
          ? "Use translated shaders and reload"
          : "Use native WGSL and reload",
        { x: at.x, y: at.y, w: at.w, h: 36 },
        () => {
          url.searchParams.set("wgsl", native ? "0" : "1");
          location.assign(url.href);
        },
        { icon: "refresh", fontSize: 14 },
      );
      at.y += 46;
    }
    heading(at, "Render cost");
    for (const [key, label] of finishes)
      toggle(
        at,
        `diagnostics-quality-${key}`,
        label,
        quality[key] === true,
        setQuality &&
          ((on) => {
            quality = { ...quality, [key]: on };
            setQuality({ [key]: on });
            sampleDue = true;
            remember(sample?.(true));
            ui.invalidate();
          }),
      );
    drawText(ui, "Kind of fog", at.x, at.y + 6, { size: 15 });
    at.y += 30;
    drawSegmented(
      ui,
      "diagnostics-fog",
      { x: at.x, y: at.y, w: at.w, h: 36 },
      {
        label: "Kind of fog",
        options: FOG_KINDS,
        value: quality.fogKind,
        disabled: !setQuality,
        change(fogKind) {
          quality = { ...quality, fogKind };
          setQuality?.({ fogKind });
          ui.invalidate();
        },
      },
    );
    at.y += 46;
    drawText(ui, "Render scale", at.x, at.y + 6, { size: 15 });
    at.y += 30;
    drawSegmented(
      ui,
      "diagnostics-scale",
      { x: at.x, y: at.y, w: at.w, h: 36 },
      {
        label: "Render scale",
        options: RENDER_SCALES.map((scale) => {
          const percent = String(Math.round(scale * 100));
          return { value: percent, label: percent + "%" };
        }),
        value: String(Math.round(quality.renderScale * 100)),
        disabled: !setQuality,
        change: (value) => {
          const scale = RENDER_SCALES.find(
            (s) => String(Math.round(s * 100)) === value,
          );
          if (scale === undefined) return;
          quality = { ...quality, renderScale: scale };
          setQuality?.({ renderScale: scale });
          refreshNow();
        },
      },
    );
    at.y += 54;
    const group = (
      title: string,
      entries: readonly [DebugFeature, string][],
      usual: boolean,
    ) => {
      heading(at, title);
      for (const [key, label] of entries)
        toggle(
          at,
          `diagnostics-${key}`,
          label,
          enabled[key] ?? usual,
          controls?.toggle &&
            (() => {
              controls.toggle?.(key);
              sampleDue = true;
              remember(sample?.(true));
              ui.invalidate();
            }),
        );
      at.y += 12;
    };
    group("Render features", features, true);
    group("Debug overlays", overlays, false);
    group("Experiments", experiments, false);
    // Furniture is batched when the deck is built. A fresh scene also
    // keeps comparisons independent of the previous shader cache.
    if (typeof location !== "undefined") {
      const url = new URL(location.href);
      const worker = url.searchParams.get("structureWorker") === "1";
      drawButton(
        ui,
        "diagnostics-structure-worker",
        worker
          ? "Reload without structure worker"
          : "Reload with structure worker",
        { x: at.x, y: at.y, w: at.w, h: 36 },
        () => {
          url.searchParams.set("structureWorker", worker ? "0" : "1");
          location.assign(url);
        },
        { icon: "refresh" },
      );
      at.y += 46;
      const merged = mergeFurniture(url.searchParams);
      drawButton(
        ui,
        "diagnostics-chunks",
        merged
          ? "Reload with separate furniture paints"
          : "Reload with merged furniture paints",
        { x: at.x, y: at.y, w: at.w, h: 36 },
        () => {
          url.searchParams.set("chunks", merged ? "0" : "1");
          location.assign(url);
        },
        { icon: "refresh" },
      );
      at.y += 46;
      const gait = skipCoveredGaitTracks(url.searchParams);
      drawButton(
        ui,
        "diagnostics-gait-tracks",
        gait
          ? "Reload with all animation tracks"
          : "Reload skipping duplicate gait tracks",
        { x: at.x, y: at.y, w: at.w, h: 36 },
        () => {
          url.searchParams.set("gaitTracks", gait ? "0" : "1");
          location.assign(url);
        },
        { icon: "refresh" },
      );
      at.y += 46;
      const ahead = prepareRooms(url.searchParams);
      const limited = !!ui.phone || quality.preset === "low";
      drawButton(
        ui,
        "diagnostics-room-ahead",
        limited
          ? "Extra rooms off on Low and phones"
          : ahead
            ? "Reload without extra rooms at rest"
            : "Reload with extra rooms at rest",
        { x: at.x, y: at.y, w: at.w, h: 36 },
        () => {
          url.searchParams.set("roomAhead", ahead ? "0" : "1");
          location.assign(url);
        },
        { icon: "refresh", disabled: limited },
      );
      at.y += 46;
      const steady = steadyCrewDetails(url.searchParams);
      drawButton(
        ui,
        "diagnostics-steady-crew",
        steady
          ? "Reload with immediate crowd swaps"
          : "Reload with steadier crowd detail",
        { x: at.x, y: at.y, w: at.w, h: 36 },
        () => {
          url.searchParams.set("steadyCrew", steady ? "0" : "1");
          location.assign(url);
        },
        { icon: "refresh" },
      );
      at.y += 46;
      const sharedBounds = shareCrewBounds(url.searchParams);
      drawButton(
        ui,
        "diagnostics-crew-bounds",
        sharedBounds
          ? "Reload with separate crew bounds"
          : "Reload with shared crew bounds",
        { x: at.x, y: at.y, w: at.w, h: 36 },
        () => {
          url.searchParams.set("crewBounds", sharedBounds ? "0" : "1");
          location.assign(url);
        },
        { icon: "refresh" },
      );
      at.y += 46;
    }
    drawButton(
      ui,
      "diagnostics-reset",
      "Reset visuals",
      { x: at.x, y: at.y, w: at.w, h: 36 },
      () => {
        controls?.reset?.();
        sampleDue = true;
        remember(sample?.(true));
        ui.invalidate();
      },
      { icon: "refresh", disabled: !controls?.reset || !changed() },
    );
    at.y += 50;
    const scopes = data.debugOverlays?.collisionScopes ?? [];
    for (const line of [
      "Global illumination covers environment, ambient and hemispheric fill. Surfaces with baked or glowing textures stay visible.",
      "Lights without a range show their source and direction only.",
      ...(scopes.length
        ? scopes
        : ["Collision shows the footprints the simulation supplies."]),
      "Capture on motion can lag behind idle animation. Capture globals only changes glass lighting.",
      "Exhaust instances covers exterior plumes. Glow and glass can keep their own draws.",
      "These settings change this screen only and stay when F3 is closed.",
    ])
      write(at, line);
  }

  return {
    disabled,
    isOpen,
    toggle() {
      if (isOpen()) return close();
      sampleDue = true;
      refresh = setInterval(() => {
        sampleDue = true;
        ui.repaint(ID, 480);
      }, 500);
      ui.invalidate();
    },
    scroll(delta: number, x?: number, y?: number) {
      if (!parts || !isOpen()) return false;
      if (phoneRect) {
        if (x !== undefined && y !== undefined && !contains(phoneRect, x, y))
          return false;
        parts.page.scrollBy(0, delta);
        return true;
      }
      // Under a pointer the page takes the wheel itself.
      if (x !== undefined && y !== undefined)
        return parts.manager.scroll(delta, x, y);
      parts.page.scrollBy(0, delta);
      return true;
    },
    draw() {
      if (!isOpen()) return;
      ui.piece(ID, () => {
        const { manager, page } = kit();
        const now = performance.now();
        if (sampleDue || !cachedData || now - lastSampledAt >= 480) {
          cachedData = sample?.(true);
          lastSampledAt = now;
          sampleDue = false;
          remember(cachedData);
        }
        const data = cachedData;
        const tabs = !!controls && !controls.metricsOnly;
        const pipelineHistory =
          tabs && controls.frameReport?.() ? data?.pipelineHistory : undefined;
        if (!pipelineHistory && tab === "pipelines") {
          tab = "metrics";
          page.scrollTo({ y: 0 });
        }
        const tabSpec = {
          items: [
            { id: "metrics", label: "Performance" },
            {
              id: "visuals",
              label: pipelineHistory ? "Visuals" : "Visuals and debug",
            },
            ...(pipelineHistory
              ? [{ id: "pipelines", label: "Pipelines" }]
              : []),
          ],
          value: tab,
          change: (next: string) => {
            tab = next === "visuals" || next === "pipelines" ? next : "metrics";
            page.scrollTo({ y: 0 });
            refreshNow();
          },
        };
        const drawBody = (area: Rect) => {
          if (!data) {
            drawStatusMessage(ui, ID, area, {
              kind: "loading",
              label: "Renderer starting…",
            });
            return;
          }
          page.draw(area, (view) => {
            const at: Column = { x: view.x + 2, y: view.y, w: view.w - 8 };
            if (tab === "pipelines" && pipelineHistory) {
              heading(
                at,
                "Synchronous WebGPU builds",
                String(pipelineHistory.length),
              );
              write(
                at,
                pipelineHistory.length
                  ? "Newest first. Times start when the world scene opens. Each row marks a draw that needed a new pipeline."
                  : "No synchronous pipelines created while the world was visible.",
              );
              const row = 50,
                top = at.y;
              const first = Math.max(
                0,
                Math.floor((view.viewport.y - top) / row),
              );
              const last = Math.min(
                pipelineHistory.length,
                Math.ceil((view.viewport.y + view.viewport.h - top) / row),
              );
              for (let i = first; i < last; i++) {
                const entry = pipelineHistory[pipelineHistory.length - 1 - i]!;
                const y = top + i * row;
                drawText(ui, entry.name, at.x, y, {
                  name: true,
                  size: 14,
                  width: at.w,
                  least: 11,
                });
                drawText(
                  ui,
                  `${(entry.atMs / 1000).toFixed(3)} s  ·  ${entry.view}  ·  frame ${entry.frame}  ·  FX ${entry.effectId}  ·  ${entry.samples}×`,
                  at.x,
                  y + 20,
                  {
                    size: 13,
                    width: at.w,
                    color: palette.muted,
                    face: "body",
                  },
                );
              }
              at.y += pipelineHistory.length * row;
            } else if (tabs && tab === "visuals") visuals(at, data);
            else {
              if (controls?.capture) report(at, controls.capture);
              const frames = controls?.frameReport?.();
              if (frames) {
                drawButton(
                  ui,
                  "diagnostics-frame-report",
                  frames.label(),
                  { x: at.x, y: at.y, w: at.w, h: ui.phone ? 40 : 32 },
                  () => {
                    if (controls?.frameReport?.()?.start()) close();
                    else refreshNow();
                  },
                  { fontSize: 14 },
                );
                at.y += ui.phone ? 46 : 38;
                write(
                  at,
                  "Closes F3 and copies the next 300 frames. Reopen F3 to check or retry.",
                );
                if (frames.jumpLabel) {
                  drawButton(
                    ui,
                    "diagnostics-jump",
                    frames.jumpLabel(),
                    { x: at.x, y: at.y, w: at.w, h: ui.phone ? 40 : 32 },
                    () => {
                      if (controls?.frameReport?.()?.start(true)) close();
                      else refreshNow();
                    },
                    { fontSize: 14 },
                  );
                  at.y += ui.phone ? 46 : 38;
                  write(
                    at,
                    "Copies JSON five seconds after arrival. Reopen F3 to cancel or retry.",
                  );
                }
              }
              for (const [title, facts] of measured(
                data,
                controls?.backend?.(),
              )) {
                heading(at, title);
                at.y +=
                  drawFactList(ui, { ...at, h: 0 }, facts, { size: 14 }) + 16;
              }
              write(at, "Measured on this device, twice each second.");
            }
            return at.y - view.y;
          });
        };
        if (ui.phone) {
          if (manager.isOpen(ID)) manager.close(ID);
          const safe = ui.phone.room(ui);
          const tall = safe.h > safe.w;
          const w = Math.min(356, safe.w);
          const topGap = tall ? Math.min(58, Math.max(0, safe.h - 320)) : 0;
          const h = Math.min(tall ? 540 : safe.h, safe.h - topGap);
          const panel: Rect = {
            x: safe.x,
            y: safe.y + topGap,
            w,
            h: Math.max(180, h),
          };
          phoneRect = panel;
          drawPlate(ui, panel, { opacity: 0.94 });
          ui.hits.push({
            id: `${ID}-surface`,
            label: "Performance",
            rect: panel,
            skipTab: true,
            action: () => {},
          });
          const pad = 10;
          const ix = panel.x + pad;
          const iw = panel.w - pad * 2;
          const closeSize = Math.max(44, Math.ceil(44 / ui.scale));
          const headW = Math.max(40, iw - closeSize - 8);
          if (data) {
            const fpsW = drawText(
              ui,
              `${data.fps.toFixed(0)} fps`,
              ix + 2,
              panel.y + pad + 2,
              { size: 18, color: palette.blue },
            );
            if (headW - fpsW - 12 > 50)
              drawText(
                ui,
                "PERFORMANCE",
                ix + 2 + fpsW + 10,
                panel.y + pad + 5,
                {
                  size: 12,
                  color: palette.muted,
                  width: headW - fpsW - 12,
                },
              );
            drawText(
              ui,
              `${data.frameMs.toFixed(1)} ms · ${data.drawCalls} draws · ${data.renderWidth}×${data.renderHeight}`,
              ix + 2,
              panel.y + pad + 25,
              { size: 13, color: palette.text, width: headW - 2, least: 11 },
            );
          } else {
            drawText(ui, "PERFORMANCE", ix + 2, panel.y + pad + 4, {
              size: 15,
              color: palette.text,
              width: headW - 2,
            });
            drawText(ui, "Renderer starting…", ix + 2, panel.y + pad + 25, {
              size: 13,
              color: palette.muted,
              width: headW - 2,
            });
          }
          iconButton(
            ui,
            `${ID}-close`,
            "Close Performance",
            "close",
            {
              x: ix + iw - closeSize,
              y: panel.y + pad,
              w: closeSize,
              h: closeSize,
            },
            close,
          );
          let y = panel.y + pad + closeSize + 6;
          if (tabs) {
            drawTabs(
              ui,
              "diagnostics-tab",
              { x: ix, y, w: iw, h: 40 },
              tabSpec,
            );
            y += 46;
          }
          drawBody({
            x: ix,
            y,
            w: iw,
            h: Math.max(40, panel.y + panel.h - pad - y),
          });
          return;
        }
        phoneRect = undefined;
        const rect = { x: 8, y: 75, w: 396, h: Math.min(600, ui.height - 91) };
        if (!manager.isOpen(ID)) manager.open(ID, rect);
        manager.draw([
          {
            id: ID,
            title: "Performance",
            icon: iconPainter("activity"),
            rect,
            minimumWidth: 320,
            minimumHeight: 240,
            minimizable: false,
            onClose: close,
            draw: ({ viewport: v }) => {
              let y = v.y;
              if (tabs) {
                drawTabs(
                  ui,
                  "diagnostics-tab",
                  { x: v.x, y, w: v.w, h: 36 },
                  tabSpec,
                );
                y += 46;
              }
              if (data) {
                // Above the scrolled page, so it stays in sight on every tab.
                const x =
                  v.x +
                  14 +
                  drawText(ui, `${data.fps.toFixed(0)} fps`, v.x + 2, y, {
                    size: 18,
                    color: palette.blue,
                  });
                drawText(
                  ui,
                  `${data.frameMs.toFixed(1)} ms · ${data.drawCalls} draws · ${data.renderWidth}×${data.renderHeight}`,
                  x,
                  y + 4,
                  { size: 13, width: v.x + v.w - x, least: 11 },
                );
                y += 30;
              }
              drawBody({ x: v.x, y, w: v.w, h: v.y + v.h - y });
            },
          },
        ]);
      });
    },
    dispose: close,
  };
}
