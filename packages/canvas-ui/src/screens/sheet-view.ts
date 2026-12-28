/** Makes a page of a screen out of plain sheets: which page of the tiles is open, the
 * frame around it, and the way back. */
import type { CanvasUI } from "../toolkit";
import { drawScreenFrame } from "./frame";
import type { ScreenView } from "./glass";
import type { RoomPage } from "./room";
import { drawWait, WAIT_AFTER_MS } from "./wait";
import { dealBeside, drawSheet, type ScreenSheet } from "./sheet";

/** What a place in the game offers on a screen. */
export interface ScreenSource {
  /** For whoever uses the screen. */
  sheet(): ScreenSheet;
  /** One step back in it. False: this is the first page. */
  back?(): boolean;
  /** For everybody else in the room: only what they may all see. */
  room(): RoomPage;
  /** Something moves in the sheet: milliseconds until the next picture. */
  wake?(): number | undefined;
}

const LINE_MS = 70;
export function createSheetView(
  source: ScreenSource,
  leave: () => void,
  /** A text screen has typed another line: called while it is painted. */
  line?: () => void,
): ScreenView {
  let id = "",
    page = 0,
    pages = 1,
    began = 0,
    lines = 0,
    /** On a narrow glass what is chosen in a list has a page of its own. */
    near = false,
    apart = false,
    /** Since when an answer is awaited. */
    waits: number | undefined,
    ui: CanvasUI | undefined;
  const turn = (next: number) => {
    page = Math.min(pages - 1, Math.max(0, next));
    began = performance.now();
    lines = 0;
    ui?.invalidate();
  };
  const step = (next: boolean) => {
    near = next;
    ui?.invalidate();
  };
  /** The list first, then what is chosen in it. */
  const stepOf = ({ table, deal, keys, ...sheet }: ScreenSheet): ScreenSheet =>
    near
      ? { ...sheet, deal, keys, back: () => step(false) }
      : {
          ...sheet,
          table: {
            ...table!,
            rows: table!.rows.map((row) => ({
              ...{ ...row, chosen: false },
              run: () => {
                row.run?.();
                step(true);
              },
            })),
          },
        };
  return {
    draw(on, look) {
      ui = on;
      const all = source.sheet(),
        // Neither beside the picture nor under it is much room.
        whole =
          all.small && on.width < 300 && on.height < 300
            ? { ...all, ...all.small }
            : all;
      let sheet = whole;
      if (sheet.id !== id) {
        id = sheet.id;
        near = false;
        page = lines = 0;
        began = performance.now();
      }
      const room = drawScreenFrame(on, look, {
        ...{ id: "screen", title: sheet.title, icon: sheet.icon, close: leave },
        ...{ through: sheet.through, short: sheet.short },
        ...{ tabs: sheet.tabs, purse: sheet.purse },
      });
      const framed = on.hits.length;
      apart = !!sheet.table && !!sheet.deal && !dealBeside(room);
      if (apart) sheet = stepOf(sheet);
      // A text screen types its lines, eight at the most.
      const typed =
        look.text && !on.reducedMotion()
          ? 1 + Math.floor((performance.now() - began) / LINE_MS)
          : Infinity;
      const shown = (count: number, of: number) => {
        if (typed === Infinity) return;
        if (count < of) on.wake(LINE_MS);
        for (; lines < count; lines++) line?.();
      };
      pages = drawSheet(on, room, sheet, {
        ...{ page: apart && near ? 0 : page, turn, typed, shown },
      });
      if (!(apart && near)) page = Math.min(page, pages - 1);
      if (!all.wait) waits = undefined;
      else {
        waits ??= performance.now();
        // Nothing under it can be pressed, from the first moment.
        on.hits.length = framed;
        const left = waits + WAIT_AFTER_MS - performance.now();
        if (left > 0) on.wake(left);
        else drawWait(on, room, all.wait);
      }
      const wake = source.wake?.();
      if (wake !== undefined) on.wake(wake);
    },
    /** The wheel turns pages; there is nothing to scroll. */
    scroll(delta) {
      if (pages < 2 || !delta) return false;
      turn(page + Math.sign(delta));
      return true;
    },
    close() {
      if (!apart || !near) return !!source.back?.();
      step(false);
      return true;
    },
    revision: () => JSON.stringify(source.sheet()),
  };
}
