import { expect, test } from "vitest";
import {
  assignmentPresentation,
  awaitingDeckPresentation,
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
test("the view switch only gives a hint on foot in a station", () => {
  const ship = { canDeck: true, blocked: false, onStation: false };
  expect(viewSwitch(ship)).toBe("switch");
  expect(viewSwitch({ ...ship, onStation: true })).toBe("hint");
  for (const onStation of [false, true]) {
    expect(viewSwitch({ ...ship, onStation, blocked: true })).toBeUndefined();
    expect(viewSwitch({ ...ship, onStation, canDeck: false })).toBeUndefined();
  }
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
