import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import {
  drawStationLiftPanel,
  drawStationStaffButton,
  stationLiftPanelHeight,
  stationLiftStatus,
  stationWayNotice,
  type StationLiftPanelState,
} from "./station-lift";
import { drawStationWayNotice } from "./way-notice";

let kit: ReturnType<typeof kitFixture>;
beforeEach(() => (kit = kitFixture()));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const state: StationLiftPanelState = {
  liftId: "west",
  stops: [
    { deck: 1, name: "West lobby" },
    { deck: 2, name: "The Atrium" },
    { deck: 3, name: "Ring walk" },
  ],
  at: 3,
  phase: "open",
  to: 3,
  called: [],
};
const area = { x: 20, y: 20, w: 240, h: 0 };

it("asks for the pressed deck, top deck first, and not for the deck it stands at", () => {
  const choose = vi.fn();
  kit.ui.draw = () => {
    drawStationLiftPanel(kit.ui, area, state, choose);
  };
  kit.paint();
  const y = (deck: number) => kit.find(`station-lift-west-${deck}`).rect.y;
  expect(y(3)).toBeLessThan(y(2));
  expect(y(2)).toBeLessThan(y(1));
  const last = kit.find("station-lift-west-1").rect;
  expect(last.y + last.h).toBeLessThanOrEqual(
    area.y + stationLiftPanelHeight(3),
  );
  kit.click("station-lift-west-3");
  expect(choose).not.toHaveBeenCalled();
  kit.click("station-lift-west-1");
  expect(choose.mock.calls).toEqual([[1]]);
});

it("lets a rider choose the deck they left while the cabin moves", () => {
  const choose = vi.fn();
  kit.ui.draw = () => {
    drawStationLiftPanel(
      kit.ui,
      area,
      { ...state, phase: "moving", to: 1 },
      choose,
    );
  };
  kit.paint();
  kit.click("station-lift-west-3");
  expect(choose.mock.calls).toEqual([[3]]);
});

it("lets staff lock a door and close a gate, and undo it", () => {
  const set = vi.fn();
  let control = { kind: "door" as "door" | "gate", id: "d", shut: false };
  kit.ui.draw = () =>
    drawStationStaffButton(
      kit.ui,
      { x: 20, y: 20, w: 170, h: 40 },
      control,
      set,
    );
  const label = () => {
    kit.paint();
    return kit.find(`station-staff-${control.kind}-d`).a11y?.label;
  };
  expect(label()).toBe("Lock door");
  kit.click("station-staff-door-d");
  expect(set).toHaveBeenLastCalledWith(control, true);
  control = { ...control, shut: true };
  expect(label()).toBe("Unlock door");
  kit.click("station-staff-door-d");
  expect(set).toHaveBeenLastCalledWith(control, false);
  control = { kind: "gate", id: "d", shut: false };
  expect(label()).toBe("Close gate");
  control = { ...control, shut: true };
  expect(label()).toBe("Open gate");
});

it("says what the lift is doing", () => {
  expect(stationLiftStatus(state)).toBe("Deck 3");
  expect(stationLiftStatus({ ...state, phase: "closing" })).toBe(
    "Doors closing",
  );
  expect(stationLiftStatus({ ...state, phase: "moving", to: 1 })).toBe(
    "Down · Deck 1",
  );
  expect(stationLiftStatus({ ...state, full: true })).toBe("Too many people");
});

it("says all of it in one row, and on more lines only where that is too narrow", () => {
  const kit = kitFixture(800, 300),
    text = vi.spyOn(kit.ui, "text"),
    notice = {
      ...({ kind: "struck", gate: false, step: 3 } as const),
      untilMs: Infinity,
    };
  const draw = (w: number) => {
    text.mockClear();
    let h = 0;
    kit.ui.draw = () =>
      void (h = drawStationWayNotice(kit.ui, { x: 0, y: 0, w }, notice));
    kit.paint();
    const words = text.mock.calls.map(([word]) => word).join(" ");
    expect(words).toContain("treats you as an attacker");
    expect(words).not.toContain("…");
    return h;
  };
  const narrow = draw(300);
  expect(narrow).toBeGreaterThan(draw(700));
});

it("tells a refused person why, also for a reason it does not know", () => {
  expect(stationWayNotice({ kind: "staff-only" }).title).toBe("Staff only");
  expect(
    stationWayNotice({ kind: "gate", reasons: ["weapon-drawn", "no-permit"] })
      .text,
  ).toBe("Put your weapon away · You need a permit");
  expect(
    stationWayNotice({ kind: "gate", reasons: ["constructor"] }).text,
  ).toBe("Not allowed");
});

it("says what the Common Watch wants before it shoots", () => {
  expect(stationWayNotice({ kind: "watch", stage: "wary" }).text).toBe(
    "Put your weapon away. We are watching you",
  );
  expect(stationWayNotice({ kind: "watch", stage: "warned" })).toEqual({
    title: "Common Watch",
    text: "Stop. Attack again and we return fire",
  });
  expect(stationWayNotice({ kind: "watch", stage: "answered" }).text).toBe(
    "Hold your fire and we hold ours",
  );
});

it("shows a lift without power as dark, and says what to do instead", () => {
  const choose = vi.fn();
  kit.ui.draw = () => {
    drawStationLiftPanel(kit.ui, area, { ...state, dead: true }, choose);
  };
  kit.paint();
  kit.click("station-lift-west-1");
  expect(choose).not.toHaveBeenCalled();
  expect(stationLiftStatus({ ...state, dead: true })).toBe("No power");
  expect(stationWayNotice({ kind: "no-power", way: "lift" }).text).toBe(
    "Use the stairs",
  );
  expect(stationWayNotice({ kind: "no-power", way: "airlock" }).text).toContain(
    "other door",
  );
  expect(stationWayNotice({ kind: "no-power", way: "door" }).text).toContain(
    "crank",
  );
});

it("reads one friendly word, a plea and a last warning before it is an attacker", () => {
  const say = (step: number, gate = false) =>
    stationWayNotice({ kind: "struck", gate, step, untilMs: 9 });
  expect(say(1).title).toBe("Careful, you hit the station");
  expect(say(2, true).title).toBe("Stop firing at the gate");
  expect(say(3)).toEqual({
    title: "Last warning",
    text: "Hit the station again and it treats you as an attacker",
  });
  expect(
    stationWayNotice({
      ...{ kind: "struck", gate: false, step: 3, untilMs: 9 },
      ship: "supply ship",
    }).text,
  ).toBe("Hit the supply ship again and its station treats you as an attacker");
});
it("a ship that goes on after that reads when its guns wake, then for how long", () => {
  const notice = {
    kind: "attacker",
    station: "Keystone",
    armed: true,
    hostileAtMs: 5000,
    untilMs: 120_000,
  } as const;
  expect(stationWayNotice(notice, 0)).toEqual({
    title: "Keystone warns you",
    text: "Hold your fire · Its guns wake in 5 s",
  });
  expect(stationWayNotice(notice, 4999).text).toContain("in 1 s");
  expect(stationWayNotice(notice, 5000)).toEqual({
    title: "Keystone: you are an attacker",
    text: "Its guns may shoot · 1:55",
  });
  expect(stationWayNotice(notice, 200_000).text).toContain("0:00");
  // With its guns switched off a station only marks the pilot.
  for (const now of [0, 5000])
    expect(stationWayNotice({ ...notice, armed: false }, now)).toEqual({
      title: "Keystone: you are an attacker",
      text: now ? "The mark ends in 1:55" : "The mark ends in 2:00",
    });
});
