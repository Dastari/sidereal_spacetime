import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { targetHeight } from "./input";
import {
  type ChoiceOption,
  createOptionList,
  filterOptions,
  type ListRow,
  type OptionListProps,
} from "./options";
import { colors, inset, line } from "./paint";
import { createPopover } from "./popover";
import {
  drawFoldedChips,
  drawPickerField,
  drawPickerInput,
  type FieldState,
} from "./select";

export interface ChoiceNode<T extends string = string> extends ChoiceOption<T> {
  readonly children?: readonly ChoiceNode<T>[];
}
/** The values of the choices under a node: itself when it has no children. */
export function leavesOf<T extends string>(node: ChoiceNode<T>): T[] {
  if (!node.children) return node.disabled ? [] : [node.value];
  return node.children.flatMap(leavesOf);
}
/** Nodes from the root to `value`, or undefined when it is not in the tree. */
export function pathTo<T extends string>(
  nodes: readonly ChoiceNode<T>[],
  value: T | null | undefined,
): ChoiceNode<T>[] | undefined {
  if (value === null || value === undefined) return;
  for (const node of nodes) {
    if (node.value === value) return [node];
    const rest = node.children && pathTo(node.children, value);
    if (rest) return [node, ...rest];
  }
}
/** Rows for the open branches. A search opens the branches that lead to a match. */
export function flattenTree<T extends string>(
  nodes: readonly ChoiceNode<T>[],
  open: ReadonlySet<string>,
  query = "",
  chosen?: ReadonlySet<string>,
): ListRow<T>[] {
  const rows: ListRow<T>[] = [];
  const marks = (node: ChoiceNode<T>): boolean | "mixed" | undefined => {
    if (!chosen) return undefined;
    const leaves = leavesOf(node);
    const on = leaves.filter((v) => chosen.has(v)).length;
    return on === 0 ? false : on === leaves.length || "mixed";
  };
  const visit = (node: ChoiceNode<T>, depth: number, parentHit: boolean) => {
    const hit =
      parentHit ||
      filterOptions([{ ...node, group: undefined }], query).length > 0;
    const at = rows.length;
    rows.push({
      ...node,
      depth,
      expanded: node.children && (!!query.trim() || open.has(node.value)),
      mark: marks(node),
    });
    if (node.children && (query.trim() || open.has(node.value)))
      for (const child of node.children) visit(child, depth + 1, hit);
    // Drop a branch in which nothing matched.
    if (query.trim() && !hit && rows.length === at + 1) rows.pop();
  };
  for (const node of nodes) visit(node, 0, false);
  return rows;
}

export type TreeSelectProps<T extends string = string> = FieldState & {
  /** Keep this array between paints. */
  readonly nodes: readonly ChoiceNode<T>[];
  /** Branches shown open the first time. */
  readonly expanded?: readonly T[];
} & (
    | {
        readonly multiple?: false;
        readonly value: T | null;
        readonly change: (value: T) => void;
      }
    | {
        /** Tick any number of leaves. A branch ticks everything under it. */
        readonly multiple: true;
        readonly value: readonly T[];
        readonly change: (value: T[]) => void;
      }
  );
/** Choose from nested groups, such as decks, compartments and fittings. */
export function createTreeSelect<T extends string = string>(
  ui: CanvasUI,
  id: string,
) {
  const pop = createPopover(ui, id);
  const list = createOptionList<T>(ui, id + "-list");
  const inputId = id + "-search";
  let query = "",
    open: Set<string> | undefined;
  let cache:
    | {
        nodes: unknown;
        query: string;
        open: unknown;
        value: unknown;
        rows: ListRow<T>[];
      }
    | undefined;
  return {
    isOpen: pop.isOpen,
    draw(r: Rect, p: TreeSelectProps<T>) {
      open ??= new Set(p.expanded);
      const chosen = p.multiple ? new Set<string>(p.value) : undefined;
      if (
        !cache ||
        cache.nodes !== p.nodes ||
        cache.query !== query ||
        cache.open !== open ||
        cache.value !== p.value
      )
        cache = {
          nodes: p.nodes,
          query,
          open,
          value: p.value,
          rows: flattenTree(p.nodes, open, query, chosen),
        };
      const path = p.multiple ? undefined : pathTo(p.nodes, p.value);
      const show = () => {
        query = "";
        if (path)
          open = new Set([
            ...(open ?? []),
            ...path.slice(0, -1).map((n) => n.value),
          ]);
        list.reset(p.multiple ? undefined : (p.value ?? undefined));
        pop.show();
      };
      const props: OptionListProps<T> = {
        label: p.label,
        options: cache.rows,
        unfiltered: true,
        checks: p.multiple,
        empty: `No matches for “${query}”`,
        selected: (v) => (p.multiple ? p.value.includes(v) : v === p.value),
        expand: (o, on) => {
          const next = new Set(open);
          if (on) next.add(o.value);
          else next.delete(o.value);
          open = next;
          ui.invalidate();
        },
        pick: (o) => {
          const node = pathTo(p.nodes, o.value)?.at(-1);
          if (!node) return;
          if (p.multiple) {
            const leaves = leavesOf(node);
            const rest = p.value.filter((v) => !leaves.includes(v));
            p.change(
              leaves.every((v) => p.value.includes(v))
                ? rest
                : [...rest, ...leaves],
            );
          } else if (node.children) props.expand!(o, !o.expanded);
          else {
            pop.hide();
            if (o.value !== p.value) p.change(o.value);
          }
        },
      };
      const picked = p.multiple
        ? p.value.map((v) => pathTo(p.nodes, v)?.at(-1)?.label ?? v)
        : [];
      const isOpen = pop.isOpen() && !p.disabled;
      drawPickerField(ui, id, r, {
        ...p,
        open: isOpen,
        show,
        text: p.multiple
          ? picked.join(", ") || undefined
          : path?.map((n) => n.label).join("  ›  "),
        icon: path?.at(-1)?.icon,
        content: picked.length
          ? (box) =>
              drawFoldedChips(
                ui,
                box,
                picked.map((label) => ({ label })),
                p.disabled,
              )
          : undefined,
      });
      if (!isOpen) return;
      const top = targetHeight(ui, 34) + 6;
      const h = Math.min(360, Math.max(120, list.height(props)) + 12 + top);
      pop.draw(
        r,
        { w: Math.max(r.w, 250), h },
        {
          initialFocus: id + "-list",
          draw: (box) => {
            const body = inset(box, 6);
            drawPickerInput(
              ui,
              inputId,
              { ...body, h: top - 6 },
              {
                label: "Search " + p.label,
                value: query,
                placeholder: "Search",
                change: (text) => {
                  query = text;
                  ui.invalidate();
                },
                key: (e) =>
                  ["ArrowDown", "ArrowUp", "Enter"].includes(e.key) &&
                  list.key(e, { ...props, focusId: inputId }),
                valueText: list.activeLabel(props),
              },
            );
            list.draw({ ...body, y: body.y + top, h: body.h - top }, props);
          },
        },
      );
    },
  };
}

export interface CascaderProps<T extends string = string> extends FieldState {
  /** Keep this array between paints. */
  readonly nodes: readonly ChoiceNode<T>[];
  readonly value: T | null;
  readonly change: (value: T, path: readonly ChoiceNode<T>[]) => void;
}
const COLUMN = 176;
/** Choose by drilling through columns, for example system, station and dock. Narrow
 * screens show one column at a time with a way back. */
export function createCascader<T extends string = string>(
  ui: CanvasUI,
  id: string,
) {
  const pop = createPopover(ui, id);
  const lists: ReturnType<typeof createOptionList<T>>[] = [];
  const listAt = (depth: number) =>
    (lists[depth] ??= createOptionList<T>(ui, `${id}-col-${depth}`));
  let trail: ChoiceNode<T>[] = [];
  return {
    isOpen: pop.isOpen,
    draw(r: Rect, p: CascaderProps<T>) {
      const path = pathTo(p.nodes, p.value);
      const show = () => {
        trail = path?.slice(0, -1) ?? [];
        for (let d = 0; d <= trail.length; d++)
          listAt(d).reset(path?.[d]?.value);
        pop.show();
      };
      const open = pop.isOpen() && !p.disabled;
      drawPickerField(ui, id, r, {
        ...p,
        open,
        show,
        text: path?.map((n) => n.label).join("  ›  "),
        icon: path?.at(-1)?.icon,
      });
      if (!open) return;
      const deepest = (nodes: readonly ChoiceNode<T>[]): number =>
        1 +
        Math.max(
          0,
          ...nodes.map((n) => (n.children ? deepest(n.children) : 0)),
        );
      const wide = Math.min(deepest(p.nodes), 4) * COLUMN <= ui.width - 24;
      const enter = (depth: number, node: ChoiceNode<T>, focus: boolean) => {
        trail = [...trail.slice(0, depth), node];
        listAt(depth + 1).reset();
        if (focus || !wide) ui.focus = `${id}-col-${depth + 1}`;
        ui.invalidate();
      };
      const back = (depth: number) => {
        trail = trail.slice(0, depth);
        ui.focus = `${id}-col-${depth}`;
        ui.invalidate();
      };
      const column = (depth: number, box: Rect) => {
        const nodes = depth ? trail[depth - 1].children! : p.nodes;
        const list = listAt(depth);
        const props: OptionListProps<T> = {
          label: depth ? trail[depth - 1].label : p.label,
          options: nodes,
          selected: (v) =>
            depth < trail.length
              ? trail[depth].value === v
              : path?.[depth]?.value === v &&
                path[depth - 1] === trail[depth - 1],
          pick: (o) => {
            const node = nodes.find((n) => n.value === o.value)!;
            if (node.children) return enter(depth, node, true);
            pop.hide();
            p.change(node.value, [...trail.slice(0, depth), node]);
          },
        };
        list.draw(box, props);
        // Left and Right move between columns; the list handles the rest.
        const hit = ui.hits.find((h) => h.id === `${id}-col-${depth}`);
        const own = hit?.key;
        if (hit && own)
          hit.key = (e) => {
            if (e.key === "ArrowLeft" && depth) {
              back(depth - 1);
              return true;
            }
            if (e.key === "ArrowRight") {
              const node = nodes.find((n) => n.value === list.active());
              if (node?.children) enter(depth, node, true);
              return true;
            }
            return own(e);
          };
      };
      const shown = trail.length + 1;
      const columns = wide ? Math.min(deepest(p.nodes), 4) : 1;
      const w = wide
        ? Math.max(r.w, columns * COLUMN + 12)
        : Math.max(r.w, 240);
      const header = wide ? 0 : 40;
      pop.draw(
        r,
        { w, h: 264 + header },
        {
          initialFocus: `${id}-col-${trail.length}`,
          draw: (box) => {
            const body = inset(box, 6);
            if (!wide) {
              const depth = shown - 1;
              if (depth)
                ui.button(
                  id + "-back",
                  "‹  " + trail[depth - 1].label,
                  { ...body, h: 34 },
                  () => back(depth - 1),
                  {
                    variant: "ghost",
                    a11y: {
                      role: "button",
                      label: "Back to " + (trail[depth - 2]?.label ?? p.label),
                    },
                  },
                );
              else
                line(
                  ui,
                  p.label,
                  { x: body.x + 8, y: body.y, w: body.w - 16, h: 34 },
                  { color: colors.textSecondary },
                );
              column(depth, {
                ...body,
                y: body.y + header,
                h: body.h - header,
              });
              return;
            }
            // Deep trees keep the newest columns in view.
            const first = Math.max(0, shown - columns);
            const cw = body.w / columns;
            for (let d = first; d < shown; d++) {
              const x = body.x + (d - first) * cw;
              if (d > first) {
                ui.ctx.fillStyle = colors.border;
                ui.ctx.globalAlpha = 0.5;
                ui.ctx.fillRect(x, body.y + 4, 1, body.h - 8);
                ui.ctx.globalAlpha = 1;
              }
              column(d, { x: x + 3, y: body.y, w: cw - 6, h: body.h });
            }
          },
        },
      );
    },
  };
}
export interface TransferListProps<T extends string = string> {
  readonly label: string;
  /** Keep this array between paints. */
  readonly options: readonly ChoiceOption<T>[];
  /** Values on the right-hand side, in order. */
  readonly value: readonly T[];
  readonly change: (value: T[]) => void;
  readonly titles: readonly [string, string];
  readonly disabled?: boolean;
  /** Refuse more than this many on the right. */
  readonly limit?: number;
}
/** Move items between two lists. Tick rows and use the arrows, or press Right and Left
 * to move the highlighted row. */
export function createTransferList<T extends string = string>(
  ui: CanvasUI,
  id: string,
) {
  const sides = [0, 1].map((n) => ({
    id: `${id}-${n ? "to" : "from"}`,
    list: createOptionList<T>(ui, `${id}-${n ? "to" : "from"}`),
    query: "",
    ticked: [] as T[],
  }));
  let cache:
    | {
        options: unknown;
        value: unknown;
        split: [ChoiceOption<T>[], ChoiceOption<T>[]];
      }
    | undefined;
  return {
    draw(r: Rect, p: TransferListProps<T>) {
      if (!cache || cache.options !== p.options || cache.value !== p.value) {
        const on = new Set<string>(p.value);
        const byValue = new Map(p.options.map((o) => [o.value, o]));
        cache = {
          options: p.options,
          value: p.value,
          split: [
            p.options.filter((o) => !on.has(o.value)),
            p.value.flatMap((v) => byValue.get(v) ?? []),
          ],
        };
        for (const n of [0, 1])
          sides[n].ticked = sides[n].ticked.filter((v) =>
            cache!.split[n].some((o) => o.value === v),
          );
      }
      const { split } = cache;
      const room =
        p.limit === undefined
          ? Infinity
          : Math.max(0, p.limit - p.value.length);
      const move = (from: number, values: readonly T[]) => {
        if (p.disabled || !values.length) return;
        const moving = from ? values : values.slice(0, room);
        p.change(
          from
            ? p.value.filter((v) => !moving.includes(v))
            : [...p.value, ...moving],
        );
        sides[from].ticked = [];
        ui.invalidate();
      };
      const narrow = r.w < 460;
      const gutter = narrow ? 44 : 54;
      const each = narrow
        ? { w: r.w, h: (r.h - gutter) / 2 }
        : { w: (r.w - gutter) / 2, h: r.h };
      for (const n of [0, 1]) {
        const side = sides[n];
        const box: Rect = {
          x: r.x + (narrow ? 0 : n * (each.w + gutter)),
          y: r.y + (narrow ? n * (each.h + gutter) : 0),
          ...each,
        };
        ui.panel(box);
        const total = split[n].length;
        const count =
          n && p.limit !== undefined ? `${total} / ${p.limit}` : String(total);
        line(
          ui,
          p.titles[n],
          { x: box.x + 12, y: box.y + 6, w: box.w - 80, h: 22 },
          { size: 15, color: colors.primary },
        );
        line(
          ui,
          side.ticked.length ? `${side.ticked.length} of ${count}` : count,
          { x: box.x + box.w - 76, y: box.y + 6, w: 64, h: 22 },
          { size: 13, align: "right", color: colors.textSecondary },
        );
        const props: OptionListProps<T> = {
          label: p.titles[n],
          options: split[n],
          query: side.query,
          checks: true,
          empty: side.query ? `No matches for “${side.query}”` : "Empty",
          selected: (v) => side.ticked.includes(v),
          pick: (o) => {
            if (p.disabled) return;
            side.ticked = side.ticked.includes(o.value)
              ? side.ticked.filter((v) => v !== o.value)
              : [...side.ticked, o.value];
            ui.invalidate();
          },
        };
        drawPickerInput(
          ui,
          side.id + "-search",
          { x: box.x + 8, y: box.y + 30, w: box.w - 16, h: 30 },
          {
            label: `Search ${p.titles[n]}`,
            value: side.query,
            placeholder: "Search",
            disabled: p.disabled,
            change: (text) => {
              side.query = text;
              ui.invalidate();
            },
          },
        );
        side.list.draw(
          { x: box.x + 6, y: box.y + 66, w: box.w - 12, h: box.h - 72 },
          props,
        );
        const hit = ui.hits.find((h) => h.id === side.id);
        const own = hit?.key;
        if (hit && own)
          hit.key = (e) => {
            if (e.key !== (n ? "ArrowLeft" : "ArrowRight")) return own(e);
            const active = side.list.active() as T | undefined;
            const values = side.ticked.length
              ? side.ticked
              : active && split[n].some((o) => o.value === active)
                ? [active]
                : [];
            move(n, values);
            return true;
          };
      }
      const button = (
        key: string,
        text: string,
        slot: number,
        label: string,
        disabled: boolean,
        run: () => void,
      ) => {
        const size = narrow ? { w: 48, h: 34 } : { w: 38, h: 34 };
        const box = narrow
          ? {
              x: r.x + (r.w - 4 * 54 + 6) / 2 + slot * 54,
              y: r.y + each.h + 5,
              ...size,
            }
          : {
              x: r.x + each.w + (gutter - size.w) / 2,
              y: r.y + r.h / 2 - 76 + slot * 40,
              ...size,
            };
        ui.button(`${id}-${key}`, text, box, run, {
          disabled: p.disabled || disabled,
          variant: "secondary",
          a11y: { role: "button", label },
        });
      };
      // "All" means what the search shows.
      const [free, removable] = [0, 1].map((n) =>
        filterOptions(split[n], sides[n].query)
          .filter((o) => !o.disabled)
          .map((o) => o.value),
      );
      const [right, left, allRight, allLeft] = narrow
        ? ["▼", "▲", "▼▼", "▲▲"]
        : ["▶", "◀", "▶▶", "◀◀"];
      button(
        "add",
        right,
        0,
        `Move ticked to ${p.titles[1]}`,
        !sides[0].ticked.length || !room,
        () => move(0, sides[0].ticked),
      );
      button(
        "remove",
        left,
        1,
        `Move ticked to ${p.titles[0]}`,
        !sides[1].ticked.length,
        () => move(1, sides[1].ticked),
      );
      button(
        "add-all",
        allRight,
        2,
        `Move all to ${p.titles[1]}`,
        !free.length || !room,
        () => move(0, free),
      );
      button(
        "remove-all",
        allLeft,
        3,
        `Move all to ${p.titles[0]}`,
        !removable.length,
        () => move(1, removable),
      );
    },
  };
}
