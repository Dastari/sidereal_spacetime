import { Quaternion } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { PlantStatus } from "@sidereal/sim/factory-floor";
import { MachineState, type MachineSignals } from "../machine-state";
import type { Playback } from "../orbital-motion";

// Federation is the authored colour. The enamel, ribs and frame are the
// same across a run, even when adjacent machines are in different states.
const paints: Record<string, number[][]> = {
  industrial: [
    [0.55, 0.36, 0.05],
    [0.07, 0.07, 0.075],
    [0.038, 0.04, 0.043],
  ],
  aurelian: [
    [0.58, 0.52, 0.68],
    [0.05, 0.025, 0.1],
    [0.16, 0.07, 0.26],
  ],
  crystalline: [
    [0.24, 0.098, 0.49],
    [0.031, 0.43, 0.52],
    [0.052, 0.163, 0.196],
  ],
  riftjack: [
    [0.361, 0.074, 0.03],
    [0.109, 0.027, 0.031],
    [0.091, 0.078, 0.087],
  ],
};
export function paintMachine(m: PBRMaterial, theme: string) {
  const rgb = paints[theme]?.[["Enamel", "Trim", "Gunmetal"].indexOf(m.name)];
  if (rgb) m.albedoColor.set(rgb[0]!, rgb[1]!, rgb[2]!);
}

/** Adapt authoritative plant status and HP to shared machinery playback.
 * The GLB clips own the production stroke, including its inter-lane offset.
 * Only joint transforms change here, so the line can still batch by paint. */
export function factoryMotion(root: TransformNode, id: string) {
  const signals: MachineSignals = {};
  const damage = new Map<string, number>();
  const controls: Playback = {
    state: "running",
    paused: false,
    machines: new Map([[id, signals]]),
    damage,
  };
  const state = new MachineState();
  let last: number | undefined;
  const joints = root
    .getDescendants()
    .filter(
      (node): node is TransformNode =>
        /^GEO-(blocked|overheat|broken|service hatch|tap stream|furnace collar|weld arm -?1|ram|stem|pressure wheel|condenser|reflux wheel|reflux pump|portal carriage|tool dial \d|quill|counter quill|spray|spindle(?: -?1)?|cross slide|seed index|lap|lap feed -?1|tow spools|nip roller\d|cure blower(?: -?1)?)(?:_\d+)?$/.test(
          node.name,
        ) && "scaling" in node,
    )
    .map((node) => ({
      node,
      part: node.name.slice(4).replace(/_\d+$/, ""),
      rest: node.position.clone(),
    }));
  const gantry = joints.some(({ part }) => part === "portal carriage");
  return {
    state,
    advance(
      seconds: number,
      status: PlantStatus,
      lost?: number,
      overheated = false,
    ) {
      const dt = last === undefined ? 0 : seconds - last;
      last = seconds;
      signals.load = status === "working" ? 1 : 0;
      signals.blocked = status === "blocked";
      signals.waiting = status === "starved";
      // A cooling stoppage on its own does not say that a plant has overheated.
      signals.overheated = overheated;
      damage.set(id, lost ?? (status === "damaged" ? 0.5 : 0));
      controls.state =
        status === "off" || status === "power" ? "off" : "running";
      state.advance(controls, id, dt);
    },
    pose(seconds: number, progress: number) {
      const phase = state.phase;
      const broken = phase === "broken",
        off = phase === "off" || broken,
        hot = phase === "overloaded",
        hurt = phase === "damaged";
      const active = phase === "working" || hot;
      for (const { node, part, rest } of joints) {
        switch (part) {
          case "blocked":
            node.scaling.setAll(!off && signals.blocked ? 1 : 0);
            break;
          case "overheat":
            node.scaling.setAll(hot ? 1 : 0);
            break;
          case "broken":
            node.scaling.setAll(broken ? 1 : 0);
            break;
          case "service hatch":
            node.scaling.setAll(broken ? 0 : 1);
            node.rotationQuaternion ??= Quaternion.Identity();
            Quaternion.RotationYawPitchRollToRef(
              0,
              hurt ? -0.93 : 0,
              0,
              node.rotationQuaternion,
            );
            break;
          case "ram":
          case "stem":
            if (phase !== "working" && phase !== "starting") {
              const travel = part === "ram" ? 0.21 : 0.149;
              node.position.y =
                rest.y -
                travel *
                  (broken
                    ? 1
                    : hurt
                      ? 0.62
                      : hot
                        ? 0.4 + 0.12 * Math.sin(8 * seconds)
                        : 0);
            }
            break;
          case "spray":
            node.scaling.setAll(active ? 1 : 0);
            break;
          case "portal carriage":
          case "tool dial 0":
          case "tool dial 1":
          case "quill":
          case "counter quill":
          case "spindle":
          case "spindle -1":
          case "spindle 1":
          case "cross slide":
          case "lap":
          case "lap feed 1":
          case "seed index":
          case "tow spools":
          case "nip roller0":
          case "cure blower":
          case "cure blower 1":
            node.scaling.setAll(broken ? 0 : 1);
            break;
          case "pressure wheel":
          case "reflux wheel":
          case "reflux pump":
          case "condenser":
            node.scaling.setAll(broken ? 0 : 1);
            if (hurt || hot) {
              const a = hot ? seconds * 6 : 0.18 * Math.sin(seconds * 4);
              node.rotationQuaternion ??= Quaternion.Identity();
              Quaternion.RotationYawPitchRollToRef(
                part === "condenser" ? 0 : a,
                part === "condenser" ? a : 0,
                0,
                node.rotationQuaternion,
              );
            }
            break;
          case "tap stream":
            node.scaling.setAll(active ? 1 : 0);
            if (active)
              node.scaling.y = 0.25 + 0.75 * Math.sin(progress * Math.PI);
            break;
          case "furnace collar":
            node.scaling.setAll(broken ? 0 : 1);
            if (hot) {
              node.rotationQuaternion ??= Quaternion.Identity();
              Quaternion.RotationYawPitchRollToRef(
                seconds * 3.4,
                0,
                0,
                node.rotationQuaternion,
              );
            }
            break;
          case "weld arm 1":
          case "weld arm -1": {
            const right = part === "weld arm 1";
            node.scaling.setAll(broken && right ? 0 : 1);
            node.position.copyFrom(rest);
            if (phase === "working") break;
            const fall =
              hurt && right && !gantry
                ? 0.95 + 0.046 * Math.sin(seconds * 7)
                : 0;
            const park = off
              ? -0.87
              : signals.waiting
                ? -0.58
                : signals.blocked
                  ? 0.29
                  : hot
                    ? 0.28 * Math.sin(seconds * 8)
                    : -0.87 + 0.64 * state.speed;
            node.rotationQuaternion ??= Quaternion.Identity();
            Quaternion.RotationYawPitchRollToRef(
              gantry ? park * 0.27 : park,
              fall,
              0,
              node.rotationQuaternion,
            );
            node.position.y += 0.806 * (1 - Math.cos(fall));
            node.position.z -= 0.806 * Math.sin(fall);
            break;
          }
        }
      }
    },
  };
}
