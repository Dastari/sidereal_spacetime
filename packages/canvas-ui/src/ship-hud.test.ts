import { expect, test } from "vitest";
import { drawShipActions, shipHudContext } from "./ship-hud";
import type { CanvasUI } from "./toolkit";
test("ship HUD follows view context while EVA retains character controls", () => {
  expect(shipHudContext(true, undefined, true)).toBe(false);
  expect(shipHudContext(false, undefined, true)).toBe(true);
  expect(shipHudContext(false, {}, true)).toBe(false);
  expect(shipHudContext(false, undefined, false)).toBe(false);
});
test("ship actions remain disabled without helm and do not imply unavailable modules work", () => {
  const buttons: { id: string; action: () => void; disabled: boolean }[] = [];
  const ui = {
    panel() {},
    text() {},
    button(
      id: string,
      _label: string,
      _rect: unknown,
      action: () => void,
      options: { disabled: boolean },
    ) {
      buttons.push({ id, action, disabled: options.disabled });
    },
  } as unknown as CanvasUI;
  const invoked: string[] = [];
  drawShipActions(
    ui,
    { x: 0, y: 0, w: 710, h: 87 },
    { flight: "Unavailable", cruiseAvailable: false, cruiseActive: false },
    {
      cruise: () => invoked.push("cruise"),
      systems: () => invoked.push("systems"),
      navigation: () => invoked.push("navigation"),
    },
  );
  expect(buttons.filter((b) => !b.disabled).map((b) => b.id)).toEqual([
    "ship-systems",
    "ship-navigation",
  ]);
  for (const button of buttons.filter((b) => !b.disabled)) button.action();
  expect(invoked).toEqual(["systems", "navigation"]);
});
test("deliberate keyboard cruise activation returns focus to gameplay before sending intent", () => {
  let activate: (() => void) | undefined;
  let pausedWhenSent: boolean | undefined;
  const ui = {
    keyboard: true,
    focus: "ship-cruise",
    hits: [],
    panel() {},
    text() {},
    button(id: string, _label: string, _rect: unknown, action: () => void) {
      if (id === "ship-cruise") activate = action;
    },
  } as unknown as CanvasUI;
  drawShipActions(
    ui,
    { x: 0, y: 0, w: 710, h: 87 },
    { flight: "Core powered", cruiseAvailable: true, cruiseActive: false },
    {
      cruise: () => {
        pausedWhenSent = ui.keyboard;
      },
      navigation() {},
    },
  );
  activate!();
  expect(pausedWhenSent).toBe(false);
  expect(ui.focus).toBe("");
});
test.each(["modal", "editor"])(
  "cruise cannot dismiss a blocking %s",
  (blocker) => {
    let activate: (() => void) | undefined;
    let sent = false;
    const ui = {
      keyboard: true,
      focus: "edit-field",
      modal: blocker === "modal",
      hits: blocker === "editor" ? [{ id: "edit-field", edit: {} }] : [],
      panel() {},
      text() {},
      button(id: string, _label: string, _rect: unknown, action: () => void) {
        if (id === "ship-cruise") activate = action;
      },
    } as unknown as CanvasUI;
    drawShipActions(
      ui,
      { x: 0, y: 0, w: 710, h: 87 },
      { flight: "Core powered", cruiseAvailable: true, cruiseActive: false },
      {
        cruise: () => {
          sent = true;
        },
        navigation() {},
      },
    );
    activate!();
    expect(sent).toBe(false);
    expect(ui.keyboard).toBe(true);
    expect(ui.focus).toBe("edit-field");
  },
);
test("compact helm displays confirmed return-fire status and toggles without stealing focus", () => {
  let text = "",
    toggle: (() => void) | undefined,
    clicks = 0;
  const ui = {
    panel() {},
    keyboard: true,
    focus: "ship-defense",
    hits: [],
    text(label: string) {
      text = label;
    },
    button(id: string, _label: string, _r: unknown, action: () => void) {
      if (id === "ship-defense") toggle = action;
    },
  } as unknown as CanvasUI;
  drawShipActions(
    ui,
    { x: 0, y: 0, w: 370, h: 87 },
    {
      flight: "Powered",
      cruiseAvailable: true,
      cruiseActive: false,
      defense: {
        enabled: true,
        status: "Tracking",
        shotsLeft: 34,
        lastDamage: 42,
      },
    },
    { navigation: () => {}, defense: () => clicks++ },
  );
  expect(text).toContain("Tracking · 34 shots · 42 damage");
  toggle!();
  expect(clicks).toBe(1);
  expect(ui.keyboard).toBe(false);
});
