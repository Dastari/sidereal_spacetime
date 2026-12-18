import { expect, test, vi } from "vitest";
import { drawShipActions, shipHudContext, type ShipHudState } from "./ship-hud";
import type { CanvasUI } from "./toolkit";
test("ship HUD follows view context while EVA retains character controls", () => {
  expect(shipHudContext(true, undefined, true)).toBe(false);
  expect(shipHudContext(false, undefined, true)).toBe(true);
  expect(shipHudContext(false, {}, true)).toBe(false);
  expect(shipHudContext(false, undefined, false)).toBe(false);
});
const ship: ShipHudState = {
  flight: "Core powered",
  cruiseAvailable: true,
  cruiseActive: false,
};
function paint(
  state: ShipHudState,
  actions: Parameters<typeof drawShipActions>[3],
  w = 710,
) {
  const ctx = new Proxy(
    { createLinearGradient: () => ({ addColorStop: vi.fn() }) },
    { get: (target, key) => Reflect.get(target, key) ?? vi.fn() },
  );
  const text = vi.fn();
  const ui = {
    ctx,
    hits: [],
    panel: vi.fn(),
    text,
    focus: "",
    keyboard: true,
  } as unknown as CanvasUI;
  drawShipActions(ui, { x: 0, y: 0, w, h: 87 }, state, actions);
  return {
    ui,
    text,
    hit: (name: string) => ui.hits.find((h) => h.id === "ship-" + name)!,
  };
}
test("ship actions without a helm only offer navigation and installed services", () => {
  const navigation = vi.fn(),
    systems = vi.fn(),
    cruise = vi.fn();
  const { ui } = paint(
    { ...ship, cruiseAvailable: false },
    { cruise, navigation, systems },
  );
  expect(ui.hits.filter((h) => !h.disabled).map((h) => h.id)).toEqual([
    "ship-navigation",
    "ship-systems",
  ]);
  for (const h of ui.hits) h.action?.();
  expect(navigation).toHaveBeenCalledOnce();
  expect(systems).toHaveBeenCalledOnce();
  expect(cruise).not.toHaveBeenCalled();
});
test("deliberate keyboard cruise activation returns focus to gameplay before sending intent", () => {
  let pausedWhenSent: boolean | undefined;
  const { ui, hit } = paint(ship, {
    navigation: vi.fn(),
    cruise: () => {
      pausedWhenSent = ui.keyboard;
    },
  });
  ui.focus = "ship-cruise";
  hit("cruise").action?.();
  expect(pausedWhenSent).toBe(false);
  expect(ui.focus).toBe("");
});
test.each(["modal", "editor"])(
  "cruise cannot dismiss a blocking %s",
  (blocker) => {
    const cruise = vi.fn();
    const { ui, hit } = paint(ship, { navigation: vi.fn(), cruise });
    ui.focus = "edit-field";
    if (blocker === "modal") ui.modal = true;
    else
      ui.hits.push({ id: "edit-field", edit: {} } as CanvasUI["hits"][number]);
    hit("cruise").action?.();
    expect(cruise).not.toHaveBeenCalled();
    expect(ui.keyboard).toBe(true);
    expect(ui.focus).toBe("edit-field");
  },
);
test("compact helm displays confirmed return-fire status and toggles without stealing focus", () => {
  const defense = vi.fn();
  const { ui, hit, text } = paint(
    {
      ...ship,
      defense: {
        enabled: true,
        status: "Tracking",
        shotsLeft: 34,
        lastDamage: 42,
      },
    },
    { navigation: vi.fn(), defense },
    370,
  );
  expect(text.mock.calls.map(([label]) => label)).toContain(
    "Tracking · 34 shots · 42 damage",
  );
  hit("defense").action?.();
  expect(defense).toHaveBeenCalledOnce();
  expect(ui.keyboard).toBe(false);
});
test("only installed banks can be selected, and cruise inhibition stays visible", () => {
  const selectShipWeapon = vi.fn();
  const { text, hit } = paint(
    {
      ...ship,
      cruiseActive: true,
      weapons: {
        selected: "guns",
        guns: { count: 2, blocked: "Cruise" },
        missiles: { count: 0 },
      },
    },
    { navigation: vi.fn(), selectShipWeapon },
  );
  expect(text.mock.calls.map(([label]) => label)).toContain("Guns · Cruise");
  expect(hit("guns").label).toContain("1 · Guns · active");
  expect(hit("missiles").disabled).toBe(true);
  expect(hit("missiles").label).toContain("Not installed");
  hit("missiles").action?.();
  hit("guns").action?.();
  expect(selectShipWeapon).toHaveBeenCalledExactlyOnceWith("guns");
});
test.each([296, 370, 500, 515, 560, 710])(
  "all eight helm slots fit and remain distinct at %d px",
  (w) => {
    const { ui, text } = paint(
      {
        ...ship,
        weapons: {
          selected: "missiles",
          guns: { count: 1 },
          missiles: { count: 2, shotsLeft: 5 },
        },
      },
      { navigation: vi.fn(), selectShipWeapon: vi.fn() },
      w,
    );
    expect(text.mock.calls.map(([label]) => label)).toContain(
      "Missiles · 5 shots",
    );
    expect(ui.hits).toHaveLength(8);
    let end = 0;
    for (const { rect } of ui.hits) {
      expect(rect.x).toBeGreaterThan(end);
      expect(rect.w).toBeGreaterThan(30);
      expect(rect.y + rect.h).toBeLessThanOrEqual(87);
      end = rect.x + rect.w;
    }
    expect(end).toBeLessThanOrEqual(w);
  },
);
test.each(["Tracking", "In arc", "Out of arc"] as const)(
  "selected bank shows %s in compact and wide layouts",
  (aim) => {
    const weapons = {
      selected: "missiles" as const,
      guns: { count: 1 },
      missiles: { count: 2 },
    };
    const actions = { navigation: vi.fn(), aim, selectShipWeapon: vi.fn() };
    for (const w of [296, 370, 710]) {
      const { text } = paint({ ...ship, weapons }, actions, w);
      const labels = text.mock.calls.map(([label]) => label);
      expect(labels).toContain(
        w === 296
          ? aim
          : w === 370
            ? "Missiles · " + aim
            : "Missiles ×2 · " + aim,
      );
      expect(labels).toContain(
        w < 515 ? "Aim · LMB / Space fire" : "Cursor aim · LMB / Space fire",
      );
    }
    const { text } = paint(
      {
        ...ship,
        weapons: { ...weapons, missiles: { count: 1, blocked: "Destroyed" } },
      },
      actions,
    );
    expect(text.mock.calls.map(([label]) => label)).toContain(
      "Missiles · Destroyed",
    );
  },
);
test.each([296, 370, 710])(
  "Factions fits beside all six fire groups at %d pixels",
  (w) => {
    const factions = vi.fn();
    const fire = {
      number: 1,
      active: { count: 1 },
      groups: Array.from({ length: 6 }, (_, i) => ({
        number: i + 1,
        guns: 1,
        missiles: 0,
      })),
    };
    const { ui, hit } = paint(
      { ...ship, fire },
      { navigation: vi.fn(), factions },
      w,
    );
    expect(ui.hits).toHaveLength(13);
    expect(hit("factions").label).toBe("F · Factions");
    const { rect } = hit("factions");
    expect(rect.x + rect.w).toBeLessThanOrEqual(w);
    hit("factions").action?.();
    expect(factions).toHaveBeenCalledOnce();
  },
);
