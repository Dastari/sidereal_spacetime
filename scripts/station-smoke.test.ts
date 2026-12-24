import { expect, it } from "vitest";
import { stationStructure } from "../packages/sim/src/station-structure";
import { shuttleStop } from "../packages/sim/src/station-shuttle";
import { WAY_TO_THE_PANEL } from "./station-power-smoke";
import { leaveStationCleanly, putAboard, SHUTTLE_STOP } from "./station-smoke";
import { roundFurniture } from "./station-smoke-route";

const station = stationStructure("keystone", 1)!;
/** Release 19, first try: Two stood at the switch panel on deck 1 and was then put into the Wharf. */
const PANEL = { deck: 1, at: WAY_TO_THE_PANEL.at(-1)! },
  WHARF = { deck: 2, at: [143, 133] as const };

function visitor(first: { deck: number; at: readonly [number, number] }) {
  let place = first,
    revision = 7n;
  const p = {
    actor: () => ({
      id: "two",
      name: "Two",
      shipId: "keystone-test",
      localX: place.at[0],
      localY: place.at[1],
    }),
    c: {
      db: { ownStationVisit: { iter: () => [{ deck: place.deck, revision }] } },
    },
  } as unknown as Parameters<typeof putAboard>[1];
  return {
    p,
    deck: () => place.deck,
    /** The rows of the client change only after the command has returned. */
    move: (to: typeof first, counts = true) =>
      setTimeout(() => {
        place = to;
        if (counts) revision++;
      }, 30),
  };
}
const wait = async (done: () => boolean, message: string) => {
  for (const end = Date.now() + 1000; !done();) {
    if (Date.now() > end) throw Error("Timeout: " + message);
    await new Promise((next) => setTimeout(next, 5));
  }
};

it("waits for the new place of somebody who is on the station already", async () => {
  const two = visitor(PANEL);
  await putAboard(() => two.move(WHARF), two.p, wait, "keystone-test");
  expect(two.deck()).toBe(2);
});

it("waits for the new place in the room they are in already", async () => {
  const two = visitor({ deck: 2, at: [70, 133] });
  await putAboard(() => two.move(WHARF), two.p, wait, "keystone-test");
  expect(two.p.actor().localX).toBe(143);
});

it("does not take another room, or a move that was not counted, for the new place", async () => {
  const two = visitor(PANEL);
  const aboard = () =>
    putAboard(() => two.move(PANEL), two.p, wait, "keystone-test");
  await expect(aboard()).rejects.toThrow("Two in wharf");
  const other = visitor(WHARF);
  await expect(
    putAboard(() => other.move(WHARF, false), other.p, wait, "keystone-test"),
  ).rejects.toThrow("Two in wharf");
});

it("the shuttle stop is within reach of a berth board, also for who stops a little short", () => {
  const [x, y] = SHUTTLE_STOP;
  expect(station.roomAt(2, x, y)?.id).toBe("wharf");
  for (let turn = 0; turn < 8; turn++) {
    const at = {
      deck: 2,
      x: x + 0.8 * Math.cos((turn * Math.PI) / 4),
      y: y + 0.8 * Math.sin((turn * Math.PI) / 4),
    };
    expect(shuttleStop(station.plan, at)?.id, JSON.stringify(at)).toBeDefined();
  }
  // And they get there from anywhere in the hall.
  for (const from of [70, 100, 143, 178, 210]) {
    const end = roundFurniture(station, 2, [from, 132], [x, y]).at(-1)!;
    expect(Math.hypot(end[0] - x, end[1] - y), `${from}`).toBeLessThan(0.3);
  }
});

it("leaveStationCleanly is a no-op off-station and shuttles an aboard visitor home", async () => {
  let left = false;
  let clearedAim = false;
  let visit: {
    stationId: string;
    returnShipId: string;
    deck: number;
    revision: bigint;
  } | null = null;
  let shipId = "ship-home";
  let at: [number, number] = [134, 115];
  let vitalsState: "incapacitated" | "active" = "incapacitated";
  const p = {
    name: "Watch Check",
    at: () => at,
    actor: () => ({
      id: "watch-1",
      name: "Watch Check",
      shipId,
      localX: at[0],
      localY: at[1],
    }),
    walkTo: async (points: [number, number][]) => {
      at = points.at(-1)!;
    },
    c: {
      db: {
        ownStationVisit: {
          iter: () => (visit ? [visit] : []),
          count: () => (visit ? 1n : 0n),
        },
        ownCharacterVitals: {
          iter: () => [{ state: vitalsState }],
        },
        ownConstructionLocation: {
          count: () => (visit ? 0n : 1n),
        },
      },
      reducers: {
        setCombatAim: async ({ active }: { active: boolean }) => {
          if (!active) clearedAim = true;
        },
        leaveStation: async () => {
          left = true;
          visit = null;
          shipId = "ship-home";
        },
      },
    },
  } as unknown as Parameters<typeof leaveStationCleanly>[1];

  // Off-station: does not touch operator or reducers.
  let opCalls = 0;
  await leaveStationCleanly(
    () => {
      opCalls++;
    },
    p,
    wait,
  );
  expect(opCalls).toBe(0);
  expect(left).toBe(false);

  // On-station and incapacitated: clears aim, waits for respawn, shuttles home.
  visit = {
    stationId: "keystone-test",
    returnShipId: "ship-home",
    deck: 1,
    revision: 3n,
  };
  shipId = "keystone-test";
  setTimeout(() => {
    vitalsState = "active";
  }, 20);
  await leaveStationCleanly(
    () => {
      opCalls++;
      setTimeout(() => {
        at = [143, 133];
        if (visit) visit = { ...visit, deck: 2, revision: visit.revision + 1n };
      }, 20);
    },
    p,
    wait,
  );
  expect(clearedAim).toBe(true);
  expect(opCalls).toBe(1);
  expect(left).toBe(true);
  expect(shipId).toBe("ship-home");
});
