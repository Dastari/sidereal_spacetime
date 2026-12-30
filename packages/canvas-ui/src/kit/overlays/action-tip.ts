import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { actionHint } from "../../input/actions";
import { onPicture } from "../display/hud";
import { drawInputHint, hintWidth } from "../display/input-hint";
import {
  actionLabel,
  actionSpoken,
  actionWidth,
  drawActionText,
  drawText,
  nameText,
  textWidth,
} from "../display/text";
import {
  alpha,
  clamp,
  colors,
  interaction,
  local,
  plate,
  press,
  rowHeight,
  rule,
  viewportOf,
} from "./parts";
import { drawMenuButton, menuIsOpen } from "./menu";
import { popupPanel, type PlacedPopup, type PopupSide } from "./place";

/** One thing the player can do with the object, possible or not. */
export interface ActionTipRow {
  readonly id: string;
  /** The action verb (or self-contained action phrase when `object` is omitted). */
  readonly label: string;
  /** Optional named target: hidden when the heading names the same thing, shown quietly
   * beside the verb in compact prompts without a heading, and always kept when it differs. */
  readonly object?: string;
  /** Optional trailing detail (e.g. kit count or price) kept beside the verb. */
  readonly detail?: string;
  /** Full spoken description for screen readers (e.g. "Open gun locker"). */
  readonly spoken?: string;
  /** The key that does it, such as "E". */
  readonly key?: string;
  readonly allowed: boolean;
  /** Why not, in a few words. */
  readonly why?: string;
}
export interface ActionTipProps {
  /** The object that owns the menu, even when a different object has the same name. */
  readonly id?: string;
  /** The object on the screen. */
  readonly anchor?: Rect;
  readonly name: string;
  /** Who or what that is, under the name: "Cook, Food terrace". */
  readonly note?: string;
  readonly rows: readonly ActionTipRow[];
  /** Only the first possible action, for an object nobody asked for. */
  readonly brief?: boolean;
  /** It offers nothing, but its name is worth showing: a camera on the wall. */
  readonly named?: boolean;
  /** The colour of whoever owns the object. */
  readonly accent?: string;
  /** What must stay in sight: the character, the crosshair, other panels. */
  readonly avoid?: readonly Rect[];
  /** The part of the screen that is free for it. */
  readonly bounds?: Rect;
  /** Where it stands instead when the object itself is not in the picture: the
   * own seat behind the camera, the helm in the outside view. It ends at the
   * lower right corner of this. */
  readonly dock?: Rect;
  /** Down there it is a key and a word straight on the picture, no box. */
  readonly open?: boolean;
  /** It takes no clicks: they belong to the weapon. */
  readonly passive?: boolean;
  readonly choose: (id: string) => void;
}

const GAP = 12;
/** The pointer can cross the gap to the rows and enter their menu. */
export function overActionTip(
  ui: CanvasUI,
  id: string,
  object: string,
  at: Rect,
) {
  if (menuIsOpen(ui, `${id}-more-${object}-menu`)) return true;
  const { x, y } = ui.pointerPosition();
  return (
    x >= at.x - GAP &&
    x <= at.x + at.w + GAP &&
    y >= at.y - GAP &&
    y <= at.y + at.h + GAP
  );
}
/** Of a bed that fills the screen, only the middle counts. */
const ANCHOR = { w: 240, h: 180 };
const SIDES: readonly PopupSide[] = ["right", "left", "top", "bottom"];
const overlap = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/**
 * Beside the object, inside the screen and over nothing that must stay in
 * sight. It keeps the side it had while that is about as good, so it does not
 * swing around the object while the camera turns. Nothing for an object that is
 * not on the screen.
 */
export function placeActionTip(
  object: Rect,
  size: { readonly w: number; readonly h: number },
  bounds: Rect,
  avoid: readonly Rect[] = [],
  before?: PopupSide,
): PlacedPopup | undefined {
  const cx = object.x + object.w / 2,
    cy = object.y + object.h / 2;
  if (
    !Number.isFinite(cx + cy) ||
    cx < bounds.x ||
    cy < bounds.y ||
    cx > bounds.x + bounds.w ||
    cy > bounds.y + bounds.h
  )
    return undefined;
  const w = Math.min(object.w, ANCHOR.w),
    h = Math.min(object.h, ANCHOR.h),
    a = { x: cx - w / 2, y: cy - h / 2, w, h },
    margin = 8,
    slack = (size.h - Math.max(0, a.h)) / 2;
  let best: { placed: PlacedPopup; cost: number } | undefined;
  for (const [i, side] of SIDES.entries()) {
    const sideways = side === "right" || side === "left";
    for (const slide of [0, -1, 1]) {
      const wanted = sideways
        ? {
            x: side === "right" ? a.x + a.w + GAP : a.x - GAP - size.w,
            y: cy - size.h / 2 + slide * Math.max(size.h / 2 - 16, slack),
          }
        : {
            x: cx - size.w / 2 + slide * (size.w / 2 - 20),
            y: side === "bottom" ? a.y + a.h + GAP : a.y - GAP - size.h,
          };
      const rect = {
        x: Math.round(
          clamp(
            wanted.x,
            bounds.x + margin,
            bounds.x + bounds.w - margin - size.w,
          ),
        ),
        y: Math.round(
          clamp(
            wanted.y,
            bounds.y + margin,
            bounds.y + bounds.h - margin - size.h,
          ),
        ),
        w: size.w,
        h: size.h,
      };
      const cost =
        // Pushed back into the screen, it lies over the object itself.
        overlap(rect, a) * 2 +
        avoid.reduce((sum, r) => sum + overlap(rect, r), 0) * 3 +
        (side === before ? 0 : 900) +
        i * 60 +
        Math.abs(slide) * 200;
      if (best && best.cost <= cost) continue;
      const along = (at: number, from: number, length: number) =>
        clamp(at, from + 14, from + length - 14);
      best = {
        cost,
        placed: {
          rect,
          side,
          arrow: sideways
            ? {
                x: side === "left" ? rect.x + rect.w : rect.x,
                y: Math.round(along(cy, rect.y, rect.h)),
              }
            : {
                x: Math.round(along(cx, rect.x, rect.w)),
                y: side === "top" ? rect.y + rect.h : rect.y,
              },
        },
      };
    }
  }
  // At the bottom edge even the highest placement can be inside the
  // weapon bar. Try just above the obstructing panel, keeping the arrow
  // on the object. Leave a clear placement alone.
  const chosen = best?.placed;
  if (!chosen) return;
  let top = Infinity;
  for (const panel of avoid)
    if (panel.y <= cy && overlap(chosen.rect, panel))
      top = Math.min(top, panel.y);
  const y = Math.floor(top - GAP - size.h);
  if (!Number.isFinite(y) || y < bounds.y + margin) return chosen;
  for (const offset of [size.w / 2, 20, size.w - 20]) {
    const rect = {
      ...size,
      x: Math.round(
        clamp(
          cx - offset,
          bounds.x + margin,
          bounds.x + bounds.w - margin - size.w,
        ),
      ),
      y,
    };
    if (overlap(rect, a) || avoid.some((other) => overlap(rect, other)))
      continue;
    return {
      rect,
      side: "top",
      arrow: {
        x: Math.round(clamp(cx, rect.x + 14, rect.x + rect.w - 14)),
        y: rect.y + rect.h,
      },
    };
  }
  return chosen;
}

const MORE_WIDTH = 62;
const PAD = 10,
  KEY = 20,
  HEAD = 26,
  NOTE = 17,
  SMALL = 13;
/** Rows that show: one for a glance, all when the player asked. */
const shown = ({ rows, brief }: Pick<ActionTipProps, "rows" | "brief">) => {
  if (!brief) return rows;
  const first =
    rows.find((row) => row.allowed && row.key) ??
    rows.find((row) => row.allowed) ??
    rows[0];
  return first ? [first] : [];
};

export function actionTipSize(
  ui: CanvasUI,
  props: Pick<ActionTipProps, "name" | "note" | "rows" | "brief" | "passive">,
) {
  const rows = shown(props),
    heading = props.brief ? undefined : props.name,
    row = rowHeight(ui, 28),
    keys = keyColumn(ui, rows),
    more = props.brief && !props.passive ? props.rows.length - rows.length : 0;
  const w = Math.max(
    props.brief ? 0 : textWidth(ui, nameText(props.name), SMALL),
    props.brief || !props.note ? 0 : textWidth(ui, props.note, SMALL),
    ...rows.map(
      (entry) =>
        keys +
        actionWidth(ui, entry, heading, 15, SMALL) +
        (!entry.allowed && entry.why
          ? textWidth(ui, entry.why, SMALL) + 18
          : 0),
    ),
  );
  return {
    w: Math.min(
      Math.ceil(w + PAD * 2 + (more ? MORE_WIDTH : 0)),
      ui.width - 16,
    ),
    h:
      rows.length * row +
      (props.brief
        ? 6
        : HEAD + (props.note ? NOTE : 0) + (rows.length ? 8 : 4)),
    row,
    keys,
    more,
  };
}

/** The control behind a key: on foot, or one that only the helm has. */
const keyHint = (key: string) => {
  const hint = actionHint(key, "foot");
  return typeof hint === "string" ? actionHint(key, "helm") : hint;
};
/** Width of the keys in front of the labels of these rows. */
const keyColumn = (ui: CanvasUI, rows: readonly ActionTipRow[]) =>
  Math.max(
    0,
    ...rows.map(({ key }) => (key ? hintWidth(ui, keyHint(key), KEY) + 8 : 0)),
  );

/** The actions of an object, one below the other: beside it, and in the window about it. Both draw
 * them here, so that key, label and refusal read the same. Returns the height. */
export function drawActionRows(
  ui: CanvasUI,
  id: string,
  at: Pick<Rect, "x" | "y" | "w">,
  rows: readonly ActionTipRow[],
  options: {
    /** Height of one row, and the space between two. */
    readonly row: number;
    readonly gap?: number;
    readonly keys?: number;
    /** Heading already naming the object above these rows (e.g. tooltip or inspect title). */
    readonly heading?: string;
    /** An edge around each row, where they stand among other things. */
    readonly outline?: boolean;
    readonly passive?: boolean;
    /** An answer is open: nothing is taken now. */
    readonly pending?: boolean;
    readonly choose: (id: string) => void;
  },
) {
  const { row, gap = 0, keys = keyColumn(ui, rows), outline } = options,
    inner = PAD - 4 + (outline ? 4 : 0);
  let y = at.y;
  for (const entry of rows) {
    const { id: action, key, allowed: may, why } = entry;
    const name = `${id}-${action}`,
      box = { x: at.x, y, w: at.w, h: row },
      allowed = may && !options.pending,
      live = allowed && !options.passive,
      on = interaction(ui, name, !live);
    if (live || outline) plate(ui, box, { ...on, outline });
    const left = at.x + inner,
      end = at.x + at.w - inner;
    if (key)
      drawInputHint(ui, left, y + (row - KEY) / 2, keyHint(key), {
        size: KEY,
        pressed: on.pressed,
        disabled: !allowed,
        color: allowed ? colors.text : undefined,
      });
    const available = end - left - keys;
    const actionW = actionWidth(ui, entry, options.heading, 15, SMALL);
    const reason =
      !may && why
        ? drawText(ui, why, end, y + (row - SMALL) / 2 - 1, {
            size: SMALL,
            color: colors.warning,
            align: "right",
            width: Math.max(available * 0.6, available - actionW - 18),
          }) + 18
        : 0;
    drawActionText(ui, entry, left + keys, y + (row - 15) / 2 - 1, {
      heading: options.heading,
      size: 15,
      quietSize: SMALL,
      color: allowed ? colors.text : alpha(colors.textSecondary, 0.72),
      quietColor: allowed
        ? colors.textSecondary
        : alpha(colors.textMuted, 0.65),
      width: available - reason,
    });
    if (!options.passive)
      press(
        ui,
        name,
        box,
        { label: actionSpoken(entry), description: why, disabled: !allowed },
        () => options.choose(action),
      );
    y += row + gap;
  }
  return Math.max(0, y - at.y - gap);
}

/**
 * The actions of an object, beside it. Everything it offers is there; what is
 * not possible now is grey and says why. Returns the area it covers, or nothing
 * when the object is out of the picture or offers nothing, unless it is `named`.
 */
export function drawActionTip(
  ui: CanvasUI,
  id: string,
  props: ActionTipProps,
): Rect | undefined {
  const rows = shown(props);
  if (!rows.length && !props.named) return undefined;
  const { w, h, row, keys, more } = actionTipSize(ui, props),
    state = local<{ side?: PopupSide }>(ui, id, () => ({})),
    placed =
      props.anchor &&
      placeActionTip(
        props.anchor,
        { w, h },
        props.bounds ?? viewportOf(ui),
        props.avoid,
        state.side,
      ),
    { dock } = props;
  if (!placed && !dock) return undefined;
  state.side = placed?.side;
  const rect = placed?.rect ?? {
      x: Math.round(dock!.x + dock!.w - w),
      y: Math.round(dock!.y + dock!.h - h),
      w,
      h,
    },
    accent = props.accent ?? colors.primary;
  const paint = () => {
    if (!props.open || placed) popupPanel(ui, rect, { placed, tone: accent });
    let y = rect.y + 3;
    if (!props.brief) {
      drawText(ui, props.name, rect.x + PAD, y + 5, {
        name: true,
        size: SMALL,
        color: accent,
        width: rect.w - PAD * 2,
      });
      if (props.note) {
        y += NOTE;
        drawText(ui, props.note, rect.x + PAD, y + 5, {
          size: SMALL,
          color: colors.textSecondary,
          width: rect.w - PAD * 2,
        });
      }
      if (rows.length) rule(ui, rect.x + PAD, y + HEAD - 2, rect.w - PAD * 2);
      y += HEAD;
    }
    const width = rect.w - 8 - (more ? MORE_WIDTH : 0);
    drawActionRows(ui, id, { x: rect.x + 4, y, w: width }, rows, {
      row,
      keys,
      heading: props.brief ? undefined : props.name,
      passive: props.passive,
      choose: props.choose,
    });
    if (more) {
      const others = props.rows.filter((r) => r !== rows[0]);
      drawMenuButton(
        ui,
        `${id}-more-${props.id ?? props.name}`,
        `+${more}`,
        { x: rect.x + width + 8, y, w: MORE_WIDTH - 4, h: row },
        others.map((entry) => ({
          id: entry.id,
          label: actionLabel(entry, props.name),
          spoken: actionSpoken(entry),
          disabled: !entry.allowed,
          disabledReason: !entry.allowed ? entry.why : undefined,
          action: () => props.choose(entry.id),
        })),
        { title: props.name },
      );
    }
  };
  if (props.open && !placed) onPicture(ui, rect, paint);
  else if (props.passive)
    // Drawn without controls, and clicks go through to the scene.
    ui.overlay({
      id,
      capture: false,
      rect,
      dismiss: () => {},
      draw: paint,
    });
  else paint();
  return rect;
}
