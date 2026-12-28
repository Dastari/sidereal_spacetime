import { stationVisitFor } from "./station-visit";
import { nameText } from "@sidereal/canvas-ui/kit";
import {
  createServiceWindow,
  type ServiceRow,
} from "@sidereal/canvas-ui/service-window";
import type { DbConnection } from "@sidereal/net";
import { constructionInstances } from "@sidereal/net/visited-ship";
import { createOperationId } from "./operation-id";
import { prefabShipOf } from "./prefab-objects";

export type AirReading =
  ReturnType<DbConnection["db"]["ownShipAtmosphere"]["iter"]> extends Iterable<
    infer T
  >
    ? T
    : never;
type Target = Pick<
  AirReading,
  "shipId" | "compartmentId" | "revision" | "vented"
> & {
  actor: string;
  currentShip: string;
};

export function condition(row: AirReading) {
  if (row.exposureSeverity === "vacuum") return "Vacuum";
  if (row.exposureSeverity === "hypoxia") return "Too little oxygen";
  return row.breathable ? "Breathable" : "Unsafe air";
}
export function pressure(row: AirReading) {
  // Never round an unsafe reading up across a pressure threshold.
  return (Math.floor(row.pressureKpa * 10) / 10).toFixed(1) + " kPa";
}
const spelledOut = (id: string) =>
  id.replace(/[-_:]+/g, " ").replace(/^./, (c) => c.toUpperCase());
/** What the plan of the ship calls its rooms. */
function roomNames(documentJson: string | undefined) {
  const rooms = prefabShipOf(documentJson)?.doc.rooms ?? [];
  return new Map(rooms.map((room) => [room.id, nameText(room.label)]));
}

/** The filtered projection grants visibility. The reducer decides vent access.
 * Passive pressure ticks do not change the valve's compare-and-swap revision. */
export function openAtmosphereService(
  connection: DbConnection,
  close: () => void,
  invalidate: () => void,
) {
  const plans = new Map<
    string,
    { document?: string; rooms: ReadonlyMap<string, string> }
  >();
  let selected: Target | undefined;
  let pending = false,
    disposed = false,
    generation = 0;
  let error = "";
  /** What the last command did, and what to do next. */
  let notice: readonly [string, string] | undefined;
  const { db } = connection;
  const display = createServiceWindow(read, close);

  function change(target?: Target) {
    generation++;
    selected = target;
    error = "";
    notice = undefined;
    display.scroll(-Infinity);
    invalidate();
  }
  function actor() {
    if (!connection.isActive || disposed) return;
    const connected = [...db.ownCharacters.iter()].filter(
      (row) => row.connected,
    );
    return connected.length === 1 ? connected[0] : undefined;
  }
  function current(target: Target) {
    const character = actor();
    if (
      character?.id !== target.actor ||
      character.shipId !== target.currentShip
    )
      return;
    for (const row of db.ownShipAtmosphere.iter()) {
      if (
        row.shipId === target.shipId &&
        row.compartmentId === target.compartmentId &&
        row.revision === target.revision &&
        row.vented === target.vented
      )
        return row;
    }
  }

  async function submit(target: Target) {
    if (selected !== target) return;
    if (!current(target)) {
      error =
        "Compartment access or vent status changed. Review the readings again.";
      invalidate();
      return;
    }
    generation++;
    pending = true;
    error = "";
    notice = undefined;
    invalidate();
    try {
      await connection.reducers.cycleShipVent({
        shipId: target.shipId,
        compartmentId: target.compartmentId,
        expectedRevision: target.revision,
        vented: !target.vented,
        operationId: createOperationId(),
      });
      if (!disposed)
        notice = [
          "Vent command accepted",
          "Check pressure before removing helmets.",
        ];
    } catch (reason) {
      if (!disposed)
        error =
          reason instanceof Error ? reason.message : "Vent command failed.";
    } finally {
      pending = false;
      selected = undefined;
      if (!disposed) invalidate();
    }
  }

  function read() {
    const rows: ServiceRow[] = [];
    const view = {
      title: "Ship atmosphere",
      icon: "life-support" as const,
      rows,
      pending,
    };
    const callout = (
      id: string,
      tone: "success" | "warning" | "danger",
      title: string,
      detail?: string,
    ) =>
      rows.push({
        kind: "callout",
        id: "atmosphere-" + id,
        tone,
        title,
        detail,
      });
    const epoch = generation;
    // A control can outlive the readings it was drawn from.
    const guarded = (run: () => void) => () => {
      if (!disposed && !pending && generation === epoch) run();
    };
    const button = (
      id: string,
      label: string,
      run: () => void,
      options: {
        danger?: boolean;
        primary?: boolean;
        pending?: boolean;
      } = {},
    ) =>
      rows.push({
        kind: "button",
        id: "atmosphere-" + id,
        text: label,
        beside: true,
        ...options,
        disabled: pending,
        run: guarded(run),
      });
    const character = actor();
    if (!character) {
      if (selected) generation++;
      selected = undefined;
      notice = undefined;
      error = "";
      rows.push({
        kind: "loading",
        text: "Waiting for a connected character…",
      });
      return view;
    }
    const roomName = (shipId: string, id: string) => {
      const document = constructionInstances(db).find(
        (ship) => ship.id === shipId,
      )?.documentJson;
      const kept = plans.get(shipId);
      const plan =
        kept && kept.document === document
          ? kept
          : { document, rooms: roomNames(document) };
      plans.set(shipId, plan);
      return plan.rooms.get(id) ?? spelledOut(id);
    };
    const names = new Map([...db.ownShips.iter()].map((s) => [s.id, s.name]));
    for (const passenger of db.currentPassengerInterior.iter()) {
      if (
        passenger.characterId === character.id &&
        passenger.shipId === character.shipId
      )
        names.set(passenger.shipId, passenger.name);
    }
    const shipName = (shipId: string) => {
      const name = names.get(shipId);
      return shipId === character.shipId
        ? name || "Current ship"
        : (name || "Ship") + " · " + shipId.slice(-8);
    };
    if (error) callout("error", "danger", error);
    if (notice) callout("notice", "success", ...notice);
    if (selected) {
      const target = selected;
      const row = current(target);
      view.title = target.vented ? "Close vent?" : "Open vent?";
      if (!row) {
        if (pending)
          rows.push({
            kind: "loading",
            text: "Waiting for the vent command…",
          });
        else if (!error)
          callout(
            "stale",
            "warning",
            "Compartment access or vent status changed.",
          );
        button("back", "Back to compartments", () => change());
        return view;
      }
      if (!row.vented)
        callout(
          "review",
          "danger",
          "Opening this vent releases cabin air",
          "Move crew out or seal their helmets first.",
        );
      else if (row.powered)
        callout(
          "review",
          "warning",
          "Keep helmets on until the air is breathable",
          "Pressure can recover only when the compartment is sealed.",
        );
      else
        callout(
          "review",
          "warning",
          "Pressure cannot recover without power",
          "Closing the vent stops manual venting. The compartment also needs power and a seal.",
        );
      const remote = row.shipId !== character.shipId;
      rows.push(
        { kind: "heading", text: roomName(row.shipId, row.compartmentId) },
        {
          kind: "facts",
          facts: [
            { label: "Ship", value: nameText(names.get(row.shipId) || "Ship") },
            {
              label: "Location",
              value: remote ? "Remote ship" : "Current ship",
              tone: remote ? "warning" : undefined,
            },
            { label: "Ship ID", value: row.shipId },
            { label: "Pressure", value: pressure(row) },
            {
              label: "Air",
              value: condition(row),
              tone: row.breathable ? "success" : "danger",
            },
            {
              label: "Vent",
              value: row.vented ? "Open" : "Closed",
              tone: row.vented ? "warning" : undefined,
            },
            {
              label: "Life support",
              value: row.powered ? "Powered" : "Offline",
              tone: row.powered ? undefined : "warning",
            },
          ],
        },
      );
      button("back", "Cancel", () => change());
      button(
        "confirm",
        row.vented ? "Close vent" : "Open vent",
        () => void submit(target),
        { danger: !row.vented, primary: row.vented, pending },
      );
      return view;
    }
    const visit = stationVisitFor(character, db.ownStationVisit.iter());
    const groups = new Map<string, AirReading[]>();
    if (!visit) groups.set(character.shipId, []);
    for (const row of db.ownShipAtmosphere.iter()) {
      const group = groups.get(row.shipId);
      if (group) group.push(row);
      else groups.set(row.shipId, [row]);
    }
    if (visit && !groups.size)
      rows.push({
        kind: "empty",
        icon: "life-support",
        title: "No ship readings available",
        detail: "Board a ship to check its atmosphere.",
      });
    else if (!visit && !groups.get(character.shipId)?.length)
      rows.push({
        kind: "empty",
        icon: "life-support",
        title: "No compartment readings",
        detail: "The current ship reports no compartments.",
      });
    for (const [ship, compartments] of groups) {
      if (!compartments.length) continue;
      rows.push({
        kind: "heading",
        text: shipName(ship),
        trailing:
          compartments.length +
          (compartments.length === 1 ? " compartment" : " compartments"),
      });
      const unsafe = compartments.filter((r) => !r.breathable).length;
      if (unsafe)
        callout(
          "unsafe-" + ship,
          "danger",
          unsafe +
            (unsafe === 1 ? " unsafe compartment" : " unsafe compartments"),
          "Keep helmets sealed.",
        );
      for (const row of compartments) {
        const { shipId, compartmentId, revision, vented } = row;
        const target = {
          shipId,
          compartmentId,
          revision,
          vented,
          actor: character.id,
          currentShip: character.shipId,
        };
        const named = /^[A-Za-z0-9:_-]{1,64}$/.test(compartmentId);
        const tone = !row.breathable
          ? "danger"
          : vented || !row.powered
            ? "warning"
            : undefined;
        rows.push({
          kind: "entry",
          id: "atmosphere-room-" + row.id,
          mark: "room",
          title: roomName(shipId, compartmentId),
          detail:
            condition(row) + " · " + (row.powered ? "Powered" : "No power"),
          meta: pressure(row),
          metaDetail: vented ? "Vent open" : "Vent closed",
          tone,
          iconTone: tone,
          disabled: pending || !named,
          onPress: guarded(() => change(target)),
        });
      }
    }
    return view;
  }
  return {
    display,
    dispose() {
      disposed = true;
    },
  };
}
