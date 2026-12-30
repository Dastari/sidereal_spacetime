import { drawMeterStack, type MeterProps } from "./kit/charts/meters";
import {
  choiceRowHeight,
  drawSwitch,
  type SwitchProps,
} from "./kit/choices/toggles";
import { drawFactList, factListHeight, type Fact } from "./kit/data/facts";
import { drawListRow, type ListRowProps } from "./kit/data/list-row";
import { drawStatusMessage } from "./kit/data/paint";
import {
  calloutHeight,
  drawCallout,
  drawEmptyState,
  type CalloutProps,
} from "./kit/display/card";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { drawSectionHeading } from "./kit/display/text";
import type { Rect } from "./layout";
import type { CanvasUI } from "./toolkit";

/** Rows of a service window that show state rather than take input. */
export type ServiceStateRow =
  | {
      kind: "heading";
      text: string;
      /** Short value at the end of the line. */
      trailing?: string;
      icon?: KitIcon;
    }
  /** The one thing to know first, or the answer to the last command. */
  | ({ kind: "callout"; id: string } & CalloutProps)
  | { kind: "meters"; meters: readonly MeterProps[] }
  | { kind: "facts"; facts: readonly Fact[] }
  | ({ kind: "switch"; id: string } & SwitchProps)
  /** One of several things to open, with its reading at the end. */
  | ({ kind: "entry"; id: string; mark?: KitIcon } & ListRowProps)
  | { kind: "empty"; icon?: KitIcon; title: string; detail?: string }
  | { kind: "loading"; text: string };

const FACTS = { size: 15, divided: false };
const METER = 27,
  METER_GAP = 12,
  ENTRY = 54;
const kinds = new Set<string>([
  "heading",
  "callout",
  "meters",
  "facts",
  "switch",
  "entry",
  "empty",
  "loading",
] satisfies ServiceStateRow["kind"][]);
export const isStateRow = (row: { kind: string }): row is ServiceStateRow =>
  kinds.has(row.kind);

/** Height with the space below it. `first` is the top row of the window. */
export function stateRowHeight(
  ui: CanvasUI,
  row: ServiceStateRow,
  width: number,
  first = false,
) {
  switch (row.kind) {
    case "heading":
      return first ? 32 : 42;
    case "callout":
      return calloutHeight(ui, width, row) + 14;
    case "meters":
      return row.meters.length * (METER + METER_GAP) + 4;
    case "facts":
      return factListHeight(ui, width, row.facts, FACTS) + 14;
    case "switch":
      return choiceRowHeight(ui, row, width + 16) + 8;
    case "entry":
      return ENTRY + 6;
    case "empty":
      return 178;
    case "loading":
      return 96;
  }
}

export function drawStateRow(
  ui: CanvasUI,
  row: ServiceStateRow,
  r: Rect,
  first = false,
) {
  switch (row.kind) {
    case "heading":
      drawSectionHeading(
        ui,
        { ...r, y: r.y + (first ? 0 : 10), h: 20 },
        row.text,
        { trailing: row.trailing, icon: row.icon },
      );
      return;
    case "callout":
      drawCallout(ui, row.id, r, row);
      return;
    case "meters":
      drawMeterStack(ui, { ...r, h: METER }, row.meters, METER_GAP);
      return;
    case "facts":
      drawFactList(ui, r, row.facts, FACTS);
      return;
    case "switch":
      // Its text lines up with the other rows; the wash reaches past them.
      drawSwitch(
        ui,
        row.id,
        { x: r.x - 8, y: r.y, w: r.w + 16, h: r.h - 8 },
        row,
      );
      return;
    case "entry": {
      const { mark } = row;
      drawListRow(
        ui,
        row.id,
        { ...r, h: ENTRY },
        {
          ...row,
          icon:
            row.icon ??
            (mark &&
              ((ui, { x, y, w, h }, color) =>
                drawIcon(
                  ui,
                  { x: x + 6, y: y + 6, w: w - 12, h: h - 12 },
                  mark,
                  {
                    color,
                  },
                ))),
        },
      );
      return;
    }
    case "empty":
      drawEmptyState(ui, "service-empty", { ...r, h: r.h - 14 }, row);
      return;
    case "loading":
      drawStatusMessage(ui, "service", r, { kind: "loading", label: row.text });
  }
}
