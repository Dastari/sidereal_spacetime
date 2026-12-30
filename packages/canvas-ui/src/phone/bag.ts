import { partPurpose } from "@sidereal/content/part-purposes";
import { shipPart } from "@sidereal/content/ship-part-items";
import { mountTraceRange } from "@sidereal/sim/ship-defense";
import { gradeMark } from "@sidereal/content/material-stock";
import { iconPainter } from "../kit/display/icon";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import {
  inventoryPayloadKg,
  inventoryPlacement,
  type InventoryState,
  type InventoryItem as Item,
  type InventoryContainer as Box,
  type InventoryActions,
} from "../inventory";
import { itemDescription } from "../item-details";
import type { ItemAction } from "../item-actions";
import { contains, type Rect } from "../layout";
import { drawButton } from "../kit/display/button";
import { drawPlate } from "../kit/display/hud";
import { drawText, nameText } from "../kit/display/text";
import { frame } from "../kit/phone/frame";
import { thumbButton } from "../kit/phone/thumb";
import { local, scrollState, scrollView } from "../kit/overlays/parts";
import { palette, type CanvasUI } from "../toolkit";
import { rect } from "./play";

interface Bag {
  state: InventoryState;
  id: string;
  pending: boolean;
  warning: string;
  clear: () => void;
  close: () => void;
  open: (id: string) => void;
  actions: InventoryActions;
  entries: (item: Item) => ItemAction[];
  move: (item: Item, id: string) => void;
  art: (item: Item, r: Rect) => void;
  quick: (item: Item, i: number) => void;
}
export function bagSources(s: InventoryState) {
  const pack = s.items.find((i) => i.equipmentSlot === "back"),
    worn = new Set(s.items.filter((i) => i.equipmentSlot).map((i) => i.id));
  return s.containers
    .filter(
      (c) =>
        c.kind === "grid" &&
        (worn.has(c.parentItemId) || (!c.parentItemId && c.carried)),
    )
    .sort(
      (a, b) =>
        Number(b.parentItemId === pack?.id) -
        Number(a.parentItemId === pack?.id),
    );
}
const nav = (ui: CanvasUI) =>
  local(ui, "bag-page", () => ({
    focus: "",
    id: "",
    part: "",
    page: "",
    scroll: scrollState(),
    own: scrollState(),
    other: scrollState(),
    turn: false,
  }));
export function inspectWorn(ui: CanvasUI, item: Item) {
  const n = nav(ui);
  n.id = "character";
  n.focus = item.id;
  n.page = "details";
  n.scroll.offset = 0;
  ui.invalidate();
}
export function viewingWorn(ui: CanvasUI, state: InventoryState) {
  const n = nav(ui);
  if (n.id !== "character" || !n.page) return false;
  if (
    state.items.some(
      (i) => i.id === n.focus && i.equipmentSlot && itemDefinitionOf(i),
    )
  )
    return true;
  n.focus = n.page = "";
  return false;
}
export function backBag(ui: CanvasUI) {
  const n = nav(ui);
  if (n.id === "character" && n.page) {
    n.page = n.focus = "";
  } else if (n.page) {
    n.page = "";
    n.scroll.offset = 0;
  } else if (n.focus) n.focus = "";
  else return false;
  ui.invalidate();
  return true;
}
export function bag(ui: CanvasUI, p: Bag) {
  const { state: s, id, actions, warning } = p,
    n = nav(ui);
  const sources = bagSources(s),
    other = s.containers.find((c) => c.id === id),
    own = sources.find((c) => c.id === n.part) ?? sources[0];
  if (n.id !== id) {
    n.id = id;
    n.focus = n.page = "";
    n.own.offset = n.other.offset = 0;
  }
  const current = s.items.find(
      (i) =>
        i.id === n.focus &&
        (id === "character"
          ? !!i.equipmentSlot
          : [own?.id, other?.id].includes(i.containerId)),
    ),
    d = current && itemDefinitionOf(current);
  if (!current || !d) n.focus = n.page = "";
  const page = (key: string) => {
    n.page = key;
    n.scroll.offset = 0;
    ui.invalidate();
  };
  const area = frame(
    ui,
    {
      id: "phone-bag",
      title: n.page && d ? d.name : other ? "Storage" : "Inventory",
      headerActions: n.page
        ? []
        : [
            {
              id: "phone-worn",
              label: "Character",
              icon: iconPainter("user"),
              onActivate: () => p.open("character"),
            },
          ],
    },
    () => {
      if (!backBag(ui)) p.close();
    },
  );
  const busy = p.pending;
  const b = area.y + area.h,
    right = area.x + area.w;
  const act = (f: () => void) => () => {
    if (!busy) {
      n.focus = n.page = "";
      f();
      ui.invalidate();
    }
  };
  const show = (item: Item, detail = false) => {
    n.focus = item.id;
    n.turn = item.rotated;
    page(detail ? "details" : "");
  };
  const outside = !!other && current?.containerId === other.id;
  const destination = outside ? own : other;
  const entries = current ? p.entries(current) : [];
  const primary = entries.find((e) =>
    ["use-supply", "equip-item", "inspect-item", "manage-stack"].includes(e.id),
  );
  if (warning)
    drawButton(
      ui,
      "bag-warning",
      warning,
      rect(area.x, b - 48, area.w, 48),
      p.clear,
      { variant: "danger", fontSize: 15 },
    );
  const base = b - (warning ? 56 : 0);
  if (n.page && current && d) {
    const rows: ItemAction[] = [];
    if (n.page === "move") {
      for (const box of [other, ...sources])
        if (
          box &&
          !box.takeOnly &&
          box.id !== current.containerId &&
          box.parentItemId !== current.id
        )
          rows.push({
            id: "to-" + box.id,
            label: box.name,
            action: () => p.move(current, box.id),
          });
      const source = s.containers.find((c) => c.id === current.containerId);
      if (source && !source.takeOnly)
        rows.push({
          id: "place",
          label: "Place in " + source.name,
          action: () => {
            n.focus = current.id;
            page("place");
          },
        });
    } else if (n.page === "place") {
      const source = s.containers.find((c) => c.id === current.containerId)!;
      drawButton(
        ui,
        "turn-stack",
        "Rotate",
        rect(right - 116, base - 48, 116, 48),
        () => {
          n.turn = !n.turn;
          ui.invalidate();
        },
        { icon: "rotate-cw", selected: n.turn },
      );
      drawText(ui, "Choose a free position", area.x, base - 34, {
        size: 16,
        width: area.w - 126,
      });
      scrollView(
        ui,
        "places",
        { ...area, h: base - area.y - 58 },
        n.scroll,
        (r) => {
          const cols = Math.max(1, Math.floor((r.w + 8) / 62));
          let i = 0;
          for (let y = 0; y < source.height; y++)
            for (let x = 0; x < source.width; x++) {
              if (inventoryPlacement(s, current, source, x, y, n.turn))
                continue;
              drawButton(
                ui,
                "place-" + x + "-" + y,
                x + 1 + ", " + (y + 1),
                rect(
                  r.x + (i % cols) * 62,
                  r.y + Math.floor(i / cols) * 56,
                  54,
                  48,
                ),
                act(() =>
                  actions.moveItem({
                    itemId: current.id,
                    containerId: source.id,
                    x,
                    y,
                    rotated: n.turn,
                  }),
                ),
                { disabled: busy },
              );
              i++;
            }
          if (!i) drawText(ui, "No free position", r.x, r.y, { size: 16 });
          return Math.ceil(i / cols) * 56;
        },
      );
      return;
    } else {
      rows.push(
        ...entries.filter(
          (e) => e.id !== "rotate-item" && e.id !== "transfer-item",
        ),
      );
      if (!outside) {
        for (const i of [0, 1])
          rows.push({
            id: "quick-" + i,
            label: "Quick " + (i + 1),
            action: () => p.quick(current, i),
          });
        for (let i = 0; i < 5; i++)
          rows.push({
            id: "hot-" + i,
            label: "Slot " + (i + 1),
            action: () => actions.assignHotbar(i, current.id),
          });
      }
    }
    scrollView(
      ui,
      "item-orders",
      { ...area, h: base - area.y },
      n.scroll,
      (r) => {
        let dy = 0;
        if (n.page === "details") {
          p.art(current, rect(r.x, r.y, 60));
          // The phone shows prose without the desktop card's stat grid.
          const part = shipPart(d.id),
            purpose = part?.weapon && partPurpose(part, mountTraceRange),
            desc = purpose
              ? purpose.does + " " + itemDescription(d)
              : itemDescription(d),
            lines = ui.wrap(desc, r.w - 80, 15, "body");
          ui.paragraph(
            desc,
            rect(r.x + 76, r.y, r.w - 80, lines.length * 22),
            15,
          );
          dy = Math.max(76, lines.length * 22 + 12);
          drawText(
            ui,
            (current.quantity ?? 1) +
              " × " +
              d.massKg +
              " kg     " +
              d.width +
              " × " +
              d.height +
              " slots",
            r.x,
            r.y + dy,
            { size: 16, color: palette.blue },
          );
          dy += 32;
        }
        const cols = r.w >= 460 ? 3 : 2,
          w = (r.w + 8) / cols - 8;
        rows.forEach((e, i) =>
          drawButton(
            ui,
            "bag-" + e.id,
            e.label,
            rect(
              r.x + (i % cols) * (w + 8),
              r.y + dy + Math.floor(i / cols) * 60,
              w,
              52,
            ),
            act(e.action),
            {
              disabled: e.disabled || busy,
              reason: e.reason,
              variant: e.danger ? "danger" : "secondary",
              fontSize: 15,
            },
          ),
        );
        return dy + Math.ceil(rows.length / cols) * 60;
      },
    );
    return;
  }
  const tall = area.h > area.w,
    offset = current ? (tall ? 92 : 64) : 0,
    room = base - area.y - offset;
  const section = (second: boolean) =>
    rect(
      area.x + (second && !tall ? (area.w + 14) / 2 : 0),
      area.y + (second && tall ? (room + 14) / 2 : 0),
      other && !tall ? (area.w - 14) / 2 : area.w,
      other && tall ? (room - 14) / 2 : room,
    );
  const pane = (box: Box | undefined, second: boolean) => {
    const r = section(second),
      scroll = second ? n.other : n.own;
    if (!box) {
      drawText(ui, "No backpack", r.x, r.y, { size: 16 });
      return;
    }
    const items = s.items.filter((i) => i.containerId === box.id);
    const load = second ? inventoryPayloadKg(s, box) : s.carriedMassKg,
      cap = second ? box.maxMassKg : s.carryLimitKg;
    const bulk =
      second && actions.takeAll && !box.carried
        ? () => actions.takeAll?.(box.id)
        : !second &&
            other &&
            !other.takeOnly &&
            !other.carried &&
            actions.storeAll
          ? () => actions.storeAll?.(box.id, other.id)
          : undefined;
    const allW = r.w < 250 ? 78 : 104,
      titleW = r.w - (bulk ? allW + 8 : 0);
    if (!second && sources.length > 1)
      drawButton(
        ui,
        "bag-source",
        box.name,
        rect(r.x, r.y, titleW, 48),
        () => {
          n.part = sources[(sources.indexOf(box) + 1) % sources.length].id;
          scroll.offset = 0;
          n.focus = "";
          ui.invalidate();
        },
        { icon: "arrow-left-right" },
      );
    else {
      drawText(ui, nameText(box.name), r.x + 2, r.y + 2, {
        size: 18,
        width: titleW - 4,
      });
      drawText(
        ui,
        (load?.toFixed(1) ?? "–") + " / " + cap + " kg",
        r.x + 2,
        r.y + 25,
        { size: 15, width: titleW - 4, color: palette.blue },
      );
    }
    if (bulk)
      drawButton(
        ui,
        "bag-all-" + box.id,
        second ? "Take all" : "Store all",
        rect(r.x + r.w - allW, r.y, allW, 48),
        bulk,
        { disabled: busy || !items.length, fontSize: allW < 90 ? 14 : 16 },
      );
    const list = rect(r.x, r.y + 58, r.w, r.h - 58);
    if (!items.length) {
      drawPlate(ui, list, { passive: true });
      drawText(ui, "Empty", list.x + 14, list.y + 16, {
        size: 16,
        color: palette.muted,
      });
    }
    scrollView(ui, "bag-" + box.id, list, scroll, (view) => {
      const cols = Math.max(2, Math.floor((view.w + 8) / 98)),
        w = (view.w + 8) / cols - 8,
        h = Math.max(48, Math.min(78, list.h));
      items.forEach((item, i) => {
        const def = itemDefinitionOf(item),
          cell = rect(
            view.x + (i % cols) * (w + 8),
            view.y + Math.floor(i / cols) * (h + 8),
            w,
            h,
          );
        if (cell.y + h < list.y || cell.y > list.y + list.h) return;
        thumbButton(
          ui,
          "bag-item-" + item.id,
          nameText(
            (def?.name ?? item.definitionId) +
              gradeMark(item.definitionId, item.grade),
          ),
          "crate",
          cell,
          () => show(item),
          {
            hold: () => show(item, true),
            selected: item === current,
            picture: (r) => p.art(item, r),
            name: true,
          },
        );
        if ((item.quantity ?? 1) > 1)
          drawText(ui, "×" + item.quantity, cell.x + w - 5, cell.y + 4, {
            align: "right",
            size: 15,
            color: palette.gold,
          });
        const hit = ui.hits.at(-1)!;
        const cancel = hit.cancel;
        hit.drag = (_, dy) => {
          cancel?.();
          scroll.offset = Math.max(
            0,
            Math.min(scroll.limit, scroll.offset - dy),
          );
          ui.invalidate();
        };
        hit.drop = (x, y) => {
          cancel?.();
          const target = second ? own : other;
          if (
            target &&
            !busy &&
            !target.takeOnly &&
            contains(section(!second), x, y)
          )
            p.move(item, target.id);
        };
      });
      return Math.ceil(items.length / cols) * (h + 8) - 8;
    });
  };
  pane(own, false);
  if (other) pane(other, true);
  if (current && d) {
    const w = tall ? (area.w - 16) / 3 : Math.min(158, (area.w - 160) / 3);
    drawText(ui, nameText(d.name), area.x, base - (tall ? 84 : 36), {
      size: 17,
      width: tall ? area.w : area.w - 3 * w - 26,
    });
    const button = (i: number) =>
      rect(right - w - i * (w + 8), base - 48, w, 48);
    const run =
      destination && !destination.takeOnly
        ? () => p.move(current, destination.id)
        : undefined;
    drawButton(ui, "bag-move", "Move to", button(2), () => page("move"), {
      fontSize: 16,
    });
    drawButton(ui, "bag-details", "Details", button(1), () => page("details"), {
      fontSize: 16,
    });
    drawButton(
      ui,
      "bag-action",
      run ? (outside ? "Take" : "Store") : (primary?.label ?? "Actions"),
      button(0),
      run ? act(run) : primary ? act(primary.action) : () => page("details"),
      {
        disabled: busy || (!run && primary?.disabled),
        variant: "primary",
        fontSize: 16,
      },
    );
  }
}
