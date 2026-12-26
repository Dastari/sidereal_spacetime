import {
  createServiceWindow,
  type ServiceRow,
} from "@sidereal/canvas-ui/service-window";
import type { CraneOrder } from "@sidereal/content/gantry";
import type { DbConnection } from "@sidereal/net";
import { craneDesks, craneStores } from "@sidereal/sim/crane-desk";
import { CRANE_ORDERS_MAX } from "@sidereal/sim/crane-work";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import { gameAudio } from "./game-audio";
import { createOperationId } from "./operation-id";
import type { StationCraneRow } from "@sidereal/render";
import { createOrders } from "./station-shop-service";

/** What a crane does now, in words. */
export function craneSays(
  row: Pick<StationCraneRow, "on" | "powered" | "note" | "stage">,
): { text: string; tone: "success" | "warning" | "neutral" } {
  if (!row.powered || row.note === "power")
    return { text: "No power in this hall", tone: "warning" };
  if (row.note === "people")
    return { text: "Waiting: somebody stands below the load", tone: "warning" };
  if (row.note === "full")
    return { text: "Waiting: the other crate is full", tone: "warning" };
  if (row.stage === "carry")
    return { text: "Carrying a load", tone: "success" };
  if (row.stage) return { text: "On its way", tone: "success" };
  return row.on
    ? { text: "Nothing to carry now", tone: "neutral" }
    : { text: "Turned off", tone: "neutral" };
}

/** The desk of a crane (#1823). The server checks every order again. */
export function openCraneService(
  connection: DbConnection,
  /** The piece that they stand at. */
  deskId: string,
  host: {
    close(): void;
    invalidate(): void;
    station(): CompiledStation | undefined;
  },
) {
  gameAudio.prepare("console");
  const orders = createOrders(connection, host);
  /** A new order: first where from, then where to. */
  let adding: { from?: string } | undefined;
  const display = createServiceWindow(() => {
    const station = host.station(),
      craneId =
        station &&
        craneDesks(station).find(({ desk }) => desk.id === deskId)?.craneId,
      row = [...connection.db.visibleStationCranes.iter()].find(
        (crane) => crane.craneId === craneId,
      ),
      { pending, notice } = orders.state(),
      title = "Crane desk";
    if (!row || !station || !craneId)
      return {
        title,
        icon: "crane",
        rows: [
          { kind: "empty", icon: "crane", title: "Too far from the crane" },
        ],
      };
    const stores = craneStores(station, craneId),
      nameOf = (id: string) => {
        const store = stores.find((s) => s.id === id);
        return store ? `${store.line}: ${store.name}` : "Unknown crate";
      },
      list = JSON.parse(row.ordersJson) as CraneOrder[],
      locked = !row.mayOrder || pending;
    const send = (done: string, on: boolean, next: readonly CraneOrder[]) =>
      void orders.send(
        done,
        () =>
          connection.reducers.setStationCrane({
            stationId: row.stationId,
            craneId,
            on,
            ordersJson: JSON.stringify(next),
            operationId: createOperationId(),
          }),
        "console",
      );
    const says = craneSays(row),
      rows: ServiceRow[] = [
        {
          kind: "callout",
          id: "crane-state",
          title: says.text,
          tone: says.tone,
        },
      ];
    if (notice)
      rows.push({
        kind: "callout",
        id: "crane-answer",
        title: notice.text,
        tone: notice.tone,
      });
    if (!row.mayOrder) {
      rows.push({
        kind: "text",
        text: "Only the staff of this station give it orders.",
      });
      return { title, icon: "crane", rows };
    }
    if (adding) {
      const { from } = adding;
      rows.push({
        kind: "heading",
        text: from ? `From ${nameOf(from)} to` : "Take goods from",
      });
      for (const { id, name, line } of stores)
        if (id !== from)
          rows.push({
            kind: "entry",
            id: `crane-pick-${id}`,
            mark: "container",
            title: name,
            detail: line,
            disabled: pending,
            onPress() {
              if (!from) adding = { from: id };
              else {
                adding = undefined;
                send("The crane has a new order", row.on, [
                  ...list,
                  { from, to: id },
                ]);
              }
              host.invalidate();
            },
          });
      rows.push({
        kind: "button",
        id: "crane-back",
        text: "Back",
        run() {
          adding = from ? {} : undefined;
          host.invalidate();
        },
      });
      return { title, icon: "crane", rows, pending };
    }
    rows.push(
      {
        kind: "switch",
        id: "crane-on",
        label: "Work by itself",
        description:
          "It does its orders in turn, as long as there is something to carry",
        on: row.on,
        disabled: locked,
        change: (on) =>
          send(
            on ? "The crane works" : "The crane stops after this load",
            on,
            list,
          ),
      },
      {
        kind: "heading",
        text: "Orders",
        trailing: `${list.length} of ${CRANE_ORDERS_MAX}`,
      },
    );
    if (!list.length)
      rows.push({
        kind: "text",
        text: "No orders. Add one to let it carry goods.",
      });
    list.forEach((order, i) =>
      rows.push({
        kind: "entry",
        id: `crane-order-${i}`,
        mark: "arrow-right",
        title: nameOf(order.from),
        detail: `to ${nameOf(order.to)}`,
        disabled: locked,
        actions: [
          {
            id: "remove",
            label: "Remove this order",
            glyph: "close",
            run: () =>
              send(
                "Order removed",
                row.on,
                list.filter((_, n) => n !== i),
              ),
          },
        ],
      }),
    );
    rows.push({
      kind: "button",
      id: "crane-add",
      text: "Add an order",
      icon: "add",
      primary: true,
      disabled: locked || list.length >= CRANE_ORDERS_MAX,
      reason: "The crane has as many orders as it can keep",
      run() {
        adding = {};
        host.invalidate();
      },
    });
    return { title, icon: "crane", rows, pending };
  }, host.close);
  // The state of the crane changes without a word of the player.
  const tick = setInterval(host.invalidate, 500);
  return {
    display,
    dispose() {
      clearInterval(tick);
      orders.dispose();
    },
  };
}
