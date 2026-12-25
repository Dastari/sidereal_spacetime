/** The machines and lines of the ship somebody is on, for the shared control
 * window (#337). It reads only what the server's views already show its owner. */
import type {
  ComponentControlState,
  ControlEntry,
  ControlRun,
} from "@sidereal/canvas-ui/component-control";
import { volumeGeometry } from "@sidereal/content/ship-prefab";
import type { DbConnection } from "@sidereal/net";
import {
  kilowatts,
  readControl,
  sortControl,
  type ControlLineChannel,
  type ControlPart,
} from "@sidereal/sim/component-control";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { shipComponentCatalogFor } from "@sidereal/sim/prefab-ship-systems";
import {
  deriveDefaultPrefabServiceGraph,
  derivePrefabServiceEndpoints,
  parseAndValidateRouteWaypoints,
} from "@sidereal/sim/ship-service-routes";
import { shipEngines } from "./engine-names";
import {
  systemsDesignSource,
  type SystemsDesignSource,
} from "./systems-design-source";

type Db = DbConnection["db"];
export type ControlReadings = Omit<
  ComponentControlState,
  "ready" | "error" | "pending"
>;
const CHANNEL: Record<string, ControlLineChannel> = {
  power: "power",
  data: "data",
  fluid: "fluid",
  life_support: "ventilation",
};
export const empty = (title: string, detail: string): ControlReadings => ({
  title: "Machines and lines",
  empty: { title, detail },
  alerts: [],
  meters: [],
  breakers: [],
  entries: [],
  decks: [],
  runs: [],
});
const parsed = new WeakMap<object, SystemsDesignSource>();
/** The document is long and changes only with the ship. */
function sourceOf(instance: { documentJson: string }) {
  let source = parsed.get(instance);
  if (!source) {
    source = systemsDesignSource(instance.documentJson);
    if (source) parsed.set(instance, source);
  }
  return source;
}
/** The same name twice says nothing, so parts that share one are numbered. */
function numbered(names: readonly (readonly [id: string, name: string])[]) {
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
/** The switches of the server's view, by the id that the lines use. */
export const shipSwitch = (db: Db, shipId: string, id: string) =>
  [...db.ownShipSwitches.iter()].find(
    (s) => s.shipId === shipId && `mount:${s.mountId}` === id,
  );

export function shipControl(db: Db): ControlReadings {
  const actor = [...db.ownCharacters.iter()].find((c) => c.connected),
    instance = [...db.ownConstructionInstances.iter()].find(
      (i) => i.id === actor?.shipId,
    ),
    owned = [...db.ownShips.iter()].some((s) => s.id === actor?.shipId),
    source = owned && instance && sourceOf(instance);
  if (!instance || !source)
    return empty(
      "No ship of yours here",
      "Only the owner of a ship reads and switches its machines.",
    );
  const { doc, catalogRevision } = source,
    shipId = instance.id;
  const here = <T extends { shipId: string }>(rows: Iterable<T>) =>
    [...rows].filter((row) => row.shipId === shipId);
  const slots = here(db.ownShipMountSlots.iter()),
    { endpoints } = derivePrefabServiceEndpoints(doc, catalogRevision, slots),
    defs = new Map(
      shipComponentCatalogFor(catalogRevision).components.map((d) => [d.id, d]),
    );
  const fitted = new Map(doc.mounts.map((m) => [m.id, m.component]));
  for (const slot of slots)
    fitted.set(
      slot.mountId,
      slot.socketedItemId ? slot.componentDefinitionId : "",
    );
  const switches = new Map(
      here(db.ownShipSwitches.iter()).map((s) => [`mount:${s.mountId}`, s]),
    ),
    devices = new Map(
      here(db.ownShipPowerDevices.iter()).map((d) => [d.mountId, d]),
    ),
    damage = new Map(
      here(db.ownShipComponentDamage.iter()).map((d) => [d.objectId, d]),
    ),
    grid = here(db.ownShipPower.iter())[0],
    fittings = here(db.ownAuthoredFlightPowerFittings.iter()),
    engines = new Map(
      shipEngines(fittings, doc).map((e) => [`mount:${e.mountId}`, e]),
    );
  const names = numbered(
    [...fitted].flatMap(([mount, component]) => {
      const id = `mount:${mount}`,
        def = defs.get(component);
      return def ? [[id, engines.get(id)?.label ?? def.name] as const] : [];
    }),
  );
  const parts = [...fitted].flatMap(([mount, component]): ControlPart[] => {
    const id = `mount:${mount}`,
      name = names.get(id);
    if (!name) return [];
    const device = devices.get(id),
      hit = damage.get(id),
      on = switches.get(id)?.enabled ?? true,
      powered = fittings.find((f) => f.sourceDeviceId === `mount-${mount}`);
    return [
      {
        id,
        component,
        name,
        on,
        destroyed: hit?.state === "destroyed",
        performance: hit?.performance,
        running: device?.running,
        energyJ: device?.energyJ,
        supply: powered
          ? Number(powered.powered)
          : !grid || grid.brownout
            ? undefined
            : Number(grid.corePowered),
      },
    ];
  });
  const places = new Map(endpoints.map((e) => [e.nodeId, e])),
    deckIds = new Map(
      [...db.ownConstructionDecks.iter()]
        .filter((d) => d.instanceId === shipId)
        .map((d) => [d.id, d.sourceDeckId || d.id]),
    );
  // A ship nobody laid lines in works on the standard ones of its plan.
  const laid = here(db.ownShipServiceRoutes.iter()),
    runs: ControlRun[] = laid.length
      ? laid.flatMap((r) => {
          try {
            return [
              {
                id: r.routeId,
                channel: CHANNEL[r.networkKind]!,
                from: r.fromNodeId,
                to: r.toNodeId,
                cut: r.severed,
                deck: deckIds.get(r.deckId) ?? r.deckId,
                points: parseAndValidateRouteWaypoints(r.waypointsJson),
              },
            ];
          } catch {
            return [];
          }
        })
      : deriveDefaultPrefabServiceGraph(doc, catalogRevision, {
          mountSlots: slots,
        }).routes.map((r) => ({
          id: r.routeId,
          channel: CHANNEL[r.networkKind]!,
          from: r.fromNodeId,
          to: r.toNodeId,
          cut: false,
          deck: r.deckId,
          points: r.waypoints,
        }));
  const readings = sortControl(readControl(catalogRevision, parts, runs));
  const entries = readings.map((reading): ControlEntry => {
    const place = places.get(reading.id),
      control = switches.get(reading.id);
    return {
      ...reading,
      on: control?.enabled ?? true,
      at: place && [place.x, place.y],
      deck: place?.deckId,
      refusal: !control
        ? "It has no switch of its own"
        : control.reachable || control.atConsole
          ? undefined
          : "Go to the machine or to a console",
    };
  });
  const toShip = prefabToShipMetres(doc),
    hull = doc.volumes.flatMap((volume, i) => {
      const { outline } = volumeGeometry(volume);
      return outline
        ? [
            {
              id: `hull-${i}`,
              loops: [outline.outer, ...outline.holes].map((loop) =>
                loop.map(toShip),
              ),
              tone:
                volume.kind === "plate"
                  ? ("plate" as const)
                  : ("hull" as const),
            },
          ]
        : [];
    });
  const used = new Set(endpoints.map((e) => e.deckId)),
    decks = [...used].sort().map((id, i) => ({
      id,
      name: `Deck ${i + 1}`,
      areas: hull,
    }));
  const cuts = runs.filter((r) => r.cut).length,
    stores = entries.filter((e) => e.charge !== undefined),
    capacity = parts.reduce(
      (sum, p) => sum + (defs.get(p.component)?.power.storageKwh ?? 0) * 3.6e6,
      0,
    );
  const available = parts.reduce(
    (sum, p) =>
      sum +
      (p.on && !p.destroyed && p.running
        ? (defs.get(p.component)?.power.generationKw ?? 0) *
          (p.performance ?? 1)
        : 0),
    0,
  );
  const alerts: ControlReadings["alerts"] = [
    ...(grid?.brownout
      ? [
          {
            id: "short",
            tone: "danger" as const,
            title: "Not enough power",
            detail:
              "Switch something off, or start another reactor or battery.",
          },
        ]
      : grid && !grid.corePowered
        ? [
            {
              id: "dark",
              tone: "danger" as const,
              title: "The ship has no power",
              detail: "Check the reactor, its fuel and the batteries.",
            },
          ]
        : []),
    ...(cuts
      ? [
          {
            id: "cuts",
            tone: "warning" as const,
            title: cuts === 1 ? "One line is cut" : `${cuts} lines are cut`,
          },
        ]
      : []),
  ];
  return {
    title: "Machines and lines",
    alerts:
      alerts.length || !grid
        ? alerts
        : [{ id: "fine", tone: "success", title: "Every machine has power" }],
    meters: grid
      ? [
          {
            label: "Power in use",
            value: grid.demandW,
            max: Math.max(available * 1000, 1),
            text: `${kilowatts(grid.demandW / 1000)} of ${kilowatts(available)}`,
            bad: "high",
          },
          ...(stores.length
            ? [
                {
                  label: "Stored power",
                  value: grid.energyJ,
                  max: capacity,
                  text: `${Math.round((grid.energyJ / (capacity || 1)) * 100)}%`,
                  bad: "low" as const,
                },
              ]
            : []),
        ]
      : [],
    breakers: [],
    entries,
    decks,
    runs,
  };
}
