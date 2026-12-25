import { expect, it } from "vitest";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import {
  STATION_DEFENCE,
  attackerState,
  markAttacker,
  stationGunMayShoot,
  patienceEnds,
  stationHit,
  type StationPatience,
} from "./station-defence";

const S = 1_000_000n;
/** Hits at these seconds: what was said last after each, and whether the ship is an attacker. */
function hits(...seconds: number[]) {
  let old: StationPatience | undefined;
  return seconds.map((s) => {
    const { patience, attack } = stationHit(old, BigInt(Math.round(s * 1e6)));
    old = patience;
    return attack ? "attack" : patience.step;
  });
}
it("forgives a salvo with one friendly word, however many rounds hit", () => {
  expect(hits(0, 0, 0.5, 2, 4.9)).toEqual([1, 1, 1, 1, 1]);
});
it("answers fire that does not stop within 20 s, and warns three times before", () => {
  const said = hits(...Array.from({ length: 41 }, (_, i) => i / 2)),
    attack = said.indexOf("attack") / 2;
  expect(said.slice(0, attack * 2)).toEqual(
    [1, 2, 3].flatMap((step) => Array(10).fill(step)),
  );
  expect(attack).toBe(15);
  expect(attack + STATION_DEFENCE.warningS).toBeLessThanOrEqual(20);
});
it("counts single hits that repeat, and forgets everything after five quiet minutes", () => {
  expect(hits(0, 60, 120, 180)).toEqual([1, 2, 3, "attack"]);
  expect(hits(0, 60, 120, 120 + STATION_DEFENCE.forgetS)).toEqual([1, 2, 3, 1]);
  const patience = { step: 3, saidMicros: 0n, hitMicros: 0n };
  expect(patienceEnds(patience, 299n * S)).toBe(false);
  expect(patienceEnds(patience, 300n * S)).toBe(true);
});

it("warns once for each fight, and forgets after a while", () => {
  const first = markAttacker(undefined, 100n * S);
  const warning = BigInt(STATION_DEFENCE.warningS) * S,
    kept = BigInt(STATION_DEFENCE.attackerS) * S;
  expect(attackerState(undefined, 100n * S)).toBe("none");
  expect(attackerState(first, 100n * S)).toBe("warned");
  expect(attackerState(first, 100n * S + warning)).toBe("hostile");
  const again = markAttacker(first, 110n * S);
  expect(again.sinceMicros).toBe(first.sinceMicros);
  expect(attackerState(again, 110n * S)).toBe("hostile");
  expect(attackerState(again, 110n * S + kept)).toBe("none");
  expect(attackerState(markAttacker(again, 400n * S), 400n * S)).toBe("warned");
});

it("never shoots without a warning, or across a lane that is kept clear", () => {
  const mark = markAttacker(undefined, 0n),
    later = 20n * S;
  const gun = plan.outside!.find(({ id }) => id === "turret-4")!,
    away: [number, number] = [gun.at[0] + 200, gun.at[1] + 200];
  expect(stationGunMayShoot(plan, "turret-4", mark, 1n, away)).toBe(false);
  expect(stationGunMayShoot(plan, "turret-4", undefined, later, away)).toBe(
    false,
  );
  expect(stationGunMayShoot(plan, "turret-4", mark, later, away)).toBe(true);
  // Turret 2 keeps the mooring in the south clear, also for a miss.
  const mooring = plan.outside!.find(({ id }) => id === "mooring-1")!.at;
  const near = plan.outside!.find(({ id }) => id === "turret-2")!.at;
  const short: [number, number] = [near[0] + 5, near[1] - 5];
  expect(stationGunMayShoot(plan, "turret-2", mark, later, short)).toBe(true);
  expect(
    stationGunMayShoot(plan, "turret-2", mark, later, short, mooring),
  ).toBe(false);
});
