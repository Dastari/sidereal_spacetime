import type { CanvasServiceView } from "@sidereal/canvas-ui/ship-systems";
import { createDeckPlacementToolbar } from "@sidereal/canvas-ui/service-window";
import type { ShipCargoPlacement } from "@sidereal/render";
import { furnishingPlanePoint, type FurnishingRay } from "./furnishing-drag";

export interface CargoPreviewRenderer {
  cargoRay(
    x: number,
    y: number,
  ): (FurnishingRay & { floor: number }) | undefined;
  previewCargo(placement: ShipCargoPlacement, valid: boolean): boolean;
  clearCargoPreview(): void;
}

export interface DeckCargoHost {
  canvas: HTMLCanvasElement;
  renderer(): CargoPreviewRenderer | undefined;
  blocked(): boolean;
}

export type DeckCargoFrame = {
  row: ShipCargoPlacement;
  width: number;
  height: number;
  title: string;
  problem?: string;
  stamp?: string;
};

/** The pointer addresses the centre of a footprint. On an even span the
 * nearest cell boundary is its centre; the command always uses the minimum corner. */
export function snapCargoRay(
  ray: ReturnType<CargoPreviewRenderer["cargoRay"]>,
  width: number,
  height: number,
) {
  const p = ray && furnishingPlanePoint(ray, ray.floor);
  if (!p || !p.every(Number.isFinite)) return;
  return {
    x: Math.floor(p[0] - (width - 1) / 2),
    y: Math.floor(p[1] - (height - 1) / 2),
  };
}

interface Session {
  read(): DeckCargoFrame | undefined;
  pending(): boolean;
  move(x: number, y: number, turn: number): void;
  submit(stamp: string): void;
  cancel(): void;
  invalidate(): void;
}

function sameTarget(a: ShipCargoPlacement, b: ShipCargoPlacement) {
  return (
    a.id === b.id &&
    a.shipId === b.shipId &&
    a.deckId === b.deckId &&
    a.sizeClass === b.sizeClass &&
    a.revision === b.revision
  );
}

/** A short-lived interaction bound to one renderer, visit and manifest revision.
 * Pointer release never writes to the world. Only the toolbar can commit. */
export function deckCargoEditor(
  host: DeckCargoHost,
  initial: DeckCargoFrame,
  session: Session,
) {
  const { canvas } = host;
  const renderer = host.renderer();
  if (!renderer) return;
  let disposed = false,
    pointer: number | undefined;
  let last: ShipCargoPlacement | undefined,
    lastValid = false;
  let paintProblem = "";
  const current = () => {
    if (disposed || host.renderer() !== renderer) return;
    const frame = session.read();
    return frame && sameTarget(initial.row, frame.row) ? frame : undefined;
  };
  function release() {
    const id = pointer;
    pointer = undefined;
    if (id !== undefined && canvas.hasPointerCapture(id))
      canvas.releasePointerCapture(id);
  }
  function cancel() {
    if (!disposed && !session.pending()) session.cancel();
  }
  function rotate() {
    const frame = current();
    if (!frame || session.pending()) return;
    release();
    session.move(frame.row.x, frame.row.y, (frame.row.quarterTurns + 1) % 4);
  }
  function position(e: PointerEvent) {
    const frame = current();
    if (!frame || session.pending() || host.blocked()) return;
    const cell = snapCargoRay(
      renderer!.cargoRay(e.clientX, e.clientY),
      frame.width,
      frame.height,
    );
    if (!cell) return;
    if (cell.x !== frame.row.x || cell.y !== frame.row.y)
      session.move(cell.x, cell.y, frame.row.quarterTurns);
    return true;
  }
  const down = (e: PointerEvent) => {
    if (
      e.button !== 0 ||
      pointer !== undefined ||
      e.isPrimary === false ||
      !position(e)
    )
      return;
    e.stopImmediatePropagation();
    e.preventDefault();
    pointer = e.pointerId;
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(pointer);
  };
  const drag = (e: PointerEvent) => {
    if (pointer !== e.pointerId) return;
    e.stopImmediatePropagation();
    position(e);
  };
  const end = (e: PointerEvent) => {
    if (pointer !== e.pointerId) return;
    if (e.type === "pointerup") drag(e);
    release();
  };
  const key = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || session.pending()) return;
    const frame = current();
    if (!frame) return;
    const { x, y, quarterTurns } = frame.row;
    if (e.code === "KeyR") {
      if (!e.repeat) rotate();
    } else if (
      e.code === "KeyW" ||
      e.code === "KeyA" ||
      e.code === "KeyS" ||
      e.code === "KeyD"
    ) {
      session.move(
        x + Number(e.code === "KeyD") - Number(e.code === "KeyA"),
        y + Number(e.code === "KeyW") - Number(e.code === "KeyS"),
        quarterTurns,
      );
    } else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const toolbar = createDeckPlacementToolbar(() => {
    const frame = current();
    const { row, width, height, title } = frame ?? initial;
    const problem = frame
      ? frame.problem || paintProblem
      : "The deck or container changed. Cancel and reopen.";
    const stamp = frame?.stamp;
    return {
      title,
      x: row.x,
      y: row.y,
      width,
      height,
      quarterTurns: row.quarterTurns,
      pending: session.pending(),
      problem,
      rotate,
      cancel,
      confirm() {
        if (!stamp || problem || session.pending() || disposed) return;
        const next = current();
        if (!next || next.stamp !== stamp || next.problem) {
          session.invalidate();
          return;
        }
        release();
        session.submit(stamp);
      },
    };
  }, cancel);
  const display: CanvasServiceView = {
    close: toolbar.close,
    scroll: toolbar.scroll,
    draw(ui) {
      const frame = current();
      if (!frame) {
        release();
        if (last) renderer.clearCargoPreview();
        last = undefined;
      } else {
        const { row } = frame;
        const valid = !frame.problem;
        if (
          !last ||
          row.x !== last.x ||
          row.y !== last.y ||
          row.quarterTurns !== last.quarterTurns ||
          valid !== lastValid
        ) {
          const shown = renderer.previewCargo(row, valid);
          paintProblem = shown ? "" : "Wait for this deck to load.";
          last = shown ? row : undefined;
          lastValid = valid;
        }
      }
      toolbar.draw(ui);
    },
  };
  canvas.addEventListener("pointerdown", down, true);
  canvas.addEventListener("pointermove", drag, true);
  canvas.addEventListener("pointerup", end, true);
  canvas.addEventListener("pointercancel", end, true);
  canvas.addEventListener("lostpointercapture", end);
  window.addEventListener("blur", release);
  window.addEventListener("keydown", key, true);
  return {
    display,
    dispose() {
      if (disposed) return;
      disposed = true;
      release();
      canvas.removeEventListener("pointerdown", down, true);
      canvas.removeEventListener("pointermove", drag, true);
      canvas.removeEventListener("pointerup", end, true);
      canvas.removeEventListener("pointercancel", end, true);
      canvas.removeEventListener("lostpointercapture", end);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", release);
      renderer.clearCargoPreview();
    },
  };
}
