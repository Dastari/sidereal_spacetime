import type {
  StationFixture,
  StationPlan,
  StationPoint,
} from "@sidereal/content/station-plan";
import type {
  StationFacing,
  StationFloorLine,
} from "@sidereal/content/station-wayfinding";
import { signTextWidth } from "@sidereal/content/station-sign-text";
import { FACING_DIR } from "@sidereal/sim/station-floor-signs";
import type { DeckPicture } from "./print";
import { board, boardLegs, exitPage } from "./overhead";
import { PANEL_LOOKS, type WayOut } from "./pages";
import { areaTile, signColor, type SignPage, type SignQuads } from "./quads";

/** Frame, heading and foot of the map board, in metres. */
export const ROUTE_MAP = { foot: 0.45, head: 0.72, pad: 0.3 } as const;
const TEXT = signColor("#f4f7fa"),
  QUIET = signColor("#b9c3cf"),
  HERE = signColor("#ff4d5e"),
  WALL = signColor("#39424e");

function stroke(
  page: SignPage,
  points: readonly StationPoint[],
  width: number,
  color: ReturnType<typeof signColor>,
  layer: number,
) {
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, b] = [points[i], points[i + 1]];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const long = Math.hypot(dx, dy);
    // Clockwise from upright; a little longer, so corners close.
    page.mark(
      "solid",
      (a[0] + b[0]) / 2,
      (a[1] + b[1]) / 2,
      width,
      long + width * 0.8,
      color,
      layer,
      Math.atan2(dx, dy),
    );
  }
}

/**
 * The floor lines of a deck on a standing board, in the same colours, north
 * up: rooms, lines, the letter and name of each area, berths and "you are here".
 */
export function routeMap(
  out: SignQuads,
  plan: StationPlan,
  lines: readonly StationFloorLine[],
  spec: StationFixture,
  facing: StationFacing,
  floorZ: number,
  color: string,
  way?: WayOut,
) {
  const [width, , top] = spec.size ?? [5.8, 0.3, 4.4];
  const { foot, head, pad } = ROUTE_MAP;
  const height = top - foot;
  const [fx, fy] = FACING_DIR[facing];
  const page = board(
    out,
    [spec.at[0] - fx * 0.06, spec.at[1] - fy * 0.06],
    floorZ + foot,
    width,
    height,
    facing,
    way ? TEXT : signColor(color),
    0,
    false,
    way && PANEL_LOOKS.evacuation.body,
  );
  boardLegs(out, spec.at, facing, width, floorZ, foot);
  if (way) return exitPage(page, width, height, way, facing);
  const deck: DeckPicture = {
    blocks: [],
    routes: [],
    labels: [],
    here: { x: 0, y: 0, tx: 0, ty: 0 },
  };
  // Nobody walks on a landing pad, and with the pads the rest would be too small to read. Their
  // numbers stand at the lobby whose lifts go down to the hangars.
  const pads = plan.berths.filter(({ kind }) => kind === "pad"),
    outside = new Set(pads.map(({ room }) => room)),
    rooms = plan.rooms.filter(
      (r) =>
        r.wing === spec.wing &&
        r.deck === spec.deck &&
        r.kind !== "void" &&
        !outside.has(r.id),
    ),
    lobby = plan.links
      .filter(
        ({ kind, stops }) => kind === "lift" && stops.some((s) => s.deck < 0),
      )
      .flatMap(({ stops }) => stops)
      .map((stop) => rooms.find(({ id }) => id === stop.room))
      .find((room) => room);
  const x0 = Math.min(...rooms.map((r) => r.rect[0])),
    y0 = Math.min(...rooms.map((r) => r.rect[1])),
    x1 = Math.max(...rooms.map((r) => r.rect[2])),
    y1 = Math.max(...rooms.map((r) => r.rect[3]));
  const scale = Math.min(
    (width - pad * 2) / (x1 - x0),
    (height - head - pad * 1.4) / (y1 - y0),
  );
  const middleY = (pad * 0.4 - head) / 2;
  const at = ([x, y]: StationPoint): StationPoint => [
    (x - (x0 + x1) / 2) * scale,
    (y - (y0 + y1) / 2) * scale + middleY,
  ];
  const districts = new Map(plan.districts.map((d) => [d.id, d]));
  const [hx, hy] = at(spec.at);
  // Names keep off each other and off the mark of the reader.
  const taken: [x0: number, y0: number, x1: number, y1: number][] = [
    [hx - 0.1, hy - 0.1, hx + 0.1, hy + 0.1],
  ];
  /** The first of these places where nothing stands yet, else the first. */
  const free = (w: number, h: number, places: readonly StationPoint[]) => {
    const boxes = places.map(
        ([x, y]) => [x - w / 2, y - h / 2, x + w / 2, y + h / 2] as const,
      ),
      i = boxes.findIndex(
        ([x0, y0, x1, y1]) =>
          Math.max(-x0, x1) < width / 2 - pad &&
          y1 < height / 2 - head &&
          !taken.some((t) => x0 < t[2] && x1 > t[0] && y0 < t[3] && y1 > t[1]),
      ),
      found = Math.max(0, i);
    taken.push([...boxes[found]!]);
    return places[found]!;
  };
  for (const room of rooms) {
    const [px, py] = at([
      (room.rect[0] + room.rect[2]) / 2,
      (room.rect[1] + room.rect[3]) / 2,
    ]);
    const [w, h] = [
      (room.rect[2] - room.rect[0]) * scale,
      (room.rect[3] - room.rect[1]) * scale,
    ];
    const open = room.access === "public";
    deck.blocks.push({
      x: px,
      y: py,
      w: w - 0.012,
      h: h - 0.012,
      color:
        open && !room.secret ? districts.get(room.district)!.color : undefined,
    });
  }
  for (const line of lines)
    if (line.wing === spec.wing && line.deck === spec.deck)
      deck.routes.push({ points: line.points.map(at), color: line.tile.color });
  for (const berth of plan.berths) {
    const room = rooms.find((r) => r.id === berth.room);
    if (
      !room ||
      room.secret ||
      room.access !== "public" ||
      berth.kind === "eva"
    )
      continue;
    const [px, py] = at(berth.at);
    const [nx, ny] = berth.normal,
      [x, y] = free(
        signTextWidth(berth.id, 0.11, "label"),
        0.11,
        // Outside the hull, further out, or along it.
        [
          [0.16, 0.12, 0],
          [0.28, 0.26, 0],
          [0.16, 0.12, 0.24],
          [0.16, 0.12, -0.24],
        ].map(([ox, oy, along]): StationPoint => [
          px + nx * ox! + ny * along!,
          py + ny * oy! + nx * along!,
        ]),
      );
    deck.labels.push({ text: berth.id, x, y });
  }
  if (lobby) {
    const text = pads.map(({ id }) => id).join(" "),
      [x, y] = at([
        (lobby.rect[0] + lobby.rect[2]) / 2,
        (lobby.rect[1] + lobby.rect[3]) / 2,
      ]),
      wide = signTextWidth(text, 0.11, "label"),
      place = free(wide, 0.11, [
        [x, y],
        [x, y - 0.2],
        [x + wide, y],
        [x - wide, y],
      ]);
    deck.labels.push({ text, x: place[0], y: place[1] });
  }
  // One name for each area, on its largest public room.
  for (const d of plan.districts) {
    const size = (r: (typeof rooms)[number]) =>
      (r.rect[2] - r.rect[0]) * (r.rect[3] - r.rect[1]);
    const room = rooms
      .filter((r) => r.district === d.id && r.access === "public" && !r.secret)
      .sort((a, b) => size(b) - size(a))[0];
    if (!room) continue;
    const [px, py] = at([
      (room.rect[0] + room.rect[2]) / 2,
      (room.rect[1] + room.rect[3]) / 2,
    ]);
    // The tile and the name under it.
    const [x, y] = free(
      Math.max(0.28, signTextWidth(d.name, 0.13, "label")),
      0.54,
      [0, 0.45, -0.45].flatMap((aside) =>
        [0, 0.15, -0.15, 0.3, -0.3, 0.45, -0.45].map((up): StationPoint => [
          px + aside,
          py - 0.06 + up,
        ]),
      ),
    );
    deck.labels.push({ text: d.name, x, y, badge: d });
  }
  const here = "You are here",
    wide = signTextWidth(here, 0.14, "label"),
    aside = wide / 2 + 0.14,
    [tx, ty] = free(wide, 0.18, [
      [hx + aside, hy],
      [hx - aside, hy],
      [hx, hy - 0.24],
      [hx, hy + 0.24],
      [hx + aside, hy - 0.2],
      [hx - aside, hy - 0.2],
    ]);
  deck.here = { x: hx, y: hy, tx, ty };
  if (out.painter)
    return out.painter.paint(page, width, height, signColor(color), {
      kind: "map",
      title: spec.text ?? `Deck ${spec.deck}`,
      deck,
    });
  page.text(
    (spec.text ?? `Deck ${spec.deck}`).toUpperCase(),
    pad - width / 2,
    height / 2 - head + 0.2,
    0.32,
    TEXT,
    { layer: 1 },
  );
  page.mark(
    "solid",
    0,
    height / 2 - head + 0.04,
    width - 0.5,
    0.03,
    signColor(color),
    1,
  );
  for (const b of deck.blocks)
    page.mark(
      "solid",
      b.x,
      b.y,
      b.w,
      b.h,
      b.color ? signColor(b.color, 0.26) : WALL,
      1,
    );
  for (const line of deck.routes)
    stroke(page, line.points, 0.045, signColor(line.color), 2);
  for (const { badge, text, x, y } of deck.labels) {
    if (badge)
      areaTile(page, badge, x, y + 0.12, [0.28, 0.28], 0.18, { layer: 3 });
    page.text(
      text,
      x,
      y - (badge ? 0.21 : 0.055),
      badge ? 0.13 : 0.11,
      badge ? TEXT : QUIET,
      { align: "center", layer: badge ? 4 : 3 },
    );
  }
  page.mark("round", hx, hy, 0.17, 0.17, TEXT, 5);
  page.mark("round", hx, hy, 0.12, 0.12, HERE, 6);
  page.text(here, tx, ty - 0.05, 0.14, HERE, { align: "center", layer: 6 });
}
