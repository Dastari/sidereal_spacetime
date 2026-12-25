/**
 * Walking through a ship or station that nobody has built (#876). The renderer shows the draft like
 * any vessel; a body walks in it with the collision of the game, and nothing of it leaves this
 * computer: no character moves, no row is written, and nobody else sees it.
 */
import { mountCanvasOverlay } from "@sidereal/canvas-ui/canvas-overlay";
import { createPlayerControls } from "@sidereal/canvas-ui";
import {
  createDeveloperCanvas,
  createDraftWalkScreen,
} from "@sidereal/canvas-ui/developer";
import { nameText } from "@sidereal/canvas-ui/kit";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import type { StationPlan } from "@sidereal/content/station-plan";
import type { SceneState } from "@sidereal/render";
import { RPG_BETA, screenToDeck } from "@sidereal/render/camera";
import {
  DRAFT_WALK_STEP_S,
  walkShipDraft,
  walkStationDraft,
  type DraftWalk,
} from "@sidereal/sim/draft-walk";
import { shipToWorld, worldToShip } from "@sidereal/sim/eva";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import {
  hostedStation,
  registerPublishedStationPlan,
} from "@sidereal/sim/station-structure";
import { playerControls } from "../player-input";
import type { ShipBenchHost } from "../ship-builder/bench";
import type { LookAnswer } from "./answers";
import { createDeveloperFlight } from "./flight";
import {
  developerScene,
  vesselInputOf,
  type DeveloperPlace,
  type DeveloperVesselInput,
} from "./scene";

export interface DraftWalkHost {
  readonly renderer: Pick<ShipBenchHost["renderer"], "setFreeCamera">;
  readonly covered: HTMLCanvasElement;
  readonly built: () => boolean;
  readonly changed: (what: "scene" | "place") => void;
  readonly closed: () => void;
}
interface Draft {
  readonly walk: DraftWalk;
  readonly place: DeveloperPlace;
  readonly look: Partial<LookAnswer>;
  readonly key: string;
  readonly input: DeveloperVesselInput;
}
const WALKER = "draft-walker",
  VESSEL = "developer-walk-draft";
/** No published plan has such a number, so a draft never stands in for one. */
const WALK_REVISIONS = 2_000_000_000;
let walks = 0;
const ORIGIN = { x: 0, y: 0, heading: 0, vx: 0, vy: 0, omega: 0 };

/** Throws with the reason when the ship cannot be built. */
export function shipDraftToWalk(
  ship: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): Draft {
  const compiled = prefabConstructionDocument(ship, catalog, {
      allowMultiDeck: true,
    }),
    walk = walkShipDraft(ship, catalog);
  if (!walk) throw Error("There is no free place to stand in this ship");
  const id = compiled.layout.id,
    place: DeveloperPlace = {
      kind: "ship",
      id,
      ship: {
        ...{ instanceId: id, name: ship.name, revision: 1 },
        documentJson: JSON.stringify(compiled),
        deckId: compiled.layout.decks?.[0]?.id ?? "deck-0",
        ...{ floorM: 0, furnishingsJson: "{}", furnishingRevision: 0 },
      },
    };
  return {
    ...{ walk, place, key: `${VESSEL}:${++walks}` },
    look: {
      ships: [
        {
          ...ORIGIN,
          ...{ id, name: ship.name, asset: "", assetRevision: 0 },
        },
      ],
    },
    input: vesselInputOf(place, []),
  };
}
/** Throws with the reason when the station cannot be built. */
export function stationDraftToWalk(plan: StationPlan, room?: string): Draft {
  const revision = WALK_REVISIONS + ++walks;
  // The furniture that ships with the plan comes along, as it does on publishing.
  registerPublishedStationPlan({ ...plan, revision });
  const station = hostedStation({
      stationId: VESSEL,
      planId: plan.id,
      planRevision: revision,
    }),
    walk = station && walkStationDraft(station, room);
  if (!walk)
    throw Error(
      station
        ? "There is no free place to stand in this station"
        : "This plan cannot be built yet. The checks say why",
    );
  const stations = [
      {
        ...{ x: 0, y: 0, heading: 0 },
        ...{ id: VESSEL, name: plan.name, planId: plan.id },
        ...{ planRevision: revision, factionId: "", stage: "", revision: 1 },
      },
    ],
    place: DeveloperPlace = { kind: "station", id: VESSEL };
  return {
    ...{ walk, place, key: `${VESSEL}:${walks}` },
    look: { stations },
    input: vesselInputOf(place, stations),
  };
}

export function openDraftWalk(
  host: DraftWalkHost,
  draft: Draft,
  words: { readonly name: string; readonly detail: string },
) {
  const { walk } = draft,
    overlay = mountCanvasOverlay(
      "Walk through a draft. Walk with the keys of the game, drag to turn, the wheel zooms, Escape goes back.",
      host.covered,
    ),
    { canvas } = overlay,
    ui = createDeveloperCanvas(canvas),
    still = () =>
      globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
      false,
    // Their own, so that nothing held here is still held in the game below.
    controls = createPlayerControls(playerControls.bindings);
  ui.reducedMotion = still;
  let closed = false,
    before = walk.at,
    ahead = 0,
    shownRoom = "";
  const worldAt = ({ x, y }: { x: number; y: number }) => {
    const [wx, wy] = shipToWorld(ORIGIN, [x, y]);
    return { x: wx, y: wy };
  };
  /** Between two steps, or the camera would tremble. */
  const drawn = () => {
    const share = Math.min(1, ahead / DRAFT_WALK_STEP_S),
      to = walk.at;
    return {
      x: before.x + (to.x - before.x) * share,
      y: before.y + (to.y - before.y) * share,
    };
  };
  const flight = createDeveloperFlight(
    {
      ...worldAt(walk.at),
      ...{ z: walk.at.z, alpha: 0.45, beta: RPG_BETA, halfExtent: 7 },
    },
    still,
  );
  flight.follow(() => worldAt(drawn()));
  /** A direction on the screen, y down, from a stick, a thumb or keys. */
  const pushed = () => {
    const { move } = controls,
      held = (id: "left" | "right" | "forward" | "back") =>
        controls.isHeld(id) ? 1 : 0;
    return move.x || move.y
      ? move
      : { x: held("right") - held("left"), y: held("back") - held("forward") };
  };
  const advance = (seconds: number) => {
    // Longer pauses are dropped: a hidden tab does not walk on by itself.
    ahead += Math.min(0.25, seconds);
    let moved = false;
    while (ahead >= DRAFT_WALK_STEP_S) {
      ahead -= DRAFT_WALK_STEP_S;
      before = walk.at;
      const { x, y } = pushed(),
        { dx, dy } = screenToDeck(x, -y, flight.pose.alpha, 0),
        way = worldToShip(ORIGIN, [dx, dy]);
      walk.step([way[0], way[1]], controls.isHeld("sprint"));
      moved ||= !!walk.ways || before.x !== walk.at.x || before.y !== walk.at.y;
    }
    if (moved) host.changed("scene");
    if (walk.room !== shownRoom) {
      shownRoom = walk.room;
      ui.invalidate();
    }
  };
  const close = () => {
    if (closed) return;
    closed = true;
    window.removeEventListener("keydown", keyDown, true);
    window.removeEventListener("keyup", keyUp, true);
    window.removeEventListener("blur", blur);
    unheard();
    screen.dispose();
    host.renderer.setFreeCamera(undefined);
    ui.dispose();
    overlay.dispose();
    host.closed();
  };
  let ready = false;
  const screen = createDraftWalkScreen(ui, controls, () => ({
    name: nameText(words.name).toUpperCase(),
    detail: words.detail,
    where: walk.room
      ? `${nameText(walk.room)}, deck ${walk.at.deck}`
      : "Main deck",
    wait: ready ? undefined : "Building the draft…",
    leave: close,
  }));
  const unheard = controls.subscribe({
    turn(pixels, wheel) {
      flight.turn(-pixels / 260, 0);
      if (wheel) zoom(Math.exp(wheel / 900));
    },
  });
  const zoom = (factor: number) => {
    const { halfExtent } = flight.goal;
    flight.zoom(Math.min(30, Math.max(3, halfExtent * factor)) / halfExtent);
  };

  const keyDown = (e: KeyboardEvent) => {
    // The canvas UI had this key first. What is left must not reach the game below.
    e.stopImmediatePropagation();
    if (e.code === "F8" || e.code === "Escape") {
      e.preventDefault();
      return close();
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    controls.keyDown(e.code, e.repeat, e.isTrusted);
    if (!/^F\d/.test(e.code)) e.preventDefault();
  };
  const keyUp = (e: KeyboardEvent) => controls.keyUp(e.code);
  const blur = () => controls.blur();
  window.addEventListener("keydown", keyDown, true);
  window.addEventListener("keyup", keyUp, true);
  window.addEventListener("blur", blur);
  let grip: { id: number; x: number; y: number } | undefined;
  canvas.addEventListener("pointerdown", (e) => {
    canvas.focus();
    if (e.pointerType !== "touch")
      grip = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener("pointermove", (e) => {
    if (grip?.id !== e.pointerId || !e.buttons) return;
    flight.turn(-(e.clientX - grip.x) / 260, -(e.clientY - grip.y) / 260);
    grip = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener("pointerup", () => (grip = undefined));
  canvas.addEventListener("pointercancel", () => (grip = undefined));
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      zoom(Math.exp(e.deltaY / 900));
    },
    { passive: false },
  );
  host.renderer.setFreeCamera((seconds) => {
    if (ready !== host.built()) {
      ready = !ready;
      host.changed("scene");
      ui.invalidate();
    }
    if (ready) advance(seconds);
    Object.assign(flight.goal, { z: walk.at.z });
    return flight.step(seconds);
  });
  canvas.focus();
  ui.invalidate();

  return {
    close,
    walk,
    vessel: () => ({ key: draft.key, input: draft.input }),
    builtVesselId: () => (draft.place as { id: string }).id,
    scene(game: SceneState): SceneState {
      const { at, ways } = walk,
        { halfExtent } = flight.pose;
      const scene = developerScene(
        game,
        draft.place,
        {
          ...{ tick: "0", micros: "0", people: [], outside: [] },
          ...{ stations: [], ships: [] },
          ...draft.look,
        } as unknown as LookAnswer,
        {
          ...{ built: host.built(), rooms: true, deck: at.deck },
          at: { ...worldAt(at), halfExtent },
        },
      );
      return {
        ...scene,
        ...(ways && {
          stationWays: { visit: draft.key, deck: at.deck, ...ways.rows() },
        }),
        crewmates: host.built()
          ? [
              {
                ...{ id: WALKER, name: "", connected: true, dead: false },
                ...{ localX: at.x, localY: at.y, elevation: at.z },
                ...{ sprinting: controls.isHeld("sprint"), seated: false },
                ...{ aimActive: false, aimAngle: 0, shotSequence: 0n },
                appearance: game.crewAppearance ?? {},
                heldItem: null,
              },
            ]
          : [],
      };
    },
  };
}
export type OpenDraftWalk = ReturnType<typeof openDraftWalk>;
