import { volumeGeometry } from "@sidereal/content/ship-prefab";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { buildSystemsDesign } from "@sidereal/sim/ship-systems-design";
import { parseAndValidateRouteWaypoints } from "@sidereal/sim/ship-service-routes";
import type {
  SystemsMap,
  MapLine,
  MapPoint,
} from "@sidereal/canvas-ui/ship-systems";
import { logicPortNames } from "./part-places";
import { servicePlan, type PlanScope } from "./service-plan";
import type { SystemsDesignSource } from "./systems-design-source";

type InstalledRoute = {
  shipId: string;
  fromNodeId: string;
  toNodeId: string;
  networkKind: string;
  waypointsJson: string;
  severed: boolean;
};
type ContainerPoint = { shipId: string; id: string; x: number; y: number };
/** Prefab coordinates rotate into the same ship-local frame as persisted runs. */
export function systemsMap(
  source: SystemsDesignSource,
  scope: PlanScope,
  routes: Iterable<InstalledRoute>,
  cargo: Iterable<ContainerPoint>,
  storage?: Storage,
): SystemsMap {
  const { doc, catalogRevision } = source;
  const toShip = prefabToShipMetres(doc);
  const hulls = doc.volumes.flatMap((volume) => {
    const outline = volumeGeometry(volume).outline;
    return outline
      ? [
          {
            loops: [outline.outer, ...outline.holes].map((loop) =>
              loop.map(toShip),
            ),
            plate: volume.kind === "plate",
          },
        ]
      : [];
  });
  const design = buildSystemsDesign(doc, catalogRevision);
  servicePlan(design, scope, () => {}, storage);
  const locations = new Map<string, MapPoint>();
  const thermal = new Map<
    string,
    { active: number; reject: number; component: string }
  >();
  for (const c of design.components) {
    const [a, b] = c.bounds;
    locations.set(c.id, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    thermal.set(c.id, {
      component: c.definition.id,
      active: c.definition.heat.activeKw,
      reject: c.definition.heat.rejectionKw,
    });
  }
  const walls = doc.edges.map((edge) => [toShip(edge.a), toShip(edge.b)]);
  for (const c of cargo)
    if (c.shipId === scope.shipId) locations.set("cargo:" + c.id, [c.x, c.y]);
  for (const d of doc.logic?.devices ?? []) {
    const edge = doc.edges.find((e) => e.id === d.door);
    const p = d.at
      ? toShip(d.at)
      : edge
        ? toShip([(edge.a[0] + edge.b[0]) / 2, (edge.a[1] + edge.b[1]) / 2])
        : locations.get("mount:" + d.door);
    if (p) locations.set("logic:" + d.id, p);
  }
  // A virtual controller has no footprint. Anchor its symbol to its connected devices.
  for (const d of doc.logic?.devices ?? []) {
    if (d.kind !== "airlock-controller") continue;
    const neighbours = new Set<string>();
    for (const l of doc.logic?.links ?? []) {
      if (l.from.device === d.id) neighbours.add(l.to.device);
      if (l.to.device === d.id) neighbours.add(l.from.device);
    }
    const points = Array.from(neighbours, (k) =>
      locations.get("logic:" + k),
    ).filter((p): p is MapPoint => !!p);
    if (points.length) {
      const mean = (i: 0 | 1) =>
        points.reduce((sum, p) => sum + p[i], 0) / points.length;
      locations.set("logic:" + d.id, [mean(0), mean(1)]);
    }
  }
  const installed: MapLine[] = [];
  let skipped = 0;
  for (const route of routes) {
    if (route.shipId !== scope.shipId) continue;
    try {
      installed.push({
        channel:
          route.networkKind === "life_support"
            ? "ventilation"
            : route.networkKind,
        from: route.fromNodeId,
        to: route.toNodeId,
        points: parseAndValidateRouteWaypoints(route.waypointsJson),
        broken: route.severed,
      });
    } catch {
      skipped++;
    }
  }
  const portName = logicPortNames(doc);
  for (const l of doc.logic?.links ?? []) {
    const from = "logic:" + l.from.device,
      to = "logic:" + l.to.device;
    const a = locations.get(from),
      b = locations.get(to);
    if (a && b)
      installed.push({
        channel: "signal",
        from,
        to,
        points: [a, b],
        signal: portName(l.from) + " → " + portName(l.to),
      });
  }
  const planned = design.routes.map((r) => ({
    channel: r.channel,
    from: r.from.split("/")[0],
    to: r.to.split("/")[0],
    points: r.points.map(([x, y]): MapPoint => [x, y]),
  }));
  return { hulls, walls, locations, thermal, installed, planned, skipped };
}
