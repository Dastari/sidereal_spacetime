import { hotbarPath } from "../display/hotbar-path";
import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { drawBarBadge, type BarBadge } from "../../bar";
import { drawIcon, type KitIcon } from "../display/icon";
import {
  actionSpoken,
  actionWidth,
  alpha,
  drawActionText,
  drawText,
  nameLines,
  textWidth,
  type ActionDisplay,
} from "../display/text";
import {
  drawRingTimerArc,
  drawRingTimerLabel,
  sampleRingTimer,
  type RingTimer,
} from "../display/ring-timer";
import { palette } from "../../toolkit";
import { uiTheme } from "@sidereal/ui/theme";

const { colors, surface } = uiTheme,
  TURN = Math.PI * 2;
/** Dark glass with a thin ring of light, as the bar of the wide screen has it: the same thing for a
 * thumb. `r` is square for a round one, longer for one with words. */
export function drawThumbGlass(
  ui: CanvasUI,
  r: Rect,
  look: {
    readonly color?: string;
    readonly hotbar?: boolean;
    readonly on?: boolean;
    readonly down?: boolean;
  } = {},
) {
  const c = ui.ctx,
    color = look.color ?? (look.on ? palette.blue : colors.border),
    lit = look.on || look.down,
    round = r.h / 2,
    shape = (less: number) => {
      if (look.hotbar)
        return hotbarPath(c, r.x + r.w / 2, r.y + r.h / 2, round - less);
      c.beginPath();
      c.roundRect(
        ...([r.x + less, r.y + less, r.w - 2 * less, r.h - 2 * less] as const),
        round - less,
      );
    },
    fill = c.createLinearGradient(0, r.y, 0, r.y + r.h);
  fill.addColorStop(0, alpha(surface.panelTop, 0.82));
  fill.addColorStop(1, alpha(surface.panelBottom, 0.88));
  c.save();
  shape(0);
  c.fillStyle = fill;
  c.fill();
  if (look.down || look.color) {
    // What is dangerous is the one thing with a colour of its own.
    c.fillStyle = alpha(
      look.color === palette.red ? colors.signalRed : color,
      look.down ? 0.7 : look.color ? 0.42 : 0.4,
    );
    c.fill();
  }
  if (lit) {
    shape(1);
    c.strokeStyle = alpha(color, 0.25);
    c.lineWidth = 7;
    c.stroke();
  }
  shape(1);
  c.strokeStyle = color;
  c.lineWidth = lit || look.color ? 2.5 : 1.5;
  c.stroke();
  c.restore();
}
/** Straight on the picture: a clipped square with its sign, the word under it. A large one has it inside. */
function drawThumb(
  ui: CanvasUI,
  id: string,
  label: string,
  icon: KitIcon,
  r: Rect,
  options: Parameters<typeof thumbButton>[6] = {},
) {
  const c = ui.ctx,
    inside = r.h >= 76,
    d = Math.min(r.w, inside || !label ? r.h : r.h - 15),
    x = r.x + r.w / 2,
    disc = { x: x - d / 2, y: r.y, w: d, h: d },
    middle = r.y + d / 2 - (inside && label ? 8 : 0),
    down = !!options.pressed || ui.isDown(id),
    lit = !!options.selected || (ui.keyboard && ui.focus === id),
    side = d * (inside ? 0.44 : 0.52),
    timerState = sampleRingTimer(ui, id, options.timer),
    waiting = timerState.phase === "waiting";
  drawThumbGlass(ui, disc, {
    hotbar: true,
    ...{ on: lit, down },
    color: options.danger
      ? palette.red
      : options.warning?.tone === "low"
        ? palette.gold
        : options.warning || options.badge?.tone === "empty"
          ? palette.red
          : undefined,
  });
  if (timerState.phase !== "idle")
    drawRingTimerArc(ui, x, r.y + d / 2, d / 2, timerState);
  c.save();
  if (waiting) c.globalAlpha *= 0.28;
  if (options.picture)
    options.picture({
      ...disc,
      x: x - side / 2,
      y: middle - side / 2,
      w: side,
      h: side,
    });
  else
    drawIcon(
      ui,
      { x: x - side / 2, y: middle - side / 2, w: side, h: side },
      icon,
      { color: lit || down || options.danger ? palette.text : palette.blue },
    );
  c.restore();
  if (waiting) {
    drawRingTimerLabel(ui, x, middle, d / 2, timerState);
    ui.wake(timerState.wakeMs);
  } else if (timerState.phase === "done") {
    ui.wake(timerState.wakeMs);
  }
  if (options.warning)
    drawBarBadge(ui, x + (r.w - d) / 2, r.y + 6, d + 2, options.warning);
  if (options.badge)
    drawBarBadge(ui, x, r.y + d - (inside ? 6 : 7), d - 2, options.badge);
  if (!label) return;
  if (!inside) {
    // Its own shadow, for a white floor.
    const half = Math.min(r.w, textWidth(ui, label, 14)) / 2 + 5;
    c.fillStyle = alpha(surface.scrim, 0.5);
    c.beginPath();
    c.ellipse(x, r.y + r.h - 5, half, 9, 0, 0, TURN);
    c.fill();
  }
  drawText(ui, label, x, inside ? r.y + d - 28 : r.y + r.h - 14, {
    ...{ size: inside ? 16 : 14, least: 11, align: "center" },
    width: inside ? r.w - 12 : r.w + 4,
    color: palette.text,
  });
}
/** A sign alone, for what everybody knows. The disc is a little smaller than what the thumb meets. */
export function thumbSign(
  ui: CanvasUI,
  id: string,
  icon: KitIcon,
  label: string,
  r: Rect,
  act: () => void,
  badge = 0,
) {
  const d = Math.min(42, r.h, r.w),
    disc = { x: r.x + (r.w - d) / 2, y: r.y + (r.h - d) / 2, w: d, h: d };
  drawThumbGlass(ui, disc, {
    on: ui.keyboard && ui.focus === id,
    down: ui.isDown(id),
  });
  drawIcon(
    ui,
    { x: disc.x + (d - 20) / 2, y: disc.y + (d - 20) / 2, w: 20, h: 20 },
    icon,
    { color: palette.blue },
  );
  if (badge) {
    const c = ui.ctx,
      text = badge > 99 ? "99+" : String(badge),
      w = Math.max(18, textWidth(ui, text, 13) + 10),
      x = disc.x + d - w * 0.6;
    c.fillStyle = colors.signalRed;
    c.beginPath();
    c.roundRect(x, disc.y - 3, w, 18, 9);
    c.fill();
    drawText(ui, text, x + w / 2, disc.y - 2, { size: 13, align: "center" });
  }
  ui.hits.push({ id, label, rect: r, action: act });
}
/** Words to press, straight on the picture. `lit`: what a thumb is offered now. */
export function thumbWords(
  ui: CanvasUI,
  id: string,
  label: string | ActionDisplay,
  r: Rect,
  act: () => void,
  options: {
    readonly lit?: boolean;
    readonly icon?: KitIcon;
    readonly size?: number;
  } = {},
) {
  drawThumbGlass(ui, r, {
    on: options.lit || (ui.keyboard && ui.focus === id),
    down: ui.isDown(id),
  });
  const most = options.size ?? 16,
    sign = options.icon ? 26 : 0,
    width = r.w - 28 - sign,
    y = r.y + r.h / 2;
  if (typeof label === "string") {
    const size = Math.max(
        12,
        Math.min(
          most,
          (most * width) / Math.max(1, textWidth(ui, label, most)),
        ),
      ),
      used = Math.min(width, textWidth(ui, label, size)),
      x = r.x + (r.w - used - sign) / 2;
    if (options.icon)
      drawIcon(ui, { x, y: y - 9, w: 18, h: 18 }, options.icon, {
        color: palette.blue,
      });
    drawText(ui, label, x + sign, y - size * 0.62, {
      ...{ size, width: width + 1, color: palette.text },
    });
    ui.hits.push({ id, label, rect: r, action: act });
    return;
  }
  const fullW = actionWidth(ui, label, undefined, most, Math.max(11, most - 3)),
    size = Math.max(12, Math.min(most, (most * width) / Math.max(1, fullW))),
    quietSize = Math.max(11, Math.round(size - 2.5)),
    used = Math.min(width, actionWidth(ui, label, undefined, size, quietSize)),
    x = r.x + (r.w - used - sign) / 2;
  if (options.icon)
    drawIcon(ui, { x, y: y - 9, w: 18, h: 18 }, options.icon, {
      color: palette.blue,
    });
  drawActionText(ui, label, x + sign, y - size * 0.62, {
    size,
    quietSize,
    color: palette.text,
    quietColor: colors.textSecondary,
    width: width + 1,
  });
  ui.hits.push({ id, label: actionSpoken(label), rect: r, action: act });
}
const consumed = new WeakMap<CanvasUI, string>();
export function thumbButton(
  ui: CanvasUI,
  id: string,
  label: string,
  icon: KitIcon,
  r: Rect,
  act: () => void,
  options: {
    hold?: () => void;
    picture?: (r: Rect) => void;
    danger?: boolean;
    selected?: boolean;
    pressed?: boolean;
    disabled?: boolean;
    timer?: RingTimer;
    badge?: BarBadge;
    warning?: BarBadge;
    /** A name stands on two lines rather than cut. */
    name?: boolean;
  } = {},
) {
  const press = () => {
    if (consumed.get(ui) === id) {
      consumed.delete(ui);
      return;
    }
    act();
  };
  if (ui.bare) {
    drawThumb(ui, id, label, icon, r, options);
    ui.hits.push({ id, label, rect: r, action: press });
  } else
    ui.button(id, label, r, press, {
      variant: options.danger ? "danger" : "secondary",
      selected: options.selected,
      pressed: options.pressed,
      content: ({ offset }) => {
        const said = options.name
            ? nameLines(ui, label, r.w - 6, r.h >= 66 ? 2 : 1, 15)
            : undefined,
          words = said ? said.lines.length * (said.size + 1) + 2 : 18,
          d = Math.min(36, r.h - words - 6),
          x = r.x + r.w / 2,
          y = r.y + (r.h - d - words) / 2 + offset;
        if (options.warning)
          drawBarBadge(ui, x, y + d / 2, r.w - 6, options.warning);
        else if (options.picture)
          options.picture({ x: x - d / 2, y, w: d, h: d });
        else
          drawIcon(ui, { x: x - d / 2, y, w: d, h: d }, icon, {
            color: options.danger ? palette.red : palette.blue,
          });
        if (said) {
          said.lines.forEach((line, i) =>
            drawText(ui, line, x, y + d + 1 + i * (said.size + 1), {
              size: said.size,
              align: "center",
            }),
          );
          return;
        }
        drawText(ui, label, x, y + d + 1, {
          size: 15,
          least: 11,
          width: r.w - 4,
          align: "center",
          color: palette.text,
        });
      },
    });
  const hit = ui.hits.at(-1);
  if (!options.hold || hit?.id !== id) return;
  let timer: ReturnType<typeof setTimeout>;
  hit.press = () => {
    consumed.delete(ui);
    timer = setTimeout(() => {
      if (ui.hits.some((h) => h.id === id)) {
        consumed.set(ui, id);
        options.hold?.();
        ui.invalidate();
      }
    }, 380);
  };
  hit.drag = hit.cancel = () => clearTimeout(timer);
  hit.context = options.hold;
}
