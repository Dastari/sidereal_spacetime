/** The final skills of pilots and gunners, on the real module (#1465). */
import { expect, test } from "vitest";
import * as worldModule from "./index";
import { lockBroken } from "./ability-state";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { burnerOf } from "./ship-running";
import { sitAtHelm, skilledWorld as world } from "./skilled-world-test-support";

test("Break Lock sheds locks and missiles, pushes to the side, and costs the engines", () => {
  const p = world("break-lock"),
    foe = p.wingman("Foe", 300);
  sitAtHelm(p);
  p.operator((ctx) => {
    ctx.db.shipMissileLock.insert({
      ...{ shipId: foe.shipId, targetShipId: p.shipId, recentRequests: [] },
      ...{ variant: "standard", acquiredMicros: 1n, readyMicros: 1n },
      ...{ expiresMicros: 1n << 50n, ready: true, dueMicros: 1n << 50n },
      ...{ pilotId: foe.id, connection: "" },
    });
    const at = shipMotionOf<ShipMotionRow>(ctx.db, foe.shipId)!;
    ctx.db.shipMissileFlight.insert({
      ...{ id: "shot", shipId: foe.shipId, targetShipId: p.shipId },
      ...{ mountId: "m", sequence: 1n, systemId: at.systemId, payload: "he" },
      ...{ component: "missile-pod.sm", variant: "standard" },
      ...{ x: at.x, y: at.y + 200, vx: 10, vy: 0 },
      ...{ launchedMicros: 1n, updatedMicros: 1n },
      ...{ damage: 40, radiusM: 4, travelM: 0, rangeM: 2_000 },
    });
  });
  const before = shipMotionOf<any>(p.db, p.shipId)!;
  // Looking to the left of the ship goes to the left.
  expect(p.use("break-lock", Math.PI / 2)).toBe("");
  const after = shipMotionOf<any>(p.db, p.shipId)!,
    side =
      (after.vx - before.vx) * Math.cos(before.heading) +
      (after.vy - before.vy) * Math.sin(before.heading);
  expect(side).toBeLessThan(-0.5);
  expect(side).toBeGreaterThanOrEqual(-12);
  expect(p.db.shipMissileLock.shipId.find(foe.shipId).targetShipId).toBe("");
  expect(p.db.shipMissileFlight.id.find("shot").targetShipId).toBe("");
  expect(burnerOf(p.db, p.shipId)).toMatchObject({ heat: 1, locked: true });
  const broken = () => {
    let is = false;
    p.operator((ctx) => {
      const now = ctx.timestamp.microsSinceUnixEpoch;
      is = lockBroken(ctx.db, p.shipId, now);
    });
    return is;
  };
  expect(broken()).toBe(true);
  p.seconds(0.1);
  expect(p.seenBy(foe.id, "visibleShipCues")).toMatchObject([
    { shipId: p.shipId, ability: "break-lock", target: "-1" },
  ]);
  p.operator((ctx) => ctx.db.shipMissileFlight.id.delete("shot"));
  p.seconds(3.5);
  expect(broken()).toBe(false);
  expect(p.use("break-lock")).toMatch(/again in \d+ s/);
});

test("overcharged guns glow, fire faster and are locked, also after the pilot got up", () => {
  const p = world("overcharge"),
    foe = p.wingman("Foe", 300);
  sitAtHelm(p);
  p.seconds(0.1);
  const guns = (id = foe.id) =>
    p.seenBy(id, "visibleShipCues").map((c: any) => c.target);
  expect(p.use("overcharge")).toBe("");
  expect(guns()).toEqual(["glow"]);
  p.seconds(1.5);
  expect(guns()).toEqual(["fast"]);
  p.operator((ctx) => {
    const seat = ctx.db.station.shipId.find(p.shipId);
    ctx.db.station.id.update({ ...seat, occupantId: undefined });
  });
  p.seconds(4);
  expect(guns()).toEqual(["locked"]);
  p.seconds(8.5);
  expect(guns()).toEqual([]);
});

test("an armed pilot with Umbrella asks the nearest pilot by itself, once in a while", () => {
  const p = world("umbrella"),
    mate = p.wingman("Mate", 200),
    other = p.wingman("Other", 280);
  sitAtHelm(p);
  for (const pilot of [mate, other]) sitAtHelm(p, pilot);
  const offers = (id: string) =>
    p.seenBy(id, "visibleAbilityCues").filter((c: any) => c.name);
  p.seconds(1.1);
  expect(offers(mate.id)).toEqual([]);
  expect(
    p.call((ctx) =>
      worldModule.setShipDefense(ctx, { shipId: p.shipId, enabled: true }),
    ),
  ).toBe("");
  p.seconds(1.1);
  expect(offers(mate.id)).toMatchObject([
    { ability: "umbrella", name: "Skilled" },
  ]);
  expect(offers(other.id)).toEqual([]);
  const accept = (id: string) =>
    p.callAs(id, (ctx) =>
      worldModule.acceptSkillOffer(ctx, {
        characterId: p.me,
        ability: "umbrella",
      }),
    );
  expect(accept(other.id)).toBe("This offer is over");
  expect(accept(mate.id)).toBe("");
  expect(p.seenBy(mate.id, "visibleSkillPacts")).toMatchObject([
    { kind: "umbrella", lead: false, name: "Skilled" },
  ]);
  // They part: the cover ends, and the next question waits its time.
  p.place(mate.shipId, 5_000, 5_000);
  p.place(other.shipId, 9_000, 5_000);
  p.seconds(0.5);
  expect(p.see("visibleSkillPacts")).toEqual([]);
});

test("a convoy jumps together at the pace of the slowest ship, and only those who said yes", () => {
  const p = world("convoy");
  // Far from stations, gates and planets, where a jump may begin.
  p.place(p.shipId, 400_000, -400_000);
  const mate = p.wingman("Mate", 150),
    stranger = p.wingman("Stranger", -150),
    away = p.wingman("Away", 900);
  sitAtHelm(p);
  for (const other of [mate, stranger, away]) sitAtHelm(p, other);
  for (const { shipId, fuelL } of [
    { shipId: p.shipId, fuelL: 280 },
    { shipId: mate.shipId, fuelL: 0 },
    { shipId: stranger.shipId, fuelL: 280 },
  ])
    p.operator((ctx) =>
      worldModule.operatorSetShipJumpDrive(ctx, {
        ...{ operationId: "fit-" + shipId, shipId, fuelL },
        ...{ installed: true, tankSize: "large" },
      }),
    );
  p.seconds(0.5);
  expect(p.use("convoy")).toBe("");
  const offers = (id: string) =>
    p.seenBy(id, "visibleAbilityCues").filter((c: any) => c.name);
  expect(offers(mate.id)).toMatchObject([
    { ability: "convoy", name: "Skilled" },
  ]);
  expect(offers(away.id)).toEqual([]);
  const accept = (id: string) =>
    p.callAs(id, (ctx) =>
      worldModule.acceptSkillOffer(ctx, {
        characterId: p.me,
        ability: "convoy",
      }),
    );
  expect(accept(away.id)).toBe("They are too far away");
  expect(accept(mate.id)).toBe("");
  expect(p.see("visibleSkillPacts")).toMatchObject([
    { lead: true, name: "Mate" },
  ]);
  // The stranger sees the two ships together, and not who flies them.
  expect(p.seenBy(stranger.id, "visibleSkillPacts")).toMatchObject([
    { lead: false, name: "", note: "" },
  ]);
  const drive = (id: string) => p.db.shipJumpDrive.shipId.find(id),
    from = shipMotionOf<any>(p.db, p.shipId)!,
    jump = (operationId: string) =>
      p.call((ctx) =>
        worldModule.requestShipJumpDrive(ctx, {
          ...{ operationId, shipId: p.shipId, targetSystemId: from.systemId },
          ...{ targetX: from.x + 60_000, targetY: from.y + 45_000 },
          targetName: "Far away",
        }),
      ),
    fill = () =>
      p.operator((ctx) => {
        const row = ctx.db.shipJumpDrive.shipId.find(mate.shipId);
        ctx.db.shipJumpDrive.shipId.update({ ...row, fuelL: 280 });
      });
  // An empty tank: they stay, and both read why.
  expect(jump("first")).toBe("");
  expect(drive(mate.shipId).phase).toBe("standby");
  expect(p.see("visibleSkillPacts")[0].note).toMatch(/fuel/i);
  p.call((ctx) =>
    worldModule.cancelShipJumpDrive(ctx, {
      operationId: "stop",
      shipId: p.shipId,
    }),
  );
  fill();
  p.operator((ctx) => {
    const row = ctx.db.shipJumpDrive.shipId.find(p.shipId);
    ctx.db.shipJumpDrive.shipId.update({
      ...row,
      phase: "standby",
      cooldownUntilMicros: 0n,
    });
  });
  expect(jump("second")).toBe("");
  expect(drive(mate.shipId)).toMatchObject({
    phase: "charging",
    activePilotCharacterId: mate.id,
  });
  expect(drive(mate.shipId).arrivalX - drive(p.shipId).arrivalX).toBeCloseTo(
    150,
    0,
  );
  expect(drive(stranger.shipId).phase).toBe("standby");
  // The mate still loads: the leader is ready and waits.
  p.operator((ctx) => {
    const own = ctx.db.shipJumpDrive.shipId.find(p.shipId);
    ctx.db.shipJumpDrive.shipId.update({
      ...own,
      energyChargedMJ: own.energyRequiredMJ,
    });
  });
  p.seconds(1);
  expect(drive(p.shipId).phase).toBe("charging");
  p.operator((ctx) => {
    const theirs = ctx.db.shipJumpDrive.shipId.find(mate.shipId);
    ctx.db.shipJumpDrive.shipId.update({
      ...theirs,
      energyChargedMJ: theirs.energyRequiredMJ,
    });
  });
  p.seconds(0.2);
  expect([drive(p.shipId).phase, drive(mate.shipId).phase]).toEqual([
    "opening",
    "opening",
  ]);
});
