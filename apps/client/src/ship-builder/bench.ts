import { plannedControls } from "./controls";
import { gameAudio } from "../game-audio";
/**
 * The window in which somebody builds a ship: the picture with the design in it, the hand, the camera
 * and the panels. Players (#985, `mode.ts`) and developers (#876) use the same one. It knows nothing
 * of money, stock, berths or the server: whoever opens it says what the panels show, what happens to
 * a step and when it closes.
 */
import {
  holdPointer,
  mountCanvasOverlay,
} from "@sidereal/canvas-ui/canvas-overlay";
import {
  createAlertDialog,
  createToasts,
  nameText,
} from "@sidereal/canvas-ui/kit";
import {
  createShipDesigner,
  createShipDesignerCanvas,
  DESIGNER_BAR,
  designerLayout,
  type DesignerPartGroup,
  type ShipDesignerProps,
} from "@sidereal/canvas-ui/vessel-designer";
import {
  prefabBounds,
  volumeGeometry,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  isSidePart,
  mountTileRequired,
} from "@sidereal/content/ship-mount-tiles";
import type { FreeCamera, FreeCameraView, LooseShow } from "@sidereal/render";
import type { ShipLook } from "@sidereal/sim/ship-look";
import { shipOrder } from "@sidereal/sim/ship-order";
import { plannedShield } from "@sidereal/sim/ship-outer-area";
import type { VesselPiece } from "@sidereal/sim/vessel-edit";
import type { VesselPlan } from "@sidereal/sim/vessel-plan";
import type { FlightKey } from "../developer/flight";
import { createDesignLines, unjoined } from "../developer/vessel-lines";
import type { TrialHelm } from "./trial";
import { createBuilderCamera } from "./camera";
import {
  isHullTool,
  isRoomTool,
  isWallTool,
  pieceHeight,
  type ShipDesign,
} from "./design";
import { lookView } from "./look-view";
import { modulesView } from "./modules-view";
import { pieceUnder, planFrame, type ShipPose } from "./plan-frame";
import {
  linesWords,
  numberGroups,
  pieceView,
  shelfGroups,
  statsOf,
  type QueueShelf,
  swapGroups,
  worldView,
  type ShipShop,
} from "./view";

/** A design, and where the ship lies that the renderer builds from `design.original`. */
export interface BenchShip {
  readonly name: string;
  readonly design: ShipDesign;
  readonly pose: ShipPose & { readonly floorM: number };
}
export interface ShipBenchHost {
  readonly renderer: {
    setFreeCamera(next: FreeCamera | undefined): void;
    showLoosePieces(next: LooseShow | undefined): void;
    readonly freeCameraView: FreeCameraView;
  };
  /** The canvas of the game, which gets no input while the window is open. */
  readonly covered: HTMLCanvasElement;
  /** The renderer has built the ship. */
  readonly built: () => boolean;
  /** That has just changed: the scene has to be drawn anew. */
  readonly builtChanged: () => void;
  /** Optional hook notified when the design changes (e.g. to rebuild 3D preview when hull tiles change). */
  readonly onDesignChange?: (next: ShipPrefabDocumentV1) => void;
  /** Document currently built into the 3D renderer (defaults to `design.original`). */
  readonly builtDocument?: () => ShipPrefabDocumentV1;
  /** "Ship builder", and a line under it: "AT THE SHIP HALL". */
  readonly title: string;
  readonly place: () => string;
  /** Where parts come from, with prices. Left out: every part there is, without any. */
  readonly shop?: () => ShipShop;
  /** When defined, shelf shows material instead of credits (buildMode === "queue", #986). */
  readonly queueShelf?: () => QueueShelf | undefined;
  /** The ground the design has to stay on. Left out: no border is drawn. */
  readonly border?: (ship: ShipPrefabDocumentV1) => VesselPlan;
  /** What is to be paid, with the button for it. Left out: no money is shown. */
  readonly flight?: () => TrialHelm | undefined;
  readonly tryDraft?: () => ShipDesignerProps["tryDraft"];
  readonly order?: () => NonNullable<ShipDesignerProps["order"]>;
  /** Optional notice in the ship panel (e.g. a newer design version, #1065). */
  readonly notice?: () => ShipDesignerProps["notice"];
  /** What the ship still needs before it can fly (#1491). */
  readonly checklist?: () => ShipDesignerProps["checklist"];
  /** Opens the choice of another ship. */
  readonly ships?: () => (() => void) | undefined;
  /** With the page for colours, cockpit and lettering (#1493). */
  readonly look?: true;
  readonly stationThemes?: () => readonly string[] | undefined;
  /** Asked before leaving; undefined when nothing would be lost. */
  readonly leaving?: () => { title: string; message: string } | undefined;
  /** Nothing can be done now: an answer is on its way. */
  readonly busy?: () => boolean;
  /** What a slower look at the whole ship has found, once the hand rests. */
  readonly slowProblem?: () => string | undefined;
  /** Design editing is locked (e.g. while a build queue is running on this ship, #986). */
  readonly locked?: () => boolean;
  /** Dialogs of the host, drawn over the panels. */
  readonly over?: () => void;
  readonly closed: () => void;
}

const KEYS: Readonly<Record<string, FlightKey>> = {
  KeyW: "forward",
  ArrowUp: "forward",
  KeyS: "back",
  ArrowDown: "back",
  KeyA: "left",
  ArrowLeft: "left",
  KeyD: "right",
  ArrowRight: "right",
  Equal: "nearer",
  Minus: "farther",
};
const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};
/** Shelves are looked at again this often. */
const SHELVES_MS = 5_000;
const TYPING_MS = 700;
/** Without a border the camera goes this far from the ship. */
const AROUND_M = 4;
const around = ([x0, y0, x1, y1]: readonly number[]) =>
  [
    ...[x0! - AROUND_M, y0! - AROUND_M],
    ...[x1! + AROUND_M, y1! + AROUND_M],
  ] as unknown as readonly [number, number, number, number];

/** What the ship looks like with the design, for the renderer. */
export function looseShow(
  design: ShipDesign,
  modelled = true,
  builtDoc: ShipPrefabDocumentV1 = design.original,
): LooseShow {
  const order = shipOrder(builtDoc, design.ship, design.catalog),
    preview = design.preview(),
    loosePiece = ({ kind, what }: VesselPiece) => {
      if (isHullTool(what) || isRoomTool(what) || isWallTool(what))
        return false;
      if (kind === "part" || kind === "furniture") return true;
      const spec = design.catalog.get(what);
      if (!spec) return false;
      if (kind === "side")
        return isSidePart(spec) || spec.category === "propulsion";
      if (kind === "roof") return !mountTileRequired(spec.category);
      return false;
    },
    inHand = new Set(preview?.pieces.map(({ id }) => id)),
    { from } = design.held ?? {};
  return {
    ship: design.ship,
    catalog: design.catalog,
    pieces: modelled
      ? [
          ...[...order.goesIn, ...order.moves.map(({ to }) => to)]
            .filter((p) => loosePiece(p) && !inHand.has(p.id))
            .map((piece) => ({ piece, tint: "plan" as const })),
          ...(preview?.pieces ?? [])
            .filter(
              ({ what }) =>
                !isHullTool(what) && !isRoomTool(what) && !isWallTool(what),
            )
            .map((piece) => ({
              piece,
              tint: preview!.why ? ("blocked" as const) : ("fits" as const),
            })),
          ...(preview?.twins ?? [])
            .filter(({ piece }) => loosePiece(piece))
            .map(({ piece }) => ({
              piece,
              tint: preview!.why ? ("blocked" as const) : ("fits" as const),
            })),
        ]
      : [],
    hidden: [
      ...[...order.comesOut, ...order.moves.map((m) => m.from)]
        .filter(loosePiece)
        .map(({ id }) => id),
      // The pilot's chair goes along with the helm.
      ...(from ? inHand : []),
    ],
  };
}
export function openShipBench(host: ShipBenchHost, first: BenchShip) {
  gameAudio.prepare("snap");
  const overlay = mountCanvasOverlay(
    `${host.title}. Click a part and click where it should stand. R turns it, M moves, X swaps, Delete takes out, Escape puts away or leaves. Q and E turn the ship, F shows all of it, C its roof, U its pipes and cables. B builds on both sides, and the arrow keys carry the chosen part.`,
    host.covered,
  );
  const { canvas } = overlay,
    ui = createShipDesignerCanvas(canvas),
    still = () =>
      globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
      false;
  ui.reducedMotion = still;
  ui.padPoints = () => true;
  ui.padEdits = true;
  const flight = () => host.flight?.();
  const { renderer } = host,
    screen = createShipDesigner(ui),
    leaving = createAlertDialog(ui, "designer-leave-ask"),
    toasts = createToasts(ui, "designer-notes"),
    busy = () => !!host.busy?.(),
    locked = () => !!host.locked?.();

  let closed = false,
    ship = first,
    { design } = ship,
    frame = planFrame(design.original, ship.pose),
    before = statsOf(design, design.original),
    shieldBefore = plannedShield(design.original, design.catalog.revision),
    hovered: VesselPiece | undefined,
    /** Seen from outside: with the roof, and with the guns and dishes on it. */
    roof = false,
    underFloor: ReturnType<typeof createDesignLines> | undefined,
    shelf:
      | { ship: ShipPrefabDocumentV1; at: number; groups: DesignerPartGroup[] }
      | undefined;

  // ---------------------------------------------------------------- camera
  const corners = ([x0, y0, x1, y1]: readonly [
    number,
    number,
    number,
    number,
  ]) =>
    (
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ] as const
    ).map(frame.toWorld);
  const makeCamera = () => {
    const hull = prefabBounds(design.original.volumes.map(volumeGeometry));
    return createBuilderCamera(
      {
        hull: corners(hull),
        plan: corners(host.border?.(design.original).rect ?? around(hull)),
        ...{ floorM: ship.pose.floorM, topM: 2.5, heading: ship.pose.heading },
      },
      () => ({
        ...{ width: ui.width, height: ui.height },
        clear: designerLayout(ui.width, ui.height).world,
      }),
      still,
    );
  };
  let camera = makeCamera();
  /** A point of the page to the plan, at a height above the floor. */
  const planAt = (clientX: number, clientY: number, z = 0) => {
    const at = renderer.freeCameraView.ground(
      clientX,
      clientY,
      ship.pose.floorM + z,
    );
    return at && frame.toPlan([at.x, at.y]);
  };
  const project = (x: number, y: number, z: number) => {
    const [wx, wy] = frame.toWorld([x, y]),
      at = renderer.freeCameraView.project(wx, wy, ship.pose.floorM + z);
    return at && { x: at.x * ui.width, y: at.y * ui.height };
  };

  // ---------------------------------------------------------------- design
  let shown = "";
  let builtRef: ShipPrefabDocumentV1 =
    host.builtDocument?.() ?? design.original;
  /** The renderer shows the ship with the design in it. */
  const show = () => {
    const base = host.builtDocument?.() ?? design.original;
    if (base !== builtRef) {
      builtRef = base;
      frame = planFrame(base, ship.pose);
      shown = "";
    }
    if (closed || flight() || !host.built()) return;
    const next = looseShow(design, true, base),
      key = JSON.stringify([
        next.pieces.map(({ piece, tint }) => [
          ...[piece.id, piece.what, piece.at, piece.turn],
          tint,
        ]),
        next.hidden,
      ]);
    if (key === shown) return;
    shown = key;
    renderer.showLoosePieces(next);
  };
  const lookFrom = (outside: boolean) => {
    if (outside === roof) return;
    roof = outside;
    ui.invalidate();
    host.builtChanged();
  };
  const changed = () => {
    hovered = undefined;
    host.onDesignChange?.(design.ship);
    show();
    ui.invalidate();
  };
  /** While somebody types, the ship is not built anew for every letter. */
  let typing: ReturnType<typeof setTimeout> | undefined;
  const lookChanged = (look: Partial<ShipLook>, wait: boolean) => {
    if (locked()) return;
    clearTimeout(typing);
    const said = design.setLook(look);
    if (!wait || said.length) return tell(said);
    typing = setTimeout(() => !closed && changed(), TYPING_MS);
    ui.invalidate();
  };
  /** Says why something did not work, where the player looks. */
  const tell = (said: readonly { text: string }[], beside = false) => {
    // What was wrong before is over with the next step that works.
    if (!said.length) toasts.dismiss("why");
    else if (!beside)
      toasts.push({
        ...{ id: "why", tone: "warning", title: said[0]!.text },
        duration: 5000,
      });
    changed();
  };
  // ---------------------------------------------------------------- picture
  const groups = () => {
    const now = performance.now();
    if (!shelf || shelf.ship !== design.ship || now - shelf.at > SHELVES_MS)
      shelf = {
        ...{ ship: design.ship, at: now },
        groups: shelfGroups(design, host.shop?.(), host.queueShelf?.()),
      };
    return shelf.groups;
  };
  /** Parts that can be had now, for a swap. */
  const offered = () => {
    const shop = host.shop?.();
    const inQueue = !!host.queueShelf?.();
    return design.catalog
      .list()
      .filter(({ id }) => {
        if (!shop || inQueue) return true;
        const offer = shop.part(id);
        return !!offer && offer.left + (offer.own ?? 0) > 0;
      })
      .map(({ id }) => id);
  };
  const step = (label: string | undefined, run: () => void) =>
    label
      ? {
          label,
          run: () => {
            run();
            changed();
          },
        }
      : undefined;
  const leave = () => {
    if (busy()) return;
    if (host.leaving?.()) leaving.open();
    else close();
    ui.invalidate();
  };
  const piece = () => pieceView(design, offered, changed);
  /** Pipes and cables: the window of the console, over the ship. Each line is a step of the design. */
  const createLines = () => {
    let steps = 0;
    const undo = () => {
      steps--;
      design.undo();
      changed();
    };
    return createDesignLines({
      ...{ catalog: design.catalog, document: () => design.ship },
      busy: () => busy() || locked(),
      bounds: () => ({
        ...{ x: 0, y: DESIGNER_BAR },
        ...{ w: ui.width, h: ui.height - DESIGNER_BAR },
      }),
      // Only what was done here, not the steps from before.
      undo: () => (steps && !busy() && !locked() ? undo : undefined),
      step(_, next) {
        const said = design.setLines(next);
        if (!said.length) steps++;
        tell(said);
      },
      laid: (doc) => linesWords(doc, design.catalog),
      close: closeLines,
      changed: () => ui.invalidate(),
    });
  };
  const closeLines = () => {
    underFloor = undefined;
    ui.invalidate();
  };
  const openLines = () => {
    const why = locked() ? "The drones build this ship now" : design.linesLock;
    if (why) return tell([{ text: why }]);
    design.drop();
    underFloor = createLines();
    changed();
  };
  /** Somebody laid lines, and a machine that came later is not on them. */
  const darkMachine = () => {
    const [first] = locked() ? [] : unjoined(design.ship, design.catalog);
    return (
      first && {
        tone: "warning" as const,
        title: `${nameText(first.name)}: ${first.why}`,
        detail: "Lay a line to it, or take the standard lines again.",
        action: { label: "Under the floor", run: openLines },
      }
    );
  };
  const problems = () => {
    const quick = design.problems.map(({ text }) => text),
      slow = quick.length ? undefined : host.slowProblem?.();
    return slow ? [slow] : quick;
  };
  ui.draw = () => {
    const helm = flight();
    if (helm) return;
    screen.draw({
      ...{ title: host.title, shipName: ship.name, place: host.place() },
      undo: locked() ? undefined : step(design.undoLabel, design.undo),
      redo: locked() ? undefined : step(design.redoLabel, design.redo),
      leave,
      ships: host.ships?.(),
      shelf: {
        groups: design.swapping
          ? swapGroups(design, host.shop?.(), host.queueShelf?.())
          : groups(),
        picked: locked()
          ? undefined
          : (design.fitting?.what ??
            (design.held?.from ? undefined : design.held?.what)),
        pick: (id) => {
          if (locked()) return;
          if (design.swapping) return tell(design.swapFor(id));
          design.pick(id);
          // What stands on the roof cannot be seen while the roof is off.
          if (design.held) lookFrom(!!design.held.roof);
          changed();
        },
      },
      modules: modulesView(design, {
        locked: locked(),
        choose: (slot, to) => {
          lookFrom(true);
          tell(design.setModule(slot, to));
        },
      }),
      ...(host.look
        ? {
            look: lookView(design, {
              themes: host.stationThemes?.(),
              locked: locked(),
              change: (look) => lookChanged(look, false),
              typed: (look) => lookChanged(look, true),
            }),
            turned: (side) => {
              if (side === "look" || side === "modules") lookFrom(true);
            },
          }
        : {}),
      piece: locked() ? undefined : piece(),
      numbers: numberGroups(
        before,
        statsOf(design),
        {
          before: shieldBefore,
          now: plannedShield(design.ship, design.catalog.revision),
        },
        design.ship.station,
        design.ship.station
          ? undefined
          : plannedControls(design.ship, design.catalog.revision),
      ),
      problems: problems(),
      notice: darkMachine() ?? host.notice?.(),
      checklist: host.checklist?.(),
      tryDraft: host.tryDraft?.(),
      order: host.order?.(),
      camera: {
        nearer: () => camera.zoom(0.75),
        farther: () => camera.zoom(1 / 0.75),
        turnLeft: () => camera.step(1),
        turnRight: () => camera.step(-1),
        whole: camera.whole,
        roof: { on: roof, toggle: () => lookFrom(!roof) },
        floor: openLines,
        ...(locked()
          ? {}
          : {
              sides: { on: design.middle !== undefined, toggle: bothSides },
            }),
      },
      world: host.built()
        ? worldView(
            design,
            project,
            hovered,
            true,
            host.border?.(design.original),
          )
        : undefined,
    });
    underFloor?.draw(ui);
    host.over?.();
    const ask = host.leaving?.();
    if (ask)
      leaving.draw({
        ...ask,
        ...{ acceptLabel: "Leave", cancelLabel: "Keep building" },
        accept: () => close(),
      });
    // Over the open middle, above the bar of the piece in hand: never over the button that starts.
    const { world } = designerLayout(ui.width, ui.height);
    toasts.draw({ ...world, h: world.h - 90 });
  };
  ui.escape = () => {
    if (flight()) return;
    if (underFloor) {
      if (!underFloor.close?.()) closeLines();
      return ui.invalidate();
    }
    if (design.held || design.swapping || design.fitting) {
      design.drop();
      changed();
    } else if (design.selected || design.selectedRoom) {
      design.select(undefined);
      changed();
    } else leave();
  };
  ui.frameRevision = () => {
    const p = camera.pose;
    return `${p.x}:${p.y}:${p.halfExtent}:${p.alpha}:${p.beta}`;
  };

  // ---------------------------------------------------------------- input
  let grabbing = false;
  const release = () => {
    flight()?.release();
    camera.held.clear();
    grabbing = false;
  };
  const act = (id: string) =>
    piece()
      ?.actions.find((a) => a.id === id)
      ?.run();
  const bothSides = () => {
    design.bothSides(design.middle === undefined);
    changed();
  };
  /** One step along the line of the plan that runs that way on the picture. */
  const nudge = (dx: number, dy: number) => {
    const { world } = designerLayout(ui.width, ui.height),
      [x, y] = [world.x + world.w / 2, world.y + world.h / 2],
      from = planAt(x, y),
      to = planAt(x + dx * 40, y + dy * 40);
    if (!from || !to || !design.selected) return;
    const [ax, ay] = [to[0] - from[0], to[1] - from[1]],
      lock = design.lockOn(design.selected);
    if (lock) return tell([{ text: lock }]);
    tell(
      Math.abs(ax) >= Math.abs(ay)
        ? design.nudge(Math.sign(ax), 0)
        : design.nudge(0, Math.sign(ay)),
    );
  };
  const keyDown = (e: KeyboardEvent) => {
    const typing =
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement;
    // The canvas UI had this key first. What is left must not reach the game below.
    if (!typing) e.stopImmediatePropagation();
    if (flight()) return flight()!.key(e, true);
    if (typing || underFloor || ui.blocked() || busy()) return;
    if (e.ctrlKey || e.metaKey) {
      if (locked()) return;
      const back = e.code === "KeyZ" && !e.shiftKey,
        again = e.code === "KeyY" || (e.code === "KeyZ" && e.shiftKey);
      if (!back && !again) return;
      e.preventDefault();
      (back ? design.undo : design.redo)();
      return changed();
    }
    if (e.altKey) return;
    const arrow = ARROWS[e.code];
    // With a piece chosen the arrows carry it; W, A, S and D still move the view.
    if (arrow && design.selected && !design.held && !locked()) {
      e.preventDefault();
      return nudge(...arrow);
    }
    const key = KEYS[e.code];
    if (key) {
      e.preventDefault();
      camera.held.add(key);
      return;
    }
    if (e.code === "Space") {
      e.preventDefault();
      grabbing = true;
      canvas.style.cursor = "grab";
      return;
    }
    if (e.repeat) return;
    const look = {
      KeyQ: () => camera.step(1),
      KeyE: () => camera.step(-1),
      ...{ KeyF: camera.whole, Home: camera.whole },
      KeyC: () => lookFrom(!roof),
      KeyU: openLines,
      KeyB: bothSides,
    }[e.code];
    if (look) {
      e.preventDefault();
      return look();
    }
    const action = {
      ...{ KeyR: "turn", KeyM: "move", KeyX: "swap" },
      ...{ Delete: "out", Backspace: "out" },
    }[e.code];
    if (!action || locked()) return;
    e.preventDefault();
    act(action);
  };
  const keyUp = (e: KeyboardEvent) => {
    if (flight()) return flight()!.key(e, false);
    const key = KEYS[e.code];
    if (key) camera.held.delete(key);
    if (e.code === "Space") {
      grabbing = false;
      canvas.style.cursor = "";
    }
  };
  window.addEventListener("keydown", keyDown, true);
  window.addEventListener("keyup", keyUp, true);
  window.addEventListener("blur", release);

  const under = (e: { clientX: number; clientY: number }) =>
    pieceUnder(
      design.pieces.map((p) => ({
        ...p,
        height: pieceHeight(p.what, design.catalog),
      })),
      (z) => planAt(e.clientX, e.clientY, z),
    );
  const roomUnder = (e: { clientX: number; clientY: number }) => {
    const at = planAt(e.clientX, e.clientY, 0);
    if (!at) return undefined;
    return design.ship.rooms.find(
      (r) =>
        (r.deck ?? 0) === 0 &&
        at[0] >= r.rect[0] &&
        at[0] < r.rect[2] &&
        at[1] >= r.rect[1] &&
        at[1] < r.rect[3],
    );
  };
  /** Where a piece was just put down. The next one of its kind is not shown in
   * the same place, or a warning would follow every step that worked. */
  let laid: { x: number; y: number } | undefined;
  const carry = (e: { clientX: number; clientY: number }) => {
    if (laid && Math.hypot(e.clientX - laid.x, e.clientY - laid.y) < 12) return;
    laid = undefined;
    const at = planAt(e.clientX, e.clientY);
    if (at) design.point(at);
    show();
    ui.invalidate();
  };
  let press:
    | { id: number; button: number; x: number; y: number; moved: boolean }
    | undefined;
  canvas.addEventListener("pointerdown", (e) => {
    if (flight()) return;
    canvas.focus();
    holdPointer(canvas, e.pointerId);
    press = {
      // With the space bar the hand only moves the view.
      ...{ id: e.pointerId, button: e.button, moved: grabbing },
      ...{ x: e.clientX, y: e.clientY },
    };
    if (design.held && !grabbing) carry(e);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (flight()) return;
    if (press?.id === e.pointerId) {
      if (
        !press.moved &&
        Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5
      )
        return;
      press.moved = true;
      // The left button, or the left and the right one together.
      if (press.button === 0 || (e.buttons & 3) === 3) {
        const z = ship.pose.floorM,
          from = renderer.freeCameraView.ground(press.x, press.y, z),
          to = renderer.freeCameraView.ground(e.clientX, e.clientY, z);
        if (from && to) camera.drag(from, to);
      } else
        camera.turn(
          (press.x - e.clientX) * 0.006,
          (press.y - e.clientY) * 0.004,
        );
      press.x = e.clientX;
      press.y = e.clientY;
      return;
    }
    if (grabbing) return;
    if (ui.pointerBlocked()) {
      canvas.style.cursor = "";
      return;
    }
    if (design.held) {
      canvas.style.cursor = "crosshair";
      return carry(e);
    }
    const next = under(e);
    canvas.style.cursor = next ? "pointer" : "";
    if (next?.id === hovered?.id) return;
    hovered = next;
    ui.invalidate();
  });
  const up = (e: PointerEvent) => {
    const was = press;
    if (was?.id !== e.pointerId) return;
    press = undefined;
    if (e.type !== "pointerup" || was.moved || was.button !== 0) return;
    if (flight() || locked() || underFloor) return;
    const hit = under(e);
    if (design.held || design.fitting) {
      if (design.held) carry(e);
      else if (!hit) return;
      const prior = design.ship;
      const problems = design.held ? design.place() : design.fitInto(hit!.id);
      if (prior !== design.ship && !problems.length) {
        gameAudio.play("snap", 0.58);
        if (design.held) {
          laid = { x: e.clientX, y: e.clientY };
          design.point(undefined);
        }
      }
      // The label beside the pointer says it already. A finger has none.
      return tell(problems, !!design.held && e.pointerType !== "touch");
    }
    if (hit) design.select(hit.id);
    else design.selectRoom(roomUnder(e)?.id);
    changed();
  };
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      if (flight() || ui.pointerBlocked()) return;
      const lines = e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? 400 : 1;
      camera.zoom(
        Math.exp(Math.max(-300, Math.min(300, e.deltaY * lines)) * 0.0016),
        renderer.freeCameraView.ground(e.clientX, e.clientY, ship.pose.floorM),
      );
    },
    { passive: false },
  );

  // ---------------------------------------------------------------- run
  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    window.removeEventListener("keydown", keyDown, true);
    window.removeEventListener("keyup", keyUp, true);
    window.removeEventListener("blur", release);
    renderer.showLoosePieces(undefined);
    renderer.setFreeCamera(undefined);
    ui.dispose();
    overlay.dispose();
    host.closed();
  };
  let wasBuilt = false;
  const timer = setInterval(() => {
    if (host.built() === wasBuilt) return;
    wasBuilt = !wasBuilt;
    shown = "";
    host.builtChanged();
    changed();
  }, 100);
  const orbit = () => renderer.setFreeCamera((seconds) => camera.next(seconds));
  orbit();
  ui.invalidate();

  return {
    ui,
    toasts,
    close,
    endFlight() {
      orbit();
      ui.invalidate();
    },
    beginFlight() {
      // The helm gets keyboard focus and dialog keys before the bench swallows input.
      window.removeEventListener("keydown", keyDown, true);
      window.addEventListener("keydown", keyDown, true);
      renderer.setFreeCamera(undefined);
      release();
      press = undefined;
      shown = "";
      renderer.showLoosePieces(undefined);
      ui.invalidate();
    },
    /** Something outside the window is different: the design, the prices, an answer. */
    refresh() {
      shelf = undefined;
      changed();
    },
    /** Another ship on the bench, or the same one after it was built. */
    show(next: BenchShip) {
      const prevPose = ship.pose;
      if (next.design !== design) underFloor = undefined;
      ship = next;
      ({ design } = ship);
      frame = planFrame(host.builtDocument?.() ?? design.original, ship.pose);
      builtRef = host.builtDocument?.() ?? design.original;
      before = statsOf(design, design.original);
      if (
        Math.hypot(ship.pose.x - prevPose.x, ship.pose.y - prevPose.y) > 1e-4 ||
        Math.abs(ship.pose.heading - prevPose.heading) > 1e-4
      ) {
        camera = makeCamera();
      }
      shelf = undefined;
      shown = "";
      changed();
    },
    /** What the camera looks at, for the scene underneath. */
    /** Seen from outside. */
    get roof() {
      return !!flight() || roof;
    },
    get pose() {
      return camera.pose;
    },
  };
}
export type ShipBench = ReturnType<typeof openShipBench>;
