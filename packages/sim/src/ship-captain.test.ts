import { expect, test } from "vitest";
import {
  holdsTrigger,
  nextCaptainStage,
  partToAimAt,
  type CaptainFacts,
} from "./ship-captain";

const calm: CaptainFacts = {
  ...{ stage: "patrol", inStageS: 0, stuckS: 0, guns: 1, mains: 1 },
  ...{ loaded: true, recalled: false },
};
const next = (facts: Partial<CaptainFacts>) =>
  nextCaptainStage({ ...calm, ...facts });

test("a captain warns, fights, breaks off and gives up in this order", () => {
  const prey = { cargo: true, shotFirst: false };
  expect(next({})).toBe("patrol");
  expect(next({ target: { cargo: false, shotFirst: false } })).toBe("patrol");
  expect(next({ target: prey })).toBe("warning");
  expect(next({ stage: "warning", inStageS: 19, target: prey })).toBe(
    "warning",
  );
  expect(next({ stage: "warning", inStageS: 20, target: prey })).toBe("attack");
  expect(next({ target: { cargo: false, shotFirst: true } })).toBe("attack");
  // Half of its guns, half of its thrust, no round left, or called home.
  for (const lost of [
    { guns: 0.5 },
    { mains: 0.5 },
    { loaded: false },
    { recalled: true },
  ])
    expect(next({ stage: "attack", target: prey, ...lost })).toBe("leaving");
  expect(next({ stage: "leaving", target: prey })).toBe("leaving");
  expect(next({ stage: "leaving", stuckS: 5 })).toBe("beaten");
  expect(next({ stage: "attack", mains: 0, target: prey })).toBe("beaten");
  expect(next({ stage: "beaten", target: prey })).toBe("beaten");
});

const part = (id: string, kind: "gun" | "main", y: number, works = true) => ({
  ...{ id, kind, x: 0, y, works },
});
test("it aims at guns, then at engines, stays on a part until it is gone, and then stops", () => {
  const parts = [
      part("e", "main", 1),
      part("a", "gun", 9),
      part("b", "gun", 5),
    ],
    me = { x: 0, y: 0 };
  expect(partToAimAt(parts, me, "")?.id).toBe("b");
  expect(partToAimAt(parts, me, "a")?.id).toBe("a");
  const disarmed = parts.map((p) => ({ ...p, works: p.kind === "main" }));
  expect(partToAimAt(disarmed, me, "a")?.id).toBe("e");
  expect(
    partToAimAt(
      disarmed.map((p) => ({ ...p, works: false })),
      me,
      "e",
    ),
  ).toBeUndefined();
});

test("it does not shoot past the helm at a part, while another part is free", () => {
  const me = { x: 0, y: 0 },
    parts = [part("behind the helm", "gun", 10), part("free", "main", 30)];
  parts[1] = { ...parts[1], x: 20 };
  const helm = [{ x: parts[0].x, y: parts[0].y - 3 }];
  expect(partToAimAt(parts, me, "", helm)?.id).toBe("free");
  // With no choice it takes what is left.
  expect(partToAimAt([parts[0]], me, "", helm)?.id).toBe("behind the helm");
});

test("it fires a volley at once, and leaves time to answer", () => {
  const second = [0, 1, 2, 3, 4, 5].map((s) => holdsTrigger(s + 0.2));
  expect(second).toEqual([true, false, false, true, false, false]);
});
