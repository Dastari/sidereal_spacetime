import { expect, it } from "vitest";
import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import { stationAttackNotice, stationAttackReport } from "./station-attack";

const SECOND = 1_000_000n;
const ring = Object.values(GATE_LOOKS)[0]!.plan;
let cautions: object[] = [];
const db = (...rows: object[]) =>
  ({
    ownStationWarnings: { iter: () => rows },
    ownStationCautions: { iter: () => cautions },
    visibleStations: {
      iter: () => [
        { stationId: "keystone", planId: "keystone", planRevision: 3 },
        { stationId: "ring", planId: ring.id, planRevision: ring.revision },
      ],
    },
  }) as unknown as Parameters<typeof stationAttackNotice>[0];
const row = (mark: bigint, since = mark) => ({
  stationId: "keystone",
  shipId: "wren",
  markMicros: mark,
  hostileMicros: since + 5n * SECOND,
  untilMicros: mark + 120n * SECOND,
  armed: true,
});

it("counts on the server's clock, however wrong the player's own is", () => {
  expect(stationAttackNotice(db())).toBeUndefined();
  // Fifty years off: only the newest time that the server sent counts.
  const now = performance.now(),
    first = stationAttackNotice(db(row(1000n * SECOND)), now);
  if (first?.kind !== "attacker") throw Error("No warning");
  expect(first.station).toBe("Keystone");
  expect(first.hostileAtMs - now).toBeGreaterThan(4900);
  expect(first.hostileAtMs - now).toBeLessThanOrEqual(5001);
  expect(first.untilMs - now).toBeGreaterThan(119_900);
  // Still shooting eight seconds later: no second warning.
  const later = performance.now(),
    next = stationAttackNotice(db(row(1008n * SECOND, 1000n * SECOND)), later);
  if (next?.kind !== "attacker") throw Error("No warning");
  expect(next.hostileAtMs).toBeLessThan(later);
});

it("says for a few seconds what a station or a gate has said, unless there is more to fear", () => {
  const saidMicros = 5000n * SECOND,
    word = (stationId: string, step: number) => {
      cautions = [{ stationId, shipId: "wren", step, saidMicros }];
      return stationAttackNotice(db());
    };
  expect(word("keystone", 1)).toMatchObject({ kind: "struck", gate: false });
  expect(word("ring", 3)).toMatchObject({ gate: true, step: 3 });
  expect(stationAttackNotice(db(row(saidMicros)))?.kind).toBe("attacker");
  // Later the server's clock has gone on, which any newer row tells.
  stationAttackNotice(db(row(saidMicros + 10n * SECOND)));
  expect(stationAttackNotice(db())).toBeUndefined();
  cautions = [];
});

it("shows the newest report with the owner's map position, never a former owner's or a guest's", () => {
  const report = { id: "first", shipId: "station", startedMicros: SECOND };
  let mine = true;
  const records = {
    ownStationAttacks: {
      iter: () => [
        report,
        { ...report, id: "second", startedMicros: 3n * SECOND },
      ],
    },
    visibleOwnStations: {
      shipId: {
        find: () => ({ mine, x: 45, y: 9, name: "Home", systemId: "there" }),
      },
    },
    visibleTransitGates: {
      iter: () => [
        { systemId: "here", destinationSystemId: "there", x: 1, y: 2 },
      ],
    },
  } as unknown as Parameters<typeof stationAttackReport>[0];
  expect(stationAttackReport(records, "there")).toEqual({
    id: "second",
    name: "Home",
    startedMs: 3000,
    place: { x: 45, y: 9, gate: false },
  });
  expect(stationAttackReport(records, "here")?.place).toEqual({
    x: 1,
    y: 2,
    gate: true,
  });
  mine = false;
  expect(stationAttackReport(records, "there")).toBeUndefined();
});
