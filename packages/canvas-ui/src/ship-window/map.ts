/** The ship seen from above, with any of its parts lit. Until its picture is made, its plan stands there. */
import { uiTheme, wornSkin } from "@sidereal/ui/theme";
import type { FlightReading } from "../flight-diagnostics-model";
import { fixedPicture } from "../ink";
import { onDark } from "../later-builds";
import { MAP_PAPER } from "../kit/data/map-view";
import { local } from "../kit/overlays/parts";
import type { Rect } from "../layout";
import { palette, rgba, type CanvasUI } from "../toolkit";
import type { ShipPicture, ShipWindowPart } from "./model";

export interface LitPart {
  readonly part: ShipWindowPart;
  readonly color: string;
  readonly strong?: boolean;
}
export interface MapView {
  readonly side: "roof" | "inside";
  /** Light up these; everything else goes dim. Nothing: the whole ship in its colours. */
  readonly lit?: readonly LitPart[];
  /** 0 to 1: how much of the rest stays. */
  readonly rest?: number;
}
export interface MapSource {
  readonly plan: FlightReading["plan"];
  readonly picture?: ShipPicture;
}
export interface Placed {
  /** Metres to starboard and to the bow, on the page. */
  at(starboard: number, fore: number): readonly [number, number];
  /** A part on the page, as it can be seen. */
  box(part: ShipWindowPart): Rect;
  /** The point of it where a line ends: always on the part itself. */
  spot(part: ShipWindowPart): readonly [number, number];
  readonly k: number;
  /** Everything of the ship lies in here, also the engines behind the hull. */
  readonly frame: Rect;
}
/** Where the ship lands when it fills `r`. `focus` is what comes to the middle. */
export function placeShip(
  { plan, picture }: MapSource,
  r: Rect,
  zoom = 1,
  focus?: ShipWindowPart,
): Placed {
  const wide = picture ? picture.width / picture.k : plan.length + 1,
    high = picture ? picture.height / picture.k : plan.beam + 1,
    k = Math.min(r.w / wide, r.h / high) * zoom,
    west = picture ? picture.aft : plan.cy - wide / 2,
    north = picture ? -picture.port : plan.cx - high / 2;
  let cx = west + wide / 2,
    cy = north + high / 2;
  if (focus) {
    // As near to the part as the ship reaches, so that no empty space comes in.
    const near = (to: number, low: number, size: number, room: number) =>
      size <= room
        ? low + size / 2
        : Math.max(low + room / 2, Math.min(low + size - room / 2, to));
    cx = near(focus.box.y + focus.box.h / 2, west, wide, r.w / k);
    cy = near(focus.box.x + focus.box.w / 2, north, high, r.h / k);
  }
  const at = (starboard: number, fore: number) =>
    [
      r.x + r.w / 2 + (fore - cx) * k,
      r.y + r.h / 2 + (starboard - cy) * k,
    ] as const;
  const s = picture ? k / picture.k : 1,
    corner = at(north, west);
  return {
    at,
    k,
    frame: { x: corner[0], y: corner[1], w: wide * k, h: high * k },
    box({ id, box: b }) {
      const cut = picture?.parts.get(id);
      if (cut)
        return {
          x: corner[0] + cut.x * s,
          y: corner[1] + cut.y * s,
          w: cut.w * s,
          h: cut.h * s,
        };
      const [x, y] = at(b.x, b.y);
      return { x, y, w: b.h * k, h: b.w * k };
    },
    spot({ id, box: b }) {
      const cut = picture?.parts.get(id);
      return cut
        ? [
            corner[0] + (cut.x + cut.at[0]) * s,
            corner[1] + (cut.y + cut.at[1]) * s,
          ]
        : at(b.x + b.w / 2, b.y + b.h / 2);
    },
  };
}

const sheet = (w: number, h: number) =>
  Object.assign(document.createElement("canvas"), {
    width: Math.max(1, Math.ceil(w)),
    height: Math.max(1, Math.ceil(h)),
  });
const tinted = new WeakMap<object, Map<string, HTMLCanvasElement>>();
/** The light round a part, in a colour. */
function light(
  rim: CanvasImageSource & object,
  color: string,
  w: number,
  h: number,
) {
  let known = tinted.get(rim);
  if (!known) tinted.set(rim, (known = new Map()));
  let made = known.get(color);
  if (!made) {
    made = sheet(w, h);
    const c = made.getContext("2d")!;
    c.drawImage(rim, 0, 0);
    c.globalCompositeOperation = "source-in";
    c.fillStyle = color;
    c.fillRect(0, 0, w, h);
    known.set(color, made);
  }
  return made;
}
/** What lies under the ship: the ground of the window, or the dark paper of maps in a light one. */
export const mapGround = () =>
  paper || uiTheme.panel.window || uiTheme.colors.panel;
let paper = "";
/** Paints the map and what stands on it. A page with a light ground gives it dark paper, in `ground`. */
export function onMap(ui: CanvasUI, paint: () => void, ground?: Rect) {
  const skin = wornSkin(),
    dark = skin?.dark,
    before = paper;
  paper = dark && dark.colors?.text !== skin.colors?.text ? MAP_PAPER : "";
  try {
    onDark(() => {
      if (paper && ground) {
        ui.ctx.fillStyle = paper;
        ui.ctx.fillRect(ground.x, ground.y, ground.w, ground.h);
      }
      paint();
    });
  } finally {
    paper = before;
  }
}

function outline(
  c: CanvasRenderingContext2D,
  plan: MapSource["plan"],
  placed: Placed,
) {
  c.lineWidth = 1.5;
  for (const { plate, rings } of plan.hulls) {
    c.beginPath();
    for (const ring of rings) {
      ring.forEach(([side, fore], i) =>
        c[i ? "lineTo" : "moveTo"](...placed.at(side, fore)),
      );
      c.closePath();
    }
    c.fillStyle = rgba(plate ? palette.muted : palette.blue, 0.14);
    c.strokeStyle = rgba(plate ? palette.muted : palette.blue, 0.5);
    c.fill("evenodd");
    c.stroke();
  }
}
/** The page that was drawn last. */
const pageOf = (ui: CanvasUI, id: string) =>
  local(ui, `${id}:page`, () => ({
    key: "",
    page: undefined as HTMLCanvasElement | undefined,
  }));
/** Gives its memory back. */
export const forgetShip = (ui: CanvasUI, id: string) =>
  Object.assign(pageOf(ui, id), { key: "", page: undefined });
let serial = 0;
const numbers = new WeakMap<object, number>();
const numberOf = (it?: object) => {
  if (!it) return 0;
  if (!numbers.has(it)) numbers.set(it, ++serial);
  return numbers.get(it)!;
};
/** Draws it into `r`. The page is made once for everything that it shows, not in every frame. */
export function drawShip(
  ui: CanvasUI,
  id: string,
  r: Rect,
  source: MapSource,
  view: MapView,
  placed: Placed = placeShip(source, r),
) {
  if (r.w < 2 || r.h < 2) return placed;
  const { picture, plan } = source,
    { lit, rest = 0.42 } = view,
    sharp = Math.max(1, ui.ctx.getTransform().a),
    ground = mapGround(),
    [ox, oy] = placed.at(0, 0),
    base = picture?.[view.side] ?? picture?.roof;
  const key = JSON.stringify([
    [numberOf(picture), numberOf(plan), view.side, rest, ground, sharp],
    [r.w, r.h, ox - r.x, oy - r.y, placed.k],
    lit?.map((l) => [l.part.id, l.color, l.strong, l.part.tone]),
  ]);
  const kept = pageOf(ui, id);
  if (kept.key !== key) {
    const page = sheet(r.w * sharp, r.h * sharp),
      c = page.getContext("2d")!;
    c.setTransform(sharp, 0, 0, sharp, -r.x * sharp, -r.y * sharp);
    c.imageSmoothingQuality = "high";
    if (picture && base) {
      const s = placed.k / picture.k,
        [x, y] = placed.at(-picture.port, picture.aft);
      c.drawImage(base, x, y, picture.width * s, picture.height * s);
      if (lit) {
        c.globalCompositeOperation = "source-atop";
        c.globalAlpha = 1 - rest;
        c.fillStyle = ground;
        c.fillRect(r.x, r.y, r.w, r.h);
        c.globalAlpha = 1;
        c.globalCompositeOperation = "source-over";
      }
      // What stands inside shows through the roof, under the parts that stand on it.
      const own = lit?.filter(
          ({ part }) => picture.parts.get(part.id)?.side === view.side,
        ),
        other = lit?.filter((l) => !own!.includes(l));
      for (const layer of [other ?? [], own ?? []]) {
        for (const { part, color } of layer) {
          const cut = picture.parts.get(part.id);
          if (!cut) continue;
          const { pad } = cut;
          c.drawImage(
            light(cut.rim, color, cut.w + 2 * pad, cut.h + 2 * pad),
            x + (cut.x - pad) * s,
            y + (cut.y - pad) * s,
            (cut.w + 2 * pad) * s,
            (cut.h + 2 * pad) * s,
          );
        }
        // The parts themselves lie over the light of their neighbours.
        for (const { part, strong } of layer) {
          const cut = picture.parts.get(part.id);
          if (!cut) continue;
          const to = [
            x + cut.x * s,
            y + cut.y * s,
            cut.w * s,
            cut.h * s,
          ] as const;
          c.drawImage(cut.cut, ...to);
          if (!strong) continue;
          c.globalCompositeOperation = "lighter";
          c.globalAlpha = 0.16;
          c.drawImage(cut.cut, ...to);
          c.globalAlpha = 1;
          c.globalCompositeOperation = "source-over";
        }
      }
    } else outline(c, plan, placed);
    for (const { part, color } of lit ?? []) {
      if (picture?.parts.has(part.id)) continue;
      // It is gone, is flush with a wall, or its picture is still to come: its place on the plan.
      const b = placed.box(part),
        gone = part.state === "Gone";
      c.fillStyle = rgba(color, gone ? 0.12 : 0.3);
      c.fillRect(b.x, b.y, b.w, b.h);
      c.strokeStyle = color;
      c.lineWidth = 2;
      c.setLineDash(gone ? [6, 4] : []);
      c.strokeRect(b.x, b.y, b.w, b.h);
      c.setLineDash([]);
    }
    kept.key = key;
    kept.page = fixedPicture(page);
  }
  ui.ctx.drawImage(kept.page!, r.x, r.y, r.w, r.h);
  return placed;
}

export interface CardPlace<T> {
  readonly item: T;
  readonly rect: Rect;
  /** Below the ship. */
  readonly low: boolean;
  /** The bend of its lines, so that lines beside each other never meet. */
  readonly level: number;
}
/** Cards above and below the ship, each as near to its parts as its neighbours allow. */
export function layCards<T extends { x: number; y: number }>(
  r: Rect,
  cards: readonly T[],
  cardH: number,
  gap = 12,
  widest = 300,
): CardPlace<T>[] {
  const middle = r.y + r.h / 2,
    most = Math.max(1, Math.ceil(cards.length / 2), cardsInRow(r.w)),
    rows: [T[], T[]] = [[], []];
  // Port goes above, starboard below; the middle goes where there is room.
  for (const card of [...cards].sort(
    (a, b) => Math.abs(b.y - middle) - Math.abs(a.y - middle),
  )) {
    const side =
      Math.abs(card.y - middle) < 14
        ? +(rows[0].length > rows[1].length)
        : +(card.y > middle);
    rows[rows[side]!.length < most ? side : 1 - side]!.push(card);
  }
  return rows.flatMap((row, low) => {
    row.sort((a, b) => a.x - b.x);
    const w = Math.min(
        widest,
        (r.w - gap * (row.length - 1)) / Math.max(1, row.length),
      ),
      y = low ? r.y + r.h - cardH : r.y,
      xs = row.map((card) =>
        Math.max(r.x, Math.min(r.x + r.w - w, card.x - w / 2)),
      );
    for (let i = 1; i < xs.length; i++)
      xs[i] = Math.max(xs[i]!, xs[i - 1]! + w + gap);
    for (let i = xs.length - 1; i >= 0; i--)
      xs[i] = Math.min(
        xs[i]!,
        i === xs.length - 1 ? r.x + r.w - w : xs[i + 1]! - w - gap,
      );
    return row.map((item, i) => ({
      item,
      rect: { x: xs[i]!, y, w, h: cardH },
      low: !!low,
      level: (low ? y : y + cardH) + (low ? -1 : 1) * (10 + (i % 3) * 8),
    }));
  });
}
export interface Wire {
  /** The middle of its part, where it ends, and that part on the page. */
  readonly end: readonly [number, number];
  readonly box: Rect;
  /** The card it comes from, and the height at which it turns. */
  readonly card: Rect;
  readonly low: boolean;
  readonly level: number;
}
/** How far a line may go beside its part, in steps of 8 points, and what one step costs. Running over
 * something costs 1. */
const LANES = 45,
  LANE_COST = 0.02;
/** The corners of each line. It goes straight to its part, or round what it would run over: another
 * line, or a part that is not its own. */
export function layWires(
  wires: readonly Wire[],
  /** Lit parts without a line. */
  others: readonly Rect[] = [],
): (readonly [number, number])[][] {
  const laid: { x: number; top: number; bottom: number }[] = [],
    paths: (readonly [number, number])[][] = [];
  const boxes = [...wires.map((wire) => wire.box), ...others];
  const order = wires
    .map((wire, i) => ({ wire, i }))
    .sort(
      (a, b) =>
        Math.abs(a.wire.end[1] - a.wire.level) -
        Math.abs(b.wire.end[1] - b.wire.level),
    );
  for (const { wire, i } of order) {
    const { card, low, level } = wire,
      [x, y] = wire.end,
      top = Math.min(level, y),
      bottom = Math.max(level, y),
      foreign = boxes.filter((_, n) => n !== i),
      meets = (left: number, right: number, high: number, deep: number) =>
        foreign.filter(
          (b) =>
            right > b.x - 3 &&
            left < b.x + b.w + 3 &&
            b.y < deep &&
            b.y + b.h > high,
        ).length;
    let best = x,
      least = Infinity;
    for (let step = 0; step <= LANES && step * LANE_COST < least; step++)
      for (const lane of step ? [x + step * 8, x - step * 8] : [x]) {
        const left = Math.min(lane, x),
          right = Math.max(lane, x),
          cost =
            step * LANE_COST +
            meets(lane, lane, top, bottom) +
            // The last piece goes sideways, to the part.
            (step ? meets(left, right, y - 1, y + 1) : 0) +
            laid.filter(
              (l) =>
                l.x > left - 7 &&
                l.x < right + 7 &&
                l.top < bottom &&
                l.bottom > top &&
                (Math.abs(l.x - lane) < 7 || (l.top < y && l.bottom > y)),
            ).length;
        if (cost < least - 1e-6) [best, least] = [lane, cost];
      }
    laid.push({ x: best, top, bottom });
    const from = Math.max(card.x + 14, Math.min(card.x + card.w - 14, best));
    paths[i] = [
      [from, low ? card.y : card.y + card.h] as const,
      ...(Math.abs(from - best) > 1
        ? [[from, level] as const, [best, level] as const]
        : []),
      ...(best === x ? [] : [[best, y] as const]),
      [x, y] as const,
    ];
  }
  return paths;
}
export const cardsInRow = (w: number) =>
  Math.max(1, Math.floor((w + 12) / 232));
