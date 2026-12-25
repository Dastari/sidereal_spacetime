/** The one control for ship and station machines (#337). It opens at a console, at a
 * machine and from the ship's menu; what may be switched from where is decided by
 * the server. */
import {
  createComponentControlWindow,
  type ComponentControlState,
} from "@sidereal/canvas-ui/component-control";
import { tables, type DbConnection } from "@sidereal/net";
import { shipControl, shipSwitch } from "./component-control-ship";
import { stationControl, type StationSpot } from "./component-control-station";
import { gameAudio } from "./game-audio";

export function openComponentControlService(
  connection: DbConnection,
  options: {
    close: () => void;
    invalidate: () => void;
    /** Where the character stands on a station. Undefined aboard a ship. */
    station: () => StationSpot | undefined;
    onStation: boolean;
    /** The machine it was opened at. */
    focus?: string;
    /** Milliseconds, for the charge between two readings. */
    clock?: () => number;
  },
) {
  const { db } = connection,
    clock = options.clock ?? Date.now;
  gameAudio.prepare("engine-switch");
  let disposed = false,
    ready = options.onStation,
    pending = "",
    error = "",
    state: ComponentControlState | undefined;
  const refresh = () => {
    if (disposed) return;
    state = undefined;
    options.invalidate();
  };
  function read(): ComponentControlState {
    if (state) return state;
    const reading = options.onStation
      ? stationControl(db, options.station(), clock())
      : shipControl(db);
    return (state = { ...reading, ready, error, pending });
  }
  async function flip(id: string, on: boolean) {
    if (pending || disposed || !connection.isActive) return;
    pending = id;
    error = "";
    refresh();
    try {
      if (options.onStation) {
        const row = [...db.ownStationPower.iter()][0];
        if (!row) throw new Error("The panel gives no reading");
        await connection.reducers.setStationSwitch({
          targetId: id,
          on,
          expectedRevision: row.revision,
        });
      } else {
        const actor = [...db.ownCharacters.iter()].find((c) => c.connected),
          control = actor && shipSwitch(db, actor.shipId, id);
        if (!control) throw new Error("That machine has no switch");
        await connection.reducers.setShipDeviceEnabled({
          shipId: control.shipId,
          mountId: control.mountId,
          deviceId: control.deviceId,
          enabled: on,
          expectedRevision: control.revision,
        });
      }
      if (!disposed) gameAudio.play("engine-switch", 0.69);
    } catch (reason) {
      error = reason instanceof Error ? reason.message : "The switch failed.";
    } finally {
      pending = "";
      refresh();
    }
  }
  const display = createComponentControlWindow(
    read,
    { close: options.close, flip: (id, on) => void flip(id, on) },
    { focus: options.focus },
  );
  // Batteries run on between two readings, and the character walks.
  const timer = setInterval(refresh, 1000);
  const watched = options.onStation
    ? [db.ownStationPower]
    : [
        db.ownShipSwitches,
        db.ownShipServiceRoutes,
        db.ownShipMountSlots,
        db.ownShipComponentDamage,
      ];
  for (const table of watched) {
    table.onInsert(refresh);
    table.onUpdate?.(refresh);
    table.onDelete(refresh);
  }
  const subscription = options.onStation
    ? undefined
    : connection
        .subscriptionBuilder()
        .onApplied(() => {
          if (disposed) subscription?.unsubscribe();
          else {
            ready = true;
            refresh();
          }
        })
        .onError(() => {
          error = "The machines give no reading. Reconnect and try again.";
          refresh();
        })
        .subscribe([
          tables.ownShipPower,
          tables.ownShipPowerDevices,
          tables.ownShipSwitches,
          tables.ownShipServiceRoutes,
          tables.ownShipMountSlots,
          tables.ownAuthoredFlightPowerFittings,
          tables.ownShipComponentDamage,
        ]);
  return {
    display,
    dispose() {
      if (disposed) return;
      disposed = true;
      clearInterval(timer);
      for (const table of watched) {
        table.removeOnInsert(refresh);
        table.removeOnUpdate?.(refresh);
        table.removeOnDelete(refresh);
      }
      if (subscription?.isActive()) subscription.unsubscribe();
    },
  };
}
