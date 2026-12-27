import { expect, test, vi } from "vitest";
import {
  createAfterburnerControl,
  createCruiseControl,
  createFlightFocus,
  createHelmContinuity,
  createKeyHandover,
  retainsHeldInput,
  HELM_GRACE_MS,
} from "./flight-controls";
import { createFlightTicker } from "./flight-ticker";

test("cruise captures forward speed, goes on with forward thrust and ends by braking", () => {
  const c = createCruiseControl();
  c.toggle("ship:seat:admission", 15, 30);
  expect(c.demand(0, "ship:seat:admission", false)).toBe(0.5);
  expect(c.demand(1, "ship:seat:admission", false)).toBe(0.5);
  expect(c.demand(-1, "ship:seat:admission", false)).toBe(-1);
  expect(c.active).toBe(false);
  expect(c.demand(0, "ship:seat:admission", false)).toBe(0);
});
test.each([
  undefined,
  "other-ship:seat",
  "ship:other-seat",
  "ship:seat:new-admission",
])("cruise cannot survive control relationship loss: %s", (next) => {
  const c = createCruiseControl();
  c.toggle("ship:seat:admission", 0, 30);
  expect(c.demand(0, next, false)).toBe(0);
  expect(c.active).toBe(false);
  expect(c.demand(0, "ship:seat:admission", false)).toBe(0);
});
test("a socket can go away and renew its lease for the same admission", () => {
  const c = createCruiseControl();
  c.toggle("helm", 15, 30);
  expect(c.revalidate(false, undefined, false)).toBe(false);
  expect(c.revalidate(true, "helm", false)).toBe(false);
  expect(c.demand(0, "helm", false)).toBe(0.5);
  expect(c.revalidate(true, "helm", true)).toBe(true);
  expect(c.active).toBe(false);
  c.toggle("helm", 15, 30);
  expect(c.revalidate(true, undefined, false)).toBe(true);
  expect(c.active).toBe(false);
});
test("leaving the helm for a couch cancels cruise", () => {
  const c = createCruiseControl();
  c.toggle("helm", 0, 30);
  expect(c.demand(0, "helm", true)).toBe(0);
  expect(c.demand(0, "helm", false)).toBe(0);
  c.toggle(undefined, 0, 30);
  expect(c.active).toBe(false);
});
test("cruise stays inside existing speed intent limits and toggles off", () => {
  const c = createCruiseControl();
  c.toggle("helm", 90, 30);
  expect(c.throttle).toBe(1);
  c.toggle("helm", 90, 30);
  expect(c.active).toBe(false);
});
test.each([Infinity, NaN])(
  "non-finite speed cap %s cannot engage cruise",
  (maximum) => {
    const c = createCruiseControl();
    c.toggle("helm", 15, maximum);
    expect(c.active).toBe(false);
    expect(c.demand(0, "helm", false)).toBe(0);
  },
);

test("only a click that restores focus is consumed, in either event order", () => {
  const gate = createFlightFocus();
  expect(gate.consume(0)).toBe(false);
  gate.blur();
  gate.focus(500);
  expect(gate.consume(502)).toBe(true);
  expect(gate.consume(550)).toBe(false);
  gate.blur();
  expect(gate.consume(800)).toBe(true);
  gate.focus(801);
  expect(gate.consume(802)).toBe(false);
  gate.blur();
  gate.focus(1000);
  expect(gate.consume(1500)).toBe(false);
});

test("time asleep is not evidence of missing flight readings", () => {
  let now = 0;
  const read = createHelmContinuity(() => now);
  expect(read("seat", true)).toBe("seat");
  now = 360_000;
  expect(read("seat", false)).toBe("seat");
  now += 100;
  expect(read("seat", true)).toBe("seat");
  expect(read(undefined, false)).toBeUndefined();
});

test("helm continuity rides a short reading gap for the same seat only", () => {
  let now = 0;
  const read = createHelmContinuity(() => now);
  expect(read("seat", false)).toBeUndefined();
  expect(read("seat", true)).toBe("seat");
  expect(read("seat", false)).toBe("seat");
  now = HELM_GRACE_MS - 1;
  expect(read("seat", false)).toBe("seat");
  now = HELM_GRACE_MS;
  expect(read("seat", false)).toBeUndefined();
  expect(read("seat", false)).toBeUndefined();
  expect(read("seat", true)).toBe("seat");
  expect(read("other", false)).toBeUndefined();
  expect(read("seat", false)).toBeUndefined();
  expect(read("seat", true)).toBe("seat");
  expect(read(undefined, true)).toBeUndefined();
});
test("keys held while engaging are ignored until pressed again", () => {
  const keys = new Set(["forward", "sprint"]);
  const handover = createKeyHandover(keys);
  handover.sync("guided");
  expect([...keys]).toEqual(["sprint"]);
  handover.press("forward", true);
  expect(keys.has("forward")).toBe(false);
  handover.sync("guided");
  handover.press("forward", false);
  handover.sync("guided");
  expect(keys.has("forward")).toBe(true);
  handover.sync("");
  handover.press("left", true);
  expect(keys.has("left")).toBe(true);
  // Cruise starts in the middle of a turn: the turn goes on, held thrust and brakes do not count.
  handover.press("back", false);
  handover.sync("cruise");
  expect([...keys]).toEqual(["sprint", "left"]);
});
test("the burner sends edges and releases when the helm is lost", () => {
  const burner = createAfterburnerControl(),
    socket = {},
    sent: boolean[] = [];
  const send = async (v: boolean) => void sent.push(v);
  burner.offer(socket, true, undefined, send);
  burner.offer(socket, true, "seat", send);
  burner.offer(socket, true, "seat", send);
  burner.offer(socket, true, undefined, send);
  burner.offer(socket, true, "seat", send);
  burner.offer({}, false, "seat", send);
  expect(sent).toEqual([true, false, true]);
});
test("the background ticker runs only while needed", () => {
  const step = vi.fn(),
    worker = { onmessage: null as null | (() => void), terminate: vi.fn() };
  const ticker = createFlightTicker(step, () => worker as never);
  ticker.sync(false);
  expect(ticker.running).toBe(false);
  ticker.sync(true);
  worker.onmessage!();
  expect(step).toHaveBeenCalledOnce();
  ticker.sync(false);
  expect(worker.terminate).toHaveBeenCalledOnce();
  const broken = createFlightTicker(step, () => {
    throw Error("blocked");
  });
  broken.sync(true);
  expect(broken.running).toBe(false);
});

test("held walk keys survive an input re-run when only the deck view settles", () => {
  const walking = {
    render: 1,
    inEva: false,
    seated: false,
    interior: false,
    ready: true,
    connected: true,
  };
  // Scene restoration flips the deck view just after login while W is held.
  expect(
    retainsHeldInput(walking, { ...walking, render: 2, interior: true }),
  ).toBe(true);
  const deck = { ...walking, interior: true };
  expect(retainsHeldInput(deck, { ...walking, render: 2 })).toBe(false);
  expect(retainsHeldInput(deck, { ...deck, render: 2, inEva: true })).toBe(
    false,
  );
  expect(
    retainsHeldInput({ ...walking, ready: false }, { ...deck, render: 2 }),
  ).toBe(false);
  // Unmount releases the movement lease and drops keys.
  expect(retainsHeldInput(walking, walking)).toBe(false);
  // Sitting down, losing readiness or the actor's connection releases keys.
  expect(
    retainsHeldInput(walking, { ...walking, render: 2, seated: true }),
  ).toBe(false);
  expect(
    retainsHeldInput(walking, { ...walking, render: 2, ready: false }),
  ).toBe(false);
  expect(
    retainsHeldInput(walking, { ...walking, render: 2, connected: false }),
  ).toBe(false);
  const seated = { ...walking, seated: true };
  expect(
    retainsHeldInput(seated, { ...seated, render: 2, interior: true }),
  ).toBe(false);
  expect(retainsHeldInput(seated, { ...seated, render: 2 })).toBe(true);
});

test("afterburner control resets latched state across disconnect and reconnect on the same connection", () => {
  const burner = createAfterburnerControl();
  const c = {};
  const send = vi.fn(async (_enabled: boolean) => {});
  burner.offer(c, true, "pilot:1", send);
  expect(send).toHaveBeenCalledExactlyOnceWith(true);

  // Disconnect resets local edge state.
  burner.reset();

  // On recovery with the SAME connection object and unpressed key, no spurious off-edge fires.
  burner.offer(c, false, "pilot:1", send);
  expect(send).toHaveBeenCalledTimes(1);

  // Pressing afterburner again after recovery sends a fresh enable edge.
  burner.offer(c, true, "pilot:1", send);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenLastCalledWith(true);
});
