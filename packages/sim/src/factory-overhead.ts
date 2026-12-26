/** Player assemblies, in the same local metres as the rest of a production line.
 * A walk always comes with an open stair end and a landing, never a loose rail. */
import type { Crane, Gantry } from "@sidereal/content/gantry";
import {
  craneMaterials,
  gantryMaterials,
} from "@sidereal/content/gantry-materials";
import type { StationPoint, StationRect } from "@sidereal/content/station-plan";
import type { FactoryLayout } from "./conveyor-layout";
import { machinePorts } from "./conveyor-layout";
import { laneIds } from "./factory";
import type { CraneRun } from "./crane-work";

export const OVERHEAD = ["bridge", "jib", "walk", "stairs"] as const;
export type OverheadKind = (typeof OVERHEAD)[number];
export const isOverhead = (kind: string): kind is OverheadKind =>
  OVERHEAD.some((k) => k === kind);
export type Assembly = Crane | Gantry;
export function assembly(
  kind: OverheadKind,
  id: string,
  x = 0,
  y = 0,
  turn = 0,
): Assembly {
  const base = { id, room: "line", wing: "ship", deck: 0 };
  if (kind === "jib") return { ...base, kind, at: [x + 0.5, y + 0.5] };
  if (kind === "bridge")
    return {
      ...base,
      kind,
      field: [x - 3, y - 3, x + 3, y + 3],
      along: turn % 2 ? "y" : "x",
    };
  const wide = kind === "stairs" ? 2 : 1,
    run = wide * 2;
  // Anchor the first tile of grating. The stair descends behind it.
  const point = (a: number, b: number): StationPoint => {
    for (let i = 0; i < turn; i++) [a, b] = [1 - b, a];
    return [x + a, y + b];
  };
  const rect = (a: number, b: number): StationRect => {
    const [l, s] = point(a, 0),
      [r, t] = point(b, wide);
    return [Math.min(l, r), Math.min(s, t), Math.max(l, r), Math.max(s, t)];
  };
  return {
    ...base,
    heightM: 3,
    floors: [rect(0, 3)],
    stairs: [
      {
        kind: wide === 1 ? "steep" : "stair",
        rect: rect(-run, 0),
        up: (["e", "n", "w", "s"] as const)[turn]!,
      },
    ],
    legs: [point(2.8, 0.2), point(2.8, wide - 0.2)],
  };
}
export const assemblyKind = (a: Assembly): OverheadKind =>
  "kind" in a
    ? a.kind === "bridge"
      ? "bridge"
      : "jib"
    : a.stairs[0]!.kind === "steep"
      ? "walk"
      : "stairs";
export const assemblyBill = (kind: OverheadKind) => {
  const a = assembly(kind, "");
  return "kind" in a ? craneMaterials(a) : gantryMaterials(a);
};
export const box = ([x0, y0, x1, y1]: StationRect) => ({ x0, y0, x1, y1 });
export function footprint(a: Assembly) {
  if ("kind" in a) {
    if (a.field) return box(a.field);
    const [x, y] = a.at!;
    return box([x - 0.5, y - 0.5, x + 0.5, y + 0.5]);
  }
  const {
    rect: [x, y, u, v],
    up,
  } = a.stairs[0]!;
  return box([
    x - Number(up === "e"),
    y - Number(up === "n"),
    u + Number(up === "w"),
    v + Number(up === "s"),
  ]);
}
export function supports(a: Assembly) {
  if ("kind" in a) return a.at ? [footprint(a)] : [];
  return (a.legs ?? []).map(([x, y]) =>
    box([x - 0.18, y - 0.18, x + 0.18, y + 0.18]),
  );
}
export const cranesOf = (layout: FactoryLayout) =>
  layout.overhead?.filter((a): a is Crane => "kind" in a) ?? [];
export const walksOf = (layout: FactoryLayout) =>
  layout.overhead?.filter((a): a is Gantry => "floors" in a) ?? [];
export function overheadAt(layout: FactoryLayout, x: number, y: number) {
  return layout.overhead?.find((a) =>
    [footprint(a), ...("floors" in a ? a.floors.map(box) : [])].some(
      (b) => x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1,
    ),
  );
}
export type CraneJob = {
  from: string;
  to: string;
  keep: number;
  goods: string;
};
export type LineCrane = {
  id: string;
  run: CraneRun;
  note: string;
  job?: CraneJob;
  on: boolean;
};
export const readCranes = (json?: string): LineCrane[] =>
  json
    ? JSON.parse(json, (key, v) => (key.endsWith("Micros") ? BigInt(v) : v))
    : [];
export function machineEnds(layout: FactoryLayout) {
  return layout.machines.flatMap((m, i) => {
    const lanes = laneIds(m);
    return (machinePorts(m) ?? [])
      .filter((p) => p.direction === "in")
      .map((p, n) => ({
        id: "input:" + m.id + ":" + p.name,
        lane: lanes[n % lanes.length]!,
        machine: m,
        index: i,
        port: n,
        at: [p.fx / 2, p.fy / 2] as StationPoint,
      }));
  });
}
