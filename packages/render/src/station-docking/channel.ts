/**
 * The covers over the channel of a hangar berth, the bridges to a ship's hatches and the cradle that
 * holds its lower hull (issue #903). Where they stand: `@sidereal/sim/station-channel`. The channel
 * itself belongs to the floor of the room.
 */
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { StationBerth, StationPlan } from "@sidereal/content/station-plan";
import {
  STATION_CHANNEL,
  channelBridges,
  channelGaps,
  channelRowAt,
  channelRowCount,
  type ChannelBridge,
  type ChannelGap,
  type ChannelShip,
  type StationChannel,
} from "@sidereal/sim/station-channel";
import { berthFrame } from "@sidereal/sim/station-docking";
import {
  berthNode,
  type BerthDetail,
  type BerthKit,
  type BerthPart,
  type BerthRow,
} from "./berth-kit";
import { HULL_FLOOR_SHAPES, hullFloor, type HullFloorBits } from "./hull-floor";

const { rowM } = STATION_CHANNEL;
/** Depth of the front piece of a cover, and its speed in metres a second: more
 * than that of a ship in a bay, so that the covers keep up with it. */
const FRONT_M = 0.6,
  SPEED = 6,
  /** The lower hull reaches this far over the hull line (m). */
  BELLY_M = 0.55,
  /** The floor of the channel is lit this far from the edge of the covers (m). */
  LIT_M = 1.3,
  /** This much of a cover stays under the rim. */
  UNDER_RIM_M = 0.3;
/** The front of a cover, short enough for the fixed floor beside the channel, and
 * plates of about four metres behind it. */
function coverLengths(reach: number) {
  const rest = reach + UNDER_RIM_M - FRONT_M,
    n = Math.max(1, Math.round(rest / 4));
  return [FRONT_M, ...Array.from({ length: n }, () => rest / n)];
}

export function createChannel(
  scene: Scene,
  parent: TransformNode,
  kit: BerthKit,
  plan: StationPlan,
  berth: StationBerth,
  channel: StationChannel,
) {
  const node = berthNode(
      `channel-${berth.id}`,
      scene,
      parent,
      berthFrame(plan, berth),
    ),
    [lo, hi] = channel.sides,
    middle = (lo + hi) / 2,
    shut: ChannelGap = [middle, middle],
    patched =
      plan.rooms.find(({ id }) => id === berth.room)?.floor === "patched";
  /** The front of a cover and what follows it, metres from the front. */
  const lengths = coverLengths((hi - lo) / 2),
    rowCount = channelRowCount(channel);
  let covers: BerthRow[] = [],
    /** Old hull plates in place of the covers behind the front, one side after the other. */
    plates: {
      row: BerthRow;
      sides: readonly [HullFloorBits, HullFloorBits];
    }[] = [],
    shade: BerthRow | undefined,
    clamps: BerthPart[] = [],
    bridges: BerthPart[] = [],
    dressed = "",
    detail: BerthDetail | undefined,
    target: readonly ChannelGap[] = [],
    now: [number, number][] = [],
    ship: ChannelShip | undefined,
    seenKey = "",
    settled = false;
  /** A piece whose front looks to the middle of the channel. */
  const place = (part: BerthPart, side: 0 | 1, along: number, into: number) => {
    // Along the wall as the docking rules count it is against X of the kit.
    part.node.position.set(-along, 0, -into);
    part.node.rotation.y = side ? Math.PI / 2 : -Math.PI / 2;
  };
  function build(next: BerthDetail) {
    for (const cover of covers) cover.dispose();
    for (const { row } of plates.splice(0)) row.dispose();
    shade?.dispose();
    detail = next;
    shade = kit.row(node, `channel-shade:${berth.id}`, next, (put) =>
      put("dock.channel.shade.1", 0, 1),
    );
    if (patched) {
      const reach = (hi - lo) / 2 + UNDER_RIM_M - FRONT_M,
        [one, other] = [0, 1].map((side) =>
          hullFloor(rowCount, reach, side + 1, next === "far"),
        );
      for (const shape of ["box", "rivet"] as const) {
        const sides = [one![shape], other![shape]] as const;
        if (sides[0].paints.length)
          plates.push({
            sides,
            row: kit.row(
              node,
              `channel:${berth.id}:${shape}`,
              next,
              (_, sink) => sink && HULL_FLOOR_SHAPES[shape](sink),
            ),
          });
      }
    }
    covers = (patched ? [FRONT_M] : lengths).map((length, i) =>
      kit.row(node, `channel:${berth.id}:${i}`, next, (put) => {
        if (i) put("dock.channel.cover.4", 0, length, 0, [1, length / 4, 1]);
        else put("dock.channel.edge.1", 0, FRONT_M);
      }),
    );
  }
  function dress() {
    const out = ship && detail ? channelBridges(plan, berth, target, ship) : [],
      rest = !!ship && ship.ahead < 1e-3,
      next = JSON.stringify([
        detail,
        out.map(({ entryId }) => entryId),
        rest && ship?.pose,
      ]);
    if (next !== dressed) {
      dressed = next;
      for (const part of clamps.splice(0)) part.dispose();
      for (const part of bridges.splice(0)) part.dispose();
      for (const bridge of out) addBridge(bridge);
      if (rest) addClamps(out);
    }
    out.forEach(({ side, at, from, to }, i) => {
      const part = bridges[i]!;
      place(part, side, from, at);
      part.node.scaling.z = Math.max(0.01, Math.abs(from - to) - 0.02);
    });
  }
  function addBridge({ entryId, halfM }: ChannelBridge) {
    const wide = halfM * 2 + 0.3,
      part = kit.part(
        `channel-${berth.id}-bridge-${entryId}`,
        node,
        `channel-bridge:${wide.toFixed(2)}`,
        detail!,
        (put) => {
          const n = Math.max(1, Math.round(wide));
          for (let i = 0; i < n; i++)
            put("dock.channel.lip.1", -wide / 2 + (i * wide) / n, 0, 0, [
              wide / n,
              1,
              1,
            ]);
          for (const x of [-wide / 2, wide / 2])
            put("dock.channel.lip.side", x, 0);
        },
      );
    bridges.push(part);
  }
  /** The cradle takes the hull where its side runs straight, away from the hatches. */
  function addClamps(out: readonly ChannelBridge[]) {
    for (const side of [0, 1] as const) {
      const straight = target.flatMap((gap, row) => {
          const edge = gap[side],
            near = [target[row - 1], target[row + 1]],
            at = channelRowAt(row) + rowM / 2;
          return at > 0 &&
            edge !== middle &&
            Math.abs(edge - channel.sides[side]) > 0.01 &&
            near.every((g) => g && Math.abs(g[side] - edge) < 0.01) &&
            out.every(
              (b) => b.side !== side || Math.abs(b.at - at) > b.halfM + 1.1,
            )
            ? [row]
            : [];
        }),
        picks: number[] = [];
      for (const row of straight)
        if (!picks.length || row - picks.at(-1)! >= 5) picks.push(row);
      for (const row of picks) {
        const part = kit.part(
          `channel-${berth.id}-clamp-${row}-${side}`,
          node,
          "channel-clamp",
          detail!,
          (put) => put("dock.channel.clamp", 0, 0),
        );
        place(
          part,
          side,
          target[row]![side] -
            (side ? 1 : -1) * (STATION_CHANNEL.clearM - BELLY_M),
          channelRowAt(row) + rowM / 2,
        );
        clamps.push(part);
      }
    }
  }
  /** What has slid under the rim is not drawn: beyond it lies the next room. */
  const move = () => {
    let from = 0;
    covers.forEach((cover, i) => {
      const length = lengths[i]!,
        out = new Float32Array(now.length * 32);
      let drawn = 0;
      now.forEach((gap, row) => {
        for (const side of [0, 1] as const) {
          const sign = side ? 1 : -1,
            start = Math.abs(gap[side] - middle) + from,
            left = Math.max(0, (hi - lo) / 2 + UNDER_RIM_M - start),
            size = i ? Math.min(1, left / length) : 1,
            along = middle + sign * start,
            // Turned a quarter: along the row, up, and to the middle.
            o = drawn * 16;
          if (size < 0.01) continue;
          drawn++;
          out[o + 2] = -sign;
          out[o + 5] = 1;
          out[o + 8] = sign * size;
          out[o + 12] = -along;
          out[o + 14] = -channelRowAt(side ? row : row + 1);
          out[o + 15] = 1;
        }
      });
      cover.set(out.slice(0, drawn * 16));
      from += length;
    });
    for (const { row, sides } of plates) {
      const count = sides[0].paints.length + sides[1].paints.length,
        out = new Float32Array(count * 4),
        paints = new Float32Array(count);
      for (const side of [0, 1] as const) {
        const from = side * sides[0].paints.length;
        paints.set(sides[side].paints, from);
        sides[side].place(
          out,
          from * 4,
          (at) => Math.abs(now[at]![side] - middle) + FRONT_M,
          (hi - lo) / 2 + UNDER_RIM_M,
          middle,
          side ? 1 : -1,
          channelRowAt,
        );
      }
      row.set(out, paints);
    }
    // The hull keeps the light of the lamps from the floor under it.
    const dark = new Float32Array(now.length * 16);
    let rows = 0;
    now.forEach(([a, b], row) => {
      const from = a + LIT_M,
        wide = b - LIT_M - from;
      if (wide < 0.1 || channelRowAt(row) < 0) return;
      const o = rows++ * 16;
      dark[o] = wide;
      dark[o + 5] = 1;
      dark[o + 10] = rowM;
      dark[o + 12] = -(from + wide);
      dark[o + 14] = -channelRowAt(row);
      dark[o + 15] = 1;
    });
    shade?.set(dark.slice(0, rows * 16));
  };
  return {
    /** True when draws were added or removed, or covers moved. */
    set(
      /** Is the floor of the room drawn? */
      seen: boolean,
      next: ChannelShip | undefined,
      dt: number,
      nextDetail: BerthDetail,
    ): boolean {
      let changed = false;
      if (node.isEnabled(false) !== seen) {
        node.setEnabled(seen);
        changed = true;
      }
      // The covers are made when somebody first sees the room.
      if (!seen) {
        // Nobody sees them move.
        dt = Infinity;
        if (!detail) return changed;
      }
      if (nextDetail !== detail) {
        build(nextDetail);
        changed = true;
        settled = false;
      }
      // A new object each frame says nothing; a ship that moves does.
      const key = next
        ? JSON.stringify([next.pose, next.ahead, next.bridge])
        : "";
      if (key !== seenKey || next?.model !== ship?.model || !target.length) {
        const first = !target.length;
        seenKey = key;
        ship = next;
        target = ship
          ? channelGaps(plan, berth, channel, ship)
          : Array.from({ length: rowCount }, () => shut);
        if (first) now = target.map(([a, b]) => [a, b]);
        settled = false;
        changed = true;
      }
      if (changed) dress();
      if (settled) return changed;
      settled = true;
      now.forEach((gap, row) => {
        for (const side of [0, 1] as const) {
          const way = target[row]![side] - gap[side],
            step = Math.min(Math.abs(way), dt * SPEED);
          gap[side] += Math.sign(way) * step;
          if (Math.abs(way) > step + 1e-6) settled = false;
        }
      });
      move();
      return true;
    },
    dispose() {
      for (const cover of covers) cover.dispose();
      for (const { row } of plates) row.dispose();
      shade?.dispose();
      for (const part of clamps) part.dispose();
      for (const part of bridges) part.dispose();
      node.dispose();
    },
  };
}
