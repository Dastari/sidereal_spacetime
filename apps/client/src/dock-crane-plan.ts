import type { ServiceRow } from "@sidereal/canvas-ui/service-window";
import type { DbConnection } from "@sidereal/net";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
} from "@sidereal/sim/cargo-containers";
import {
  STATION_CARGO,
  type DockTarget,
  type FloorCrate,
  dockTrip,
  CARGO_WAIT_TEXT,
  type CargoWait,
} from "@sidereal/sim/station-cargo";
import { serverSeconds } from "./station-docking";
type Db = DbConnection["db"];
type Order = NonNullable<
  ReturnType<Db["ownStationCargo"]["containerId"]["find"]>
>;
type Slots = Extract<ServiceRow, { kind: "slots" }>;
export type DockFloor = {
  stationId: string;
  shipId: string;
  load: boolean;
  targets: DockTarget[];
};
export function queueStage(db: Db, c: Order) {
  if (c.place === "stowing") return "Set down · parking hook";
  if (!c.released) return "Returning";
  if (c.note) return CARGO_WAIT_TEXT[c.note as CargoWait] || "Waiting";
  if (c.place === "lift") return "On the goods lift";
  if (c.place !== "beam") return "Waiting";
  const job = db.visibleStationCargo.containerId.find(c.containerId);
  if (!job?.craneSpeed) return "In the tractor beam";
  if (!job.heading) return "Paused";
  const time =
    job.atSeconds +
    job.heading *
      (serverSeconds([job.markMicros]) - Number(job.markMicros) / 1e6);
  const trip = dockTrip(job);
  const frame = trip.frame(time);
  if (c.load) {
    if (time >= trip.free) return "Lowering hook";
    if (frame.beam) return "Handed over to beam";
    if (frame.part === "release") return "Gripping";
    if (frame.part === "down") return "Lifting";
    return "On the hook";
  }
  if (time >= trip.free) return "Set down";
  if (frame.part === "release") return "Setting down";
  if (frame.beam)
    return time < trip.reach ? "In the tractor beam" : "Handing over to hook";
  return frame.part === "up" ? "Lifting" : "On the hook";
}
const sizeOf = (c: FloorCrate) =>
  cargoFootprintForRotation(cargoContainerSpec(c.sizeClass)!, c.quarterTurns)!;

/** Only already visible floor placements. A stationary crate never opens a
 * storage window or gives this preview access to another player's items. */
function occupied(db: Db, plan: DockFloor) {
  const deck = plan.targets[0]!.deckId;
  if (plan.load)
    return [...db.ownShipCargoContainers.iter()].filter(
      (c) =>
        c.shipId === plan.shipId &&
        c.deckId === deck &&
        cargoContainerSpec(c.sizeClass)?.mountKind === "floor",
    );
  return [...db.visibleStationCargo.iter()]
    .filter((c) => c.stationId === plan.stationId && c.place !== "lift")
    .map((c) => ({
      x: c.slotX,
      y: c.slotY,
      quarterTurns: c.slotTurns,
      sizeClass: c.sizeClass,
    }));
}
export function createDockPlan(
  db: Db,
  plan: DockFloor,
  label: (id: string) => string,
  changed: () => void,
) {
  const { targets, load } = plan;
  const [x0, y0, x1, y1] = targets[0]!.grid;
  let current = targets.find((t) => !t.reason)?.id ?? "",
    warning = "";
  const gap = load ? 0 : STATION_CARGO.landingGapM;
  function problem(t: DockTarget, others: readonly FloorCrate[]) {
    if (t.reason) return t.reason;
    const { width, height } = sizeOf(t);
    if (t.x < x0 || t.y < y0 || t.x + width > x1 || t.y + height > y1)
      return "Outside the grid";
    for (const other of others) {
      if (other === t) continue;
      const size = sizeOf(other);
      if (
        t.x < other.x + size.width + gap &&
        t.x + width + gap > other.x &&
        t.y < other.y + size.height + gap &&
        t.y + height + gap > other.y
      )
        return load ? "That place is taken" : "Leave a metre between crates";
    }
  }
  function select(id: string) {
    current = id;
    warning = "";
    changed();
  }
  function move(t: DockTarget, x: number, y: number, turns: number) {
    const next = { ...t, x, y, quarterTurns: turns };
    current = t.id;
    warning =
      problem(next, [
        ...occupied(db, plan),
        ...targets.filter((o) => o !== t && !o.reason),
      ]) ?? "";
    if (!warning) Object.assign(t, next);
    changed();
  }
  return {
    plan,
    rows(disabled: boolean) {
      const fixed = occupied(db, plan),
        planned = targets.filter((t) => !t.reason);
      const taken = [...fixed, ...planned];
      const slots: Slots = {
        kind: "slots",
        id: load ? "hold-plan" : "quay-plan",
        columns: (x1 - x0) * 2,
        rows: (y1 - y0) * 2,
        selected: current,
        disabled,
        items: [],
        select,
        move(id, x, y) {
          const t = targets.find((t) => t.id === id)!;
          move(t, x0 + x / 2, y1 - y / 2 - sizeOf(t).height, t.quarterTurns);
        },
      };
      for (const c of taken) {
        const { width, height } = sizeOf(c);
        if (c.x >= x1 || c.y >= y1 || c.x + width <= x0 || c.y + height <= y0)
          continue;
        const t = planned.find((t) => t === c);
        slots.items.push({
          id: t?.id ?? "occupied",
          label: t ? label(t.id) : "Occupied",
          fixed: !t,
          x: (c.x - x0) * 2,
          y: (y1 - c.y - height) * 2,
          w: width * 2,
          h: height * 2,
          turns: c.quarterTurns,
          blocked: !!t && !!problem(t, taken),
        });
      }
      const active = planned.find((t) => t.id === current);
      const rows: ServiceRow[] = [
        {
          kind: "heading",
          text: load ? "Ship grid" : "Quay grid",
          trailing: "0.5 m cells",
        },
        {
          kind: "text",
          text: "Drag a crate or tap an empty cell. Grey crates are already here.",
        },
        slots,
      ];
      if (active) {
        rows.push({
          kind: "heading",
          text: label(active.id),
          trailing:
            active.x +
            ", " +
            active.y +
            " m · " +
            active.quarterTurns * 90 +
            "°",
        });
        if (planned.length > 1)
          rows.push({
            kind: "button",
            id: "next",
            text: "Next crate",
            beside: true,
            disabled,
            run() {
              select(
                planned[(planned.indexOf(active) + 1) % planned.length]!.id,
              );
            },
          });
        rows.push({
          kind: "button",
          id: "turn",
          text: "Turn",
          icon: "rotate-ccw",
          beside: true,
          disabled,
          run() {
            const turns = (active.quarterTurns + 1) % 4;
            const size = sizeOf({ ...active, quarterTurns: turns });
            move(
              active,
              Math.min(x1 - size.width, active.x),
              Math.min(y1 - size.height, active.y),
              turns,
            );
          },
        });
      }
      if (warning)
        rows.push({
          kind: "text",
          text: warning + " · Kept the last place",
          tone: "warning",
        });
      let blocked = false;
      for (const t of targets) {
        const reason = problem(t, taken);
        if (!reason) continue;
        blocked = true;
        rows.push({
          kind: "callout",
          id: "refused-" + t.id,
          title: label(t.id),
          detail: reason,
          tone: "danger",
        });
      }
      return { rows, blocked };
    },
  };
}
