import type { ScreenTheme } from "@sidereal/content/world-screens";
import { withSkin } from "@sidereal/ui/theme";
import { drawButton } from "../kit/display/button";
import { alpha, drawText } from "../kit/display/text";
import { drawIcon } from "../kit/display/icon";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import { drawDoubleLine, drawScreenGround, drawStrip } from "./frame";
import { pageLook } from "./page-themes";

export interface KeypadState {
  digits: string;
  saved: boolean;
}
/** An inline device page. Keep the monitor's skin inside its glass, including
 * the number buttons. An already learned code never reaches this canvas. */
export function drawKeypad(
  ui: CanvasUI,
  r: Rect,
  id: string,
  state: KeypadState,
  options: {
    theme: ScreenTheme;
    status: string;
    grade: number;
    known: boolean;
    pending?: boolean;
    submit: (digits?: string) => void;
  },
) {
  const look = pageLook(options.theme);
  if (!options.known) state.saved = false;
  withSkin(look.skin, () => {
    const c = ui.ctx;
    c.save();
    c.beginPath();
    c.rect(r.x, r.y, r.w, r.h);
    c.clip();
    drawScreenGround(ui, look, r);
    const strip = 30;
    drawStrip(
      ui,
      look,
      { ...r, h: strip },
      { title: "Access control", edge: 10, size: 15, cursor: true },
    );
    if (look.text)
      drawDoubleLine(ui, {
        x: r.x + 3,
        y: r.y + strip + 3,
        w: r.w - 6,
        h: r.h - strip - 6,
      });
    const gutter = 12,
      gap = 5;
    const kw = Math.min(215, Math.floor(r.w * 0.52)),
      offset = r.x + r.w - gutter - kw;
    const left = r.x + gutter,
      lw = offset - left - 9,
      mid = left + lw / 2;
    const top = r.y + strip + gutter,
      kh = r.h - strip - gutter * 2;
    const h = (kh - 3 * gap) / 4,
      w = (kw - 2 * gap) / 3;
    const granted = ["Ready to sign in", "Released", "Ready to open"].includes(
      options.status,
    );
    const tone = granted ? palette.green : palette.blue;
    const words = (
      value: string,
      y: number,
      size: number,
      color = palette.text,
    ) =>
      drawText(ui, value, mid, y, {
        size,
        color,
        align: "center",
        width: lw,
        least: 11,
      });
    const mark = Math.min(36, kh * 0.19);
    if (look.text) words(granted ? "[ OPEN ]" : "[ LOCK ]", top + 6, 17, tone);
    else
      drawIcon(
        ui,
        { x: mid - mark / 2, y: top + 1, w: mark, h: mark },
        granted ? "unlock" : "lock",
        { color: tone },
      );
    words(
      "GRADE " + String(options.grade).padStart(2, "0"),
      top + kh * 0.23,
      13,
      palette.muted,
    );
    words(options.status.toUpperCase(), top + kh * 0.33, 17, tone);
    const count = state.saved ? 6 : state.digits.length;
    words(
      Array.from({ length: 6 }, (_, i) =>
        i < count ? (look.text ? "*" : "●") : "_",
      ).join(" "),
      top + kh * 0.5,
      17,
    );
    const change = () => ui.invalidate();
    const ready = options.known && count === 6 && !options.pending;
    if (options.known) {
      drawButton(
        ui,
        id + "-saved",
        "Saved code",
        { x: left, y: top + kh - 44, w: lw, h: 44 },
        () => {
          state.digits = "";
          state.saved = !state.saved;
          change();
        },
        {
          selected: state.saved,
          disabled: options.pending,
          fontSize: 14,
          variant: "secondary",
        },
      );
    } else words("No saved code", top + kh - 32, 14, palette.muted);
    const keys = [
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
      "9",
      "CLR",
      "0",
      "OK",
    ];
    keys.forEach((key, i) => {
      const submit = key === "OK",
        reset = key === "CLR";
      const box = {
        x: offset + (i % 3) * (w + gap),
        y: top + Math.floor(i / 3) * (h + gap),
        w,
        h,
      };
      const label = key;
      drawButton(
        ui,
        id + "-" + key,
        label,
        box,
        () => {
          if (submit) {
            if (!ready) return;
            options.submit(state.saved ? undefined : state.digits);
            state.digits = "";
            state.saved = false;
          } else if (reset) {
            state.digits = "";
            state.saved = false;
          } else {
            state.digits = (state.saved ? "" : state.digits) + key;
            state.saved = false;
          }
          change();
        },
        {
          disabled:
            options.pending ||
            (submit ? !ready : !reset && !state.saved && count >= 6),
          variant: submit ? "primary" : "secondary",
          fontSize: key.length > 1 ? 14 : 17,
          description: submit ? "Submit code" : reset ? "Clear input" : key,
        },
      );
    });
    if (look.tube) {
      c.fillStyle = alpha("#000000", 0.18);
      for (let y = top; y < r.y + r.h; y += 4) c.fillRect(r.x, y, r.w, 1);
    }
    c.restore();
  });
}
