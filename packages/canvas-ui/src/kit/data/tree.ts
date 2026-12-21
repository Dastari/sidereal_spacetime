import type { Rect } from "../../layout";
import type { CanvasKey, CanvasUI } from "../../toolkit";
import { createDrag, type DropPlace } from "./drag";
import { isEnter, targetSize, touching } from "./interaction";
import type { RowAction } from "./list-row";
import {
  badgeWidth,
  boxText,
  colors,
  drawBadge,
  drawCheck,
  drawDataIcon,
  drawGlyphButton,
  drawItemSurface,
  drawSpinner,
  textWidth,
  toneColor,
  alpha,
  type CollectionStatus,
  type DataBadge,
  type DataIcon,
  type DataTone,
  type ItemState,
} from "./paint";
import type { Selection, SelectionMode } from "./selection";
import { createVirtualList } from "./virtual-list";

export interface TreeNode {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly icon?: DataIcon;
  readonly tone?: DataTone;
  readonly badge?: DataBadge;
  readonly disabled?: boolean;
  readonly children?: readonly TreeNode[];
  /** A branch whose children have not been read yet. */
  readonly hasChildren?: boolean;
}
export interface TreeMove {
  readonly ids: readonly string[];
  readonly target: string;
  readonly place: DropPlace;
}
export interface TreeProps {
  /** Pass a new array when the tree changes. */
  readonly nodes: readonly TreeNode[];
  readonly expanded: ReadonlySet<string>;
  readonly onExpanded: (next: ReadonlySet<string>) => void;
  readonly mode?: SelectionMode;
  readonly selected?: Selection;
  readonly onSelect?: (next: Selection) => void;
  readonly onActivate?: (node: TreeNode) => void;
  readonly onContext?: (node: TreeNode, at: Rect) => void;
  /** Called when a branch without `children` opens. A rejection offers a retry. */
  readonly onLoad?: (node: TreeNode) => Promise<unknown>;
  readonly onRename?: (node: TreeNode, label: string) => void;
  readonly validateName?: (node: TreeNode, label: string) => string | undefined;
  readonly onMove?: (move: TreeMove) => void;
  /** False or a reason refuses the drop. */
  readonly canMove?: (move: TreeMove) => boolean | string;
  readonly actions?: (node: TreeNode) => readonly RowAction[];
  readonly status?: CollectionStatus;
}
export interface TreeRow {
  readonly node: TreeNode;
  readonly depth: number;
  readonly parent?: string;
  readonly branch: boolean;
  readonly open: boolean;
  readonly last: boolean;
}

/** The rows of the open branches, in order. */
export function treeRows(
  nodes: readonly TreeNode[],
  expanded: ReadonlySet<string>,
) {
  const rows: TreeRow[] = [];
  const walk = (
    list: readonly TreeNode[],
    depth: number,
    parent: string | undefined,
  ) =>
    list.forEach((node, i) => {
      const branch = !!node.children?.length || !!node.hasChildren;
      const open = branch && expanded.has(node.id);
      rows.push({
        node,
        depth,
        parent,
        branch,
        open,
        last: i === list.length - 1,
      });
      if (open && node.children) walk(node.children, depth + 1, node.id);
    });
  walk(nodes, 0, undefined);
  return rows;
}

/** Take nodes out and put them back beside or inside `target`. */
export function moveTreeNodes(
  nodes: readonly TreeNode[],
  { ids, target, place }: TreeMove,
): readonly TreeNode[] {
  const moving = new Set(ids),
    taken: TreeNode[] = [];
  const take = (list: readonly TreeNode[]): TreeNode[] =>
    list.flatMap((node) => {
      if (moving.has(node.id)) {
        taken.push(node);
        return [];
      }
      return [
        node.children ? { ...node, children: take(node.children) } : node,
      ];
    });
  const rest = take(nodes);
  let found = false;
  const put = (list: readonly TreeNode[]): TreeNode[] =>
    list.flatMap((node) => {
      if (node.id === target) {
        found = true;
        if (place === "inside")
          return [{ ...node, children: [...(node.children ?? []), ...taken] }];
        return place === "before" ? [...taken, node] : [node, ...taken];
      }
      return [node.children ? { ...node, children: put(node.children) } : node];
    });
  const next = put(rest);
  // A target inside the moved branch went with it: change nothing.
  return found ? next : nodes;
}

/** Indented rows with lazy branches, renaming and drag to reorder. */
export function createTree(
  ui: CanvasUI,
  id: string,
  options: { label: string; reducedMotion?: () => boolean },
) {
  const list = createVirtualList<TreeRow>(ui, id, options);
  const drag = createDrag<string[]>(ui, { area: list.area });
  const renameId = `${id}-rename`;
  let rows: readonly TreeRow[] = [],
    from: unknown[] = [];
  let renaming:
    { id: string; text: string; error?: string; live: boolean } | undefined;
  let refusal = "";
  const loads = new Map<string, "loading" | "failed">();
  let props: TreeProps | undefined;

  const load = (node: TreeNode) => {
    if (!props?.onLoad || node.children || loads.get(node.id) === "loading")
      return;
    loads.set(node.id, "loading");
    props.onLoad(node).then(
      () => {
        loads.delete(node.id);
        ui.invalidate();
      },
      () => {
        loads.set(node.id, "failed");
        ui.invalidate();
      },
    );
    ui.invalidate();
  };
  const toggle = (row: TreeRow, open = !row.open) => {
    if (!row.branch || !props) return;
    const next = new Set(props.expanded);
    if (open) next.add(row.node.id);
    else next.delete(row.node.id);
    if (open) load(row.node);
    props.onExpanded(next);
  };
  const rename = (node: TreeNode) => {
    if (!props?.onRename || node.disabled) return false;
    renaming = { id: node.id, text: node.label, live: false };
    list.reveal(node.id);
    ui.focus = renameId;
    ui.keyboard = true;
    return true;
  };
  const commit = (strict: boolean) => {
    const r = renaming;
    if (!r || !props) return true;
    const node = rows.find((row) => row.node.id === r.id)?.node;
    const label = r.text.trim();
    const error = !label
      ? "Enter a name"
      : node && props.validateName?.(node, label);
    if (error && strict) {
      r.error = error;
      ui.invalidate();
      return false;
    }
    renaming = undefined;
    if (node && !error && label !== node.label) props.onRename?.(node, label);
    return true;
  };
  /** Rows cannot move into themselves or their own branches. */
  const refused = (move: TreeMove): string | undefined => {
    const parents = new Map(rows.map((r) => [r.node.id, r.parent]));
    for (
      let at: string | undefined = move.target;
      at !== undefined;
      at = parents.get(at)
    )
      if (move.ids.includes(at)) return "Cannot move into itself";
    const answer = props?.canMove?.(move) ?? true;
    return answer === true
      ? undefined
      : answer === false
        ? "Cannot move here"
        : answer;
  };
  /** Alt with the arrows moves a row without dragging. */
  const shift = (row: TreeRow, index: number, e: CanvasKey) => {
    if (!props?.onMove) return false;
    const siblings = rows.filter((r) => r.parent === row.parent);
    const at = siblings.indexOf(row);
    let move: TreeMove | undefined;
    const ids = [row.node.id];
    if (e.key === "ArrowUp" && at > 0)
      move = { ids, target: siblings[at - 1].node.id, place: "before" };
    else if (e.key === "ArrowDown" && at < siblings.length - 1)
      move = { ids, target: siblings[at + 1].node.id, place: "after" };
    else if (e.key === "ArrowLeft" && row.parent !== undefined)
      move = { ids, target: row.parent, place: "after" };
    else if (e.key === "ArrowRight" && at > 0 && siblings[at - 1].branch)
      move = { ids, target: siblings[at - 1].node.id, place: "inside" };
    if (!move) return /^Arrow/.test(e.key);
    refusal = refused(move) ?? "";
    if (!refusal) {
      if (move.place === "inside")
        props.onExpanded(new Set([...props.expanded, move.target]));
      props.onMove(move);
      list.focus(rows[index].node.id);
    }
    return true;
  };
  const keys = (e: CanvasKey, row: TreeRow, index: number): boolean => {
    refusal = "";
    if (e.altKey) return shift(row, index, e);
    if (e.key === "ArrowRight" && row.branch) {
      if (row.open) return false;
      toggle(row, true);
      return true;
    }
    if (e.key === "ArrowLeft") {
      if (row.open) toggle(row, false);
      else if (row.parent !== undefined) list.focus(row.parent);
      return true;
    }
    if (e.key === "F2") return rename(row.node);
    if (isEnter(e) && !props?.onActivate && row.branch) {
      if (!e.repeat) toggle(row);
      return true;
    }
    return false;
  };

  const paint = (row: TreeRow, r: Rect, state: ItemState) => {
    const p = props!,
      { node } = row,
      rowId = `${id}:${node.id}`,
      c = ui.ctx;
    const target = drag.over?.key === node.id ? drag.over : undefined;
    drawItemSurface(ui, { ...r, h: r.h - 1 }, state, {});
    const indent = touching(ui) ? 14 : 18;
    // Guides join a branch to its rows.
    c.fillStyle = alpha(colors.border, 0.4);
    for (let d = 1; d <= row.depth; d++)
      c.fillRect(r.x + 15 + (d - 1) * indent, r.y, 1, r.h);
    let x = r.x + 4 + row.depth * indent,
      right = r.x + r.w - 8;
    const off = !!node.disabled;
    const loading = loads.get(node.id);
    if (row.branch) {
      const s = Math.min(targetSize(ui, 24), r.h);
      if (loading === "loading")
        drawSpinner(ui, x + 5, r.y + (r.h - 14) / 2, 14);
      else
        drawGlyphButton(
          ui,
          `${rowId}/toggle`,
          loading === "failed" ? "retry" : row.open ? "down" : "right",
          loading === "failed"
            ? `Retry ${node.label}`
            : `${row.open ? "Close" : "Open"} ${node.label}`,
          { x, y: r.y + (r.h - s) / 2, w: 24, h: s },
          () => (loading === "failed" ? load(node) : toggle(row)),
          {
            expanded: row.open,
            size: 12,
            tone: loading === "failed" ? "danger" : undefined,
          },
        );
    }
    x += 26;
    if (p.mode === "multi") {
      drawCheck(
        ui,
        { x, y: r.y, w: 18, h: r.h },
        !!p.selected?.has(node.id),
        state,
      );
      x += 24;
    }
    if (node.icon) {
      drawDataIcon(
        ui,
        { x, y: r.y + (r.h - 18) / 2, w: 18, h: 18 },
        node.icon,
        toneColor(node.tone ?? "primary"),
        off,
      );
      x += 25;
    }
    if (renaming?.id === node.id) {
      const edit = renaming;
      const box = { x: x - 4, y: r.y + 2, w: right - x + 4, h: r.h - 5 };
      ui.input(
        renameId,
        `Rename ${node.label}`,
        edit.text,
        box,
        (text) => {
          edit.text = text;
          edit.error = undefined;
        },
        40,
      );
      edit.live = true;
      ui.hits.at(-1)!.key = (e) => {
        if (e.key === "Escape") renaming = undefined;
        else if (!isEnter(e) || !commit(true)) return isEnter(e);
        list.focus();
        ui.keyboard = true;
        return true;
      };
      if (edit.error) {
        c.strokeStyle = colors.danger;
        c.lineWidth = 2;
        c.strokeRect(box.x, box.y, box.w, box.h);
        boxText(
          ui,
          edit.error,
          { ...box, w: box.w - 10 },
          13,
          colors.danger,
          "end",
        );
      }
      return;
    }
    const actions = p.actions?.(node) ?? [];
    if (actions.length && (state.hovered || state.focused || touching(ui))) {
      const s = Math.min(targetSize(ui, 26), r.h);
      for (const action of [...actions].reverse()) {
        right -= s;
        drawGlyphButton(
          ui,
          `${rowId}/${action.id}`,
          action.glyph,
          `${action.label}, ${node.label}`,
          { x: right, y: r.y + (r.h - s) / 2, w: s - 2, h: s },
          action.run,
          { disabled: action.disabled || off, tone: action.tone },
        );
      }
      right -= 5;
    } else if (actions.length) right -= actions.length * 26 + 5;
    if (node.badge) {
      const w = Math.min(badgeWidth(ui, node.badge), (right - x) * 0.5);
      drawBadge(ui, right - w, r.y + (r.h - 19) / 2, node.badge, {
        max: w,
        disabled: off,
      });
      right -= w + 8;
    }
    if (loading === "failed") {
      const w = Math.min(90, (right - x) * 0.5);
      boxText(
        ui,
        "Not loaded",
        { x: right - w, y: r.y, w, h: r.h },
        13,
        colors.danger,
        "end",
      );
      right -= w + 8;
    }
    const full = textWidth(ui, node.label, 15);
    const w = Math.min(full + 1, right - x);
    boxText(
      ui,
      node.label,
      { x, y: r.y, w, h: r.h },
      15,
      off ? colors.textMuted : colors.text,
    );
    if (node.detail)
      boxText(
        ui,
        node.detail,
        { x: x + w + 9, y: r.y, w: right - x - w - 9, h: r.h },
        13,
        colors.textMuted,
      );
    if (target) {
      const refusedDrop = !!target.refused;
      c.strokeStyle = c.fillStyle = refusedDrop
        ? colors.danger
        : colors.primary;
      if (target.place === "inside") {
        c.lineWidth = 2;
        c.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 3);
      } else
        c.fillRect(
          r.x + 6 + row.depth * indent,
          target.place === "before" ? r.y - 1 : r.y + r.h - 2,
          r.w - 12 - row.depth * indent,
          3,
        );
    }
  };

  return {
    rename: (key: string) => {
      const node = rows.find((r) => r.node.id === key)?.node;
      return !!node && rename(node);
    },
    /** Move the cursor to a visible row and scroll to it. */
    reveal: list.reveal,
    focus: list.focus,
    get cursor() {
      return list.cursor;
    },
    /** Why the last keyboard move was refused, if it was. */
    get refusal() {
      return refusal;
    },
    draw(r: Rect, p: TreeProps) {
      props = p;
      if (from[0] !== p.nodes || from[1] !== p.expanded) {
        rows = treeRows(p.nodes, p.expanded);
        from = [p.nodes, p.expanded];
      }
      if (renaming?.live && ui.focus !== renameId) commit(false);
      const rowH = targetSize(ui, 34);
      if (drag.active) {
        const { y } = ui.pointerPosition();
        const v = list.area.viewport;
        const local = y - v.y + list.area.y;
        const index = Math.floor(local / rowH);
        const row = y >= v.y && y < v.y + v.h ? rows[index] : undefined;
        if (row) {
          const part = local / rowH - index;
          const place: DropPlace =
            part < 0.28
              ? "before"
              : part > 0.72 && !row.open
                ? "after"
                : "inside";
          const move = { ids: drag.active.payload, target: row.node.id, place };
          drag.over = { key: row.node.id, place, refused: refused(move) };
        } else drag.over = undefined;
      }
      list.draw(r, {
        items: rows,
        rowHeight: rowH,
        keyOf: (row) => row.node.id,
        labelOf: (row) => row.node.label,
        mode: p.mode ?? "single",
        selected: p.selected,
        onSelect: p.onSelect,
        onActivate: p.onActivate && ((row) => p.onActivate!(row.node)),
        onContext: p.onContext && ((row, _i, at) => p.onContext!(row.node, at)),
        isDisabled: (row) => !!row.node.disabled,
        status:
          p.status ??
          (p.nodes.length
            ? undefined
            : { kind: "empty", title: "Nothing here" }),
        hint:
          "Up and Down move. Right opens, Left closes" +
          (p.onRename ? ". F2 renames" : "") +
          (p.onMove ? ". Alt with the arrows moves the row" : ""),
        describe: (row) => ({
          expanded: row.branch ? row.open : undefined,
          valueText: `level ${row.depth + 1}`,
        }),
        onKey: keys,
        decorate: (hit, row) => {
          if (!p.onMove || renaming) return;
          drag.attach(hit, {
            payload: () =>
              p.selected?.has(row.node.id)
                ? rows
                    .filter((x) => p.selected!.has(x.node.id))
                    .map((x) => x.node.id)
                : [row.node.id],
            label: (ids) =>
              ids.length > 1 ? `${ids.length} items` : row.node.label,
            drop: (ids) => {
              const { over } = drag;
              if (over && !over.refused)
                props?.onMove?.({ ids, target: over.key, place: over.place });
            },
          });
        },
        render: (row, box, state) => paint(row, box, state),
      });
      drag.draw();
    },
  };
}
