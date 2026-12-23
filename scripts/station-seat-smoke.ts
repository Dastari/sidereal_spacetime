/** Two people on one couch of the Arrivals hall, over real websockets. */
import assert from "node:assert/strict";
import {
  allStationSeats,
  canTakeStationSeat,
  stationSeatExits,
} from "../packages/sim/src/station-seats";
import { stationStructure } from "../packages/sim/src/station-structure";
import type { StationPlayer } from "./station-smoke";

type Wait = (fn: () => boolean, message: string) => Promise<void>;
const station = stationStructure("keystone", 1)!;

export async function stationSeatSmoke(
  a: StationPlayer,
  b: StationPlayer,
  wait: Wait,
) {
  const { shipId } = a.actor(),
    from = a.at(),
    back = b.at();
  const away = (s: { x: number; y: number }) =>
    Math.hypot(s.x - from[0], s.y - from[1]);
  const [first] = [...allStationSeats(station)]
    .filter((s) => s.main && s.room === "arrivals" && s.deck === 2)
    .sort((p, q) => away(p) - away(q));
  assert(first && first.spec.places.length > 1, "a couch near the door");
  const couch = first.id.slice(0, first.id.lastIndexOf("/") + 1),
    second = [...allStationSeats(station)].find(
      (s) => s.id.startsWith(couch) && s.id !== first.id,
    )!;
  const use = (p: StationPlayer, seat: typeof first, action: string) =>
    p.c.reducers.interactObject({
      objectId: `${shipId}/seat/${seat.id}`,
      action,
      expectedRevision: 0n,
      operationId: crypto.randomUUID(),
    });
  const on = (p: StationPlayer, seat: typeof first) =>
    Math.hypot(p.at()[0] - seat.x, p.at()[1] - seat.y) < 0.01;
  const seen = (p: StationPlayer, q: StationPlayer) =>
    [...p.c.db.visibleCrewPresentation.iter()].find(
      (row) => row.characterId === q.actor().id,
    );

  /** Up to the seat, and on until the game would offer it. */
  const walkUp = async (p: StationPlayer, seat: typeof first) => {
    const { x, y } = stationSeatExits(station, seat)[0]!;
    await p.walkTo([[x, y]]);
    for (let tries = 0; tries < 60; tries++) {
      const [px, py] = p.at();
      if (canTakeStationSeat(station, seat, { deck: seat.deck, x: px, y: py }))
        break;
      const d = Math.hypot(x - px, y - py) || 1;
      await p.push(((x - px) / d) * 0.4, ((y - py) / d) * 0.4);
      await new Promise((r) => setTimeout(r, 60));
    }
    await p.push(0, 0);
  };

  // From the other end of the walk it is too far away.
  await assert.rejects(use(b, first, "sit"));
  await walkUp(a, first);
  await use(a, first, "sit");
  await wait(() => on(a, first), "on the couch");
  await b.walkTo([from]);
  await walkUp(b, second);
  await assert.rejects(use(b, first, "sit"), /occupied/i);
  await use(b, second, "sit");
  await wait(
    () => on(b, second) && !!seen(a, b)?.seated && !!seen(b, a)?.seated,
    "both seated in each other's view",
  );
  // A held key does not drag a sitter off the seat.
  await a.push(1, 0);
  await new Promise((r) => setTimeout(r, 400));
  assert(on(a, first), "a sitter stays");
  await a.push(0, 0);
  for (const [p, seat] of [
    [a, first],
    [b, second],
  ] as const) {
    await use(p, seat, "stand");
    await wait(() => !on(p, seat), "up again");
  }
  await a.walkTo([from]);
  await b.walkTo([from, back]);
  return { couch: 2 };
}
