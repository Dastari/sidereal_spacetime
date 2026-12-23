/** Machines and belts of a station or a ship inside the game's scene (#565). The server
 * says what stands there and when it was in which state; this works out the
 * present moment by the same rules and draws it. */
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import type { FactoryLayout } from "@sidereal/sim/conveyor-layout";
import {
  createLiveLines,
  type FactoryLineRow,
  type LiveLine,
} from "@sidereal/sim/factory-line-client";
import { readStationDeckId } from "@sidereal/sim/station-structure";
import { loadPieceShapes, loadStock } from "../conveyor/assets";
import { createFloorView } from "../conveyor/floor-view";
import { createMachine } from "../conveyor/machines";
import type { StationVessel } from "../station/vessel";

const theme = "federation";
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
  models: Promise<Models>,
  url: (path: string) => string,
  onMesh: (mesh: AbstractMesh, casts: boolean) => void,
) {
  const layout: FactoryLayout = JSON.parse(row.layoutJson);
  const root = new TransformNode("factory line " + row.id, scene);
  root.parent = parent;
  root.setEnabled(false);
  let view: ReturnType<typeof createFloorView> | undefined;
  let machines: Awaited<ReturnType<typeof createMachine>>[] = [];
  let drawn: LiveLine["floor"] | undefined;
  let gone = false;
  void (async () => {
    const [{ shapes, stock }, ...loaded] = await Promise.all([
      models,
      ...layout.machines.map((spot) =>
        createMachine(scene, url, theme, spot, root),
      ),
    ]);
    if (gone) {
      for (const machine of loaded) machine.dispose();
      return;
    }
    machines = loaded;
    for (const { meshes } of machines)
      for (const mesh of meshes) onMesh(mesh, true);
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
  })().catch((error) => console.error("Factory line cannot be drawn", error));
  return {
    layout,
    /** Says how many meshes are drawn; 0 while it is hidden or loading. */
    update(
      live: LiveLine,
      at: { x: number; y: number; z: number },
      seconds: number,
      visible: boolean,
    ) {
      const show = visible && !!view;
      if (root.isEnabled() !== show) root.setEnabled(show);
      if (!show) return 0;
      root.position.set(at.x, at.z, -at.y);
      if (drawn !== live.floor) view!.setFloor((drawn = live.floor));
      view!.update(live.ahead, seconds);
      // Moving goods never fit into the recorded picture of a scene at rest.
      const [mark] = machines[0]?.meshes ?? [];
      if (mark) mark.metadata.snapshotRevision = seconds;
      return machines.length + view!.stats().batches;
    },
    /** The meshes of one machine, while the line is drawn. */
    machine: (id: string) =>
      root.isEnabled()
        ? machines[layout.machines.findIndex((m) => m.id === id)]?.meshes
        : undefined,
    dispose() {
      gone = true;
      view?.dispose();
      for (const machine of machines) machine.dispose();
      root.dispose();
    },
  };
}

/** The floor of the room that a point of a station is in, while it is in view. */
export function stationFactoryHeight(
  { station: { station, rooms } }: StationVessel,
  { deckId }: FactoryLineRow,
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
  heightOf: (row: FactoryLineRow, x: number, y: number) => number | undefined,
  onMesh: (mesh: AbstractMesh, casts: boolean) => void = () => {},
  url = assetUrl,
) {
  const catalog = manufacturingCatalog();
  const lines = new Map<
    string,
    { layoutJson: string; line: ReturnType<typeof createLine> }
  >();
  const live = createLiveLines(catalog);
  let models: Promise<Models> | undefined;
  let running: ReturnType<typeof live.update> = new Map();
  let seconds = 0;
  let drawn = "";
  const group = new TransformNode("factory lines", scene);
  group.parent = shipRoot;
  function clear() {
    for (const { line } of lines.values()) line.dispose();
    lines.clear();
  }
  return {
    /** Every line as it runs now, for sound. */
    lines: () => running,
    /** Once per picture. Says if other meshes are drawn than before. */
    update(
      rows: readonly FactoryLineRow[] | undefined,
      dt: number,
      localMs = Date.now(),
    ): boolean {
      const here = rows ?? [];
      if (!here.length && !lines.size) return false;
      seconds += dt;
      const now = (running = live.update(here, localMs, dt));
      for (const [id, known] of lines)
        if (
          here.find((row) => row.id === id)?.layoutJson !== known.layoutJson
        ) {
          known.line.dispose();
          lines.delete(id);
        }
      const counts: number[] = [];
      for (const row of here) {
        let known = lines.get(row.id);
        if (!known) {
          models ??= Promise.all([
            loadPieceShapes(scene, url, theme),
            loadStock(scene, url),
          ]).then(([shapes, stock]) => ({ shapes, stock }));
          known = {
            layoutJson: row.layoutJson,
            line: createLine(scene, group, row, models, url, (mesh, casts) => {
              mesh.metadata = { ...mesh.metadata, role: "effect" };
              onMesh(mesh, casts);
            }),
          };
          lines.set(row.id, known);
        }
        const { bounds } = known.line.layout;
        const z = heightOf(
          row,
          row.x + (bounds.x0 + bounds.x1) / 2,
          row.y + (bounds.y0 + bounds.y1) / 2,
        );
        counts.push(
          known.line.update(
            now.get(row.id)!,
            { x: row.x, y: row.y, z: z ?? 0 },
            seconds,
            z !== undefined,
          ),
        );
      }
      const next = counts.join();
      const changed = next !== drawn;
      drawn = next;
      return changed;
    },
    /** Machines that are drawn now, with the middle and turn of each. */
    machines: () =>
      [...lines].flatMap(([id, { line }]) =>
        line.layout.machines.flatMap((spot) => {
          const meshes = line.machine(spot.id);
          return meshes ? [{ id: `${id}#${spot.id}`, meshes }] : [];
        }),
      ),
    dispose() {
      clear();
      group.dispose();
    },
  };
}
