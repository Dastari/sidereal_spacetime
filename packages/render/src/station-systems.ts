import { createMixer } from "./sound-engine";
import type { StationLayout } from "@sidereal/content/station-layout";
import {
  createConveyorLane,
  stepConveyorLane,
  enqueueConveyorParcel,
  type ConveyorLaneState,
} from "@sidereal/sim/station-conveyor";

export type TerminalMode = "normal" | "hold" | "blocked" | "outage";
export type FlightState =
  "Boarding" | "Sealed" | "Opening" | "Closing" | "Standby";

export function gateStep(
  open: number,
  request: boolean,
  powered: boolean,
  delta: number,
) {
  const target = request ? 1 : 0;
  const step = powered ? Math.max(0, delta) / 1.8 : 0;
  const fraction =
    Math.abs(target - open) <= step
      ? target
      : open + Math.sign(target - open) * step;
  const status: FlightState = !powered
    ? "Standby"
    : fraction === 1
      ? "Boarding"
      : fraction === 0
        ? "Sealed"
        : request
          ? "Opening"
          : "Closing";
  return { fraction, status, lift: fraction * fraction * (3 - 2 * fraction) };
}

/** The studio runs the same deterministic belt as the simulation. An outbound
 * sample returns to the supply queue only after an actual unload event. */
export function terminalSimulation(plan: StationLayout) {
  const parcelIds = new Map<number, string>();
  const lanes = [
    ...new Set(plan.pieces.filter((p) => p.part === "belt").map((p) => p.y)),
  ].map((y) => {
    const lane = createConveyorLane({
      laneId: "inbound-" + y,
      freightBays: plan.freightWidth / 4,
    });
    const parcels = plan.pieces
      .flatMap((p, index) => {
        if (p.part !== "parcel" || p.y !== y + 1) return [];
        const id = lane.laneId + "-" + index;
        parcelIds.set(index, id);
        return [{ id, centerM: p.x, moving: true }];
      })
      .sort((a, b) => b.centerM - a.centerM);
    return { y, state: { ...lane, parcels } as ConveyorLaneState, count: 0 };
  });
  let gate = gateStep(0, false, true, 0);
  const tick = (mode: TerminalMode, boarding: boolean, dt: number) => {
    const powered = mode !== "outage";
    gate = gateStep(gate.fraction, boarding, powered, dt);
    for (const lane of lanes) {
      const step = stepConveyorLane(
        lane.state,
        {
          powered,
          obstructed: mode === "hold",
          downstreamFull: mode === "blocked",
        },
        dt,
      );
      lane.state = step.state;
      for (const cargo of step.unloaded) {
        const entry = enqueueConveyorParcel(lane.state, { id: cargo.id });
        if (!entry.ok) throw Error(entry.message);
        lane.state = entry.state;
        lane.count++;
      }
    }
    return gate;
  };
  return { lanes, parcelIds, tick };
}

/** Created only by the studio sound button. The motor follows actual leaf
 * travel. Muting or closing the studio releases this context and its nodes. */
export function terminalAudio() {
  const context = new AudioContext();
  const { buses } = createMixer(context);
  const tone = (frequency: number, type: OscillatorType) => {
    const oscillator = context.createOscillator(),
      level = context.createGain();
    oscillator.type = type;
    oscillator.frequency.value = frequency;
    level.gain.value = 0;
    oscillator.connect(level).connect(buses.effects);
    oscillator.start();
    return level.gain;
  };
  const supply = tone(108, "triangle"),
    drive = tone(73, "sawtooth"),
    chime = tone(659, "sine");
  let previous: FlightState | undefined;
  return {
    update(status: FlightState) {
      if (previous === status) return;
      const now = context.currentTime;
      const moving = status === "Opening" || status === "Closing";
      supply.setTargetAtTime(status === "Standby" ? 0 : 0.012, now, 0.09);
      drive.setTargetAtTime(moving ? 0.011 : 0, now, 0.04);
      if (previous === "Opening" && status === "Boarding") {
        chime.setTargetAtTime(0.028, now, 0.009);
        chime.setTargetAtTime(0, now + 0.07, 0.125);
      }
      previous = status;
    },
    dispose() {
      void context.close();
    },
  };
}
