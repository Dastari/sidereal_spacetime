import { expect, test } from "vitest";
import kit from "../../../assets/art-library/snub-kit/r001/manifest.json";
import {
  qualifySnubFit,
  stepSnub,
  type SnubState,
  type SnubIntent,
} from "./snub-kit";
import { evaExposureKind } from "./eva-suit";

const craft = (): SnubState => ({
  fuelL: { port: 1, starboard: 1 },
  reactorJ: 500_000,
  running: true,
  offline: [],
  angle: 0,
  vented: false,
  pilot: {
    characterId: "pilot",
    connected: true,
    alive: true,
    hasAccess: true,
    mode: "seated",
    position: [0, 1.5],
    suit: {
      suitReady: true,
      helmetSealed: true,
      sealIntegrity: 1,
      powerJ: 50_000,
      oxygenLitres: 60,
      propellantKg: 4,
    },
  },
});
const fit = qualifySnubFit(kit, "delta");
const human = (action: Extract<SnubIntent, { source: "pilot" }>["action"]) => ({
  source: "pilot" as const,
  characterId: "pilot",
  action,
  walk: [1, 0] as [number, number],
});
const burn = human("burn");
const aiBurn = {
  source: "module",
  action: "burn",
  installation: "autopilot",
} as const;

test.each(kit.assemblies)(
  "qualifies all sockets and debits both engines for $id",
  ({ id }) => {
    const fitted = qualifySnubFit(kit, id);
    const start = craft();
    const tick = stepSnub(fitted, start, burn);
    expect(tick.impulseNs).toBe(2200);
    expect(tick.state.fuelL.port).toBeCloseTo(0.9989, 8);
    expect(tick.state.fuelL.starboard).toBe(tick.state.fuelL.port);
    expect(tick.state.reactorJ).toBeLessThan(start.reactorJ);
    expect(start).toEqual(craft());
    expect(stepSnub(fitted, tick.state).impulseNs).toBe(0);
    expect(stepSnub(fitted, { ...start, pilot: null }, aiBurn).impulseNs).toBe(
      0,
    );
  },
);

test("rejects every missing part and service link, duplicates, reversed feed, wrong key, pose or hinge", () => {
  const mutate = (change: (m: typeof kit) => void) => {
    const m = structuredClone(kit);
    change(m);
    expect(() => qualifySnubFit(m, "delta")).toThrow();
  };
  kit.assemblies[0].parts.forEach((_, i) =>
    mutate((m) => m.assemblies[0].parts.splice(i, 1)),
  );
  kit.connections.forEach((_, i) => mutate((m) => m.connections.splice(i, 1)));
  mutate((m) => m.assemblies[0].parts.push("wing-kite-port"));
  mutate((m) => m.connections.push(m.connections[0]));
  mutate((m) => (m.connections[0].from = "bus"));
  mutate((m) => (m.connections[3].from = "tank-starboard"));
  mutate((m) => (m.parts[0].interface.faceM[0] += 0.05));
  mutate((m) => (m.sockets["tank-port"].positionM[0] = 1));
  mutate((m) => (m.sockets["drive-starboard"].normal = [0, 1, 0]));
  mutate((m) => (m.hinge.axis = [0, 1, 0]));
  mutate((m) => (m.hinge.openDegrees = 0));
});

test("no implicit startup, power, cross-feed or asymmetric burn", () => {
  const input = craft();
  for (const patch of [
    { running: false },
    { reactorJ: 0 },
    { reactorJ: 3300 },
    { fuelL: { port: 0, starboard: 1 } },
    { fuelL: { port: 1, starboard: 0.0001 } },
    ...[
      "keel",
      "canopy",
      "flight-seat",
      "bus",
      "micro-reactor",
      "tank-port",
      "tank-starboard",
      "drive-port",
      "drive-starboard",
    ].map((id) => ({ offline: [id] })),
  ]) {
    const state = { ...input, ...patch };
    const result = stepSnub(fit, state, burn);
    expect(result.impulseNs).toBe(0);
    expect(result.state.fuelL).toEqual(state.fuelL);
  }
  let state = { ...input, fuelL: { port: 0.0012, starboard: 0.0012 } };
  state = stepSnub(fit, state, burn).state;
  expect(stepSnub(fit, state, burn).impulseNs).toBe(0);
  expect(() => stepSnub(fit, { ...input, reactorJ: Infinity }, burn)).toThrow();
  expect(() => stepSnub(fit, { ...input, angle: NaN }, burn)).toThrow();
});

test("rechecks the seated operator on each command, revoking dead, disconnected or stale access", () => {
  const input = craft();
  expect(
    stepSnub(fit, input, {
      ...burn,
      characterId: "owner",
    }).impulseNs,
  ).toBe(0);
  for (const change of [
    { position: [1, 1.5] as [number, number] },
    { alive: false },
    { connected: false },
    { hasAccess: false },
  ]) {
    const result = stepSnub(
      fit,
      { ...input, pilot: { ...input.pilot!, ...change } },
      burn,
    );
    expect(result.impulseNs).toBe(0);
    expect(result.state.pilot?.mode).toBe("deck");
  }
});

test("an explicit AI fitting requires its own connected, powered installation and an empty cockpit", () => {
  const m: Parameters<typeof qualifySnubFit>[0] = structuredClone(kit);
  const face = {
    positionM: [0, -0.625, 0],
    interface: { type: "ai-controller", faceM: [1, 1] },
  };
  m.parts.push({ ...face, id: "autopilot", socket: "autopilot" });
  m.sockets.autopilot = { ...face, normal: [0, 0, 1] };
  m.assemblies[0].parts.push("autopilot");
  expect(() => qualifySnubFit(m, "delta")).toThrow();
  m.connections.push({ from: "bus", to: "autopilot", service: "power" });
  const fitted = qualifySnubFit(m, "delta");
  const idle = { ...craft(), pilot: null };
  expect(stepSnub(fitted, idle, aiBurn).impulseNs).toBeGreaterThan(0);
  expect(stepSnub(fitted, craft(), aiBurn).impulseNs).toBe(0);
  for (const offline of [["autopilot"], ["bus"], ["micro-reactor"]])
    expect(stepSnub(fitted, { ...idle, offline }, aiBurn).impulseNs).toBe(0);
  expect(stepSnub(fitted, { ...idle, angle: 1 }, aiBurn).impulseNs).toBe(0);
});

test("canopy travel, protected same-plane exit, re-entry, reseating and resealing", () => {
  let state = craft();
  const step = (command: SnubIntent) => {
    state = stepSnub(fit, state, command).state;
  };
  step(human("stand"));
  expect(stepSnub(fit, state, burn).impulseNs).toBe(0);
  state.pilot!.position = [1.35, 1.5];
  step(human("cross"));
  expect(state.pilot!.mode).toBe("deck");
  for (let i = 0; i < 20; i++) {
    step(human("open"));
    expect(stepSnub(fit, state, burn).impulseNs).toBe(0);
  }
  expect(state.angle).toBe(72);
  step(human("cross"));
  expect(state.pilot!.mode).toBe("eva");
  expect(state.pilot!.position).toEqual([1.35, 1.5]);
  step(human("cross"));
  expect(state.pilot!.mode).toBe("eva");
  state.pilot!.position = [1, 1.5];
  step(human("cross"));
  expect(state.pilot!.mode).toBe("deck");
  step(human("sit"));
  expect(state.pilot!.mode).toBe("deck");
  state.pilot!.position = [0, 1.5];
  step(human("sit"));
  expect(state.pilot!.mode).toBe("seated");
  expect(stepSnub(fit, state, burn).impulseNs).toBe(0);
  for (let i = 0; i < 20; i++) step(human("close"));
  expect(state.angle).toBe(0);
  expect(state.vented).toBe(true);
  expect(state.pilot!.suit.oxygenLitres).toBeLessThan(60);
  expect(state.pilot!.suit.powerJ).toBeLessThan(50_000);
  expect(evaExposureKind(state.pilot!.suit)).toBe("none");
  expect(stepSnub(fit, state, burn).impulseNs).toBeGreaterThan(0);
});

test("no safe vent or crossing without intact gear, charge and oxygen. A dead bus cannot raise the canopy", () => {
  for (const change of [
    { suitReady: false },
    { powerJ: 0 },
    { oxygenLitres: 0 },
    { helmetSealed: false },
    { sealIntegrity: 0 },
  ]) {
    const state = craft();
    Object.assign(state.pilot!.suit, change);
    expect(stepSnub(fit, state, human("open")).state.angle).toBe(0);
    state.pilot!.mode = "deck";
    state.pilot!.position = [1.35, 1.5];
    expect(
      stepSnub(fit, { ...state, angle: 72 }, human("cross")).state.pilot!.mode,
    ).toBe("deck");
  }
  expect(
    stepSnub(fit, { ...craft(), offline: ["bus"] }, human("open")).state.angle,
  ).toBe(0);
});
