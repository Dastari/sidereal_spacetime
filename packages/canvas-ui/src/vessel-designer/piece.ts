import { buttonWidth, drawButton, drawIconButton } from "../kit/display/button";
import { drawPlate } from "../kit/display/hud";
import { drawIcon, type KitIcon } from "../kit/display/icon";
import { drawInputHint, hintWidth } from "../kit/display/input-hint";
import { drawText, nameText, textWidth } from "../kit/display/text";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";

export interface DesignerPieceProps {
  readonly name: string;
  readonly detail: string;
  /** One more line: what it connects to, or advice that stops nobody. */
  readonly note?: { readonly text: string; readonly advice?: boolean };
  /** In the hand: it follows the pointer until it is placed. */
  readonly held?: boolean;
  readonly actions: readonly {
    readonly id: string;
    readonly label: string;
    readonly icon: KitIcon;
    readonly hint?: string;
    readonly danger?: boolean;
    /** Why it cannot be done. */
    readonly blocked?: string;
    readonly run: () => void;
  }[];
}

/** The chosen piece with what can be done to it, at the foot of the picture. */
export function drawDesignerPiece(
  ui: CanvasUI,
  area: Rect,
  p: DesignerPieceProps,
) {
  const icons = area.w < 720,
    widths = p.actions.map((a) =>
      icons
        ? 44
        : buttonWidth(ui, a.label, {
            icon: a.icon,
            hint: a.hint,
            size: "md",
          }),
    ),
    tools = widths.reduce((sum, w) => sum + w + 8, 0),
    name = nameText(p.name),
    w = Math.min(
      area.w,
      Math.max(
        textWidth(ui, name, 17),
        textWidth(ui, p.detail, 13),
        p.note ? textWidth(ui, p.note.text, 13) + 20 : 0,
      ) +
        tools +
        44,
    ),
    text = w - tools - 34,
    // What stops somebody is read to its end.
    lines =
      textWidth(ui, p.detail, 13) <= text
        ? [p.detail]
        : ui.wrap(p.detail, text - 20, 13),
    detail = [...lines.slice(0, 2), lines.slice(2).join(" ")].filter(Boolean),
    more = Math.max(0, detail.length - 1) * 17,
    h = (p.note ? 82 : 62) + more,
    r = {
      x: area.x + (area.w - w) / 2,
      y: area.y + area.h - h - 4,
      w,
      h,
    };
  drawPlate(ui, r, {
    opacity: 0.96,
    accent: p.held ? palette.gold : palette.blue,
  });
  drawText(ui, p.name, r.x + 16, r.y + 12, {
    size: 17,
    width: text,
    name: true,
  });
  detail.forEach((line, i) =>
    drawText(ui, line, r.x + 16, r.y + 36 + i * 17, {
      ...{ size: 13, color: palette.muted, width: text },
    }),
  );
  if (p.note) {
    const { text: words, advice } = p.note,
      color = advice ? palette.gold : palette.muted;
    drawIcon(
      ui,
      { x: r.x + 16, y: r.y + 57 + more, w: 13, h: 13 },
      advice ? "warning" : "bolt",
      { color },
    );
    drawText(ui, words, r.x + 36, r.y + 56 + more, {
      ...{ size: 13, color, width: text - 20 },
    });
  }
  let x = r.x + w - 12 - tools + 8;
  p.actions.forEach((a, i) => {
    const at = { x, y: r.y + (h - 38) / 2, w: widths[i]!, h: 38 },
      id = "designer-piece-" + a.id;
    if (icons) {
      // Nobody can point at a picture with a controller to read what it does.
      const hint = ui.inputModality === "gamepad" && a.hint;
      if (hint) {
        const size = 15;
        drawInputHint(
          ui,
          x + (at.w - hintWidth(ui, hint, size)) / 2,
          r.y + 5,
          hint,
          { size },
        );
        at.y = r.y + 23;
        at.h = h - 28;
      }
      drawIconButton(ui, id, a.icon, a.blocked ?? a.label, at, a.run, {
        disabled: !!a.blocked,
      });
    } else
      drawButton(ui, id, a.label, at, a.run, {
        icon: a.icon,
        hint: a.hint,
        disabled: !!a.blocked,
        reason: a.blocked,
        ...(a.danger ? { variant: "danger" as const } : {}),
      });
    x += widths[i]! + 8;
  });
}
