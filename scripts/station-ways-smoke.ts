/**
 * Doors, stairs, lifts and scanner gates of a plan station (#490) over real
 * websockets. One goes through a scanner gate, climbs to deck 3 and rides down to
 * deck 1 and back up to Two, who waits at the Atrium's landing.
 */
import assert from "node:assert/strict";
import {
  stationDeckId,
  stationStructure,
} from "../packages/sim/src/station-structure";
import { stationWaysOf } from "../packages/sim/src/station-ways-passages";
import type { StationPlayer } from "./station-smoke";

type Wait = (fn: () => boolean, message: string) => Promise<void>;
const ways = stationWaysOf(stationStructure("keystone", 1)!);

/** Both start by the west door between the Arrivals hall and the Wharf. */
export async function stationWaysSmoke(
  one: StationPlayer,
  two: StationPlayer,
  stranger: StationPlayer,
  wait: Wait,
) {
  const visit = () => [...one.c.db.ownStationVisit.iter()][0]!;
  const lift = [...ways.shafts.values()].find(
    ({ link }) =>
      link.kind === "lift" &&
      link.stops.length === 3 &&
      link.stops.some(({ room }) => room === "atrium"),
  )!;
  const { id } = lift.link,
    [x0, y0, x1, y1] = lift.link.rect,
    cabin = [(x0 + x1) / 2, (y0 + y1) / 2] as const;
  /** In front of the landing door on a deck. */
  const landing = (deck: number, off = 1.4) => {
    const { side } = lift.doors.get(deck)!;
    const out = { n: [0, 1], e: [1, 0], s: [0, -1], w: [-1, 0] }[side];
    return [
      cabin[0] + out[0]! * ((x1 - x0) / 2 + off),
      cabin[1] + out[1]! * ((y1 - y0) / 2 + off),
    ] as const;
  };
  const row = (p: StationPlayer) =>
    [...p.c.db.visibleStationLifts.iter()].find((l) => l.liftId === id);
  const sees = (p: StationPlayer, other: StationPlayer) =>
    [...p.c.db.currentInteriorCrew.iter()].find(
      (body) => body.characterId === other.actor().id,
    );
  const through = (gate: { a: readonly number[]; b: readonly number[] }) => {
    const x = (gate.a[0]! + gate.b[0]!) / 2,
      y = gate.a[1]!;
    return [
      [x, y + 4],
      [x, y + 1.5],
      [x, y - 1.6],
    ] as [number, number][];
  };
  /** Straight out through the arch: a corner cut here ends at the wall beside it
   * when the server answers late. */
  const past = (gate: { a: readonly number[]; b: readonly number[] }) =>
    [(gate.a[0]! + gate.b[0]!) / 2, y1 + 4] as [number, number];
  const [gateOne, gateTwo] = [...ways.gates.values()];
  /** From the Wharf's door to the gates, past the end of the berth board. */
  const hall = (p: StationPlayer) => {
    const [x, y] = p.at(),
      inside = Math.min(y, 122);
    return [
      [x, inside],
      [128.5, inside],
      [128.5, 112],
    ] as [number, number][];
  };

  // The light stays on for 1.5 s after the scan began. A busy server may need longer to
  // bring One through, so watch for it on the way instead of looking afterwards.
  let scanned = false;
  type Gate = { gateId: string; shows: string; closed: boolean };
  const watch = (g: Gate) => {
    scanned ||= g.gateId === gateOne!.id && g.shows === "scan" && !g.closed;
  };
  one.c.db.visibleStationGates.onInsert((_ctx, g) => watch(g));
  one.c.db.visibleStationGates.onUpdate((_ctx, _old, g) => watch(g));
  await one.walkTo([...hall(one), ...through(gateOne!)]);
  await wait(() => scanned, "the gate scans and lets One through");

  // Staff know that they are staff, and close the gate behind them for a moment.
  assert.deepEqual(
    [...one.c.db.ownStationRole.iter()].map(({ role }) => role),
    ["staff"],
  );
  assert.equal(stranger.c.db.ownStationRole.count(), 0n);
  const gateClosed = () =>
    [...one.c.db.visibleStationGates.iter()].some(
      (g) => g.gateId === gateOne!.id && g.closed,
    );
  await assert.rejects(
    stranger.c.reducers.closeStationGate({
      gateId: gateOne!.id,
      closed: true,
    }),
  );
  await one.c.reducers.closeStationGate({ gateId: gateOne!.id, closed: true });
  await wait(gateClosed, "the gate is closed");
  await one.c.reducers.closeStationGate({ gateId: gateOne!.id, closed: false });
  await wait(() => !gateClosed(), "the gate is open again");

  // Up the stair: every accepted height lies between the decks, never backwards.
  const heights: number[] = [];
  one.c.db.ownStationVisit.onInsert((_ctx, v) => heights.push(v.z));
  one.c.db.ownStationVisit.onUpdate((_ctx, _old, v) => heights.push(v.z));
  const stair = [...ways.stairs.values()].find(
    ({ link, lower }) =>
      lower === 2 && link.stops.some(({ room }) => room === "atrium"),
  )!;
  const [sx0, sy0, sx1, sy1] = stair.link.rect,
    middle = (sx0 + sx1) / 2;
  assert.equal(stair.link.up, "n");
  await Promise.all([
    one.walkTo([
      past(gateOne!),
      [x1 + 4, y1 + 4],
      [x1 + 4, sy0 - 1.4],
      [middle, sy0 - 1.4],
      [middle, sy1 - 1],
      [sx0 - 2.6, sy1 - 1],
    ]),
    two.walkTo([
      ...hall(two),
      ...through(gateTwo!),
      past(gateTwo!),
      [x1 + 4, y1 + 4],
      landing(2),
    ]),
  ]);
  await wait(
    () => visit().deck === 3 && visit().z === 5 && visit().linkId === "",
    "One is on deck 3",
  );
  const climb = heights.filter((z) => z > 0 && z < 5);
  assert(climb.length > 5, `only ${climb.length} heights on the stair`);
  assert(
    climb.every((z, i) => !i || z >= climb[i - 1]!),
    `the climb goes back: ${climb.join()}`,
  );

  await assert.rejects(
    stranger.c.reducers.callStationLift({ liftId: id, deck: 2 }),
  );
  await assert.rejects(one.c.reducers.callStationLift({ liftId: id, deck: 3 }));
  await one.walkTo([[landing(3)[0], sy1 - 1], landing(3)]);
  await one.c.reducers.callStationLift({ liftId: id, deck: 3 });
  const openAt = (p: StationPlayer, deck: number) => () =>
    row(p)?.phase === "open" && row(p)?.toDeck === deck;
  await wait(openAt(one, 3), "the lift comes to deck 3");
  await one.walkTo([cabin], false);
  await wait(() => visit().linkId === id, "One is in the cabin");
  await one.c.reducers.callStationLift({ liftId: id, deck: 1 });
  await wait(() => row(one)?.phase === "moving", "the lift leaves");
  assert.equal(one.c.db.currentInteriorCrew.count(), 1n);
  await wait(openAt(one, 1), "the lift is at deck 1");
  assert.equal(visit().deck, 1);
  assert.equal(visit().z, -5);

  // Up to Two, who sees One only when the doors part.
  await one.c.reducers.callStationLift({ liftId: id, deck: 2 });
  await wait(() => row(two)?.phase === "moving", "the lift comes up");
  assert.equal(sees(two, one), undefined);
  await wait(openAt(two, 2), "the lift is at deck 2");
  await wait(() => !!sees(two, one) && !!sees(one, two), "the doors show both");
  assert.equal(sees(two, one)!.deckId, stationDeckId(one.actor().shipId, 2));
  await one.walkTo([landing(2, 3)], false);
  await wait(() => visit().linkId === "" && visit().z === 0, "One steps out");
  assert.equal(stranger.c.db.visibleStationLifts.count(), 0n);
  assert.equal(stranger.c.db.visibleStationDoors.count(), 0n);
  return {
    liftId: id,
    stairHeights: climb.length,
    liftHidesRiders: true,
  };
}
