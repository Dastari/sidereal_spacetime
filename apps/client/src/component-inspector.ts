import { partReading, type PartSample } from "./part-readings";
import { SHIP_LOGIC_DEVICES } from "@sidereal/content/ship-logic";
import {
  prefabMountObjectId,
  shipComponentCatalogFor,
} from "@sidereal/sim/prefab-ship-systems";
import { prefabPartSourceId } from "@sidereal/sim/prefab-flight";
import type { ComponentDirectory } from "@sidereal/canvas-ui/ship-systems";
import {
  describeFrameKind,
  nearestRoom,
  networkLabelOf,
} from "./ship-repair-fit";
import { logicPortNames, partLine, shipParts } from "./part-places";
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
  devices: Rows<
    PartSample & {
      mountId: string;
      definition: string;
      running: boolean;
      energyJ: number;
    }
  >;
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
    x: number;
    y: number;
  }>;
  /** Parts that somebody has switched off, by object id. */
  off: ReadonlySet<string>;
  /** What each part gets of the power it asks for when that is not all, 0..1. Undefined: the grid
   * cannot be read. */
  short: Readonly<Record<string, number>> | undefined;
};
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Where a built-in part sits. A part in a socket is named after its mount frame. */
const SEAT = {
  top: "Stands on the roof",
  face: "On the outer hull",
  edge: "In the outer wall",
  interior: "Inside the ship",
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
      { component: m.component, location: SEAT[m.attach] },
    ]),
  );
  for (const s of here(data.slots)) {
    installed.set(s.mountId, {
      component: s.socketedItemId ? s.componentDefinitionId : "",
      location: describeFrameKind(s.frameKind),
    });
  }
  const parts = shipParts(doc, catalogRevision);
  /** The other end of a line, in words. */
  const named = (id: string) => {
    if (id.startsWith("feedthrough:")) return "The other deck";
    const part = parts.get(id),
      fitted = installed.get(id.slice(id.indexOf(":") + 1));
    const name =
      (id.startsWith("mount:") && fitted && defs.get(fitted.component)?.name) ||
      part?.name;
    return name ? partLine({ name, place: part?.place }) : "Another part";
  };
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
      live.push("Thrust " + Math.round(throttle * 100) + "%");
    const share = data.short?.[id] ?? 1;
    if (d && data.off.has(id)) live.push("Switched off");
    else if (d && share <= 0)
      live.push(d.propulsion ? "No power or fuel" : "No power");
    else if (d && share < 1)
      live.push(`Gets ${Math.round(share * 100)}% of its power`);
    if (condition && condition.state !== "pristine")
      live.push(
        condition.performance > 0
          ? `${sentence(condition.state)}, works at ${Math.round(condition.performance * 100)}%`
          : sentence(condition.state),
      );
    if (d && reading && d.power.generationKw > 0)
      live.push(reading.running ? "Generator running" : "Generator stopped");
    if (d && reading && d.power.storageKwh > 0)
      live.push((reading.energyJ / 3600000).toFixed(2) + " kWh stored");
    if (d && reading)
      for (const { label, value } of partReading(reading, d)?.figures ?? [])
        live.push(label + " " + value);
    const details = [m.location];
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
      if (d.propulsion) details.push("Flown from the helm");
    }
    const links = routes
      .filter((r) => r.fromNodeId === id || r.toNodeId === id)
      .map(
        (r) =>
          (r.severed ? "Severed · " : "") +
          networkLabelOf(r.networkKind) +
          " ↔ " +
          named(r.fromNodeId === id ? r.toNodeId : r.fromNodeId),
      );
    for (const a of doc.logic?.devices ?? [])
      if (a.door === mount) links.push(named("logic:" + a.id));
    result.push({
      id,
      group: "Mounts",
      definition: m.component,
      name: d?.name || m.component || "Empty socket",
      place: parts.get(id)?.place,
      // Damage and switches are always known; without the grid nobody can say that it runs.
      status:
        live.join(" · ") ||
        (!m.component ? "Unoccupied" : data.short ? "Works" : "Undamaged"),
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
  const portName = logicPortNames(doc);
  for (const dev of doc.logic?.devices ?? []) {
    const spec = SHIP_LOGIC_DEVICES[dev.kind];
    const row = signals.get(dev.id);
    const links = (doc.logic?.links ?? [])
      .filter((l) => l.from.device === dev.id || l.to.device === dev.id)
      .map((l) =>
        l.from.device === dev.id
          ? portName(l.from) +
            " → " +
            named("logic:" + l.to.device) +
            " · " +
            portName(l.to)
          : named("logic:" + l.from.device) +
            " · " +
            portName(l.from) +
            " → " +
            portName(l.to),
      );
    if (dev.door)
      links.unshift(
        "Drives · " +
          named((installed.has(dev.door) ? "mount:" : "door:") + dev.door),
      );
    result.push({
      id: "logic:" + dev.id,
      group: "Logic",
      buttonId: dev.kind === "button" ? dev.id : undefined,
      name: spec.name,
      place: parts.get("logic:" + dev.id)?.place,
      status:
        row?.kind === dev.kind ? sentence(row.state) : "No reading from here",
      details: [
        dev.kind === "button"
          ? "Pressed by hand, from beside it"
          : "Works by its wires",
      ],
      links,
      ports: spec.ports.map(
        (p) => p.label + " · " + (p.direction === "in" ? "Input" : "Output"),
      ),
    });
  }
  for (const c of here(data.cargo)) {
    const room = nearestRoom(c.x, c.y, 0, doc)?.label.trim();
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
      place: room && sentence(room.toLowerCase()),
      details: ["Transfers · use inventory within reach"],
      links: [],
      ports: [],
    });
  }
  return result;
}
