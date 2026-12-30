import { afterEach, expect, test, vi } from "vitest";
import {
  capacitorMeter,
  powerMeter,
  shipMeters,
  drawHudStatus,
  drawShipActions,
  incomingAlarm,
  darkReading,
  shipActionRects,
  asksForGuns,
  shipHudContext,
  type ShipHudState,
} from "./ship-hud";
import {
  actionBarRect,
  contextHudRects,
  helmRingRect,
  playerStatusRect,
  sidePanelRect,
} from "./action-bar";
import { drawShipRing } from "./ship-ring";
import { youRect } from "./you";
import { drawHelmStrip } from "./helm-strip";
import * as meters from "./kit/charts/meters";
import { kitFixture } from "./kit/test-fixture";
import type { CanvasUI } from "./toolkit";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
test("ship HUD follows view context while EVA retains character controls", () => {
  expect(shipHudContext(true, undefined, true)).toBe(false);
  expect(shipHudContext(false, undefined, true)).toBe(true);
  expect(shipHudContext(false, {}, true)).toBe(false);
  expect(shipHudContext(false, undefined, false)).toBe(false);
});
test("helm stays compact and keeps the full crew status separate", () => {
  const you = youRect(720),
    ship = playerStatusRect(1280, 720, true),
    bar = helmRingRect(1280, 720);
  // The ship is a second ring, on one line with the player and clear of the keys.
  expect([ship.y, ship.h]).toEqual([you.y, you.h]);
  expect(ship.x).toBeGreaterThanOrEqual(you.x + you.w);
  expect(ship.x + ship.w).toBeLessThanOrEqual(bar.x);
  // Where the keys leave no room it stands over the player.
  expect(playerStatusRect(1040, 720, true).y).toBeLessThan(you.y - you.h);
  // A small screen has the plate, a wide one the ring.
  expect(playerStatusRect(760, 720, false)).toMatchObject({ w: 284, h: 232 });
  expect(playerStatusRect(1280, 720, false)).toEqual(youRect(720));
});
const ship: ShipHudState = {
  flight: "Core powered",
  cruiseAvailable: true,
  cruiseActive: false,
};
test("the ship beside the player says only what matters, and every value under the pointer", () => {
  const { ui } = kitFixture(1280, 720),
    r = playerStatusRect(1280, 720, true),
    text = vi.spyOn(ui, "text"),
    said = (hp: number, more: Partial<ShipHudState> = {}, mode = "Helm") => {
      text.mockClear();
      drawShipRing(
        ui,
        r,
        { name: "Bastion", mode, speed: 12.34, heading: 42, mass: 52_100 },
        {
          ...ship,
          integrity: { hp, maxHp: 1000, damaged: hp < 1000 ? 1 : 0, count: 9 },
          propellant: { remainingL: 50, capacityL: 100 },
          ...more,
        },
      );
      return text.mock.calls.map(([word]) => word);
    };
  const whole = said(1000);
  expect(whole).toEqual(expect.arrayContaining(["12.3", "m/s", "50%"]));
  // The full ring says it.
  expect(whole).not.toContain("100%");
  expect(said(840)).toContain("84%");
  expect(said(1000, { flight: "Core offline" })).toContain("Core offline");
  expect(said(1000, {}, "Coasting")).toContain("Coasting");
  vi.spyOn(ui, "passiveHover").mockReturnValue(true);
  expect(said(1000)).toEqual(
    expect.arrayContaining(["100% · 52.1 t", "50.0 / 100 L"]),
  );
});
function paint(
  state: ShipHudState,
  actions: Parameters<typeof drawShipActions>[3],
  w = 710,
) {
  const { ui } = kitFixture(w + 24, 720);
  ui.keyboard = true;
  const text = vi.spyOn(ui, "text");
  const rects = shipActionRects(w + 24, 720);
  drawHelmStrip(ui, rects.navigation, "Bastion", state, actions);
  drawShipActions(ui, rects.weapons, state, actions);
  return {
    ui,
    rects,
    text,
    hit: (name: string) => ui.hits.find((h) => h.id === "ship-" + name)!,
  };
}
test("leaves room for the ship name and icon above every navigation key", () => {
  for (const [w, h] of [
    [768, 432],
    [1024, 576],
  ]) {
    const { ui } = kitFixture(w, h);
    const { navigation: r } = shipActionRects(w, h);
    drawHelmStrip(ui, r, "Teal", ship, {});
    expect(ui.hits.length).toBe(5);
    for (const { rect } of ui.hits) {
      expect(rect.y).toBeGreaterThan(r.y + 5 + 21);
      expect(rect.y + rect.h).toBeLessThanOrEqual(r.y + r.h);
    }
  }
});
test("ship actions without a helm only offer navigation and calls", () => {
  const navigation = vi.fn(),
    comms = vi.fn(),
    cruise = vi.fn();
  const { ui } = paint(
    { ...ship, cruiseAvailable: false },
    { cruise, navigation, comms },
  );
  expect(ui.hits.filter((h) => !h.disabled).map((h) => h.id)).toEqual([
    "ship-comms",
    "ship-navigation",
  ]);
  for (const h of ui.hits) h.action?.();
  expect(navigation).toHaveBeenCalledOnce();
  expect(comms).toHaveBeenCalledOnce();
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
test("cruise cannot dismiss a blocking modal or editor", () => {
  for (const blocker of ["modal", "editor"] as const) {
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
  }
});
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
  const labels = text.mock.calls.map(([label]) => label);
  expect(labels).toContain("Tracking");
  expect(labels.join(" ")).not.toMatch(/shots|reload|Space|LMB/i);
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
  expect(hit("missiles").label).toContain("not possible now · Not installed");
  hit("missiles").action?.();
  hit("guns").action?.();
  expect(selectShipWeapon).toHaveBeenCalledExactlyOnceWith("guns");
});
const fire = {
  number: 1,
  active: { count: 1 },
  groups: Array.from({ length: 6 }, (_, i) => ({
    number: i + 1,
    guns: i === 0 ? 1 : 0,
    missiles: i === 1 ? 1 : 0,
  })),
};
test("five flight actions and eight weapons controls fit their respective panels across viewport widths", () => {
  for (const width of [320, 370, 500, 515, 560, 710, 1280, 1920]) {
    const { ui, text, rects } = paint(
      { ...ship, fire, cruiseActive: true, cruiseSpeed: 1300.5 },
      { navigation: vi.fn(), selectGroup: vi.fn() },
      width - 24,
    );
    // Both bars keep clicks from the world behind them.
    expect(ui.panels).toEqual([rects.navigation, rects.weapons]);
    expect(rects.navigation.x + rects.navigation.w).toBeLessThan(
      width - 12 - 66,
    );
    expect(rects.weapons.x + rects.weapons.w / 2).toBe(width / 2);
    expect(rects.weapons.y + rects.weapons.h).toBe(710);
    expect(ui.hits).toHaveLength(13);
    expect(ui.hits.slice(0, 5).map((h) => h.id)).toEqual(
      ["cruise", "supercruise", "autopilot", "comms", "navigation"].map(
        (x) => "ship-" + x,
      ),
    );
    expect(ui.hits.slice(5).map((h) => h.id)).toEqual([
      ...fire.groups.map((g) => "fire-group-" + g.number),
      "ship-defense",
      "ship-dark",
    ]);
    expect(ui.hits.map((h) => h.label.split(" · ")[0]).join("")).toBe(
      "XQP/N123456TG",
    );
    const labels = text.mock.calls.map(([label]) => label);
    expect(labels).toEqual(
      expect.arrayContaining([
        "BASTION",
        // Where a cell is too narrow for both, the icon stays and the key goes.
        ...(width < 420 ? [] : "XQPN".split("")),
        ...(width < 420 ? [] : "123456TG".split("")),
        "Cruise",
        "1.3 km/s",
      ]),
    );
    expect(labels.join(" ")).not.toMatch(/shots|reload|Space|LMB|cancels/i);
    for (const [panel, hits] of [
      [rects.navigation, ui.hits.slice(0, 5)],
      [rects.weapons, ui.hits.slice(5)],
    ] as const) {
      let end = panel.x;
      for (const { rect } of hits) {
        expect(rect.x).toBeGreaterThan(end);
        expect(rect.w).toBeGreaterThan(panel.w < 300 ? 22 : 32);
        expect(rect.y).toBeGreaterThan(panel.y);
        expect(rect.y + rect.h).toBeLessThanOrEqual(panel.y + panel.h);
        end = rect.x + rect.w;
      }
      expect(end).toBeLessThanOrEqual(panel.x + panel.w);
    }
  }
});
test("clicking a highlighted group reaches the same selection action, and deselection clears the highlight", () => {
  const selectGroup = vi.fn();
  const { ui } = paint({ ...ship, fire }, { selectGroup });
  const group = ui.hits.find((h) => h.id === "fire-group-1")!;
  expect(group.label).toContain("active");
  group.action?.();
  ui.hits.find((h) => h.id === "fire-group-3")!.action?.();
  expect(selectGroup).toHaveBeenCalledExactlyOnceWith(1);
  const off = paint(
    { ...ship, fire: { ...fire, number: 0, active: { count: 0 } } },
    { selectGroup, aim: "Tracking" },
  );
  expect(
    off.ui.hits.filter(
      (h) => h.id.startsWith("fire-group-") && h.label.includes("active"),
    ),
  ).toHaveLength(0);
  const labels = off.text.mock.calls.map(([label]) => label);
  expect(labels).toContain("No group selected");
  expect(labels).not.toContain("Tracking");
});
test("selected bank shows aim states in compact and wide layouts", () => {
  for (const aim of ["Tracking", "In arc", "Out of arc"] as const) {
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
      expect(labels.join(" ")).not.toMatch(/Cursor aim|LMB|Space fire/);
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
  }
});
test("the helm says how many rounds the selected weapons have left", () => {
  const says = (left: number, spares: number, unlimited = false) =>
    paint(
      {
        ...ship,
        weapons: {
          selected: "missiles" as const,
          guns: { count: 1 },
          missiles: { count: 2 },
        },
        rearm: {
          shipId: "ship",
          bank: "missiles" as const,
          left,
          spares,
          quote: 0,
          price: 0,
          stationId: "",
          stationName: "",
          credits: 0n,
          canTest: false,
          unlimited,
        },
      },
      { navigation: vi.fn(), aim: "Out of arc", selectShipWeapon: vi.fn() },
      480,
    ).text.mock.calls.map(([label]) => label);
  expect(says(16, 24)).toContain(
    "Missiles ×2 · Out of arc · 16 loaded, 24 aboard",
  );
  expect(says(0, 8)).toContain("Missiles ×2 · Reloading");
  expect(says(0, 0)).toContain("Missiles ×2 · Empty");
  expect(says(0, 0, true)).toContain("Missiles ×2 · Out of arc · ∞");
});
test("the flight panel mirrors cruise and autopilot state and opens each action", () => {
  const actions = {
    cruise: vi.fn(),
    autopilot: vi.fn(),
    comms: vi.fn(),
    navigation: vi.fn(),
  };
  const { hit, text } = paint(
    {
      ...{ ...ship, cruiseActive: true },
      route: { goal: "Keystone", left: "1 min left", progress: 0.4 },
    },
    { ...actions, pilotActive: true },
  );
  expect(hit("cruise").label).toContain("active");
  expect(hit("autopilot").label).toContain("active");
  expect(hit("comms").label).toContain("/ · Comms");
  expect(text.mock.calls.map(([v]) => v)).toEqual(
    expect.arrayContaining(["KEYSTONE", "1 min left"]),
  );
  expect(hit("navigation").label).toContain("N · Destinations");
  for (const [name, action] of Object.entries(actions)) {
    hit(name).action?.();
    expect(action).toHaveBeenCalledOnce();
  }
  const off = paint(ship, actions);
  // Nothing goes on: the line is empty.
  expect(off.text.mock.calls.map(([v]) => v).join()).not.toMatch(/Cruise|m\/s/);
  expect(off.hit("cruise").label).not.toContain("active");
});

test("outlined helm readings clear navigation, the centered guns and the seat across viewport sizes", () => {
  for (const [width, height] of [
    [320, 568],
    [390, 700],
    [480, 320],
    [640, 480],
    [960, 540],
    [1024, 768],
    [1280, 720],
    [1920, 1080],
  ] as const) {
    const r = playerStatusRect(width, height, true);
    const { navigation, weapons } = shipActionRects(width, height);
    const { interaction } = contextHudRects(width, height, false, true);
    for (const other of [navigation, weapons, interaction]) {
      expect(
        r.x + r.w <= other.x ||
          r.y + r.h <= other.y ||
          other.y + other.h <= r.y,
      ).toBe(true);
    }
    const { ui, text } = paint(ship, {});
    text.mockClear();
    const before = ui.panels.length;
    const bars = vi.spyOn(meters, "drawMeterBar");
    try {
      const plate = drawHudStatus(ui, r, {
        name: "Aster",
        mode: "Helm",
        speed: 0,
        heading: 359.9,
        mass: 85000,
        ship: {
          ...ship,
          integrity: { hp: 400, maxHp: 500, count: 4, damaged: 1 },
          shields: [
            { sector: 0, chargeHp: 80, capacityHp: 100, powered: true },
            { sector: 1, chargeHp: 10, capacityHp: 40, powered: true },
          ],
          grid: { generationW: 200000, demandW: 150000, brownout: false },
          propellant: { remainingL: 0, capacityL: 1200 },
        },
      });
      // A readout never takes a click meant for the world.
      expect(ui.panels).toHaveLength(before);
      expect(plate.x).toBe(r.x);
      expect(plate.y).toBeGreaterThanOrEqual(r.y);
      expect(plate.y + plate.h).toBe(r.y + r.h);
      const labels = text.mock.calls.map((args) => args[0]);
      expect(labels).toEqual(
        expect.arrayContaining(["0°", "0.0 m/s", "80%", "25%", "100%", "0%"]),
      );
      expect(labels).not.toContain("Core powered");
      expect(bars.mock.calls.map((args) => args[2])).toEqual([0.8, 0.25, 1, 0]);
      for (const [, x, y, size] of text.mock.calls) {
        expect(size).toBeGreaterThanOrEqual(11);
        expect(x).toBeGreaterThan(plate.x);
        expect(y).toBeGreaterThan(plate.y);
        expect(y + size!).toBeLessThan(plate.y + plate.h);
      }
      for (const [i, [, bar]] of bars.mock.calls.entries()) {
        expect(bar.w).toBeGreaterThanOrEqual(60);
        expect(bar.x + bar.w).toBeLessThan(plate.x + plate.w);
        expect(bar.y + bar.h).toBeLessThan(plate.y + plate.h);
        for (const [, other] of bars.mock.calls.slice(0, i))
          expect(bar.y >= other.y + other.h || bar.x >= other.x + other.w).toBe(
            true,
          );
      }
    } finally {
      bars.mockRestore();
    }
  }
});

test("passive hover reveals exact units and weakest sector, including saturation", () => {
  const { ui, text } = paint(ship, {});
  vi.spyOn(ui, "passiveHover").mockReturnValue(true);
  text.mockClear();
  drawHudStatus(ui, playerStatusRect(1280, 720, true), {
    name: "Aster",
    mode: "Helm",
    mass: 85000,
    ship: {
      ...ship,
      integrity: { hp: 400, maxHp: 500, count: 4, damaged: 1 },
      shields: [{ sector: 1, chargeHp: 10, capacityHp: 40, powered: true }],
      grid: { generationW: 100000, demandW: 150000, brownout: true },
      propellant: { remainingL: 0, capacityL: 1200 },
    },
  });
  expect(text.mock.calls.map(([s]) => s)).toEqual(
    expect.arrayContaining([
      "Core powered",
      "HELM",
      "80% · 85.0 t",
      "Port bow · 25%",
      "150 / 100 kW",
      "0.0 / 1200 L",
    ]),
  );
});
test("an unknown reading stays undisclosed and a known offline shield has no charge", () => {
  const { ui, text } = paint(ship, {});
  const bars = vi.spyOn(meters, "drawMeterBar");
  text.mockClear();
  drawHudStatus(ui, playerStatusRect(1280, 720, true), {
    mode: "Helm",
    name: "Pilot",
    ship: {
      ...ship,
      shields: [{ sector: 2, chargeHp: 40, capacityHp: 40, powered: false }],
      grid: { generationW: 100000, demandW: 150000, brownout: true },
      propellant: { remainingL: 0, capacityL: 0 },
    },
  });
  // Hull and fuel are unknown: hatched bars, never an invented level.
  expect(bars.mock.calls.map((args) => args[2])).toEqual([NaN, 0, 2 / 3, NaN]);
  const labels = text.mock.calls.map(([s]) => s);
  expect(labels).toEqual(expect.arrayContaining(["Offline", "67%", "—"]));
  expect(labels.join(" ")).not.toMatch(/NaN|Infinity/);
});
test("helm has a separate transit toggle and shows server field velocity", () => {
  const supercruise = vi.fn();
  const ramp = paint({ ...ship, transitSpeed: 125 }, { supercruise });
  expect(ramp.text.mock.calls.map(([v]) => v)).toEqual(
    expect.arrayContaining(["Charging", "125 m/s"]),
  );
  const { text, hit } = paint(
    { ...ship, cruiseActive: true, transitSpeed: 200000 },
    { supercruise },
  );
  expect(text.mock.calls.map(([v]) => v)).toEqual(
    expect.arrayContaining(["Transit", "200 km/s"]),
  );
  expect(hit("supercruise").label).toContain("Press again to drop out");
  hit("supercruise").action?.();
  expect(supercruise).toHaveBeenCalledOnce();
  // While it runs down there is nothing to press.
  const slowing = paint(
    { ...ship, transitSpeed: 60000, transitEnding: true },
    { supercruise },
  );
  expect(slowing.text.mock.calls.map(([v]) => v)).toEqual(
    expect.arrayContaining(["Slowing", "60.0 km/s"]),
  );
  expect(slowing.hit("supercruise").disabled).toBe(true);
});
test("helm reports a lit burner and tripped engines", () => {
  const burner = { active: true, locked: false, heat: 0.724 };
  const labels = (state: object) =>
    paint({ ...ship, ...state }, {}).text.mock.calls.map(([v]) => v);
  expect(labels({ afterburner: burner })).toEqual(
    expect.arrayContaining(["Burner", "72%"]),
  );
  expect(
    labels({ afterburner: { active: false, locked: true, heat: 0.9 } }),
  ).toEqual(expect.arrayContaining(["Engines hot", "90%"]));
  expect(
    labels({ afterburner: { active: false, locked: false, heat: 0.4 } }),
  ).not.toContain("Burner");
});

const ranDark = (dark: boolean, seconds: number, heat = 0, ended = "") => ({
  row: {
    dark,
    sinceMicros: BigInt(Date.now() - seconds * 1000) * 1000n,
    heat,
    ended,
  },
});
test("the helm switches running dark, shows its heat and keeps weapons cold", () => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  const dark = vi.fn();
  const weapons = {
    selected: "guns" as const,
    guns: { count: 2 },
    missiles: { count: 0 },
  };
  const defense = {
    enabled: true,
    status: "Scanning",
    shotsLeft: 9,
    lastDamage: 0,
  };
  const show = (state: ShipHudState["dark"]) => {
    const { hit, text } = paint(
      { ...ship, weapons, defense, dark: state },
      { aim: "In arc", dark, defense: vi.fn() },
    );
    return { tile: hit("dark"), labels: text.mock.calls.map(([l]) => l) };
  };
  try {
    expect(show(undefined).tile.disabled).toBe(true);
    const ready = show({});
    expect(ready.labels).toContain("Scanning");
    ready.tile.action?.();
    expect(dark).toHaveBeenCalledOnce();
    const on = show(ranDark(true, 45));
    expect(on.tile.label).toContain("G · Run dark · active");
    expect(on.labels).toEqual(
      expect.arrayContaining(["Dark · heat 50%", "Guns · Cold"]),
    );
    expect(on.labels).not.toContain("Scanning");
    // The two seconds after a shot from the dark, then the rest before the next time.
    const fired = show(ranDark(false, 1, 0.5, "fire"));
    expect(fired.labels).toEqual(
      expect.arrayContaining(["Weapons powering up", "Guns · Cold"]),
    );
    expect(fired.tile.disabled).toBe(true);
    const warm = show(ranDark(false, 6, 0.5, "fire"));
    expect(warm.labels).toContain("Scanning");
    expect(warm.labels.join(" ")).not.toContain("Cold");
    expect(show(ranDark(false, 12, 1, "heat")).tile.label).toContain(
      "Too much stored heat",
    );
    expect(show(ranDark(false, 12, 0.5, "switch")).tile.disabled).toBeFalsy();
    // Nothing left to count: the helm needs no more repaints.
    expect(darkReading(ranDark(false, 80, 1, "heat"))).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});

test("incoming missile warning renders in the existing weapons panel slot and clears when none remain", () => {
  const defense = {
    enabled: true,
    status: "Scanning",
    shotsLeft: 9,
    lastDamage: 0,
  };
  const one = paint(
    { ...ship, defense, incomingMissiles: 1 },
    { aim: "In arc", defense: vi.fn() },
  );
  const oneLabels = one.text.mock.calls.map(([l]) => l);
  expect(oneLabels).toContain("Missile incoming");
  expect(oneLabels).not.toContain("Scanning");
  expect(one.ui.panels).toHaveLength(2);

  const many = paint(
    { ...ship, defense, incomingMissiles: 3 },
    { aim: "In arc", defense: vi.fn() },
  );
  expect(many.text.mock.calls.map(([l]) => l)).toContain("3 missiles incoming");

  const clear = paint(
    { ...ship, defense, incomingMissiles: 0 },
    { aim: "In arc", defense: vi.fn() },
  );
  const clearLabels = clear.text.mock.calls.map(([l]) => l);
  expect(clearLabels).not.toContain("Missile incoming");
  expect(clearLabels).toContain("Scanning");
});

test("on-foot status hides ship speed when no vessel motion applies and offers the nearby EVA gear", () => {
  const { ui } = kitFixture(1280, 720),
    openLocker = vi.fn();
  const text = vi.spyOn(ui, "text");
  drawHudStatus(ui, playerStatusRect(1280, 720, false), {
    name: "Mira Vance",
    mode: "On foot",
    health: { health: 100, maxHealth: 100 },
    openLocker,
  });
  const labels = text.mock.calls.map(([l]) => l);
  expect(labels).not.toContain("Ship speed");
  // U opens the character, where the gear in the locker does not show.
  expect(labels).not.toContain("U");
  ui.hits.find((q) => q.id === "nearby-eva-gear")!.action!();
  expect(openLocker).toHaveBeenCalledOnce();

  const aboard = kitFixture(1280, 720);
  const aboardText = vi.spyOn(aboard.ui, "text");
  drawHudStatus(aboard.ui, playerStatusRect(1280, 720, false), {
    name: "Mira Vance",
    mode: "On foot",
    speed: 4.5,
    heading: 90,
    health: { health: 100, maxHealth: 100 },
  });
  expect(aboardText.mock.calls.map(([l]) => l)).toContain("Ship speed");
});

test("takes gun keys at the helm for the ship, but not from a filled slot or a raised weapon", () => {
  const bar = [{ slot: 0, itemId: "medkit" }];
  expect(asksForGuns({ slot: 1, group: 1 }, bar, false)).toBe(false);
  expect(asksForGuns({ slot: 2, group: 2 }, bar, false)).toBe(true);
  expect(asksForGuns({ group: 6 }, bar, false)).toBe(true);
  expect(asksForGuns({ raise: true }, bar, false)).toBe(true);
  expect(asksForGuns({ raise: true }, bar, true)).toBe(false);
  expect(asksForGuns({}, bar, false)).toBe(false);
});

test("only a ship with lamps shows their switches, and each turns its own kind", () => {
  const lamps = vi.fn();
  expect(paint(ship, { lamps }).hit("lamp-front")).toBeUndefined();
  const { hit } = paint(
    { ...ship, lamps: { front: true, spot: false } },
    { lamps },
  );
  hit("lamp-front").action?.();
  hit("lamp-spot").action?.();
  expect(lamps.mock.calls).toEqual([["front"], ["spot"]]);
});

test("stands the panel of a lift beside the quick slots, or over them", () => {
  const at = (width: number, height: number) => {
    const bar = actionBarRect(width, height),
      { interaction } = contextHudRects(width, height, false),
      size = { w: 230, h: 150 };
    return {
      bar,
      ...{ low: interaction.y - 10 },
      panel: sidePanelRect(width, { interaction, bar }, 60, size),
    };
  };
  const small = at(1100, 720),
    wide = at(1920, 1080);
  expect(small.panel.x).toBeLessThan(small.bar.x + small.bar.w);
  expect(small.panel.y + small.panel.h).toBeLessThan(small.bar.y);
  expect(wide.panel.y + wide.panel.h).toBe(wide.low);
});

test("puts the hangar lift between thumbs on a sideways phone (#2149)", () => {
  const bar = actionBarRect(844, 390);
  const { interaction } = contextHudRects(844, 390, false);
  const between = { x: 140, w: 546 };
  const lift = sidePanelRect(844, { bar, interaction, between }, 64, {
    w: 230,
    h: 154,
  });
  expect(lift.x).toBeGreaterThanOrEqual(between.x);
  expect(lift.x + lift.w).toBeLessThanOrEqual(between.x + between.w);
  expect(lift.x + lift.w).toBeLessThan(606); // tracked quest
  expect(lift.y + lift.h).toBeLessThan(bar.y);
});

test("the helm offers one ping and explains a missing scanner or recharge", () => {
  const ping = vi.fn();
  const show = (reason = "", readyMicros = 0n) =>
    paint({ ...ship, fire, ping: { reason, readyMicros } }, { ping }).hit(
      "ping",
    );
  const button = show();
  expect(button.label).toContain("9 · Sensor ping");
  button.action?.();
  expect(ping).toHaveBeenCalledOnce();
  expect(show("", 1n).disabled).toBe(true);
  expect(show("Needs a powered scanner").label).toContain(
    "Needs a powered scanner",
  );
  // Active ping recharge shows "READY IN 12 S" instead of "Ping recharging".
  const now = performance.now();
  const recharging = paint(
    {
      ...ship,
      fire,
      ping: {
        reason: "",
        startMicros: 1_000_000n,
        readyMicros: 13_000_000n,
        timer: { startedAt: now, readyAt: now + 11_400 },
      },
    },
    { ping },
  ).hit("ping");
  expect(recharging.disabled).toBe(true);
  expect(recharging.label).toContain("READY IN 12 S");
  expect(recharging.label).not.toContain("Ping recharging");
});
test("a wide helm shows only what can be used, as rings on the same keys", () => {
  const selectGroup = vi.fn(),
    ping = vi.fn(),
    kit = kitFixture(1280, 720),
    { ui } = kit,
    rect = shipActionRects(1280, 720, false, true).weapons,
    state: ShipHudState = {
      ...ship,
      ...{ fire, incomingMissiles: 2 },
      ping: { reason: "", readyMicros: 0n } as ShipHudState["ping"],
      lamps: { front: true } as ShipHudState["lamps"],
    },
    text = vi.spyOn(ui, "text");
  ui.draw = () =>
    drawShipActions(
      ui,
      rect,
      state,
      { selectGroup, ping, lamps: vi.fn(), aim: "Tracking" },
      { strength: 1, skills: [] },
    );
  kit.paint();
  // Four groups hold nothing, no gun can return fire, and nothing can run dark.
  expect(ui.hits.map((h) => h.id)).toEqual([
    ...["fire-group-1", "fire-group-2", "ship-ping", "ship-lamp-front"],
  ]);
  const said = text.mock.calls.map(([words]) => words);
  expect(said).toEqual(expect.arrayContaining(["Group 1", "Tracking"]));
  // It has a line of its own over the bar.
  expect(said).not.toContain("2 missiles incoming");
  expect(incomingAlarm(state)?.text).toBe("2 missiles incoming");
  for (const { rect: at } of ui.hits) {
    expect(at.x).toBeGreaterThan(rect.x);
    expect(at.x + at.w).toBeLessThan(rect.x + rect.w);
  }
  kit.click("fire-group-2");
  expect(selectGroup).toHaveBeenCalledExactlyOnceWith(2);
  // What has to wait keeps its place and says why.
  state.ping = { reason: "Too little charge" } as ShipHudState["ping"];
  kit.paint();
  expect(kit.find("ship-ping")).toMatchObject({ disabled: true });
  expect(kit.find("ship-ping").label).toContain("Too little charge");
});

test("gunner instruments omit private or unavailable readings", () => {
  const gunner = {
    ...ship,
    crewReadings: true,
    flight: "Flight telemetry unavailable",
  };
  expect(shipMeters({ ...gunner, shields: [] })).toEqual([]);
  expect(
    shipMeters({
      ...gunner,
      shields: [{ sector: 0, chargeHp: 40, capacityHp: 50, powered: true }],
    }),
  ).toMatchObject([{ label: "Shields", summary: "80%" }]);
});

test("the capacitor meter sits beside grid, shows low charge and stays private", () => {
  const grid = {
    generationW: 2000,
    demandW: 1000,
    brownout: false,
    capacitors: { percent: 10, direction: -1 },
  };
  const rows = shipMeters({ ...ship, grid });
  expect(rows.map((r) => r.label)).toEqual(["Hull", "Grid", "Capacitors"]);
  const { ui, text } = paint(ship, {});
  drawHudStatus(ui, playerStatusRect(1280, 720, true), {
    name: "Aster",
    mode: "Helm",
    ship: { ...ship, grid },
  });
  expect(text.mock.calls.map(([word]) => word)).toEqual(
    expect.arrayContaining(["Low", "10%↓"]),
  );
  expect(rows[2]).toMatchObject({
    summary: "10%↓",
    warning: "Low",
    value: "10% · Low↓",
    fraction: 0.1,
  });
  expect(shipMeters({ ...ship, grid, crewReadings: true })).toEqual([]);
  expect(
    shipMeters({ ...ship, grid, crewReadings: true, crewPower: true }).map(
      (r) => r.label,
    ),
  ).toEqual(["Grid", "Capacitors"]);
  expect(
    shipMeters({ ...ship, grid: { ...grid, capacitors: undefined } }),
  ).toHaveLength(2);
});

test("the helm shows the share supplied by generation and keeps exact watts for inspection", () => {
  const grid = { generationW: 100000, demandW: 244000, brownout: false };
  const short = powerMeter(grid);
  expect(short).toMatchObject({
    summary: "41%",
    fraction: 100 / 244,
    value: "244 / 100 kW",
  });
  const full = powerMeter({ ...grid, demandW: 50000 });
  expect(full).toMatchObject({
    summary: "100%",
    fraction: 1,
    value: "50 / 100 kW",
  });
  expect(short.color).not.toBe(full.color);
  expect(powerMeter({ ...grid, brownout: true }).color).not.toBe(short.color);
  expect(powerMeter({ ...grid, demandW: 100001 }).summary).toBe("99%");
  expect(powerMeter({ ...grid, demandW: 0 }).summary).toBe("100%");
  expect(powerMeter({ ...grid, generationW: 0 }).summary).toBe("0%");
  expect(powerMeter({ ...grid, generationW: -1 }).summary).toBe("—");
  expect(
    powerMeter({
      ...grid,
      generationW: 0,
      battery: { source: "battery", level: 0.25 },
    }).summary,
  ).toBe("25%");
});

test("the helm never draws a flow arrow on an empty or full bank", () => {
  for (const direction of [-1, 1]) {
    expect(capacitorMeter({ percent: 0, direction })?.summary).toBe("0%");
    expect(capacitorMeter({ percent: 100, direction })?.summary).toBe("100%");
  }
});

test("energy warnings preserve shot count, ring countdown, hotkeys and clickable groups", () => {
  const kit = kitFixture(1280, 720),
    { ui } = kit,
    text = vi.spyOn(ui, "text"),
    selectGroup = vi.fn();
  const groups = [
    {
      number: 1,
      guns: 2,
      missiles: 0,
      warning: { text: "PWR", tone: "empty" as const },
      badge: { text: "18" },
      timer: { startedAt: 0, readyAt: 1800 },
    },
    {
      number: 2,
      guns: 3,
      missiles: 0,
      warning: { text: "1/3", tone: "low" as const },
      badge: { text: "120" },
    },
  ];
  ui.draw = () =>
    drawShipActions(
      ui,
      shipActionRects(1280, 720, false, true).weapons,
      { ...ship, fire: { ...fire, groups } },
      { selectGroup, aim: "In arc" },
      { strength: 1, skills: [] },
    );
  kit.paint();
  expect(text.mock.calls.map(([word]) => word)).toEqual(
    expect.arrayContaining(["PWR", "18", "1/3", "120", "Low energy"]),
  );
  expect(kit.find("fire-group-1").label).toContain("READY IN");
  kit.click("fire-group-1");
  kit.click("fire-group-2");
  expect(selectGroup.mock.calls).toEqual([[1], [2]]);
});

test.each(["Charging", "Release to fire"] as const)(
  "the active weapon ring shows %s with a valid aim",
  (chargeStatus) => {
    const kit = kitFixture(1280, 720);
    const { ui } = kit;
    const text = vi.spyOn(ui, "text");
    const groups = [{ number: 1, guns: 2, missiles: 0, chargeStatus }];
    ui.draw = () =>
      drawShipActions(
        ui,
        shipActionRects(1280, 720, false, true).weapons,
        { ...ship, fire: { ...fire, groups } },
        { selectGroup: vi.fn(), aim: "In arc" },
        { strength: 1, skills: [] },
      );
    kit.paint();
    expect(text.mock.calls.map(([word]) => word)).toContain(chargeStatus);
  },
);
