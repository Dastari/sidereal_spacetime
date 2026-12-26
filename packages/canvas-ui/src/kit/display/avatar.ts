import { themed, uiTheme } from "@sidereal/ui/theme";
import { drawGlassMedia, resolveGlassMediaStatus } from "../../glass-media";
import type { GlassMediaSource } from "../../glass-media";
import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { drawStatusDot, type Presence } from "./badge";
import { drawIcon, type KitIcon } from "./icon";
import { alpha, chamfer, drawText, textWidth } from "./text";

/** First letters of the first and last word. */
export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  const pick = words.length > 1 ? [words[0], words.at(-1)!] : [words[0]];
  return pick.map((w) => Array.from(w)[0].toUpperCase()).join("");
}
const hues = themed(() => [
  uiTheme.colors.shield,
  uiTheme.colors.stamina,
  uiTheme.colors.energy,
  uiTheme.colors.accent,
  uiTheme.colors.primary,
]);
/** The same name always takes the same colour. */
export function identityColor(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++)
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return hues[hash % hues.length];
}

export interface AvatarProps {
  readonly name: string;
  readonly image?: GlassMediaSource;
  readonly icon?: KitIcon;
  readonly status?: Presence;
  readonly color?: string;
  readonly selected?: boolean;
  readonly disabled?: boolean;
}
/** Portrait in a chamfered well, falling back to an icon or initials. */
export function drawAvatar(ui: CanvasUI, r: Rect, props: AvatarProps) {
  const c = ui.ctx;
  const color = props.color ?? identityColor(props.name);
  const cut = Math.max(3, Math.min(9, r.w * 0.14));
  const media = props.image ? resolveGlassMediaStatus(props.image) : "empty";
  const pictured = media === "ready" || media === "pending";
  c.save();
  if (props.disabled) c.globalAlpha = 0.5;
  chamfer(ui, r, cut);
  c.fillStyle = uiTheme.surface.inset;
  c.fill();
  if (!pictured) {
    c.fillStyle = alpha(color, 0.2);
    c.fill();
  }
  c.save();
  c.clip();
  if (pictured) drawGlassMedia(ui, r, props.image);
  else if (props.icon) {
    const s = r.w * 0.58;
    drawIcon(
      ui,
      { x: r.x + (r.w - s) / 2, y: r.y + (r.h - s) / 2, w: s, h: s },
      props.icon,
      { color },
    );
  } else {
    const size = Math.max(10, Math.round(r.w * 0.42));
    drawText(ui, initials(props.name), r.x + r.w / 2, r.y + (r.h - size) / 2, {
      size,
      color,
      align: "center",
    });
  }
  c.restore();
  chamfer(ui, r, cut);
  c.strokeStyle = props.selected
    ? palette.blue
    : alpha(pictured ? palette.line : color, 0.75);
  c.lineWidth = props.selected ? 2 : 1;
  c.stroke();
  c.restore();
  if (props.status) {
    const s = Math.max(8, Math.min(13, r.w * 0.24));
    drawStatusDot(ui, r.x + r.w - s * 0.8, r.y + r.h - s * 0.8, props.status, {
      size: s,
      halo: uiTheme.surface.panelBottom,
    });
  }
}

/** Overlapping portraits with a count of the rest. Returns the width used. */
export function drawAvatarGroup(
  ui: CanvasUI,
  r: Rect,
  people: readonly AvatarProps[],
  options: { readonly maximum?: number } = {},
) {
  const size = r.h;
  const step = size * 0.74;
  const fits = Math.max(1, Math.floor((r.w - size) / step) + 1);
  const slots = Math.min(options.maximum ?? 5, fits);
  const shown = people.length > slots ? slots - 1 : people.length;
  const rest = people.length - shown;
  const c = ui.ctx;
  const cell = (i: number) => ({ x: r.x + i * step, y: r.y, w: size, h: size });
  for (let i = 0; i < shown + (rest ? 1 : 0); i++) {
    const box = cell(i);
    // A dark edge separates neighbours that overlap.
    c.save();
    chamfer(ui, box, 7, -1.5);
    c.fillStyle = uiTheme.surface.panelBottom;
    c.fill();
    c.restore();
    if (i < shown) drawAvatar(ui, box, people[i]);
    else {
      c.save();
      chamfer(ui, box, 6);
      c.fillStyle = uiTheme.surface.raised;
      c.fill();
      c.strokeStyle = palette.line;
      c.stroke();
      c.restore();
      const text = Math.round(size * 0.38);
      drawText(ui, "+" + rest, box.x + size / 2, box.y + (size - text) / 2, {
        size: text,
        align: "center",
      });
    }
  }
  const cells = shown + (rest ? 1 : 0);
  return cells ? (cells - 1) * step + size : 0;
}

export type EntityKind =
  "crew" | "ship" | "faction" | "station" | "contact" | "item";
const entityIcons: Readonly<Record<EntityKind, KitIcon>> = {
  crew: "user",
  ship: "ship",
  faction: "flag",
  station: "station",
  contact: "radar",
  item: "cargo",
};
/** One way to show who or what something is: picture, name and one fact. */
export function drawEntity(
  ui: CanvasUI,
  id: string,
  r: Rect,
  props: AvatarProps & {
    readonly kind: EntityKind;
    readonly detail?: string;
    readonly trailing?: string;
    readonly press?: () => void;
  },
) {
  const c = ui.ctx;
  const live = !!props.press && !props.disabled;
  const active = live && (ui.hover === id || ui.focus === id);
  if (props.press) {
    c.save();
    chamfer(ui, r, 7);
    if (props.selected || active) {
      c.fillStyle = props.selected
        ? uiTheme.surface.raised
        : alpha(palette.line, 0.18);
      c.fill();
      c.strokeStyle = props.selected ? palette.blue : alpha(palette.line, 0.8);
      c.lineWidth = ui.focus === id && ui.inputModality !== "pointer" ? 2 : 1;
      c.stroke();
    }
    c.restore();
  }
  const pad = props.press ? 6 : 0;
  const size = Math.max(16, Math.min(r.h - pad * 2, 48));
  drawAvatar(
    ui,
    { x: r.x + pad, y: r.y + (r.h - size) / 2, w: size, h: size },
    {
      ...props,
      selected: false,
      icon:
        props.icon ??
        (props.kind === "crew" ? undefined : entityIcons[props.kind]),
    },
  );
  const x = r.x + pad + size + 10;
  const trailing = props.trailing
    ? Math.min(r.w * 0.35, textWidth(ui, props.trailing, 13)) + 10
    : 0;
  if (props.trailing)
    drawText(ui, props.trailing, r.x + r.w - pad - 2, r.y + (r.h - 13) / 2, {
      size: 13,
      color: palette.muted,
      align: "right",
      width: r.w * 0.35,
    });
  const room = r.x + r.w - pad - trailing - x;
  const two = !!props.detail && r.h >= 34;
  const top = r.y + (r.h - (two ? 34 : 16)) / 2;
  drawText(ui, props.name, x, top, {
    name: true,
    size: 16,
    color: props.disabled ? uiTheme.colors.textMuted : palette.text,
    width: room,
  });
  if (two)
    drawText(ui, props.detail!, x, top + 20, {
      size: 13,
      color: palette.muted,
      width: room,
    });
  if (props.press)
    ui.hits.push({
      id,
      rect: r,
      label: [props.name, props.detail, props.trailing, props.status]
        .filter(Boolean)
        .join(", "),
      a11y: {
        role: "card",
        label: props.name,
        description: props.detail,
        selected: props.selected,
        disabled: props.disabled,
      },
      disabled: props.disabled,
      action: props.press,
    });
}
