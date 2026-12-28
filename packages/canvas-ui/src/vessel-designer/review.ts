import {
  calloutHeight,
  drawCallout,
  type CalloutProps,
} from "../kit/display/card";
import { iconPainter } from "../kit/display/icon";
import { drawSeparator, drawText } from "../kit/display/text";
import { createChangeList, type ChangeItem } from "../kit/data/diff-view";
import { createDialog } from "../kit/overlays/dialog";
import { palette, type CanvasUI } from "../toolkit";
import { drawDesignerPriceLine, type DesignerPriceLine } from "./screen";

export interface DesignerReviewProps {
  /** Dialog title; defaults to "Rebuild your ship?". */
  readonly title?: string;
  /** Dialog subtitle. */
  readonly subtitle?: string;
  /** Goes in, comes out, moves and stays, each under its heading. */
  readonly changes: readonly ChangeItem[];
  readonly warning?: CalloutProps;
  readonly prices: readonly DesignerPriceLine[];
  /** Label for the highlighted summary row; defaults to "To pay". */
  readonly totalLabel?: string;
  readonly total: string;
  /** Label for the muted second summary row; defaults to "You have". */
  readonly balanceLabel?: string;
  readonly purse: string;
  /** What the owner should know, such as where the old parts go. */
  readonly note?: { readonly title: string; readonly detail: string };
  /** What nobody gets back. */
  readonly lost?: { readonly title: string; readonly detail: string };
  /** Shown when the price moved while this page was open. */
  readonly changed?: { readonly title: string; readonly detail: string };
  /** Overrides "Pay and rebuild", e.g. to confirm a new price first. */
  readonly acceptLabel?: string;
  /** Why the yard cannot start now. */
  readonly blocked?: string;
  readonly pending?: boolean;
  readonly bring?: () => void;
  readonly accept: () => void;
  readonly closed: () => void;
}

/** The whole list before anybody pays: nothing about the ship changes without it. */
export function createDesignerReview(ui: CanvasUI) {
  const id = "designer-check",
    dialog = createDialog(ui, id),
    list = createChangeList(ui, "designer-changes", {
      label: "What will be done",
    });
  return {
    isOpen: dialog.isOpen,
    open: dialog.open,
    close: dialog.close,
    draw(p: DesignerReviewProps) {
      const messages: [string, CalloutProps][] = [];
      if (p.blocked)
        messages.push([
          "blocked",
          {
            tone: "danger",
            title: "The shipyard cannot start yet",
            detail: p.blocked,
          },
        ]);
      if (p.changed && !p.blocked)
        messages.push(["changed", { tone: "warning", ...p.changed }]);
      if (p.lost) messages.push(["lost", { tone: "warning", ...p.lost }]);
      if (p.note && !p.blocked)
        messages.push(["note", { tone: "primary", ...p.note }]);
      dialog.draw({
        title: p.title ?? "Rebuild your ship?",
        subtitle:
          p.subtitle ??
          "Nothing has changed yet. This is what the shipyard will do.",
        icon: iconPainter("wrench"),
        size: "xl",
        height: 640,
        initialFocus: id + "-cancel",
        onClose: p.closed,
        actions: [
          { id: "cancel", label: "Back to the builder", action: () => {} },
          ...(p.bring
            ? [
                {
                  id: "bring",
                  label: "Bring parts",
                  disabled: !!p.pending,
                  stay: true,
                  action: p.bring,
                },
              ]
            : []),
          {
            id: "pay",
            label: p.acceptLabel ?? "Pay and rebuild",
            variant: "primary",
            disabled: !!p.blocked,
            pending: p.pending,
            stay: true,
            action: p.accept,
          },
        ],
        draw(r) {
          const split = r.w >= 760,
            side = split ? 372 : r.w,
            x = split ? r.x + r.w - side : r.x,
            w = split ? r.w - side - 28 : r.w,
            above = p.warning
              ? drawCallout(ui, "designer-warning", { ...r, w }, p.warning) + 12
              : 0,
            listH = split
              ? Math.max(120, r.h - above)
              : Math.min(320, 60 + p.changes.length * 52);
          list.draw(
            { x: r.x, y: r.y + above, w, h: listH },
            { changes: p.changes },
          );
          let y = split ? r.y + 6 : r.y + above + listH + 14;
          for (const line of p.prices)
            y += drawDesignerPriceLine(ui, { x, y, w: side }, line);
          drawSeparator(ui, { x, y: y + 2, w: side, h: 1 });
          y += 14;
          drawText(ui, p.totalLabel ?? "To pay", x, y + 2, {
            size: 19,
            face: "title",
          });
          drawText(ui, p.total, x + side, y, {
            size: 23,
            face: "title",
            align: "right",
            color: palette.gold,
          });
          y += 36;
          drawText(ui, p.balanceLabel ?? "You have", x, y, {
            size: 14,
            color: palette.muted,
          });
          drawText(ui, p.purse, x + side, y, {
            size: 14,
            align: "right",
            color: palette.muted,
          });
          y += 36;
          for (const [name, message] of messages) {
            const h = calloutHeight(ui, side, message);
            drawCallout(ui, "designer-" + name, { x, y, w: side, h }, message);
            y += h + 12;
          }
          return split ? Math.max(above + listH, y - r.y) : y - r.y;
        },
      });
    },
  };
}
