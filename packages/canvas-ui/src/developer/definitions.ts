import {
  createPropertyGrid,
  type PropertyGroup,
} from "../kit/data/property-grid";
import { createChangeList, type ChangeItem } from "../kit/data/diff-view";
import { createDataTable } from "../kit/data/data-table";
import { drawStatusMessage, type CollectionStatus } from "../kit/data/paint";
import type { DataIcon, DataTone } from "../kit/data/paint";
import type { TableColumn } from "../kit/data/table-model";
import { drawSegmented } from "../kit/choices/toggles";
import { drawButton } from "../kit/display/button";
import type { KitIcon } from "../kit/display/icon";
import {
  clampLines,
  drawSectionHeading,
  drawText,
  nameText,
} from "../kit/display/text";
import { drawTabs, type NavItem } from "../kit/overlays/tabs";
import { drawToolbar, type ToolbarItem } from "../kit/overlays/toolbar";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import { drawDeveloperPanel } from "./panel";

export interface DefinitionLine {
  readonly id: string;
  readonly name: string;
  readonly icon?: DataIcon;
  readonly state: { readonly label: string; readonly tone: DataTone };
  /** Show small changes to a rate at the precision of its editor. */
  readonly decimals?: number;
  /** What the columns of this kind show. */
  readonly values: Readonly<Record<string, string | number | undefined>>;
  /** What a column said before a change that is not made yet. */
  readonly before?: Readonly<Record<string, string | number | undefined>>;
}
export interface DefinitionColumn {
  readonly id: string;
  readonly title: string;
  readonly unit?: string;
  readonly number?: boolean;
  /** Few different words: filtered by picking them. */
  readonly choice?: boolean;
  readonly width?: number;
}
export interface DefinitionFormProps {
  readonly title: string;
  readonly detail: string;
  readonly icon: KitIcon;
  readonly close: () => void;
  readonly tools: readonly ToolbarItem[];
  /** Ways to look at it. Left out when it has no picture. */
  readonly looks?: {
    readonly value: string;
    readonly options: readonly {
      readonly value: string;
      readonly label: string;
    }[];
    readonly change: (value: string) => void;
    /** What it would like to have in this width. It gets half of the panel at most. */
    readonly height?: (width: number) => number;
    readonly draw: (r: Rect) => void;
  };
  readonly groups: readonly PropertyGroup[];
  /** Why it cannot be saved or published as it is. */
  readonly problems: readonly string[];
  readonly changes: readonly ChangeItem[];
  readonly discard?: () => void;
  readonly publish?: {
    readonly label: string;
    readonly run: () => void;
    /** Why not now. */
    readonly blocked?: string;
  };
}
export interface DeveloperDefinitionsProps {
  readonly tabs: readonly NavItem[];
  readonly tab: string;
  /** Optional sections within a tab. Search can expand a short initial list on demand. */
  readonly sections?: {
    readonly items: readonly NavItem[];
    readonly value: string;
    readonly change: (id: string) => void;
    readonly searchRows?: () => readonly DefinitionLine[];
  };
  /** What the search says that it looks for. */
  readonly things?: string;
  readonly openTab: (id: string) => void;
  readonly title: string;
  readonly icon: KitIcon;
  readonly detail: string;
  readonly columns: readonly DefinitionColumn[];
  /** Pass a new array when something changes. */
  readonly lines: readonly DefinitionLine[];
  readonly selected?: string;
  readonly select: (id: string | undefined) => void;
  readonly status?: CollectionStatus;
  readonly add?: { readonly label: string; readonly run: () => void };
  readonly form?: DefinitionFormProps;
}

const numberText = (
  value: string | number | undefined,
  unit?: string,
  decimals = 2,
) =>
  value === undefined || value === ""
    ? "—"
    : (typeof value === "number"
        ? value.toLocaleString("en-AU", { maximumFractionDigits: decimals })
        : value) + (unit ? ` ${unit}` : "");
const GAP = 12;
/** Less than this for the values and the list of changes together: only the values. Each changed one is
 * marked, and all of them are named again before publishing. */
const BOTH_H = 220;
/** The table, and the form of the selected line beside it, or over it on a small screen. */
export function definitionsLayout(r: Rect, open: boolean) {
  const tabs = { ...r, h: 38 },
    body = { ...r, y: r.y + 46, h: Math.max(0, r.h - 46) };
  if (!open) return { tabs, table: body };
  if (r.w < 900) return { tabs, form: body };
  const w = Math.min(548, Math.max(400, r.w * 0.38));
  return {
    tabs,
    table: { ...body, w: r.w - w - GAP },
    form: { ...body, x: r.x + r.w - w, w },
  };
}

/** Everything of one kind in a table, and one of them as a form with its picture. */
export function createDeveloperDefinitions(ui: CanvasUI, id: string) {
  // The columns belong to the kind, so each kind keeps its own sorting and search.
  const tables = new Map<
    string,
    ReturnType<typeof createDataTable<DefinitionLine>>
  >();
  const grid = createPropertyGrid(ui, id + "-fields", { label: "Values" }),
    list = createChangeList(ui, id + "-changes", {
      label: "What this changes",
    });
  const tableOf = ({
    tab,
    columns,
    things = "definitions",
  }: DeveloperDefinitionsProps) => {
    const key = JSON.stringify([tab, things]);
    let table = tables.get(key);
    if (!table) {
      const shown: TableColumn<DefinitionLine>[] = [
        {
          id: "name",
          title: "Name",
          value: (d) => d.name,
          cell: (d) => ({ text: nameText(d.name), icon: d.icon }),
          ...{ width: 200, grow: 1 },
        },
        ...columns.map((c): TableColumn<DefinitionLine> => ({
          ...{ id: c.id, title: c.title, unit: c.unit },
          value: (d) => d.values[c.id] ?? "",
          align: c.number ? "end" : "start",
          filter: c.number ? "number" : c.choice ? "choice" : "text",
          ...(c.number && {
            cell: (d) => {
              const now = numberText(d.values[c.id], c.unit, d.decimals),
                old =
                  d.before && numberText(d.before[c.id], c.unit, d.decimals);
              return old === undefined || old === now
                ? { text: now }
                : { text: `${old} → ${now}`, tone: "warning" };
            },
          }),
          width: c.width ?? 90,
        })),
        {
          id: "state",
          title: "State",
          value: (d) => d.state.label,
          cell: (d) => ({ badge: d.state }),
          filter: "choice",
          ...{ width: 106, card: "badge" },
        },
      ];
      table = createDataTable<DefinitionLine>(ui, `${id}-${tab}`, {
        label: things,
        keyOf: (d) => d.id,
        columns: shown,
      });
      tables.set(key, table);
    }
    return table;
  };
  const drawForm = (r: Rect, p: DefinitionFormProps) => {
    const body = drawDeveloperPanel(ui, id + "-form", r, {
      ...{ title: p.title, detail: p.detail, icon: p.icon, close: p.close },
    });
    let y = body.y;
    const looks = body.h > 420 ? p.looks : undefined;
    if (looks) {
      const usual = Math.min(280, Math.max(184, body.h * 0.3)),
        wished = Math.min(looks.height?.(body.w) ?? 0, body.h * 0.5),
        h = Math.round(Math.max(usual, wished));
      looks.draw({ x: body.x, y, w: body.w, h });
      y += h + 8;
      if (looks.options.length > 1) {
        drawSegmented(
          ui,
          id + "-look",
          { x: body.x, y, w: body.w, h: 34 },
          { label: "Picture", ...looks },
        );
        y += 42;
      }
    }
    if (p.tools.length) {
      drawToolbar(
        ui,
        id + "-tools",
        { x: body.x, y, w: body.w, h: 32 },
        p.tools,
        {
          frame: false,
        },
      );
      y += 38;
    }
    // From the bottom up: the buttons, what stands in the way, what changes.
    const bottom = body.y + body.h,
      foot = p.discard || p.publish ? 38 : 0;
    let floor = bottom - foot;
    if (foot) {
      const half = (body.w - 10) / 2;
      if (p.discard)
        drawButton(
          ui,
          id + "-discard",
          "Throw the draft away",
          { x: body.x, y: floor, w: half, h: foot },
          p.discard,
          { variant: "ghost" },
        );
      if (p.publish)
        drawButton(
          ui,
          id + "-publish",
          p.publish.label,
          { x: body.x + half + 10, y: floor, w: half, h: foot },
          p.publish.run,
          {
            variant: "primary",
            icon: "upload",
            disabled: !!p.publish.blocked,
          },
        );
      floor -= 10;
    }
    const said = [
      ...p.problems.map((text) => ({ text, color: palette.red })),
      ...(p.publish?.blocked && !p.problems.length
        ? [{ text: p.publish.blocked, color: palette.muted }]
        : []),
    ].flatMap(({ text, color }) =>
      clampLines(ui, text, body.w, 2, 13).lines.map((line) => ({
        line,
        color,
      })),
    );
    const words = said.slice(0, 4);
    floor -= words.length * 18;
    words.forEach(({ line, color }, i) =>
      drawText(ui, line, body.x, floor + i * 18, { size: 13, color }),
    );
    if (words.length) floor -= 8;
    if (p.changes.length && floor - y >= BOTH_H) {
      const h = Math.min(
        (floor - y) * 0.45,
        34 + p.changes.length * (body.w < 460 ? 50 : 34),
      );
      floor -= h;
      drawSectionHeading(
        ui,
        { x: body.x, y: floor, w: body.w, h: 24 },
        "What this changes",
      );
      list.draw(
        { x: body.x, y: floor + 28, w: body.w, h: h - 30 },
        { changes: p.changes },
      );
      floor -= 8;
    }
    grid.draw(
      { x: body.x - 4, y, w: body.w + 8, h: Math.max(0, floor - y) },
      { groups: p.groups },
    );
  };
  return {
    draw(r: Rect, p: DeveloperDefinitionsProps) {
      const at = definitionsLayout(r, !!p.form);
      ui.panels.push(r);
      drawTabs(ui, id + "-kinds", at.tabs, {
        items: p.tabs,
        value: p.tab,
        change: p.openTab,
      });
      if (at.table) {
        const body = drawDeveloperPanel(ui, id + "-list", at.table, {
          ...{ title: p.title, icon: p.icon, detail: p.detail },
        });
        let h = body.h;
        if (p.add) {
          h -= 44;
          drawButton(
            ui,
            id + "-add",
            p.add.label,
            { x: body.x, y: body.y + h + 8, w: Math.min(260, body.w), h: 36 },
            p.add.run,
            { icon: "add" },
          );
        }
        const data = tableOf(p);
        let y = body.y;
        if (p.sections) {
          const sections = p.sections;
          drawTabs(
            ui,
            id + "-sections",
            { ...body, h: 36 },
            {
              items: sections.items,
              value: sections.value,
              variant: "pill",
              change: (next) => {
                data.setState({ query: "", filters: [], sort: [] });
                sections.change(next);
              },
            },
          );
          y += 44;
          h -= 44;
        }
        const table = { ...body, y, h: Math.max(0, h) };
        if (p.status && !p.lines.length)
          drawStatusMessage(ui, id + "-status", table, p.status);
        else
          data.draw(table, {
            rows:
              data.state.query.trim() && p.sections?.searchRows
                ? p.sections.searchRows()
                : p.lines,
            mode: "single",
            selected: new Set(p.selected === undefined ? [] : [p.selected]),
            onSelect: (next) => p.select([...next][0]),
            empty: "There are none yet",
          });
      }
      if (at.form && p.form) drawForm(at.form, p.form);
    },
  };
}
