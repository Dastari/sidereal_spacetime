/**
 * The sunken channel of a hangar berth (issue #903). The lower hull of a ship hangs under the deck, so
 * the floor of a bay is a row of covers over a channel. They slide apart round the ship only: where no
 * hull is, the floor is whole. Drawing and walking both ask here, so the edge that one sees is the edge
 * that stops people. Frame: `u` metres along the wall, `v` metres into the room from the mouth.
 */
import type {
  StationBerth,
  StationPlan,
  StationPoint,
  StationRect,
} from "@sidereal/content/station-plan";
import type { DeckColliderSegment } from "./construction-collision";
import { segmentDistance } from "./cargo-carrier-collision";
import { EVA, type EvaShipModel } from "./eva";
import {
  bayFloor,
  berthFrame,
  berthHoldsShip,
  type StationPose,
} from "./station-docking";

export const STATION_CHANNEL = {
  /** Each cover, along the way of the ship. */
  rowM: 1,
  /** Rows in front of the mouth, over its sill. */
  sillRows: 1,
  /** Floor of the channel, under the keel of every ship (station-channel-hull.test.ts). */
  depthM: 1.5,
  /** Fixed floor along the side walls, where carts and drums stand; less, or next to none, where
   * the widest ship needs the room. */
  wideRimM: 1.5,
  rimM: 0.5,
  narrowRimM: 0.1,
  /** Fixed floor at the back, where people come in; less where the longest hull
   * of the berth needs the room. */
  backM: 4,
  /** The hull line to a cover, */
  clearM: 1.05,
  /** and where the room is narrow: the lower hull with its lamps just passes, which
   * station-channel-hull.test.ts measures on every ship. */
  leastM: 0.97,
  /** A cover comes this near to the hull only to leave a way this wide beside it. */
  wayM: 1,
  /** Toes over the edge of a cover: so far a body may stand over it. */
  toeM: 0.22,
  /** The covers draw up to a ship that is held, and open again before it leaves (s). */
  settleSeconds: 2.5,
  /** Round a ship that moves they open this far ahead, in all directions (m). */
  aheadM: 14,
} as const;
const C = STATION_CHANNEL;

export interface StationChannel {
  berthId: string;
  /** Along the wall: the two sides of the channel. */
  sides: readonly [number, number];
  /** And the side walls. */
  walls: readonly [number, number];
  /** Rows of covers from the mouth to the back, without those over the sill. */
  rows: number;
  /** The channel inside of the room on the grid of the wing: x0, y0, x1, y1. */
  rect: StationRect;
}
/** The longest and the widest hull of each size (m). */
const LONGEST_M = { S: 20, M: 31, L: 42, XL: 60 } as const,
  WIDEST_M = { S: 12, M: 18, L: 22, XL: 40 } as const;
const channels = new WeakMap<StationPlan, Map<string, StationChannel | null>>();
/** The channel of a berth that lies in a bay. */
export function stationChannel(
  plan: StationPlan,
  berth: StationBerth,
): StationChannel | undefined {
  let of = channels.get(plan);
  if (!of) channels.set(plan, (of = new Map()));
  let found = of.get(berth.id);
  if (found === undefined) of.set(berth.id, (found = channelOf(plan, berth)));
  return found ?? undefined;
}
function channelOf(
  plan: StationPlan,
  berth: StationBerth,
): StationChannel | null {
  const room = plan.rooms.find(({ id }) => id === berth.room);
  if (berth.kind !== "bay" || !room) return null;
  const [x0, y0, x1, y1] = bayFloor(plan, berth),
    [nx, ny] = berth.normal,
    // `along` of the berth frame, on the grid of the wing.
    a: StationPoint = [ny, -nx],
    on = (dir: StationPoint, x: number, y: number) =>
      (x - berth.at[0]) * dir[0] + (y - berth.at[1]) * dir[1],
    us = [on(a, x0, y0), on(a, x1, y1)].sort((p, q) => p - q),
    depth = Math.max(-on(berth.normal, x0, y0), -on(berth.normal, x1, y1)),
    spare = (depth - LONGEST_M[berth.maxClass]) / 2 - C.clearM,
    rows = Math.floor(
      (depth - Math.min(C.backM, Math.max(0, spare))) / C.rowM + 1e-6,
    ),
    beside = (us[1]! - us[0]! - WIDEST_M[berth.maxClass]) / 2,
    rim =
      beside >= C.wideRimM + C.clearM
        ? C.wideRimM
        : beside >= C.rimM + C.leastM
          ? C.rimM
          : C.narrowRimM,
    sides = [us[0]! + rim, us[1]! - rim] as const,
    grid = (u: number, v: number) =>
      [
        berth.at[0] + a[0] * u - nx * v,
        berth.at[1] + a[1] * u - ny * v,
      ] as const,
    p = grid(sides[0], 0),
    q = grid(sides[1], rows * C.rowM);
  return {
    berthId: berth.id,
    sides,
    walls: [us[0]!, us[1]!],
    rows,
    rect: [
      Math.min(p[0], q[0]),
      Math.min(p[1], q[1]),
      Math.max(p[0], q[0]),
      Math.max(p[1], q[1]),
    ],
  };
}

/** A ship over a channel, station frame. */
export interface ChannelShip {
  pose: StationPose;
  model: Pick<EvaShipModel, "hull" | "entries" | "engines">;
  /** 0: the covers stand close round a ship that rests; 1: they make way for one
   * that moves, wider the nearer it is. */
  ahead: number;
  /** How far the bridges to its hatches are out, 0 to 1. */
  bridge: number;
}
/** What covers and bridges do for a ship, by what its berth does with it. */
export function channelMotion(
  phase: string | undefined,
  /** Since that phase began. */
  seconds: number,
): Pick<ChannelShip, "ahead" | "bridge"> {
  const t = Math.min(1, Math.max(0, seconds / C.settleSeconds));
  return phase === "docked"
    ? { ahead: 1 - t, bridge: 1 }
    : phase === "releasing"
      ? { ahead: t, bridge: 1 - t }
      : { ahead: 1, bridge: 0 };
}

/** The two edges of the covers of a row; shut when both are the same. */
export type ChannelGap = readonly [number, number];
/** The first row lies over the sill. */
export const channelRowAt = (index: number) => (index - C.sillRows) * C.rowM;
export const channelRowCount = ({ rows }: StationChannel) => rows + C.sillRows;

const berthPoint = (
  f: ReturnType<typeof berthFrame>,
  { x, y, heading }: StationPose,
) => {
  const cos = Math.cos(heading),
    sin = Math.sin(heading);
  return ([px, py]: readonly [number, number]) => {
    const dx = x + px * cos - py * sin - f.at[0],
      dy = y + px * sin + py * cos - f.at[1];
    return [
      dx * f.along[0] + dy * f.along[1],
      -(dx * f.out[0] + dy * f.out[1]),
    ] as const;
  };
};

/** Engines that stand in the mouth of a bay: along the wall and up, with their half sizes (m). */
export function enginesInMouth(
  plan: StationPlan,
  berth: StationBerth,
  { pose, model }: Pick<ChannelShip, "pose" | "model">,
) {
  const toBerth = berthPoint(berthFrame(plan, berth), pose);
  return (model.engines ?? []).flatMap(
    ({ at, upM, lengthM, halfWidthM, halfHeightM }) => {
      const a = toBerth(at),
        b = toBerth([at[0], at[1] - lengthM]);
      if (a[1] * b[1] >= 0) return [];
      const t = a[1] / (a[1] - b[1]);
      return [{ u: a[0] + (b[0] - a[0]) * t, upM, halfWidthM, halfHeightM }];
    },
  );
}

/** How far the covers are open in every row for a ship. */
export function channelGaps(
  plan: StationPlan,
  berth: StationBerth,
  channel: StationChannel,
  { pose, model, ahead }: Omit<ChannelShip, "bridge">,
): ChannelGap[] {
  const toBerth = berthPoint(berthFrame(plan, berth), pose),
    [lo, hi] = channel.sides,
    middle = (lo + hi) / 2,
    // Ahead of the hull the covers open less the farther they are away.
    slope = ahead > 1e-3 ? 1 / ahead : Infinity,
    reach = C.rowM / 2 + C.clearM,
    count = channelRowCount(channel),
    least = new Array<number>(count).fill(Infinity),
    most = new Array<number>(count).fill(-Infinity);
  for (const { outline } of model.hull) {
    const loop = outline.outer.map(toBerth);
    loop.forEach((a, i) => {
      const b = loop[(i + 1) % loop.length]!,
        span = b[1] - a[1];
      for (let row = 0; row < count; row++) {
        const at = channelRowAt(row) + C.rowM / 2;
        // Between these places on a side of the hull the farthest one lies.
        for (const v of [a[1], b[1], at - reach, at + reach]) {
          const flat = Math.abs(span) < 1e-9;
          if (flat && v !== a[1] && v !== b[1]) continue;
          const t = flat ? (v === a[1] ? 0 : 1) : (v - a[1]) / span;
          if (t < -1e-9 || t > 1 + 1e-9) continue;
          const away = Math.max(0, Math.abs(v - at) - reach),
            less = away < 1e-9 ? 0 : away * slope;
          if (less === Infinity) continue;
          const u = a[0] + (b[0] - a[0]) * t;
          least[row] = Math.min(least[row]!, u + less);
          most[row] = Math.max(most[row]!, u - less);
        }
      }
    });
  }
  return least.map((a, row) => {
    const b = most[row]!;
    // As wide as asked for, but a way beside the ship stays open if it can.
    const left = Math.max(
        a - C.clearM,
        Math.min(a - C.leastM, channel.walls[0] + C.wayM),
      ),
      right = Math.min(
        b + C.clearM,
        Math.max(b + C.leastM, channel.walls[1] - C.wayM),
      );
    // A hull beside the bay is not in its channel.
    if (!(left < right) || right <= lo || left >= hi) return [middle, middle];
    return [
      Math.min(middle, Math.max(lo, left)),
      Math.max(middle, Math.min(hi, right)),
    ];
  });
}
export const channelOpen = ([a, b]: ChannelGap) => b - a > 1e-3;

export interface ChannelBridge {
  entryId: string;
  /** 0 at the lower side of `u`, 1 at the upper. */
  side: 0 | 1;
  /** Its middle and half the clear width of the hatch, `v`. */
  at: number;
  halfM: number;
  /** From the cover to its end: the ship's door when it is all the way out, `u`. */
  from: number;
  to: number;
  out: boolean;
}
/** The bridges to the hatches in the sides of a ship. */
export function channelBridges(
  plan: StationPlan,
  berth: StationBerth,
  gaps: readonly ChannelGap[],
  { pose, model, bridge }: Omit<ChannelShip, "ahead">,
): ChannelBridge[] {
  if (bridge < 1e-3) return [];
  const f = berthFrame(plan, berth),
    toBerth = berthPoint(f, pose);
  return model.entries.flatMap((entry) => {
    const { hatch, normal } = entry,
      [to, at] = toBerth(hatch),
      across = toBerth([hatch[0] + normal[0], hatch[1] + normal[1]])[0]! - to;
    if (Math.abs(across) < 0.9) return [];
    const half = entry.clearHalfM ?? EVA.doorwayHalfM,
      side = across > 0 ? 1 : 0,
      rows = gaps.slice(
        Math.max(0, Math.floor((at - half) / C.rowM) + C.sillRows),
        Math.max(0, Math.ceil((at + half) / C.rowM) + C.sillRows),
      );
    if (!rows.some(channelOpen)) return [];
    // The bridge starts at the cover that is farthest back.
    const edges = rows.map((gap) => gap[side]),
      from = side ? Math.max(...edges) : Math.min(...edges),
      // It comes out from under the one nearest to the ship.
      near = side ? Math.min(...edges) : Math.max(...edges);
    // Hardly out: nobody can stand on it yet.
    if (Math.abs(to - near) * bridge < C.toeM + 0.01) return [];
    return [
      {
        entryId: entry.id,
        side,
        at,
        halfM: half,
        from,
        to: near + (to - near) * bridge,
        out: bridge > 1 - 1e-3,
      } as const,
    ];
  });
}

// ------------------------------------------------------------------ people

/** The edges that stop a body lie a little inside a gap: toes reach over it. */
const edgeLines = (gap: ChannelGap): ChannelGap => {
  const m = (gap[0] + gap[1]) / 2;
  return channelOpen(gap)
    ? [Math.min(m, gap[0] + C.toeM), Math.max(m, gap[1] - C.toeM)]
    : gap;
};
/** A wall along the edge of the open covers, with a way over each bridge. */
export function channelWalls(
  plan: StationPlan,
  berth: StationBerth,
  gaps: readonly ChannelGap[],
  bridges: readonly ChannelBridge[],
): DeckColliderSegment[] {
  const f = berthFrame(plan, berth),
    out: DeckColliderSegment[] = [],
    place = (u: number, v: number): StationPoint => [
      f.at[0] + f.along[0] * u - f.out[0] * v,
      f.at[1] + f.along[1] * u - f.out[1] * v,
    ],
    put = (p: readonly [number, number], q: readonly [number, number]) => {
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-6) return;
      out.push({
        id: `channel:${berth.id}:${out.length}`,
        a: place(...p),
        b: place(...q),
        halfWidthM: 0,
      });
    },
    /** The parts of `[a, b]` that no bridge takes away. */
    without = (a: number, b: number, cuts: [number, number][]) => {
      let parts: [number, number][] = [[Math.min(a, b), Math.max(a, b)]];
      for (const [p, q] of cuts)
        parts = parts.flatMap(([s, t]): [number, number][] =>
          q <= s || p >= t
            ? [[s, t]]
            : [
                ...(p > s ? [[s, p] as [number, number]] : []),
                ...(q < t ? [[q, t] as [number, number]] : []),
              ],
        );
      return parts;
    };
  const lines = gaps.map(edgeLines),
    shut = (row: number) => !gaps[row] || !channelOpen(gaps[row]!);
  for (const side of [0, 1] as const) {
    const sign = side ? 1 : -1,
      own = bridges.filter((b) => b.side === side);
    let from: readonly [number, number] | undefined;
    gaps.forEach((_, row) => {
      const v = channelRowAt(row);
      if (shut(row)) return;
      const u = lines[row]![side];
      from ??= [u, v];
      // Rows with the same edge make one wall.
      if (!shut(row + 1) && Math.abs(lines[row + 1]![side] - u) < 1e-9) return;
      for (const [a, b] of without(
        from[1],
        v + C.rowM,
        own.map((x) => [x.at - x.halfM, x.at + x.halfM]),
      ))
        put([u, a], [u, b]);
      from = undefined;
    });
    // Across, where the edge steps from one row to the next. A row that is shut
    // has its floor up to the middle.
    for (let row = 0; row <= gaps.length; row++) {
      const v = channelRowAt(row);
      if (shut(row - 1) === shut(row) && shut(row)) continue;
      if (shut(row - 1) !== shut(row)) {
        // Both sides together close the end.
        if (side) continue;
        const [a, b] = lines[shut(row) ? row - 1 : row]!;
        put([a, v], [b, v]);
        continue;
      }
      const p = lines[row - 1]![side],
        q = lines[row]![side];
      if (Math.abs(p - q) < 1e-9) continue;
      const cuts = own
        .filter((x) => Math.abs(v - x.at) < x.halfM)
        .map((x): [number, number] => [
          Math.min(x.from, x.to),
          Math.max(x.from, x.to),
        ]);
      for (const [a, b] of without(p, q, cuts)) put([a, v], [b, v]);
    }
    for (const { at, halfM, to, out: whole } of own) {
      for (const way of [-1, 1]) {
        // From the edge of the cover beside the bridge.
        const v = at + way * halfM,
          row = Math.floor(v / C.rowM + way * 1e-6) + C.sillRows,
          edge = !shut(row) && lines[row]![side];
        if (edge !== false && (to - edge) * sign < 0) put([edge, v], [to, v]);
      }
      if (!whole) put([to, at - halfM], [to, at + halfM]);
    }
  }
  return out;
}

/** A ship over the channel of a berth. */
export interface ShipOverChannel {
  berthId: string;
  /** The ship that the berth holds, if whoever asked has named it. */
  heldId?: string;
  ship: ChannelShip;
}
/** All that follows from where the ship is. */
export interface ChannelState {
  ship: ChannelShip;
  berth: StationBerth;
  channel: StationChannel;
  gaps: readonly ChannelGap[];
  bridges: readonly ChannelBridge[];
  segments: readonly DeckColliderSegment[];
  /** The middle of the channel, for whoever asks only for what is near. */
  middle: { x: number; y: number };
}
const states = new WeakMap<
  StationPlan,
  Map<string, { key: string; model: object; state: ChannelState }>
>();
/** Worked out once while the ship rests; the last answer of each berth is kept. */
export function channelState(
  plan: StationPlan,
  { berthId, ship }: ShipOverChannel,
): ChannelState | undefined {
  const { pose, model, ahead, bridge } = ship,
    key = [pose.x, pose.y, pose.heading, ahead, bridge].join();
  let kept = states.get(plan);
  if (!kept) states.set(plan, (kept = new Map()));
  const last = kept.get(berthId);
  if (last?.key === key && last.model === model) return last.state;
  const berth = plan.berths.find(({ id }) => id === berthId),
    channel = berth && stationChannel(plan, berth);
  if (!berth || !channel) return undefined;
  const gaps = channelGaps(plan, berth, channel, ship),
    bridges = channelBridges(plan, berth, gaps, ship),
    f = berthFrame(plan, berth),
    v = (channel.rows * C.rowM) / 2,
    state: ChannelState = {
      ship,
      berth,
      channel,
      gaps,
      bridges,
      segments: channelWalls(plan, berth, gaps, bridges),
      middle: { x: f.at[0] - f.out[0] * v, y: f.at[1] - f.out[1] * v },
    };
  kept.set(berthId, { key, model, state });
  return state;
}

/**
 * Where somebody stands after the covers have moved: the same place, or the
 * nearest one on a cover or the fixed floor. The covers open in front of a ship
 * with a slope, so a step is never longer than the way the ship has come.
 */
export function channelStand(
  plan: StationPlan,
  { berth, channel, gaps, bridges, segments }: ChannelState,
  at: StationPoint,
  radiusM: number,
): StationPoint {
  const f = berthFrame(plan, berth),
    dx = at[0] - f.at[0],
    dy = at[1] - f.at[1],
    u = dx * f.along[0] + dy * f.along[1],
    v = -(dx * f.out[0] + dy * f.out[1]),
    // A hair more than the walls ask for, so that the next step is free.
    keep = radiusM + 0.01,
    [wall0, wall1] = channel.walls,
    count = gaps.length;
  if (
    v < channelRowAt(0) - keep ||
    v > channelRowAt(count) + keep ||
    u < wall0 ||
    u > wall1
  )
    return at;
  /** The nearest place on a bridge, or in the ship's door behind it. */
  const onBridge = (b: ChannelBridge) => {
    const sign = b.side ? 1 : -1,
      half = Math.max(0, b.halfM - keep),
      // Counted from the ship: towards it, and back to the cover.
      near = sign * b.to + (b.out ? -DOOR_M : keep),
      far = Math.max(near, sign * b.from + keep);
    return [
      sign * Math.min(far, Math.max(near, sign * u)),
      Math.min(b.at + half, Math.max(b.at - half, v)),
    ] as const;
  };
  const spots = bridges.map(onBridge),
    row = gaps[Math.floor(v / C.rowM) + C.sillRows];
  if (
    (!row ||
      !channelOpen(row) ||
      u <= edgeLines(row)[0] ||
      u >= edgeLines(row)[1] ||
      spots.some(([p, q]) => Math.hypot(p - u, q - v) < 0.03)) &&
    segments.every(({ a, b }) => segmentDistance(at, at, a, b) > radiusM - 1e-6)
  )
    return at;
  /** The open part that a body in the middle of `v` would touch. */
  const openAt = (v: number): ChannelGap | undefined => {
    let a = Infinity,
      b = -Infinity;
    const first = Math.max(0, Math.floor((v - keep) / C.rowM) + C.sillRows),
      last = Math.min(count - 1, Math.floor((v + keep) / C.rowM) + C.sillRows);
    for (let row = first; row <= last; row++)
      if (channelOpen(gaps[row]!)) {
        const line = edgeLines(gaps[row]!);
        a = Math.min(a, line[0]);
        b = Math.max(b, line[1]);
      }
    return a <= b ? [a - keep, b + keep] : undefined;
  };
  let best: readonly [number, number] | undefined,
    bestM = Infinity;
  const free = [wall0 + radiusM + WALL_M, wall1 - radiusM - WALL_M] as const,
    offer = (p: number, q: number) => {
      const d = Math.hypot(p - u, q - v);
      if (
        d < bestM - 1e-9 &&
        p >= free[0] &&
        p <= free[1] &&
        q >= radiusM + WALL_M
      ) {
        best = [p, q];
        bestM = d;
      }
    };
  for (const [p, q] of spots) offer(p, q);
  // The places nearest to a body lie beside it or just behind the edge of a row.
  const lines = [v];
  for (let row = 0; row <= count; row++)
    lines.push(
      channelRowAt(row) - keep - 1e-6,
      channelRowAt(row) + keep + 1e-6,
    );
  for (const q of lines) {
    if (Math.abs(q - v) >= bestM) continue;
    const open = openAt(q);
    if (!open || u <= open[0] || u >= open[1]) offer(u, q);
    else for (const p of open) offer(p, q);
  }
  if (!best) return at;
  const [p, q] = best;
  return [
    f.at[0] + f.along[0] * p - f.out[0] * q,
    f.at[1] + f.along[1] * p - f.out[1] * q,
  ];
}
/** Bridges go to the hatches in the sides. A door in the bow or stern opens over the channel: nobody
 * steps out there. */
export function channelUnderDoor(
  plan: StationPlan,
  over: readonly ShipOverChannel[],
  berthId: string,
  entryId: string,
): boolean {
  const ship = over.find((s) => s.berthId === berthId),
    state = ship && channelState(plan, ship),
    entry = ship?.ship.model.entries.find(({ id }) => id === entryId);
  if (!state || !entry || state.bridges.some((b) => b.entryId === entryId))
    return false;
  const { hatch, normal } = entry,
    [u, v] = berthPoint(
      berthFrame(plan, state.berth),
      ship.ship.pose,
    )([hatch[0] + normal[0] * 0.6, hatch[1] + normal[1] * 0.6]),
    gap = state.gaps[Math.floor(v / C.rowM) + C.sillRows];
  return !!gap && channelOpen(gap) && u > gap[0] && u < gap[1];
}

/** Half a station wall and a hair. */
const WALL_M = 0.13;
/** So deep in its door a walker is still on the station's side. */
const DOOR_M = 1.3;

const reaches = new WeakMap<object, number>();
/** From the middle of a ship to the farthest point of its hull (m). */
function hullReachM({ hull }: ChannelShip["model"]) {
  let reach = reaches.get(hull);
  if (reach === undefined) {
    reach = Math.max(
      0,
      ...hull.flatMap(({ outline }) =>
        outline.outer.map(([x, y]) => Math.hypot(x, y)),
      ),
    );
    reaches.set(hull, reach);
  }
  return reach;
}
/** A ship with the deeper hull as the station sees it. */
export interface DeepShip {
  id?: string;
  pose: StationPose;
  model: ChannelShip["model"];
  /** What the station does with it, if it has a berth. */
  berth?: { id: string; phase: string; seconds: number };
}
/** The ships whose lower hull is in the channel of a bay, or comes near to one. The server, the
 * player's own steps and the picture all ask here. */
export function shipsOverChannel(
  plan: StationPlan,
  ships: Iterable<DeepShip>,
): ShipOverChannel[] {
  const found = new Map<string, ShipOverChannel & { held: boolean }>();
  for (const { id, pose, model, berth: claim } of ships) {
    const held = !!claim && berthHoldsShip(claim.phase);
    for (const berth of plan.berths) {
      if (held && berth.id !== claim.id) continue;
      const channel = stationChannel(plan, berth);
      if (!channel || (!held && found.has(berth.id))) continue;
      const way = held
        ? "in"
        : comesNear(plan, berth, channel, pose, hullReachM(model));
      if (!way) continue;
      // The one that stands there counts before another that flies past.
      found.set(berth.id, {
        berthId: berth.id,
        ...(held && id && { heldId: id }),
        held,
        ship: {
          pose,
          model,
          ...channelMotion(held ? claim.phase : undefined, claim?.seconds ?? 0),
          // Nobody makes way for a ship that only passes in front.
          ...(way === "past" && { ahead: 0 }),
        },
      });
    }
  }
  return [...found.values()].map(({ held: _, ...over }) => over);
}
/** Does a ship fly in or out of a bay, or only past it? */
function comesNear(
  plan: StationPlan,
  berth: StationBerth,
  channel: StationChannel,
  pose: StationPose,
  reachM: number,
): "in" | "past" | undefined {
  const f = berthFrame(plan, berth),
    [u, v] = berthPoint(f, pose)([0, 0]),
    [lo, hi] = channel.sides;
  if (
    Math.hypot(
      Math.max(lo - u, 0, u - hi),
      Math.max(-v, 0, v - channel.rows * C.rowM),
    ) >
    reachM + C.aheadM
  )
    return undefined;
  const along =
    -Math.sin(pose.heading) * f.out[0] + Math.cos(pose.heading) * f.out[1];
  return u > lo && u < hi && Math.abs(along) > 0.8 ? "in" : "past";
}
