import {
  LOCAL_LIGHT_LIMITS,
  type LocalLightLimit,
} from "@sidereal/render/local-light-budget";
import {
  CHOICES,
  NEXT_LOAD,
  FEATURES,
  LIGHTS,
  PRESETS,
  QUALITY,
  SMOOTHING,
  type Feature,
  type Preset,
  type QualityControls,
} from "@sidereal/render/render-quality";
import {
  drawAntialiasingMenu,
  type AntialiasingControls,
} from "./antialiasing-menu";
import { drawButton, drawSectionHeading } from "./kit/display";
import { textWidth } from "./kit/display/text";
import { drawSettingRow } from "./kit/forms/settings";
import { drawSegmented } from "./kit/choices/toggles";
import { palette, type CanvasUI } from "./toolkit";
import type { Rect } from "./layout";

type Key = Feature | "local-lights";
const groups: readonly [
  string,
  readonly [Key, string, "Light" | "Medium" | "Heavy", string][],
][] = [
  [
    "Resolution",
    [
      [
        "renderScale",
        "Render scale",
        "Heavy",
        "More pixels sharpen edges. Above 100% depends on memory.",
      ],
    ],
  ],
  [
    "Light and shadow",
    [
      [
        "local-lights",
        "Local lights",
        "Heavy",
        "Cabin and equipment lights drawn at once.",
      ],
      [
        "shadows",
        "Shadows",
        "Heavy",
        "Planet detail and room shadow lights. Walls still block light.",
      ],
      [
        "lamps",
        "Ship and helmet lamps",
        "Medium",
        "Beams that light nearby surfaces. Your own come first.",
      ],
      [
        "ssao",
        "Contact shading",
        "Heavy",
        "Darkens close joins. Unavailable with TAA or SSAA.",
      ],
      [
        "glow",
        "Glow",
        "Heavy",
        "Spreads bright light around lamps and engines.",
      ],
      [
        "plastic",
        "Plastic finish",
        "Medium",
        "Gives surfaces a moulded finish.",
      ],
      [
        "clearCoat",
        "Clear coat",
        "Medium",
        "Adds a glossy layer to the plastic finish.",
      ],
    ],
  ],
  [
    "Space and weather",
    [
      [
        "fogKind",
        "Fog kind",
        "Light",
        "Auto follows the area. Streaks and smoke need moving fog.",
      ],
      [
        "fogDetail",
        "Fog detail",
        "Medium",
        "Adds wisps around rocks. The banks stay in place.",
      ],
      [
        "fogSamples",
        "Fog sampling density",
        "Heavy",
        "More layers smooth the same depth of fog.",
      ],
      [
        "fogDots",
        "Soft shapes in fog",
        "Medium",
        "Rocks and ships come out of fog dot by dot.",
      ],
      [
        "fogMotion",
        "Moving fog",
        "Heavy",
        "Wakes and swirls. Reduced motion keeps fog still.",
      ],
      ["sky", "Moving sky", "Heavy", "Adds drifting clouds behind the field."],
      [
        "stars",
        "Distant stars",
        "Light",
        "Adds pinpoints of light and speed trails.",
      ],
      [
        "lightning",
        "Lightning light",
        "Light",
        "Lights hulls and rocks. The bolt stays visible.",
      ],
    ],
  ],
  [
    "Stations and ships",
    [
      [
        "cameras",
        "Camera pictures",
        "Heavy",
        "Updates per second. Still keeps the last picture.",
      ],
      [
        "screens",
        "Wall screens",
        "Medium",
        "Updates per second. Alerts and controls stay live.",
      ],
      [
        "reflections",
        "Reflections",
        "Medium",
        "Mirrors your character on the portrait floor.",
      ],
      [
        "glass",
        "Glass finish",
        "Light",
        "Adds texture and shine to ship windows.",
      ],
      [
        "models",
        "Model detail",
        "Medium",
        "Fine details on room fittings and distant ships.",
      ],
      [
        "crowds",
        "Crowds",
        "Heavy",
        "Crew drawn in full detail. Everyone else keeps a marker.",
      ],
      [
        "technology",
        "Technology detail",
        "Medium",
        "How far away station weapons keep fine detail.",
      ],
      [
        "scenery",
        "Scenery distance",
        "Medium",
        "How far you see rocks below the flight path.",
      ],
      ["fade", "Stipple fade", "Light", "New objects appear dot by dot."],
    ],
  ],
  [
    "Effects",
    [
      [
        "effects",
        "Screen effects",
        "Medium",
        "Adds storm interference. Warnings and darkness stay on.",
      ],
      [
        "particles",
        "Extra particles",
        "Medium",
        "Adds space dust and more sparks at impacts.",
      ],
      [
        "scrap",
        "Flying scrap",
        "Light",
        "Throws chips from hits. Salvage stays visible.",
      ],
      [
        "exhaust",
        "Exhaust detail",
        "Medium",
        "Adds outer layers to engine jets.",
      ],
    ],
  ],
  [
    "Frame rate",
    [
      [
        "frameLimit",
        "Frame limit",
        "Heavy",
        "A lower limit saves power and reduces heat.",
      ],
    ],
  ],
];
function caption(key: Key, v: string | number | boolean) {
  if (key === "shadows")
    return v === "all" ? "Full" : v === 2 ? "Mid" : v === 1 ? "Low" : "Off";
  if (typeof v === "boolean") return v ? "On" : "Off";
  if (typeof v === "string") return v[0]!.toUpperCase() + v.slice(1);
  if (!v)
    return key === "frameLimit"
      ? "Free"
      : key === "screens" || key === "cameras"
        ? "Still"
        : "Off";
  return ["renderScale", "models", "technology", "scenery"].includes(key)
    ? Math.round(v * 100) + "%"
    : String(v);
}
/** Every switch of a quality at once. */
export function applyQuality(
  p: Preset,
  change: QualityControls["change"],
  setLights?: (v: LocalLightLimit) => void,
  aa?: Pick<AntialiasingControls, "set">,
) {
  change(QUALITY[p]);
  setLights?.(LIGHTS[p]);
  aa?.set(SMOOTHING[p]);
}
export function drawQuality(
  ui: CanvasUI,
  r: Pick<Rect, "x" | "y" | "w">,
  controls: QualityControls,
  lights: LocalLightLimit,
  setLights?: (v: LocalLightLimit) => void,
  aa?: AntialiasingControls,
  fixedSamples?: boolean,
) {
  const { value, change, pending, recommended, queued, cpu, gpu, fps } =
    controls;
  const { preset } = value,
    base = QUALITY[preset],
    smoothing = SMOOTHING[preset];
  const custom =
    FEATURES.some((k) => value[k] !== base[k]) ||
    lights !== LIGHTS[preset] ||
    (!!aa &&
      (aa.state.requested.mode !== smoothing.mode ||
        aa.state.requested.samples !== smoothing.samples));
  const apply = (p: Preset) => {
    applyQuality(p, change, setLights, aa);
    ui.invalidate();
  };
  const phone = ui.phone,
    gap = phone ? 8 : 6,
    buttonH = phone ? 48 : 44,
    pitch = phone ? 76 : 65,
    font = phone ? 14 : 13;
  let y = r.y;
  const line = (message: string, color = palette.muted) => {
    for (const s of ui.wrap(message, r.w, font, "body")) {
      ui.text(s, r.x, y, font, color, r.w, false, "body");
      y += 18;
    }
  };
  line(
    [
      fps ? Math.round(fps) + " fps" : "Measuring fps…",
      cpu ? "CPU " + cpu.toFixed(1) + " ms" : "",
      gpu ? "GPU " + gpu.toFixed(1) + " ms" : "",
      controls.scale < value.renderScale
        ? "Scale limited to " + Math.round(controls.scale * 100) + "%"
        : "",
    ]
      .filter(Boolean)
      .join("   ·   "),
    palette.blue,
  );
  y += 6;
  const cols = r.w < 392 ? 2 : 4,
    w = (r.w + gap) / cols - gap;
  PRESETS.forEach((p, i) => {
    const x = r.x + (i % cols) * (w + gap),
      top = y + Math.floor(i / cols) * pitch;
    drawButton(
      ui,
      "graphics-preset-" + p,
      p.toUpperCase(),
      { x, y: top, w, h: buttonH },
      () => apply(p),
      {
        selected: preset === p,
        variant: preset === p ? "primary" : "secondary",
        fontSize: 15,
        description: p === recommended ? p + " · Recommended" : p,
      },
    );
    if (p === recommended)
      ui.text(
        "Recommended",
        x + (w - textWidth(ui, "Recommended", 12)) / 2,
        top + buttonH + 2,
        12,
        palette.gold,
        w,
        true,
      );
  });
  y += pitch * (4 / cols);
  const side = r.w >= 420;
  drawButton(
    ui,
    "graphics-find",
    queued ? "Test queued" : "Find the best settings",
    { x: r.x, y, w: side ? r.w - 176 - gap : r.w, h: buttonH },
    () => {
      controls.find();
      ui.invalidate();
    },
    { disabled: queued, fontSize: 15 },
  );
  if (!side) y += buttonH + (phone ? 8 : 5);
  drawButton(
    ui,
    "graphics-restore",
    "Restore " + preset.toUpperCase(),
    { x: side ? r.x + r.w - 176 : r.x, y, w: side ? 176 : r.w, h: buttonH },
    () => apply(preset),
    { disabled: !custom, icon: "rotate-ccw", fontSize: 14 },
  );
  y += buttonH + 8;
  if (custom) line("Custom · Based on " + preset.toUpperCase(), palette.gold);
  line(
    "The 10-second test runs at character selection. Your choices stay saved.",
  );
  if (pending) line("Some changes apply after the next load.", palette.gold);
  for (const [group, rows] of groups) {
    y += 14;
    if (phone) {
      const expanded = phone.qualitySection(ui, group, { ...r, y, h: 48 });
      y += 48;
      if (!expanded) continue;
    } else y += drawSectionHeading(ui, { ...r, y, h: 18 }, group) + 6;
    for (const [key, label, cost, note] of rows) {
      const local = key === "local-lights";
      const current = local ? lights : value[key],
        normal = local ? LIGHTS[preset] : base[key];
      const values: readonly (number | boolean | string)[] = local
        ? LOCAL_LIGHT_LIMITS
        : CHOICES[key];
      const options = values.map((v) => ({
        value: String(v),
        label: caption(key, v),
      }));
      const id = "graphics-" + (key === "fogMotion" ? "fog-motion" : key);
      const select = (choice: string | number | boolean) => {
        if (local) setLights?.(choice as LocalLightLimit);
        else change({ [key]: choice });
        ui.invalidate();
      };
      y += drawSettingRow(
        ui,
        id,
        { ...r, y },
        {
          label,
          description:
            cost +
            " · " +
            note +
            (!local && NEXT_LOAD.includes(key) ? " After the next load." : ""),
          reset: current !== normal ? () => select(normal) : undefined,
          controlWidth: values.length <= 3 ? 174 : 218,
          control: (box) =>
            (ui.phone?.graphicChoices ?? drawSegmented)(ui, id, box, {
              label,
              options,
              value: String(current),
              change: (v) => select(values.find((x) => String(x) === v)!),
            }),
        },
      );
    }
    if (group === "Resolution")
      y += drawAntialiasingMenu(ui, { ...r, y }, aa, smoothing, fixedSamples);
  }
  return y - r.y;
}
