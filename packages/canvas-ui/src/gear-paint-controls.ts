import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { paintChannels, type GearPaint } from "./gear-paint";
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
const schemes = Object.values(SHIP_THEMES).map(({ label, slots: s }) => ({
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
    ctx.fillStyle = color ?? "#101a34";
    ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.strokeStyle = "#ceeaff8a";
    ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1);
    if (!color) {
      ctx.beginPath();
      ctx.moveTo(b.x, b.y + b.h);
      ctx.lineTo(b.x + b.w, b.y);
      ctx.stroke();
    }
  };
}
export function paintViewport(r: Rect) {
  return { ...r, w: r.w - Math.min(146, Math.floor(r.w * 0.41)) - 8, h: 222 };
}

// The caller supplies the preview. Keep draft input private until the player
// applies a valid colour. A scheme is one atomic appearance edit.
export function createGearPaintControls(prefix: string) {
  let scheme = 0,
    channel: Channel = "suit",
    draft = "",
    source = "";
  return (
    ui: CanvasUI,
    r: Rect,
    look: GearPaint,
    change: (paint: GearPaint) => void,
    disabled = false,
  ) => {
    const { x, y, w } = r,
      view = paintViewport(r);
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
    const button = (
      id: string,
      label: string,
      b: Rect,
      action: () => void,
      options: Parameters<CanvasUI["button"]>[4] = {},
    ) => ui.button(prefix + "-" + id, label, b, action, options);
    paintChannels.forEach((key, i) => {
      button(
        key,
        labels[key],
        { x: x + view.w + 8, y: y + i * 38, w: w - view.w - 8, h: 32 },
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
    const heading = (text: string, top: number) =>
      ui.text(text, x, y + top, 13, palette.blue, w);
    heading(
      labels[channel] +
        "  /  " +
        (look[channel]?.toUpperCase() ?? "Factory paint"),
      263,
    );
    const pitch = (w + 4) / swatches.length;
    swatches.forEach((color, i) =>
      button(
        "swatch-" + i,
        "",
        { x: x + i * pitch, y: y + 284, w: pitch - 4, h: 32 },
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
    const reset = Math.min(92, Math.floor(w * 0.28)),
      submit = Math.min(78, Math.floor(w * 0.26)),
      input = w - reset - submit - 10;
    const row = (left: number, width: number, top = 323) => ({
      x: x + left,
      y: y + top,
      w: width,
      h: 33,
    });
    ui.input(
      prefix + "-hex",
      labels[channel] + " colour (hex)",
      draft,
      row(0, input),
      (v) => {
        draft = v;
        ui.invalidate();
      },
      7,
      { disabled, submit: apply },
    );
    button("apply", "Apply", row(input + 5, submit), apply, {
      disabled: disabled || !valid,
    });
    button(
      "clear",
      "Reset",
      row(w - reset, reset),
      () => change({ [channel]: undefined }),
      {
        disabled: disabled || !look[channel],
        description: "Restore " + labels[channel] + " to factory paint",
      },
    );
    heading("Faction palette  /  All channels", 368);
    const cycle = (d: number) => {
      scheme = (scheme + d + schemes.length) % schemes.length;
      ui.invalidate();
    };
    const end = Math.min(100, Math.floor(w * 0.28)),
      right = w - end - 5;
    button("prev", "‹", row(0, 29, 390), () => cycle(-1), {
      description: "Previous palette",
    });
    button(
      "scheme",
      schemes[scheme].name,
      row(34, right - 68, 390),
      () => change({ ...schemes[scheme].paint }),
      {
        disabled,
        variant: "primary",
        description: "Apply " + schemes[scheme].name + " palette",
      },
    );
    button("next", "›", row(right - 29, 29, 390), () => cycle(1), {
      description: "Next palette",
    });
    button(
      "factory",
      "Reset all",
      row(w - end, end, 390),
      () => change({ ...factory }),
      { disabled: disabled || !paintChannels.some((k) => look[k]) },
    );
  };
}
