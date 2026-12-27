import { expect, test } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { sensorPicture } from "./sensor-contacts";

test("a dropped echo freezes between surveys and cannot follow a character change", () => {
  const echo = {
    contactId: "one",
    x: 500,
    y: 0,
    hostile: true,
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
      ownScannerHistory: { iter: () => [] },
    },
  } as unknown as DbConnection;
  const read = (at: number, actor = "me") =>
    sensorPicture(conn, actor, "here", "ship", at).echoes;
  expect(read(100)[0]?.appearedMs).toBe(100);
  expect(read(300)[0]?.appearedMs).toBe(100);
  active = false;
  const frozen = read(500);
  expect(frozen).toMatchObject([
    { x: 500, seenMs: 500, hostile: false, faction: "Unknown" },
  ]);
  echo.x = 800;
  expect(read(700)).toEqual(frozen);
  expect(read(800, "other")).toEqual([]);
});
