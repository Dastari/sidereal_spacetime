import { describe, expect, it } from "vitest";
import {
  LAW_FORGETS_MS,
  LONGEST_COMEDOWN_MS,
  SUBSTANCES,
} from "@sidereal/content/contraband";
import { gearFigures } from "./item-rolls";
import {
  endBoost,
  findsNow,
  lawAnswer,
  lawDemand,
  seedShare,
  substancePhase,
  type SubstanceState,
  takeSubstance,
  withSubstance,
} from "./contraband";

const ID = "contraband-bilgefire";
const none = gearFigures([]);
const S = 1000;
function take(old: SubstanceState | undefined, now: number) {
  const got = takeSubstance(old, ID, now);
  if ("refusal" in got) throw Error(got.refusal);
  return got.state;
}

describe("substances", () => {
  it("boosts for 90 s, then takes for 4 minutes, then is gone", () => {
    const s = take(undefined, 0);
    expect(withSubstance(none, s, 0)).toMatchObject({ stun: 50, recovery: 50 });
    expect(withSubstance(none, s, 89 * S).reload).toBe(0);
    expect(withSubstance(none, s, 90 * S)).toMatchObject({
      stun: -50,
      recovery: -100,
      reload: -25,
    });
    expect(substancePhase(s, 329 * S)).toBe("comedown");
    expect(substancePhase(s, 330 * S)).toBeUndefined();
    expect(withSubstance(none, s, 330 * S)).toBe(none);
  });
  it("stays within the limits of gear, and no gear brings health back", () => {
    const geared = { ...none, stun: 40, recovery: 50 };
    const s = take(undefined, 0);
    expect(withSubstance(geared, s, 0)).toMatchObject({
      stun: 50,
      recovery: 50,
    });
    expect(withSubstance(geared, s, 100 * S).recovery).toBe(-100);
  });
  it.each(SUBSTANCES.map((s) => [s.name, s] as const))(
    "%s costs more than it gives",
    (_, s) => {
      for (const [stat, gain] of Object.entries(s.boost)) {
        const loss = s.comedown[stat as keyof typeof s.comedown] ?? 0;
        expect(-loss * s.comedownMs).toBeGreaterThan(gain * s.boostMs);
      }
    },
  );
  it("refuses another one during the boost", () => {
    const s = take(undefined, 0);
    expect(takeSubstance(s, ID, 89 * S)).toEqual({ refusal: "working" });
  });
  it("never cancels, skips or shortens a comedown", () => {
    const first = take(undefined, 0),
      now = 100 * S,
      second = take(first, now);
    expect(second.comedownUntil).toBe(first.comedownUntil + 240 * S);
    expect(second.comedownFrom).toBe(first.comedownFrom);
    // Half the boost on top of a comedown that goes on: still worse than sober.
    const figures = withSubstance(none, second, now);
    expect(figures.stun).toBe(-25);
    expect(figures.recovery).toBe(-100);
    expect(figures.reload).toBe(-25);
    expect(withSubstance(none, second, now + 90 * S).stun).toBe(-50);
  });
  it("has an end to how much comedown can pile up", () => {
    let s = take(undefined, 0),
      now = 0,
      taken = 1;
    for (;;) {
      now = Math.max(s.boostUntil, now);
      const next = takeSubstance(s, ID, now);
      if ("refusal" in next) {
        expect(next.refusal).toBe("enough");
        break;
      }
      s = next.state;
      expect(s.comedownUntil - now).toBeLessThanOrEqual(LONGEST_COMEDOWN_MS);
      taken++;
    }
    expect(taken).toBeLessThan(6);
    // Refused, not clipped: every bottle had its full comedown.
    expect(s.comedownUntil).toBe(90 * S + taken * 240 * S);
  });
  it("keeps the whole comedown when the boost is cut short", () => {
    const s = endBoost(take(undefined, 0), 10 * S);
    expect(substancePhase(s, 10 * S)).toBe("comedown");
    expect(s.comedownUntil).toBe(250 * S);
    expect(endBoost(s, 20 * S)).toBe(s);
  });
  it("leaves a running comedown alone when a second boost is cut short", () => {
    const s = take(take(undefined, 0), 100 * S);
    expect(endBoost(s, 110 * S)).toEqual({ ...s, boostUntil: 110 * S });
  });
});

describe("the law", () => {
  it("warns first, then asks for a fine or a wait", () => {
    expect(lawDemand(undefined, 80, 0)).toEqual({
      finds: 1,
      fine: 0,
      waitMs: 0,
    });
    expect(lawDemand({ finds: 1, lastFindMs: 0 }, 90, 1)).toEqual({
      finds: 2,
      fine: 23,
      waitMs: 120_000,
    });
    for (const finds of [2, 9])
      expect(lawDemand({ finds, lastFindMs: 0 }, 80, 1)).toEqual({
        finds: finds + 1,
        fine: 40,
        waitMs: 300_000,
      });
  });
  it("forgets one find for each three days without one", () => {
    const r = { finds: 2, lastFindMs: 0 };
    expect(findsNow(r, LAW_FORGETS_MS - 1)).toBe(2);
    expect(findsNow(r, LAW_FORGETS_MS)).toBe(1);
    expect(findsNow(r, 9 * LAW_FORGETS_MS)).toBe(0);
    expect(findsNow(r, -5)).toBe(2);
  });
  it("never lets a fine take a wallet below zero, and always offers the wait", () => {
    const second = { fine: 20, waitMs: 120_000 };
    expect(lawAnswer(second, "pay", 19n)).toBe("credits");
    expect(lawAnswer(second, "pay", 20n)).toBeUndefined();
    expect(lawAnswer(second, "wait", 0n)).toBeUndefined();
    expect(lawAnswer(second, "hand-over", 99n)).toBe("choice");
    const first = { fine: 0, waitMs: 0 };
    expect(lawAnswer(first, "hand-over", 0n)).toBeUndefined();
    for (const choice of ["pay", "wait", "run"])
      expect(lawAnswer(first, choice, 99n)).toBe("choice");
  });
  it("reads a share out of a seed", () => {
    expect(seedShare("0".repeat(64))).toBe(0);
    expect(seedShare("8" + "0".repeat(63))).toBe(0.5);
    expect(seedShare("f".repeat(64))).toBeLessThan(1);
  });
});
