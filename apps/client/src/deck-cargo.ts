import {
  CARGO_GRID_STEP_M,
  normalizeCargoGridCoord,
  cargoContainerSpec,
  cargoFootprintForRotation,
  isPlayerCargoSizeClass,
  type PlacedCargoFootprint,
} from "@sidereal/sim/cargo-containers";
import { holdPointer } from "@sidereal/canvas-ui/canvas-overlay";
import type { CanvasServiceView } from "@sidereal/canvas-ui/ship-systems";
import {
  createDeckPlacementToolbar,
  drawDeckDragNote,
} from "@sidereal/canvas-ui/service-window";
import type { ShipCargoPlacement } from "@sidereal/render";
import {
  crateTurn,
  furnishingPlanePoint,
  type FurnishingRay,
} from "./furnishing-drag";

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
  supports: readonly PlacedCargoFootprint[];
  problem?: string;
  /** The place where the crate stands already. Letting go there changes nothing. */
  still?: boolean;
  /** On a cargo grid of the ship: drones, beams and shops reach it there (#1241). */
  onGrid?: boolean;
  stamp?: string;
};

/** Pick the highest visible top face under the cursor. Aiming at a crate
 * projects onto its lid, avoiding a floor hit behind it in the oblique view.
 * The shared placement validator independently determines the landing height. */
export function snapCargoRay(
  ray: ReturnType<CargoPreviewRenderer["cargoRay"]>,
  width: number,
  height: number,
  supports: readonly PlacedCargoFootprint[] = [],
  movingId?: string,
) {
  if (!ray || ray.direction[2] >= 0) return;
  let p = furnishingPlanePoint(ray, ray.floor);
  let level = 0;
  for (const row of supports) {
    if (row.id === movingId) continue;
    const spec = cargoContainerSpec(row.sizeClass);
    if (!spec || spec.mountKind !== "floor") continue;
    const top = (row.baseZM ?? 0) + spec.heightM;
    if (top <= level) continue;
    const face = cargoFootprintForRotation(spec, row.quarterTurns);
    const hit = furnishingPlanePoint(ray, ray.floor + top);
    if (
      hit &&
      face &&
      hit[0] >= row.x &&
      hit[0] < row.x + face.width &&
      hit[1] >= row.y &&
      hit[1] < row.y + face.height
    ) {
      p = hit;
      level = top;
    }
  }
  if (!p || !p.every(Number.isFinite)) return;
  return {
    x: normalizeCargoGridCoord(p[0] - width / 2),
    y: normalizeCargoGridCoord(p[1] - height / 2),
  };
}

/** The placed container a world-view pick may drag directly: one of the
 * coloured player freight sizes, floor mounted, on the deck being viewed.
 * Access and revision stay server checked when the move is submitted. */
export function cargoDragTarget(
  rows: readonly Pick<ShipCargoPlacement, "id" | "deckId" | "sizeClass">[],
  pick: string,
  deckId: string | undefined,
) {
  if (!deckId || !pick.startsWith("cargo:")) return;
  const id = pick.slice("cargo:".length);
  const row = rows.find((r) => r.id === id);
  const spec = row && cargoContainerSpec(row.sizeClass);
  if (
    !row ||
    row.deckId !== deckId ||
    spec?.mountKind !== "floor" ||
    !isPlayerCargoSizeClass(row.sizeClass)
  )
    return;
  return id;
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

/** A press already held on a placed container in the world view. */
export interface DeckCargoDrag {
  press: PointerEvent;
  current: PointerEvent;
}

/** A short-lived interaction bound to one renderer, visit and manifest revision.
 * In the toolbar flow pointer release never writes to the world and only the
 * toolbar commits. A direct drag adopts the held press instead: releasing it
 * submits the same CAS-checked command when the preview is valid and snaps
 * back (cancels) otherwise. */
export function deckCargoEditor(
  host: DeckCargoHost,
  initial: DeckCargoFrame,
  session: Session,
  direct?: DeckCargoDrag,
) {
  const { canvas } = host;
  const renderer = host.renderer();
  if (!renderer) return;
  let disposed = false,
    pointer: number | undefined;
  let last: ShipCargoPlacement | undefined,
    lastValid = false;
  let paintProblem = "";
  let at: Pick<PointerEvent, "clientX" | "clientY"> | undefined =
    direct?.current;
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
  function rotate(step = 1) {
    const frame = current();
    if (!frame || session.pending()) return;
    // A held drag keeps its capture so the turn does not end the gesture.
    if (!direct) release();
    session.move(
      frame.row.x,
      frame.row.y,
      (((frame.row.quarterTurns + step) % 4) + 4) % 4,
    );
  }
  /** Ends a direct drag: commit a valid preview, otherwise snap back. */
  function drop() {
    if (disposed || session.pending()) return;
    const frame = current();
    if (frame?.stamp && !frame.problem && !paintProblem) {
      session.submit(frame.stamp);
      return;
    }
    session.cancel();
  }
  function position(e: PointerEvent) {
    if (at) {
      at = e;
      // The note follows the pointer, also between two cells.
      session.invalidate();
    }
    const frame = current();
    if (!frame || session.pending() || host.blocked()) return;
    const cell = snapCargoRay(
      renderer!.cargoRay(e.clientX, e.clientY),
      frame.width,
      frame.height,
      frame.supports,
      frame.row.id,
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
    holdPointer(canvas, pointer);
  };
  const drag = (e: PointerEvent) => {
    if (pointer !== e.pointerId) return;
    e.stopImmediatePropagation();
    position(e);
  };
  const end = (e: PointerEvent) => {
    if (pointer !== e.pointerId) return;
    const onDeck = e.type === "pointerup" && position(e);
    release();
    if (!direct) return;
    e.stopImmediatePropagation?.();
    if (onDeck) drop();
    else cancel();
  };
  const key = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || session.pending()) return;
    const frame = current();
    if (!frame) return;
    const { x, y, quarterTurns } = frame.row;
    if (e.code === "KeyR" || crateTurn(e.code)) {
      if (!e.repeat) rotate(crateTurn(e.code) || 1);
    } else if (
      e.code === "KeyW" ||
      e.code === "KeyA" ||
      e.code === "KeyS" ||
      e.code === "KeyD"
    ) {
      session.move(
        x +
          (Number(e.code === "KeyD") - Number(e.code === "KeyA")) *
            CARGO_GRID_STEP_M,
        y +
          (Number(e.code === "KeyW") - Number(e.code === "KeyS")) *
            CARGO_GRID_STEP_M,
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
      baseZM: row.baseZM,
      width,
      height,
      quarterTurns: row.quarterTurns,
      pending: session.pending(),
      problem,
      rotate: () => rotate(),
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
        const valid = !frame.problem || !!frame.still;
        if (
          !last ||
          row.x !== last.x ||
          row.y !== last.y ||
          row.baseZM !== last.baseZM ||
          row.quarterTurns !== last.quarterTurns ||
          valid !== lastValid
        ) {
          const shown = renderer.previewCargo(row, valid);
          paintProblem = shown ? "" : "Wait for this deck to load.";
          last = shown ? row : undefined;
          lastValid = valid;
        }
      }
      if (!direct) toolbar.draw(ui);
      else if (at && frame)
        drawDeckDragNote(ui, at, {
          problem: (!frame.still && frame.problem) || paintProblem || undefined,
          status: session.pending()
            ? "Moving…"
            : (frame.still
                ? "Stands here now"
                : frame.row.baseZM
                  ? "Fits on top"
                  : "Fits here") +
              (frame.onGrid ? "" : ", beside the cargo grid"),
        });
    },
  };
  canvas.addEventListener("pointerdown", down, true);
  canvas.addEventListener("pointermove", drag, true);
  canvas.addEventListener("pointerup", end, true);
  canvas.addEventListener("pointercancel", end, true);
  canvas.addEventListener("lostpointercapture", end);
  const blur = () => {
    release();
    if (direct) cancel();
  };
  window.addEventListener("blur", blur);
  window.addEventListener("keydown", key, true);
  if (direct) {
    // Adopt the press that started in the world view. If the button was
    // released before the editor existed, the gesture already ended: snap back.
    try {
      holdPointer(canvas, direct.press.pointerId);
      pointer = direct.press.pointerId;
    } catch {
      pointer = undefined;
    }
    if (pointer === undefined) queueMicrotask(cancel);
    else {
      canvas.focus({ preventScroll: true });
      position(direct.current);
    }
  }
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
      window.removeEventListener("blur", blur);
      renderer.clearCargoPreview();
    },
  };
}
