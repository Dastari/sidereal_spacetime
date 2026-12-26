import { REACTOR_START_S } from "./machine-lamps";
import type { Playback, StoreCharge } from "./orbital-motion";

/** Only set a signal when the corresponding projection is available. */
export interface MachineSignals {
  load?: number;
  overheated?: boolean;
  loading?: boolean;
  empty?: boolean;
  blocked?: boolean;
  waiting?: boolean;
  hit?: boolean;
  collapsed?: boolean;
}

export type MachinePhase =
  | "off"
  | "starting"
  | "idle"
  | "working"
  | "overloaded"
  | "damaged"
  | "broken"
  | "repaired";
const unit = (value: number) =>
  Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;

/** One mutable sample per mount. No per-frame copies of signals, meshes or materials.
 * First sight adopts the observed state. Only observed changes animate a start or repair. */
export class MachineState {
  phase: MachinePhase = "off";
  damage = 0;
  load = 0;
  speed = -1;
  open = 0;
  charge?: StoreCharge;
  signals?: MachineSignals;
  measuredLoad = false;
  private repair = 0;

  advance(
    controls: Playback,
    mount: string | undefined,
    delta: number,
    generator = false,
    // The ship projects generation load but no coolant flow reading.
    cooling = false,
  ) {
    const key = mount ?? "";
    const instrument = controls.instruments?.get(key);
    this.measuredLoad = instrument?.load !== undefined;
    const signals = (this.signals = controls.machines?.get(key));
    this.charge = controls.charge?.get(key);
    const fault = controls.mountFaults?.get(key);
    const damage = unit(
      controls.damage?.get(key) ??
        (fault === "damaged" || controls.state === "damaged" ? 0.5 : 0),
    );
    const broken = damage >= 1;
    const off =
      broken ||
      controls.state === "off" ||
      controls.supply === 0 ||
      fault === "off" ||
      signals?.collapsed ||
      (generator &&
        !(controls.generators?.get(key) ?? controls.generating !== false));
    const hot =
      instrument?.overloaded ??
      (instrument?.heat !== undefined
        ? instrument.heat >= 1
        : (signals?.overheated ?? controls.state === "overload"));
    const busy =
      controls.activeMounts?.has(key) ||
      controls.state === "firing" ||
      signals?.loading ||
      this.charge?.charging;
    const target =
      off || signals?.waiting || signals?.blocked
        ? 0
        : hot && !instrument
          ? 1
          : unit(
              instrument?.load ??
                signals?.load ??
                (busy
                  ? 1
                  : generator
                    ? (controls.load ?? 0.25)
                    : cooling
                      ? (controls.load ?? 0)
                      : 0),
            );
    const snap = this.speed < 0 || controls.paused;
    const dt = Math.min(0.1, Math.max(0, delta));
    if (this.damage > 0 && !damage) this.repair = 0.65;
    else if (!controls.paused) this.repair = Math.max(0, this.repair - dt);
    const last = this.speed,
      was = this.damage,
      before = this.load;
    this.damage = damage;
    this.speed =
      snap || broken
        ? Number(!off)
        : unit(last + (off ? -dt : dt) / REACTOR_START_S);
    this.load = snap
      ? target
      : before + Math.max(-dt * 2.5, Math.min(dt * 2.5, target - before));
    this.open = this.speed * (0.15 + 0.85 * this.load) * (1 - 0.6 * damage);
    this.phase = broken
      ? "broken"
      : off
        ? "off"
        : damage
          ? "damaged"
          : this.repair
            ? "repaired"
            : hot
              ? "overloaded"
              : this.speed < 1
                ? "starting"
                : target
                  ? "working"
                  : "idle";
    return last !== this.speed || was !== damage || before !== this.load;
  }
}
