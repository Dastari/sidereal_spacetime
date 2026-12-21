import { drawSpecimens, type KitPage } from "../gallery-page";
import { createDataTable, type DataTableProps } from "./data-table";
import { drawFactList } from "./facts";
import {
  cargoIcon,
  cargoKinds,
  cargoLots,
  cargoTone,
  credits,
  levelTone,
  type CargoLot,
} from "./fixtures";
import { drawPagination } from "./pagination";
import type { Selection } from "./selection";
import type { TableColumn } from "./table-model";

export const cargoColumns: readonly TableColumn<CargoLot>[] = [
  {
    id: "name",
    title: "Item",
    width: 190,
    grow: 1,
    value: (l) => l.name,
    cell: (l) => ({ text: l.name, icon: cargoIcon[l.kind] }),
    filter: "text",
    hideable: false,
    edit: { kind: "text", max: 24 },
    validate: (v) => (v ? undefined : "Enter a name"),
  },
  {
    id: "status",
    title: "Status",
    width: 104,
    value: (l) => l.status,
    cell: (l) => ({ badge: { label: l.status, tone: cargoTone[l.status] } }),
    filter: "choice",
    groupable: true,
    card: "badge",
  },
  {
    id: "kind",
    title: "Kind",
    width: 116,
    value: (l) => l.kind,
    filter: "choice",
    groupable: true,
    edit: {
      kind: "select",
      options: cargoKinds.map((value) => ({ value, label: value })),
    },
  },
  {
    id: "units",
    title: "Units",
    width: 88,
    value: (l) => l.units,
    filter: "number",
    total: "sum",
    edit: { kind: "number", min: 0, max: 9999 },
  },
  {
    id: "mass",
    title: "Mass",
    width: 104,
    unit: "t",
    value: (l) => l.mass,
    filter: "number",
    total: "sum",
  },
  {
    id: "value",
    title: "Value",
    width: 116,
    value: (l) => l.value,
    format: (v) => credits(Number(v)),
    filter: "number",
    total: "sum",
  },
  {
    id: "condition",
    title: "Condition",
    width: 150,
    value: (l) => l.condition,
    cell: (l) => ({
      level: l.condition,
      levelTone: levelTone(l.condition),
      text: `${Math.round(l.condition * 100)}%`,
    }),
  },
  { id: "bay", title: "Bay", width: 70, value: (l) => l.bay },
  {
    id: "sealed",
    title: "Sealed",
    width: 84,
    value: (l) => l.sealed,
    edit: { kind: "toggle" },
    align: "center",
  },
  {
    id: "owner",
    title: "Signed by",
    width: 140,
    value: (l) => l.owner,
    filter: "choice",
    groupable: true,
    card: "hidden",
  },
];

export const tablePage: KitPage = {
  id: "data-table",
  title: "Data table",
  create: (ui) => {
    let lots = cargoLots(10_000);
    let selected: Selection = new Set(["L-00002", "L-00005"]);
    const table = createDataTable<CargoLot>(ui, "manifest", {
      label: "Cargo",
      columns: [
        ...cargoColumns,
        {
          id: "actions",
          title: "",
          width: 72,
          pin: "end",
          sortable: false,
          hideable: false,
          value: () => undefined,
          cell: (l) => ({
            actions: [
              {
                id: "transfer",
                glyph: "right",
                label: `Transfer ${l.name}`,
                run: () => {},
              },
              {
                id: "jettison",
                glyph: "close",
                label: `Jettison ${l.name}`,
                tone: "danger",
                run: () => {
                  lots = lots.filter((x) => x.id !== l.id);
                },
              },
            ],
          }),
          card: "hidden",
        },
      ],
      keyOf: (l) => l.id,
      state: {
        sort: [{ column: "value", descending: true }],
        filters: [{ field: "units", min: 40 }],
        pins: { name: "start" },
      },
    });
    const edit: DataTableProps<CargoLot>["onEdit"] = ({
      key,
      column,
      value,
    }) => {
      lots = lots.map((l) => (l.id === key ? { ...l, [column]: value } : l));
    };
    const grouped = createDataTable<CargoLot>(ui, "stores", {
      label: "Stores",
      columns: cargoColumns.filter((c) =>
        ["name", "kind", "units", "mass", "condition"].includes(c.id),
      ),
      keyOf: (l) => l.id,
      state: { groupBy: "kind", density: "compact" },
      cardsBelow: 400,
    });
    const few = cargoLots(48, 3);
    const paged = createDataTable<CargoLot>(ui, "paged", {
      label: "Contracts",
      columns: cargoColumns.filter((c) =>
        ["name", "status", "value"].includes(c.id),
      ),
      keyOf: (l) => l.id,
      state: { expanded: ["L-00002"] },
      cardsBelow: 400,
    });
    const states = (["loading", "error", "empty"] as const).map((kind) => ({
      kind,
      table: createDataTable<CargoLot>(ui, `table-${kind}`, {
        label: kind,
        columns: cargoColumns.slice(0, 4),
        keyOf: (l) => l.id,
        cardsBelow: 0,
      }),
    }));
    let page = 7;
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "10,000 rows, editable, first and last columns pinned",
            height: 430,
            wide: true,
            draw: (r) =>
              table.draw(r, {
                rows: lots,
                mode: "check",
                selected,
                onSelect: (next) => {
                  selected = next;
                },
                onEdit: edit,
                isDisabled: (l) => l.status === "Held",
                rowTone: (l) => (l.status === "Damaged" ? "danger" : undefined),
              }),
          },
          {
            label: "Groups with subtotals",
            height: 330,
            wide: true,
            draw: (r) => grouped.draw(r, { rows: few, toolbar: false }),
          },
          {
            label: "Pages and row details",
            height: 330,
            wide: true,
            draw: (r) =>
              paged.draw(r, {
                rows: few,
                toolbar: false,
                pageSize: 10,
                totals: false,
                detail: {
                  height: () => 92,
                  draw: (l, box) =>
                    drawFactList(
                      ui,
                      box,
                      [
                        { label: "Lot", value: l.id },
                        { label: "Bay", value: l.bay },
                        { label: "Signed by", value: l.owner },
                        { label: "Mass", value: `${l.mass} t` },
                      ],
                      { columns: 2 },
                    ),
                },
              }),
          },
          ...states.map(({ kind, table: t }) => ({
            label:
              kind === "loading"
                ? "Loading"
                : kind === "error"
                  ? "Error"
                  : "Empty",
            height: 190,
            draw: (r: typeof area) =>
              t.draw(r, {
                rows: [],
                toolbar: false,
                empty: "No cargo aboard",
                status:
                  kind === "loading"
                    ? { kind }
                    : kind === "error"
                      ? {
                          kind,
                          title: "Manifest unavailable",
                          detail: "The cargo computer has no power.",
                          action: { label: "Retry", run: () => {} },
                        }
                      : undefined,
              }),
          })),
          {
            label: "Page buttons",
            height: 40,
            wide: true,
            draw: (r) =>
              drawPagination(ui, "pages-demo", r, {
                page,
                pages: 40,
                total: 1986,
                pageSize: 50,
                onPage: (n) => {
                  page = n;
                },
              }),
          },
        ],
        area.w < 1000 ? 260 : 340,
      );
  },
};
