/** What stands over a page while the station or the machine does what was asked: what it
 * is, and a light that runs, so that nobody presses again. */
import { uiTheme } from "@sidereal/ui/theme";
import { clampLines, drawText } from "../kit/display/text";
import { drawButton } from "../kit/display/button";
import type { Rect } from "../layout";
import { type CanvasUI, palette, rgba } from "../toolkit";
import { toneOn } from "./parts";
import { drawArt, type ScreenArt, type ScreenKeyButton } from "./sheet";

export interface ScreenWait {
  readonly title: string;
  readonly text?: string;
  readonly art?: ScreenArt;
  /** To stop it, where one can. */
  readonly key?: ScreenKeyButton;
}
/** An answer that comes sooner needs no dialog. */
export const WAIT_AFTER_MS = 350;
const STEP_MS = 220,
  LAMPS = 12,
  AIR = 16;

export function drawWait(ui: CanvasUI, r: Rect, p: ScreenWait) {
  const c = ui.ctx,
    ground = uiTheme.surface.panel,
    w = Math.min(r.w - 16, 400),
    // A narrow glass needs its width for the words.
    narrow = w < 330,
    mark = p.art && !narrow ? 52 : 0,
    most = narrow ? 3 : 2,
    side = mark ? mark + 14 : 0,
    inner = w - AIR * 2,
    title = clampLines(ui, p.title, inner - side, most, 24, "label").lines,
    text = p.text
      ? clampLines(ui, p.text, inner - side, most, 16, "label").lines
      : [],
    words = Math.max(mark, title.length * 27 + text.length * 20),
    h = AIR * 2 + words + 12 + 12 + (p.key ? 54 : 0),
    box = { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h };
  // The page stays there, but it is not its turn.
  c.fillStyle = rgba(ground, 0.78);
  c.fillRect(r.x - 40, r.y - 6, r.w + 80, r.h + 40);
  c.fillStyle = ground;
  c.fillRect(box.x, box.y, box.w, box.h);
  ui.panels.push(box);
  c.fillStyle = palette.blue;
  c.fillRect(box.x, box.y, box.w, 5);
  c.strokeStyle = palette.blue;
  c.lineWidth = 2;
  c.strokeRect(box.x + 1, box.y + 1, box.w - 2, box.h - 2);
  const x = box.x + AIR,
    y = box.y + AIR;
  if (p.art && mark)
    drawArt(ui, { x, y, w: mark, h: mark }, p.art, toneOn("none", ground, 3));
  title.forEach((line, i) =>
    drawText(ui, line, x + side, y + i * 27, { size: 24, width: inner - side }),
  );
  text.forEach((line, i) =>
    drawText(ui, line, x + side, y + title.length * 27 + i * 20, {
      ...{ size: 16, color: palette.muted, width: inner - side },
    }),
  );
  const still = ui.still(),
    at = still ? -1 : Math.floor(performance.now() / STEP_MS) % LAMPS,
    pitch = inner / LAMPS;
  for (let i = 0; i < LAMPS; i++) {
    const behind = (at - i + LAMPS) % LAMPS;
    c.fillStyle = rgba(
      palette.blue,
      still ? 0.6 : behind > 2 ? 0.25 : 1 - behind / 4,
    );
    c.fillRect(x + i * pitch, y + words + 12, pitch - 4, 10);
  }
  if (!still) ui.wake(STEP_MS);
  if (p.key)
    drawButton(
      ui,
      p.key.id,
      p.key.label,
      { x, y: y + words + 34, w: inner, h: 42 },
      p.key.run,
      { ...{ part: "action", icon: p.key.icon }, disabled: p.key.disabled },
    );
}
