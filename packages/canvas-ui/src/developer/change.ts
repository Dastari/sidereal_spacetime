import { drawToolbar } from "../kit/overlays/toolbar";
import { createDialog } from "../kit/overlays/dialog";
import { createActivityFeed, type FeedEvent } from "../kit/data/activity-feed";
import type { CollectionStatus } from "../kit/data/paint";
import { drawButton } from "../kit/display/button";
import { drawIcon, iconPainter, type KitIcon } from "../kit/display/icon";
import { drawPlate } from "../kit/display/hud";
import {
  alpha,
  clampLines,
  drawSectionHeading,
  drawText,
  textWidth,
} from "../kit/display/text";
import { drawCheckbox } from "../kit/choices/toggles";
import { drawTextArea, drawTextField } from "../kit/forms/text-fields";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import { uiTheme } from "@sidereal/ui/theme";

export interface DeveloperReviewUnplaced {
  readonly key: string;
  readonly kind: "crew" | "item" | "crate" | "fitting";
  readonly label: string;
  readonly reason: string;
  readonly options: readonly {
    readonly value: string;
    readonly label: string;
  }[];
}

/** What a change would do, before anybody agrees to it. */
export interface DeveloperReviewProps {
  readonly title: string;
  /** Undefined while the server works it out. */
  readonly plan?: {
    readonly lines: readonly string[];
    readonly warnings: readonly string[];
    /** A box to tick before the button works. */
    readonly sure?: string;
    readonly blocked?: string;
    readonly unplaced?: readonly DeveloperReviewUnplaced[];
  };
  /** Chosen placements keyed by `unplaced[].key`. */
  readonly placements?: Readonly<Record<string, string>>;
  readonly onPickPlacement?: (key: string, value: string) => void;
  readonly acceptLabel: string;
  /** Under the title, when nothing in the running game will change. */
  readonly note?: string;
  /** It takes the whole thing away. */
  readonly removes?: boolean;
  readonly pending?: boolean;
  readonly accept: () => void;
  readonly again: () => void;
  readonly closed: () => void;
}
const LINE = 20;
/** Always the same list first: what happens, and what to look out for. */
export function createDeveloperReview(ui: CanvasUI, id: string) {
  const dialog = createDialog(ui, id);
  let ticked: string | undefined;
  const list = (
    r: Rect,
    y: number,
    title: string,
    lines: readonly string[],
    icon: KitIcon,
    color: string,
  ) => {
    if (!lines.length) return y;
    y += drawSectionHeading(ui, { ...r, y, h: 24 }, title) + 6;
    for (const line of lines) {
      const said = clampLines(ui, line, r.w - 30, 4, 15).lines;
      drawIcon(ui, { x: r.x + 2, y: y + 1, w: 16, h: 16 }, icon, { color });
      for (const part of said) {
        drawText(ui, part, r.x + 28, y, { size: 15, width: r.w - 28 });
        y += LINE;
      }
      y += 6;
    }
    return y + 6;
  };
  return {
    isOpen: dialog.isOpen,
    open() {
      ticked = undefined;
      dialog.open();
    },
    close: dialog.close,
    draw(p: DeveloperReviewProps) {
      const { plan } = p,
        blocked = plan?.blocked,
        sure = blocked ? undefined : plan?.sure;
      dialog.draw({
        title: p.title,
        subtitle: blocked
          ? "Nothing has changed."
          : (p.note ??
            "Nothing has changed yet. This is what will happen in the running game."),
        icon: iconPainter("wrench"),
        tone:
          blocked || p.removes
            ? "danger"
            : plan?.warnings.length
              ? "warning"
              : "primary",
        initialFocus: id + "-cancel",
        onClose: p.closed,
        actions: [
          {
            id: "cancel",
            label: blocked ? "Close" : "Cancel",
            action: () => {},
          },
          ...(blocked
            ? [
                {
                  id: "again",
                  label: "Check again",
                  stay: true,
                  action: p.again,
                },
              ]
            : [
                {
                  id: "accept",
                  label: p.acceptLabel,
                  variant: p.removes
                    ? ("danger" as const)
                    : plan?.warnings.length
                      ? ("warning" as const)
                      : ("primary" as const),
                  disabled: !plan || ticked !== sure,
                  pending: p.pending,
                  stay: true,
                  action: p.accept,
                },
              ]),
        ],
        draw: (r) => {
          if (!plan) {
            drawText(ui, "The server is trying it out…", r.x, r.y + 6, {
              size: 15,
              color: palette.muted,
            });
            return 40;
          }
          let y = r.y + 2;
          y = list(
            r,
            y,
            "It cannot be done",
            blocked ? [blocked] : [],
            "warning",
            palette.red,
          );
          if (plan.unplaced?.length) {
            y +=
              drawSectionHeading(ui, { ...r, y, h: 24 }, "Needs a place") + 6;
            for (const entry of plan.unplaced) {
              const titleLine = `${entry.label} — ${entry.reason}`;
              const said = clampLines(ui, titleLine, r.w - 30, 3, 14).lines;
              drawIcon(ui, { x: r.x + 2, y: y + 1, w: 16, h: 16 }, "warning", {
                color: palette.gold,
              });
              for (const part of said) {
                drawText(ui, part, r.x + 28, y, { size: 14, width: r.w - 28 });
                y += 18;
              }
              if (p.onPickPlacement && entry.options.length) {
                let bx = r.x + 28;
                const rowY = y + 2;
                const picked = p.placements?.[entry.key];
                for (const opt of entry.options) {
                  const bw = Math.min(
                    r.w - 28,
                    Math.max(120, Math.ceil(textWidth(ui, opt.label, 13)) + 22),
                  );
                  if (bx + bw > r.x + r.w && bx > r.x + 28) {
                    bx = r.x + 28;
                    y += 32;
                  }
                  const active = picked === opt.value;
                  drawButton(
                    ui,
                    `${id}-place-${entry.key}-${opt.value}`,
                    opt.label,
                    { x: bx, y: Math.max(rowY, y + 2), w: bw, h: 26 },
                    () => p.onPickPlacement?.(entry.key, opt.value),
                    {
                      variant: active ? "primary" : "secondary",
                      disabled: p.pending,
                    },
                  );
                  bx += bw + 8;
                }
                y = Math.max(rowY, y + 2) + 32;
              } else {
                y += 6;
              }
            }
            y += 4;
          }
          y = list(r, y, "What happens", plan.lines, "check", palette.green);
          y = list(r, y, "Look out", plan.warnings, "warning", palette.gold);
          if (sure)
            y += drawCheckbox(
              ui,
              id + "-sure",
              { ...r, y, h: 30 },
              {
                label: sure,
                checked: ticked === sure,
                change: (on) => {
                  ticked = on ? sure : undefined;
                  ui.invalidate();
                },
              },
            );
          return y - r.y;
        },
      });
    },
  };
}

export interface DeveloperNameProps {
  readonly title: string;
  /** What is typed. Without it: a name. */
  readonly label?: string;
  /** Whether it can be used. Without it: two letters do. */
  readonly good?: boolean;
  readonly value: string;
  readonly max: number;
  readonly acceptLabel: string;
  readonly change: (value: string) => void;
  readonly accept: () => void;
  readonly closed: () => void;
}
/** One line of text: the name of a ship or station, or an amount. */
export function createDeveloperNameDialog(ui: CanvasUI, id: string) {
  const dialog = createDialog(ui, id);
  return {
    isOpen: dialog.isOpen,
    open: dialog.open,
    close: dialog.close,
    draw(p: DeveloperNameProps) {
      const good = p.good ?? p.value.trim().length >= 2;
      const accept = () => {
        if (!good) return;
        dialog.close();
        p.accept();
      };
      dialog.draw({
        size: "sm",
        title: p.title,
        icon: iconPainter("edit"),
        initialFocus: id + "-text",
        onClose: p.closed,
        actions: [
          { id: "cancel", label: "Cancel", action: () => {} },
          {
            id: "accept",
            label: p.acceptLabel,
            variant: "primary",
            disabled: !good,
            stay: true,
            action: accept,
          },
        ],
        draw: (r) =>
          drawTextField(ui, id + "-text", r, {
            label: p.label ?? "Name",
            value: p.value,
            max: p.max,
            count: true,
            change: p.change,
            submit: accept,
          }),
      });
    },
  };
}

export interface DeveloperWordsProps {
  readonly title: string;
  readonly fields: readonly {
    readonly id: string;
    readonly label: string;
    readonly value: string;
    readonly max: number;
    readonly long?: boolean;
    readonly change: (value: string) => void;
  }[];
  readonly acceptLabel: string;
  readonly accept: () => void;
  readonly closed: () => void;
}
/** A few texts at once, such as the role and the description of a design. */
export function createDeveloperWordsDialog(ui: CanvasUI, id: string) {
  const dialog = createDialog(ui, id);
  return {
    isOpen: dialog.isOpen,
    open: dialog.open,
    close: dialog.close,
    draw(p: DeveloperWordsProps) {
      dialog.draw({
        size: "md",
        title: p.title,
        icon: iconPainter("edit"),
        initialFocus: `${id}-${p.fields[0]?.id}`,
        onClose: p.closed,
        actions: [
          { id: "cancel", label: "Cancel", action: () => {} },
          {
            id: "accept",
            label: p.acceptLabel,
            variant: "primary",
            action: p.accept,
          },
        ],
        draw(r) {
          let y = r.y;
          for (const f of p.fields)
            y +=
              (f.long ? drawTextArea : drawTextField)(
                ui,
                `${id}-${f.id}`,
                { ...r, y },
                {
                  ...{ label: f.label, value: f.value, max: f.max },
                  ...{ count: true, change: f.change },
                },
              ) + 12;
          return y - r.y;
        },
      });
    },
  };
}

export interface DeveloperHistoryProps {
  readonly events: readonly (FeedEvent & {
    readonly takeBack?: () => void;
    /** Goes to where it was made. */
    readonly openIt?: () => void;
  })[];
  readonly status?: CollectionStatus;
  readonly closed: () => void;
}
/** Everything that was changed or published with this tool, newest first. */
export function createDeveloperHistory(ui: CanvasUI, id: string) {
  const dialog = createDialog(ui, id),
    feed = createActivityFeed(ui, id + "-list", { label: "Changes" });
  let selected: string | undefined;
  return {
    isOpen: dialog.isOpen,
    open() {
      selected = undefined;
      dialog.open();
    },
    close: dialog.close,
    draw(p: DeveloperHistoryProps) {
      const chosen = p.events.find((e) => e.id === selected);
      dialog.draw({
        size: "lg",
        height: 560,
        flush: true,
        title: "What was changed",
        subtitle:
          "Choose one to take it back. What was published is opened instead.",
        icon: "clock",
        onClose: p.closed,
        actions: [
          { id: "close", label: "Close", action: () => {} },
          {
            id: "open",
            label: "Open it",
            disabled: !chosen?.openIt,
            action: () => chosen?.openIt?.(),
          },
          {
            id: "back",
            label: "Take it back",
            variant: "primary",
            disabled: !chosen?.takeBack,
            action: () => chosen?.takeBack?.(),
          },
        ],
        draw: (r) => {
          feed.draw(
            { x: r.x + 10, y: r.y + 4, w: r.w - 20, h: r.h - 8 },
            {
              events: p.events,
              variant: "timeline",
              order: "given",
              selected,
              onSelect: (next) => {
                selected = next;
                ui.invalidate();
              },
              status:
                p.status ??
                (p.events.length
                  ? undefined
                  : { kind: "empty", title: "Nothing has been changed yet" }),
            },
          );
          return r.h;
        },
      });
    },
  };
}

type Point = { readonly x: number; readonly y: number };
export interface DeveloperGhost {
  /** Closed outlines on the picture. */
  readonly outlines: readonly (readonly Point[])[];
  readonly at: Point;
  /** Where its front points. */
  readonly front?: Point;
  /** Where it stands now, when it is moved. */
  readonly from?: Point;
  readonly label: string;
}
/** The shape of something that is being placed, over the world. */
export function drawDeveloperGhost(ui: CanvasUI, g: DeveloperGhost) {
  const c = ui.ctx;
  c.save();
  if (g.from) {
    c.strokeStyle = alpha(palette.gold, 0.7);
    c.setLineDash([6, 5]);
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(g.from.x, g.from.y);
    c.lineTo(g.at.x, g.at.y);
    c.stroke();
    c.setLineDash([]);
  }
  c.strokeStyle = palette.gold;
  c.fillStyle = alpha(palette.gold, 0.16);
  c.lineWidth = 2;
  for (const outline of g.outlines) {
    if (outline.length < 3) continue;
    c.beginPath();
    outline.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
    c.closePath();
    c.fill();
    c.stroke();
  }
  // Small things keep a mark that can be seen from far away.
  c.beginPath();
  c.arc(g.at.x, g.at.y, 7, 0, Math.PI * 2);
  c.stroke();
  if (g.front) {
    const d = Math.hypot(g.front.x - g.at.x, g.front.y - g.at.y) || 1,
      reach = Math.max(22, d),
      x = g.at.x + ((g.front.x - g.at.x) / d) * reach,
      y = g.at.y + ((g.front.y - g.at.y) / d) * reach;
    c.beginPath();
    c.moveTo(g.at.x, g.at.y);
    c.lineTo(x, y);
    c.stroke();
  }
  const w = textWidth(ui, g.label, 13) + 14,
    x = g.at.x - w / 2,
    y = g.at.y + 14;
  c.fillStyle = alpha(uiTheme.surface.panelBottom, 0.95);
  c.fillRect(x, y, w, 20);
  drawText(ui, g.label, g.at.x, y + 3, {
    size: 13,
    align: "center",
    color: palette.gold,
  });
  c.restore();
}
export interface DeveloperPlacingProps {
  readonly title: string;
  readonly hint: string;
  /** Left out for things without a front. */
  readonly turn?: (steps: number) => void;
  readonly stop: () => void;
}
/** While something is being placed: what it is, how to do it, and how to stop. */
export function drawDeveloperPlacing(
  ui: CanvasUI,
  id: string,
  area: Rect,
  p: DeveloperPlacingProps,
) {
  const tools = p.turn ? 132 : 90,
    hints = area.w >= 620,
    text = Math.max(
      textWidth(ui, p.title, 15),
      hints ? textWidth(ui, p.hint, 13) : 0,
    ),
    w = Math.min(area.w, text + tools + 44),
    r = {
      x: Math.round(area.x + (area.w - w) / 2),
      y: area.y,
      w,
      h: hints ? 54 : 46,
    };
  drawPlate(ui, r, { opacity: 0.95 });
  ui.panels.push(r);
  const wide = r.w - tools - 34;
  drawText(ui, p.title, r.x + 16, r.y + (hints ? 9 : 14), {
    size: 15,
    width: wide,
    color: palette.gold,
  });
  if (hints)
    drawText(ui, p.hint, r.x + 16, r.y + 30, {
      size: 13,
      width: wide,
      color: palette.muted,
    });
  const { turn } = p;
  drawToolbar(
    ui,
    id,
    { x: r.x + r.w - tools - 10, y: r.y + (r.h - 34) / 2, w: tools, h: 34 },
    [
      ...(turn
        ? [
            {
              id: "left",
              label: "Turn left",
              icon: iconPainter("rotate-ccw"),
              shortcut: "Shift R",
              action: () => turn(1),
            },
            {
              id: "right",
              label: "Turn right",
              icon: iconPainter("rotate-cw"),
              shortcut: "R",
              action: () => turn(-1),
            },
          ]
        : []),
      {
        id: "stop",
        label: "Stop",
        text: true,
        shortcut: "Esc",
        action: p.stop,
      },
    ],
    { frame: false },
  );
}
