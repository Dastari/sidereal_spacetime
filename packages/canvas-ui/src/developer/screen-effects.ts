/** Every full screen effect of the game with a slider, over whatever the picture shows now. */
import {
  SCREEN_EFFECT_NAMES,
  SCREEN_EFFECTS,
  type ScreenEffectName,
} from "@sidereal/content/screen-effects";
import { drawButton } from "../kit/display/button";
import { drawSlider, sliderHeight } from "../kit/choices/sliders";
import { drawSwitch } from "../kit/choices/toggles";
import type { Rect } from "../layout";
import type { CanvasUI } from "../toolkit";
import { drawDeveloperPanel } from "./panel";

export interface ScreenEffectsPanelProps {
  readonly values: Readonly<Partial<Record<ScreenEffectName, number>>>;
  readonly change: (name: ScreenEffectName, strength: number) => void;
  /** Fewer flashes and shaking. */
  readonly calm: boolean;
  readonly setCalm: (calm: boolean) => void;
  readonly clear: () => void;
  readonly close?: () => void;
}
const WIDTH = 620,
  GAP = 24;

/** Two columns where there is room. Returns the panel, at the bottom of `r`. */
export function drawScreenEffectsPanel(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: ScreenEffectsPanelProps,
): Rect {
  const columns = r.w >= 520 ? 2 : 1,
    w = Math.min(r.w, columns === 2 ? WIDTH : 340),
    slider = (name: ScreenEffectName) => ({
      label: SCREEN_EFFECTS[name].label,
      value: Math.round((p.values[name] ?? 0) * 100),
      min: 0,
      max: 100,
      step: 5,
      format: (v: number) => (v ? `${Math.round(v)}%` : "Off"),
      change: (v: number) => p.change(name, v / 100),
    }),
    row = sliderHeight(ui, slider("dark")) + 6,
    rows = Math.ceil(SCREEN_EFFECT_NAMES.length / columns),
    h = 46 + rows * row + 58,
    panel = {
      x: r.x + (r.w - w) / 2,
      y: Math.max(r.y, r.y + r.h - h),
      w,
      h,
    };
  ui.panels.push(panel);
  const body = drawDeveloperPanel(ui, id, panel, {
      title: "Screen effects",
      detail: "Only you see this",
      icon: "eye",
      close: p.close,
    }),
    wide = (body.w - GAP * (columns - 1)) / columns;
  for (const [i, name] of SCREEN_EFFECT_NAMES.entries()) {
    const props = slider(name);
    drawSlider(
      ui,
      `${id}-${name}`,
      {
        x: body.x + Math.floor(i / rows) * (wide + GAP),
        y: body.y + (i % rows) * row,
        w: wide,
        h: row - 6,
      },
      props,
    );
  }
  const y = body.y + rows * row;
  drawSwitch(
    ui,
    `${id}-calm`,
    { x: body.x - 8, y, w: body.w - 110, h: 44 },
    { label: "Fewer flashes and shaking", on: p.calm, change: p.setCalm },
  );
  drawButton(
    ui,
    `${id}-clear`,
    "Clear",
    { x: body.x + body.w - 96, y: y + 4, w: 96, h: 36 },
    p.clear,
  );
  return panel;
}
