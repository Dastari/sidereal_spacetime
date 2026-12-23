import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import {
  createObjectDetailsUI,
  drawObjectActions,
  objectActionEnabled,
  type ObjectDetailsState,
} from "./object-details";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const state: ObjectDetailsState = {
  placementId: "couch-1",
  name: "Crew couch",
  category: "Seating",
  stats: [{ label: "Collision", value: "Solid" }],
  reachable: true,
  distance: 1.2,
  actions: [{ id: "sit", label: "Sit", enabled: true }],
};
const placement = {
  pending: false,
  wall: false,
  snap: true,
  issue: "",
  error: "",
};
function mount(first: ObjectDetailsState, width = 900, height = 650) {
  const f = kitFixture(width, height);
  const actions = {
    action: vi.fn(),
    close: vi.fn(),
    preview: vi.fn(),
    fireMode: vi.fn(),
    assignGroup: vi.fn(),
  };
  const panel = createObjectDetailsUI(f.ui, actions);
  let now: ObjectDetailsState = first,
    busy = false;
  f.ui.draw = () => panel.draw(now, busy);
  f.paint();
  const spy = vi.spyOn(f.ui, "text");
  return {
    ...f,
    ...actions,
    panel,
    rect: () => f.find("object-details-surface").rect,
    show(next: ObjectDetailsState, wait = false) {
      now = next;
      busy = wait;
      f.paint();
    },
    /** What the last paint wrote. */
    text() {
      spy.mockClear();
      f.paint();
      return spy.mock.calls.map(([t]) => t).join("\n");
    },
    inside(...ids: string[]) {
      const r = f.find("object-details-surface").rect;
      for (const id of ids) {
        const b = f.find(id).rect;
        expect(b.w * b.h, id).toBeGreaterThan(0);
        expect(b.x, id).toBeGreaterThanOrEqual(r.x);
        expect(b.y, id).toBeGreaterThanOrEqual(r.y);
        expect(b.x + b.w, id).toBeLessThanOrEqual(r.x + r.w);
        expect(b.y + b.h, id).toBeLessThanOrEqual(r.y + r.h);
      }
    },
  };
}

it("requires supplied permission, proximity and pending state without inventing actions", () => {
  expect(objectActionEnabled(state, "sit")).toBe(true);
  expect(objectActionEnabled(state, "repair")).toBe(false);
  expect(objectActionEnabled({ ...state, reachable: false }, "sit")).toBe(
    false,
  );
  expect(objectActionEnabled(state, "sit", true)).toBe(false);
  expect(
    objectActionEnabled(
      { ...state, actions: [{ id: "sit", label: "Sit", enabled: false }] },
      "sit",
    ),
  ).toBe(false);
});

it("lists what a scan has not shown yet in one note, without a picture", () => {
  const f = mount({
    ...state,
    distance: undefined,
    actions: [],
    status: "Classified",
    summary: "Large scanner unlocks telemetry.",
    stats: [
      { label: "Hull", value: "91%", meter: 0.91 },
      { label: "Speed", value: "Scan required", unknown: true },
      { label: "Heading", value: "Scan required", unknown: true },
    ],
  });
  const text = f.text();
  expect(f.preview).not.toHaveBeenCalled();
  expect(f.rect().h).toBeLessThan(330);
  expect(text).toContain("Hull");
  expect(text).toContain("Classified");
  expect(text.replaceAll("\n", " ")).toContain("speed, heading");
  expect(text).not.toContain("Scan required");
});

it("tells in a sentence what a thing is, between its kind and its facts", () => {
  const f = mount(state);
  expect(f.text()).not.toContain("Room for two");
  const low = f.rect().h;
  f.show({ ...state, about: "Room for two. Soft enough to fall asleep on." });
  const text = f.text();
  expect(text.indexOf("Seating")).toBeLessThan(text.indexOf("Room for two"));
  expect(text.indexOf("Room for two")).toBeLessThan(text.indexOf("Collision"));
  f.inside("object-action-sit");
  expect(f.rect().h).toBeGreaterThanOrEqual(low);
});
it("fits the window to its content and opens at that size", () => {
  const f = mount(state);
  const h = f.rect().h;
  f.paint();
  expect(f.rect().h).toBe(h);
  expect(f.has("object-details-thumb")).toBe(false);
  f.show({
    ...state,
    placementId: "long",
    stats: Array.from({ length: 5 }, (_, i) => ({
      label: "Attribute " + i,
      value: String(i),
    })),
  });
  expect(f.rect().h).toBeGreaterThan(h);
});

it("keeps selection position, clamps resize and closes without reopening stale state", () => {
  const f = mount(state);
  f.drag("object-details-title", 120, 30);
  f.show({ ...state, placementId: "couch-2" });
  expect(f.rect()).toMatchObject({ x: 128, y: 94 });
  f.show(state);
  f.click("object-action-sit");
  expect(f.action).toHaveBeenCalledWith("sit");
  f.show({ ...state, reachable: false });
  f.click("object-action-sit");
  f.show(state, true);
  f.click("object-action-sit");
  expect(f.action).toHaveBeenCalledTimes(1);
  f.click("object-details-close");
  expect(f.has("object-details-surface")).toBe(false);
  expect(f.panel.isOpen()).toBe(false);
  expect(f.close).toHaveBeenCalledOnce();
});

it.each([
  [390, 420],
  [844, 390],
  [320, 568],
])("scrolls long facts and keeps the actions in view at %i×%i", (w, h) => {
  const f = mount(
    {
      ...state,
      stats: Array.from({ length: 25 }, (_, i) => ({
        label: "Attribute " + i,
        value: String(i),
      })),
    },
    w,
    h,
  );
  f.inside("object-action-sit", "object-details-thumb");
  const r = f.rect();
  expect(r.x + r.w).toBeLessThanOrEqual(w);
  expect(r.y + r.h).toBeLessThanOrEqual(h);
  const thumb = f.find("object-details-thumb").rect.y;
  f.wheel(r.x + 40, r.y + 80, 150);
  expect(f.find("object-details-thumb").rect.y).toBeGreaterThan(thumb);
  expect(f.panel.scroll(50, 0, h - 1)).toBe(false);
  f.click("object-action-sit");
  expect(f.action).toHaveBeenCalledWith("sit");
});

it("puts controls after the facts when a window is too low for both, still reachable", () => {
  const f = mount(
    {
      ...state,
      fireGroup: 1,
      barrelMode: "rotating",
      canChangeMode: true,
      actions: [],
    },
    844,
    260,
  );
  const r = f.rect();
  for (let i = 0; i < 6; i++) f.wheel(r.x + 40, r.y + 80, 200);
  f.inside("fire-mode-salvo");
  f.click("fire-mode-salvo");
  expect(f.fireMode).toHaveBeenCalledWith("couch-1", "salvo");
});

it("shows measured bounds when an object has no picture", () => {
  const f = mount({
    ...state,
    name: "Airlock hatch",
    schematic: { widthM: 1.5, depthM: 0.25, heightM: 2.2 },
  });
  expect(f.text()).toContain("1.50 × 0.25 × 2.20 m");
  expect(f.text()).not.toContain("No picture");
  f.show({ ...state, placementId: "other" });
  expect(f.text()).toContain("No picture");
});

it("shows only the movement controls while an object is held and guards a pending dismissal", () => {
  const f = mount(state);
  f.drag("object-details-title", 90, 10);
  f.show({ ...state, placement });
  expect(f.rect().x).toBe(98);
  expect(f.rect().h).toBeLessThan(260);
  expect(f.text()).not.toContain("Collision");
  f.click("object-action-placement-left");
  expect(f.action).toHaveBeenLastCalledWith("placement-left");
  const stale = f.find("object-action-placement-left").action!;
  f.show({ ...state, placement: { ...placement, pending: true } });
  f.click("object-action-placement-cancel");
  f.panel.close();
  expect(f.panel.isOpen()).toBe(true);
  expect(f.close).not.toHaveBeenCalled();
  expect(f.action).toHaveBeenCalledTimes(1);
  // A stale floor rotation callback cannot rotate a wall-mounted object.
  f.show({ ...state, placement: { ...placement, wall: true } });
  expect(f.has("object-action-placement-left")).toBe(false);
  stale();
  expect(f.action).toHaveBeenCalledTimes(1);
  f.panel.close();
  expect(f.close).toHaveBeenCalledOnce();
});

it("explains a blocked spot, and after a refusal offers only the ways out", () => {
  const f = mount({
    ...state,
    placement: { ...placement, issue: "Another crate is here." },
  });
  expect(f.text()).toContain("Another crate is here.");
  f.inside("object-action-placement-place", "object-action-placement-cancel");
  f.click("object-action-placement-place");
  expect(f.action).not.toHaveBeenCalled();
  f.show({
    ...state,
    placement: { ...placement, error: "SenderError: Move crew clear first." },
  });
  const text = f.text();
  expect(text).toContain("Move crew clear first.");
  expect(text).not.toContain("SenderError");
  expect(f.has("object-action-placement-place")).toBe(false);
  for (const id of ["placement-retry", "placement-reset", "placement-cancel"]) {
    f.inside("object-action-" + id);
    f.click("object-action-" + id);
    expect(f.action).toHaveBeenLastCalledWith(id);
  }
});

it("keeps the group assignment independent from authorized barrel control", () => {
  const gun = {
    ...state,
    placementId: "prefab:mount:guns",
    fireGroup: 1,
    barrelMode: "rotating" as const,
    actions: [],
  };
  const f = mount(gun);
  expect(f.find("fire-mode-salvo").disabled).toBe(true);
  f.click("assign-group-6");
  expect(f.assignGroup).toHaveBeenCalledWith(gun.placementId, 6);
  f.show({ ...gun, canChangeMode: true });
  f.inside("fire-mode-salvo", "assign-group-6");
  const salvo = f.find("fire-mode-salvo").action!;
  salvo();
  expect(f.fireMode).toHaveBeenCalledWith(gun.placementId, "salvo");
  f.show(state);
  salvo();
  expect(f.fireMode).toHaveBeenCalledTimes(1);
});

it("retains disabled object commands in the menu without a click handler or range warning", () => {
  const f = kitFixture();
  const text = vi.spyOn(f.ui, "text");
  const actions = { close: vi.fn(), action: vi.fn(), inspect: vi.fn() };
  const far = { ...state, reachable: false };
  const panel = createObjectDetailsUI(f.ui, actions);
  f.ui.draw = () => {
    panel.draw(far);
    drawObjectActions(f.ui, far, { x: 460, y: 100 }, false, actions);
  };
  f.paint();
  const row = f.find("object-context-sit");
  expect(row).toMatchObject({ label: "Sit", disabled: true });
  expect(row.action).toBeUndefined();
  expect(f.find("object-context-inspect").disabled).toBe(false);
  expect(text.mock.calls.map(([label]) => label).join(" ")).not.toMatch(
    /move closer|out of reach|not in range/i,
  );
});
