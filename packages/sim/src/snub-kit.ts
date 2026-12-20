/** Private r001 fit and bench proof. No runtime catalogue entry, presence or grants. */
import { buildShipComponentCatalog } from "@sidereal/content/ship-components-source";
import {
  evaEntryThrough,
  evaExitThrough,
  type EvaEntry,
  type EvaShipModel,
  type P2,
} from "./eva";
import {
  evaExposureKind,
  stepEvaSuitResources,
  type EvaSuitResources,
} from "./eva-suit";
import {
  POWER_STEP_SECONDS as dt,
  stepPower,
  type PowerDevice,
} from "./ship-power";

interface Face {
  positionM: number[];
  interface: { type: string; faceM: number[] };
}
interface SnubManifest {
  units: string;
  hinge: {
    part: string;
    axis: number[];
    closedDegrees: number;
    openDegrees: number;
  };
  sockets: Record<string, Face & { normal: number[] }>;
  parts: (Face & { id: string; socket: string })[];
  assemblies: { id: string; parts: string[] }[];
  connections: { from: string; to: string; service: string }[];
}

const slots: Record<string, string> = {
  keel: "datum",
  "flight-seat": "chair",
  canopy: "hinge",
  "service-hatch": "hatch",
  "micro-reactor": "power",
  bus: "service",
  bow: "bow",
  "wing-port": "wing",
  "wing-starboard": "wing",
  "tank-port": "propellant",
  "tank-starboard": "propellant",
  "drive-port": "thruster",
  "drive-starboard": "thruster",
};
const sides = ["port", "starboard"] as const;
const equal = (a: number[], b: number[]) =>
  a.length === b.length && a.every((v, i) => Number.isFinite(v) && v === b[i]);

/** Compile a closed, keyed assembly. No implicit supply from proximity or ownership. */
export function qualifySnubFit(kit: SnubManifest, id: string) {
  const matches = kit.assemblies.filter((a) => a.id === id);
  const hinge = kit.hinge;
  if (
    matches.length !== 1 ||
    kit.units !== "m" ||
    hinge.part !== "canopy" ||
    !equal(hinge.axis, [1, 0, 0]) ||
    hinge.closedDegrees !== 0 ||
    hinge.openDegrees !== 72
  )
    throw Error("Invalid snub assembly or hinge");
  const parts = new Map(kit.parts.map((p) => [p.id, p]));
  if (parts.size !== kit.parts.length) throw Error("Duplicate part definition");
  const installed = new Set<string>();
  for (const name of matches[0].parts) {
    const part = parts.get(name);
    if (!part) throw Error("Unknown snub part");
    const key = part.socket;
    const socket = kit.sockets[key];
    // AI is an optional physical fitting in the service bay. Stock r001 ships have none.
    const type = key === "autopilot" ? "ai-controller" : slots[key];
    const expected =
      key === "bow"
        ? /^bow-(lance|hammer)$/.test(name)
        : key.startsWith("wing-")
          ? name === `wing-${id}-${key.slice(5)}`
          : name === key;
    const normal =
      type === "wing"
        ? [key === "wing-port" ? -1 : 1, 0, 0]
        : type === "thruster"
          ? [0, -1, 0]
          : type === "bow"
            ? [0, 1, 0]
            : [0, 0, 1];
    if (
      !socket ||
      !type ||
      !expected ||
      installed.has(key) ||
      socket.interface.type !== type ||
      part.interface.type !== type ||
      !equal(socket.normal, normal) ||
      socket.positionM.length !== 3 ||
      !equal(socket.positionM, part.positionM) ||
      socket.interface.faceM.length !== 2 ||
      socket.interface.faceM.some((v) => v <= 0) ||
      !equal(socket.interface.faceM, part.interface.faceM)
    )
      throw Error("Invalid snub socket " + key);
    installed.add(key);
  }
  for (const key of Object.keys(slots))
    if (!installed.has(key)) throw Error("Missing snub socket " + key);
  const ai = installed.has("autopilot");
  if (
    ai &&
    (!equal(kit.sockets.autopilot.positionM, [0, -0.625, 0]) ||
      !equal(kit.sockets.autopilot.interface.faceM, [1, 1]))
  )
    throw Error("Invalid service bay AI fitting");
  const loads = ["flight-seat", "canopy", "drive-port", "drive-starboard"];
  if (ai) loads.push("autopilot");
  const required = new Set([
    "power:micro-reactor:bus",
    ...loads.map((name) => "power:bus:" + name),
    ...sides.map((side) => `propellant:tank-${side}:drive-${side}`),
  ]);
  for (const link of kit.connections) {
    if (!required.delete([link.service, link.from, link.to].join(":")))
      throw Error("Invalid or duplicate snub connection");
  }
  if (required.size) throw Error("Incomplete snub services");
  const seatY = kit.sockets["flight-seat"].positionM[1];
  const entries: EvaEntry[] = sides.map((side) => {
    const x = kit.sockets["wing-" + side].positionM[0],
      sign = Math.sign(x);
    return {
      id: side,
      componentId: "canopy",
      airlock: false,
      room: null,
      normal: [sign, 0],
      along: [0, 1],
      hatch: [x, seatY],
      inside: [x - sign * 0.5, seatY],
      outside: [x + sign * 0.5, seatY],
      clearHalfM: 0.6,
    };
  });
  // Same-plane crossing at the two boarding grips. Only doorway geometry is used here.
  const passage: EvaShipModel = {
    entries,
    airlocks: entries,
    hull: [],
    radiusM: 0,
  };
  const seat: P2 = [kit.sockets["flight-seat"].positionM[0], seatY];
  return { ai, seat, openDegrees: hinge.openDegrees, passage };
}

type Fit = ReturnType<typeof qualifySnubFit>;
export interface SnubState {
  reactorJ: number;
  running: boolean;
  fuelL: Record<(typeof sides)[number], number>;
  offline: readonly string[];
  angle: number;
  vented: boolean;
  pilot: {
    characterId: string;
    connected: boolean;
    alive: boolean;
    hasAccess: boolean;
    mode: "seated" | "deck" | "eva";
    position: P2;
    suit: EvaSuitResources & { suitReady: boolean };
  } | null;
}
export type SnubIntent =
  | {
      source: "pilot";
      characterId: string;
      action: "burn" | "open" | "close" | "stand" | "sit" | "cross";
      walk?: P2;
    }
  | { source: "module"; action: "burn"; installation: "autopilot" };

// Provisional SM ratings for the 20 Hz bench. Stored reactor energy is explicit,
// separate from the consumable propellant at each drive. No free cold start.
const components = buildShipComponentCatalog().components;
const drive = components.find((c) => c.id === "ion-drive.sm")!;
const reactor = components.find((c) => c.id === "reactor.sm")!;
const controller = components.find((c) => c.id === "computer-core.sm")!;

function power(fit: Fit, state: SnubState, burn: boolean, moving: boolean) {
  const devices: PowerDevice[] = [];
  const add = (id: string, demandW: number, priority: number) => {
    devices.push({
      id,
      definition: id,
      demandW,
      priority,
      alive: !state.offline.includes(id),
      capacityJ: 0,
      chargeW: 0,
      dischargeW: 0,
      generationW:
        id === "micro-reactor"
          ? Math.min(reactor.power.generationKw * 1000, state.reactorJ / dt)
          : 0,
      idleW: id === "micro-reactor" ? reactor.power.idleKw * 1000 : 0,
    });
  };
  add("micro-reactor", 0, 0);
  add("flight-seat", 500, 1);
  add("canopy", moving ? 1000 : 100, 1);
  if (fit.ai) add("autopilot", controller.power.activeKw * 1000, 1);
  for (const side of sides)
    add(
      "drive-" + side,
      1000 * (burn ? drive.power.activeKw : drive.power.idleKw),
      2,
    );
  const members = state.offline.includes("bus")
    ? ["micro-reactor"]
    : devices.map((d) => d.id);
  return stepPower(
    devices,
    [{ channel: "power", members }],
    [
      {
        id: "micro-reactor",
        uuid: "micro-reactor",
        energyJ: 0,
        running: state.running,
      },
    ],
  );
}

/** Consume one command against current server facts. No retained thrust or implicit boarding grant.
 * Only demonstrates the protected EVA path. Live unsafe crossings use the world's exposure rules. */
export function stepSnub(fit: Fit, state: SnubState, intent?: SnubIntent) {
  if (
    [state.reactorJ, state.fuelL.port, state.fuelL.starboard, state.angle].some(
      (n) => !Number.isFinite(n) || n < 0,
    ) ||
    state.angle > fit.openDegrees
  )
    throw Error("Invalid snub resources or pose");
  const pilot = state.pilot;
  const atSeat =
    pilot &&
    Math.hypot(
      pilot.position[0] - fit.seat[0],
      pilot.position[1] - fit.seat[1],
    ) <= 0.35;
  const human =
    intent?.source === "pilot" &&
    pilot &&
    pilot.characterId !== "" &&
    pilot.characterId === intent.characterId &&
    pilot.connected &&
    pilot.alive &&
    pilot.hasAccess;
  const action = human ? intent.action : undefined;
  const healthy = (key: string) => !state.offline.includes(key);
  const online = healthy("bus") && healthy("keel") && healthy("canopy");
  const authority =
    intent?.source === "module"
      ? fit.ai &&
        intent.installation === "autopilot" &&
        healthy("autopilot") &&
        !pilot
      : human && atSeat && pilot.mode === "seated" && healthy("flight-seat");
  const fuel = drive.fluids.fuelActiveLps * dt;
  const burn =
    online &&
    authority &&
    intent?.action === "burn" &&
    state.angle === 0 &&
    sides.every(
      (s) =>
        healthy("drive-" + s) && healthy("tank-" + s) && state.fuelL[s] >= fuel,
    );
  const moving =
    online &&
    pilot?.mode !== "eva" &&
    (action === "open" || action === "close");
  const solved = power(fit, state, !!burn, moving);
  const powered = online && solved.supply.canopy === 1;
  const firing =
    burn &&
    powered &&
    solved.supply[intent.source === "module" ? "autopilot" : "flight-seat"] ===
      1 &&
    sides.every((s) => solved.supply["drive-" + s] === 1);
  const next: SnubState = {
    ...state,
    reactorJ: Math.max(
      0,
      state.reactorJ -
        solved.networks.reduce((n, row) => n + row.generationJ, 0),
    ),
    running: solved.devices.find((d) => d.id === "micro-reactor")!.running,
    fuelL: { ...state.fuelL },
  };
  if (firing) for (const side of sides) next.fuelL[side] -= fuel;
  if (pilot) {
    const exposed =
      pilot.mode === "eva" ||
      state.vented ||
      state.angle > 0 ||
      action === "open";
    const suit = exposed
      ? {
          ...pilot.suit,
          ...stepEvaSuitResources(pilot.suit, {
            dt,
            mode: "free",
            allocation: {
              achieved: { fx: 0, fy: 0, torque: 0 },
              throttles: [],
            },
          }),
        }
      : pilot.suit;
    const safe = evaExposureKind(suit) === "none";
    next.pilot = { ...pilot, suit };
    if (moving && powered && (action === "close" || safe))
      next.angle = Math.min(
        fit.openDegrees,
        Math.max(
          0,
          Math.round(
            (state.angle +
              (action === "open" ? 1 : -1) * fit.openDegrees * dt) *
              1000,
          ) / 1000,
        ),
      );
    if (
      pilot.mode === "seated" &&
      (action === "stand" ||
        !atSeat ||
        !pilot.hasAccess ||
        !pilot.alive ||
        !pilot.connected ||
        !healthy("flight-seat"))
    )
      next.pilot.mode = "deck";
    if (
      action === "sit" &&
      pilot.mode === "deck" &&
      powered &&
      solved.supply["flight-seat"] === 1 &&
      atSeat
    )
      next.pilot.mode = "seated";
    if (
      intent?.source === "pilot" &&
      action === "cross" &&
      state.angle === fit.openDegrees &&
      safe &&
      healthy("canopy")
    ) {
      const open = new Set(fit.passage.entries.map((e) => e.id));
      if (
        pilot.mode === "deck" &&
        evaExitThrough(fit.passage, pilot.position, intent.walk ?? [0, 0], open)
      )
        next.pilot.mode = "eva";
      if (
        pilot.mode === "eva" &&
        evaEntryThrough(fit.passage, pilot.position, open)
      )
        next.pilot.mode = "deck";
    }
  }
  // The stock kit has no air plant. Closing the canopy cannot refill a vented cabin.
  next.vented = state.vented || state.angle > 0 || next.angle > 0;
  return {
    state: next,
    impulseNs: firing ? 2 * drive.propulsion!.thrustKn * 1000 * dt : 0,
  };
}
