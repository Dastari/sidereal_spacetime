import { afterEach, expect, it, vi } from "vitest";
import { calloutHeight, drawCallout } from "./kit/display/card";
import { drawFactList, factListHeight } from "./kit/data/facts";
import { kitFixture } from "./kit/test-fixture";
import { createServiceWindow, type ServiceRow } from "./service-window";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function show(rows: ServiceRow[], width = 960) {
  const f = kitFixture(width, 900);
  const text = vi.spyOn(f.ui, "text");
  const view = createServiceWindow(() => ({ title: "Suit", rows }), vi.fn());
  f.ui.draw = () => {
    text.mockClear();
    view.draw(f.ui);
  };
  f.paint();
  return { ...f, words: () => text.mock.calls.map(([value]) => value) };
}
const button = (id: string, text: string, more = {}): ServiceRow => ({
  kind: "button",
  id,
  text,
  run: vi.fn(),
  ...more,
});

it("keeps the declared height of text blocks equal to what they draw", () => {
  const { ui } = kitFixture();
  for (const width of [140, 280, 460]) {
    const callout = {
      title: "Seal leaking at the left glove joint of the suit",
      detail: "word ".repeat(30),
      action: { label: "Show", run() {} },
    };
    expect(calloutHeight(ui, width, callout)).toBe(
      drawCallout(ui, "c", { x: 0, y: 0, w: width, h: 0 }, callout),
    );
    const facts = [
      { label: "Mass", value: "41.0 t" },
      { label: "Assigned control station", value: "word ".repeat(12) },
    ];
    expect(factListHeight(ui, width, facts)).toBe(
      drawFactList(ui, { x: 0, y: 0, w: width, h: 0 }, facts),
    );
  }
});

it("puts neighbouring buttons on one line only where their labels fit", () => {
  const pair = [
    button("cancel", "Cancel", { beside: true }),
    button("open", "Open vent", { beside: true }),
  ];
  const f = show([...pair, button("other", "Other")]);
  const [a, b, c] = ["cancel", "open", "other"].map((id) => f.find(id).rect);
  expect(a.y).toBe(b.y);
  expect(a.x + a.w).toBeLessThan(b.x);
  expect(c.y).toBeGreaterThan(a.y + a.h);
  expect(c.w).toBeCloseTo(a.w + b.w + 8);
  const long = show([
    button("cancel", "Cancel the request to dock", { beside: true }),
    button("open", "Withdraw every request on this ship", { beside: true }),
  ]);
  expect(long.find("open").rect.y).toBeGreaterThan(long.find("cancel").rect.y);
  expect(long.find("open").rect.w).toBe(long.find("cancel").rect.w);
});

it("stacks every kind of state row without overlap and drives its controls", () => {
  const change = vi.fn(),
    onPress = vi.fn();
  const f = show([
    { kind: "callout", id: "state", tone: "danger", title: "No protection" },
    { kind: "heading", text: "Reserves", trailing: "2 of 3" },
    {
      kind: "meters",
      meters: [{ id: "o2", label: "Oxygen", value: 40, max: 100 }],
    },
    { kind: "facts", facts: [{ label: "Seal", value: "Closed" }] },
    { kind: "switch", id: "boots", label: "Mag boots", on: false, change },
    { kind: "entry", id: "bridge", title: "Bridge", meta: "98 kPa", onPress },
    button("fill", "Refill"),
  ]);
  expect(f.words()).toEqual(
    expect.arrayContaining(["No protection", "Oxygen", "Closed", "98 kPa"]),
  );
  const [boots, bridge, fill] = ["boots", "bridge", "fill"].map(
    (id) => f.find(id).rect,
  );
  expect(boots.y + boots.h).toBeLessThanOrEqual(bridge.y);
  expect(bridge.y + bridge.h).toBeLessThanOrEqual(fill.y);
  f.click("boots");
  expect(change).toHaveBeenCalledExactlyOnceWith(true);
  f.click("bridge");
  expect(onPress).toHaveBeenCalledOnce();
});

it("names an empty and a loading window", () => {
  expect(show([{ kind: "empty", title: "No ships nearby" }]).words()).toContain(
    "No ships nearby",
  );
  expect(show([{ kind: "loading", text: "Reading suit…" }]).words()).toContain(
    "Reading suit…",
  );
});
