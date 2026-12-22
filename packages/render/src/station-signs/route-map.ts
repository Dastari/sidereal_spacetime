import type {
  StationFixture,
  StationPlan,
  StationPoint,
} from "@sidereal/content/station-plan";
import type {
  StationFacing,
  StationFloorLine,
} from "@sidereal/content/station-wayfinding";
import { FACING_DIR } from "@sidereal/sim/station-floor-signs";
import { board, boardFacing, boardLegs, type SignCover } from "./overhead";
import { signColor, type SignPage, type SignQuads } from "./quads";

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
  view: StationFacing,
  floorZ: number,
  color: string,
): SignCover {
  const facing = boardFacing(spec.rotationDeg, view);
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
    signColor(color),
    0,
  );
  boardLegs(out, spec.at, facing, width, floorZ, foot);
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
  const rooms = plan.rooms.filter(
    (r) => r.wing === spec.wing && r.deck === spec.deck && r.kind !== "void",
  );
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
    page.mark(
      "solid",
      px,
      py,
      w - 0.012,
      h - 0.012,
      open ? signColor(districts.get(room.district)!.color, 0.26) : WALL,
      1,
    );
  }
  for (const line of lines)
    if (line.wing === spec.wing && line.deck === spec.deck)
      stroke(page, line.points.map(at), 0.045, signColor(line.tile.color), 2);
  // One name for each area, on its largest public room.
  for (const d of plan.districts) {
    const size = (r: (typeof rooms)[number]) =>
      (r.rect[2] - r.rect[0]) * (r.rect[3] - r.rect[1]);
    const room = rooms
      .filter((r) => r.district === d.id && r.access === "public")
      .sort((a, b) => size(b) - size(a))[0];
    if (!room) continue;
    const [px, py] = at([
      (room.rect[0] + room.rect[2]) / 2,
      (room.rect[1] + room.rect[3]) / 2,
    ]);
    page.mark("round", px, py + 0.06, 0.28, 0.28, signColor(d.color), 3);
    page.text(d.letter, px, py - 0.03, 0.18, signColor("#0b0e13"), {
      align: "center",
      layer: 4,
    });
    page.text(d.name, px, py - 0.27, 0.13, TEXT, { align: "center", layer: 4 });
  }
  for (const berth of plan.berths) {
    const room = rooms.find((r) => r.id === berth.room);
    if (!room || berth.kind === "eva") continue;
    const [px, py] = at(berth.at);
    page.text(
      berth.id,
      px + berth.normal[0] * 0.16,
      py + berth.normal[1] * 0.12 - 0.05,
      0.11,
      QUIET,
      { align: "center", layer: 3 },
    );
  }
  const [hx, hy] = at(spec.at);
  page.mark("round", hx, hy, 0.17, 0.17, TEXT, 5);
  page.mark("round", hx, hy, 0.12, 0.12, HERE, 6);
  page.text("You are here", hx + 0.14, hy - 0.05, 0.14, HERE, { layer: 6 });
  return { at: spec.at, facing, width, height, bottom: foot };
}
