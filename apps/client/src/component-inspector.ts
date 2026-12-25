import { SHIP_LOGIC_DEVICES } from "@sidereal/content/ship-logic";
import {
  prefabMountObjectId,
  shipComponentCatalogFor,
} from "@sidereal/sim/prefab-ship-systems";
import { prefabPartSourceId } from "@sidereal/sim/prefab-flight";
import type { ComponentDirectory } from "@sidereal/canvas-ui/ship-systems";
import { describeFrameKind } from "./ship-repair-fit";
import { jetsOfExhaust, type RemoteExhaustRow } from "./remote-exhaust";
import type { SystemsDesignSource } from "./systems-design-source";

type Rows<T> = Iterable<T & { shipId: string }>;
export type ComponentReadings = {
  exhaust: Iterable<RemoteExhaustRow>;
  slots: Rows<{
    mountId: string;
    socketedItemId: string;
    componentDefinitionId: string;
    frameKind: string;
  }>;
  routes: Rows<{
    fromNodeId: string;
    toNodeId: string;
    networkKind: string;
    severed: boolean;
  }>;
  devices: Rows<{
    mountId: string;
    definition: string;
    running: boolean;
    energyJ: number;
  }>;
  damage: Rows<{
    objectId: string;
    performance: number;
    state: string;
    componentId: string;
  }>;
  logic: Rows<{ deviceId: string; kind: string; state: string }>;
  cargo: Rows<{
    id: string;
    label: string;
    gridWidth: number;
    gridHeight: number;
    maxMassKg: number;
    deckId: string;
  }>;
};

/** Join only the selected owner's ship. An empty persisted socket supersedes the prefab. */
export function componentDirectory(
  source: SystemsDesignSource,
  shipId: string,
  data: ComponentReadings,
): ComponentDirectory {
  const { doc, catalogRevision } = source;
  const here = <T extends { shipId: string }>(rows: Iterable<T>) =>
    Array.from(rows).filter((row) => row.shipId === shipId);
  const defs = new Map(
    shipComponentCatalogFor(catalogRevision).components.map((d) => [d.id, d]),
  );
  const installed = new Map(
    doc.mounts.map((m) => [
      m.id,
      { component: m.component, location: String(m.attach), origin: "Prefab" },
    ]),
  );
  for (const s of here(data.slots)) {
    installed.set(s.mountId, {
      component: s.socketedItemId ? s.componentDefinitionId : "",
      location: s.frameKind,
      origin: "Socket",
    });
  }
  const routes = here(data.routes);
  const power = new Map(here(data.devices).map((d) => [d.mountId, d]));
  const damage = new Map(here(data.damage).map((d) => [d.objectId, d]));
  const output = new Map<string, number>();
  for (const [source, throttle] of here(data.exhaust).flatMap((ship) => [
    ...jetsOfExhaust(ship),
  ])) {
    const sourceId = source.split("#", 1)[0];
    output.set(sourceId, Math.max(output.get(sourceId) ?? 0, throttle));
  }
  const signals = new Map(here(data.logic).map((d) => [d.deviceId, d]));
  const result: ComponentDirectory[number][] = [];
  for (const [mount, m] of installed) {
    const id = prefabMountObjectId(mount);
    const d = defs.get(m.component);
    const device = power.get(id);
    const reading =
      d &&
      device?.definition === catalogRevision + "/" + d.id + "@" + d.revision
        ? device
        : undefined;
    const hit = damage.get(id);
    const condition = hit && hit.componentId === m.component ? hit : undefined;
    const live: string[] = [];
    const throttle = output.get(prefabPartSourceId.mount(mount));
    if (d?.propulsion && throttle !== undefined)
      live.push("Peak nozzle · " + Math.round(throttle * 100) + "%");
    if (condition)
      live.push(
        condition.state +
          " · " +
          Math.round(condition.performance * 100) +
          "% performance",
      );
    if (d && reading && d.power.generationKw > 0)
      live.push(reading.running ? "Generator running" : "Generator stopped");
    if (d && reading && d.power.storageKwh > 0)
      live.push((reading.energyJ / 3600000).toFixed(2) + " kWh stored");
    const location = m.location.includes(".")
      ? describeFrameKind(m.location)
      : m.location;
    const details = [
      m.origin +
        " · " +
        location +
        (d ? " · " + d.family + " · " + d.sizeClass : ""),
    ];
    if (d) {
      details.push(
        "Rated · " +
          d.power.idleKw +
          " kW idle / " +
          d.power.activeKw +
          " kW active",
      );
      if (d.power.generationKw)
        details.push("Rated output · " + d.power.generationKw + " kW");
      if (d.propulsion) details.push("Drive requests · IFCS at helm");
    }
    const links = routes
      .filter((r) => r.fromNodeId === id || r.toNodeId === id)
      .map(
        (r) =>
          (r.severed ? "Severed · " : "") +
          r.networkKind +
          " ↔ " +
          (r.fromNodeId === id ? r.toNodeId : r.fromNodeId),
      );
    for (const a of doc.logic?.devices ?? [])
      if (a.door === mount) links.push("Actuator · " + a.id);
    result.push({
      id,
      group: "Mounts",
      definition: m.component,
      name: d?.name || m.component || "Empty socket",
      status:
        live.join(" · ") || (m.component ? "No live reading" : "Unoccupied"),
      details,
      links,
      ports:
        d?.ports.map(
          (p) =>
            p.channel.slice(0, 1).toUpperCase() +
            p.channel.slice(1) +
            " · " +
            p.direction,
        ) ?? [],
    });
  }
  for (const dev of doc.logic?.devices ?? []) {
    const spec = SHIP_LOGIC_DEVICES[dev.kind];
    const row = signals.get(dev.id);
    const links = (doc.logic?.links ?? [])
      .filter((l) => l.from.device === dev.id || l.to.device === dev.id)
      .map((l) =>
        l.from.device === dev.id
          ? l.from.port + " → " + l.to.device + "." + l.to.port
          : l.from.device + "." + l.from.port + " → " + l.to.port,
      );
    if (dev.door) links.unshift("Drives · " + dev.door);
    result.push({
      id: "logic:" + dev.id,
      group: "Logic",
      buttonId: dev.kind === "button" ? dev.id : undefined,
      name: spec.name,
      status: row?.kind === dev.kind ? row.state : "No live reading",
      details: [
        spec.placement +
          " · " +
          (dev.kind === "button"
            ? "Press locally when permitted"
            : "Controlled by wired signals"),
      ],
      links,
      ports: spec.ports.map(
        (p) => p.id + " · " + p.signal + " / " + p.direction,
      ),
    });
  }
  for (const c of here(data.cargo)) {
    result.push({
      id: "cargo:" + c.id,
      group: "Cargo",
      name: c.label || "Cargo container",
      status:
        c.gridWidth +
        " × " +
        c.gridHeight +
        " grid · " +
        c.maxMassKg +
        " kg limit",
      details: [c.deckId, "Transfers · use inventory within reach"],
      links: [],
      ports: [],
    });
  }
  return result;
}
