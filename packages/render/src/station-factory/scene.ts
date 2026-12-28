/** Machines and belts of a station or a ship inside the game's scene (#565). The server
 * says what stands there and when it was in which state; this works out the
 * present moment by the same rules and draws it. */
import type { Ray } from "@babylonjs/core/Culling/ray";
import type { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { machineTechnology, machineTool } from "@sidereal/content/factory";
import { sharedCatalog } from "@sidereal/content/manufacturing";
import type { FactoryLayout } from "@sidereal/sim/conveyor-layout";
import {
  lineCrateId,
  linePartId,
  readLinePart,
} from "@sidereal/content/station-things";
import {
  createLiveLines,
  type FactoryLineRow,
  type LiveLine,
} from "@sidereal/sim/factory-line-client";
import { readStationDeckId } from "@sidereal/sim/station-structure";
import { loadPieceShapes, loadStock } from "../conveyor/assets";
import { createFloorView } from "../conveyor/floor-view";
import { batchMachines } from "../conveyor/machine-batches";
import { createMachine } from "../conveyor/machines";
import type { StationVessel } from "../station/vessel";
import type { StationInspectModel } from "../station/inspect-model";
import { offerLine } from "./openings";
import { drawOverhead } from "./overhead";
import { createLinePlan, type LinePlan } from "./plan";

const theme = "federation";
/** So much of a frame may go into the catalogue. The models of a line take longer to come. */
const CATALOG_MS = 3;
const assetUrl = (path: string) => "/assets/factory/" + path;

type Models = {
  shapes: Awaited<ReturnType<typeof loadPieceShapes>>;
  stock: Awaited<ReturnType<typeof loadStock>>;
};
/** One line: its node, and its models as soon as they are here. */
function createLine(
  scene: Scene,
  parent: TransformNode,
  row: FactoryLineRow,
  floor: LiveLine["floor"],
  models: Promise<Models>,
  url: (path: string) => string,
  onMesh: (mesh: AbstractMesh, casts: boolean) => void,
) {
  const layout: FactoryLayout = JSON.parse(row.layoutJson);
  // A change of process may swap the refinery tool. Reuse the standard
  // line replacement so that the old model remains until the new one loads.
  const tools = layout.machines
    .filter(
      (m) =>
        m.facility === "chemical_refinery" &&
        machineTechnology(m.facility, m.technology) > 1,
    )
    .map((m) => ({
      spot: m,
      tool: machineTool(m.facility, floor.state.plants[m.id]?.target),
    }));
  const root = new TransformNode("factory line " + row.id, scene);
  root.parent = parent;
  root.setEnabled(false);
  let view: ReturnType<typeof createFloorView> | undefined;
  let machines: Awaited<ReturnType<typeof createMachine>>[] = [];
  let together: ReturnType<typeof batchMachines> | undefined;
  let drawn: LiveLine["floor"] | undefined;
  let hands: ReturnType<typeof offerLine> | undefined;
  /** Goes up when a crate opens or shuts: other meshes are drawn then. */
  let opened = 0;
  let gone = false;
  const overhead = drawOverhead(scene, root, layout, (mesh) =>
    onMesh(mesh, true),
  );
  void (async () => {
    const [{ shapes, stock }, ...loaded] = await Promise.all([
      models,
      ...layout.machines.map((spot) =>
        createMachine(
          scene,
          url,
          theme,
          spot,
          root,
          false,
          floor.state.plants[spot.id]?.target,
        ),
      ),
    ]);
    if (gone) {
      for (const machine of loaded) machine.dispose();
      return;
    }
    machines = loaded;
    for (const { meshes } of machines)
      for (const mesh of meshes) onMesh(mesh, true);
    together = batchMachines(scene, root, machines);
    for (const mesh of together.meshes) onMesh(mesh, true);
    view = createFloorView(
      scene,
      shapes,
      stock,
      new Map(machines.map((machine) => [machine.id, machine])),
      () => [0.4, 0.4, 0.4],
    );
    view.track((mesh, casts) => {
      mesh.parent = root;
      onMesh(mesh, casts);
    });
    hands = offerLine(root, layout, view, {
      loaded: (meshes) => {
        for (const mesh of meshes) onMesh(mesh, true);
      },
      changed: () => (opened += 1e4),
    });
  })().catch((error) => console.error("Factory line cannot be drawn", error));
  return {
    layout,
    hasTools(next: LiveLine["floor"]) {
      for (const { spot, tool } of tools)
        if (
          machineTool(spot.facility, next.state.plants[spot.id]?.target) !==
          tool
        )
          return false;
      return true;
    },
    /** Says how many meshes are drawn; 0 while it is hidden or loading. */
    update(
      live: LiveLine,
      at: { x: number; y: number; z: number },
      seconds: number,
      visible: boolean,
      cranes: string | undefined,
      now: bigint,
      dt: number,
    ) {
      const show = visible && !!view;
      if (root.isEnabled() !== show) root.setEnabled(show);
      if (!show) return 0;
      root.position.set(at.x, at.z, -at.y);
      if (drawn !== live.floor) view!.setFloor((drawn = live.floor));
      view!.update(live.ahead, seconds);
      // Moving goods never fit into the recorded picture of a scene at rest.
      const [mark] = together!.meshes;
      if (mark) mark.metadata.snapshotRevision = seconds;
      return (
        together!.update() +
        view!.stats().batches +
        opened +
        (overhead?.update(cranes, now, dt) ?? 0)
      );
    },
    /** The meshes of one machine, while the line is drawn. */
    machine: (id: string) =>
      root.isEnabled()
        ? machines[layout.machines.findIndex((m) => m.id === id)]?.meshes
        : undefined,
    pickBeltOrCrate: (ray: Ray, maxAt: number) =>
      root.isEnabled() && view
        ? view.pick(ray, root.computeWorldMatrix(true), maxAt)
        : undefined,
    pickStore: (ray: Ray, maxAt: number) =>
      root.isEnabled() && view
        ? view.pickStore(ray, root.computeWorldMatrix(true), maxAt)
        : undefined,
    /** The large crates, while the line is drawn. */
    stores: () => (root.isEnabled() && view ? layout.stores : []),
    beltOrCrateModel: (
      sort: "belt" | "crate" | "store",
      index: number,
      product: string | undefined,
      into: Matrix,
    ): StationInspectModel | undefined =>
      root.isEnabled() && view
        ? view.inspectModel(
            sort,
            index,
            product,
            root.computeWorldMatrix(true),
            into,
          )
        : undefined,
    dispose() {
      gone = true;
      hands?.dispose();
      overhead?.dispose();
      view?.dispose();
      together?.dispose();
      for (const machine of machines) machine.dispose();
      root.dispose();
    },
  };
}

/** The floor of the room that a point of a station is in, while it is in view. */
export function stationFactoryHeight(
  { station: { station, rooms } }: StationVessel,
  { deckId }: { deckId: string },
  x: number,
  y: number,
) {
  const deck = readStationDeckId(deckId)?.deck;
  const room = deck === undefined ? undefined : station.roomAt(deck, x, y)?.id;
  return room && rooms.visible.has(room)
    ? station.decks.get(deck!)?.elevationM
    : undefined;
}

export function createFactoryScene(
  scene: Scene,
  shipRoot: TransformNode,
  /** Height of the floor under a line with its middle at x and y, or undefined
   * while nobody sees it. */
  heightOf: (
    row: { deckId: string },
    x: number,
    y: number,
  ) => number | undefined,
  onMesh: (mesh: AbstractMesh, casts: boolean) => void = () => {},
  url = assetUrl,
) {
  type Line = ReturnType<typeof createLine>;
  /** `before`: how it looked before somebody built, until the new one is here. */
  const lines = new Map<
    string,
    { layoutJson: string; line: Line; before?: Line }
  >();
  /** Most ships and many places have no line at all: made for the first one. */
  let live: ReturnType<typeof createLiveLines> | undefined;
  let models: Promise<Models> | undefined;
  const load = () =>
    (models ??= Promise.all([
      loadPieceShapes(scene, url, theme),
      loadStock(scene, url),
    ]).then(([shapes, stock]) => ({ shapes, stock })));
  let running: ReadonlyMap<string, LiveLine> = new Map();
  let seconds = 0;
  let drawn = "";
  const group = new TransformNode("factory lines", scene);
  group.parent = shipRoot;
  const show = (mesh: AbstractMesh, casts: boolean) => {
    mesh.metadata = { ...mesh.metadata, role: "effect" };
    onMesh(mesh, casts);
  };
  const planned = createLinePlan(scene, group, load, url, theme, (mesh) =>
    show(mesh, false),
  );
  let plans = 0;
  function clear() {
    for (const { line, before } of lines.values()) {
      line.dispose();
      before?.dispose();
    }
    lines.clear();
  }
  return {
    /** Every line as it runs now, for sound. */
    lines: () => running,
    /** What a player is about to build, or nothing. */
    plan: (plan: LinePlan | undefined) => planned.set(plan),
    /** Once per picture. Says if other meshes are drawn than before. */
    update(
      rows: readonly FactoryLineRow[] | undefined,
      dt: number,
      localMs = Date.now(),
    ): boolean {
      const here = rows ?? [];
      const { plan } = planned;
      const middle = (from: number, to: number) => (from + to) / 2;
      const was = plans;
      plans = planned.update(
        plan &&
          heightOf(
            plan,
            plan.x + middle(plan.add.bounds.x0, plan.add.bounds.x1),
            plan.y + middle(plan.add.bounds.y0, plan.add.bounds.y1),
          ),
      );
      if (!here.length && !lines.size) return was !== plans;
      if (!live) {
        const catalog = sharedCatalog(CATALOG_MS);
        if (!catalog) return was !== plans;
        live = createLiveLines(catalog);
      }
      seconds += dt;
      const now = (running = live.update(here, localMs, dt));
      for (const [id, known] of lines)
        if (!here.some((row) => row.id === id)) {
          known.line.dispose();
          known.before?.dispose();
          lines.delete(id);
        }
      const counts: number[] = [];
      for (const row of here) {
        let known = lines.get(row.id);
        const floor = now.get(row.id)!.floor;
        if (
          known?.layoutJson !== row.layoutJson ||
          !known.line.hasTools(floor)
        ) {
          const { before, line } = known ?? {};
          // Two changes in a row: what is on the screen stays there.
          if (before) line!.dispose();
          known = {
            layoutJson: row.layoutJson,
            line: createLine(scene, group, row, floor, load(), url, show),
            before: before ?? line,
          };
          lines.set(row.id, known);
        }
        const { bounds } = known.line.layout;
        const z = heightOf(
          row,
          row.x + (bounds.x0 + bounds.x1) / 2,
          row.y + (bounds.y0 + bounds.y1) / 2,
        );
        const drawnNow = known.line.update(
          now.get(row.id)!,
          { x: row.x, y: row.y, z: z ?? 0 },
          seconds,
          z !== undefined,
          row.cranesJson,
          live.now(),
          dt,
        );
        if (known.before && (drawnNow || z === undefined)) {
          known.before.dispose();
          known.before = undefined;
        }
        counts.push(drawnNow);
      }
      const next = counts.join();
      const changed = next !== drawn || was !== plans;
      drawn = next;
      return changed;
    },
    /** Machines that are drawn now, with the middle and turn of each. */
    machines: () =>
      [...lines].flatMap(([id, { line }]) =>
        line.layout.machines.flatMap((spot) => {
          const meshes = line.machine(spot.id);
          return meshes ? [{ id: linePartId(id, spot.id), meshes }] : [];
        }),
      ),
    /** Every large crate that is drawn now, and the nearest under the pointer (#1732). */
    stores: () =>
      [...lines].flatMap(([id, { line }]) =>
        line.stores().map((spot) => linePartId(id, spot.id)),
      ),
    pickStore(ray: Ray, maxAt: number) {
      let best: { id: string; at: number } | undefined;
      for (const [id, { line }] of lines) {
        const hit = line.pickStore(ray, best?.at ?? maxAt);
        if (hit)
          best = {
            id: linePartId(id, line.layout.stores[hit.index]!.id),
            at: hit.at,
          };
      }
      return best;
    },
    /** Pick a single belt piece or crate on a drawn production line (#742). */
    pickBeltOrCrate(
      ray: Ray,
      maxAt: number,
    ): { sort: "belt" | "crate"; id: string; at: number } | undefined {
      let best: { sort: "belt" | "crate"; id: string; at: number } | undefined;
      let limit = maxAt;
      for (const [lineId, { line }] of lines) {
        const hit = line.pickBeltOrCrate(ray, limit);
        if (!hit) continue;
        limit = hit.at;
        best = {
          sort: hit.sort,
          id:
            hit.sort === "crate"
              ? lineCrateId(lineId, hit.index, hit.product)
              : linePartId(lineId, hit.index),
          at: hit.at,
        };
      }
      return best;
    },
    /** Outline & portrait geometry for a picked belt piece or crate. */
    beltOrCrateModel(
      sort: "belt" | "crate" | "store",
      id: string,
      into: Matrix,
    ): StationInspectModel | undefined {
      const of = readLinePart(sort, id),
        known = of && lines.get(of.line);
      if (!known) return undefined;
      if (sort === "store")
        return known.line.beltOrCrateModel(
          "store",
          known.line.layout.stores.findIndex((spot) => spot.id === of.part),
          undefined,
          into,
        );
      const index = Number(of.part);
      if (!Number.isInteger(index) || index < 0) return undefined;
      return known.line.beltOrCrateModel(sort, index, of.product, into);
    },
    dispose() {
      clear();
      planned.dispose();
      group.dispose();
    },
  };
}
