import { MEDICAL_MARK } from "@sidereal/content/station-medical-mark";
import { uiTheme } from "@sidereal/ui/theme";
import { drawFactionEmblem } from "../faction-emblem";
import { drawIcon, type KitIcon } from "../kit/display/icon";
import { drawText, textWidth } from "../kit/display/text";
import type { Rect } from "../layout";
import { type CanvasUI, palette, rgba } from "../toolkit";
import type { ScreenFit } from "./fit";
import type { ScreenLook } from "./themes";

export interface ScreenPage {
  readonly id: string;
  readonly title: string;
  readonly icon?: KitIcon | ((ui: CanvasUI, r: Rect, color: string) => void);
  readonly close?: () => void;
  readonly closeDisabled?: boolean;
  /** Seconds since the page began: the marks of the strip move along with it.
   * Left out on a page that somebody works with. */
  readonly t?: number;
}

/** The page as the screen shows it: the whole glass, a strip with the emblem,
 * the title and the way out, and below it the room for the page. */
export function drawScreenFrame(
  ui: CanvasUI,
  look: ScreenLook,
  fit: ScreenFit,
  page: ScreenPage,
): Rect {
  const { band } = look,
    c = ui.ctx,
    r = { x: 0, y: 0, w: ui.width, h: ui.height },
    strip = fit.low ? 42 : fit.far ? 64 : 54,
    edge = fit.low || fit.columns === 1 ? 14 : 22;
  drawScreenGround(ui, look, r);
  ui.panels.push(r);
  ui.hits.push({
    id: page.id + "-surface",
    label: page.title,
    rect: r,
    surface: true,
    skipTab: true,
    action: () => {},
  });
  const title = page.title.toUpperCase(),
    size = fit.low ? 19 : fit.far ? 28 : 22,
    leave = page.close ? Math.max(44, strip - 10) : 0,
    lead = look.emblem || page.icon ? strip - (fit.low ? 16 : 22) + 14 : 0,
    room = r.w - lead - edge * 2 - leave - 10,
    wide = lead + Math.min(room, textWidth(ui, title, size, "title")),
    // The narrow screen has no room for a form of its own.
    form = room > size * 14 ? band.form : undefined,
    plate = edge + wide + strip * 1.1;
  c.fillStyle = band.fill;
  if (form === "plate") {
    c.fillStyle = uiTheme.surface.inset;
    c.fillRect(0, 0, r.w, strip);
    c.fillStyle = band.fill;
    c.beginPath();
    c.moveTo(0, 0);
    if (uiTheme.frame.corner === "round") {
      c.lineTo(plate - strip * 0.5, 0);
      c.arc(
        plate - strip * 0.5,
        strip / 2,
        strip / 2,
        -Math.PI / 2,
        Math.PI / 2,
      );
    } else {
      c.lineTo(plate, 0);
      c.lineTo(plate - strip * 0.55, strip);
    }
    c.lineTo(0, strip);
    c.closePath();
    c.fill();
  } else c.fillRect(0, 0, r.w, strip);
  drawMark(ui, look, { x: 0, y: 0, w: r.w, h: strip }, page.t ?? 0);
  let x = form === "centre" ? (r.w - wide) / 2 : edge;
  const mark = strip - (fit.low ? 16 : 22),
    markY = (strip - mark) / 2;
  if (look.emblem) {
    drawEmblem(ui, look, { x, y: markY, w: mark, h: mark });
    x += mark + 14;
  } else if (page.icon) {
    const at = { x, y: markY, w: mark, h: mark };
    if (typeof page.icon === "function") page.icon(ui, at, band.ink);
    else drawIcon(ui, at, page.icon, { color: band.ink });
    x += mark + 12;
  }
  drawText(ui, title, x, (strip - size) / 2, {
    size,
    face: "title",
    color: band.ink,
    width: Math.min(room, r.w - x - edge - leave - 10) + 1,
  });
  if (page.close) {
    const at = {
      x: r.w - edge - leave + 6,
      y: (strip - leave + 8) / 2,
      w: leave,
      h: leave - 8,
    };
    ui.button(page.id + "-close", "", at, page.close, {
      variant: "secondary",
      disabled: page.closeDisabled,
      description: "Leave the screen",
      content: ({ style, offset }) => {
        const [cx, cy, arm] = [at.x + at.w / 2, at.y + at.h / 2 + offset, 6.5];
        c.beginPath();
        c.moveTo(cx - arm, cy - arm);
        c.lineTo(cx + arm, cy + arm);
        c.moveTo(cx + arm, cy - arm);
        c.lineTo(cx - arm, cy + arm);
        c.strokeStyle = style.text;
        c.lineWidth = 2.5;
        c.stroke();
      },
    });
  }
  const top = strip + (fit.low ? 10 : 16),
    foot = fit.low ? 10 : 16;
  return {
    x: edge,
    y: top,
    w: Math.max(1, r.w - edge * 2),
    h: Math.max(1, r.h - top - foot),
  };
}

/** What lies behind a page. */
export function drawScreenGround(ui: CanvasUI, look: ScreenLook, r: Rect) {
  const c = ui.ctx,
    { surface } = uiTheme;
  const ground = c.createLinearGradient(0, r.y, 0, r.y + r.h);
  ground.addColorStop(0, surface.panelTop);
  ground.addColorStop(0.42, surface.panel);
  ground.addColorStop(1, surface.panelBottom);
  c.fillStyle = ground;
  c.fillRect(r.x, r.y, r.w, r.h);
  if (look.tube) {
    // One path, so that the lines cost a single call.
    c.fillStyle = rgba(palette.blue, 0.05);
    c.beginPath();
    for (let y = r.y; y < r.y + r.h; y += 4) c.rect(r.x, y, r.w, 1.5);
    c.fill();
  }
}

/** The marks of a faction along the strip. */
function drawMark(ui: CanvasUI, { band }: ScreenLook, r: Rect, t: number) {
  const c = ui.ctx,
    bottom = r.y + r.h;
  c.save();
  c.beginPath();
  c.rect(r.x, r.y, r.w, r.h + 4);
  c.clip();
  c.fillStyle = c.strokeStyle = band.markColor;
  c.beginPath();
  switch (band.mark) {
    case "line":
      c.rect(r.x, bottom - 3, r.w, 4);
      // A longer light runs along the line.
      if (t) c.rect(((t * 60) % (r.w * 1.3)) - r.w * 0.15, bottom - 6, 90, 4);
      break;
    case "bars":
      c.rect(r.x, bottom - 3, r.w, 3);
      c.rect(r.x, bottom - 8, r.w, 2);
      if (t)
        for (let i = 0; i < 3; i++)
          c.rect(r.w - 60 - i * 26 - ((t * 18) % 26), r.y + 8, 12, r.h - 22);
      break;
    case "checks": {
      const cell = r.h / 9;
      const by = (t * cell) % (cell * 2);
      for (let i = -2; i * cell < r.w; i++)
        c.rect(
          i * cell + by,
          bottom - (2 - (Math.abs(i) % 2)) * cell,
          cell,
          cell,
        );
      break;
    }
    case "studs":
      c.rect(r.x, bottom - 3, r.w, 4);
      for (const x of [6, r.w - 6])
        for (const y of [r.y + 7, bottom - 10]) {
          c.moveTo(x + 2.5, y);
          c.arc(x, y, 2.5, 0, Math.PI * 2);
        }
      break;
    case "facets":
      for (let i = 0; i < 7; i++) {
        const x = r.w * (0.05 + i * 0.145),
          w = (14 + ((i * 29) % 34)) * (1 + 0.25 * Math.sin(t * 0.8 + i * 2));
        c.moveTo(x, bottom);
        c.lineTo(x + w, r.y + ((i * 17) % r.h) * 0.6);
        c.lineTo(x + w * 1.5, bottom);
        c.closePath();
      }
      c.globalAlpha = 0.42;
      break;
    case "scratches":
      for (let i = 0; i < 9; i++) {
        const x = r.w * (0.45 + ((i * 0.173) % 0.5)),
          y = r.y + ((i * 37) % (r.h - 8)) + 3,
          w = 18 + ((i * 41) % 60);
        c.moveTo(x, y + 3);
        c.lineTo(x + w, y);
        c.lineTo(x + w - 5, y + 2);
        c.lineTo(x + 6, y + 4);
        c.closePath();
      }
      c.rect(r.x, bottom - 2, r.w, 2);
      c.globalAlpha = 0.75;
      break;
  }
  c.fill();
  c.restore();
}

export function drawEmblem(ui: CanvasUI, look: ScreenLook, r: Rect) {
  if (!look.emblem) return;
  if (look.emblem !== "medical")
    return drawFactionEmblem(ui, r, look.emblem, look.band.ink);
  const c = ui.ctx;
  c.fillStyle = look.band.ink;
  c.beginPath();
  for (const shape of MEDICAL_MARK) {
    shape.forEach(([x, y], i) =>
      c[i ? "lineTo" : "moveTo"](
        r.x + (r.w * (1 + x)) / 2,
        r.y + (r.h * (1 - y)) / 2,
      ),
    );
    c.closePath();
  }
  c.fill();
}
