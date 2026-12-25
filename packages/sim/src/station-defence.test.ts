import { expect, it } from "vitest";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import {
  STATION_DEFENCE,
  attackerState,
  markAttacker,
  stationGunMayShoot,
  stationShot,
  strayShot,
} from "./station-defence";
import { STATION_DOCKING } from "./station-docking";

const S = 1_000_000n;
// North of the station, whose outline ends at y 144.
const zone: [number, number] = [110, 144 + STATION_DOCKING.noWeaponsM - 1],
  outside: [number, number] = [110, 144 + STATION_DOCKING.noWeaponsM + 1];

it("marks who fires in the zone or hits the station, and nobody else", () => {
  expect(stationShot(plan, { from: zone, hitsStation: false })).toBe("attack");
  expect(stationShot(plan, { from: outside, hitsStation: true })).toBe(
    "attack",
  );
  expect(stationShot(plan, { from: outside, hitsStation: false })).toBe("free");
});

it("forgives one stray shot, with all that belongs to it, and not a second one", () => {
  const stray = { hitsStation: false, hitsNobody: true };
  expect(stationShot(plan, { from: zone, ...stray })).toBe("stray");
  expect(stationShot(plan, { from: outside, ...stray })).toBe("free");
  const at = (s: number) =>
    strayShot(100n * S, BigInt(Math.round((100 + s) * 1e6)));
  expect(strayShot(undefined, 100n * S)).toBe("warn");
  expect(at(0)).toBe("same");
  expect(at(STATION_DEFENCE.salvoS)).toBe("attack");
  expect(at(STATION_DEFENCE.strayS - 1)).toBe("attack");
  expect(at(STATION_DEFENCE.strayS)).toBe("warn");
});

it("can be changed to a zone where no shot goes off", () => {
  const block = { ...STATION_DEFENCE, inZone: "block" as const };
  expect(stationShot(plan, { from: zone, hitsStation: false }, block)).toBe(
    "blocked",
  );
  expect(stationShot(plan, { from: outside, hitsStation: false }, block)).toBe(
    "free",
  );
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
