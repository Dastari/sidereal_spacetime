import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import {
  drawMedkitHud,
  drawMedkitSlot,
  medkitName,
  medkitPanel,
  type MedkitHudState,
} from "./medkit-hud";

const area = { x: 100, y: 200, w: 300, h: 64 };
let kit: ReturnType<typeof kitFixture>;
beforeEach(() => (kit = kitFixture()));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("fills over the use, then says what was healed for a moment", () => {
  const use = { itemId: "kit", startedAt: 1000, finishAt: 3000 };
  expect(medkitPanel({ use }, 2000)).toMatchObject({
    label: "Using medkit",
    value: 0.5,
    state: "running",
  });
  // The bar waits full for the server; it never claims the heal itself.
  expect(medkitPanel({ use }, 9000)).toMatchObject({
    value: 1,
    state: "running",
  });
  const result = { at: 3000, outcome: "healed", healed: 49.6 };
  expect(medkitPanel({ result }, 3500)).toMatchObject({
    label: "Health restored: +50",
    state: "done",
  });
  expect(medkitPanel({ result }, 6000)).toBeUndefined();
  expect(medkitPanel(undefined, 0)).toBeUndefined();
});

it("names the kind of medkit in use", () => {
  const use = { itemId: "b", startedAt: 0, finishAt: 1000 };
  const items = [
    { id: "a", definitionId: "medkit" },
    { id: "b", definitionId: "medkit-ampoule" },
  ];
  const name = medkitName({ medkit: { use }, items });
  expect(medkitPanel({ use }, 1, name)?.label).toBe("Using medical ampoule");
  expect(medkitName({ medkit: {}, items })).toBeUndefined();
});

it("names what stopped a use and that the medkit is kept", () => {
  const stopped = (outcome: string) =>
    medkitPanel({ result: { at: 0, outcome, healed: 0 } }, 1);
  expect(stopped("fired")).toMatchObject({
    label: expect.stringMatching(/attack/i),
    meta: "Medkit kept",
    state: "stopped",
  });
  expect(stopped("sprinted")?.label).toMatch(/sprint/i);
  // A reason this client does not know yet still reads as a stop.
  expect(stopped("constructor")?.label).toBe("Medkit stopped");
});

it("offers Cancel only while it can still stop the use", () => {
  const cancel = vi.fn();
  let state: MedkitHudState | undefined = {
    use: { itemId: "kit", startedAt: 0, finishAt: 60_000 },
  };
  let shown = false;
  kit.ui.draw = () => {
    shown = drawMedkitHud(kit.ui, area, state, { cancel });
  };
  kit.paint();
  expect(shown).toBe(true);
  kit.click("medkit-cancel");
  expect(cancel).toHaveBeenCalledTimes(1);
  state = { result: { at: performance.now(), outcome: "healed", healed: 50 } };
  kit.paint();
  expect(shown).toBe(true);
  expect(kit.ui.hits.some((h) => h.id === "medkit-cancel")).toBe(false);
  state = undefined;
  kit.paint();
  expect(shown).toBe(false);
});

it("marks only medkit slots, through the use and then the wait", () => {
  const box = { x: 0, y: 0, w: 60, h: 60 };
  const state: MedkitHudState = {
    use: { itemId: "kit", startedAt: 0, finishAt: 2000 },
    wait: { startedAt: 2000, readyAt: 22_000 },
  };
  const slot = (now: number, id = "medkit", s = state) =>
    drawMedkitSlot(kit.ui, box, id, s, now);
  expect(slot(500)).toBe("in use");
  expect(slot(2500, "medkit", { wait: state.wait })).toBe(
    "ready in 20 seconds",
  );
  expect(slot(22_000, "medkit", { wait: state.wait })).toBeUndefined();
  expect(slot(500, "power-cell")).toBeUndefined();
  expect(slot(500, "constructor")).toBeUndefined();
});
