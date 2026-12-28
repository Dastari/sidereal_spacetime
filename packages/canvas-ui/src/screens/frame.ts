import { MEDICAL_MARK } from "@sidereal/content/station-medical-mark";
import { uiTheme } from "@sidereal/ui/theme";
import { firstReadable } from "@sidereal/ui/theme-builds";
import { drawFactionEmblem } from "../faction-emblem";
import { drawButton } from "../kit/display/button";
import { drawText, textWidth } from "../kit/display/text";
import type { Rect } from "../layout";
import { type CanvasUI, palette, rgba } from "../toolkit";
import { drawArt, type ScreenArt } from "./sheet";
import type { ScreenLook } from "./themes";

export interface ScreenPage {
  readonly id: string;
  readonly title: string;
  readonly short?: string;
  readonly icon?: ScreenArt;
  readonly close: () => void;
  /** Other pages of the same place, as a part of the strip. */
  readonly tabs?: readonly ScreenTab[];
  /** What one has to spend, beside the way out. */
  readonly purse?: string;
  /** Nothing is painted where the page has nothing. */
  readonly through?: boolean;
}
export interface ScreenTab {
  readonly id: string;
  readonly label: string;
  readonly chosen?: boolean;
  readonly run: () => void;
}
/** Height of a painted edge in a strip. */
const HAZARD = 0.17;
const STRIP = 40,
  EDGE = 12,
  LEAVE = 52;

/** The part of the title strip clear of the close button. */
export const screenTitle = (ui: CanvasUI) => ({
  x: 0,
  y: 0,
  w: ui.width - LEAVE,
  h: STRIP,
});

/** The page in use: the whole glass, a strip with the emblem, the title and the way
 * out, and below it the room for the page. */
export function drawScreenFrame(
  ui: CanvasUI,
  look: ScreenLook,
  page: ScreenPage,
): Rect {
  const r = { x: 0, y: 0, w: ui.width, h: ui.height };
  if (!page.through) drawScreenGround(ui, look, r);
  if (look.text)
    drawDoubleLine(ui, { x: 4, y: STRIP + 4, w: r.w - 8, h: r.h - STRIP - 8 });
  ui.panels.push(r);
  ui.hits.push({
    ...{ id: page.id + "-surface", label: page.title, rect: r },
    ...{ surface: true, skipTab: true, action: () => {} },
  });
  const tabs = page.tabs ?? [],
    // The sign of the page stays; tabs and money go before its name.
    held = r.w - LEAVE - 40,
    wide = tabs.map(({ label }) => Math.ceil(textWidth(ui, label, 18)) + 24),
    sum = (of: readonly number[]) => of.reduce((n, w) => n + w + 3, 0),
    // No other way leads to what a tab shows: on the narrowest glass even the sign goes
    // for them.
    bare = sum(wide) > held,
    room = r.w - LEAVE - tabs.length * 3,
    air = sum(wide.map((w) => w + 8)) <= held ? 8 : 0,
    tabW = wide.map((w) =>
      bare ? (w * room) / (sum(wide) - tabs.length * 3) : w + air,
    ),
    purse = page.purse ? textWidth(ui, page.purse, 18) + 20 : 0,
    shownTabs = sum(tabW),
    shownPurse = purse && shownTabs + purse <= held ? purse : 0,
    leave = LEAVE + shownTabs + shownPurse;
  // What lies behind the end of the strip.
  const over = drawStrip(
    ui,
    bare ? { ...look, emblem: undefined } : look,
    { ...r, h: STRIP },
    {
      ...{ title: page.title, short: page.short },
      icon: bare ? undefined : page.icon,
      ...{ size: 20, edge: EDGE, leave, cursor: true },
    },
  );
  let x = r.w - leave;
  if (shownTabs) {
    // The strip opens, and the tabs stand in it as blocks of their own. Outlined ones stand
    // on it, clear of its line.
    const lined = uiTheme.build.tab === "outline";
    if (!lined) {
      ui.ctx.fillStyle = uiTheme.surface.panel;
      ui.ctx.fillRect(x, 0, shownTabs, STRIP);
    }
    tabs.forEach((tab, i) => {
      drawButton(
        ui,
        "tab-" + tab.id,
        tab.label,
        {
          ...{ x: x + 3, w: tabW[i]! },
          ...(lined ? { y: 3, h: STRIP - 7 } : { y: 0, h: STRIP }),
        },
        tab.run,
        {
          ...{ part: "tab", fontSize: bare ? 16 : 18, selected: tab.chosen },
          a11y: { role: "tab", selected: tab.chosen },
        },
      );
      x += tabW[i]! + 3;
    });
    if (!lined) {
      ui.ctx.fillStyle = uiTheme.surface.panel;
      ui.ctx.fillRect(x, 0, 3, STRIP);
    }
  }
  // Clear of the marks of a strip that lie behind its words.
  if (shownPurse && look.band.mark === "facets") {
    ui.ctx.fillStyle = look.band.fill;
    ui.ctx.fillRect(r.w - LEAVE - shownPurse, 0, shownPurse, STRIP);
  }
  if (shownPurse)
    drawText(ui, page.purse!, r.w - LEAVE - 8, (STRIP - 18) / 2, {
      ...{
        size: 18,
        align: "right",
        color: firstReadable([look.band.ink, palette.text], over, 3),
      },
    });
  const own = uiTheme.build.close === "outline";
  drawButton(
    ui,
    page.id + "-close",
    "",
    own
      ? { x: r.w - 50, y: 3, w: 46, h: STRIP - 7 }
      : // The whole end of the strip, down to its line.
        {
          ...{ x: r.w - LEAVE, y: 0, w: LEAVE },
          h:
            STRIP -
            (look.band.mark === "line"
              ? 4
              : look.band.mark === "hazard"
                ? STRIP * HAZARD
                : 0),
        },
    page.close,
    {
      ...{ icon: "close", description: "Leave the screen" },
      ...{ part: "close", over },
    },
  );
  // Clear of the frame of a text screen.
  const top = look.text ? 14 : 10;
  return {
    ...{ x: EDGE, y: STRIP + top, w: r.w - EDGE * 2 },
    h: r.h - STRIP - top - EDGE,
  };
}

/** The strip in the colours and the form of the owner. Says the colour behind its
 * end. */
export function drawStrip(
  ui: CanvasUI,
  look: ScreenLook,
  r: Rect,
  p: {
    title: string;
    /** Where the whole title has no room. */
    short?: string;
    icon?: ScreenArt;
    size: number;
    edge: number;
    /** Room for the way out. */
    leave?: number;
    /** Somebody types here: only on a text screen. */
    cursor?: boolean;
    /** Seconds since the page began: the marks move along with it. Left out on a
     * page that somebody works with. */
    t?: number;
  },
): string {
  const { band } = look,
    c = ui.ctx,
    mark = look.emblem || p.icon ? r.h * 0.68 : 0,
    lead = mark ? mark + p.edge * 0.8 : 0,
    room =
      r.w -
      lead -
      p.edge * 2 -
      (p.leave ?? 0) -
      (look.text && p.cursor ? p.size * 0.8 : 0),
    whole = p.title.toUpperCase(),
    title =
      p.short &&
      textWidth(ui, whole, Math.min(p.size, ui.screen?.least ?? p.size)) > room
        ? p.short.toUpperCase()
        : whole,
    // The wide letters of titles, or the usual ones where those have no room.
    face = textWidth(ui, title, p.size, "title") <= room ? "title" : "label",
    least = ui.screen?.least ?? p.size,
    size =
      textWidth(ui, title, p.size, face) <= room
        ? p.size
        : Math.min(p.size, least),
    fits = textWidth(ui, title, size, face) <= room,
    wide = lead + (fits ? textWidth(ui, title, size, face) : 0),
    // A narrow glass has no room for a form of its own.
    form = r.w - (p.leave ?? 0) > wide + r.h * 2 ? band.form : undefined,
    plate = p.edge + wide + r.h * 1.1,
    bottom = r.y + r.h,
    // Checks stand under the letters, not behind them.
    middle =
      r.y +
      (r.h -
        (band.mark === "checks"
          ? r.h / 4
          : band.mark === "hazard"
            ? r.h * HAZARD
            : 2)) /
        2;
  c.fillStyle = band.fill;
  const end = form === "plate" ? uiTheme.surface.inset : band.fill;
  if (form === "plate") {
    c.fillStyle = end;
    c.fillRect(r.x, r.y, r.w, r.h);
    c.fillStyle = band.fill;
    c.beginPath();
    c.moveTo(r.x, r.y);
    if (uiTheme.frame.corner === "round") {
      const x = r.x + plate - r.h / 2;
      c.lineTo(x, r.y);
      c.arc(x, r.y + r.h / 2, r.h / 2, -Math.PI / 2, Math.PI / 2);
    } else {
      c.lineTo(r.x + plate, r.y);
      c.lineTo(r.x + plate - r.h * 0.55, bottom);
    }
    c.lineTo(r.x, bottom);
    c.closePath();
    c.fill();
  } else c.fillRect(r.x, r.y, r.w, r.h);
  // Loose marks lie between the title and the way out.
  const loose =
    form === "centre" ? undefined : ([plate, r.w - (p.leave ?? 0)] as const);
  drawMark(ui, look, r, p.t ?? 0, loose);
  let x =
    r.x +
    (form === "centre"
      ? Math.min((r.w - wide) / 2, r.w - (p.leave ?? 0) - 14 - wide)
      : p.edge);
  const at = { x, y: middle - mark / 2, w: mark, h: mark };
  if (look.emblem) drawEmblem(ui, look, at);
  else if (p.icon) drawArt(ui, at, p.icon, band.ink);
  x += lead;
  if (!fits) return end;
  drawText(ui, title, x, middle - size / 2, {
    ...{ size, face, color: band.ink },
  });
  if (!look.text || !p.cursor) return end;
  // A second on, a second off.
  const now = performance.now();
  if (!ui.reducedMotion()) ui.wake(1000 - (now % 1000) + 1);
  if (!ui.reducedMotion() && Math.floor(now / 1000) % 2) return end;
  c.fillStyle = band.ink;
  c.fillRect(
    x + textWidth(ui, title, size, face) + size * 0.25,
    middle - size / 2,
    size * 0.55,
    size,
  );
  return end;
}

/** The frame of a text screen. */
export function drawDoubleLine(ui: CanvasUI, r: Rect, color = palette.line) {
  const c = ui.ctx;
  c.save();
  c.strokeStyle = color;
  c.lineWidth = 1.25;
  c.strokeRect(r.x, r.y, r.w, r.h);
  c.strokeRect(r.x + 3, r.y + 3, r.w - 6, r.h - 6);
  c.restore();
}

/** What lies behind a page. */
export function drawScreenGround(ui: CanvasUI, look: ScreenLook, r: Rect) {
  const c = ui.ctx,
    { surface } = uiTheme,
    { form = "fade", mark = surface.panelTop } = look.ground ?? {};
  if (form === "fade") {
    const ground = c.createLinearGradient(0, r.y, 0, r.y + r.h);
    ground.addColorStop(0, surface.panelTop);
    ground.addColorStop(0.42, surface.panel);
    ground.addColorStop(1, surface.panelBottom);
    c.fillStyle = ground;
  } else c.fillStyle = surface.panel;
  c.fillRect(r.x, r.y, r.w, r.h);
  if (form === "dots") {
    c.fillStyle = mark;
    c.beginPath();
    for (let y = r.y + 7; y < r.y + r.h; y += 11)
      for (let x = r.x + 7; x < r.x + r.w; x += 11) c.rect(x, y, 1, 1);
    c.fill();
  }
  if (form === "sheen") {
    const far = Math.max(r.w, r.h) * 0.62,
      light = c.createRadialGradient(
        ...([r.x + r.w * 0.86, r.y + r.h * 0.5, 0] as const),
        ...([r.x + r.w * 0.86, r.y + r.h * 0.5, far] as const),
      );
    light.addColorStop(0, rgba(mark, 0.62));
    light.addColorStop(0.45, rgba(mark, 0.24));
    light.addColorStop(1, rgba(mark, 0));
    c.fillStyle = light;
    c.fillRect(r.x, r.y, r.w, r.h);
  }
  if (look.tube) {
    // One path, so that the lines cost a single call.
    c.fillStyle = rgba(palette.blue, 0.05);
    c.beginPath();
    for (let y = r.y; y < r.y + r.h; y += 4) c.rect(r.x, y, r.w, 1.5);
    c.fill();
  }
}

/** The marks of a faction along the strip. */
function drawMark(
  ui: CanvasUI,
  { band }: ScreenLook,
  r: Rect,
  t: number,
  [from, to]: readonly [number, number] = [0, r.w],
) {
  const c = ui.ctx,
    thick = Math.max(2, r.h * 0.09),
    bottom = r.y + r.h;
  c.save();
  c.beginPath();
  c.rect(r.x, r.y, r.w, r.h + 4);
  c.clip();
  c.fillStyle = c.strokeStyle = band.markColor;
  c.beginPath();
  switch (band.mark) {
    case "line":
      c.rect(r.x, bottom - thick, r.w, thick + 1);
      // A longer light runs along the line.
      if (t)
        c.rect(
          ((t * 60) % (r.w * 1.3)) - r.w * 0.15,
          bottom - thick * 2,
          r.w * 0.15,
          thick,
        );
      break;
    case "bars":
      c.rect(r.x, bottom - thick, r.w, thick);
      if (t)
        for (let i = 0; i < 3; i++) {
          const x = to - r.h * (1.2 + i * 0.7) - ((t * 0.5) % 0.7) * r.h;
          if (x > from)
            c.rect(r.x + x, r.y + r.h * 0.2, r.h * 0.35, r.h * 0.45);
        }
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
    case "hazard": {
      // A painted edge along the foot, never behind a word.
      const h = r.h * HAZARD;
      for (let x = r.x - h; x < r.x + r.w; x += h * 3) {
        c.moveTo(x, bottom);
        c.lineTo(x + h, bottom - h);
        c.lineTo(x + h * 2.5, bottom - h);
        c.lineTo(x + h * 1.5, bottom);
        c.closePath();
      }
      break;
    }
    case "studs":
      c.rect(r.x, bottom - thick, r.w, thick);
      for (const right of [0.5, 1.2]) {
        const x = r.x + to - r.h * right;
        if (x < r.x + from + r.h * 0.2) continue;
        const y = r.y + r.h * 0.44;
        c.moveTo(x + r.h * 0.14, y);
        c.arc(x, y, r.h * 0.14, 0, Math.PI * 2);
      }
      break;
    case "facets":
      for (let i = 0; i < 7; i++) {
        const x = r.w * (0.05 + i * 0.145),
          w =
            r.h *
            (0.4 + ((i * 0.29) % 0.8)) *
            (1 + 0.25 * Math.sin(t * 0.8 + i * 2));
        c.moveTo(x, bottom);
        c.lineTo(x + w, r.y + ((i * 17) % r.h) * 0.6);
        c.lineTo(x + w * 1.5, bottom);
        c.closePath();
      }
      c.globalAlpha = 0.42;
      break;
    case "arrows": {
      c.rect(r.x, bottom - thick, r.w, thick);
      const h = r.h * 0.5,
        step = h * 1.5,
        room = to - from - r.h * 0.4,
        n = Math.floor(room / step);
      for (let i = 0; i < n; i++) {
        const x =
            r.x + from + r.h * 0.2 + i * step + ((t * 0.5) % 1) * (step / 2),
          y = r.y + (r.h - thick - h) / 2;
        c.moveTo(x, y);
        c.lineTo(x + h * 0.45, y);
        c.lineTo(x + h, y + h / 2);
        c.lineTo(x + h * 0.45, y + h);
        c.lineTo(x, y + h);
        c.lineTo(x + h * 0.55, y + h / 2);
        c.closePath();
      }
      break;
    }
    case "scratches":
      for (let i = 0; i < 9; i++) {
        const w = r.h * (0.6 + ((i * 0.41) % 1.4)),
          x = r.x + from + (to - from - w) * ((i * 0.346) % 1),
          y = r.y + r.h * (0.12 + ((i * 0.37) % 0.6));
        if (to - from < w) continue;
        c.moveTo(x, y + thick * 1.4);
        c.lineTo(x + w, y);
        c.lineTo(x + w * 0.9, y + thick);
        c.lineTo(x + w * 0.1, y + thick * 2);
        c.closePath();
      }
      c.rect(r.x, bottom - thick, r.w, thick);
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
