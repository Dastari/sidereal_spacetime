import { expect, test } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { sensorPicture } from "./sensor-contacts";

test("a dropped echo freezes between surveys and cannot follow a character change", () => {
  const echo = {
    contactId: "one",
    x: 500,
    y: 0,
    hostile: true,
    pingedUntilMs: 4000,
    faction: "Known",
    channel: "EM",
  };
  let active = true;
  const conn = {
    db: {
      ownScannerPlot: {
        sourceId: {
          find: () => (active ? { systemId: "here", echoes: [echo] } : null),
        },
      },
      ownFlightBearings: { iter: () => [] },
      ownScannerHistory: { iter: () => [] },
    },
  } as unknown as DbConnection;
  const read = (at: number, actor = "me") =>
    sensorPicture(conn, actor, "here", "ship", at).echoes;
  expect(read(100)[0]?.appearedMs).toBe(100);
  expect(read(300)[0]?.appearedMs).toBe(100);
  expect(sensorPicture(conn, "me", "here", "ship", 400, true).echoes).toEqual(
    [],
  );
  active = false;
  const frozen = read(500);
  expect(frozen).toMatchObject([
    {
      x: 500,
      seenMs: 500,
      pingedUntilMs: undefined,
      hostile: false,
      faction: "Unknown",
    },
  ]);
  echo.x = 800;
  expect(read(700)).toEqual(frozen);
  expect(read(800, "other")).toEqual([]);
});

test("a sampled bearing survives between ticks, then stops being live immediately", () => {
  const fix = {
    contactId: "anon",
    systemId: "here",
    x: 700,
    y: 100,
    channel: "EM",
    seenMs: 0,
    station: false,
  };
  let received = true;
  const c = {
    db: {
      ownScannerPlot: { sourceId: { find: () => null } },
      ownFlightBearings: { iter: () => (received ? [fix] : []) },
    },
  } as unknown as DbConnection;
  const read = (now: number) =>
    sensorPicture(c, "reader", "here", "ship", now, true).echoes;
  expect(read(100)[0]).toMatchObject({ appearedMs: 100, seenMs: 0 });
  expect(read(900)[0]).toMatchObject({ appearedMs: 100, seenMs: 0 });
  received = false;
  expect(read(1200)[0]).toMatchObject({ x: 700, seenMs: 1200 });
  expect(read(4000)).toEqual([]);
});
