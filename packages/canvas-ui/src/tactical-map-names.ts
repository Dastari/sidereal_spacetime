import { drawText, nameText, textWidth } from "./kit/display/text";
import type { Rect } from "./layout";
import type { CanvasUI } from "./toolkit";

type Point = { x: number; y: number };
type Align = "left" | "center" | "right";
type Line = { words: string; size: number; color?: string; name?: boolean };
/** Who gets the free place on a crowded chart, first to last (#1868). */
export const NAME_RANK = {
  own: 0,
  task: 1,
  letGo: 2,
  ship: 3,
  station: 4,
  waypoint: 5,
  route: 6,
  body: 7,
  field: 8,
  find: 9,
  lead: 10,
};
export type ChartName = {
  id: string;
  rank: number;
  lines: Line[];
  /** The middle of the sign, and how far from it the words begin. */
  at: Point;
  gap: number;
  width: number;
  /** Tried first; else beside the sign. */
  first?: "under" | "on";
  /** The edge of an area, where the name may stand as well. */
  around?: { at: Point; radius: number };
  /** Candidate points along a line, with unit normal `(nx, ny)` pointing off the line. */
  spots?: readonly (Point & { nx: number; ny: number })[];
  /** Optional borderless paper fill behind the label so grid or orbits stay clear. */
  backdrop?: string;
  /** Only right at its sign (`tight`: not at a corner of it either): where many signs stand, a name further off would belong to nobody. */
  near?: boolean | "tight";
  /** Written even where nothing is free, at the place that hides least. */
  always?: boolean;
  /** The colour behind words that had to stand on something. */
  plate?: string;
  /** 0 to 1: it goes out together with its sign. */
  light?: number;
};

/** On which side of its sign each name stood in the last picture, and where the sign was. */
export type HeldSides = Map<string, Point & { side: number }>;

const shared = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

type Place = Rect & { align: Align };
function places(name: ChartName, w: number, h: number): Place[] {
  if (name.spots?.length) {
    const out: Place[] = [];
    for (const clear of [6, 20])
      for (const { x, y, nx, ny } of name.spots) {
        const halfN = (Math.abs(nx) * w + Math.abs(ny) * h) / 2 + clear;
        const order =
          ny < -1e-6 || (Math.abs(ny) <= 1e-6 && nx >= 0) ? [1, -1] : [-1, 1];
        for (const s of order) {
          const cx = x + nx * s * halfN,
            cy = y + ny * s * halfN;
          out.push({ x: cx - w / 2, y: cy - h / 2, w, h, align: "center" });
        }
      }
    return out;
  }
  const { at, gap, first, around } = name,
    box = (x: number, y: number, align: Align) => ({ x, y, w, h, align }),
    right = (down: number) => box(at.x + gap, at.y - h / 2 + down, "left"),
    left = (down: number) => box(at.x - gap - w, at.y - h / 2 + down, "right"),
    middle = (y: number) => box(at.x - w / 2, y, "center"),
    under = middle(at.y + gap),
    over = middle(at.y - gap - h),
    beside = [right(0), left(0)],
    // Over or under the sign and off to one side.
    corners = [over.y, under.y].flatMap((y) => [
      box(at.x - 10, y, "left"),
      box(at.x + 10 - w, y, "right"),
    ]),
    // Further up and down, still at the side of the sign.
    aslant = [0.35, -0.35, 0.7, -0.7, 1.4, -1.4].flatMap((n) => [
      right(n * h),
      left(n * h),
    ]);
  return [
    ...(first === "on" ? [middle(at.y - h / 2)] : []),
    ...(first ? [under, over, ...beside] : [...beside, over, under]),
    ...(name.near === "tight" ? [] : corners),
    ...(name.near ? [] : aslant),
    ...(around
      ? [
          box(around.at.x + around.radius + 8, around.at.y - h / 2, "left"),
          box(
            around.at.x - around.radius - 8 - w,
            around.at.y - h / 2,
            "right",
          ),
          box(around.at.x - w / 2, around.at.y + around.radius + 6, "center"),
        ]
      : []),
  ];
}

/** Writes the names of one picture so that none lies over another or over a sign. The higher rank
 * chooses first; what finds no free place stays away, and its sign stands alone. Gives where each
 * name stands. A name keeps the side it has in `held` while that is free, so that the marks of a ping
 * push it aside once at most, and not back again when they are gone. A sign that jumped starts anew. */
export function writeNames(
  ui: CanvasUI,
  names: readonly ChartName[],
  keep: readonly Rect[],
  held: HeldSides = new Map(),
  /** Where names may stand. Left out: the screen, clear of the tools above and below. */
  within: Rect = { x: 5, y: 56, w: ui.width - 10, h: ui.height - 112 },
) {
  const taken = [...keep],
    written = new Map<string, Rect>();
  const hidden = (b: Rect) => taken.reduce((sum, o) => sum + shared(b, o), 0);
  const look = (name: ChartName, lines: readonly Line[]) => {
    const wide = (line: Line) =>
        textWidth(ui, line.name ? nameText(line.words) : line.words, line.size),
      w = Math.min(name.width, Math.max(...lines.map(wide))),
      h = lines.reduce((sum, line) => sum + line.size + 4, 0),
      onScreen = places(name, w, h)
        .map((b, side) => ({ ...b, side }))
        .filter((b) => b.x >= within.x && b.x + w <= within.x + within.w),
      // Clear of the tools above and below.
      clear = onScreen.filter(
        (b) => b.y > within.y && b.y + h < within.y + within.h && !hidden(b),
      ),
      last = held.get(name.id),
      stayed = last && Math.hypot(last.x - name.at.x, last.y - name.at.y) < 12,
      free = (stayed && clear.find((b) => b.side === last.side)) || clear[0];
    return { onScreen, free, lines };
  };
  for (const name of [...names].sort((a, b) => a.rank - b.rank)) {
    const all = look(name, name.lines),
      // Rather the name alone than nothing.
      { free, lines } = all.free ? all : look(name, name.lines.slice(0, 1)),
      place =
        free ??
        (name.always && !ui.phone
          ? all.onScreen.sort((a, b) => hidden(a) - hidden(b))[0]
          : undefined);
    if (!place) continue;
    // Two names side by side would read as one.
    taken.push({ ...place, x: place.x - 8, w: place.w + 16 });
    written.set(name.id, place);
    held.set(name.id, { ...name.at, side: place.side });
    const { x, w, align } = place,
      at = align === "left" ? x : align === "right" ? x + w : x + w / 2;
    let y = place.y;
    ui.ctx.save();
    ui.ctx.globalAlpha *= name.light ?? 1;
    if (name.backdrop) {
      ui.ctx.fillStyle = name.backdrop;
      ui.ctx.fillRect(place.x - 5, place.y - 2, place.w + 10, place.h + 2);
    } else if (!free && name.plate) {
      ui.ctx.fillStyle = name.plate;
      ui.ctx.beginPath();
      ui.ctx.roundRect(x - 4, y - 2, w + 8, place.h + 1, 5);
      ui.ctx.fill();
    }
    for (const { words, ...line } of free ? lines : name.lines) {
      drawText(ui, words, at, y, { ...line, align, width: w + 1 });
      y += line.size + 4;
    }
    ui.ctx.restore();
  }
  return written;
}
