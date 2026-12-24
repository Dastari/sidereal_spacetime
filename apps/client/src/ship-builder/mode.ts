/**
 * The ship builder in the game (#985). Downloaded when a player opens it at the counter of the Ship
 * Hall. It shows the player's own ship with the game's renderer, from a camera of its own. The design
 * is only here until it is paid for: then the server gets the difference and does the work.
 */
import { mountCanvasOverlay } from "@sidereal/canvas-ui/canvas-overlay";
import {
  createAlertDialog,
  createToasts,
  nameText,
} from "@sidereal/canvas-ui/kit";
import {
  createDesignerReview,
  createShipDesigner,
  createShipDesignerCanvas,
  designerLayout,
  type DesignerPartGroup,
} from "@sidereal/canvas-ui/vessel-designer";
import {
  prefabBounds,
  readShipPrefab,
  volumeGeometry,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { SharedWorldStore } from "@sidereal/net";
import type {
  FreeCamera,
  FreeCameraView,
  LooseShow,
  SceneState,
} from "@sidereal/render";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import type { ShipsAtCounter } from "@sidereal/sim/ship-build-quote";
import { orderCommands } from "@sidereal/sim/ship-order";
import type { VesselPiece } from "@sidereal/sim/vessel-edit";
import { vesselPlan } from "@sidereal/sim/vessel-plan";
import type { FlightKey } from "../developer/flight";
import { developerScene, vesselInputOf } from "../developer/scene";
import { createBuilderCamera } from "./camera";
import { createShipDesign, pieceHeight, type ShipDesign } from "./design";
import { pieceUnder, planFrame } from "./plan-frame";
import { counterPrices, type CounterPrices } from "./prices";
import {
  credits,
  numberGroups,
  orderView,
  pieceView,
  shelfGroups,
  statsOf,
  swapGroups,
  worldView,
} from "./view";

export interface ShipBuilderCalls {
  /** `ShipsAtCounter` as text. */
  ships(): Promise<string>;
  change(args: {
    shipId: string;
    expectedInstanceRevision: bigint;
    commandsJson: string;
    expectedCredits: bigint;
    operationId: string;
  }): Promise<unknown>;
}
export interface ShipBuilderHost {
  /** Undefined while the connection is down. */
  readonly calls: () => ShipBuilderCalls | undefined;
  readonly renderer: () =>
    | {
        setFreeCamera(next: FreeCamera | undefined): void;
        showLoosePieces(next: LooseShow | undefined): void;
        readonly freeCameraView: FreeCameraView;
      }
    | undefined;
  readonly covered: HTMLCanvasElement;
  /** What the game itself would draw now. */
  readonly game: () => SceneState;
  /** The renderer has built the ship. */
  readonly built: () => boolean;
  /** How many of a good wait for this player at the Freight exchange. */
  readonly own: (definitionId: string) => number;
  /** Credits of the player; undefined while they are not known. */
  readonly purse: () => number | undefined;
  readonly newOperation: () => string;
  /** `place`: also which vessel the renderer builds. */
  readonly changed: (what: "scene" | "place") => void;
  readonly closed: () => void;
}
type CounterShip = ShipsAtCounter["ships"][number];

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
/** Prices and shelves move on; what the server says when it is paid counts. */
const REFRESH_MS = 60_000,
  PRICES_MS = 1_000;
const readShips = (text: string) => JSON.parse(text) as ShipsAtCounter;
const reason = (error: unknown) => {
  const text = (error instanceof Error ? error.message : String(error)).trim();
  return text ? text[0]!.toUpperCase() + text.slice(1) : "This did not work";
};

/** The first ship here that can be changed, or why there is none. */
export function shipToChange(answer: ShipsAtCounter) {
  const ship = answer.ships.find(({ problem }) => !problem);
  return ship
    ? { ship }
    : {
        why:
          answer.ships[0]?.problem ??
          "Your ship has to lie at a berth of this station",
      };
}
const designOf = (ship: CounterShip) => {
  const { prefab } = JSON.parse(ship.documentJson) as {
    prefab: { catalog: string; document: ShipPrefabDocumentV1 };
  };
  return createShipDesign(
    readShipPrefab(prefab.document),
    prefabComponentCatalogFor(prefab.catalog),
  );
};

/** What the ship looks like with the design, for the renderer. */
export function looseShow(design: ShipDesign, modelled = true): LooseShow {
  const { order } = orderView(design, NO_PRICE),
    preview = design.preview(),
    inside = ({ kind }: VesselPiece) => kind === "part" || kind === "furniture",
    inHand = new Set(preview?.pieces.map(({ id }) => id)),
    { from } = design.held ?? {};
  return {
    ship: design.ship,
    catalog: design.catalog,
    pieces: modelled
      ? [
          ...[...order.goesIn, ...order.moves.map(({ to }) => to)]
            .filter((p) => inside(p) && !inHand.has(p.id))
            .map((piece) => ({ piece, tint: "plan" as const })),
          ...(preview?.pieces ?? []).map((piece) => ({
            piece,
            tint: preview!.why ? ("blocked" as const) : ("fits" as const),
          })),
        ]
      : [],
    hidden: [
      ...[...order.comesOut, ...order.moves.map((m) => m.from)]
        .filter(inside)
        .map(({ id }) => id),
      // The pilot's chair goes along with the helm.
      ...(from ? inHand : []),
    ],
  };
}
const NO_PRICE = () => ({
  ...{ credits: 0, own: {}, bought: [], back: {}, missing: [] },
});

export function openShipBuilder(
  host: ShipBuilderHost,
  first: ShipsAtCounter,
  firstShip: CounterShip,
) {
  const overlay = mountCanvasOverlay(
    "Ship builder. Click a part and click where it should stand. R turns it, M moves, X swaps, Delete takes out, Escape puts away or leaves. Q and E turn the ship, F shows all of it.",
    host.covered,
  );
  const { canvas } = overlay,
    ui = createShipDesignerCanvas(canvas),
    still = () =>
      globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
      false;
  ui.reducedMotion = still;
  const renderer = host.renderer()!,
    screen = createShipDesigner(ui),
    review = createDesignerReview(ui),
    leaving = createAlertDialog(ui, "designer-leave-ask"),
    toasts = createToasts(ui, "designer-notes"),
    // Nothing of the world around is shown while the ship is on the bench.
    store = new SharedWorldStore(() => performance.now());

  let closed = false,
    answer = first,
    ship = firstShip,
    design = designOf(ship),
    frame = planFrame(design.original, ship),
    before = statsOf(design, design.original),
    prices: CounterPrices,
    answeredAt = performance.now(),
    hovered: VesselPiece | undefined,
    pending = false,
    reading = false;
  const settle = (next: ShipsAtCounter) => {
    answer = next;
    answeredAt = performance.now();
    prices = counterPrices(
      next,
      design.catalog,
      host.own,
      () => performance.now() - answeredAt,
    );
    shelf = undefined;
  };
  let shelf:
    | { ship: ShipPrefabDocumentV1; at: number; groups: DesignerPartGroup[] }
    | undefined;
  settle(first);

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
  // The hull keeps its size in the first version, and so the camera its stage.
  const camera = createBuilderCamera(
    {
      hull: corners(prefabBounds(design.original.volumes.map(volumeGeometry))),
      plan: corners(vesselPlan(design.original).rect),
      ...{ floorM: ship.floorM, topM: 2.5, heading: ship.heading },
    },
    () => ({
      ...{ width: ui.width, height: ui.height },
      clear: designerLayout(ui.width, ui.height).world,
    }),
    still,
  );
  /** A point of the page to the plan, at a height above the floor. */
  const planAt = (clientX: number, clientY: number, z = 0) => {
    const at = renderer.freeCameraView.ground(
      clientX,
      clientY,
      ship.floorM + z,
    );
    return at && frame.toPlan([at.x, at.y]);
  };
  const project = (x: number, y: number, z: number) => {
    const [wx, wy] = frame.toWorld([x, y]),
      at = renderer.freeCameraView.project(wx, wy, ship.floorM + z);
    return at && { x: at.x * ui.width, y: at.y * ui.height };
  };

  // ---------------------------------------------------------------- design
  let shown = "";
  /** The renderer shows the ship with the design in it. */
  const show = () => {
    if (closed || !host.built()) return;
    const next = looseShow(design),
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
  const changed = () => {
    hovered = undefined;
    show();
    ui.invalidate();
  };
  /** Says why something did not work, where the player looks. */
  const tell = (said: readonly { text: string }[]) => {
    if (said.length)
      toasts.push({
        ...{ id: "why", tone: "warning", title: said[0]!.text },
        duration: 5000,
      });
    changed();
  };
  const readAgain = async () => {
    const calls = host.calls();
    if (!calls || closed || reading) return;
    reading = true;
    answeredAt = performance.now();
    try {
      const next = readShips(await calls.ships());
      if (closed) return;
      const now = next.ships.find(({ shipId }) => shipId === ship.shipId);
      if (now && now.revision !== ship.revision) {
        // Built. Or somebody else changed it, and then this design has no ship.
        ship = now;
        design = designOf(ship);
        frame = planFrame(design.original, ship);
        before = statsOf(design, design.original);
        shown = "";
        host.changed("place");
      }
      settle(next);
      changed();
    } catch {
      // The old prices stay. The server checks them again before it takes money.
    } finally {
      reading = false;
    }
  };
  const pay = async (total: number) => {
    const calls = host.calls();
    if (!calls || pending) return;
    pending = true;
    ui.invalidate();
    try {
      await calls.change({
        shipId: ship.shipId,
        expectedInstanceRevision: BigInt(ship.revision),
        commandsJson: JSON.stringify(
          orderCommands(design.original, design.ship, design.catalog),
        ),
        expectedCredits: BigInt(total),
        operationId: host.newOperation(),
      });
      review.close();
      toasts.push({
        ...{ tone: "success", title: `${nameText(ship.name)} is rebuilt` },
        detail: "What came out waits at the Freight exchange.",
      });
      answeredAt = -Infinity;
      await readAgain();
    } catch (error) {
      review.close();
      toasts.push({
        ...{ id: "why", tone: "danger", title: "Nothing was changed" },
        detail: reason(error),
      });
      void readAgain();
    } finally {
      pending = false;
      ui.invalidate();
    }
  };

  // ---------------------------------------------------------------- picture
  const groups = () => {
    const now = performance.now();
    if (!shelf || shelf.ship !== design.ship || now - shelf.at > PRICES_MS * 5)
      shelf = {
        ...{ ship: design.ship, at: now },
        groups: shelfGroups(design, prices.part, prices.furniture),
      };
    return shelf.groups;
  };
  const offered = () =>
    design.catalog
      .list()
      .filter(({ id }) => {
        const offer = prices.part(id);
        return !!offer && offer.left + (offer.own ?? 0) > 0;
      })
      .map(({ id }) => id);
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
    if (pending) return;
    if (design.changed) leaving.open();
    else close();
    ui.invalidate();
  };
  const piece = () => pieceView(design, offered(), changed);
  ui.draw = () => {
    const order = orderView(design, prices.quote),
      purse = host.purse(),
      total = credits(order.total);
    screen.draw({
      shipName: ship.name,
      place: "AT THE SHIP HALL",
      undo: step(design.undoLabel, design.undo),
      redo: step(design.redoLabel, design.redo),
      leave,
      shelf: {
        groups: design.swapping ? swapGroups(design, prices.part) : groups(),
        picked:
          design.fitting?.what ??
          (design.held?.from ? undefined : design.held?.what),
        pick: (id) => {
          if (design.swapping) return tell(design.swapFor(id));
          design.pick(id);
          changed();
        },
      },
      piece: piece(),
      numbers: numberGroups(before, statsOf(design)),
      problems: design.problems.map(({ text }) => text),
      prices: order.prices,
      total,
      review: design.changed
        ? () => {
            design.drop();
            review.open();
            changed();
          }
        : undefined,
      camera: {
        nearer: () => camera.zoom(0.75),
        farther: () => camera.zoom(1 / 0.75),
        turnLeft: () => camera.step(1),
        turnRight: () => camera.step(-1),
        whole: camera.whole,
      },
      world: host.built()
        ? worldView(design, project, hovered, true)
        : undefined,
    });
    review.draw({
      changes: order.changes,
      prices: order.prices,
      total,
      purse: purse === undefined ? "—" : credits(purse),
      note: {
        title: "What comes out is still yours",
        detail:
          "A machine waits for you at the Freight exchange. Furniture comes back as its material, all of it.",
      },
      blocked: !host.calls()
        ? "The connection is down"
        : (order.missing ??
          (purse !== undefined && purse < order.total
            ? "You do not have enough credits"
            : undefined)),
      pending,
      accept: () => void pay(order.total),
      closed: () => ui.invalidate(),
    });
    leaving.draw({
      title: "Leave without rebuilding?",
      message: "Your design is lost. Your ship stays as it is.",
      acceptLabel: "Leave",
      cancelLabel: "Keep building",
      accept: () => close(),
    });
    toasts.draw();
  };
  ui.escape = () => {
    if (design.held || design.swapping || design.fitting) {
      design.drop();
      changed();
    } else if (design.selected) {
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
    camera.held.clear();
    grabbing = false;
  };
  const act = (id: string) =>
    piece()
      ?.actions.find((a) => a.id === id)
      ?.run();
  const keyDown = (e: KeyboardEvent) => {
    const typing =
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement;
    // The canvas UI had this key first. What is left must not reach the game below.
    if (!typing) e.stopImmediatePropagation();
    if (typing || ui.blocked() || pending) return;
    if (e.ctrlKey || e.metaKey) {
      const back = e.code === "KeyZ" && !e.shiftKey,
        again = e.code === "KeyY" || (e.code === "KeyZ" && e.shiftKey);
      if (!back && !again) return;
      e.preventDefault();
      (back ? design.undo : design.redo)();
      return changed();
    }
    if (e.altKey) return;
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
    }[e.code];
    if (look) {
      e.preventDefault();
      return look();
    }
    const action = {
      ...{ KeyR: "turn", KeyM: "move", KeyX: "swap" },
      ...{ Delete: "out", Backspace: "out" },
    }[e.code];
    if (!action) return;
    e.preventDefault();
    act(action);
  };
  const keyUp = (e: KeyboardEvent) => {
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
  const carry = (e: { clientX: number; clientY: number }) => {
    const at = planAt(e.clientX, e.clientY);
    if (at) design.point(at);
    show();
    ui.invalidate();
  };
  let press:
    | { id: number; button: number; x: number; y: number; moved: boolean }
    | undefined;
  canvas.addEventListener("pointerdown", (e) => {
    canvas.focus();
    canvas.setPointerCapture(e.pointerId);
    press = {
      // With the space bar the hand only moves the view.
      ...{ id: e.pointerId, button: e.button, moved: grabbing },
      ...{ x: e.clientX, y: e.clientY },
    };
    if (design.held && !grabbing) carry(e);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (press?.id === e.pointerId) {
      if (
        !press.moved &&
        Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5
      )
        return;
      press.moved = true;
      // The left button, or the left and the right one together.
      if (press.button === 0 || (e.buttons & 3) === 3) {
        const z = ship.floorM,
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
    if (design.held) {
      carry(e);
      return tell(design.place());
    }
    const hit = under(e);
    if (design.fitting) return hit && tell(design.fitInto(hit.id));
    design.select(hit?.id);
    changed();
  };
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      if (ui.pointerBlocked()) return;
      const lines = e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? 400 : 1;
      camera.zoom(
        Math.exp(Math.max(-300, Math.min(300, e.deltaY * lines)) * 0.0016),
        renderer.freeCameraView.ground(e.clientX, e.clientY, ship.floorM),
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
    if (host.built() !== wasBuilt) {
      wasBuilt = !wasBuilt;
      shown = "";
      host.changed("scene");
      changed();
    }
    if (
      performance.now() - answeredAt > REFRESH_MS &&
      !pending &&
      !document.hidden
    )
      void readAgain();
  }, 100);
  renderer.setFreeCamera((seconds) => camera.next(seconds));
  ui.invalidate();

  const place = () => ({
    ...{ kind: "ship" as const, id: ship.shipId },
    ship: {
      ...{ instanceId: ship.shipId, name: ship.name, revision: 0 },
      ...{ documentJson: ship.documentJson, deckId: ship.deckId },
      ...{ floorM: ship.floorM, furnishingsJson: "{}", furnishingRevision: 0 },
    },
  });
  return {
    close,
    store,
    vessel: () => ({
      key: `build:${ship.shipId}:${ship.revision}`,
      input: vesselInputOf(place(), []),
    }),
    builtVesselId: () => ship.shipId,
    scene: (game: SceneState): SceneState =>
      developerScene(
        game,
        place(),
        {
          ...{ tick: "0", micros: "0", stations: [], people: [], outside: [] },
          ships: [
            {
              ...{ id: ship.shipId, name: ship.name, heading: ship.heading },
              ...{ x: ship.x, y: ship.y, vx: 0, vy: 0, omega: 0 },
              ...{ asset: "", assetRevision: 0 },
            },
          ],
        } as unknown as Parameters<typeof developerScene>[2],
        { built: host.built(), rooms: true, at: camera.pose },
      ),
    /** For tests and reviews. */
    state: () => ({ design, answer, pose: { ...camera.pose } }),
  };
}
export type ShipBuilder = ReturnType<typeof openShipBuilder>;
