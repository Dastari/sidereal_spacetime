import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { MachineState, type MachineSignals } from "../machine-state";
import type { Playback } from "../orbital-motion";
import type { StationMachineRow } from "../station-machines";

/** Station power and the load of the reactor on this particular platform.
 * Damage, overload and a hoist job have no station projection yet. */
export function plantDrive() {
  const signals: MachineSignals = {};
  const controls: Playback = {
    state: "running",
    paused: false,
    machines: new Map([["", signals]]),
  };
  const sample = new MachineState();
  let turn = 0;
  return {
    sample,
    get turn() {
      return turn;
    },
    advance(
      dark: boolean,
      reactor: StationMachineRow | undefined,
      dt: number,
      still: boolean,
    ) {
      controls.paused = still || !Number.isFinite(dt);
      controls.state = dark || reactor?.running === false ? "off" : "running";
      signals.load = reactor?.load;
      sample.advance(controls, undefined, controls.paused ? 0 : dt);
      if (!controls.paused) turn += Math.min(0.1, dt) * sample.open * 10;
    },
  };
}

/** Authored local joint poses, shared by the station and the art review.
 * Crane travel, swing and rope lengths come directly from craneNow in game. */
export function plantJoint(key: string, state: MachineState, turn: number) {
  const { phase, damage, speed, open } = state;
  const failed = phase === "broken";
  const heat =
    phase === "overloaded" &&
    /^(bus|contact|coolant|drive|winch|slew_drive)/.test(key);
  let visible = true;
  let motion = Matrix.Identity();
  if (key === "burnt") visible = failed;
  else if (
    failed &&
    /^(breaker|meter0-|service_hatch0|impeller_0|contact0|glass0|bus0)/.test(
      key,
    )
  )
    visible = false;
  else if (key.startsWith("meter")) {
    visible = speed > 0;
    const column = Number(key.at(-1)),
      bay = Number(key[5]);
    const pulse = Math.sin(
      turn * (0.96 + column * 0.09) + column * 1.73 + bay * 2.4,
    );
    motion = Matrix.Scaling(
      1,
      Math.max(0.01, speed * (0.68 + 0.24 * pulse) + open * 0.08),
      1,
    );
  } else if (key === "gauge") visible = speed > 0;
  else if (key.startsWith("impeller") || key === "slew_drive")
    motion = Matrix.RotationY(turn);
  else if (key.startsWith("contact"))
    motion = Matrix.RotationX(0.46 * (1 - speed) + 0.23 * damage);
  else if (key.startsWith("service_hatch"))
    motion = Matrix.RotationX(0.08 * open + 0.62 * damage);
  else if (key === "winch" || key === "drive") motion = Matrix.RotationZ(-turn);
  else if (key === "grab")
    motion = Matrix.RotationY(0.45 * damage).multiply(
      Matrix.RotationZ(-0.2 * damage),
    );
  return { visible, heat, motion };
}
