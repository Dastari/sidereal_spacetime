import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { textWidth } from "../display/text";
import { drawLines, wrapLines } from "./paint";
import { createVirtualList } from "./virtual-list";

export interface ChatEntry {
  readonly id: string;
  readonly label: string;
  readonly text: string;
  readonly color: string;
  readonly selectable: boolean;
  /** Optional measured, interactive text. The plain text remains the accessible name. */
  readonly content?: (width: number) => {
    height: number;
    draw: (id: string, x: number, y: number, viewport: Rect) => void;
  };
}

/** A plain-text log. Also break long words, including URLs, without
 * interpreting marks or giving a message any controls of its own. */
function lines(ui: CanvasUI, text: string, width: number) {
  return wrapLines(ui, text, width, 16, "body").flatMap((word) => {
    if (textWidth(ui, word, 16, "body") <= width) return [word];
    const parts: string[] = [];
    let part = "";
    for (const ch of word) {
      if (part && textWidth(ui, part + ch, 16, "body") > width) {
        parts.push(part);
        part = "";
      }
      part += ch;
    }
    return [...parts, part];
  });
}
export function createChatLog(ui: CanvasUI, id: string) {
  const list = createVirtualList<ChatEntry>(ui, id, {
    label: "Chat history",
    anchor: "end",
    keepPlace: "always",
    shade: false,
  });
  const pitch = 21;
  return {
    get behind() {
      return list.area.limit.y - list.area.y > 2;
    },
    latest: () => list.area.toEnd(),
    draw(
      r: Rect,
      items: readonly ChatEntry[],
      pick: (line: ChatEntry) => void,
    ) {
      list.draw(r, {
        items,
        keyOf: (item) => item.id,
        labelOf: (item) => item.label + " " + item.text,
        rowHeight: (item, _i, w) =>
          29 +
          (item.content?.(w - 20).height ??
            lines(ui, item.text, w - 20).length * pitch),
        isHeading: (item) => !item.selectable,
        activateOnClick: true,
        onActivate: (item) => {
          if (item.selectable) pick(item);
        },
        render(item, row, state) {
          const x = row.x + 10,
            w = row.w - 20;
          ui.text(item.label, x, row.y + 4, ui.phone ? 14 : 13, item.color, w);
          if (item.content)
            return item
              .content(w)
              .draw(id + ":" + item.id + "/body", x, row.y + 23, r);
          drawLines(
            ui,
            lines(ui, item.text, w),
            x,
            row.y + 23,
            w,
            16,
            state.hovered ? item.color : palette.text,
            "body",
            pitch,
          );
        },
      });
    },
  };
}
