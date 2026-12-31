/**
 * (#3024, #3025) The rows of the server on what is drawn: the station or ship that the player is in, and the hulls of
 * every ship in sight. A row is read again only when it changed or a ship came into the picture.
 */
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CONSTRUCTION_GRAMMAR } from "@sidereal/content/construction-grammar";
import { HIT_MATERIAL } from "@sidereal/content/surface-materials";
import {
  deriveInterior,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { FLOOR_TOP_M } from "@sidereal/sim/prefab-beam";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import {
  SHIP_WINDOW_SILL_M,
  type Aperture,
} from "@sidereal/sim/surface-damage";
import type { CompiledStation } from "@sidereal/sim/station-structure-core";
import type { HitSurfaceQuery } from "../hit-surface";
import {
  damageOf,
  paneBetween,
  type DamageRow,
  type Impact,
} from "./from-server";
import type { SurfaceMark, SurfaceMarks } from "./index";
import { drawnGlass } from "./drawn-glass";
import type { ScreenHurt } from "../world-screens/screen-hurt";
import type { Pane } from "./panes";

type Point = readonly [number, number];
/** Metres over the floor between which a pane is drawn: the shop windows of stations, and in ships until the picture says it. */
export const STATION_PANE = { low: 1.1, high: 3.2 } as const,
  SHIP_PANE = {
    low: SHIP_WINDOW_SILL_M,
    high: (CONSTRUCTION_GRAMMAR.deck.interiorCutTexels - 1) / 16,
  } as const;

export function stationPaneOf(
  station: Pick<CompiledStation, "decks">,
  deck: number,
  on: string,
  id: string,
): Pane | undefined {
  const here = station.decks.get(deck),
    window = here?.openings.find((o) => o.id === id && o.kind === "window");
  return (
    window &&
    paneBetween(window.a, window.b, {
      ...{
        id,
        on,
        room: `d${deck}:${window.rooms.join(",")}`,
        ...STATION_PANE,
        kind: "tempered",
      },
      floor: here!.elevationM,
    })
  );
}
export interface ShipPlan {
  doc: ShipPrefabDocumentV1;
  catalog: PrefabComponentCatalog;
}
/** The two ends of a pane, in metres of the ship. */
function endsOf({ doc, catalog }: ShipPlan, id: string) {
  const wall = id.startsWith("wall-")
      ? deriveInterior(doc, 0, catalog).partitions[Number(id.slice(5))]
      : undefined,
    toShip = prefabToShipMetres(doc);
  return wall && ([toShip(wall.a), toShip(wall.b)] as [Point, Point]);
}
/** Where one climbs out of a burst window on this deck: the server asks the same (`withWindowSills`). */
export const burstWindows = (
  plan: ShipPlan,
  rows: readonly DamageRow[],
  shipId: string | undefined,
  deckId: string | undefined,
): Aperture[] =>
  rows.flatMap((row) =>
    !row.deckId || row.shipId !== shipId || row.deckId !== deckId
      ? []
      : row.panes.flatMap(({ targetId, hits }) => {
          const ends = hits > 2 && endsOf(plan, targetId);
          if (!ends) return [];
          const [[ax, ay], [bx, by]] = ends;
          return [{ ax, ay, bx, by, sillM: SHIP_WINDOW_SILL_M }];
        }),
  );
/** Kits differ in the height of their windows; asked once for each pane of a plan. */
const heights = new WeakMap<
  ShipPrefabDocumentV1,
  Map<string, { low: number; high: number }>
>();
export function shipPaneOf(
  { doc, catalog }: ShipPlan,
  on: string,
  id: string,
  drawn?: TransformNode,
  room?: string,
): Pane | undefined {
  const ends = endsOf({ doc, catalog }, id);
  if (!ends) return;
  const pane = paneBetween(...ends, {
    ...{
      id,
      on,
      room: room ?? doc.id,
      ...SHIP_PANE,
      kind: "laminated",
      floor: FLOOR_TOP_M,
    },
  });
  let known = heights.get(doc);
  if (!known) heights.set(doc, (known = new Map()));
  const glass = known.get(id) ?? (drawn && drawnGlass(drawn, pane));
  if (glass) known.set(id, glass);
  // Below the sill nothing breaks: one climbs over it, also where a kit draws glass there.
  return glass
    ? { ...pane, low: Math.max(pane.low, glass.low), high: glass.high }
    : pane;
}

/** Glass that broke before the eyes of the player, by the name of its sound (#3025). */
export interface PaneMoment {
  sound:
    | "pane-crack"
    | "pane-burst-tempered"
    | "pane-burst-laminated"
    | "screen-broken";
  id: string;
  deckId: string;
  /** Metres on the deck. */
  x: number;
  y: number;
  /** Height of that deck. */
  elevationM: number;
  /** So far below that deck the pieces come to lie: beside a void. */
  fallsM?: number;
  atMs: number;
}
export interface DamageHere {
  /** Where screens were hit, by their id. */
  screens?(hurts: ReadonlyMap<string, ScreenHurt>): void;
  onPane?(moment: PaneMoment): void;
  /** Height of a deck of the place the player is in. */
  floorOf(deckId: string): number | undefined;
  paneOf(deckId: string, on: string, id: string): Pane | undefined;
  surface(
    deckId: string,
    ...hit: Parameters<HitSurfaceQuery>
  ): ReturnType<HitSurfaceQuery>;
  /** The ship or station the player is in, or another ship in sight. */
  nodeOf(id: string, inside: boolean): TransformNode | undefined;
  /** Optional separate parent node for broken interior panes (e.g. vesselRoot on ships). */
  paneNodeOf?(id: string, inside: boolean): TransformNode | undefined;
  /** The clock of the pictures (default Date.now). */
  nowMs?(): number;
  /** The clock of the server as far as it is known: a pane may be the first of its row, and still have broken just now. */
  serverMs?(): number;
}
/** Window (ms) within which a pane arriving in a brand-new room row is treated as a live break rather than pre-existing damage. */
const FRESH_BREAK_MS = 3000;
/** What was there before the player came neither flies nor glows any more. Its pieces lie as long as for the others. */
const SETTLED_MS = 10_000;

export function createDamageOnScene(marks: SurfaceMarks, here: DamageHere) {
  let shown: readonly DamageRow[] | undefined,
    ids: { id: string; inside: boolean }[] = [],
    nodes: (TransformNode | undefined)[] = [],
    paneNodes: (TransformNode | undefined)[] = [],
    primed = false;
  const clock = () => here.nowMs?.() ?? Date.now(),
    ageMs = (atMs: number) => (here.serverMs?.() ?? clock()) - atMs,
    fresh = (atMs: number) => atMs > 0 && ageMs(atMs) < FRESH_BREAK_MS;
  /** The stage of every pane by its row: what is there already when a room comes into sight makes no sound. */
  const stages = new Map<string, Map<string, number>>();
  const listen = (rows: readonly DamageRow[]) => {
    const gone = new Set(stages.keys());
    for (const { id: row, shipId, deckId, panes } of rows) {
      gone.delete(row);
      const before = stages.get(row),
        now = new Map(panes.map((p) => [p.targetId, p.hits]));
      stages.set(row, now);
      if (!primed) continue;
      for (const { targetId: id, hits, x, y, atMs } of panes) {
        if (hits < 2) continue;
        if (before) {
          if (hits <= (before.get(id) ?? 0)) continue;
        } else if (!fresh(atMs)) {
          // A newly streamed room with pre-existing old broken glass makes no shatter sound,
          // whereas a first blast shattering glass in an undamaged room right now does.
          continue;
        }
        const burst = id.startsWith("wall-")
          ? "pane-burst-laminated"
          : id.startsWith("screen:")
            ? "screen-broken"
            : "pane-burst-tempered";
        here.onPane?.({
          sound: hits > 2 ? burst : "pane-crack",
          ...{ id, deckId, x, y, atMs },
          elevationM: here.floorOf(deckId) ?? 0,
          fallsM: Math.max(
            0,
            ...(here.paneOf(deckId, shipId, id)?.dropM ?? []),
          ),
        });
      }
    }
    for (const row of gone) stages.delete(row);
    primed = true;
  };
  /** The clock of the player may be wrong by minutes, so a hit happens when word of it comes. */
  let times = new Map<string, number>();
  const inLocalTime = (rows: readonly DamageRow[]): DamageRow[] => {
    const now = clock(),
      last = times;
    times = new Map();
    return rows.map((row) => {
      const known = stages.has(row.id),
        local = (hit: Impact): Impact => {
          const key = [
              row.id,
              hit.targetId,
              hit.x,
              hit.y,
              hit.z,
              hit.atMs,
            ].join(),
            live = primed && (known || fresh(hit.atMs)),
            atMs =
              last.get(key) ??
              (live ? now : now - Math.max(SETTLED_MS, ageMs(hit.atMs)));
          times.set(key, atMs);
          return { ...hit, atMs };
        };
      return {
        ...row,
        marks: row.marks.map(local),
        panes: row.panes.map(local),
      };
    });
  };
  let timed: DamageRow[] = [];
  /** What a mark lies on is looked up once. */
  let known = new Map<string, SurfaceMark["material"]>();
  return (rows: readonly DamageRow[]) => {
    if (rows !== shown) {
      const inside = new Map<string, boolean>();
      for (const { shipId, deckId } of rows)
        inside.set(shipId, !!deckId || !!inside.get(shipId));
      ids = [...inside].map(([id, inside]) => ({ id, inside }));
      timed = inLocalTime(rows);
      listen(rows);
    }
    const now = ids.map(({ id, inside }) => here.nodeOf(id, inside)),
      nowPanes = here.paneNodeOf
        ? ids.map(({ id, inside }) => here.paneNodeOf!(id, inside))
        : now;
    if (
      rows === shown &&
      now.every((node, i) => node === nodes[i]) &&
      nowPanes.every((node, i) => node === paneNodes[i])
    )
      return;
    shown = rows;
    nodes = now;
    paneNodes = nowPanes;
    const decks = new Map(rows.map((r) => [r.id, r.deckId])),
      last = known;
    known = new Map();
    const {
      marks: list,
      panes,
      screens,
    } = damageOf(timed, {
      floorOf: (_, deckId) => (deckId ? here.floorOf(deckId) : FLOOR_TOP_M),
      paneOf: (row, id) =>
        row.deckId ? here.paneOf(row.deckId, row.shipId, id) : undefined,
      materialOf(row, { kind, x, y, z, nx, ny }, id) {
        const deckId = decks.get(row.id);
        if (!deckId || kind === "floor") return;
        let material = last.get(id);
        if (!material) {
          const from: Point = [x + nx * 0.4, y + ny * 0.4],
            found = here.surface(deckId, from, [x, y], z);
          material = found && HIT_MATERIAL[found.material];
        }
        if (material) known.set(id, material);
        return material;
      },
    });
    here.screens?.(screens);
    marks.show(
      list,
      (id) => nodes[ids.findIndex((known) => known.id === id)],
      panes,
      (id) => paneNodes[ids.findIndex((known) => known.id === id)],
    );
  };
}
