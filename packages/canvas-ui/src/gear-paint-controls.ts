import { uiTheme } from "@sidereal/ui/theme";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { paintChannels, type GearPaint } from "./gear-paint";
import { drawButton, drawIconButton } from "./kit/display/button";
import { controlHeight } from "./kit/display/layout";
import { alpha, drawSeparator, drawText } from "./kit/display/text";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

type Channel = (typeof paintChannels)[number];
const labels: Record<Channel, string> = {
  suit: "Shell",
  trim: "Trim",
  accent: "Accent",
  insignia: "Insignia",
  visor: "Visor",
  light: "Lights",
};
const swatches = [
  "#edf5ff",
  "#232840",
  "#cd2747",
  "#ff9a39",
  "#ffd560",
  "#44dfa1",
  "#37caff",
  "#9656db",
];

// The ship kit specifies linear reflectance. Appearance fields are sRGB.
function hex(rgb: number[], factor = 1) {
  return (
    "#" +
    rgb
      .map((value) => {
        const v = Math.min(1, Math.max(0, value * factor));
        return Math.round(
          255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055),
        )
          .toString(16)
          .padStart(2, "0");
      })
      .join("")
  );
}
export const schemes = Object.values(SHIP_THEMES)
  .filter((theme) => !theme.secret)
  .map(({ label, slots: s }) => ({
    name: label.split(" (")[0],
    paint: {
      suit: hex(s.primary.colour),
      trim: hex(s.secondary.colour),
      accent: hex(s.dark.colour),
      insignia: hex(s.accent.colour),
      visor: hex(s.glass.colour, 0.13),
      light: hex(s.emit_a.colour),
    },
  }));
const factory = Object.fromEntries(paintChannels.map((k) => [k, undefined]));

function chip(color?: string) {
  return ({ ctx }: CanvasUI, b: Rect) => {
    ctx.fillStyle = color ?? uiTheme.surface.inset;
    ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.strokeStyle = alpha(palette.text, 0.5);
    ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1);
    if (!color) {
      ctx.beginPath();
      ctx.moveTo(b.x, b.y + b.h);
      ctx.lineTo(b.x + b.w, b.y);
      ctx.stroke();
    }
  };
}
const PITCH = 6;
const wide = (r: Rect) => r.w >= 470;
/** Where the character stands beside the controls. */
export function paintViewport(r: Rect, control = 36): Rect {
  if (wide(r))
    return { ...r, w: Math.floor(r.w * 0.46), h: control * 6 + PITCH * 5 + 64 };
  return {
    ...r,
    w: r.w - Math.min(146, Math.floor(r.w * 0.41)) - 8,
    h: control * 6 + 20,
  };
}

// The caller supplies the preview. Keep draft input private until the player
// applies a valid colour. A scheme is one atomic appearance edit.
export function createGearPaintControls(prefix: string) {
  let scheme = 0,
    channel: Channel = "suit",
    draft = "",
    source = "";
  /** Returns the height used, preview included. */
  return (
    ui: CanvasUI,
    r: Rect,
    look: GearPaint,
    change: (paint: GearPaint) => void,
    disabled = false,
  ) => {
    const h = controlHeight(ui);
    const view = paintViewport(r, h);
    const beside = wide(r);
    const side = {
      x: r.x + view.w + (beside ? 16 : 8),
      w: r.w - view.w - (beside ? 16 : 8),
    };
    const area = beside ? side : { x: r.x, w: r.w };
    const current = channel + ":" + (look[channel] ?? "");
    if (source !== current) {
      source = current;
      draft = look[channel] ?? "";
    }
    const valid = /^#?[0-9a-f]{6}$/i.test(draft);
    const apply = () => {
      if (valid && !disabled)
        change({ [channel]: "#" + draft.slice(-6).toLowerCase() });
    };
    const id = (name: string) => prefix + "-" + name;
    const split = beside ? 2 : 1;
    paintChannels.forEach((key, i) => {
      const w = (side.w - PITCH * (split - 1)) / split;
      ui.button(
        id(key),
        labels[key],
        {
          x: side.x + (i % split) * (w + PITCH),
          y: r.y + Math.floor(i / split) * (h + (beside ? PITCH : 4)),
          w,
          h,
        },
        () => {
          channel = key;
          ui.invalidate();
        },
        {
          icon: chip(look[key]),
          selected: key === channel,
          description: look[key] ?? "Factory paint",
        },
      );
    });
    let y = r.y + (beside ? 3 * (h + PITCH) + 6 : view.h + 14);
    const caption = (text: string, value: string) => {
      const used = drawText(ui, value, area.x + area.w, y, {
        size: 14,
        color: palette.text,
        align: "right",
        width: area.w * 0.6,
      });
      drawText(ui, text, area.x, y, {
        size: 14,
        color: palette.muted,
        width: area.w - used - 8,
      });
      y += 23;
    };
    caption(
      labels[channel] + " colour",
      look[channel]?.toUpperCase() ?? "Factory paint",
    );
    const columns = !beside && (r.w + 4) / swatches.length >= h ? 8 : 4;
    const pitch = (area.w + PITCH) / columns;
    swatches.forEach((color, i) =>
      ui.button(
        id("swatch-" + i),
        "",
        {
          x: area.x + (i % columns) * pitch,
          y: y + Math.floor(i / columns) * (h + PITCH),
          w: pitch - PITCH,
          h,
        },
        () => change({ [channel]: color }),
        {
          disabled,
          selected: look[channel]?.toLowerCase() === color,
          icon: chip(color),
          a11y: { label: labels[channel] + " " + color },
          description: color,
        },
      ),
    );
    y += (swatches.length / columns) * (h + PITCH) + 4;
    const button = Math.min(74, Math.floor(area.w * 0.26));
    const field = area.w - (button + PITCH) * 2;
    ui.input(
      id("hex"),
      labels[channel] + " colour (hex)",
      draft,
      { x: area.x, y, w: field, h },
      (v) => {
        draft = v;
        ui.invalidate();
      },
      7,
      { disabled, submit: apply, placeholder: "#RRGGBB" },
    );
    const end = area.x + area.w;
    drawButton(
      ui,
      id("apply"),
      "Apply",
      { x: end - button * 2 - PITCH, y, w: button, h },
      apply,
      { disabled: disabled || !valid },
    );
    drawButton(
      ui,
      id("clear"),
      "Reset",
      { x: end - button, y, w: button, h },
      () => change({ [channel]: undefined }),
      {
        disabled: disabled || !look[channel],
        description: "Restore " + labels[channel] + " to factory paint",
      },
    );
    y = Math.max(y + h, r.y + view.h) + 16;
    drawSeparator(ui, { x: r.x, y, w: r.w, h: 1 });
    y += 14;
    drawText(ui, "FACTION PALETTE", r.x, y, {
      size: 18,
      color: palette.blue,
      tracking: 0.8,
      width: r.w,
    });
    y += 30;
    const cycle = (d: number) => {
      scheme = (scheme + d + schemes.length) % schemes.length;
      ui.invalidate();
    };
    const reset = Math.min(112, Math.floor(r.w * 0.28));
    const right = r.x + r.w - reset - 12;
    drawIconButton(
      ui,
      id("prev"),
      "chevron-left",
      "Previous palette",
      { x: r.x, y, w: h, h },
      () => cycle(-1),
    );
    drawButton(
      ui,
      id("scheme"),
      schemes[scheme].name,
      { x: r.x + h + PITCH, y, w: right - r.x - (h + PITCH) * 2, h },
      () => change({ ...schemes[scheme].paint }),
      {
        disabled,
        variant: "primary",
        description: "Paint every part in " + schemes[scheme].name + " colours",
      },
    );
    drawIconButton(
      ui,
      id("next"),
      "chevron-right",
      "Next palette",
      { x: right - h, y, w: h, h },
      () => cycle(1),
    );
    drawButton(
      ui,
      id("factory"),
      "Reset all",
      { x: r.x + r.w - reset, y, w: reset, h },
      () => change({ ...factory }),
      { disabled: disabled || !paintChannels.some((k) => look[k]) },
    );
    return y + h - r.y;
  };
}
