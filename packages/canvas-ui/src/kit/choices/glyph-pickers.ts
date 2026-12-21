import type { HudIcon } from "../../hud-icons";
import type { Rect } from "../../layout";
import type { CanvasKey, CanvasUI } from "../../toolkit";
import { control, isPressed, roving, targetHeight } from "./input";
import { filterOptions } from "./options";
import {
  cell,
  type ChoiceIcon,
  type ChoiceTone,
  colors,
  countText,
  fade,
  focusRing,
  hudChoiceIcon,
  iconBox,
  inset,
  line,
  stroke,
  textWidth,
} from "./paint";
import { createPopover } from "./popover";
import { drawPickerField, drawPickerInput, type FieldState } from "./select";

export interface GlyphOption<T extends string = string> {
  readonly value: T;
  readonly label: string;
  readonly icon: ChoiceIcon;
  readonly group?: string;
  readonly keywords?: string;
}
const icon = (value: HudIcon, label: string, group: string, keywords = "") => ({
  value,
  label,
  icon: hudChoiceIcon(value),
  group,
  keywords,
});
/** Every HUD glyph, with the words people look for. */
export const iconCatalogue: readonly GlyphOption<HudIcon>[] = [
  icon("ship", "Ship", "Navigation", "vessel hull"),
  icon("heading", "Heading", "Navigation", "bearing course arrow"),
  icon("flag", "Flag", "Navigation", "marker waypoint faction"),
  icon("dash", "Dash", "Navigation", "boost speed"),
  icon("scan", "Scan", "Navigation", "sensor radar"),
  icon("search", "Search", "Navigation", "find"),
  icon("crosshair", "Crosshair", "Combat", "target aim"),
  icon("guns", "Guns", "Combat", "cannon turret weapon"),
  icon("missile", "Missile", "Combat", "ordnance launcher"),
  icon("shield", "Shield", "Combat", "defence"),
  icon("kinetic", "Kinetic", "Combat", "damage impact"),
  icon("flame", "Fire", "Combat", "heat burn thermal"),
  icon("emp", "EMP", "Combat", "pulse electronic"),
  icon("radiation", "Radiation", "Hazard", "nuclear reactor"),
  icon("corrosion", "Corrosion", "Hazard", "acid"),
  icon("bolt", "Power", "Ship", "energy electricity"),
  icon("oxygen", "Oxygen", "Ship", "air life support"),
  icon("gear", "Settings", "Ship", "machine engineering"),
  icon("repair", "Repair", "Ship", "wrench tool maintenance"),
  icon("cargo", "Cargo", "Ship", "crate storage container"),
  icon("grid", "Grid", "Ship", "deck layout"),
  icon("heart", "Health", "Crew", "life vital"),
  icon("medkit", "Medical", "Crew", "first aid heal"),
  icon("stamina", "Stamina", "Crew", "run sprint"),
];

/** A grid of pictures with one highlighted tile. Only visible rows are painted. */
function createGlyphGrid<T extends string>(ui: CanvasUI, id: string) {
  let active: string | undefined,
    scroll = 0,
    limit = 0,
    reveal = false,
    columns = 1;
  const SIZE = 44,
    HEAD = 24;
  let layout:
    | {
        options: unknown;
        query: string;
        columns: number;
        shown: readonly GlyphOption<T>[];
        at: { x: number; y: number }[];
        heads: { text: string; y: number }[];
        height: number;
      }
    | undefined;
  function place(options: readonly GlyphOption<T>[], query: string, w: number) {
    columns = Math.max(1, Math.floor((w - 8) / SIZE));
    if (
      layout?.options === options &&
      layout.query === query &&
      layout.columns === columns
    )
      return layout;
    const shown = filterOptions(options, query);
    const at: { x: number; y: number }[] = [],
      heads: { text: string; y: number }[] = [];
    let group: string | undefined,
      column = 0,
      y = 0;
    shown.forEach((o, i) => {
      if (o.group !== group) {
        if (i && column) y += SIZE;
        column = 0;
        group = o.group;
        if (group) {
          heads.push({ text: group, y });
          y += HEAD;
        }
      } else if (column === columns) {
        column = 0;
        y += SIZE;
      }
      at.push({ x: column * SIZE, y });
      column++;
    });
    layout = {
      options,
      query,
      columns,
      shown,
      at,
      heads,
      height: shown.length ? y + SIZE : 0,
    };
    if (!shown.some((o) => o.value === active)) active = shown[0]?.value;
    scroll = 0;
    reveal = true;
    return layout;
  }
  return {
    reset(value?: string) {
      active = value;
      layout = undefined;
      reveal = true;
    },
    label: (options: readonly GlyphOption<T>[]) =>
      options.find((o) => o.value === active)?.label ?? "",
    height: (options: readonly GlyphOption<T>[], query: string, w: number) =>
      place(options, query, w).height,
    key(e: CanvasKey, pick: (value: T) => void, typing: boolean) {
      if (!layout?.shown.length) return false;
      const { shown, at } = layout;
      const i = Math.max(
        0,
        shown.findIndex((o) => o.value === active),
      );
      let next = i;
      if (e.key === "Enter" || (e.key === " " && !typing)) {
        if (!e.repeat) pick(shown[i].value);
        return true;
      }
      if (e.key === "ArrowRight" && !typing)
        next = Math.min(shown.length - 1, i + 1);
      else if (e.key === "ArrowLeft" && !typing) next = Math.max(0, i - 1);
      else if (e.key === "Home" && !typing) next = 0;
      else if (e.key === "End" && !typing) next = shown.length - 1;
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        // The nearest tile on the next line, across group headings.
        const down = e.key === "ArrowDown";
        let line: number | undefined;
        for (
          let k = i + (down ? 1 : -1);
          k >= 0 && k < shown.length;
          k += down ? 1 : -1
        ) {
          if (at[k].y === at[i].y) continue;
          line ??= at[k].y;
          if (at[k].y !== line) break;
          if (
            next === i ||
            Math.abs(at[k].x - at[i].x) < Math.abs(at[next].x - at[i].x)
          )
            next = k;
        }
      } else return false;
      active = shown[next].value;
      reveal = true;
      return true;
    },
    draw(
      r: Rect,
      p: {
        label: string;
        options: readonly GlyphOption<T>[];
        query: string;
        selected: (v: T) => boolean;
        pick: (v: T) => void;
        focusId?: string;
      },
    ) {
      const { shown, at, heads, height } = place(p.options, p.query, r.w);
      limit = Math.max(0, height - r.h);
      const index = shown.findIndex((o) => o.value === active);
      if (reveal && index >= 0)
        scroll = Math.max(
          at[index].y + SIZE - r.h,
          Math.min(at[index].y - HEAD, scroll),
        );
      reveal = false;
      scroll = Math.max(0, Math.min(limit, scroll));
      control(ui, id, r, {
        skipTab: !!p.focusId,
        a11y: {
          role: "region",
          label: p.label,
          valueText: shown[index]?.label,
        },
        hint: "Arrow keys move. Enter chooses",
        key: (e) => this.key(e, p.pick, false),
        wheel: (dy) => {
          scroll = Math.max(0, Math.min(limit, scroll + dy));
          return true;
        },
      });
      if (!shown.length)
        line(
          ui,
          `No matches for “${p.query}”`,
          { x: r.x + 8, y: r.y, w: r.w - 16, h: 40 },
          { size: 14, color: colors.textSecondary },
        );
      ui.scrollRegion(r, () => {
        for (const head of heads) {
          const y = r.y + head.y - scroll;
          if (y > r.y - HEAD && y < r.y + r.h)
            line(
              ui,
              head.text.toUpperCase(),
              { x: r.x + 6, y: y + 4, w: r.w - 12, h: HEAD - 4 },
              { size: 12, color: colors.primary },
            );
        }
        shown.forEach((o, i) => {
          const y = r.y + at[i].y - scroll;
          if (y <= r.y - SIZE || y >= r.y + r.h) return;
          const box = { x: r.x + 2 + at[i].x, y: y + 2, w: 40, h: 40 };
          const tileId = `${id}-${o.value}`;
          const on = p.selected(o.value);
          cell(ui, box, {
            selected: on,
            hovered: ui.hover === tileId,
            active: o.value === active && ui.inputModality !== "pointer",
            pressed: isPressed(ui, tileId),
          });
          o.icon(
            ui,
            iconBox(box, 24),
            on || ui.hover === tileId ? colors.text : colors.primary,
          );
          control(ui, tileId, box, {
            skipTab: true,
            action: () => {
              active = o.value;
              ui.focus = p.focusId ?? id;
              p.pick(o.value);
            },
            a11y: { role: "option", label: o.label, selected: on },
          });
        });
      });
      if (limit) {
        const h = Math.max(20, (r.h * r.h) / height);
        ui.ctx.fillStyle = colors.border;
        ui.ctx.fillRect(
          r.x + r.w - 3,
          r.y + (scroll / limit) * (r.h - h),
          3,
          h,
        );
      }
      return ui.hover.startsWith(id + "-")
        ? shown.find((o) => `${id}-${o.value}` === ui.hover)?.label
        : shown[index]?.label;
    },
  };
}

export interface IconPickerProps<T extends string = string> extends FieldState {
  /** Keep this array between paints. */
  readonly options: readonly GlyphOption<T>[];
  readonly value: T | null;
  readonly change: (value: T | null) => void;
  readonly clearable?: boolean;
}
/** Choose a picture from a searchable grid, for channels, markers and saved groups. */
export function createIconPicker<T extends string = string>(
  ui: CanvasUI,
  id: string,
) {
  const pop = createPopover(ui, id);
  const grid = createGlyphGrid<T>(ui, id + "-grid");
  let query = "";
  return {
    isOpen: pop.isOpen,
    draw(r: Rect, p: IconPickerProps<T>) {
      const open = pop.isOpen() && !p.disabled;
      const chosen = p.options.find((o) => o.value === p.value);
      drawPickerField(ui, id, r, {
        ...p,
        open,
        show: () => {
          query = "";
          grid.reset(p.value ?? undefined);
          pop.show();
        },
        text: chosen?.label,
        icon: chosen?.icon,
        clear: p.clearable && chosen ? () => p.change(null) : undefined,
      });
      if (!open) return;
      const w = Math.min(ui.width - 16, Math.max(r.w, 288));
      const top = targetHeight(ui, 34) + 6;
      const pick = (value: T) => {
        pop.hide();
        if (value !== p.value) p.change(value);
      };
      pop.draw(
        r,
        {
          w,
          h: Math.min(
            372,
            Math.max(80, grid.height(p.options, query, w - 16)) + top + 40,
          ),
        },
        {
          initialFocus: id + "-search",
          draw: (box) => {
            const body = inset(box, 8);
            drawPickerInput(
              ui,
              id + "-search",
              { ...body, h: top - 6 },
              {
                label: "Search " + p.label,
                value: query,
                placeholder: "Search",
                change: (text) => {
                  query = text;
                  ui.invalidate();
                },
                key: (e) => {
                  // Down enters the grid, where the side arrows move too.
                  if (e.key === "ArrowDown") ui.focus = id + "-grid";
                  return (
                    e.key === "ArrowDown" ||
                    (e.key === "Enter" && grid.key(e, pick, true))
                  );
                },
                valueText: grid.label(p.options),
              },
            );
            const name = grid.draw(
              { ...body, y: body.y + top, h: body.h - top - 24 },
              {
                label: p.label,
                options: p.options,
                query,
                selected: (v) => v === p.value,
                pick,
              },
            );
            line(
              ui,
              name ?? "",
              { x: body.x + 4, y: body.y + body.h - 18, w: body.w - 8, h: 18 },
              { size: 13, color: colors.textSecondary },
            );
          },
        },
      );
    },
  };
}

function face(mouth: "smile" | "open" | "sad"): ChoiceIcon {
  return (ui, r, color) => {
    const c = ui.ctx;
    const s = Math.min(r.w, r.h) / 16,
      x = r.x + r.w / 2,
      y = r.y + r.h / 2;
    c.strokeStyle = c.fillStyle = color;
    c.lineWidth = 1.5;
    c.beginPath();
    c.arc(x, y, 6.6 * s, 0, Math.PI * 2);
    c.stroke();
    c.beginPath();
    c.arc(x - 2.4 * s, y - 1.7 * s, 1 * s, 0, Math.PI * 2);
    c.arc(x + 2.4 * s, y - 1.7 * s, 1 * s, 0, Math.PI * 2);
    c.fill();
    c.beginPath();
    if (mouth === "smile") {
      c.arc(x, y + 0.7 * s, 3.4 * s, 0, Math.PI);
      c.closePath();
      c.fill();
    } else if (mouth === "open") {
      c.arc(x, y + 2.9 * s, 1.6 * s, 0, Math.PI * 2);
      c.stroke();
    } else {
      c.arc(x, y + 5 * s, 3 * s, Math.PI * 1.2, Math.PI * 1.8);
      c.stroke();
    }
  };
}
const drawn =
  (
    points: readonly (readonly number[])[],
    o: Parameters<typeof stroke>[4] = {},
  ): ChoiceIcon =>
  (ui, r, color) =>
    stroke(ui, r, color, points, { width: 1.8, ...o });
/** A small set for crew chat and mission notes, drawn here so no emoji font is needed. */
export const reactionCatalogue: readonly GlyphOption[] = [
  {
    value: "confirm",
    label: "Confirmed",
    keywords: "yes ok done",
    icon: drawn([
      [2.5, 8.5],
      [6.5, 12.5],
      [13.5, 4],
    ]),
  },
  {
    value: "thanks",
    label: "Thanks",
    keywords: "heart love",
    icon: hudChoiceIcon("heart"),
  },
  {
    value: "salute",
    label: "Salute",
    keywords: "respect rank",
    icon: drawn(
      [
        [2, 6],
        [8, 11],
        [14, 6],
        [14, 9],
        [8, 14],
        [2, 9],
      ],
      { fill: true },
    ),
  },
  { value: "laugh", label: "Laugh", keywords: "funny", icon: face("smile") },
  {
    value: "surprised",
    label: "Surprised",
    keywords: "wow",
    icon: face("open"),
  },
  { value: "sad", label: "Sad", keywords: "loss sorry", icon: face("sad") },
  {
    value: "alert",
    label: "Danger",
    keywords: "warning hazard",
    icon: hudChoiceIcon("radiation"),
  },
  {
    value: "attack",
    label: "Attack",
    keywords: "target focus",
    icon: hudChoiceIcon("crosshair"),
  },
  {
    value: "repair",
    label: "Needs repair",
    keywords: "damage fix",
    icon: hudChoiceIcon("repair"),
  },
  {
    value: "celebrate",
    label: "Celebrate",
    keywords: "win star",
    icon: (ui, r, color) => star(ui, r, color, 1),
  },
];

export interface Reaction<T extends string = string> {
  readonly value: T;
  readonly count: number;
  /** The player is one of them. */
  readonly mine?: boolean;
}
/** Reactions with counts. Pressing one adds or withdraws the player's own. The add
 * button comes first, so new reactions never move it. */
export function createReactionBar<T extends string = string>(
  ui: CanvasUI,
  id: string,
) {
  const pop = createPopover(ui, id);
  const grid = createGlyphGrid<T>(ui, id + "-grid");
  return {
    isOpen: pop.isOpen,
    draw(
      r: Rect,
      p: {
        readonly label: string;
        readonly options: readonly GlyphOption<T>[];
        readonly reactions: readonly Reaction<T>[];
        readonly toggle?: (value: T) => void;
      },
    ) {
      const h = targetHeight(ui, 28);
      const open = pop.isOpen() && !!p.toggle;
      let x = r.x,
        y = r.y;
      if (p.toggle) {
        const box = { x, y, w: 36, h };
        ui.button(
          id + "-add",
          "+",
          box,
          () => {
            grid.reset();
            pop.show();
          },
          {
            variant: "ghost",
            selected: open,
            a11y: { role: "button", label: "Add a reaction", expanded: open },
          },
        );
        x += 42;
        if (open) {
          const w = Math.min(ui.width - 16, 5 * 44 + 24);
          const pick = (value: T) => {
            pop.hide();
            p.toggle!(value);
          };
          pop.draw(
            box,
            { w, h: grid.height(p.options, "", w - 16) + 40 },
            {
              initialFocus: id + "-grid",
              draw: (area) => {
                const body = inset(area, 8);
                const name = grid.draw(
                  { ...body, h: body.h - 22 },
                  {
                    label: p.label,
                    options: p.options,
                    query: "",
                    selected: (v) =>
                      !!p.reactions.find((q) => q.value === v)?.mine,
                    pick,
                  },
                );
                line(
                  ui,
                  name ?? "",
                  {
                    x: body.x + 4,
                    y: body.y + body.h - 18,
                    w: body.w - 8,
                    h: 18,
                  },
                  { size: 13, color: colors.textSecondary },
                );
              },
            },
          );
        }
      }
      const boxes = p.reactions.map((q) => {
        const w = 44 + textWidth(ui, countText(q.count), 14);
        if (x > r.x && x + w > r.x + r.w) {
          x = r.x;
          y += h + 6;
        }
        const box = { x, y, w, h };
        x += w + 6;
        return { id: `${id}-${q.value}`, rect: box, disabled: !p.toggle };
      });
      const nav = roving(ui, boxes, undefined, {
        hint: "Arrow keys move. Enter adds or withdraws",
      });
      p.reactions.forEach((q, i) => {
        const o = p.options.find((k) => k.value === q.value);
        const { id: chipId, rect } = boxes[i];
        cell(ui, rect, {
          outline: true,
          selected: q.mine,
          hovered: !!p.toggle && ui.hover === chipId,
          pressed: isPressed(ui, chipId),
          cut: 6,
        });
        o?.icon(
          ui,
          { x: rect.x + 9, y: rect.y + (h - 17) / 2, w: 17, h: 17 },
          q.mine ? colors.primary : colors.textSecondary,
        );
        line(
          ui,
          countText(q.count),
          { x: rect.x + 33, y: rect.y, w: rect.w - 40, h },
          { size: 14, color: q.mine ? colors.text : colors.textSecondary },
        );
        focusRing(ui, chipId, rect);
        if (p.toggle)
          control(ui, chipId, rect, {
            grid: nav,
            action: () => p.toggle!(q.value),
            a11y: {
              role: "toggle",
              label: `${o?.label ?? q.value}, ${q.count}`,
              checked: !!q.mine,
            },
          });
      });
      return y + h - r.y;
    },
  };
}

const STAR = Array.from({ length: 10 }, (_, i) => {
  const a = -Math.PI / 2 + (i * Math.PI) / 5,
    d = i % 2 ? 3.1 : 7.2;
  return [8 + Math.cos(a) * d, 8.4 + Math.sin(a) * d];
});
function star(ui: CanvasUI, r: Rect, color: string, fill: number) {
  const c = ui.ctx;
  stroke(ui, r, fill > 0 ? color : colors.border, STAR, {
    width: 1.2,
    close: true,
  });
  if (fill <= 0) return;
  c.save();
  c.beginPath();
  c.rect(r.x, r.y, r.w * fill, r.h);
  c.clip();
  stroke(ui, r, color, STAR, { fill: true });
  c.restore();
}
export interface RatingProps {
  readonly label: string;
  readonly value: number | null;
  readonly change?: (value: number | null) => void;
  readonly max?: number;
  readonly step?: 1 | 0.5;
  /** Choosing the current rating again removes it. */
  readonly clearable?: boolean;
  readonly disabled?: boolean;
  readonly tone?: ChoiceTone;
  /** Text after the icons, for example "128 reviews". */
  readonly detail?: string;
}
/** A score out of a few stars. Without `change` it shows an exact value. */
export function drawRating(ui: CanvasUI, id: string, r: Rect, p: RatingProps) {
  const max = p.max ?? 5,
    step = p.step ?? 1;
  const size = Math.min(
    targetHeight(ui, 30),
    (r.w - (p.detail ? 70 : 0)) / max,
    r.h,
  );
  const tone = p.disabled ? colors.textMuted : colors[p.tone ?? "warning"];
  const box = { x: r.x, y: r.y, w: size * max, h: Math.max(size, r.h) };
  const editable = !!p.change && !p.disabled;
  const at = (x: number) =>
    Math.max(step, Math.min(max, Math.ceil((x - box.x) / size / step) * step));
  // Preview by colour only, so nothing moves under the pointer.
  const preview =
    editable && ui.hover === id && ui.pointerType === "mouse"
      ? at(ui.pointerPosition().x)
      : undefined;
  const shown = preview ?? p.value ?? 0;
  for (let i = 0; i < max; i++)
    star(
      ui,
      iconBox({ x: box.x + i * size, y: box.y, w: size, h: box.h }, size - 6),
      preview === undefined ? tone : fade(tone, 0.85),
      Math.max(0, Math.min(1, shown - i)),
    );
  if (p.detail)
    line(
      ui,
      p.detail,
      { x: box.x + box.w + 8, y: box.y, w: r.w - box.w - 8, h: box.h },
      { size: 14, color: colors.textSecondary },
    );
  if (!p.change) return;
  focusRing(ui, id, { ...box, x: box.x - 3, w: box.w + 6 }, 0);
  const set = (v: number | null) =>
    p.change!(p.clearable && v === p.value ? null : v);
  control(ui, id, box, {
    disabled: p.disabled,
    a11y: {
      role: "slider",
      label: p.label,
      valueText: p.value === null ? "not rated" : `${p.value} of ${max}`,
    },
    hint: "Left and Right change the rating",
    action: () => {
      // Enter on the keyboard also runs the action; only a pointer has a place.
      if (ui.inputModality === "pointer") set(at(ui.pointerPosition().x));
    },
    key: (e) => {
      const now = p.value ?? 0;
      const next =
        e.key === "ArrowRight" || e.key === "ArrowUp"
          ? Math.min(max, now + step)
          : e.key === "ArrowLeft" || e.key === "ArrowDown"
            ? Math.max(step, now - step)
            : e.key === "Home"
              ? step
              : e.key === "End"
                ? max
                : /^[1-9]$/.test(e.key) && Number(e.key) <= max
                  ? Number(e.key)
                  : undefined;
      if (next !== undefined) {
        if (next !== p.value) p.change!(next);
        return true;
      }
      if (p.clearable && (e.key === "Delete" || e.key === "Backspace")) {
        p.change!(null);
        return true;
      }
      return false;
    },
  });
}
