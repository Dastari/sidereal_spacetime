import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import {
  alpha,
  clamp,
  colors,
  drawIcon,
  drawShortcut,
  interaction,
  type KitIcon,
  narrow,
  overline,
  plate,
  press,
  rowHeight,
  rule,
  scrollState,
  scrollView,
  shortcutKeys,
  shortcutWidth,
  textCentre,
  textWidth,
} from "./parts";
import { createDialog } from "./dialog";
import { popupPanel } from "./place";

export interface PaletteCommand {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly group?: string;
  readonly keywords?: string;
  readonly icon?: KitIcon;
  readonly shortcut?: string;
  readonly disabledReason?: string;
  /** Already found by a search elsewhere, so show it whatever was typed. */
  readonly matched?: boolean;
  readonly run: () => void;
}

/** Match letters in order. Word starts and unbroken runs score higher. Returns
 * undefined when the query does not fit. */
export function fuzzyMatch(query: string, text: string) {
  const q = query.toLowerCase().replace(/\s+/g, "");
  if (!q) return { score: 0, at: [] as number[] };
  const t = text.toLowerCase();
  let best: { score: number; at: number[] } | undefined;
  // A match may start at any copy of the first letter; the best start wins.
  for (
    let start = t.indexOf(q[0]);
    start >= 0;
    start = t.indexOf(q[0], start + 1)
  ) {
    const at = [start];
    let score = 0;
    for (let i = 0, from = start; i < q.length; i++) {
      let next = i ? t.indexOf(q[i], from) : start;
      if (next < 0) {
        at.length = 0;
        break;
      }
      // Prefer the start of the next word over a stray letter inside this one.
      if (i && next !== from) {
        const word = t.indexOf(" " + q[i], from - 1);
        if (word >= 0) next = word + 1;
      }
      const boundary = next === 0 || /[\s\-/.:]/.test(t[next - 1]);
      score += next === from && i ? 6 : boundary ? 8 : 1;
      if (i) {
        at.push(next);
        score -= Math.min(4, next - from) * 0.4;
      }
      from = next + 1;
    }
    if (at.length === q.length) {
      score -= start * 0.15 + t.length * 0.02;
      if (!best || score > best.score) best = { score, at };
    }
  }
  return best;
}

type Row =
  | { group: string }
  | { command: PaletteCommand; at: readonly number[]; recent: boolean };

/** Commands for a query, best group first. Recent ones lead an empty query. */
export function paletteRows(
  commands: readonly PaletteCommand[],
  query: string,
  recent: readonly string[],
): Row[] {
  const rows: Row[] = [];
  if (!query.trim()) {
    const known = recent.flatMap(
      (id) => commands.find((c) => c.id === id) ?? [],
    );
    if (known.length) {
      rows.push({ group: "Recent" });
      for (const command of known) rows.push({ command, at: [], recent: true });
    }
  }
  const groups = new Map<
    string,
    {
      best: number;
      items: { command: PaletteCommand; at: number[]; score: number }[];
    }
  >();
  for (const command of commands) {
    const label = fuzzyMatch(query, command.label);
    const other =
      label ??
      fuzzyMatch(
        query,
        `${command.group ?? ""} ${command.detail ?? ""} ${command.keywords ?? ""}`,
      );
    if (!other && !command.matched) continue;
    // A hit in the name beats the same hit in the small print.
    const score = (other?.score ?? 0) - (label ? 0 : 12);
    const name = command.group ?? "Commands";
    let g = groups.get(name);
    if (!g) groups.set(name, (g = { best: -Infinity, items: [] }));
    g.items.push({ command, at: label?.at ?? [], score });
    g.best = Math.max(g.best, score);
  }
  const ordered = [...groups];
  if (query.trim()) {
    ordered.sort((a, b) => b[1].best - a[1].best);
    for (const [, g] of ordered) g.items.sort((a, b) => b.score - a.score);
  }
  for (const [group, g] of ordered) {
    rows.push({ group });
    for (const { command, at } of g.items)
      rows.push({ command, at, recent: false });
  }
  return rows;
}

export interface PaletteProps {
  readonly commands: readonly PaletteCommand[];
  readonly placeholder?: string;
  /** Results from elsewhere are still arriving. */
  readonly loading?: boolean;
  readonly onQuery?: (query: string) => void;
}
/** Find and run any command by typing part of its name. */
export function createCommandPalette(
  ui: CanvasUI,
  id: string,
  options: {
    /** Where recently used command ids are kept between sessions. */
    recent?: {
      load: () => readonly string[];
      save: (ids: readonly string[]) => void;
    };
  } = {},
) {
  let open = false,
    query = "",
    active = 0;
  let recent = [...(options.recent?.load() ?? [])];
  const scroll = scrollState();
  let cache: { key: unknown[]; rows: Row[] } | undefined;
  const close = () => {
    open = false;
    ui.invalidate();
  };
  return {
    isOpen: () => open,
    get query() {
      return query;
    },
    open() {
      open = true;
      query = "";
      active = scroll.offset = 0;
      ui.invalidate();
    },
    close,
    draw(p: PaletteProps) {
      if (!open) return;
      if (
        !cache ||
        cache.key[0] !== p.commands ||
        cache.key[1] !== query ||
        cache.key[2] !== recent
      )
        cache = {
          key: [p.commands, query, recent],
          rows: paletteRows(p.commands, query, recent),
        };
      const rows = cache.rows;
      const picks = rows.flatMap((r, i) => ("command" in r ? [i] : []));
      active = clamp(active, 0, Math.max(0, picks.length - 1));
      const phone = narrow(ui);
      const rowH = rowHeight(ui, 38),
        groupH = 28,
        head = 58;
      const w = Math.min(620, ui.width - (phone ? 12 : 40));
      const offsets: number[] = [];
      let total = 0;
      for (const row of rows) {
        offsets.push(total);
        total += "command" in row ? rowH : groupH;
      }
      const listH = clamp(
        rows.length ? total : 76,
        76,
        Math.min(400, ui.height - head - (phone ? 70 : 130)),
      );
      const r = {
        x: Math.round((ui.width - w) / 2),
        y: phone ? 8 : Math.round(Math.min(110, ui.height * 0.12)),
        w,
        // The first results decide the size; later ones scroll inside it.
        h: head + listH + 46,
      };
      const run = (command: PaletteCommand) => {
        if (command.disabledReason) return;
        recent = [command.id, ...recent.filter((x) => x !== command.id)].slice(
          0,
          5,
        );
        options.recent?.save(recent);
        close();
        command.run();
      };
      const reveal = () => {
        const i = picks[active];
        if (i === undefined) return;
        const top = active === 0 ? 0 : offsets[i];
        scroll.offset = clamp(scroll.offset, offsets[i] + rowH - listH, top);
      };
      const move = (to: number) => {
        active = picks.length ? (to + picks.length) % picks.length : 0;
        reveal();
      };
      ui.overlay({
        id,
        rect: r,
        backdrop: true,
        motion: { from: "top", distance: 12 },
        initialFocus: `${id}-query`,
        dismiss: close,
        key: (e) => {
          const page = Math.max(1, Math.floor(listH / rowH) - 1);
          if (e.key === "ArrowDown") move(active + 1);
          else if (e.key === "ArrowUp") move(active - 1);
          else if (e.key === "PageDown")
            move(Math.min(picks.length - 1, active + page));
          else if (e.key === "PageUp") move(Math.max(0, active - page));
          else if (e.key === "Enter") {
            const row = rows[picks[active]];
            if (row && "command" in row && !e.repeat) run(row.command);
          } else return false;
          return true;
        },
        draw: () => {
          popupPanel(ui, r);
          const field = { x: r.x + 12, y: r.y + 10, w: r.w - 24, h: 38 };
          ui.input(
            `${id}-query`,
            p.placeholder ?? "Find a command",
            query,
            { ...field, x: field.x + 34, w: field.w - 34 },
            (v) => {
              query = v;
              active = scroll.offset = 0;
              p.onQuery?.(v);
            },
            80,
          );
          drawIcon(
            ui,
            { x: field.x + 6, y: field.y + 9, w: 20, h: 20 },
            "search",
            colors.primary,
          );
          if (!query)
            ui.text(
              p.placeholder ?? "Find a command",
              field.x + 54,
              field.y + 11,
              15,
              colors.textMuted,
              field.w - 70,
            );
          rule(ui, r.x + 1, r.y + head - 1, r.w - 2);
          const list = { x: r.x + 8, y: r.y + head, w: r.w - 16, h: listH };
          if (!rows.length)
            textCentre(
              ui,
              p.loading ? "Searching…" : `No command matches “${query}”`,
              r.x + r.w / 2,
              list.y + 28,
              15,
              colors.textSecondary,
              r.w - 40,
            );
          scrollView(ui, id, list, scroll, (content) => {
            rows.forEach((row, i) => {
              const y = content.y + offsets[i];
              // Only the visible part of a long command list is drawn.
              if (y > list.y + list.h || y + rowH < list.y) return;
              if ("group" in row)
                return overline(
                  ui,
                  row.group,
                  content.x + 10,
                  y + 10,
                  content.w - 20,
                  colors.textMuted,
                  11,
                );
              paintRow(
                ui,
                `${id}-${row.recent ? "recent-" : ""}${row.command.id}`,
                { x: content.x, y, w: content.w, h: rowH },
                row,
                picks[active] === i,
                () => run(row.command),
                () => {
                  if (picks[active] !== i) active = picks.indexOf(i);
                },
              );
            });
            return total;
          });
          const y = r.y + r.h - 24;
          rule(ui, r.x + 1, r.y + r.h - 44, r.w - 2);
          if (phone || ui.pointerType === "touch")
            ui.text(
              `${picks.length} commands`,
              r.x + 16,
              y - 6,
              13,
              colors.textMuted,
            );
          else {
            let x = r.x + 16;
            for (const [keys, label] of [
              ["ArrowUp+ArrowDown", "Choose"],
              ["Enter", "Run"],
              ["Escape", "Close"],
            ]) {
              const kw = shortcutWidth(ui, keys, 11);
              drawShortcut(ui, keys, x + kw, y + 1, 11);
              ui.text(label, x + kw + 7, y - 6, 13, colors.textMuted);
              x += kw + textWidth(ui, label, 13) + 26;
            }
          }
        },
      });
    },
  };
}

function paintRow(
  ui: CanvasUI,
  id: string,
  r: Rect,
  row: { command: PaletteCommand; at: readonly number[] },
  active: boolean,
  run: () => void,
  hover: () => void,
) {
  const { command } = row;
  const off = !!command.disabledReason;
  const s = interaction(ui, id, off);
  // The pointer moves the same highlight the arrow keys move, but only when it
  // moves: scrolling under a still pointer must not steal the choice.
  const p = ui.pointerPosition();
  if (s.hovered && (p.x !== lastPointer.x || p.y !== lastPointer.y)) {
    lastPointer = { x: p.x, y: p.y };
    hover();
  }
  plate(ui, { ...r, y: r.y + 1, h: r.h - 2 }, { ...s, selected: active });
  const tone = off
    ? alpha(colors.textMuted, 0.75)
    : active
      ? colors.primary
      : colors.textSecondary;
  if (command.icon)
    drawIcon(
      ui,
      { x: r.x + 11, y: r.y + r.h / 2 - 9, w: 18, h: 18 },
      command.icon,
      tone,
    );
  const x = r.x + 40;
  const end = command.shortcut
    ? drawShortcut(ui, command.shortcut, r.x + r.w - 10, r.y + r.h / 2, 11) + 12
    : 0;
  const w = r.x + r.w - x - end - 10;
  const y = r.y + r.h / 2 - 8;
  const label = Math.min(w, textWidth(ui, command.label, 15));
  if (row.at.length && label < w)
    // Show why the row matched.
    for (const i of row.at) {
      const from = textWidth(ui, command.label.slice(0, i), 15);
      ui.ctx.fillStyle = alpha(colors.primary, 0.75);
      ui.ctx.fillRect(
        x + from,
        y + 17,
        textWidth(ui, command.label[i], 15),
        1.5,
      );
    }
  ui.text(command.label, x, y, 15, off ? tone : colors.text, w);
  const note = command.disabledReason ?? command.detail;
  if (note && w - label > 60)
    ui.text(
      note,
      x + label + 12,
      y + 2,
      13,
      off ? colors.warning : colors.textMuted,
      w - label - 12,
    );
  press(
    ui,
    id,
    r,
    {
      role: "option",
      label: command.label,
      description: note,
      disabled: off,
      selected: active,
    },
    run,
    { skipTab: true },
  );
}
let lastPointer = { x: -1, y: -1 };

export interface ShortcutGroup {
  readonly title: string;
  readonly items: readonly {
    /** Alternatives such as ["w", "arrowup"], or one chord such as "mod+k". */
    readonly keys: string | readonly string[];
    readonly label: string;
    readonly when?: string;
  }[];
}
/** Every keyboard shortcut, grouped and searchable. */
export function createShortcutOverview(ui: CanvasUI, id: string) {
  const dialog = createDialog(ui, id);
  let query = "";
  return {
    isOpen: dialog.isOpen,
    close: dialog.close,
    open() {
      query = "";
      dialog.open();
    },
    draw(groups: readonly ShortcutGroup[]) {
      if (!dialog.isOpen()) return;
      const q = query.trim().toLowerCase();
      const found = groups
        .map((g) => ({
          ...g,
          items: g.items.filter((item) =>
            [
              item.label,
              ...[item.keys].flat(),
              ...[item.keys].flat().flatMap(shortcutKeys),
            ]
              .join(" ")
              .toLowerCase()
              .includes(q),
          ),
        }))
        .filter((g) => g.items.length);
      dialog.draw({
        title: "Keyboard shortcuts",
        icon: "info",
        size: "lg",
        height: 560,
        initialFocus: `${id}-find`,
        draw: (r) => {
          const field = {
            x: r.x,
            y: r.y,
            w: Math.min(320, r.w),
            h: rowHeight(ui, 34),
          };
          ui.input(`${id}-find`, "Find a shortcut", query, field, (v) => {
            query = v;
          });
          if (!query)
            ui.text(
              "Find a shortcut",
              field.x + 14,
              field.y + field.h / 2 - 7,
              14,
              colors.textMuted,
              field.w - 30,
            );
          const top = r.y + field.h + 18;
          if (!found.length) {
            ui.text(
              `No shortcut matches “${query}”`,
              r.x,
              top,
              15,
              colors.textSecondary,
              r.w,
            );
            return field.h + 50;
          }
          const columns = r.w >= 600 ? 2 : 1;
          const w = (r.w - (columns - 1) * 30) / columns;
          const y = Array.from({ length: columns }, () => top);
          for (const g of found) {
            const column = y.indexOf(Math.min(...y));
            const x = r.x + column * (w + 30);
            overline(ui, g.title, x, y[column], w);
            y[column] += 24;
            for (const item of g.items) {
              const cy = y[column] + 13;
              let right = x + w;
              const all = [item.keys].flat();
              [...all].reverse().forEach((keys, i) => {
                right -= drawShortcut(ui, keys, right, cy, 12, colors.text) + 6;
                if (i < all.length - 1) {
                  textCentre(ui, "or", right - 8, cy - 6, 12, colors.textMuted);
                  right -= 22;
                }
              });
              const label = Math.min(
                right - x - 8,
                textWidth(ui, item.label, 15),
              );
              ui.text(item.label, x, cy - 8, 15, colors.text, right - x - 8);
              if (item.when && right - x - label > 60)
                ui.text(
                  item.when,
                  x + label + 10,
                  cy - 6,
                  12,
                  colors.textMuted,
                  right - x - label - 18,
                );
              y[column] += 28;
              rule(ui, x, y[column] - 2, w);
            }
            y[column] += 16;
          }
          return Math.max(...y) - r.y;
        },
      });
    },
  };
}
