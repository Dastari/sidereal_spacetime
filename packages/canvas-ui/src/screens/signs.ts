/** Canvas kit pages for a sign atlas. One unit is a metre on both axes. The
 * surface batches these elements instead of uploading a bitmap for each sign. */
import { nameText } from "../kit/display/text";
import { BERTH_BOARD, berthLine } from "@sidereal/content/station-berth-board";
import {
  SUPPLY_BOARD,
  supplyLine,
} from "@sidereal/content/station-supply-board";
import { PLACE_LOOKS, type PlaceState } from "@sidereal/content/station-panels";
import { MEDICAL_LETTER } from "@sidereal/content/station-medical-mark";
import { SIGN_CELL, signTextWidth } from "@sidereal/content/station-sign-text";
import { SIGN_PAD_M, signArrow } from "@sidereal/content/station-wayfinding";
import { GUIDE_STRIP_M } from "@sidereal/sim/station-sign-shadow";
import {
  areaTile,
  inside,
  cornerCut,
  signColor,
  INK_ABOVE,
  INK_BELOW,
  arrowRow,
  runningArrows,
  type GuideStrip,
  type Rgba,
  type SignBadge,
  type SignFace,
  type SignKit,
  type SignPage,
  type SignPainter,
} from "@sidereal/render/station-signs/print";
import type { ScreenTheme } from "@sidereal/content/world-screens";
import { screenLook } from "./themes";

const DARK = signColor("#090e17"),
  WHITE = signColor("#ffffff"),
  GREY = signColor("#939eab");
const wide = (s: string, cap = 1) => signTextWidth(s, cap, "label");
function inks(theme: ScreenTheme) {
  const { skin, text } = screenLook(theme),
    c = skin?.colors;
  return {
    ground: signColor(
      text || theme === "medical" ? (c?.background ?? "#0a0e15") : "#0a0e15",
    ),
    label: signColor(c?.text ?? "#f4f7fa"),
    quiet: signColor(c?.textSecondary ?? "#b9c3cf"),
    line: signColor(c?.border ?? "#384659"),
    accent: signColor(c?.primary ?? "#ffb52c"),
    warning: signColor(c?.warning ?? "#ffb52c"),
    terminal: !!text,
  };
}
type Inks = ReturnType<typeof inks>;

/** Badge, caption, picture and state plate are also used by the board rows. */
export function signBadge(
  p: SignPage,
  ink: Inks,
  badge: SignBadge,
  x: number,
  y: number,
  size: number,
  shut = false,
  layer = 1,
) {
  const { icon, letter } = badge;
  const color = shut
    ? GREY
    : ink.terminal
      ? ink.accent
      : signColor(badge.color);
  if (icon === "medical" || (!icon && letter === MEDICAL_LETTER))
    return areaTile(
      p,
      { letter: MEDICAL_LETTER, color: badge.color },
      x,
      y,
      [size, size],
      size * 0.62,
      { layer },
    );
  p.mark(ink.terminal ? "solid" : "round", x, y, size, size, color, layer);
  if (icon) p.icon(icon, x, y, size * 0.92, DARK, layer + 1);
  else
    p.text(letter, x, y - size * 0.31, size * 0.62, DARK, {
      align: "center",
      layer: layer + 1,
    });
}
function statePlate(
  p: SignPage,
  state: PlaceState,
  x: number,
  y: number,
  w: number,
  h: number,
  quiet = false,
) {
  const { mark, color, loud, word, short } = PLACE_LOOKS[state],
    plate = loud && !quiet,
    lamp = signColor(color),
    ink = plate ? DARK : lamp,
    size = Math.min(h * 0.74, 0.56, w * 0.8),
    gap = quiet ? 0.065 : 0.12,
    room = w - size - gap - (plate ? 0.24 : 0);
  if (plate) p.plate(x, y, w, h, Math.min(0.14, h * 0.22), lamp, 1);
  const label = [word, short].find(
    (s) => wide(s, Math.min(0.2, h * 0.33)) <= room,
  );
  const cap = label
    ? Math.min(plate ? 0.4 : 0.28, h * (quiet ? 0.65 : 0.5), room / wide(label))
    : 0;
  const left = x - (size + (label ? gap + wide(label, cap) : 0)) / 2;
  p.mark(
    mark as Parameters<SignPage["mark"]>[0],
    left + size / 2,
    y,
    size,
    size,
    ink,
    2,
  );
  if (label)
    p.text(label, left + size + gap, y - cap / 2, cap, ink, { layer: 2 });
}
function signName(
  p: SignPage,
  ink: Inks,
  w: number,
  h: number,
  face: Extract<SignFace, { kind: "door" }>,
) {
  const { badge, lines, code, state, end, scale } = face;
  const { left, right, half } = inside(w, h),
    size = Math.min(0.9, 2 * half);
  signBadge(p, ink, badge, left + size / 2, 0, size);
  const x = left + size + 0.16,
    space = right - end - 0.09 - x,
    step = 1 + INK_ABOVE + INK_BELOW,
    codeCap = Math.min(0.31, space / wide(code)),
    foot = codeCap + 0.055 + Math.max(0, lines.length - 1) * 0.035,
    cap = Math.min(
      0.46 * scale,
      lines.length > 1 ? 0.4 : 0.46,
      (half * 2 - foot) / (step * lines.length),
      ...lines.map((s) => space / wide(s)),
    ),
    high = lines.length ? cap * step * lines.length + foot : codeCap;
  lines.forEach((line, i) =>
    p.text(
      line,
      x,
      high / 2 - cap * (1 + INK_ABOVE) - i * (cap * step + 0.035),
      cap,
      ink.label,
      { layer: 1 },
    ),
  );
  p.text(code, x, -high / 2, codeCap, ink.quiet, { layer: 1 });
  statePlate(p, state, right - end / 2, 0, end, half * 2 - 0.06);
}
function stripInk(theme: ScreenTheme, strip: GuideStrip) {
  const alert = strip.level === "alert",
    band = screenLook(theme, alert || "warning").band;
  return {
    ground: signColor(alert ? band.fill : band.ink),
    text: signColor(alert ? band.ink : band.fill),
  };
}
function signStrip(
  p: SignPage,
  w: number,
  h: number,
  strip: GuideStrip,
  ink: ReturnType<typeof stripInk>,
  near: boolean,
) {
  const y = h / 2 - 0.115 - GUIDE_STRIP_M / 2,
    word = strip.level.toUpperCase(),
    place = strip.place && nameText(strip.place);
  const size = 0.31,
    start = 0.36 - w / 2,
    gap = 0.12,
    cap = Math.min(
      0.29,
      (w - 0.72 - size - gap * 3 - 0.08 - (near ? 0.56 : 0)) /
        (wide(word) + (place ? wide(place) : 0)),
    );
  p.plate(0, y, w - 0.42, GUIDE_STRIP_M - 0.025, 0.12, ink.ground, 1);
  if (near) p.mark("slashes", w / 2 - 0.54, y, 0.36, 0.25, ink.text, 2);
  p.mark("warn", start + size / 2, y, size, size, ink.text, 2);
  const pen = start + size + gap;
  const end = pen + p.text(word, pen, y - cap / 2, cap, ink.text, { layer: 2 });
  if (place) {
    p.mark("solid", end + gap + 0.035, y, 0.07, 0.07, ink.text, 2);
    p.text(place, end + gap * 2 + 0.07, y - cap / 2, cap, ink.text, {
      layer: 2,
    });
  }
}
function guide(
  p: SignPage,
  w: number,
  h: number,
  ink: Inks,
  face: Extract<SignFace, { kind: "guide" }>,
) {
  const { rows, live, iconOf, column, single, strip } = face,
    c = SIGN_CELL;
  const top = h / 2 - SIGN_PAD_M - (strip ? GUIDE_STRIP_M : 0);
  for (const { row: r, line, column: i, span } of rows) {
    const at = live.get(r)!,
      above = rows.find((b) => b.column === i && b.line === line - 1),
      over = above && live.get(above.row),
      same =
        over &&
        !over.closed &&
        over.arrow === at.arrow &&
        over.detour === at.detour;
    const left = -w / 2 + SIGN_PAD_M + i * column,
      y = top - (line + 0.5) * c.height,
      x = left + c.gap + c.arrow / 2,
      two = single && r.cells === 2,
      low = two ? y - c.height : y;
    if (at.closed)
      p.mark(
        PLACE_LOOKS[at.closed].mark as Parameters<SignPage["mark"]>[0],
        x,
        y,
        c.arrow,
        c.arrow,
        ink.warning,
        1,
      );
    else if (!same)
      p.mark(
        "arrow",
        x,
        y,
        c.arrow * 0.92,
        c.arrow * 0.92,
        at.detour ? ink.warning : ink.label,
        1,
        (at.arrow * Math.PI) / 4,
      );
    const badgeX = x + c.arrow / 2 + c.gap + c.tile / 2;
    signBadge(
      p,
      ink,
      { ...r.tile, icon: r.to.district ? undefined : iconOf(r.to.room) },
      badgeX,
      y,
      c.tile,
      !!at.closed,
    );
    const start = badgeX + c.tile / 2 + c.gap,
      right = left + column * span - c.gap;
    let end = right;
    if (r.code) {
      const width = p.text(
        r.code,
        two ? start : right,
        low - c.codeCap / 2,
        c.codeCap,
        at.closed ? GREY : ink.quiet,
        { layer: 1, align: two ? "left" : "right" },
      );
      if (!two) end -= width + c.gap;
    }
    if (r.more?.length) {
      const size = c.tile * 0.84;
      for (let j = r.more.length - 1; j >= 0; j--) {
        const b = r.more[j]!;
        signBadge(
          p,
          ink,
          b,
          end - size / 2,
          low,
          size,
          at.closed !== undefined || at.closedRooms?.has(b.room),
        );
        end -= size + 0.06;
      }
      end -= c.gap;
    }
    if (r.link) {
      const size = c.tile * 0.8;
      if (!r.code.startsWith("Deck "))
        p.text(
          String(r.link.toDeck),
          end,
          low - c.cap * 0.45,
          c.cap * 0.9,
          ink.quiet,
          { align: "right", layer: 1 },
        );
      p.mark(
        r.link.kind === "stair" ? "stair" : "lift",
        end - 0.3 - size / 2,
        low,
        size,
        size,
        ink.quiet,
        1,
      );
      end -= c.tile + 0.3 + c.gap;
    }
    const cap = Math.min(c.cap, ((two ? right : end) - start) / wide(r.name));
    p.text(r.name, start, y - cap / 2, cap, at.closed ? GREY : ink.label, {
      layer: 1,
    });
  }
  if (rows.some((r) => r.column === 1) && rows.every((r) => r.span === 1))
    p.mark(
      "solid",
      0,
      (top - h / 2) / 2,
      0.02,
      top + h / 2 - 0.28,
      ink.line,
      1,
    );
}
/** A measured field. Never squeeze the glyphs horizontally or clip the last one. */
function field(
  p: SignPage,
  s: string,
  left: number,
  right: number,
  y: number,
  max: number,
  color: Rgba,
  align: "left" | "right" | "center" = "left",
  layer = 1,
) {
  if (!s) return;
  const cap = Math.min(max, (right - left) / wide(s));
  p.text(
    s,
    align === "right" ? right : align === "left" ? left : (left + right) / 2,
    y - cap / 2,
    cap,
    color,
    { align, layer },
  );
}
function heading(
  p: SignPage,
  w: number,
  h: number,
  ink: Inks,
  edge: Rgba,
  title: string,
  note = "",
) {
  const left = 0.34 - w / 2,
    right = -left,
    y = h / 2 - 0.72;
  const label = nameText(title),
    station = nameText(note),
    space = right - left;
  const tag = Math.min(wide(station, 0.24), space * 0.38);
  field(p, label, left, right - tag - 0.18, y + 0.36, 0.36, ink.label);
  if (tag)
    field(p, station, right - tag, right, y + 0.34, 0.24, ink.quiet, "right");
  p.mark("solid", 0, y + 0.02, w - 0.5, 0.03, edge, 1);
  return y;
}
type Face<K extends SignFace["kind"]> = Extract<SignFace, { kind: K }>;
function departures(
  p: SignPage,
  w: number,
  h: number,
  ink: Inks,
  edge: Rgba,
  { station, spec, now }: Face<"berths">,
) {
  const y0 = heading(p, w, h, ink, edge, spec.title, station);
  const { row, column, pad, cap } = BERTH_BOARD,
    count = Math.ceil(spec.rows.length / spec.columns);
  const tones = {
    ok: signColor(PLACE_LOOKS.open.color),
    bad: signColor(PLACE_LOOKS.locked.color),
    on: ink.accent,
    warn: ink.warning,
    off: ink.quiet,
  };
  for (let i = 0; i < spec.columns; i++) {
    const rows = spec.rows.slice(count * i, count * (i + 1)),
      x = pad - w / 2 + i * column,
      start = x + 0.68,
      from = start + Math.max(...rows.map((r) => wide(r.berth, cap))) + 0.18,
      end = x + column - 0.16,
      status = end - Math.max(...rows.map((r) => wide(r.walk, 0.22))) - 0.18;
    rows.forEach(({ berth, walk, tile }, j) => {
      const y = y0 - (j + 0.5) * row,
        { ship, word, tone } = berthLine(now.get(berth));
      signBadge(p, ink, tile, x + 0.36, y, 0.4);
      field(p, berth, start, from - 0.18, y, cap, ink.label);
      field(p, walk, status + 0.18, end, y, 0.22, ink.quiet, "right");
      const label = status - Math.min(wide(word, 0.22), (status - from) * 0.53);
      field(p, word, label, status, y, 0.22, tones[tone], "right");
      field(p, ship, from, label - 0.16, y, 0.24, ink.label);
      if (j)
        p.mark(
          "solid",
          x + column / 2,
          y + row / 2,
          column - 0.4,
          0.012,
          ink.line,
          1,
        );
    });
  }
}
function supplies(
  p: SignPage,
  w: number,
  h: number,
  ink: Inks,
  edge: Rgba,
  { station, title, ships }: Face<"supply">,
) {
  const y0 = heading(p, w, h, ink, edge, title, station),
    left = 0.34 - w / 2,
    right = -left;
  ships.forEach((ship, i) => {
    const top = y0 - i * SUPPLY_BOARD.row,
      late = ship.news === "late",
      when = nameText((late ? "Late, " : "") + ship.when),
      split = right - Math.min((right - left) * 0.48, wide(when, 0.27));
    field(
      p,
      nameText(ship.name),
      left,
      split - 0.18,
      top - 0.35,
      0.3,
      ink.label,
    );
    field(
      p,
      when,
      split,
      right,
      top - 0.35,
      0.27,
      late ? ink.warning : signColor(PLACE_LOOKS.open.color),
      "right",
    );
    field(
      p,
      nameText(supplyLine(ship)),
      left,
      right,
      top - 0.73,
      0.24,
      ship.news === "lost" ? ink.warning : ink.quiet,
    );
    if (i) p.mark("solid", 0, top, w - 0.6, 0.012, ink.line, 1);
  });
}
function deckMap(
  p: SignPage,
  w: number,
  h: number,
  ink: Inks,
  edge: Rgba,
  { title, deck }: Face<"map">,
) {
  heading(p, w, h, ink, edge, title);
  const { x, y, tx, ty } = deck.here;
  for (const block of deck.blocks)
    p.mark(
      "solid",
      block.x,
      block.y,
      block.w,
      block.h,
      block.color ? signColor(block.color, 0.26) : ink.line,
      1,
    );
  for (const { points, color } of deck.routes) {
    const tone = signColor(color);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!,
        b = points[i]!,
        dx = b[0] - a[0],
        dy = b[1] - a[1];
      p.mark(
        "solid",
        (a[0] + b[0]) / 2,
        (a[1] + b[1]) / 2,
        0.045,
        Math.hypot(dx, dy) + 0.036,
        tone,
        2,
        Math.atan2(dx, dy),
      );
    }
  }
  for (const label of deck.labels) {
    const { badge, text, x, y } = label;
    if (badge) signBadge(p, ink, badge, x, y + 0.12, 0.28, false, 3);
    p.text(
      text,
      x,
      y - (badge ? 0.21 : 0.055),
      badge ? 0.13 : 0.11,
      badge ? ink.label : ink.quiet,
      { align: "center", layer: 4 },
    );
  }
  const here = signColor("#ff5952");
  p.mark("round", x, y, 0.17, 0.17, ink.label, 5);
  p.mark("round", x, y, 0.12, 0.12, here, 6);
  p.text("You are here", tx, ty - 0.05, 0.14, here, {
    align: "center",
    layer: 6,
  });
}
function namePlate(
  p: SignPage,
  w: number,
  h: number,
  ink: Inks,
  edge: Rgba,
  { name, emblem }: Face<"name">,
) {
  const { left, right, half } = inside(w, h),
    size = 2 * half;
  if (!emblem)
    return field(p, nameText(name), left, right, 0, 0.14, ink.quiet, "center");
  p.mark("round", left + half, 0, size, size, edge, 1);
  p.mark(emblem, left + half, 0, size * 0.86, size * 0.86, DARK, 2);
  const lines = nameText(name).split(" "),
    from = left + size + 0.1,
    gap = 0.035,
    cap = Math.min(
      0.19,
      (size - gap * (lines.length - 1)) / lines.length,
      ...lines.map((s) => (right - from) / wide(s)),
    );
  lines.forEach((s, i) =>
    field(
      p,
      s,
      from,
      right,
      ((lines.length - 1) / 2 - i) * (cap + gap),
      cap,
      ink.label,
    ),
  );
}
function drillPanel(
  p: SignPage,
  w: number,
  h: number,
  ink: Inks,
  { on }: Face<"drill">,
) {
  const { left, right } = inside(w, h),
    x = left + 0.58;
  if (on === "evacuation") {
    p.mark("run", 0, 0.14, 0.4, 0.4, WHITE, 1);
    return field(p, "EVACUATION", left, right, -0.2, 0.2, WHITE, "center");
  }
  p.mark("run", left + 0.23, 0, 0.46, 0.46, on ? WHITE : ink.warning, 1);
  field(
    p,
    on ? "DRILL ON" : "DRILL",
    x,
    right,
    0.12,
    0.2,
    on ? WHITE : ink.label,
  );
  field(
    p,
    on ? "End it here" : "Everybody out",
    x,
    right,
    -0.14,
    0.12,
    on ? WHITE : ink.quiet,
  );
}

/** The route owns the deck. Reserve the first line before measuring any of
 * the tags, so a longer destination can never shrink WAY OUT. */
function wayOut(
  p: SignPage,
  w: number,
  h: number,
  face: Face<"way-out">,
  red: Rgba,
) {
  const { way, facing } = face,
    arrow = way.aim && signArrow(way.at, way.aim, facing),
    row = arrow === undefined ? undefined : arrowRow(arrow),
    { left, right, half } = inside(w, h),
    width = right - left,
    high = 2 * half,
    deck = way.toDeck === undefined ? "" : `DECK ${way.toDeck}`,
    metres = `${Math.max(5, Math.round(way.metres / 5) * 5)} m`,
    title = row ? "WAY OUT" : "WAIT HERE",
    note = row ? metres : "NO WAY OUT YET",
    board = h > 1.9 && w < h * 2.7,
    top = board ? high * 0.46 : high,
    y = half - top / 2,
    longDoor = w > h * 5 && h < 1.5 && h > 0.9,
    gap = longDoor ? 0.09 : Math.max(0.12, high * 0.14),
    size = row
      ? Math.min(
          (top * 0.8) / row.height,
          (top * 1.6) / row.width,
          (width * (board ? 0.56 : deck ? 0.31 : 0.43)) / row.width,
        )
      : 0,
    block = row ? size * row.width : 0,
    flip = arrow !== undefined && arrow > 0 && arrow < 4;
  let lo = left,
    hi = right;
  const icon = Math.min(top, 1.9) * (deck ? 0.58 : longDoor ? 0.48 : 0.86),
    run =
      board ||
      width - block - gap * 2 - icon >=
        wide(title, Math.min(0.43, high * 0.42));
  if (board) {
    const free = (width - icon - (block ? block + gap : 0)) / 2;
    lo += free;
    hi -= free;
  }
  function take(length: number) {
    const x = flip ? hi - length / 2 : lo + length / 2;
    if (flip) hi -= length + gap;
    else lo += length + gap;
    return x;
  }
  if (row) runningArrows(p, take(block), y, size, row, WHITE);
  if (run) p.mark(row ? "run" : "warn", take(icon), y, icon, icon, WHITE, 1);
  if (board) {
    lo = left;
    hi = right;
  }
  const space = hi - lo;
  if (h < 0.9) {
    field(
      p,
      row ? deck || metres : title,
      lo,
      hi,
      0,
      high * 0.64,
      WHITE,
      "center",
    );
    return;
  }
  const tall = board ? high - top - gap : high,
    mid = board ? tall / 2 - half : 0,
    cap = Math.min(1, tall / 2.17, space / wide(title));
  const tags = [
    deck,
    note,
    row ? way.exit : "",
    way.drill ? "DRILL" : "",
  ].filter(Boolean);
  const length = (label: string) => wide(label) + (label === note ? 0 : 0.58);
  const units =
    tags.reduce((sum, s) => sum + length(s), 0) + 0.48 * (tags.length - 1);
  // Long, low door headers can carry the whole message at reading size.
  // Reserve the distance and destination together at the far end.
  const inline = Math.min(
      0.62,
      high * 0.62,
      (space - 0.12) / (wide(title) + 0.85 * units),
    ),
    across = !board && row && !deck && inline >= Math.max(0.5, cap),
    big = across ? inline : cap,
    small = across ? big * 0.85 : Math.min(cap * 0.64, space / units);
  const total = big * 1.2 + small * 1.48,
    foot = across ? -big / 2 : mid + total / 2 - big,
    base = across ? 0 : mid - total / 2 + small * 0.74;
  p.text(title, lo, foot, big, WHITE, { layer: 1 });
  let x = across ? hi - small * units : lo;
  for (const tag of tags) {
    const len = length(tag) * small,
      drill = tag === "DRILL";
    if (tag !== note)
      p.mark(
        "round",
        x + len / 2,
        base,
        len,
        small * 1.48,
        drill ? DARK : WHITE,
        1,
      );
    p.text(
      tag,
      x + len / 2,
      base - small / 2,
      small,
      tag === note ? WHITE : drill ? signColor("#ffbd32") : red,
      { align: "center", layer: 2 },
    );
    x += len + small * 0.48;
  }
}

const painters = new Map<ScreenTheme, SignPainter>();
export const stationSignKit: SignKit = (theme) => {
  const known = painters.get(theme);
  if (known) return known;
  const ink = inks(theme),
    emergency = screenLook(theme, true).band;
  const painter: SignPainter = {
    cornerCut: (h) => (ink.terminal ? 0.06 : cornerCut(h)),
    paint(p, w, h, edge, face) {
      const cut = painter.cornerCut(h),
        strip =
          face.kind === "guide" && face.strip
            ? stripInk(theme, face.strip)
            : undefined;
      const out =
        face.kind === "way-out" || (face.kind === "drill" && !!face.on);
      const rim = out
        ? WHITE
        : (strip?.ground ?? (ink.terminal ? ink.accent : edge));
      p.plate(0, 0, w, h, cut, out ? signColor(emergency.fill) : ink.ground);
      p.rim(w - 0.05, h - 0.05, cut - 0.015, strip ? 0.06 : 0.035, rim, 1);
      if (ink.terminal && !out && !strip && h > 0.7)
        p.rim(w - 0.16, h - 0.16, 0.035, 0.012, rim, 1);
      switch (face.kind) {
        case "gate":
          return p.mark(
            face.go ? "arrow" : "no-entry",
            0,
            0,
            0.62,
            0.62,
            edge,
            1,
          );
        case "name":
          return namePlate(p, w, h, ink, rim, face);
        case "map":
          return deckMap(p, w, h, ink, rim, face);
        case "supply":
          return supplies(p, w, h, ink, rim, face);
        case "berths":
          return departures(p, w, h, ink, rim, face);
        case "drill":
          return drillPanel(p, w, h, ink, face);
        case "guide":
          if (face.strip && strip)
            signStrip(p, w, h, face.strip, strip, face.near);
          return guide(p, w, h, ink, face);
        case "door":
          return signName(p, ink, w, h, face);
        case "plate": {
          const { left, right } = inside(w, h),
            size = 0.42;
          signBadge(p, ink, face.badge, left + size / 2, 0, size);
          const cap = Math.min(
            0.36,
            (right - left - 2 * (size + 0.12)) / wide(face.code),
          );
          p.text(face.code, 0, -cap / 2, cap, ink.label, {
            align: "center",
            layer: 1,
          });
          return statePlate(p, face.state, right - size / 2, 0, size, size);
        }
        case "code": {
          const line = w / 2 - face.space,
            { right, half } = inside(w, h),
            space = right - line - 0.12,
            x = right - space / 2,
            cap = Math.min(0.38, space / wide(face.code));
          p.mark("solid", line, 0, 0.02, h - 0.4, ink.line, 1);
          p.text(face.code, x, half - 0.06 - cap, cap, ink.label, {
            align: "center",
            layer: 1,
          });
          return statePlate(p, face.state, x, 0.2 - half, space, 0.4, true);
        }
        case "way-out":
          return wayOut(p, w, h, face, signColor(emergency.fill));
      }
    },
  };
  painters.set(theme, painter);
  return painter;
};
