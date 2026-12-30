import { expect, it } from "vitest";
import { TRANSIT_SPEED } from "@sidereal/sim/flight-speeds";
import { createPlayerControls } from "./input/controls";
import { helmLine, helmModes, helmPages, shipSpeed } from "./helm-strip";
import type { ShipHudState } from "./ship-hud";
import type { ShipTroubleState } from "./ship-trouble";

const calm: ShipHudState = {
    ...{ flight: "Core powered", cruiseAvailable: true, cruiseActive: false },
    propellant: { remainingL: 90, capacityL: 100 },
  },
  run = () => {},
  of = (state: Partial<ShipHudState>, actions = {}) =>
    helmModes(
      { ...calm, ...state },
      { cruise: run, supercruise: run, ...actions },
    ),
  states = (state: Partial<ShipHudState>, actions = {}) =>
    of(state, actions).map((cell) => cell.state),
  trouble = (...items: [title: string, danger?: boolean][]) =>
    ({
      items: items.map(([title, danger]) => ({ title, danger })),
    }) as unknown as ShipTroubleState;

it("shows what each way to fly does now", () => {
  expect(states({}, { autopilot: run })).toEqual(["off", "off", "off"]);
  expect(states({ cruiseActive: true })).toEqual(["on", "off", "blocked"]);
  // The field flies faster than cruise and has its own sign.
  const charging = of({ cruiseActive: true, transitSpeed: TRANSIT_SPEED / 4 });
  expect(charging.map((cell) => cell.state)).toEqual([
    ...["off", "charging", "blocked"],
  ]);
  expect(charging[1]!.progress).toBeCloseTo(0.5);
  expect(states({ transitSpeed: TRANSIT_SPEED })[1]).toBe("on");
  expect(states({ transitSpeed: TRANSIT_SPEED, transitEnding: true })[1]).toBe(
    "charging",
  );
  expect(states({}, { autopilot: run, pilotActive: true })[2]).toBe("on");
});

it("says why a way to fly is not possible, and still lets the field drop", () => {
  const dry = of({
    cruiseAvailable: false,
    propellant: { remainingL: 0, capacityL: 100 },
  });
  expect(dry.map((cell) => [cell.state, cell.note, !!cell.action])).toEqual([
    ["blocked", "No fuel.", false],
    ["blocked", "No fuel.", false],
    ["blocked", "No fuel.", false],
  ]);
  expect(of({}, { autopilotWhy: "Choose a place." })[2]!.note).toBe(
    "Choose a place.",
  );
  expect(of({ cruiseAvailable: false, transitSpeed: 1000 })[1]!.action).toBe(
    run,
  );
  expect(
    of({ transitSpeed: 1000, transitEnding: true })[1]!.action,
  ).toBeUndefined();
});

it("marks the page that is open and the one that is not there", () => {
  const pages = helmPages({ comms: run, commsOpen: true });
  expect(pages.map((cell) => cell.state)).toEqual(["on", "blocked"]);
});

it("says one thing in the line: danger, then the flight, then what can wait", () => {
  const line = (state: Partial<ShipHudState>, t?: ShipTroubleState) =>
      helmLine({ ...calm, ...state }, t),
    route = { goal: "Keystone", left: "40 s left", progress: 0.7 },
    dry = { propellant: { remainingL: 2, capacityL: 100 } };
  expect(line({})).toBeUndefined();
  expect(line({ route, cruiseActive: true })).toEqual({
    ...{ text: "KEYSTONE", value: "40 s left", progress: 0.7 },
  });
  expect(
    line({ route }, trouble(["Reactor hit", true], ["Leak"])),
  ).toMatchObject({ text: "Reactor hit", value: "+1", tone: "danger" });
  expect(line({ route, ...dry })).toMatchObject({
    value: "2%",
    tone: "danger",
  });
  // A small fault does not hide where the ship flies.
  expect(line({ route }, trouble(["Lamp out"]))?.text).toBe("KEYSTONE");
  expect(line({}, trouble(["Lamp out"]))).toMatchObject({
    ...{ text: "Lamp out", tone: "warn", value: undefined },
  });
  expect(line({ cruiseActive: true, cruiseSpeed: 249.6 })).toMatchObject({
    ...{ text: "Cruise", value: "250 m/s" },
  });
  expect(line({ transitSpeed: TRANSIT_SPEED / 4 })).toMatchObject({
    ...{ text: "Charging", progress: 0.5 },
  });
  expect(
    line({ afterburner: { active: false, locked: true, heat: 0.93 } }),
  ).toMatchObject({ text: "Engines hot", value: "93%", tone: "danger" });
  expect(line({ brake: { mode: "brake", stopM: 84.2 } })).toMatchObject({
    text: "BRAKE",
    value: "84 m",
    icon: "stop",
    tone: "warn",
  });
  expect(
    line({
      afterburner: {
        active: true,
        locked: false,
        heat: 0.58,
        brakeMode: "emergency",
      },
      brake: { mode: "emergency", stopM: 1240 },
    }),
  ).toMatchObject({
    text: "EMERGENCY STOP",
    value: "1.2 km",
    icon: "flame",
    tone: "danger",
    progress: 0.58,
  });
});
it("a ship in transit reads in kilometres", () => {
  expect(shipSpeed(142.6, 1)).toBe("142.6 m/s");
  expect(shipSpeed(999.4)).toBe("999 m/s");
  expect(shipSpeed(999.96, 1)).toBe("1.0 km/s");
  expect(shipSpeed(48_000, 1)).toBe("48.0 km/s");
  expect(shipSpeed(200_000)).toBe("200 km/s");
});

it("shows the current steering keys in helm tips only for a keyboard", () => {
  const controls = createPlayerControls();
  controls.situation = () => "helm";
  const cells = () =>
    helmModes(calm, { cruise: run, pilotActive: true }, controls.hints);
  expect(cells()[0]!.note).toContain("Alt+A and Alt+D");
  controls.bindings.set("keys", "left", "KeyJ");
  controls.bindings.set("keys", "right", "KeyL");
  expect(cells()[0]!.note).toContain("J or L to turn");
  expect(cells()[2]!.note).toContain("Alt+J and Alt+L");
  controls.use("gamepad");
  expect(cells()[0]!.note).not.toContain("Alt");
  expect(cells()[2]!.note).toBeUndefined();
});
