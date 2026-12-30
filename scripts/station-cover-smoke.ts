/** Crouching, and climbing over a piece of furniture of the Arrivals hall, over real websockets. */
import assert from "node:assert/strict";
import { CROUCH_PACE } from "../packages/sim/src/body";
import { findVault } from "../packages/sim/src/cover";
import { stationStructure } from "../packages/sim/src/station-structure";
import { stationDeckFrame } from "../packages/sim/src/station-walk";
import type { StationPlayer } from "./station-smoke";

type Wait = (fn: () => boolean, message: string) => Promise<void>;
const station = stationStructure("keystone", 3)!;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Leave a full walking step before the first bench, even if walkTo stops
// half a metre either side of the destination. Closer starts can put every
// waypoint of the rounded route inside walkTo's arrival tolerance.
export const coverStart = ([x, y]: readonly [number, number]): [
  number,
  number,
] => [x, y - 4];

/** The nearest place in the room from which something can be climbed over. */
export function climbNear([x, y]: readonly [number, number], shipId: string) {
  const frame = stationDeckFrame(station, shipId, 2, { doors: new Set() })!,
    spots: { at: [number, number]; bearing: number; far: number }[] = [];
  for (const o of frame.obstacles) {
    if (o.topM === undefined) continue;
    const mid = [0, 1].map(
      (i) => o.vertices.reduce((n, v) => n + v[i]!, 0) / o.vertices.length,
    ) as [number, number];
    if (Math.hypot(mid[0] - x, mid[1] - y) > 25) continue;
    o.vertices.forEach((a, i) => {
      const b = o.vertices[(i + 1) % o.vertices.length]!,
        edge = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
        out = Math.hypot(edge[0]! - mid[0], edge[1]! - mid[1]) || 1,
        at = [0, 1].map(
          (i) => edge[i]! + ((edge[i]! - mid[i]!) / out) * 0.55,
        ) as [number, number],
        bearing = Math.atan2(mid[0] - at[0], mid[1] - at[1]);
      if (
        station.roomAt(2, ...at)?.id === "arrivals" &&
        findVault(frame, { x: at[0], y: at[1] }, bearing, false)
      )
        spots.push({ at, bearing, far: Math.hypot(at[0] - x, at[1] - y) });
    });
  }
  // walkTo stops within half a metre. Pick a point that actually requires
  // walking, even when the preceding route ended close to the furniture.
  return {
    frame,
    spot: spots.filter((p) => p.far > 0.55).sort((p, q) => p.far - q.far)[0],
  };
}

export async function stationCoverSmoke(
  a: StationPlayer,
  b: StationPlayer,
  wait: Wait,
) {
  const from = a.at(),
    id = a.actor().id,
    stance = (p: StationPlayer) =>
      [...p.c.db.visibleCrewStance.iter()].find((r) => r.characterId === id);
  assert.equal(stance(a), undefined, "nobody has a stance before");

  await a.c.reducers.setCrouch({ crouched: true });
  await wait(
    () => !!stance(a)?.crouched && !!stance(b)?.crouched,
    "crouched in both views",
  );
  // Hands at work are seen by whoever sees the body, until it walks on.
  const work = (p: StationPlayer) =>
    [...p.c.db.visibleCrewWork.iter()].find((r) => r.characterId === id);
  await a.c.reducers.setCrewWork({
    ...{ kind: "type", x: from[0] + 0.4, y: from[1], heightM: 1 },
  });
  await wait(
    () => work(a)?.kind === "type" && work(b)?.kind === "type",
    "typing in both views",
  );
  const { frame, spot } = climbNear(from, a.actor().shipId);
  assert(spot, "something to climb over in the hall");
  // Holding the sprint key does not make a crouched body faster than its own pace.
  const t0 = Date.now(),
    p0 = a.at();
  await a.walkTo([spot.at]);
  const distance = Math.hypot(a.at()[0] - p0[0], a.at()[1] - p0[1]);
  assert(distance > 0, `no walk from ${p0} towards ${spot.at}`);
  const pace = distance / ((Date.now() - t0) / 1000);
  await wait(
    () => !work(a) && !work(b),
    `walking ${distance.toFixed(2)} m ends typing in both views`,
  );
  assert(pace < 4.8 * CROUCH_PACE * 1.15, `crouched at ${pace.toFixed(2)} m/s`);
  for (let i = 0; i < 40; i++) {
    const [x, y] = a.at(),
      d = Math.hypot(spot.at[0] - x, spot.at[1] - y);
    if (d < 0.08) break;
    const k = Math.min(1, d) / d;
    await a.push((spot.at[0] - x) * k, (spot.at[1] - y) * k);
    await sleep(60);
  }
  await a.push(0, 0);
  await sleep(200);

  // Looking away from it there is nothing to go over.
  await assert.rejects(
    a.c.reducers.vault({ bearing: spot.bearing + Math.PI, sprint: false }),
    /No way over/,
  );
  const [x, y] = a.at(),
    over = findVault(frame, { x, y }, spot.bearing, false);
  assert(over, "the way over from where the body stands");
  await a.c.reducers.vault({ bearing: spot.bearing, sprint: false });
  await wait(
    () => Math.hypot(a.at()[0] - over.toX, a.at()[1] - over.toY) < 0.01,
    "on the other side",
  );
  await wait(
    () => !!stance(b)?.vaultMicros && !stance(b)!.crouched,
    "the climb in the other's view",
  );
  const row = stance(b)!;
  assert(Math.hypot(row.fromX - x, row.fromY - y) < 0.01 && !row.quick);
  // The body is on its way: a held key does not walk it off before it lands.
  await a.push(1, 0);
  await sleep(150);
  assert(Math.hypot(a.at()[0] - over.toX, a.at()[1] - over.toY) < 0.6);
  await a.push(0, 0);
  // The first command two seconds after it takes the row away again.
  await sleep(3500);
  await a.push(0, 0);
  await wait(() => !stance(a) && !stance(b), "no row left behind");
  await a.walkTo([from]);
  return { cover: `${over.heightM} m` };
}
