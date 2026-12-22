/** The test factory (#469) as a hall of the training station. It runs the same
 * pure rules a server would. Each visitor has a private copy: nothing here is
 * saved, sent, or added to an inventory. */
import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import {
  machineCells,
  pieceCells,
  storeCells,
  tankPort,
  undersideM,
  type FactoryLayout,
} from "@sidereal/sim/conveyor-layout";
import { stepFloor } from "@sidereal/sim/factory-floor";
import { testFactory } from "@sidereal/sim/factory-floor-full";
import {
  FloorSession,
  type FloorSpeed,
} from "@sidereal/sim/factory-floor-session";
import { loadPieceShapes, loadStock } from "../conveyor/assets";
import { createFloorView } from "../conveyor/floor-view";
import { createMachine } from "../conveyor/machines";
import { createFactoryRoom } from "../conveyor/stage";
import { hall } from "./crew-arena";

/** Head room of a person under a belt. */
const HEAD_M = 1.9;
/** The store at the end of every line. */
const END = "goods";
const TICKS_PER_SECOND = 20;
/** A visitor finds the factory at work, not empty. */
const WARM_SECONDS = 150;
const theme = "federation";

export type FactoryReading = {
  speed: FloorSpeed;
  powered: boolean;
  /** The end store takes nothing in, so every line backs up. */
  shut: boolean;
  /** Finished goods in the end store. */
  made: { product: string; name: string; count: number }[];
};
export type FactoryHall = Awaited<ReturnType<typeof createFactoryHall>>;

/** One block per filled floor cell. People pass under a high belt. */
export function hallBlocks(layout: FactoryLayout) {
  const cells = new Set<string>();
  const add = (c: { x: number; y: number }) => cells.add(c.x + "," + c.y);
  for (const p of layout.pieces)
    for (const c of pieceCells(p)) if (undersideM(c.level) < HEAD_M) add(c);
  for (const m of layout.machines) machineCells(m).forEach(add);
  for (const s of layout.stores) storeCells(s).forEach(add);
  for (const t of layout.tanks ?? []) {
    const machine = layout.machines.find((m) => m.id === t.machine);
    const port = machine && tankPort(machine, t.lane);
    if (port) add(port);
  }
  return [...cells].map((cell) => {
    const [x, y] = cell.split(",").map(Number);
    return {
      x: hall.x + x + 0.5,
      y: hall.y + y + 0.5,
      width: 0.96,
      depth: 0.96,
      height: 1,
    };
  });
}
/** Keeps a visitor on the deck around the plan. */
export function hallBounds({ bounds }: FactoryLayout) {
  const { x, y, margin } = hall;
  const clamp = (n: number, low: number, high: number) =>
    Math.max(low - margin, Math.min(high + margin, n));
  return (px: number, py: number) => ({
    x: clamp(px, x, x + bounds.x1),
    y: clamp(py, y, y + bounds.y1),
  });
}

export async function createFactoryHall(
  scene: Scene,
  url = (path: string) => "/assets/factory/" + path,
) {
  const catalog = manufacturingCatalog();
  const session = new FloorSession(() => testFactory(catalog));
  const { layout } = session;
  const root = new TransformNode("factory hall", scene);
  root.position.set(hall.x, 0, -hall.y);
  // A half-loaded hall is never shown.
  root.setEnabled(false);
  const [shapes, stock, machines] = await Promise.all([
    loadPieceShapes(scene, url, theme),
    loadStock(scene, url),
    Promise.all(
      layout.machines.map((spot) =>
        createMachine(scene, url, theme, spot, root),
      ),
    ),
  ]);
  const room = createFactoryRoom(
    scene,
    { width: layout.bounds.x1, depth: layout.bounds.y1 },
    { parent: root },
  );
  room.mark(layout.walkways);
  for (const m of machines) for (const mesh of m.meshes) room.include(mesh);
  // A sorter plate shows the mean colour of the product it takes out.
  const plate = (product: string) => {
    const colours = stock.get(product)?.colors;
    const sum = [0, 0, 0];
    colours?.forEach((v, i) => i % 4 < 3 && (sum[i % 4] += v));
    const top = Math.max(...sum);
    return top ? sum.map((v) => (v / top) * 0.85) : [0.4, 0.4, 0.4];
  };
  const plates = new Map(
    layout.pieces.flatMap((p) => p.filter ?? []).map((id) => [id, plate(id)]),
  );
  const view = createFloorView(
    scene,
    shapes,
    stock,
    new Map(machines.map((m) => [m.id, m])),
    (id) => plates.get(id) ?? [0.4, 0.4, 0.4],
  );
  view.track(room.include);
  view.setFloor(session.floor);
  let warm = WARM_SECONDS * TICKS_PER_SECOND;
  let shown = false;
  let seconds = 0;
  room.key.setEnabled(false);

  return {
    blocks: hallBlocks(layout),
    bounds: hallBounds(layout),
    session,
    /** Runs only while a visitor is here. Shows once the lines are filled. */
    update(dt: number, visible: boolean) {
      if (visible && warm) {
        // Spread over frames, so opening the hall never freezes the page.
        const until = performance.now() + 8;
        while (warm && performance.now() < until) {
          stepFloor(session.floor);
          warm--;
        }
      }
      const show = visible && !warm;
      if (show !== shown) {
        shown = show;
        root.setEnabled(show);
        room.key.setEnabled(show);
      }
      if (!show) return;
      seconds += dt;
      session.advance(dt * 1000);
      view.update(session.ahead, seconds);
    },
    get ready() {
      return !warm;
    },
    setSpeed(speed: FloorSpeed) {
      session.speed = speed;
    },
    setPower(on: boolean) {
      session.setPower(on);
    },
    setShut(shut: boolean) {
      session.setClosed(END, shut);
    },
    /** Empty belts and full ore stores. */
    restart() {
      session.reset();
      view.setFloor(session.floor);
    },
    read(): FactoryReading {
      const { powered, bins } = session.floor.state;
      const bin = bins[END];
      return {
        speed: session.speed,
        powered,
        shut: !!bin.closed,
        made: Object.entries(bin.stock)
          .filter(([, count]) => count > 0)
          .map(([product, count]) => ({
            product,
            name: catalog.get(product)?.name ?? product,
            count,
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      };
    },
    dispose() {
      view.dispose();
      for (const m of machines) m.dispose();
      root.dispose();
    },
  };
}
