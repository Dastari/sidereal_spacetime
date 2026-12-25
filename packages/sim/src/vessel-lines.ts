/**
 * Pipes and cables under the floor of a ship design (#876, #188). The rules are those of a player who lays
 * lines in their ship (`service-laying.ts`); a design keeps its own list, and every ship that is built from
 * it runs on that. Pure: the designer shows it, and the server does it.
 */
import type { Bill } from "@sidereal/content/industry-core";
import {
  prefabOrigin,
  readShipPrefab,
  type PrefabComponentCatalog,
  type PrefabServiceLine,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  layLine,
  lineNodes,
  linePath,
  linesCost,
  removeLine,
  type LinePlan,
} from "./service-laying";
import {
  derivePrefabServiceDeckBounds,
  derivePrefabServiceEndpoints,
  deriveDefaultPrefabServiceGraph,
  isRouteWithinDeckBounds,
  isValidServiceNetworkKind,
  type PersistedServiceRouteInput,
  type RouteWaypoint2D,
  type ServiceRouteNetworkKind,
} from "./ship-service-routes";

/** One step on the lines of a draft. Corners in ship metres, as the map of the lines shows them. */
export type VesselLineCommand =
  | {
      do: "lay-line";
      kind: ServiceRouteNetworkKind;
      from: string;
      to: string;
      corners: RouteWaypoint2D[];
    }
  | { do: "take-line"; id: string }
  | { do: "standard-lines" }
  /** What undo puts back. */
  | { do: "lines"; lines: PrefabServiceLine[] | null };

type Doc = ShipPrefabDocumentV1;
/** The lines that a ship of this design runs on. */
export const designLines = (doc: Doc, catalogRevision: string): LinePlan =>
  deriveDefaultPrefabServiceGraph(doc, catalogRevision);
export const designLineNodes = (doc: Doc, catalogRevision: string) =>
  lineNodes(
    designLines(doc, catalogRevision),
    derivePrefabServiceEndpoints(doc, catalogRevision).endpoints,
  );

const withLines = (
  { serviceLines: _, ...doc }: Doc,
  lines: PrefabServiceLine[] | null,
): Doc => (lines ? { ...doc, serviceLines: lines } : doc);
/** The material in the lines of a design beyond the standard ones, which every ship comes with. It is
 * counted as at the console of a ship (`linesCost`), so that neither place is the cheaper one. */
export const designLinesCost = (doc: Doc, catalogRevision: string): Bill =>
  doc.serviceLines
    ? linesCost(
        designLines(doc, catalogRevision),
        designLines(withLines(doc, null), catalogRevision),
      )
    : {};
export const sameLines = (a: Doc, b: Doc) =>
  JSON.stringify(a.serviceLines) === JSON.stringify(b.serviceLines);

/** A whole list of lines at once, as a player orders it; null for the standard ones. `designLines` reads
 * it by the rules: it leaves out what joins nothing, and draws a line anew that leaves the ship. */
export const withDesignLines = (doc: Doc, lines: PrefabServiceLine[] | null) =>
  readShipPrefab(withLines(doc, lines));
/** What a step on them is called. */
export const UNDER_FLOOR = "Pipes and cables";

/** The grid of a design. */
const fine = (n: number) => Math.round(n * 20) / 20 + 0;
/** The drawn plan as the design keeps it. Nothing for the standard lines: they follow every change. */
function kept(doc: Doc, plan: LinePlan, catalogRevision: string) {
  const [ox, oy] = prefabOrigin(doc),
    lines = plan.routes.map((r): PrefabServiceLine => ({
      ...{ id: r.routeId, kind: r.networkKind },
      ...{ from: r.fromNodeId, to: r.toNodeId },
      corners: r.waypoints
        .slice(1, -1)
        .map(([x, y]) => [fine(y + ox), fine(oy - x)]),
    })),
    next = withLines(doc, lines),
    text = (d: Doc) =>
      designLines(d, catalogRevision)
        .routes.map((r) => {
          const ends = [r.fromNodeId, r.toNodeId],
            way = linePath(r.waypoints).map(String);
          if (ends[0]! > ends[1]!) {
            ends.reverse();
            way.reverse();
          }
          return `${r.networkKind} ${ends} ${way}`;
        })
        .sort()
        .join("\n");
  const standard = withLines(doc, null);
  return text(next) === text(standard) ? standard : next;
}

const WHAT: Record<ServiceRouteNetworkKind, string> = {
  power: "power cable",
  data: "data cable",
  fluid: "pipe",
  life_support: "air duct",
};
export type LineStep =
  | { document: Doc; undo: VesselLineCommand[]; words: string }
  | { refusal: string };
/** Does one step on the lines of a design, or says why not. */
export function editDesignLines(
  doc: Doc,
  command: VesselLineCommand,
  catalog: PrefabComponentCatalog,
): LineStep {
  const { revision } = catalog,
    undo: VesselLineCommand[] = [
      { do: "lines", lines: doc.serviceLines ?? null },
    ],
    done = (document: Doc, words: string): LineStep => ({
      ...{ document, undo, words },
    }),
    component = new Map(doc.mounts.map((m) => [`mount:${m.id}`, m.component])),
    nameOf = (id: string) =>
      catalog.get(component.get(id) ?? "")?.label ?? "the pipe between decks",
    named = (
      verb: string,
      line: { kind: ServiceRouteNetworkKind; from: string; to: string },
    ) =>
      `${verb} ${WHAT[line.kind]} from ${nameOf(line.from)} to ${nameOf(line.to)}`;
  if (command.do === "lines")
    return done(
      withDesignLines(doc, command.lines),
      "Pipes and cables as before",
    );
  if (command.do === "standard-lines")
    return doc.serviceLines
      ? done(withLines(doc, null), "Standard pipes and cables")
      : { refusal: "These are the standard lines" };
  const plan = designLines(doc, revision);
  if (command.do === "take-line") {
    const line = plan.routes.find((r) => r.routeId === command.id);
    if (!line) return { refusal: "That line is gone" };
    const next = kept(doc, removeLine(plan, line.routeId), revision),
      joins = (r: PersistedServiceRouteInput) =>
        r.networkKind === line.networkKind &&
        [r.fromNodeId, r.toNodeId].sort().join() ===
          [line.fromNodeId, line.toNodeId].sort().join();
    if (designLines(next, revision).routes.some(joins))
      return {
        refusal: `${nameOf(line.toNodeId)} would have none. Lay another line to it first`,
      };
    return done(
      next,
      named("Took up the", {
        ...{ kind: line.networkKind, from: line.fromNodeId },
        to: line.toNodeId,
      }),
    );
  }
  const laid = layLine(plan, designLineNodes(doc, revision), command);
  if ("refusal" in laid) return laid;
  const line = laid.plan.routes.at(-1)!,
    bounds = derivePrefabServiceDeckBounds(doc).deckBoundsByDeck[line.deckId];
  if (!bounds || !isRouteWithinDeckBounds(line.waypoints, bounds))
    return { refusal: "A line stays under the floor of the ship" };
  return done(kept(doc, laid.plan, revision), named("Laid a", command));
}

/** Undefined: no step on lines. Throws for one that cannot be read. */
export function readLineCommand(value: unknown): VesselLineCommand | undefined {
  const [c, more] = Array.isArray(value) ? (value as unknown[]) : [];
  if (more !== undefined || !c || typeof c !== "object") return undefined;
  const v = c as Record<string, unknown>,
    text = (key: string) =>
      typeof v[key] === "string" && v[key].length <= 100
        ? v[key]
        : wrong("That line cannot be read");
  switch (v.do) {
    case "standard-lines":
      return { do: v.do };
    case "take-line":
      return { do: v.do, id: text("id") };
    case "lines":
      // The reader of the design looks at every one of them.
      return { do: v.do, lines: v.lines as PrefabServiceLine[] | null };
    case "lay-line": {
      const kind = text("kind"),
        { corners } = v;
      if (
        !isValidServiceNetworkKind(kind) ||
        !Array.isArray(corners) ||
        corners.length > 30 ||
        !corners.every(
          (p: unknown) =>
            Array.isArray(p) && p.length === 2 && p.every(Number.isFinite),
        )
      )
        return wrong("That line cannot be read");
      return {
        ...{ do: v.do, kind, from: text("from"), to: text("to") },
        corners: corners as RouteWaypoint2D[],
      };
    }
  }
  return undefined;
}
const wrong = (why: string): never => {
  throw new Error(why);
};
