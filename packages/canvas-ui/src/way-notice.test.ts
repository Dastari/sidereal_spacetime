import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import type { StationWayNotice } from "./station-lift";
import {
  createWayMemory,
  drawWayChip,
  drawWayLine,
  WAY_CHIP,
  WAY_LINE,
  WAY_KNOWN_MS,
  WAY_LINE_MS,
  wayRevision,
  wayShown,
} from "./way-notice";

type Hazard = Extract<StationWayNotice, { kind: "hazard" }>;
const hazard = (
  stage: Hazard["stage"],
  more: Partial<Hazard> = {},
): Hazard => ({
  kind: "hazard",
  title: "Dark field",
  stage,
  startsAtMs: 0,
  ...more,
});

it("says once that the ship is in a field, then folds, also when it hops over the edge", () => {
  const way = createWayMemory(),
    calm = hazard("calm", { lightning: true });
  expect(way.read(calm, 1000)).toMatchObject({
    form: "line",
    title: "DARK FIELD",
    danger: false,
  });
  const chip = way.read(calm, 1000 + WAY_LINE_MS);
  expect(chip).toMatchObject({ form: "chip", title: "DARK FIELD" });
  expect(chip!.advice).toBe("Lightning strikes ships in this area");
  // Out, near its edge, and in again.
  way.read(undefined, 20_000);
  expect(way.read(hazard("ahead"), 30_000)?.form).toBe("chip");
  expect(way.read(calm, 40_000)?.form).toBe("chip");
  // An hour in the field is no news either; coming back much later is.
  for (let t = 40_000; t < 3_600_000; t += 60_000)
    expect(way.read(calm, t)?.form).toBe("chip");
  way.read(undefined, 3_600_000);
  expect(way.read(calm, 3_600_000 + WAY_KNOWN_MS)?.form).toBe("line");
});

it("tells of a place ahead once, and of the place itself when the ship is in it", () => {
  const way = createWayMemory();
  expect(way.read(hazard("ahead"), 0)).toMatchObject({
    form: "line",
    title: "DARK FIELD AHEAD",
  });
  expect(way.read(hazard("ahead"), WAY_LINE_MS)?.form).toBe("chip");
  expect(way.read(hazard("calm"), WAY_LINE_MS + 100)?.form).toBe("line");
});

it("speaks again in red only while a shield is about to fail or is gone", () => {
  const way = createWayMemory(),
    at = (t: number, stage: Hazard["stage"], failsInS?: number) =>
      way.read(hazard(stage, { failsInS, harm: "radiation" }), t);
  at(0, "holds");
  // What happens, never how the shield works.
  expect(at(6000, "holds")).toMatchObject({
    form: "chip",
    advice: "You are taking radiation damage while in this area",
  });
  expect(at(7000, "fails", 90)?.form).toBe("chip");
  expect(at(8000, "fails", 12)).toMatchObject({
    ...{ form: "line", danger: true, until: undefined },
    text: "You are taking radiation damage. Leave this area",
  });
  // It does not flicker at the limit.
  expect(at(9000, "fails", 22)?.danger).toBe(true);
  expect(at(60_000, "parts")).toMatchObject({ form: "line", danger: true });
  // Out of danger the red line is gone at once.
  expect(at(61_000, "holds")).toMatchObject({ form: "chip", danger: false });
  expect(at(62_000, "fails", 22)?.form).toBe("chip");
});

it("lets a door say its word and go, and keeps what is still true", () => {
  const way = createWayMemory(),
    locked: StationWayNotice = { kind: "locked" };
  expect(way.read(locked, 0)?.form).toBe("line");
  expect(way.read(locked, WAY_LINE_MS)).toBeUndefined();
  // Another person at the door, or the same one who went away.
  way.read(undefined, 8000);
  expect(way.read(locked, 9000)?.form).toBe("line");
  const room: StationWayNotice = {
    ...{ kind: "area", restricted: true, room: "Vault" },
  };
  way.read(room, 10_000);
  expect(way.read(room, 20_000)).toMatchObject({ form: "chip", danger: true });
  // The clock of an attacker and a last warning stay for as long as they run.
  const attacker: StationWayNotice = {
    ...{ kind: "attacker", station: "Keystone", armed: true },
    ...{ hostileAtMs: 21_000, untilMs: 140_000 },
  };
  for (const t of [20_000, 60_000, 139_000])
    expect(way.read(attacker, t)?.form).toBe("line");
  const struck = (step: number): StationWayNotice => ({
    ...{ kind: "struck", gate: false, step, untilMs: 209_000 },
  });
  way.read(struck(1), 200_000);
  expect(way.read(struck(1), 206_000)).toBeUndefined();
  way.read(struck(3), 200_000);
  expect(way.read(struck(3), 208_000)?.form).toBe("line");
  expect(way.read(struck(3), 209_000)).toBeUndefined();
});

it("a press sends the line away for the whole visit, and the chip too", () => {
  const way = createWayMemory(),
    calm = hazard("calm", { lightning: true });
  way.read(calm, 0);
  way.dismiss(calm, 1000);
  expect(way.read(calm, 1000)).toBeUndefined();
  // Not after its time, not behind the edge and not at the next hop over it.
  expect(way.read(calm, 60_000)).toBeUndefined();
  expect(way.read(hazard("ahead"), 61_000)).toBeUndefined();
  way.read(undefined, 70_000);
  expect(way.read(calm, 90_000)).toBeUndefined();
  // Another visit, much later.
  way.read(undefined, 100_000);
  expect(way.read(calm, 100_000 + WAY_KNOWN_MS)?.form).toBe("line");
  const later = 100_000 + WAY_KNOWN_MS + WAY_LINE_MS;
  expect(way.read(calm, later)?.form).toBe("chip");
  way.dismiss(calm, later, true);
  expect(way.read(calm, later + 1)).toBeUndefined();
});

it("whoever sends the field ahead away is not told again inside", () => {
  const way = createWayMemory();
  way.read(hazard("ahead"), 0);
  way.dismiss(hazard("ahead"), 1000);
  expect(way.read(hazard("ahead"), 2000)).toBeUndefined();
  expect(way.read(hazard("calm"), 3000)).toBeUndefined();
});

it("a press folds a danger, and only a worse one speaks again", () => {
  const way = createWayMemory(),
    at = (t: number, stage: Hazard["stage"], failsInS?: number) =>
      way.read(hazard(stage, { failsInS, harm: "radiation" }), t);
  at(0, "holds");
  way.dismiss(hazard("holds"), 100);
  // Sent away, but this is danger.
  expect(at(1000, "fails", 15)?.form).toBe("line");
  way.dismiss(hazard("fails", { failsInS: 15 }), 1500);
  expect(at(2000, "fails", 14)).toMatchObject({ form: "chip", danger: true });
  way.dismiss(hazard("fails", { failsInS: 14 }), 2500, true);
  expect(at(3000, "fails", 3)).toBeUndefined();
  // A side is down: worse. Up again and down once more: known.
  expect(at(4000, "fails", 0)?.form).toBe("line");
  way.dismiss(hazard("fails", { failsInS: 0 }), 4500);
  expect(at(5000, "fails", 5)?.form).toBe("chip");
  expect(at(6000, "fails", 0)?.form).toBe("chip");
  expect(at(7000, "parts")?.form).toBe("line");
  // Out of danger and in it again is worse than before.
  expect(at(8000, "holds")).toBeUndefined();
  expect(at(9000, "fails", 0)?.form).toBe("line");

  const attacker: StationWayNotice = {
    ...{ kind: "attacker", station: "Keystone", armed: true },
    ...{ hostileAtMs: 21_000, untilMs: 140_000 },
  };
  way.read(attacker, 20_000);
  way.dismiss(attacker, 20_100);
  expect(way.read(attacker, 20_200)?.form).toBe("chip");
  // Its guns may shoot now.
  expect(way.read(attacker, 21_000)).toMatchObject({
    ...{ form: "line", danger: true },
  });
});

let kit: ReturnType<typeof kitFixture>;
beforeEach(() => (kit = kitFixture()));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("a press on the line and on the chip hides them, and a folded clock paints nothing", () => {
  let notice = hazard("fails", { failsInS: 90 });
  const box = { x: 10, y: 10, w: 500, h: 34 };
  kit.ui.draw = () => {
    const shown = wayShown(kit.ui, notice);
    if (shown?.form === "chip") drawWayChip(kit.ui, box, shown, notice);
    else if (shown) drawWayLine(kit.ui, box, shown, notice);
  };
  kit.paint();
  expect(kit.has(WAY_CHIP)).toBe(false);
  kit.advance(WAY_LINE_MS);
  kit.paint();
  const before = wayRevision(kit.ui, notice);
  notice = hazard("fails", { failsInS: 70 });
  expect(wayRevision(kit.ui, notice)).toBe(before);
  kit.click(WAY_CHIP);
  expect(kit.has(WAY_CHIP) || kit.has(WAY_LINE)).toBe(false);
  notice = hazard("fails", { failsInS: 12, harm: "plasma" });
  kit.paint();
  expect(wayRevision(kit.ui, notice)).toContain("Leave this area");
  kit.click(WAY_LINE);
  expect(kit.has(WAY_LINE)).toBe(false);
  expect(kit.has(WAY_CHIP)).toBe(true);
});
it("the advice opens to the right of the chip, never over the panel of the ship", () => {
  const notice = hazard("fails", { failsInS: 90 }),
    chip = { x: 400, y: 10, w: 200, h: 34 };
  let fold = 0;
  kit.ui.draw = () => {
    const shown = wayShown(kit.ui, notice);
    if (shown?.form === "chip")
      fold = drawWayChip(kit.ui, chip, shown, notice)!.x;
  };
  kit.paint();
  kit.advance(WAY_LINE_MS);
  kit.paint();
  const { x, y } = kit.find(WAY_CHIP).rect;
  kit.pointer("pointermove", x + 9, y + 9);
  kit.paint();
  kit.advance(1000);
  const words = vi.fn();
  kit.ui.ctx.fillText = words;
  kit.paint();
  const xs = words.mock.calls.map(([, x]) => x as number);
  expect(xs.length).toBeGreaterThan(3);
  expect(Math.min(...xs)).toBeGreaterThanOrEqual(fold);
});
