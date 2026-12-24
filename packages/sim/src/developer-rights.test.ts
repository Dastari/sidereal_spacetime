import { describe, expect, test } from "vitest";
import {
  DEVELOPER_CALM_MICROS,
  DEVELOPER_SETTLE_MICROS,
  developerSafety,
  heldDeveloperRights,
  type LeftCharacter,
} from "./developer-rights";

const S = 1_000_000n;
const grant = (capability: string, over = {}) => ({
  capability,
  revoked: false,
  expiresMicros: 100n * S,
  ...over,
});

test("rights count only while they hold, and changing needs looking", () => {
  const now = 50n * S;
  expect(heldDeveloperRights([], now)).toEqual([]);
  expect(heldDeveloperRights([grant("developer.edit")], now)).toEqual([]);
  expect(
    heldDeveloperRights(
      [grant("developer.edit"), grant("developer.inspect")],
      now,
    ),
  ).toEqual(["developer.inspect", "developer.edit"]);
  for (const over of [{ revoked: true }, { expiresMicros: now }])
    expect(
      heldDeveloperRights([grant("developer.inspect", over)], now),
    ).toEqual([]);
  expect(heldDeveloperRights([grant("blueprint.publish")], now)).toEqual([]);
});

describe("the character left behind", () => {
  const entered = 1000n * S;
  const left = (over: Partial<LeftCharacter> = {}): LeftCharacter => ({
    nowMicros: entered + 60n * S,
    enteredMicros: entered,
    lastHurtMicros: 0n,
    lastFiredMicros: 0n,
    movedM: 0,
    sameFloor: true,
    atControls: false,
    ...over,
  });
  test("is safe a few seconds after a quiet start", () => {
    const from = entered + DEVELOPER_SETTLE_MICROS;
    expect(developerSafety(left({ nowMicros: from - 1n }))).toEqual({
      safe: false,
      why: "settling",
      fromMicros: from,
    });
    expect(developerSafety(left({ nowMicros: from }))).toEqual({ safe: true });
  });
  test.each(["lastHurtMicros", "lastFiredMicros"] as const)(
    "is not safe in a fight: %s",
    (which) => {
      const hit = entered - 2n * S,
        over = hit + DEVELOPER_CALM_MICROS;
      expect(
        developerSafety(left({ [which]: hit, nowMicros: over - 1n })),
      ).toEqual({ safe: false, why: "fight", fromMicros: over });
      expect(
        developerSafety(left({ [which]: hit, nowMicros: over })).safe,
      ).toBe(true);
    },
  );
  test("loses the protection by walking, changing floor or steering", () => {
    expect(developerSafety(left({ movedM: 0.6 }))).toMatchObject({
      why: "moved",
    });
    expect(developerSafety(left({ movedM: NaN }))).toMatchObject({
      why: "moved",
    });
    expect(developerSafety(left({ sameFloor: false }))).toMatchObject({
      why: "moved",
    });
    expect(developerSafety(left({ atControls: true }))).toMatchObject({
      why: "controls",
    });
  });
});
