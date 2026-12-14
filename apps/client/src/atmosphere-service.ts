import {
  createServiceWindow,
  type ServiceRow,
} from "@sidereal/canvas-ui/service-window";
import type { DbConnection } from "@sidereal/net";
import { createOperationId } from "./operation-id";

type Reading =
  ReturnType<DbConnection["db"]["ownShipAtmosphere"]["iter"]> extends Iterable<
    infer T
  >
    ? T
    : never;
type Target = Pick<
  Reading,
  "shipId" | "compartmentId" | "revision" | "vented"
> & {
  actor: string;
  currentShip: string;
};

function condition(row: Reading) {
  if (row.exposureSeverity === "vacuum") return "Vacuum";
  if (row.exposureSeverity === "hypoxia") return "Hypoxia";
  return row.breathable ? "Breathable" : "Unsafe air";
}
function pressure(row: Reading) {
  // Never round an unsafe reading up across a pressure threshold.
  return (Math.floor(row.pressureKpa * 10) / 10).toFixed(1) + " kPa";
}
const roomName = (id: string) =>
  id.replace(/[-_:]+/g, " ").replace(/^./, (c) => c.toUpperCase());

/** The filtered projection grants visibility. The reducer decides vent access.
 * Passive pressure ticks do not change the valve's compare-and-swap revision. */
export function openAtmosphereService(
  connection: DbConnection,
  close: () => void,
  invalidate: () => void,
) {
  let selected: Target | undefined;
  let pending = false,
    disposed = false,
    generation = 0;
  let error = "",
    notice = "";
  const { db } = connection;
  const display = createServiceWindow(read, close);

  function change(target?: Target) {
    generation++;
    selected = target;
    error = notice = "";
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
    error = notice = "";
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
        notice =
          "Vent command accepted. Check pressure before removing helmets.";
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
    const view = { title: "Ship atmosphere", rows, pending };
    const text = (
      value: string,
      tone: "normal" | "muted" | "warning" | "error" = "muted",
    ) => rows.push({ kind: "text", text: value, tone });
    const epoch = generation;
    const button = (
      id: string,
      label: string,
      run: () => void,
      options: {
        danger?: boolean;
        primary?: boolean;
        disabled?: boolean;
        pending?: boolean;
      } = {},
    ) => {
      const disabled = pending || !!options.disabled;
      rows.push({
        kind: "button",
        id: "atmosphere-" + id,
        text: label,
        ...options,
        disabled,
        run: () => {
          if (!disposed && !pending && !disabled && generation === epoch) run();
        },
      });
    };
    const character = actor();
    if (!character) {
      if (selected) generation++;
      selected = undefined;
      notice = error = "";
      text("Waiting for a connected character…", "warning");
      return view;
    }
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
    if (error) text(error, "error");
    if (notice) text(notice, "normal");
    if (selected) {
      const target = selected;
      const row = current(target);
      view.title = target.vented ? "Close vent?" : "Open vent?";
      if (!row) {
        if (!pending && !error)
          text("Compartment access or vent status changed.", "warning");
        if (pending) text("Waiting for the vent command…");
        button("back", "Back to compartments", () => change());
        return view;
      }
      text(
        (names.get(row.shipId) || "Ship") +
          "   /   " +
          roomName(row.compartmentId),
        "normal",
      );
      const remote = row.shipId !== character.shipId;
      text(
        (remote ? "Remote ship" : "Current ship") + "   ·   " + row.shipId,
        remote ? "warning" : "muted",
      );
      text(
        pressure(row) + "   ·   " + condition(row),
        row.breathable ? "normal" : "error",
      );
      text(
        (row.vented ? "Vent open" : "Vent closed") +
          "   ·   " +
          (row.powered ? "Life support powered" : "Life support offline"),
        row.powered ? "muted" : "warning",
      );
      if (row.vented) {
        text(
          row.powered
            ? "Pressure can recover only when the compartment is sealed. Keep helmets on until the air is breathable."
            : "Closing the vent stops manual venting. Pressure cannot recover without power and a sealed compartment.",
          "warning",
        );
      } else {
        text(
          "Opening this vent releases cabin air. Move crew out or seal their helmets first.",
          "error",
        );
      }
      button("back", "Cancel", () => change());
      button(
        "confirm",
        row.vented ? "Close vent" : "Open vent and release air",
        () => void submit(target),
        { danger: !row.vented, primary: row.vented, pending },
      );
      return view;
    }
    const groups = new Map<string, Reading[]>([[character.shipId, []]]);
    for (const row of db.ownShipAtmosphere.iter()) {
      const group = groups.get(row.shipId);
      if (group) group.push(row);
      else groups.set(row.shipId, [row]);
    }
    if (!groups.get(character.shipId)?.length)
      text("No compartment readings for the current ship.", "warning");
    for (const [ship, compartments] of groups) {
      if (!compartments.length) continue;
      text(
        shipName(ship) +
          "   ·   " +
          compartments.length +
          (compartments.length === 1 ? " compartment" : " compartments"),
        "normal",
      );
      const unsafe = compartments.filter((r) => !r.breathable).length;
      if (unsafe)
        text(
          unsafe +
            (unsafe === 1 ? " unsafe compartment." : " unsafe compartments.") +
            " Keep helmets sealed.",
          "error",
        );
      text("Select a compartment to review its vent.");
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
        button(
          "room-" + row.id,
          roomName(compartmentId) + "   ·   " + pressure(row),
          () => change(target),
          { disabled: !/^[A-Za-z0-9:_-]{1,64}$/.test(compartmentId) },
        );
        text(
          condition(row) +
            "   ·   " +
            (vented ? "Vent open" : "Vent closed") +
            "   ·   " +
            (row.powered ? "Powered" : "No power"),
          !row.breathable
            ? "error"
            : vented || !row.powered
              ? "warning"
              : "muted",
        );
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
