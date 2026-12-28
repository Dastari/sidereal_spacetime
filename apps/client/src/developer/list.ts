import {
  iconPainter,
  nameText,
  type KitIcon,
  type TreeItem,
} from "@sidereal/canvas-ui/kit";
import { gateLookOfPlan } from "@sidereal/content/jump-gates";
import type { DeveloperKind, Found, LookAnswer } from "./answers";

export const KIND_ICONS: Readonly<Record<DeveloperKind, KitIcon>> = {
  ship: "freighter",
  station: "station",
  person: "user",
  item: "cargo",
  body: "planet",
  rock: "asteroid",
  system: "orbit",
};
export const KIND_NAMES: Readonly<
  Record<DeveloperKind, readonly [one: string, many: string]>
> = {
  ship: ["Ship", "Ships"],
  station: ["Station", "Stations"],
  person: ["Person", "People"],
  item: ["Item", "Items"],
  body: ["Star, planet or moon", "Stars, planets and moons"],
  rock: ["Asteroid", "Asteroids"],
  system: ["Star system", "Star systems"],
};
export const nodeId = (kind: DeveloperKind, id: string) => `${kind}|${id}`;
export function readNodeId(node: string) {
  const at = node.indexOf("|");
  return at < 0
    ? undefined
    : { kind: node.slice(0, at) as DeveloperKind, id: node.slice(at + 1) };
}

export const distance = (m: number) =>
  m < 1000
    ? `${Math.round(m)} m`
    : m < 1e5
      ? `${(m / 1000).toFixed(1)} km`
      : m < 1e9
        ? `${Math.round(m / 1000)
            .toLocaleString("en")
            .replace(/,/g, " ")} km`
        : `${(m / 1e9).toFixed(1)} million km`;

const painters = new Map<KitIcon, ReturnType<typeof iconPainter>>();
const icon = (kind: DeveloperKind) => {
  const name = KIND_ICONS[kind];
  let paint = painters.get(name);
  if (!paint) painters.set(name, (paint = iconPainter(name)));
  return paint;
};

/** A jump gate stands there as its solid parts, each a station of the same name: say so. */
export function gatePartWords({ id, planId }: { id: string; planId?: string }) {
  const look = planId === undefined ? undefined : gateLookOfPlan(planId);
  if (!look) return undefined;
  const part = /-(\d+)$/.exec(id)?.[1];
  return part && look.parts.length > 1
    ? `Jump gate, part ${part} of ${look.parts.length}`
    : "Jump gate";
}

/** The system as a list. `aboard` holds the people that were asked for, by vessel. */
export function worldNodes(
  look: Pick<LookAnswer, "ships" | "stations"> &
    Pick<LookAnswer, "bodies" | "rocks">,
  systems: readonly Found[],
  aboard: ReadonlyMap<string, readonly Found[]>,
): { nodes: TreeItem[]; total: number } {
  const found = (f: Found): TreeItem => ({
    id: nodeId(f.kind, f.id),
    label: nameText(f.name),
    detail: f.detail,
    icon: icon(f.kind),
    ...(f.kind === "person" && within(f.id)),
  });
  const within = (id: string) => {
    const known = aboard.get(id);
    return known
      ? { children: known.map(found) }
      : { hasChildren: true as const };
  };
  const vessel =
    (kind: "ship" | "station") =>
    (v: {
      id: string;
      name: string;
      of?: string;
      planId?: string;
    }): TreeItem => ({
      id: nodeId(kind, v.id),
      label: v.name ? nameText(v.name) : "Without a name",
      // Many ships have the name of their design.
      detail: v.of ? nameText(v.of) : gatePartWords(v),
      icon: icon(kind),
      ...within(v.id),
    });
  const plain =
    (kind: "body" | "rock") =>
    (v: { id: string; name?: string }): TreeItem => ({
      id: nodeId(kind, v.id),
      label: v.name ? nameText(v.name) : v.id,
      icon: icon(kind),
    });
  // Things with the same name keep their order, whatever order the server answers in.
  const inOrder = (a = "", b = "") =>
    a.localeCompare(b, "en", { numeric: true });
  const byName = (a: TreeItem, b: TreeItem) =>
    inOrder(a.label, b.label) ||
    inOrder(a.detail, b.detail) ||
    inOrder(a.id, b.id);
  const group = (
    kind: DeveloperKind,
    children: readonly TreeItem[],
  ): TreeItem => ({
    id: "group-" + kind,
    label: KIND_NAMES[kind][1],
    icon: icon(kind),
    badge: { label: String(children.length) },
    children,
  });
  const nodes = [
    group("station", look.stations.map(vessel("station")).sort(byName)),
    group("ship", look.ships.map(vessel("ship")).sort(byName)),
    group("body", (look.bodies ?? []).map(plain("body")).sort(byName)),
    group("rock", (look.rocks ?? []).map(plain("rock")).sort(byName)),
    ...(systems.length > 1 ? [group("system", systems.map(found))] : []),
  ];
  return {
    nodes,
    total: nodes.reduce((sum, n) => sum + (n.children?.length ?? 0), 0),
  };
}
