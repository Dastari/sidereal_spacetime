import {
  createServiceWindow,
  type ServiceRow,
} from "@sidereal/canvas-ui/service-window";
import { nameText, actionText } from "@sidereal/canvas-ui/kit";
import type { DbConnection } from "@sidereal/net";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { readServerAnswer } from "@sidereal/sim/server-answer";
import {
  cargoBayAt,
  dockCrane,
  type DockTarget,
} from "@sidereal/sim/station-cargo";
import { createDockPlan, queueStage, type DockFloor } from "./dock-crane-plan";
import { createOperationId } from "./operation-id";
import { shipPlan } from "./grid-storage";
import { cargoGridAdvice } from "./station-docking";
import { around } from "./station-near";
import { createOrders } from "./station-shop-service";

export function craneAtBerth(connection: DbConnection) {
  const near = around(connection.db);
  const bay =
    near?.claim?.phase === "docked" &&
    cargoBayAt(near.plan, near.claim.berthId);
  if (near && bay && dockCrane(near.plan, bay))
    return {
      stationId: near.host.stationId,
      bayId: bay.id,
      shipId: near.shipId,
    };
}

/** An order sheet only. The cargo manager and the common storage window still own item interactions. */
export function openDockCrane(
  connection: DbConnection,
  initialLoad: boolean,
  close: () => void,
  invalidate: () => void,
  showFloor: (floor?: DockFloor) => void,
) {
  const { db } = connection,
    orders = createOrders(connection, { invalidate }),
    selected = new Set<string>();
  let load = initialLoad,
    speed = 1,
    preview: ReturnType<typeof createDockPlan> | undefined;
  let disposed = false;
  function clearPlan() {
    preview = undefined;
    showFloor();
  }
  function reset() {
    selected.clear();
    clearPlan();
    orders.clear();
    invalidate();
  }
  const display = createServiceWindow(() => {
    const here = craneAtBerth(connection);
    const title = "Dock crane",
      rows: ServiceRow[] = [];
    if (!here)
      return {
        title,
        rows: [{ kind: "text", text: "Dock at the cargo bay to move crates." }],
      };
    const { pending, notice } = orders.state();
    const own = [...db.ownStationCargo.iter()].filter(
      (c) => c.stationId === here.stationId && c.bayId === here.bayId,
    );
    const queue = own
      .filter((c) => c.released || c.place === "beam" || c.place === "stowing")
      .sort((a, b) => Number(a.queuedMicros - b.queuedMicros));
    if (notice)
      rows.push({
        kind: "callout",
        id: "dock-result",
        title: notice.text,
        tone: notice.tone,
      });
    if (queue.length) {
      rows.push(
        { kind: "heading", text: "Queue", trailing: String(queue.length) },
        {
          kind: "text",
          text: "Undocking waits for set-down. Cancel to return a moving crate.",
        },
      );
      for (const c of queue) {
        const label = nameText(c.label || "Crate");
        const state = queueStage(db, c);
        rows.push({
          kind: "entry",
          id: "queue-" + c.containerId,
          mark: "container",
          title: label,
          detail: (c.load ? "Load" : "Unload") + " · " + state,
          actions: c.released
            ? [
                {
                  id: "cancel",
                  label: actionText("Cancel", label),
                  glyph: "close",
                  run: () =>
                    void orders.send(
                      "Order cancelled",
                      () =>
                        connection.reducers.withdrawStationCargo({
                          containerIds: [c.containerId],
                          operationId: createOperationId(),
                        }),
                      "console",
                    ),
                },
              ]
            : [],
          disabled: pending,
        });
      }
    }
    const plan = shipPlan(db, here.shipId);
    const decks = new Map(
      [...db.ownConstructionDecks.iter()].map((d) => [d.id, d]),
    );
    const options = load
      ? own
          .filter(
            (c) =>
              !c.released && ["store", "landing", "quay"].includes(c.place),
          )
          .map((c) => ({
            id: c.containerId,
            label: c.label,
            sizeClass: c.sizeClass,
            where: c.place === "store" ? "Store" : "Quay",
          }))
      : [...db.ownShipCargoContainers.iter()]
          .filter(
            (c) =>
              c.shipId === here.shipId &&
              !c.lift &&
              plan?.onGrid(decks.get(c.deckId), c) &&
              !queue.some((q) => q.containerId === c.id) &&
              cargoContainerSpec(c.sizeClass)?.mountKind === "floor",
          )
          .map((c) => ({ ...c, where: "Hold · " + c.x + ", " + c.y + " m" }));
    const request = { ...here, load, containerIds: [...selected], speed };
    const direction = load ? "Load" : "Unload";
    if (preview) {
      const plan = preview;
      const result = plan.rows(pending);
      rows.push(...result.rows);
      rows.push(
        {
          kind: "button",
          id: "confirm",
          text: direction + " (" + selected.size + ")",
          beside: true,
          primary: true,
          disabled: pending || result.blocked,
          run: () =>
            void orders.send(
              "Order queued",
              async () => {
                const confirmed = JSON.stringify(plan.plan.targets);
                await connection.reducers.orderDockCrane({
                  ...request,
                  preview: confirmed,
                  operationId: createOperationId(),
                });
                clearPlan();
                selected.clear();
              },
              "console",
            ),
        },
        {
          kind: "button",
          id: "back",
          beside: true,
          text: "Back",
          disabled: pending,
          run: () => {
            clearPlan();
            invalidate();
          },
        },
      );
    } else {
      for (const loading of [false, true])
        rows.push({
          kind: "button",
          id: loading ? "load" : "unload",
          text: loading ? "Load" : "Unload",
          primary: load === loading,
          beside: true,
          disabled: pending,
          run() {
            load = loading;
            reset();
          },
        });
      rows.push(
        {
          kind: "heading",
          text: load ? "From the station" : "From the ship",
          trailing: selected.size + " selected",
        },
        {
          kind: "text",
          text:
            cargoGridAdvice(db, here.shipId) +
            " Keep it open and clear the way. Crane limit 2,000 kg.",
        },
      );
      for (const c of options)
        rows.push({
          kind: "switch",
          id: "pick-" + c.id,
          label: nameText(
            c.label || cargoContainerSpec(c.sizeClass)?.displayName || "Crate",
          ),
          description: c.where,
          on: selected.has(c.id),
          disabled: pending,
          change(on) {
            if (on) selected.add(c.id);
            else selected.delete(c.id);
            orders.clear();
            invalidate();
          },
        });
      if (!options.length) rows.push({ kind: "text", text: "No crates here." });
      else {
        rows.push({
          kind: "button",
          id: "all",
          text:
            selected.size === options.length ? "Clear selection" : "Select all",
          disabled: pending,
          run() {
            if (selected.size === options.length) selected.clear();
            else for (const o of options) selected.add(o.id);
            invalidate();
          },
        });
        rows.push({ kind: "heading", text: "Crane speed" });
        for (const value of [0.5, 1, 1.5])
          rows.push({
            kind: "button",
            id: "speed-" + value,
            text: value + "×",
            primary: speed === value,
            beside: true,
            disabled: pending,
            run() {
              speed = value;
              invalidate();
            },
          });
        rows.push(
          {
            kind: "button",
            id: "preview",
            text: "Check destinations",
            primary: true,
            disabled: pending || !selected.size,
            run: () =>
              void orders.send("", async () => {
                const targets = readServerAnswer<DockTarget[]>(
                  await connection.procedures.previewDockCrane(request),
                );
                if (disposed) return;
                const floor = { ...here, load, targets };
                preview = createDockPlan(
                  db,
                  floor,
                  (id) =>
                    nameText(
                      options.find((o) => o.id === id)?.label || "Crate",
                    ),
                  () => {
                    orders.clear();
                    showFloor(floor);
                    invalidate();
                  },
                );
                showFloor(floor);
              }),
          },
          {
            kind: "button",
            id: "beams",
            text: direction + " by tractor beam only",
            disabled: pending || !selected.size,
            run: () =>
              void orders.send(
                "Released to the beams",
                async () => {
                  await connection.reducers.releaseStationCargo({
                    ...here,
                    containerIds: [...selected],
                    load,
                    operationId: createOperationId(),
                  });
                  selected.clear();
                },
                "console",
              ),
          },
        );
      }
    }
    return { title, icon: "crane", rows, pending };
  }, close);
  const tick = setInterval(invalidate, 500);
  return {
    display,
    dispose() {
      disposed = true;
      clearPlan();
      clearInterval(tick);
      orders.dispose();
    },
  };
}
