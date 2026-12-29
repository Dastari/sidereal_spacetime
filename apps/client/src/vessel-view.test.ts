import { expect, test, vi } from "vitest";
import {
  allowsOutsideView,
  assignmentPresentation,
  awaitingDeckPresentation,
  closesOutsideView,
  dockedCrossing,
  scheduleDeckLoading,
  createDeckViewRestoration,
  viewSwitch,
} from "./vessel-view";
test("requests deck before graphics install, so the first ready frame has its final view", () => {
  const restore = createDeckViewRestoration();
  expect(restore(undefined)).toBe(false);
  expect(restore("entry")).toBe(true);
  expect(restore("new-entry")).toBeUndefined();
  expect(restore("new-entry")).toBeUndefined();
});
test("holds actor framing when EVA clears before admission/install, and releases only for ready deck or no ship", () => {
  const before = {
    connected: true,
    shipId: "ship",
    hasEva: true,
    interiorReady: false,
  };
  expect(awaitingDeckPresentation(before)).toBe(false);
  const projectionGap = { ...before, hasEva: false };
  expect(awaitingDeckPresentation(projectionGap)).toBe(true);
  expect(
    awaitingDeckPresentation({ ...projectionGap, interiorReady: true }),
  ).toBe(false);
  expect(awaitingDeckPresentation({ ...projectionGap, connected: false })).toBe(
    false,
  );
  expect(awaitingDeckPresentation({ ...projectionGap, shipId: "" })).toBe(
    false,
  );
});
test("preserves flight preference across an aboard document rebuild but restores on re-entry", () => {
  const restore = createDeckViewRestoration();
  expect(restore("visit")).toBe(true);
  expect(restore("edit")).toBeUndefined();
  expect(restore("edit")).toBeUndefined();
  expect(restore(undefined)).toBe(false);
  expect(restore("return")).toBe(true);
  expect(restore("return")).toBeUndefined();
});
test("stepping onto a station puts back the deck view; the way back to the ship keeps it", () => {
  const restore = createDeckViewRestoration();
  expect(restore("ship")).toBe(true);
  // The pilot looks outside, gets up and walks over: no gap between the two.
  expect(restore("station", "keystone")).toBe(true);
  expect(restore("station, more of it", "keystone")).toBeUndefined();
  expect(restore("ship")).toBeUndefined();
  expect(restore("station", "keystone")).toBe(true);
  expect(restore("other", "outpost")).toBe(true);
});
test("the view switch works at the helm; elsewhere aboard only a click gets a hint", () => {
  const helm = {
    from: "key",
    canDeck: true,
    blocked: false,
    allowed: true,
  } as const;
  expect(viewSwitch(helm)).toBe("switch");
  expect(viewSwitch({ ...helm, allowed: false })).toBeUndefined();
  expect(viewSwitch({ ...helm, from: "click", allowed: false })).toBe("hint");
  // canDeck is false for a spacewalker, who keeps the one camera they can move in.
  for (const allowed of [false, true]) {
    expect(viewSwitch({ ...helm, allowed, blocked: true })).toBeUndefined();
    expect(viewSwitch({ ...helm, allowed, canDeck: false })).toBeUndefined();
  }
});
test("only the helm shows the outside view today", () => {
  expect(allowsOutsideView({ atHelm: true })).toBe(true);
  // On foot in a ship, in a passenger seat, on a station.
  expect(allowsOutsideView({ atHelm: false })).toBe(false);
});
test("leaving the helm closes the outside view, a spacewalk keeps its camera", () => {
  const flying = { accepted: true, deckView: false, allowed: true };
  expect(closesOutsideView(flying)).toBe(false);
  // Stood up, lost the seat or died; also after boarding a station.
  expect(closesOutsideView({ ...flying, allowed: false })).toBe(true);
  expect(closesOutsideView({ ...flying, allowed: false, deckView: true })).toBe(
    false,
  );
  // Outside the ship, or not connected: no deck to go back to.
  expect(
    closesOutsideView({ ...flying, allowed: false, accepted: false }),
  ).toBe(false);
});
test("revoked pending entry cannot restore a later exterior assembly", () => {
  const restore = createDeckViewRestoration();
  expect(restore("entry")).toBe(true);
  expect(restore(undefined)).toBe(false);
  expect(restore(undefined)).toBe(false);
});

test("bridges late assignment to installed deck once, without reappearing on EVA return", () => {
  const actor = { id: "crew-a", shipId: "" };
  const waiting = assignmentPresentation(undefined, actor, false, false);
  expect(waiting.notice).toBeUndefined();
  const aboard = { ...actor, shipId: "wren" };
  const loading = assignmentPresentation(
    waiting.waitingFor,
    aboard,
    true,
    false,
  );
  expect(loading.notice?.title).toBe("Boarding ship");
  expect(
    assignmentPresentation(loading.waitingFor, aboard, true, true).notice
      ?.title,
  ).toBe("Deck unavailable");
  expect(
    assignmentPresentation(
      loading.waitingFor,
      { ...aboard, id: "crew-b" },
      true,
      false,
    ),
  ).toEqual({});
  expect(
    assignmentPresentation(loading.waitingFor, undefined, false, false),
  ).toEqual({});
  const ready = assignmentPresentation(
    loading.waitingFor,
    aboard,
    false,
    false,
  );
  expect(ready).toEqual({});
  expect(assignmentPresentation(ready.waitingFor, aboard, true, false)).toEqual(
    {},
  );
});

test("a prepared deck opens no loading screen, and an unready deck waits 6 s as a last resort", () => {
  vi.useFakeTimers();
  try {
    const change = vi.fn();
    const claim = {
      shipId: "teal",
      stationId: "keystone",
      phase: "docked" as const,
    };
    for (const [from, to] of [
      ["keystone", "teal"],
      ["teal", "keystone"],
    ] as const) {
      const hatch = dockedCrossing(from, to, [claim]);
      expect(hatch).toBe(true);
      scheduleDeckLoading(to, hatch, undefined, () => true, change);
    }
    expect(dockedCrossing("teal", "guest", [claim])).toBe(false);
    scheduleDeckLoading("guest", false, undefined, () => true, change);
    vi.advanceTimersByTime(10_000);
    expect(change).not.toHaveBeenCalled();
    scheduleDeckLoading("teal", true, undefined, () => false, change);
    vi.advanceTimersByTime(5999);
    expect(change).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(change).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});
test("a slow boarding holds the previous view for 6 s before last-resort cover and holds cover at least 500 ms", () => {
  vi.useFakeTimers();
  try {
    const change = vi.fn();
    const start = () =>
      scheduleDeckLoading("guest", false, undefined, () => false, change);
    const cancel = start();
    vi.advanceTimersByTime(5000);
    cancel?.();
    start();
    vi.advanceTimersByTime(5999);
    expect(change).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(change).toHaveBeenCalledOnce();
    const until = change.mock.calls[0]![0];
    scheduleDeckLoading(undefined, false, until, () => true, change);
    vi.advanceTimersByTime(499);
    expect(change).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1);
    expect(change).toHaveBeenLastCalledWith(undefined);
  } finally {
    vi.useRealTimers();
  }
});
