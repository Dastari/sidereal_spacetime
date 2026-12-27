/** The one control for ship and station machines (#337). It opens at a console, at a
 * machine and from the ship's menu; what may be switched from where is decided by
 * the server. */
import {
  createComponentControlWindow,
  type ComponentControlState,
  type LayingActions,
} from "@sidereal/canvas-ui/component-control";
import { createSwitchSource } from "@sidereal/canvas-ui/screens";
import type { PageOptions } from "./page-screens";
import { tables, type DbConnection } from "@sidereal/net";
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  costChange,
  layLine,
  linesCost,
  removeLine,
  type LinePlan,
} from "@sidereal/sim/service-laying";
import { channelToServiceNetworkKind } from "@sidereal/sim/ship-service-routes";
import { createShipLines } from "./component-control-aboard";
import {
  isCrewHere,
  shipControl,
  shipLaying,
  shipSwitch,
} from "./component-control-ship";
import { stationControl, type StationSpot } from "./component-control-station";
import { gameAudio } from "./game-audio";
import { lineSound } from "./fitting-audio";
import { createOperationId } from "./operation-id";

type Laying = ReturnType<typeof shipLaying>;
const sameLines = (a: LinePlan, b: LinePlan) => {
  const text = ({ routes, feedthroughs }: LinePlan) =>
    [
      ...routes.map(
        (r) =>
          `${r.networkKind} ${r.fromNodeId} ${r.toNodeId} ${JSON.stringify(r.waypoints)}${r.severed ? " cut" : ""}`,
      ),
      ...feedthroughs.map(
        (f) =>
          `${f.networkKind} ${f.feedthroughId} ${f.x} ${f.y}${f.severed ? " cut" : ""}`,
      ),
    ]
      .sort()
      .join("\n");
  return text(a) === text(b);
};
const listed = (bill: Readonly<Record<string, number>>) =>
  Object.entries(bill)
    .map(([id, n]) => `${n} ${inventoryDefinition(id).name.toLowerCase()}`)
    .join(", ");
/** What laying a plan takes or gives back. The server counts again. */
function priceText(plan: LinePlan, now: NonNullable<Laying>) {
  const { takes, back } = costChange(
    now.live.paid,
    linesCost(plan, now.standard()),
  );
  const parts = [
    ...(Object.keys(takes).length ? [`Takes ${listed(takes)}`] : []),
    ...(Object.keys(back).length ? [`Gives back ${listed(back)}`] : []),
  ];
  return parts.join(". ") || "Costs nothing";
}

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
  const lines = createShipLines();
  let disposed = false,
    ready = options.onStation,
    pending = "",
    error = "",
    state: ComponentControlState | undefined;
  /** A changed plan of the lines. Its base says whether somebody else was faster. */
  let draft: LinePlan | undefined,
    past: LinePlan[] = [],
    base = 0n,
    refusal: string | undefined;
  const refresh = () => {
    if (disposed) return;
    state = undefined;
    options.invalidate();
  };
  function read(): ComponentControlState {
    if (state) return state;
    const reading = options.onStation
      ? stationControl(db, options.station(), clock(), lines)
      : shipControl(db, draft, lines);
    // The lines of a ship are its owner's to lay.
    if (options.onStation || reading.empty || isCrewHere(db))
      return (state = { ...reading, ready, error, pending });
    // Only what the plan does: machines that lose a line they had.
    const lost = draft
      ? reading.entries.filter((e) =>
          e.missing.some((m) => /^No .* reaches it$/.test(m)),
        )
      : [];
    const now = draft && past.length ? shipLaying(db) : undefined,
      price = now ? `. ${priceText(draft!, now)}` : "";
    return (state = {
      ...reading,
      ready,
      error,
      pending,
      laying: {
        active: !!draft,
        changed: past.length > 0,
        canUndo: past.length > 0,
        refusal,
        note: lost.length
          ? {
              bad: true,
              text:
                (lost.length === 1
                  ? `${lost[0]!.name} would stand without a line that it needs`
                  : `${lost.length} machines would stand without a line that they need`) +
                price,
            }
          : {
              bad: false,
              text: past.length
                ? `Every machine is joined${price}`
                : "The ship runs on these lines now",
            },
      },
    });
  }
  function plan(next: LinePlan) {
    if (!draft || pending) return;
    past.push(draft);
    draft = next;
    refusal = undefined;
    refresh();
  }
  function stop() {
    draft = undefined;
    past = [];
    refusal = undefined;
    refresh();
  }
  const lay: LayingActions = {
    start() {
      const now = shipLaying(db);
      if (!now) return;
      gameAudio.prepare("feed", "breaker");
      draft = now.live.plan;
      base = now.live.revision;
      past = [];
      refusal = undefined;
      error = "";
      refresh();
    },
    cancel: stop,
    undo() {
      const last = past.pop();
      if (last) draft = last;
      refusal = undefined;
      refresh();
    },
    standard() {
      const now = shipLaying(db);
      if (!now || !draft) return;
      const cut = draft.routes.filter((r) => r.severed),
        fresh = now.standard();
      // Cut lines stay until somebody repairs them.
      plan({
        routes: [
          ...cut,
          ...fresh.routes.filter(
            (r) => !cut.some((c) => c.routeId === r.routeId),
          ),
        ],
        feedthroughs: [
          ...draft.feedthroughs,
          ...fresh.feedthroughs.filter(
            (f) =>
              !draft!.feedthroughs.some(
                (g) => g.feedthroughId === f.feedthroughId,
              ),
          ),
        ],
      });
    },
    add({ channel, from, to, corners }) {
      const now = shipLaying(db),
        kind = channelToServiceNetworkKind(channel);
      if (!now || !draft || !kind) return;
      const laid = layLine(draft, now.nodes(draft), {
        kind,
        from,
        to,
        corners: corners.map(([x, y]) => [x, y]),
      });
      if ("plan" in laid) return plan(laid.plan);
      refusal = laid.refusal;
      refresh();
    },
    remove(id) {
      if (draft) plan(removeLine(draft, id));
    },
    save() {
      const now = shipLaying(db);
      if (!now || !draft || pending || !connection.isActive) return;
      // Without lines of its own a ship runs on the standard ones, and can be rebuilt again.
      const { routes, feedthroughs } = sameLines(draft, now.standard())
        ? { routes: [], feedthroughs: [] }
        : draft;
      const changed = !sameLines(draft, now.live.plan),
        removed = draft.routes.length < now.live.plan.routes.length;
      pending = "lay-lines";
      error = "";
      refresh();
      void connection.reducers
        .commitShipServiceGraph({
          shipId: now.shipId,
          routesJson: JSON.stringify(
            routes.map(
              ({
                routeId,
                deckId,
                networkKind,
                fromNodeId,
                toNodeId,
                waypoints,
              }) => ({
                routeId,
                deckId,
                networkKind,
                fromNodeId,
                toNodeId,
                waypoints,
              }),
            ),
          ),
          feedthroughsJson: JSON.stringify(
            feedthroughs.map(
              ({ feedthroughId, fromDeckId, toDeckId, x, y, networkKind }) => ({
                feedthroughId,
                fromDeckId,
                toDeckId,
                x,
                y,
                networkKind,
              }),
            ),
          ),
          expectedGraphRevision: base,
          operationId: createOperationId(),
        })
        .then(
          () => {
            if (changed && !disposed && connection.isActive)
              lineSound(gameAudio.play, removed);
            stop();
          },
          (reason: unknown) => {
            error =
              reason instanceof Error ? reason.message : "Laying lines failed.";
          },
        )
        .finally(() => {
          pending = "";
          refresh();
        });
    },
  };
  async function flip(id: string, on: boolean) {
    if (pending || disposed || !connection.isActive) return;
    pending = id;
    error = "";
    refresh();
    try {
      if (options.onStation && !id.startsWith("machine:")) {
        const row = [...db.ownStationPower.iter()][0];
        if (!row) throw new Error("The panel gives no reading");
        await connection.reducers.setStationSwitch({
          targetId: id,
          on,
          expectedRevision: row.revision,
        });
      } else if (id.startsWith("machine:")) {
        const [lineId, machineId] = id.slice("machine:".length).split("#");
        await connection.reducers.changeFactoryOrder({
          lineId: lineId!,
          machineId: machineId!,
          change: on ? "resume" : "pause",
        });
      } else if (id.startsWith("air:")) {
        const actor = [...db.ownCharacters.iter()].find((c) => c.connected),
          row = [...db.ownShipAtmosphere.iter()].find(
            (r) =>
              r.shipId === actor?.shipId && "air:" + r.compartmentId === id,
          );
        if (!row) throw new Error("That room gives no reading");
        await connection.reducers.cycleShipVent({
          shipId: row.shipId,
          compartmentId: row.compartmentId,
          expectedRevision: row.revision,
          vented: on,
          operationId: createOperationId(),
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
    {
      close: options.close,
      flip: (id, on) => void flip(id, on),
      lay: options.onStation ? undefined : lay,
    },
    { focus: options.focus },
  );
  // Batteries run on between two readings, and the character walks.
  const timer = setInterval(refresh, 1000);
  const watched = options.onStation
    ? [db.ownStationPower, db.visibleFactoryLines]
    : [
        db.ownShipSwitches,
        db.ownShipInventoryGrants,
        db.ownShipInstruments,
        db.ownShipServiceRoutes,
        db.ownShipServiceGraphState,
        db.ownShipMountSlots,
        db.ownShipComponentDamage,
        db.visibleShipLogic,
        db.ownShipAtmosphere,
        db.visibleFactoryLines,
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
          tables.ownShipInstruments,
          tables.ownShipSwitches,
          tables.ownShipServiceRoutes,
          tables.ownShipServiceFeedthroughs,
          tables.ownShipServiceGraphState,
          tables.ownShipMountSlots,
          tables.ownAuthoredFlightPowerFittings,
          tables.ownShipComponentDamage,
        ]);
  return {
    display,
    page: (callbacks: PageOptions) =>
      options.onStation ? createSwitchSource(read, flip, callbacks) : undefined,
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
