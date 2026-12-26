import { afterEach, expect, it, vi } from "vitest";
import { createCommsWindow, type CommsContact } from "./comms-window";
import type { DockingPanelState } from "./docking-panel";
import { kitFixture } from "./kit/test-fixture";
import { createObjectDetailsUI } from "./object-details";
import { spaceTargetId } from "./tactical-map";
import type { TargetActions, TargetView } from "./target-window";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const ID = "space:station:k";
const station = {
  placementId: ID,
  target: true,
  name: "Keystone",
  category: "Station",
  stats: [{ label: "Berths", value: "12" }],
  actions: [],
};
const berth: DockingPanelState = {
  station: "Keystone",
  phase: "",
  rangeM: 640,
  free: [{ id: "N1", place: "The Wharf" }],
  berthId: "",
  queue: 0,
  pending: false,
};
function open(view: Partial<TargetView>) {
  const f = kitFixture();
  let distance = "640 m";
  const docking = {
    requestBerth: vi.fn(),
    cancelBerth: vi.fn(),
    leaveBerth: vi.fn(),
    dockByItself: vi.fn(),
    undockByItself: vi.fn(),
    moveCargo: vi.fn(),
    stopCargo: vi.fn(),
    useGate: vi.fn(),
  };
  const target: TargetActions = {
    read: () => ({ id: ID, rows: [], ...view }),
    readings: () => (distance ? [{ label: "Distance", value: distance }] : []),
    choose: vi.fn(),
    select: () => true,
    docking,
  };
  const card = createObjectDetailsUI(
    f.ui,
    { action() {}, close() {} },
    () => target,
  );
  f.ui.draw = () => card.draw(station);
  f.paint();
  const go = (to: string) => (distance = to);
  return { ...f, card, target, docking, go };
}

it("asks for a berth and lets it go in the window of the station", () => {
  const free = open({ docking: berth });
  free.click("dock-ask");
  free.paint();
  free.click("dock-any");
  expect(free.docking.requestBerth).toHaveBeenCalledWith("");
  const kept = open({
    docking: { ...berth, phase: "assigned", berthId: "N1", control: true },
  });
  kept.click("dock-self");
  expect(kept.docking.dockByItself).toHaveBeenCalledWith(true);
  kept.click("dock-cancel");
  expect(kept.docking.cancelBerth).toHaveBeenCalled();
});

it("paints only the numbers while they run, and nothing while they stand", () => {
  const { ui, card, go } = open({}),
    part = vi.spyOn(ui, "invalidatePart").mockImplementation(() => {}),
    whole = vi.spyOn(ui, "invalidate");
  const later = vi.spyOn(performance, "now");
  later.mockReturnValue(10_000);
  card.refreshNumbers();
  expect(part).not.toHaveBeenCalled();
  go("630 m");
  // Not more than five times a second.
  later.mockReturnValue(10_100);
  card.refreshNumbers();
  expect(part).not.toHaveBeenCalled();
  later.mockReturnValue(10_300);
  card.refreshNumbers();
  expect(part).toHaveBeenCalledOnce();
  expect(part.mock.calls[0]![0].h).toBeLessThan(60);
  expect(whole).not.toHaveBeenCalled();
});

it("closes the row of numbers when there are none, as inside of a station", () => {
  const { card, go, paint } = open({}),
    later = vi.spyOn(performance, "now");
  const full = card.bounds()!.h;
  go("");
  later.mockReturnValue(performance.now() + 10_000);
  card.refreshNumbers();
  paint();
  expect(card.bounds()!.h).toBeLessThan(full);
});

it("says why an action is not possible and does not run it", () => {
  const f = open({
    rows: [
      {
        id: "gate-open",
        label: "Open the gate",
        allowed: false,
        why: "Too far",
      },
      { id: "fly", label: "Fly to the gate", allowed: true, key: "E" },
    ],
  });
  f.click("Open the gate");
  f.click("Fly to the gate");
  expect(f.target.choose).toHaveBeenCalledOnce();
  expect(f.target.choose).toHaveBeenCalledWith("fly");
});

it("opens the only place in range at once, and else lists who answers", () => {
  const f = kitFixture(),
    select = vi.fn(() => true);
  const contact = (id: string): CommsContact => ({
    id,
    name: "Place " + id,
    kind: "Station",
    icon: "station",
    range: "2 km",
  });
  let contacts = [contact("a")];
  const comms = createCommsWindow(f.ui, () => ({
    contacts: () => contacts,
    select,
  }));
  f.ui.draw = () => comms.draw();
  comms.toggle();
  expect(select).toHaveBeenCalledWith("a");
  expect(comms.isOpen()).toBe(false);
  contacts = [contact("a"), contact("b")];
  comms.toggle();
  f.paint();
  f.ui.hits.find(({ id }) => id === "comms-b")!.action!();
  expect(select).toHaveBeenLastCalledWith("b");
  expect(comms.isOpen()).toBe(false);
  contacts = [];
  comms.toggle();
  expect(comms.isOpen()).toBe(true);
});

it("names a thing on the map as in the world", () => {
  const nav = {
    stations: [{ id: "g", kind: "gate" }, { id: "k" }],
  } as unknown as Parameters<typeof spaceTargetId>[1];
  const names = ["body:p", "contact:s", "pubstation:g", "pubstation:k"].map(
    (id) => spaceTargetId(id, nav),
  );
  expect(names).toEqual([
    "space:body:p",
    "space:ship:s",
    "space:gate:g",
    "space:station:k",
  ]);
  // An echo has no known place, so nothing says that it is a ship.
  expect(spaceTargetId("contact:echo:7", nav)).toBeUndefined();
});

it("leaves the panel under it free, with its button in view", () => {
  const f = open({ docking: berth }),
    floor = 420;
  f.ui.draw = () => f.card.draw(station, false, [], floor);
  f.paint();
  const window = f.card.bounds()!;
  expect(window.y + window.h).toBeLessThanOrEqual(floor);
  const button = f.ui.hits.find(({ id }) => id === "dock-ask")!.rect;
  expect(button.y + button.h).toBeLessThanOrEqual(window.y + window.h);
});

it("brings the other berths into view when the window is too low for them (#1682)", () => {
  const free = ["L2", "H1", "REFIT"].map((id) => ({ id, place: `At ${id}` })),
    f = open({ docking: { ...berth, phase: "hold", queue: 1, free } });
  f.ui.draw = () => f.card.draw(station, false, [], 430);
  f.paint();
  f.click("dock-other");
  f.paint();
  f.paint();
  const window = f.card.bounds()!,
    { h } = f.ui.hits.find(({ id }) => id === "dock-L2")!.rect;
  expect(window.y + window.h).toBeLessThanOrEqual(430);
  expect(h).toBeGreaterThan(30);
});
