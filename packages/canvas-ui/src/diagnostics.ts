import type { RenderDiagnostics } from "../../render/src/diagnostics";
import type { DebugFeature } from "@sidereal/render/debug-features";
import {
  RENDER_QUALITY_DEFAULTS,
  RENDER_SCALES,
  type RenderQuality,
} from "@sidereal/render/render-quality";
export type { DebugFeature } from "@sidereal/render/debug-features";
import { CanvasUI, palette } from "./toolkit";
import {
  drawRenderBackendMenu,
  renderBackendReadout,
  RENDER_BACKEND_COMPACT_HEIGHT,
  type RenderBackendControls,
} from "./render-backend-menu";
import { WindowStack } from "./windows";
const features: readonly [DebugFeature, string][] = [
  ["lighting", "Lighting"],
  ["equipment", "Equipment"],
  ["shadows", "Shadows"],
  ["planets", "Planets"],
  ["characters", "Characters"],
  ["globalIllumination", "Global illumination"],
];
const overlays: readonly [DebugFeature, string][] = [
  ["skeleton", "Rig skeleton"],
  ["lightBounds", "Light volumes"],
  ["collision", "Collision"],
];
const experiments: readonly [DebugFeature, string][] = [
  ["captureListCache", "Capture list cache"],
  ["captureOnMotion", "Capture on motion"],
  ["captureGlobalsOnly", "Capture globals only"],
  ["exhaustInstances", "Exhaust instances"],
];

/** Height of the render-cost group near the top of the Visuals tab. */
const QUALITY_HEIGHT = 172;
/** The renderer (Auto / WebGPU / WebGL2) group opens the Visuals tab. */
const BACKEND_HEIGHT = RENDER_BACKEND_COMPACT_HEIGHT + 8;

/** Debug instrumentation is requested only while the movable F3 window is open. */
export function createDiagnosticsUI(
  ui: CanvasUI,
  sample?: (enabled: boolean) => RenderDiagnostics | undefined,
  controls?: {
    metricsOnly?: boolean;
    capture?: import("@sidereal/render/diagnostics").CaptureControls;
    toggle?: (key: DebugFeature) => void;
    reset?: () => void;
    quality?: (patch: Partial<RenderQuality>) => void;
    backend?: () => RenderBackendControls | undefined;
  },
) {
  const stack = new WindowStack(ui);
  let refresh: ReturnType<typeof setInterval> | undefined;
  let enabled: Partial<Record<DebugFeature, boolean>> = {};
  let tab: "metrics" | "visuals" = "metrics";
  const remember = (data: RenderDiagnostics | undefined) => {
    if (data?.debugFeatures) enabled = { ...data.debugFeatures };
    if (data?.renderQuality) quality = { ...data.renderQuality };
  };
  let copyStatus = "Copy JSON";
  let quality: RenderQuality = { ...RENDER_QUALITY_DEFAULTS };
  const disabled = () => [
    ...features
      .filter(([key]) => enabled[key] === false)
      .map(([, label]) => label.toLowerCase()),
    // Glow lives with the render-cost switches but is still a visible "off" state.
    ...(enabled.glow === false ? ["glow"] : []),
  ];
  const close = () => {
    stack.close("diagnostics");
    if (refresh !== undefined) clearInterval(refresh);
    refresh = undefined;
    sample?.(false);
    ui.invalidate();
  };
  return {
    disabled,
    toggle() {
      if (stack.windows.length) close();
      else {
        refresh = setInterval(() => ui.invalidate(), 500);
        stack.open("diagnostics", {
          x: 8,
          y: 75,
          w: 376,
          h: 580,
        });
        ui.invalidate();
      }
    },
    scroll(delta: number, x?: number, y?: number) {
      const window =
        x !== undefined && y !== undefined ? stack.at(x, y) : stack.windows[0];
      if (!window) return false;
      window.scroll = Math.max(
        0,
        Math.min(window.limit, window.scroll + delta),
      );
      ui.invalidate();
      return true;
    },
    draw() {
      const window = stack.windows[0];
      if (!window) return;
      stack.clamp(ui.width, ui.height);
      const r = window.rect;
      const data = sample?.(true);
      remember(data);
      const backendControls = controls?.backend?.();
      ui.windowFrame(
        "diagnostics",
        "PERFORMANCE / F3",
        r,
        true,
        (dx, dy) => {
          stack.move("diagnostics", dx, dy, ui.width, ui.height);
          ui.invalidate();
        },
        close,
      );
      const tabs = controls && !controls.metricsOnly;
      if (tabs) {
        for (const [i, value] of (["metrics", "visuals"] as const).entries()) {
          ui.button(
            `diagnostics-tab-${value}`,
            value === "metrics" ? "Performance" : "Visuals / debug",
            {
              x: r.x + 16 + (i * (r.w - 24)) / 2,
              y: r.y + 53,
              w: (r.w - 40) / 2,
              h: 30,
            },
            () => {
              tab = value;
              window.scroll = 0;
              ui.invalidate();
            },
            { selected: tab === value },
          );
        }
      }
      if (!data) {
        ui.text("Renderer starting", r.x + 16, r.y + 99, 15, palette.muted);
        return;
      }
      const rows: [string, string][] = [
        ["Frame rate", `${data.fps.toFixed(1)} fps`],
        ["Frame interval", `${data.frameMs.toFixed(2)} ms`],
        [
          "Frame CPU",
          data.frameCpuMs === undefined
            ? "—"
            : `${data.frameCpuMs.toFixed(2)} ms`,
        ],
        [
          "Update CPU",
          data.updateCpuMs === undefined
            ? "—"
            : `${data.updateCpuMs.toFixed(2)} ms`,
        ],
        ["Render CPU", `${data.renderCpuMs.toFixed(2)} ms`],
        [
          "GPU frame",
          data.gpuFrameMs === undefined
            ? "Unavailable"
            : `${data.gpuFrameMs.toFixed(2)} ms`,
        ],
        ["Draw calls", String(data.drawCalls)],
        [
          "Last planet build",
          data.planetBuild?.lastBuildMs === undefined
            ? "—"
            : `${data.planetBuild.lastBuildMs.toFixed(2)} ms`,
        ],
        ["Pending planet builds", String(data.planetBuild?.pendingBuilds ?? 0)],
        ["Active / total meshes", `${data.activeMeshes} / ${data.totalMeshes}`],
        ["Meshes by role", "Active / total"],
        ...Object.entries(data.meshesByRole ?? {})
          .filter(([, count]) => count.total > 0)
          .map(([role, count]): [string, string] => [
            role,
            `${count.active} / ${count.total}`,
          ]),
        ["Active indices", data.activeIndices.toLocaleString()],
        ["Materials / textures", `${data.materials} / ${data.textures}`],
        ["Lit lights / eligible maps", `${data.lights} / ${data.shadowMaps}`],
        [
          "Local light limit",
          data.localLightBudget
            ? String(
                data.localLightBudget.limit === "all"
                  ? "All"
                  : data.localLightBudget.limit,
              )
            : "—",
        ],
        [
          "Local enabled / eligible",
          data.localLightBudget
            ? `${data.localLightBudget.enabledLights} / ${data.localLightBudget.eligibleLights}`
            : "—",
        ],
        [
          "Local shadow lights",
          data.localLightBudget
            ? String(data.localLightBudget.enabledShadowLights)
            : "—",
        ],
        ["Allocated shadow maps", String(data.allocatedShadowMaps ?? "—")],
        ["Transparent meshes", String(data.transparentMeshes ?? "—")],
        ["Render resolution", `${data.renderWidth} × ${data.renderHeight}`],
        ["Hardware scale", data.hardwareScale.toFixed(2)],
        [
          "Scene IBL texture",
          data.environmentTexturePresent === undefined
            ? "—"
            : data.environmentTexturePresent
              ? "Present"
              : "None",
        ],
        [
          "Attached camera passes",
          String(data.cameraPostProcesses?.length ?? "—"),
        ],
        ["Camera pass names", data.cameraPostProcesses?.join(", ") || "None"],
        ["Scene capture", data.sceneCapture?.name ?? "None"],
        [
          "Renderer",
          backendControls
            ? renderBackendReadout(backendControls.state)
            : data.renderBackend === "webgpu"
              ? "WebGPU"
              : "WebGL2",
        ],
        [
          "Snapshot rendering",
          !data.snapshotRendering
            ? "Unavailable"
            : data.snapshotRendering.enabled
              ? "Enabled"
              : data.snapshotRendering.armed
                ? "Preparing"
                : data.snapshotRendering.reason,
        ],
        [
          "Capture size / MSAA",
          !data.sceneCapture
            ? "None"
            : data.sceneCapture.width === undefined
              ? "Awaiting allocation"
              : `${data.sceneCapture.width} × ${data.sceneCapture.height} / ${data.sceneCapture.samples}×`,
        ],
        ["Custom targets", String(data.customRenderTargets ?? "—")],
        [
          "Camera radius / elev",
          data.cameraRadius === undefined ||
          data.cameraElevationDegrees === undefined
            ? "—"
            : `${data.cameraRadius.toFixed(1)} m / ${data.cameraElevationDegrees.toFixed(1)}°`,
        ],
      ];
      const capture = tab === "metrics" ? controls?.capture : undefined;
      if (capture) {
        const remaining = capture.remainingMs();
        const json = capture.json();
        const w = (r.w - 44) / 3;
        const at = (col: number) => ({
          x: r.x + 16 + col * (w + 6),
          y: r.y + (tabs ? 91 : 51),
          w,
          h: 32,
        });
        ui.button(
          "diagnostics-record",
          remaining
            ? "Recording " + Math.ceil(remaining / 1000) + " s"
            : "Capture 10 s",
          at(0),
          () => {
            copyStatus = "Copy JSON";
            capture.start();
            ui.invalidate();
          },
          { disabled: remaining > 0, variant: "primary" },
        );
        ui.button(
          "diagnostics-copy",
          copyStatus,
          at(1),
          async () => {
            if (!json) return;
            try {
              await navigator.clipboard.writeText(json);
              copyStatus = "Copied";
            } catch {
              copyStatus = "Copy failed";
            }
            if (capture.json() === json) ui.invalidate();
          },
          { disabled: !json },
        );
        ui.button("diagnostics-save", "Save JSON", at(2), capture.download, {
          disabled: !json,
        });
      }
      const extra = capture ? 40 : 0;
      const viewport = {
        x: r.x + 16,
        y: r.y + extra + (tabs ? 99 : 59),
        w: r.w - 48,
        h: Math.max(24, r.h - extra - (tabs ? 121 : 81)),
      };
      const visualLines = [
        "GI: environment, ambient and hemispheric fill.",
        "Emissive / baked surface textures stay visible.",
        "Unbounded lights use source/direction markers.",
        ...(data.debugOverlays?.collisionScopes.length
          ? data.debugOverlays.collisionScopes
          : ["Collision: supplied simulation footprints only."]),
        "Capture on motion can lag idle animation; globals only changes glass lighting.",
        "Exhaust instances: eligible exterior plumes; glow/glass can keep individual draws.",
        "Local presentation only · F3 keeps overrides.",
      ];
      const visualHeight =
        508 +
        BACKEND_HEIGHT +
        QUALITY_HEIGHT +
        visualLines.reduce(
          (sum, line) =>
            sum +
            Math.max(
              1,
              Math.ceil(
                line.length / Math.max(20, Math.floor(viewport.w / 5.8)),
              ),
            ) *
              16,
          0,
        );
      window.limit = Math.max(
        0,
        (controls && tab === "visuals" ? visualHeight : rows.length * 30 + 44) -
          viewport.h,
      );
      window.scroll = Math.min(window.scroll, window.limit);
      ui.ctx.save();
      ui.ctx.beginPath();
      ui.ctx.rect(viewport.x, viewport.y, viewport.w, viewport.h);
      ui.ctx.clip();
      if (controls && tab === "visuals") {
        const width = (viewport.w - 8) / 2;
        const inView = (b: { y: number; h: number }) =>
          b.y >= viewport.y && b.y + b.h <= viewport.y + viewport.h;
        drawRenderBackendMenu(
          ui,
          {
            x: viewport.x,
            y: viewport.y - window.scroll,
            w: viewport.w,
            h: RENDER_BACKEND_COMPACT_HEIGHT,
          },
          backendControls,
          { compact: true, visible: inView },
        );
        const top = viewport.y - window.scroll + BACKEND_HEIGHT;
        const drawGroup = (
          entries: readonly [DebugFeature, string][],
          title: string,
          y: number,
          overlay: boolean,
          columns = 2,
        ) => {
          ui.text(title, viewport.x, y, 11, palette.muted, viewport.w);
          entries.forEach(([key, label], i) => {
            const on = overlay ? enabled[key] === true : enabled[key] !== false;
            const r = {
              x: viewport.x + (i % columns) * (width + 8),
              y: y + 22 + Math.floor(i / columns) * 34,
              w:
                columns === 1 ||
                (i === entries.length - 1 && entries.length % 2)
                  ? viewport.w
                  : width,
              h: 28,
            };
            // Canvas clipping does not clip hit regions. Register only controls
            // fully within the scroll viewport, including on compact screens.
            if (r.y < viewport.y || r.y + r.h > viewport.y + viewport.h) return;
            ui.button(
              `diagnostics-${key}`,
              `${label}: ${on ? "On" : "Off"}`,
              r,
              () => {
                controls.toggle?.(key);
                remember(sample?.(true));
                ui.invalidate();
              },
              { disabled: !controls.toggle, accent: overlay ? on : !on },
            );
          });
        };
        // Render-cost switches (owner live feedback 2026-09-29): saved on this device, applied live.
        ui.text("RENDER COST", viewport.x, top, 11, palette.muted, viewport.w);
        ui.text(
          `${data.fps.toFixed(0)} fps · ${data.frameMs.toFixed(1)} ms · ${data.drawCalls} draws · ${data.renderWidth}×${data.renderHeight}`,
          viewport.x,
          top + 18,
          12,
          palette.blue,
          viewport.w,
        );
        const switches: [keyof RenderQuality, string][] = [
          ["plastic", "Plastic finish"],
          ["ssao", "SSAO"],
          ["clearCoat", "Clear coat"],
          ["glow", "Glow / bloom"],
        ];
        switches.forEach(([key, label], i) => {
          const on = quality[key] === true;
          const b = {
            x: viewport.x + (i % 2) * (width + 8),
            y: top + 40 + Math.floor(i / 2) * 34,
            w: width,
            h: 28,
          };
          if (!inView(b)) return;
          ui.button(
            `diagnostics-quality-${key}`,
            `${label}: ${on ? "On" : "Off"}`,
            b,
            () => {
              quality = { ...quality, [key]: !on };
              controls.quality?.({ [key]: !on });
              remember(sample?.(true));
              ui.invalidate();
            },
            { disabled: !controls.quality, accent: on },
          );
        });
        ui.text(
          `Render scale ${Math.round(quality.renderScale * 100)}%`,
          viewport.x,
          top + 112,
          11,
          palette.muted,
          viewport.w,
        );
        const step =
          (viewport.w - 4 * (RENDER_SCALES.length - 1)) / RENDER_SCALES.length;
        RENDER_SCALES.forEach((scale, i) => {
          const b = {
            x: viewport.x + i * (step + 4),
            y: top + 130,
            w: step,
            h: 28,
          };
          if (!inView(b)) return;
          ui.button(
            `diagnostics-scale-${Math.round(scale * 100)}`,
            `${Math.round(scale * 100)}%`,
            b,
            () => {
              quality = { ...quality, renderScale: scale };
              controls.quality?.({ renderScale: scale });
              ui.invalidate();
            },
            {
              disabled: !controls.quality,
              selected: Math.abs(quality.renderScale - scale) < 0.005,
            },
          );
        });
        const featuresTop = top + QUALITY_HEIGHT;
        drawGroup(features, "RENDER FEATURES", featuresTop, false);
        drawGroup(overlays, "DEBUG OVERLAYS", featuresTop + 131, true);
        drawGroup(
          experiments,
          "RENDER EXPERIMENTS",
          featuresTop + 222,
          true,
          1,
        );
        const reset = {
          x: viewport.x,
          y: featuresTop + 400,
          w: viewport.w,
          h: 28,
        };
        if (
          reset.y >= viewport.y &&
          reset.y + reset.h <= viewport.y + viewport.h
        )
          ui.button(
            "diagnostics-reset",
            "Reset visuals",
            reset,
            () => {
              controls.reset?.();
              remember(sample?.(true));
              ui.invalidate();
            },
            {
              disabled:
                !controls.reset ||
                (disabled().length === 0 &&
                  !overlays.some(([key]) => enabled[key] === true) &&
                  !experiments.some(([key]) => enabled[key] === true) &&
                  (
                    Object.keys(
                      RENDER_QUALITY_DEFAULTS,
                    ) as (keyof RenderQuality)[]
                  ).every(
                    (key) => quality[key] === RENDER_QUALITY_DEFAULTS[key],
                  )),
            },
          );
        let y = reset.y + reset.h + 13;
        for (const line of visualLines) {
          const count = Math.max(20, Math.floor(viewport.w / 5.8));
          const words = line.split(" ");
          let current = "";
          for (const word of words) {
            if (current && (current + " " + word).length > count) {
              ui.text(current, viewport.x, y, 10, palette.muted, viewport.w);
              y += 16;
              current = "";
            }
            current += (current ? " " : "") + word;
          }
          if (current) {
            ui.text(current, viewport.x, y, 10, palette.muted, viewport.w);
            y += 16;
          }
        }
      } else {
        rows.forEach(([label, value], i) => {
          const y = viewport.y + i * 30 - window.scroll;
          ui.text(label, viewport.x, y, 13, palette.muted, viewport.w * 0.56);
          ui.text(
            value,
            viewport.x + viewport.w * 0.57,
            y,
            14,
            i === 0 ? palette.blue : palette.text,
            viewport.w * 0.43,
          );
        });
        ui.text(
          "Measured locally · updated twice per second",
          viewport.x,
          viewport.y + rows.length * 30 + 14 - window.scroll,
          11,
          palette.muted,
          viewport.w,
        );
      }
      ui.ctx.restore();
      if (window.limit) {
        const x = r.x + r.w - 23;
        ui.button(
          "diagnostics-up",
          "↑",
          { x, y: viewport.y, w: 18, h: 23 },
          () => {
            window.scroll = Math.max(0, window.scroll - 90);
            ui.invalidate();
          },
        );
        ui.button(
          "diagnostics-down",
          "↓",
          { x, y: viewport.y + viewport.h - 23, w: 18, h: 23 },
          () => {
            window.scroll = Math.min(window.limit, window.scroll + 90);
            ui.invalidate();
          },
        );
      }
    },
    dispose: close,
  };
}
