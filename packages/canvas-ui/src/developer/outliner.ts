import {
  choiceRowHeight,
  drawSwitch,
  type SwitchProps,
} from "../kit/choices/toggles";
import type { Selection } from "../kit/data/selection";
import { createTree, type TreeItem } from "../kit/data/tree";
import type { CollectionStatus } from "../kit/data/paint";
import { drawButton } from "../kit/display/button";
import type { KitIcon } from "../kit/display/icon";
import { drawSearchBox } from "../kit/forms/text-fields";
import type { Rect } from "../layout";
import type { CanvasUI } from "../toolkit";
import { drawDeveloperPanel } from "./panel";

export interface DeveloperOutlinerProps {
  /** Pass a new array when the world list changes. */
  readonly nodes: readonly TreeItem[];
  readonly total: number;
  /** Left out, it is the world. */
  readonly title?: string;
  readonly icon?: KitIcon;
  readonly selected?: string;
  readonly select: (id: string) => void;
  readonly goTo: (id: string) => void;
  readonly load?: (node: TreeItem) => Promise<unknown>;
  readonly status?: CollectionStatus;
  readonly preference?: SwitchProps;
  /** Left out while nothing can be changed. */
  readonly add?: { readonly label: string; readonly run: () => void };
}

/** Branches that hold a match stay, opened, with only what matches in them. */
export function filterTree(
  nodes: readonly TreeItem[],
  text: string,
): readonly TreeItem[] {
  const wanted = text.trim().toLowerCase();
  if (!wanted) return nodes;
  const keep = (node: TreeItem): TreeItem | undefined => {
    if (`${node.label} ${node.detail ?? ""}`.toLowerCase().includes(wanted))
      return node;
    const children = node.children?.flatMap((n) => keep(n) ?? []);
    return children?.length ? { ...node, children } : undefined;
  };
  return nodes.flatMap((n) => keep(n) ?? []);
}
const branches = (nodes: readonly TreeItem[], into: Set<string>) => {
  for (const node of nodes)
    if (node.children?.length) {
      into.add(node.id);
      branches(node.children, into);
    }
  return into;
};

/** Everything in the world as a list to pick from. */
export function createDeveloperOutliner(
  ui: CanvasUI,
  id: string,
  options: { readonly expanded?: Iterable<string> } = {},
) {
  const tree = createTree(ui, id, { label: "World" });
  let expanded: ReadonlySet<string> = new Set(options.expanded);
  let text = "";
  let found:
    | {
        from: readonly TreeItem[];
        text: string;
        nodes: readonly TreeItem[];
        open: ReadonlySet<string>;
      }
    | undefined;
  let chosen: { id?: string; selection: Selection } = { selection: new Set() };
  return {
    reveal: tree.reveal,
    draw(r: Rect, p: DeveloperOutlinerProps) {
      const body = drawDeveloperPanel(ui, id, r, {
        title: p.title ?? "World",
        detail: `${p.total} ${p.total === 1 ? "thing" : "things"}`,
        icon: p.icon ?? "layers",
      });
      const used = drawSearchBox(ui, id + "-filter", body, {
        label: "Filter the list",
        placeholder: "Filter this list",
        value: text,
        change: (next) => {
          text = next;
          ui.invalidate();
        },
      });
      if (!found || found.from !== p.nodes || found.text !== text) {
        const nodes = filterTree(p.nodes, text);
        found = {
          from: p.nodes,
          text,
          nodes,
          open: branches(nodes, new Set()),
        };
      }
      if (chosen.id !== p.selected)
        chosen = {
          id: p.selected,
          selection: new Set(p.selected ? [p.selected] : []),
        };
      const top = used + 8,
        foot =
          (p.add ? 44 : 0) +
          (p.preference ? choiceRowHeight(ui, p.preference, body.w) + 4 : 0);
      if (p.preference)
        drawSwitch(
          ui,
          id + "-preference",
          { ...body, y: body.y + body.h - foot },
          p.preference,
        );
      if (p.add)
        drawButton(
          ui,
          id + "-add",
          p.add.label,
          { x: body.x, y: body.y + body.h - 34, w: body.w, h: 34 },
          p.add.run,
          { icon: "add" },
        );
      tree.draw(
        {
          x: body.x - 6,
          y: body.y + top,
          w: body.w + 12,
          h: body.h - top - foot,
        },
        {
          nodes: found.nodes,
          expanded: text.trim() ? found.open : expanded,
          onExpanded: (next) => {
            if (!text.trim()) expanded = next;
            ui.invalidate();
          },
          mode: "single",
          selected: chosen.selection,
          onSelect: (next) => {
            const [first] = next;
            if (first) p.select(first);
          },
          onActivate: (node) => p.goTo(node.id),
          onLoad: p.load,
          status:
            p.status ??
            (text.trim() && !found.nodes.length
              ? {
                  kind: "empty",
                  title: `Nothing here matches “${text.trim()}”`,
                }
              : undefined),
        },
      );
    },
  };
}
