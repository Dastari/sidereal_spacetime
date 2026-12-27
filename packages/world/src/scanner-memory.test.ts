import { flightSurvey, dueForSurvey } from "./scanner-survey";
import { test, expect } from "vitest";
import * as world from "./index";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { pilotedShip } from "./pilot-test-support";
import { recordFixes } from "./scanner-memory";
import { shipMotionOf } from "./ship-motion";
import { saveShipMotion } from "./ship-place";
import { spatialCell } from "@sidereal/sim/spatial-cells";

test("an unchanged plot does not write again, a loss freezes once and the log stays small", () => {
  const hits = Array.from({ length: 50 }, (_, i) => ({
    contactId: "fix" + i,
    x: 100 * i,
    y: 500,
    channel: "EM",
    station: false,
    systemId: "home",
  }));
  const scan = recordFixes(undefined, hits, 1);
  expect(JSON.parse(scan)).toHaveLength(32);
  expect(recordFixes(scan, hits, 2500)).toBe(scan);
  const faded = recordFixes(scan, [], 3000);
  expect(JSON.parse(faded)[0].seenMs).toBe(3000);
  expect(recordFixes(faded, [], 5000)).toBe(faded);
  expect(recordFixes(faded, hits, 6000)).toBe(scan);
});
test("standing up keeps the powered plot and a lost contact stays frozen for only its reader", () => {
  const w = pilotedShip("scan-history", FED_WREN_PLAN_PIN),
    other = w.connectDevPlayer("scan-other"),
    second = w.enterPlayer(other, "Other");
  const place = (distance: number) => {
    const here = w.motion();
    w.operator((ctx) => {
      const at = {
        ...shipMotionOf(ctx.db, second.shipId)!,
        x: here.x,
        y: here.y + distance,
      };
      const cell = spatialCell(at);
      saveShipMotion(ctx.db, {
        ...at,
        cellX: BigInt(cell.cellX),
        cellY: BigInt(cell.cellY),
      });
    });
    w.stepWorldTicks(24);
  };
  w.move({ heading: 0, omega: 0 });
  const read = (auth = w.pilot.auth) => ({
    plot: world.ownScannerPlot(w.harness.viewContext(auth))[0],
    history: world.ownScannerHistory(w.harness.viewContext(auth)),
  });
  place(550);
  const live = read().plot!.echoes[0]!;
  expect(live).toBeDefined();
  expect(read().history).toContainEqual({
    contactId: live.contactId,
    channel: live.channel,
    station: false,
    systemId: w.motion().systemId,
    x: live.x,
    y: live.y,
    seenMs: 0,
  });
  expect(live.contactId).not.toContain(second.shipId);
  w.helm(false);
  expect(read().plot!.echoes).toContainEqual(live);
  place(25000);
  const known = read().history.find((e) => e.contactId === live.contactId);
  expect(known).toMatchObject({
    x: live.x,
    y: live.y,
    seenMs: expect.any(Number),
  });
  expect(known?.seenMs).toBeGreaterThan(0);
  expect(read(other.auth).history).not.toContainEqual(known);
  place(35000);
  expect(read().history).toContainEqual(known);
});

test("disconnect freezes reception at departure and closes the reader's current page", () => {
  const w = pilotedShip("scanner-disconnect", FED_WREN_PLAN_PIN);
  const characterId = w.characterId,
    systemId = w.motion().systemId;
  w.run(w.pilot.auth, (ctx) => {
    world.setExplorationFocus(ctx, {
      systemId,
      chunkX: 0,
      chunkY: 0,
      active: true,
    });
    const log = recordFixes(
      undefined,
      [
        {
          contactId: "fix",
          x: 0,
          y: 0,
          channel: "EM",
          systemId,
          station: false,
        },
      ],
      1,
    );
    ctx.db.scannerMemory.insert({ characterId, log });
    world.signOutGame(ctx, {});
    expect(ctx.db.explorationFocus.characterId.find(characterId)).toBeFalsy();
    expect(
      JSON.parse(ctx.db.scannerMemory.characterId.find(characterId)!.log)[0]
        .seenMs,
    ).toEqual(Number(ctx.timestamp.microsSinceUnixEpoch / 1000n));
  });
});

test("the survey ignores uncovered cells, other systems and ships below the pad before reading motion", () => {
  const calls: string[] = [];
  const ids = ["me", "near", "overlap", "distant", "elsewhere", "below"];
  const db = {
    shipCell: {
      iter: () =>
        ids.map((shipId, i) => ({
          shipId,
          cellX: i === 3 ? 1000n : 2n,
          cellY: 0n,
        })),
    },
    shipPlace: {
      shipId: {
        find: (id: string) => ({
          systemId: id === "elsewhere" ? "other" : "home",
        }),
      },
    },
    shipWorldMotion: {
      shipId: {
        find: (id: string) => {
          calls.push(id);
          return { shipId: id, systemId: "home", x: 900, y: 0 };
        },
      },
    },
    stationBerthClaim: {
      iter: () => [{ shipId: "below", kind: "pad", phase: "docked" }],
    },
  };
  const survey = flightSurvey(db as never);
  const near = [
    ...survey.near(
      { shipId: "me", x: 0, y: 0, systemId: "home" } as never,
      850 ** 2,
    ),
  ];
  expect(near.map((t) => t.shipId)).toEqual(["near", "overlap"]);
  expect(calls).toEqual(["near", "overlap"]);
});

test("every receiver has exactly one turn per second of simulation even across wraparound", () => {
  for (const id of ["0000", "0aaa", "4c3b", "ffff"]) {
    const steps = Array.from({ length: 40 }, (_, i) => i + 17).filter((step) =>
      dueForSurvey(id, step),
    );
    expect(steps).toHaveLength(2);
    expect(steps[1]! - steps[0]!).toBe(20);
  }
  expect(dueForSurvey("0000", 20)).toBe(true);
  expect(dueForSurvey("0001", 20)).toBe(false);
});
