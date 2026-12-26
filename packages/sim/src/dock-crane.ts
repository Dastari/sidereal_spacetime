import type {
  StationPlan,
  StationCargoBay,
  StationPoint,
} from "@sidereal/content/station-plan";
import { cargoContainerSpec } from "./cargo-containers";
import type { CratePose } from "./station-cargo";

/** C1 has a clear rail apron and an open north face. A pad or a copied bay with
 * another layout does not acquire a working crane by sharing its berth name. */
export function dockCrane(plan: StationPlan, bay: StationCargoBay) {
  const berth = plan.berths.find((b) => b.id === bay.berth);
  if (
    plan.id !== "keystone" ||
    bay.id !== "C1" ||
    berth?.kind !== "cargo" ||
    berth.at[0] !== 41 ||
    berth.at[1] !== 144 ||
    berth.normal[1] !== 1 ||
    bay.landing.join() !== "20,134,54,143"
  )
    return;
  return {
    id: "C1-crane",
    room: berth.room,
    railY: 139.5,
    grid: [22, 140.5, 52, 142.5] as const,
  };
}

export interface DockRun {
  holdX: number;
  holdY: number;
  holdZ: number;
  holdTurn: number;
  doorX: number;
  doorY: number;
  slotX: number;
  slotY: number;
  slotTurns: number;
  sizeClass: string;
  craneSpeed: number;
}
export type DockPart = "travel" | "grip" | "release" | "up" | "down" | "rest";
export interface DockFrame {
  pose: CratePose;
  hook: StationPoint;
  top: number;
  beam: boolean;
  part: DockPart;
  jaws: StationPoint;
}
const park: StationPoint = [41, 144];
const raised = 2.85;
export const parkedDockHook = { hook: park, top: raised };
export function dockApproachM(sizeClass: string) {
  const spec = cargoContainerSpec(sizeClass)!;
  return Math.max(spec.footprintCellsX, spec.footprintCellsY) / 2;
}

/** Reversible trip. The beam alone enters the hold. It aligns with the open
 * hatch before crossing the hull and hands over outside the rails. The portal
 * travels parallel to the quay before lowering down the chosen clear lane. */
export function dockTrip(row: DockRun) {
  const spec = cargoContainerSpec(row.sizeClass)!;
  const odd = row.slotTurns % 2;
  const x = row.slotX + (odd ? spec.footprintCellsY : spec.footprintCellsX) / 2;
  const y = row.slotY + (odd ? spec.footprintCellsX : spec.footprintCellsY) / 2;
  const high = spec.heightM,
    speed = row.craneSpeed;
  const start: CratePose = {
    x: row.holdX,
    y: row.holdY,
    z: row.holdZ,
    turn: row.holdTurn,
  };
  const hatch: StationPoint = [
    row.doorX,
    row.doorY + dockApproachM(row.sizeClass),
  ];
  const take: StationPoint = [row.doorX, 144];
  const set: StationPoint = [x, y];
  const carry = raised - high;
  const turn = (row.slotTurns * Math.PI) / 2;
  const delta = Math.atan2(
    Math.sin(turn - start.turn),
    Math.cos(turn - start.turn),
  );
  const lift = 0.7,
    approach = lift + 0.35 + Math.abs(hatch[1] - start.y) / 2,
    align = approach + 0.35 + Math.abs(hatch[0] - start.x) / 2;
  const reach = align + 0.5 + (hatch[1] - 144) / 2;
  const down = reach + 0.4 + (raised - high - 0.3) / speed;
  const grip = down + 0.65;
  const up = grip + down - reach;
  const across = up + 0.55 + Math.abs(x - take[0]) / (2 * speed);
  const over = across + 0.55 + (144 - y) / (2 * speed);
  const lowered = over + 0.4 + carry / speed;
  const free = lowered + 0.65;
  const stow = free + lowered - over;
  const seconds =
    stow + 0.55 + Math.hypot(x - park[0], y - park[1]) / (2 * speed);
  function frame(time: number): DockFrame {
    const mix = (a: number, b: number, from: number, to: number) => {
      const u = Math.max(0, Math.min(1, (time - from) / (to - from)));
      return a + (b - a) * u * u * (3 - 2 * u);
    };
    const move = (
      a: StationPoint,
      b: StationPoint,
      from: number,
      to: number,
    ): StationPoint => [mix(a[0], b[0], from, to), mix(a[1], b[1], from, to)];
    const hook: StationPoint =
      time < up
        ? take
        : time < across
          ? move(take, [x, 144], up, across)
          : time < over
            ? move([x, 144], set, across, over)
            : time < stow
              ? set
              : move(set, park, stow, seconds);
    const top =
      time < grip
        ? mix(raised, high + 0.3, reach, down)
        : time < over
          ? mix(high + 0.3, raised, grip, up)
          : time < free
            ? mix(raised, high, over, lowered)
            : mix(high, raised, free, stow);
    const [cx, cy] =
      time < approach
        ? move([start.x, start.y], [start.x, hatch[1]], lift, approach)
        : time < align
          ? move([start.x, hatch[1]], hatch, approach, align)
          : time < grip
            ? move(hatch, take, align, reach)
            : time < free
              ? hook
              : set;
    const z =
      time < grip
        ? mix(start.z, start.z + 0.3, 0, lift) - mix(0, start.z, align, reach)
        : time < free
          ? top - high
          : 0;
    return {
      pose: {
        x: cx,
        y: cy,
        z,
        turn: start.turn + mix(0, delta, align + (reach - align) * 0.55, reach),
      },
      hook,
      top,
      beam: time < grip,
      jaws: [
        (odd ? spec.footprintCellsY : spec.footprintCellsX) *
          (1.17 - mix(0, 0.15, down, grip) + mix(0, 0.15, lowered, free)),
        odd ? spec.footprintCellsX : spec.footprintCellsY,
      ],
      part:
        time < reach
          ? "rest"
          : time < down
            ? "down"
            : time < grip
              ? "grip"
              : time < up
                ? "up"
                : time < over
                  ? "travel"
                  : time < lowered
                    ? "down"
                    : time < free
                      ? "release"
                      : time < stow
                        ? "up"
                        : time < seconds
                          ? "travel"
                          : "rest",
    };
  }
  return { seconds, frame, free, reach, align };
}
