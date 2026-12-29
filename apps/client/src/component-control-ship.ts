import { SHIP_RIGHT } from "@sidereal/sim/passenger-admission";
/** The machines and lines of the ship somebody is on, for the shared control
 * window (#337). It reads only what the server's views already show its owner. */
import type {
  ComponentControlState,
  ControlEntry,
  ControlRun,
} from "@sidereal/canvas-ui/component-control";
import { SHIP_POWER_STOP } from "@sidereal/canvas-ui/machines";
import { volumeGeometry } from "@sidereal/content/ship-prefab";
import type { DbConnection } from "@sidereal/net";
import { constructionInstances } from "@sidereal/net/visited-ship";
import {
  kilowatts,
  readControl,
  sortControl,
  type ControlLineChannel,
  type ControlPart,
} from "@sidereal/sim/component-control";
import { machineOfLane } from "@sidereal/sim/factory";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { shipComponentCatalogFor } from "@sidereal/sim/prefab-ship-systems";
import {
  POWER_CLASSES,
  powerClassOf,
  shipPowerPriority,
  type PowerClass,
} from "@sidereal/sim/ship-systems";
import {
  feedthroughLines,
  lineNodes,
  type LinePlan,
} from "@sidereal/sim/service-laying";
import {
  assertValidServiceNetworkKind,
  deriveDefaultPrefabServiceGraph,
  derivePrefabServiceEndpoints,
  parseAndValidateRouteWaypoints,
} from "@sidereal/sim/ship-service-routes";
import {
  airEntries,
  createShipLines,
  doorEntries,
  numbered,
  productionEntries,
} from "./component-control-aboard";
import { partReading } from "./part-readings";
import { shipEngines } from "./engine-names";
import { meteredDevices, powerText } from "./ship-stores";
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
const STEP_NAMES: Record<PowerClass, string> = {
  comfort: "Comfort",
  production: "Production and tools",
  flight: "Flight, defence and air",
};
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
/** The switches of the server's view, by the id that the lines use. */
export const shipSwitch = (db: Db, shipId: string, id: string) =>
  [...db.ownShipSwitches.iter()].find(
    (s) => s.shipId === shipId && `mount:${s.mountId}` === id,
  );

/** The lines of the ship. One that nobody laid lines in works on the standard ones
 * of its plan. */
export function livePlan(
  db: Db,
  shipId: string,
  { doc, catalogRevision }: SystemsDesignSource,
): {
  plan: LinePlan;
  laid: boolean;
  revision: bigint;
  /** Material the owner has paid for these lines. */
  paid: Record<string, number>;
} {
  const here = <T extends { shipId: string }>(rows: Iterable<T>) =>
      [...rows].filter((row) => row.shipId === shipId),
    rows = here(db.ownShipServiceRoutes.iter()),
    graph = here(db.ownShipServiceGraphState.iter())[0],
    revision = graph?.revision ?? 0n,
    paid = JSON.parse(graph?.paidJson ?? "{}") as Record<string, number>;
  if (!rows.length)
    return {
      plan: standardPlan(db, shipId, doc, catalogRevision),
      laid: false,
      revision,
      paid,
    };
  return {
    laid: true,
    revision,
    paid,
    plan: {
      routes: rows.flatMap((r) => {
        try {
          return [
            {
              routeId: r.routeId,
              deckId: r.deckId,
              networkKind: assertValidServiceNetworkKind(r.networkKind),
              fromNodeId: r.fromNodeId,
              toNodeId: r.toNodeId,
              waypoints: parseAndValidateRouteWaypoints(r.waypointsJson),
              severed: r.severed,
            },
          ];
        } catch {
          return [];
        }
      }),
      feedthroughs: here(db.ownShipServiceFeedthroughs.iter()).map((f) => ({
        ...f,
        networkKind: assertValidServiceNetworkKind(f.networkKind),
      })),
    },
  };
}
/** Worked out once for a plan and what is fitted in it: that takes a good part of a frame. */
function perFitting<T>(
  make: (source: SystemsDesignSource, slots: ReturnType<typeof slotsOf>) => T,
) {
  const known = new WeakMap<object, { key: string; made: T }>();
  return (db: Db, shipId: string, source: SystemsDesignSource) => {
    const slots = slotsOf(db, shipId),
      key = JSON.stringify([
        source.catalogRevision,
        slots.map((s) => [
          s.mountId,
          s.deckId,
          s.socketedItemId && s.componentDefinitionId,
        ]),
      ]);
    let last = known.get(source.doc);
    if (last?.key !== key)
      known.set(source.doc, (last = { key, made: make(source, slots) }));
    return last.made;
  };
}
const slotsOf = (db: Db, shipId: string) =>
  [...db.ownShipMountSlots.iter()].filter((s) => s.shipId === shipId);
const standardLines = perFitting(
  ({ doc, catalogRevision }, mountSlots): LinePlan =>
    deriveDefaultPrefabServiceGraph(doc, catalogRevision, { mountSlots }),
);
const serviceEnds = perFitting(
  ({ doc, catalogRevision }, slots) =>
    derivePrefabServiceEndpoints(doc, catalogRevision, slots).endpoints,
);
export const standardPlan = (
  db: Db,
  shipId: string,
  doc: SystemsDesignSource["doc"],
  catalogRevision: string,
): LinePlan => standardLines(db, shipId, { doc, catalogRevision });
/** What the lines of the ship under somebody's feet can join. */
export function shipLaying(db: Db) {
  const actor = [...db.ownCharacters.iter()].find((c) => c.connected),
    instance = [...db.ownConstructionInstances.iter()].find(
      (i) => i.id === actor?.shipId,
    ),
    source =
      instance &&
      [...db.ownShips.iter()].some((s) => s.id === instance.id) &&
      sourceOf(instance);
  if (!instance || !source) return undefined;
  const { doc, catalogRevision } = source,
    slots = [...db.ownShipMountSlots.iter()].filter(
      (s) => s.shipId === instance.id,
    ),
    decks = new Map(
      [...db.ownConstructionDecks.iter()]
        .filter((d) => d.instanceId === instance.id)
        .map((d) => [d.id, d.sourceDeckId || d.id]),
    ),
    { endpoints } = derivePrefabServiceEndpoints(doc, catalogRevision, slots);
  return {
    shipId: instance.id,
    live: livePlan(db, instance.id, source),
    standard: () => standardPlan(db, instance.id, doc, catalogRevision),
    nodes: (plan: LinePlan) =>
      lineNodes(plan, endpoints, (id) => decks.get(id) ?? id),
  };
}

/** Somebody works on the ship of another person, who let them aboard and use the cargo. Not told by
 * the switches: in an airlock or on the stairs there are none, for the owner either. */
export function isCrewHere(db: Db) {
  const actor = [...db.ownCharacters.iter()].find((c) => c.connected);
  const grant =
    actor &&
    [...(db.ownPassengerGrants?.iter() ?? [])].find(
      (g) =>
        !g.issuedByYou &&
        g.granteeId === actor.id &&
        g.shipId === actor.shipId &&
        g.duty,
    );
  if (grant?.rights) return !!(grant.rights & SHIP_RIGHT.machines);
  return (
    !!actor &&
    ![...db.ownShips.iter()].some((s) => s.id === actor.shipId) &&
    [...db.ownShipInventoryGrants.iter()].some(
      (g) =>
        g.shipId === actor.shipId && g.granteeId === actor.id && !g.revoked,
    )
  );
}

/** The ship whose machines somebody may read here: their own, or one they work on. */
export function shipHere(db: Db) {
  const actor = [...db.ownCharacters.iter()].find((c) => c.connected),
    instance = constructionInstances(db).find((i) => i.id === actor?.shipId),
    owned = [...db.ownShips.iter()].some((s) => s.id === actor?.shipId),
    // The server answers the owner and the crew, nobody else.
    crew = isCrewHere(db),
    source = (owned || crew) && instance && sourceOf(instance);
  return instance && source
    ? { actor, instance, shipId: instance.id, crew, source }
    : undefined;
}

/** Hull and walls of each deck, to find one's way under the floor. */
export function shipDecks(
  doc: SystemsDesignSource["doc"],
  used: Iterable<string>,
): ControlReadings["decks"] {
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
  return [...used].sort().map((id, i) => ({
    id,
    name: `Deck ${i + 1}`,
    areas: hull,
    walls: doc.edges
      .filter((e) => e.deck === Number(/\d+$/.exec(id)?.[0] ?? 0))
      .map((e) => [toShip(e.a), toShip(e.b)]),
  }));
}
export const shipRuns = (plan: LinePlan, deckOf = (id: string) => id) =>
  plan.routes.map((r): ControlRun => ({
    id: r.routeId,
    channel: CHANNEL[r.networkKind]!,
    from: r.fromNodeId,
    to: r.toNodeId,
    cut: r.severed,
    deck: deckOf(r.deckId),
    points: r.waypoints,
  }));
export const shipRisers = (plan: LinePlan, deckOf = (id: string) => id) =>
  plan.feedthroughs.flatMap((f) =>
    [f.fromDeckId, f.toDeckId].map((deck) => ({
      id: `feedthrough:${f.feedthroughId}@${deck}`,
      name: "Pipe to the other deck",
      at: [f.x, f.y] as [number, number],
      deck: deckOf(deck),
      channel: CHANNEL[f.networkKind]!,
    })),
  );

/** Every part that is fitted in the ship, with its state, and the lines that feed it. */
export function shipFitments(
  db: Db,
  aboard: NonNullable<ReturnType<typeof shipHere>>,
  draft?: LinePlan,
) {
  const { shipId, source } = aboard,
    { doc, catalogRevision } = source;
  const here = <T extends { shipId: string }>(rows: Iterable<T>) =>
    [...rows].filter((row) => row.shipId === shipId);
  const slots = here(db.ownShipMountSlots.iter()),
    endpoints = serviceEnds(db, shipId, source),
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
    devices = new Map(here(meteredDevices(db)).map((d) => [d.mountId, d])),
    damage = new Map(
      here(db.ownShipComponentDamage.iter()).map((d) => [d.objectId, d]),
    ),
    grid = here(db.ownShipPower.iter())[0],
    short = JSON.parse(grid?.shortJson || "{}") as Record<string, number>,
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
        // What the solve gave it. A guest is not told, and reads only the state of the ship.
        supply:
          short[id] ??
          (powered
            ? Number(powered.powered)
            : !grid || (grid.brownout && !grid.shortJson)
              ? undefined
              : Number(grid.corePowered)),
      },
    ];
  });
  const places = new Map(endpoints.map((e) => [e.nodeId, e])),
    deckIds = new Map(
      [...db.ownConstructionDecks.iter()]
        .filter((d) => d.instanceId === shipId)
        .map((d) => [d.id, d.sourceDeckId || d.id]),
    );
  const deckOf = (id: string) => deckIds.get(id) ?? id,
    live = livePlan(db, shipId, source),
    plan = draft ?? live.plan;
  const runs = shipRuns(plan, deckOf);
  const readings = readControl(
    catalogRevision,
    parts,
    [...runs, ...feedthroughLines(plan)],
    true,
  );
  const fitments = readings.map((reading): ControlEntry => {
    const place = places.get(reading.id),
      control = switches.get(reading.id),
      device = devices.get(reading.id),
      part = defs.get(fitted.get(reading.id.slice(6)) ?? ""),
      instrument = device && part && partReading(device, part);
    return {
      ...reading,
      figures: instrument
        ? [...instrument.figures, ...reading.figures]
        : reading.figures,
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
  return {
    endpoints,
    defs,
    devices,
    parts,
    grid,
    deckOf,
    plan,
    runs,
    fitments,
  };
}

export function shipControl(
  db: Db,
  draft?: LinePlan,
  /** Lives as long as the window, so that machines go on between two messages. */
  lines = createShipLines(),
): ControlReadings {
  const aboard = shipHere(db);
  if (!aboard)
    return empty(
      "Not a ship you work on",
      "The owner and the crew read and switch its machines. The owner makes somebody aboard crew with Cargo access.",
    );
  const { actor, shipId, crew, source } = aboard,
    { doc, catalogRevision } = source;
  const here = <T extends { shipId: string }>(rows: Iterable<T>) =>
    [...rows].filter((row) => row.shipId === shipId);
  const {
    endpoints,
    defs,
    devices,
    parts,
    grid,
    deckOf,
    plan,
    runs,
    fitments,
  } = shipFitments(db, aboard, draft);
  const used = new Set(endpoints.map((e) => e.deckId)),
    deckAt = (deck: number) =>
      [...used].find((id) => Number(/\d+$/.exec(id)?.[0] ?? 0) === deck),
    spot = [...db.ownConstructionLocation.iter()].find(
      (l) => l.characterId === actor?.id,
    ),
    logic = here(db.visibleShipLogic.iter()),
    production = productionEntries(
      lines(
        [...db.visibleFactoryLines.iter()].filter(
          (l) => l.instanceId === shipId,
        ),
      ),
      { deckId: spot?.deckId, x: actor?.localX ?? 0, y: actor?.localY ?? 0 },
      deckOf,
    ),
    entries = sortControl([
      ...fitments,
      ...production,
      ...airEntries(
        doc,
        catalogRevision,
        here(db.ownShipAtmosphere.iter()),
        logic,
        deckAt,
      ),
      ...doorEntries(doc, catalogRevision, logic, deckAt),
    ]),
    decks = shipDecks(doc, used),
    risers = shipRisers(plan, deckOf);
  // Tools and production lines share a step. What makes or stores power has none.
  const steps = new Map(
    parts.flatMap((p) => {
      const def = defs.get(p.component);
      return def &&
        def.power.activeKw > 0 &&
        !def.power.generationKw &&
        !def.power.storageKwh &&
        p.on &&
        !p.destroyed
        ? [
            [
              p.id,
              {
                step: powerClassOf(shipPowerPriority(def)),
                dark: (p.supply ?? 1) < 0.995,
              },
            ] as const,
          ]
        : [];
    }),
  );
  const drawing = [
    ...steps.values(),
    ...production
      .filter(
        (e) => e.id.startsWith("machine:") && machineOfLane(e.id) === e.id,
      )
      .map((e) => ({
        step: "production" as const,
        dark: e.missing[0] === SHIP_POWER_STOP.title,
      })),
  ];
  const shortage = POWER_CLASSES.flatMap((step) => {
    const all = drawing.filter((d) => d.step === step);
    return all.length
      ? [
          {
            name: STEP_NAMES[step],
            total: all.length,
            dark: all.filter((d) => d.dark).length,
          },
        ]
      : [];
  });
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
              detail:
                "Start a reactor by hand: go to it and hold the key shown there. It needs fuel. Or dock at a station.",
            },
          ]
        : production.some((e) => e.missing[0] === SHIP_POWER_STOP.title)
          ? [
              {
                id: "production",
                tone: "warning" as const,
                title: "Production waits for ship power",
                detail: SHIP_POWER_STOP.advice,
              },
            ]
          : []),
    ...([...devices.values()].some((d) => d.airLow)
      ? [
          {
            id: "life-support",
            tone: "warning" as const,
            title: "Check life support",
            detail:
              "Dock to refill oxygen and water. Use a patch kit to service a worn filter.",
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
    // The server shows whoever is not the owner only the rooms they can see.
    ...(crew
      ? [
          {
            id: "sight",
            tone: "primary" as const,
            title: "Production and air: only rooms in your sight",
            detail: "Go there to read the machines and the air of the others.",
          },
        ]
      : []),
  ];
  return {
    title: "Machines and lines",
    alerts:
      alerts.some((a) => a.tone !== "primary") || !grid
        ? alerts
        : [
            {
              id: "fine",
              tone: "success",
              title: crew ? "Every part has power" : "Every machine has power",
            },
            ...alerts,
          ],
    meters: grid
      ? [
          {
            label: "Power in use",
            // A station that feeds the ship gives what it asks for: no warning.
            value: grid.demandW,
            max: Math.max(available * 1000, grid.generationW * 1.25, 1),
            text: powerText(grid, available),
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
    shortage: grid && shortage,
    breakers: [],
    entries,
    decks,
    runs,
    risers,
  };
}
