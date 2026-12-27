/** What else works aboard a ship, for the shared control window (#337): the machines
 * and belts of production, the air of each room and the wired doors. Each row says
 * how it stands and why it stopped; the server's own commands stay the only switches. */
import type { ControlEntry } from "@sidereal/canvas-ui/component-control";
import {
  findBottleneck,
  linkFor,
  MACHINE_STATES,
  SHIP_POWER_STOP,
  type MachineView,
} from "@sidereal/canvas-ui/machines";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import {
  deriveInterior,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import type { DbConnection } from "@sidereal/net";
import { kilowatts } from "@sidereal/sim/component-control";
import { machineCells } from "@sidereal/sim/conveyor-layout";
import {
  createLiveLines,
  type FactoryLineRow,
} from "@sidereal/sim/factory-line-client";
import { machineOfLane } from "@sidereal/sim/factory";
import { recipeOf } from "@sidereal/sim/factory-floor";
import { readStationDeckId } from "@sidereal/sim/station-structure";
import { machineGapM } from "@sidereal/sim/factory-line-designs";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { shipLogicModel } from "@sidereal/sim/ship-logic-model";
import { FIXTURE_REACH_M } from "@sidereal/sim/station-armoury";
import { condition, pressure, type AirReading } from "./atmosphere-service";
import { layoutOf, namedLine } from "./station-factory";

type Db = DbConnection["db"];
type LogicReading =
  ReturnType<Db["visibleShipLogic"]["iter"]> extends Iterable<infer T>
    ? T
    : never;
type Line = ReturnType<ReturnType<typeof namedLine>["read"]>;
const base = {
  figures: [],
  missing: [],
  channels: [],
  switchable: false,
  on: true,
} satisfies Partial<ControlEntry>;

/** Production lines as they stand now, between two messages of the server too. */
export function createShipLines() {
  const live = createLiveLines(manufacturingCatalog()),
    named = new Map<string, ReturnType<typeof namedLine>>();
  let last = performance.now();
  return (rows: readonly FactoryLineRow[], localMs = Date.now()) => {
    const now = performance.now(),
      floors = live.update(rows, localMs, (now - last) / 1000);
    last = now;
    return rows.map((row): [FactoryLineRow, Line] => {
      const liveLine = floors.get(row.id)!,
        { floor } = liveLine;
      let line = named.get(row.id);
      if (line?.floor !== floor)
        named.set(row.id, (line = namedLine(floor, row)));
      const { powered, cooled, plants } = floor.state;
      return [
        row,
        line.read(
          Object.fromEntries(
            Object.keys(plants).map((id) => {
              const output = recipeOf(floor.catalog, plants[id]!)?.output ?? 1;
              return [
                id,
                {
                  aboard: !readStationDeckId(row.deckId),
                  history: liveLine
                    .lastMinute(id)
                    .map((batches) => ({ made: batches * output })),
                  taps: {
                    power: powered,
                    coolant: cooled !== false,
                    fuel: true,
                  },
                },
              ];
            }),
          ),
        ),
      ];
    });
  };
}

/** How a machine stands. One that waits for another machine or a crate on its belt
 * only says so: the row of the belts names the cause, once. */
export function machineStands(
  v: MachineView,
): Pick<ControlEntry, "tone" | "state" | "missing"> {
  const { stop, state, order } = v,
    label = MACHINE_STATES[state].label;
  if (
    state !== "damaged" &&
    state !== "power" &&
    !order?.active &&
    v.remainingMs === undefined
  )
    return { tone: "off", state: "Has no order", missing: [] };
  if (!stop) return { tone: "good", state: label, missing: [] };
  if (stop.tone === "primary")
    return { tone: "off", state: label, missing: [] };
  const fed =
    state === "starved"
      ? v.inputs.every(
          (i) => i.count + i.staged >= i.batch || linkFor(v, "in", i.item.id),
        )
      : state === "full" && linkFor(v, "out", (v.leftover ?? v.output).item.id);
  return fed
    ? { tone: "off", state: stop.title, missing: [] }
    : {
        tone: stop.tone === "danger" ? "danger" : "warning",
        state: label,
        missing: [stop.title, stop.advice],
      };
}

export function productionEntries(
  lines: readonly (readonly [FactoryLineRow, Line])[],
  here: { deckId?: string; x: number; y: number },
  deckOf: (deckId: string) => string,
): ControlEntry[] {
  const names = numbered(
    lines.flatMap(([row, line]) =>
      line.stops.flatMap((stop) =>
        stop.kind === "machine"
          ? [[row.id + "#" + stop.id, stop.name] as const]
          : [],
      ),
    ),
  );
  return lines.flatMap(([row, line]) => {
    const layout = layoutOf(row),
      deck = deckOf(row.deckId);
    const machines = line.stops.flatMap((stop): ControlEntry[] => {
      if (stop.kind !== "machine") return [];
      const cells = machineCells(
          layout.machines.find((m) => m.id === stop.id)!,
        ),
        middle = (at: number[]) => (Math.min(...at) + Math.max(...at) + 1) / 2,
        near =
          here.deckId === row.deckId &&
          machineGapM(layout, stop.id, [here.x - row.x, here.y - row.y]) <=
            FIXTURE_REACH_M;
      const name = names.get(row.id + "#" + stop.id)!;
      // Each lane has a separate order. Its switch must address that same lane.
      return (stop.lanes ?? [stop.view]).map((view, i, lanes): ControlEntry => {
        const { order, history } = view,
          power = view.services.find((s) => s.kind === "power"),
          seconds = history?.length ?? 0,
          made =
            history?.reduce((sum, sample) => sum + (sample.made ?? 0), 0) ?? 0,
          rate = seconds
            ? Math.round((made * 3600) / seconds) + "/h"
            : undefined;
        return {
          ...base,
          ...machineStands(view),
          id: `machine:${row.id}#${view.id}`,
          name: lanes.length > 1 ? `${name} · Lane ${i + 1}` : name,
          rate,
          group: "Production",
          together: "machines",
          at: [
            row.x + middle(cells.map((c) => c.x)),
            row.y + middle(cells.map((c) => c.y)),
          ],
          deck,
          figures: [
            { label: "Makes", value: view.itemOf(view.product.id).name },
            {
              label: "Observed rate",
              value: rate ? `${rate} (${made} in ${seconds} s)` : "Measuring…",
            },
            ...(order?.active
              ? [
                  {
                    label: "Order",
                    // An implicit continuous order has no saved batch counter.
                    value: order.endless
                      ? order.done
                        ? `${order.done} batches, without end`
                        : "Until stopped"
                      : `${order.done} of ${order.batches} batches`,
                  },
                ]
              : []),
            ...(power
              ? [{ label: "Needs at work", value: kilowatts(power.needKw) }]
              : []),
          ],
          control: order?.active
            ? {
                label: "Work on its order",
                on: !order.paused,
                refusal: !row.mayOrder
                  ? readStationDeckId(row.deckId)
                    ? "Only station staff give orders"
                    : "Only the owner of the ship gives it orders"
                  : near
                    ? undefined
                    : "Go to the machine",
              }
            : undefined,
        };
      });
    });
    if (!line.belts.length) return machines;
    const told = new Set(
        machines.flatMap((m) =>
          m.missing.length ? [machineOfLane(m.id)] : [],
        ),
      ),
      ordered = machines.some((m) => m.control?.on),
      finding = findBottleneck(line),
      cut = line.belts.some((b) => b.state === "broken"),
      dark = line.belts.some((b) => b.unpowered);
    const stop = cut
      ? finding
      : dark
        ? readStationDeckId(row.deckId)
          ? {
              tone: "warning",
              title: "Waiting for station power",
              advice: "Check the breaker and the supply to this section.",
            }
          : SHIP_POWER_STOP
        : ordered &&
            finding?.kind === "stopped" &&
            !finding.at.some((id) => told.has(`machine:${row.id}#${id}`))
          ? finding
          : undefined;
    const goods = line.belts.filter((b) => b.state === "moving").length;
    return [
      ...machines,
      {
        ...base,
        id: `belts:${row.id}`,
        name: `Belts, ${row.name}`,
        group: "Production",
        together: "machines",
        deck,
        tone: stop
          ? stop.tone === "danger"
            ? "danger"
            : "warning"
          : goods
            ? "good"
            : "off",
        state: stop
          ? cut
            ? "Broken"
            : "Stopped"
          : goods
            ? "Moving"
            : "Nothing to carry",
        missing: stop ? [stop.title, stop.advice] : [],
        figures: [
          { label: "Belts", value: String(line.belts.length) },
          { label: "Machines", value: String(layout.machines.length) },
        ],
      },
    ];
  });
}

/** The same name twice says nothing, so parts that share one are numbered. */
export function numbered(
  names: readonly (readonly [id: string, name: string])[],
) {
  const total = new Map<string, number>(),
    used = new Map<string, number>();
  for (const [, name] of names) total.set(name, (total.get(name) ?? 0) + 1);
  return new Map(
    names.map(([id, name]) => {
      const n = (used.get(name) ?? 0) + 1;
      used.set(name, n);
      return [id, total.get(name)! > 1 ? `${name} ${n}` : name];
    }),
  );
}
/** The rooms of a ship, by id: what it is called, its middle and its deck. */
function roomsOf(doc: ShipPrefabDocumentV1) {
  const toShip = prefabToShipMetres(doc),
    names = numbered(doc.rooms.map((r) => [r.id, r.label || r.id] as const));
  return new Map(
    doc.rooms.map((r) => [
      r.id,
      {
        name: names.get(r.id)!,
        deck: r.deck,
        at: toShip([(r.rect[0] + r.rect[2]) / 2, (r.rect[1] + r.rect[3]) / 2]),
      },
    ]),
  );
}

export function airEntries(
  doc: ShipPrefabDocumentV1,
  catalogRevision: string,
  rows: readonly AirReading[],
  logic: readonly LogicReading[],
  deckAt: (deck: number) => string | undefined,
): ControlEntry[] {
  const rooms = roomsOf(doc),
    states = new Map(logic.map((l) => [l.deviceId, l.state])),
    // An airlock is meant to be without air now and then.
    locks = new Map(
      shipLogicModel(
        doc,
        prefabComponentCatalogFor(catalogRevision),
      )?.chambers.map((c) => [c.room, states.get(c.controllerId)]) ?? [],
    );
  return rows.map((row) => {
    const room = rooms.get(row.compartmentId),
      cycling =
        (locks.get(row.compartmentId) ?? "pressurised") !== "pressurised";
    const missing = [
      ...(row.breathable || cycling
        ? []
        : [
            row.exposureSeverity === "vacuum"
              ? "There is no air here"
              : "There is too little air here",
          ]),
      ...(row.vented ? ["Its vent is open"] : []),
      ...(row.powered ? [] : ["Life support has no power"]),
    ];
    return {
      ...base,
      id: `air:${row.compartmentId}`,
      name: `Air, ${room?.name ?? row.compartmentId}`,
      group: "Air and water",
      together: "rooms",
      tone: missing.length
        ? row.breathable || cycling
          ? "warning"
          : "danger"
        : cycling
          ? "off"
          : "good",
      state: cycling ? "The airlock is in use" : condition(row),
      missing,
      figures: [
        { label: "Pressure", value: pressure(row) },
        { label: "Vent", value: row.vented ? "Open" : "Closed" },
        {
          label: "Life support",
          value: row.powered ? "Has power" : "No power",
        },
      ],
      at: room?.at,
      deck: room && deckAt(room.deck),
      control: {
        label: "Vent to space",
        on: row.vented,
        confirm: {
          title: "This lets the air of the room out",
          detail: "Move people out or seal their helmets first.",
          label: "Open the vent",
        },
      },
    };
  });
}

const DOOR_STATE: Record<string, string> = {
  open: "Open",
  closed: "Closed",
  locked: "Locked",
  pressurised: "Has air",
  vacuum: "No air inside",
  pressurising: "Air comes in",
  depressurising: "Air goes out",
};
export function doorEntries(
  doc: ShipPrefabDocumentV1,
  catalogRevision: string,
  rows: readonly LogicReading[],
  deckAt: (deck: number) => string | undefined,
): ControlEntry[] {
  const catalog = prefabComponentCatalogFor(catalogRevision),
    model = shipLogicModel(doc, catalog);
  if (!model) return [];
  const rooms = roomsOf(doc),
    plans = new Map(
      deriveInterior(doc, 0, catalog).doors.map((d) => [d.id, d]),
    ),
    states = new Map(rows.map((r) => [r.deviceId, r]));
  const roomName = (id: string | null | undefined) =>
    (id && rooms.get(id)?.name) || undefined;
  const entry = (
    deviceId: string,
    name: string,
    at: readonly [number, number],
    figures: ControlEntry["figures"],
  ): ControlEntry[] => {
    const row = states.get(deviceId);
    return row
      ? [
          {
            ...base,
            id: `door:${deviceId}`,
            name,
            group: "Doors and docking",
            tone: "good",
            state: DOOR_STATE[row.state] ?? row.state,
            figures: [
              ...figures,
              { label: "Switch", value: "The button on the wall" },
            ],
            at,
            deck: deckAt(0),
          },
        ]
      : [];
  };
  return [
    ...model.doors.flatMap((door) => {
      const names = (plans.get(door.doorId)?.rooms ?? []).flatMap(
          (id) => roomName(id) ?? [],
        ),
        row = states.get(door.deviceId);
      return entry(
        door.deviceId,
        `${door.exterior ? "Outer door" : "Door"}, ${names.join(" and ")}`,
        door.center,
        door.exterior && row?.open
          ? [
              {
                label: "Air field",
                value: row.light === "field" ? "On" : "Off",
              },
            ]
          : [],
      );
    }),
    ...model.chambers.flatMap((c) =>
      entry(
        c.controllerId,
        `Airlock, ${roomName(c.room) ?? c.room}`,
        [(c.bounds[0] + c.bounds[2]) / 2, (c.bounds[1] + c.bounds[3]) / 2],
        [],
      ),
    ),
  ];
}
