import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "../kit/test-fixture";
import type { GameUIActions, GameUIState } from "../index";
import * as phone from "./index";
import { accessPrompt, warnings } from "./access";
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it.each([
  [390, 844],
  [844, 390],
  [640, 900],
])(
  "replaces lock choices with the current pulse and closes on grant loss at %i × %i",
  (w, h) => {
    const f = kitFixture(w, h);
    f.ui.phone = phone;
    const operateLock = vi.fn();
    const m = { operateLock } as unknown as GameUIActions;
    const s = {
      hasActor: true,
      connected: true,
      status: "ready",
      lockPanel: {
        target: "lock",
        grade: 2,
        label: "Computer",
        status: "Locked",
        actions: ["Bypass", "Sign in"],
      },
    } as unknown as GameUIState;
    f.ui.draw = () => {
      if (phone.accessOpen(f.ui, s)) phone.accessPage(f.ui, s, m);
    };
    f.paint();
    f.click("lock-lock-Bypass");
    expect(operateLock).toHaveBeenCalledWith("lock", "Bypass");
    s.lockPanel = {
      ...s.lockPanel!,
      status: "NOW · 1 / 3",
      actions: ["Pulse", "Stop"],
    };
    f.paint();
    expect(f.has("lock-lock-Bypass")).toBe(false);
    expect(f.find("lock-lock-Pulse").rect.h).toBeGreaterThanOrEqual(48);
    f.click("lock-lock-Pulse");
    expect(operateLock).toHaveBeenLastCalledWith("lock", "Pulse");
    f.click("access-close");
    expect(operateLock).toHaveBeenLastCalledWith("lock", "Dismiss");
    s.lockPanel = undefined;
    f.paint();
    expect(f.has("lock-lock-Pulse")).toBe(false);
  },
);
it("lets a walker leave the hangar page and reads the actual hazard countdown", () => {
  const f = kitFixture(844, 390);
  f.ui.phone = phone;
  const s = {
    hasActor: true,
    connected: true,
    status: "ready",
    stationHangar: {
      hangars: [],
      own: {
        shipId: "one",
        waiting: [{ name: "Crew", id: "two" }],
        guests: [],
      },
    },
  } as unknown as GameUIState;
  const m = { letIntoHangar: vi.fn() } as unknown as GameUIActions;
  f.ui.draw = () =>
    phone.accessOpen(f.ui, s)
      ? phone.accessPage(f.ui, s, m)
      : accessPrompt(f.ui, s);
  f.paint();
  f.click("phone-access");
  f.click("hangar-in-two");
  expect(m.letIntoHangar).toHaveBeenCalledWith("one", "two", true);
  f.click("access-close");
  expect(f.has("hangar-in-two")).toBe(false);
  const words: string[] = [];
  f.ui.ctx.fillText = (v) => {
    words.push(v);
  };
  s.stationNotice = {
    kind: "hazard",
    title: "Radiation",
    stage: "bare",
    startsAtMs: performance.now() + 5000,
  };
  f.ui.draw = () => warnings(f.ui, s, m, { x: 100, y: 70, w: 480, h: 90 });
  f.paint();
  expect(words.join(" ")).toMatch(/5 s/);
});

it("keeps the core draft through review and only submits on the final tap", () => {
  const f = kitFixture(844, 390);
  f.ui.phone = phone;
  const submit = vi.fn(),
    steps = phone.coreSteps(f.ui);
  let name = "";
  f.ui.draw = () =>
    steps({
      map: vi.fn(),
      place: "Near the ship",
      name,
      badName: name ? undefined : "Enter a name",
      change: (v) => {
        name = v;
      },
      pending: false,
      back: vi.fn(),
      submit,
    });
  f.paint();
  f.click("core-review");
  f.click("own-station-deploy");
  expect(submit).not.toHaveBeenCalled();
  f.click("own-station-name");
  f.clipboard("paste", "Port");
  Object.assign(f.ui.canvas, { clientWidth: 390, clientHeight: 844 });
  f.paint();
  expect(f.find("own-station-name").edit?.value).toBe("Port");
  f.click("own-station-deploy");
  expect(submit).toHaveBeenCalledOnce();
});
