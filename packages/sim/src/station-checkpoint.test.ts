import { expect, it } from "vitest";
import {
  checkpointReasons,
  OPEN_CHECKPOINT,
  stationGateRed,
  stepStationGate,
} from "./station-checkpoint";

it("forbids nothing here, and says why where rules exist", () => {
  const armed = { weaponDrawn: true, wanted: true, permits: [] };
  expect(checkpointReasons(OPEN_CHECKPOINT, armed)).toEqual([]);
  expect(
    checkpointReasons(
      [
        { rule: "no-drawn-weapon" },
        { rule: "not-wanted" },
        { rule: "permit", permit: "arms" },
      ],
      armed,
    ),
  ).toEqual(["weapon-drawn", "wanted", "no-permit"]);
});

it("scans, shows it for a moment and forgets; red only while it must be", () => {
  const nobody = { scanning: false, refused: false };
  const scan = stepStationGate(undefined, { ...nobody, scanning: true }, 5n);
  expect(scan).toMatchObject({ shows: "scan" });
  expect(stationGateRed(scan)).toBe(false);
  expect(stepStationGate(scan, nobody, 1_000_000n)).toBe(scan);
  expect(stepStationGate(scan, nobody, 2_000_000n)).toBeUndefined();
  const refused = stepStationGate(undefined, { ...nobody, refused: true }, 5n);
  expect(stationGateRed(refused)).toBe(true);
  expect(stepStationGate(refused, nobody, 9n)).toBeUndefined();
  const closed = { closed: true, shows: "ready", since: 0n } as const;
  expect(stepStationGate(closed, nobody, 9n)).toBe(closed);
  expect(stationGateRed(closed)).toBe(true);
});
