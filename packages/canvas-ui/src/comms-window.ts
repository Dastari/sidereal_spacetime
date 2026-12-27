/**
 * Who can be called from the helm now: stations, outposts and gates, the nearest first. A row selects
 * that place, as a click on it in space does, and its own window has everything that can be asked of it.
 */
import { helmStripRect } from "./helm-strip";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { drawText, nameText, type KitTone } from "./kit/display/text";
import { drawListRow } from "./kit/data/list-row";
import { scrollState, scrollView } from "./kit/overlays/parts";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";
import { WIDE_ROOM } from "./input/touch-controls";
import { around, WindowStack } from "./windows";

export interface CommsContact {
  /** The key it is selected by. */
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly icon: KitIcon;
  readonly range: string;
  /** Its berths or its state, in a few words. */
  readonly state?: {
    readonly text: string;
    readonly tone: Exclude<KitTone, "accent">;
  };
}
export interface CommsActions {
  contacts(): readonly CommsContact[];
  /** False: it is out of reach by now. */
  select(id: string): boolean;
}

const ID = "comms",
  TOP = 52,
  PAD = 16,
  WIDTH = 340;
const who = (contacts: readonly CommsContact[]) =>
  contacts.map(({ id, state }) => id + (state?.text ?? "")).join("|");

/** In the low window above the stick of a phone. */
const LOW_ROW = 46;
const rowHeight = (ui: CanvasUI) => (ui.pointerType === "touch" ? 56 : 48);
/** Everybody who answers, or that nobody does. Returns the height. */
export function drawCommsRows(
  ui: CanvasUI,
  r: Rect,
  contacts: readonly CommsContact[],
  choose: (id: string) => void,
  columns = 1,
) {
  if (!contacts.length) {
    drawText(ui, "No station or gate is in range.", r.x, r.y + 4, {
      size: 16,
      color: palette.muted,
      width: r.w,
    });
    return 28;
  }
  const h = columns > 1 ? LOW_ROW : rowHeight(ui),
    w = (r.w - (columns - 1) * 12) / columns;
  contacts.forEach(({ id, name, kind, icon, range, state }, i) =>
    drawListRow(
      ui,
      "comms-" + id,
      {
        x: r.x + (i % columns) * (w + 12),
        y: r.y + Math.floor(i / columns) * h,
        w,
        h,
      },
      {
        title: nameText(name),
        detail: state ? `${kind} · ${state.text}` : kind,
        icon: (ui, r, color) => drawIcon(ui, r, icon, { color }),
        iconTone: state?.tone,
        meta: range,
        onPress: () => choose(id),
      },
    ),
  );
  return Math.ceil(contacts.length / columns) * h;
}

export function createCommsWindow(
  ui: CanvasUI,
  actions: () => CommsActions | undefined,
) {
  const stack = new WindowStack(ui),
    scroll = scrollState();
  let list: { at: Rect; ranges: string; read: number } | undefined;
  const isOpen = () => stack.windows.length > 0;
  const read = () => actions()?.contacts() ?? [];
  const ranges = (contacts: readonly CommsContact[]) =>
    contacts.map(({ range }) => range).join("|");
  const close = () => {
    stack.close(ID);
    list = undefined;
    ui.invalidate();
  };
  return {
    isOpen,
    close,
    bounds: () => stack.windows[0]?.rect,
    /** The Comms button. With one place in range there is nothing to choose, so its window opens
     * at once. */
    toggle() {
      if (isOpen()) return close();
      const contacts = read();
      if (contacts.length === 1 && actions()!.select(contacts[0]!.id)) return;
      scroll.offset = 0;
      const strip = helmStripRect(ui.width, ui.pointerType === "touch"),
        y = strip.y + strip.h + 10;
      stack.open(ID, { x: 8, y, w: WIDTH, h: 200 }, undefined, y);
      ui.invalidate();
    },
    /** Changes when more than the distances must be painted. These get their own small repaint,
     * twice a second at most. */
    revision() {
      if (!isOpen()) return "";
      const contacts = read(),
        now = performance.now();
      if (list && now - list.read >= 500) {
        list.read = now;
        if (ranges(contacts) !== list.ranges) ui.invalidatePart(list.at);
      }
      return "comms:" + who(contacts);
    },
    scroll(delta: number, x?: number, y?: number) {
      if (x === undefined || y === undefined || !stack.at(x, y)) return false;
      scroll.offset = Math.max(
        0,
        Math.min(scroll.limit, scroll.offset + delta),
      );
      ui.invalidate();
      return true;
    },
    /** `room`: where it may stand while thumbs steer. */
    draw(room?: Rect) {
      const pane = stack.windows[0];
      if (!pane) return;
      const contacts = read(),
        columns = room && room.w >= WIDE_ROOM ? 2 : 1,
        row = columns > 1 ? LOW_ROW : rowHeight(ui),
        foot = columns > 1 ? 4 : PAD;
      const bounds = room
        ? around(room)
        : ui.height < 560
          ? { x: 0, y: 0, w: ui.width, h: ui.height - 90 }
          : undefined;
      stack.resize(ID, {
        w: room?.w ?? WIDTH,
        h: Math.min(
          room?.h ?? 480,
          TOP +
            foot +
            (contacts.length ? Math.ceil(contacts.length / columns) * row : 44),
        ),
      });
      stack.clamp(ui.width, ui.height, bounds);
      const r = pane.rect;
      ui.windowFrame(
        ID,
        "Comms",
        r,
        true,
        (dx, dy) => {
          stack.move(ID, dx, dy, ui.width, ui.height, bounds);
          ui.invalidate();
        },
        close,
        { touch: ui.pointerType === "touch" },
      );
      const body = {
        x: r.x + PAD,
        y: r.y + TOP,
        w: r.w - PAD * 2,
        h: r.h - TOP - foot,
      };
      list = {
        at: body,
        ranges: ranges(contacts),
        read: performance.now(),
      };
      if (!contacts.length) drawCommsRows(ui, body, contacts, () => {});
      else
        scrollView(ui, ID, body, scroll, (view) =>
          drawCommsRows(
            ui,
            view,
            contacts,
            (id) => {
              if (actions()?.select(id)) close();
            },
            columns,
          ),
        );
    },
  };
}
