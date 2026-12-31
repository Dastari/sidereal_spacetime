/** Installs a hosted station where the renderer expects the deck of a ship. */
import type { UpdateMark } from "../update-work";
import type { Ray } from "@babylonjs/core/Culling/ray";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import {
  sceneHasExternalWatchers,
  sceneSphereInAnyFrustum,
} from "../scene-watchers";
import { preparePassageWhenQuiet } from "./ahead";
import type { Scene } from "@babylonjs/core/scene";
import {
  factoryCover,
  factoryStanding,
  type FactoryLineRow,
} from "@sidereal/sim/factory-line-client";
import type { BerthNow } from "@sidereal/content/station-berth-board";
import type { SupplyNow } from "@sidereal/content/station-supply-board";
import type { StationGuide } from "@sidereal/content/station-wayfinding";
import {
  hostedStation,
  readStationDeckId,
  stationDeckId,
} from "@sidereal/sim/station-structure";
import { seatSteps } from "@sidereal/sim/station-seats";
import { stairLoadOf } from "@sidereal/sim/station-ways";
import type { HitSurfaceQuery, WallQuery } from "../hit-surface";
import { stationGlassOf } from "../surface-marks/breakable";
import { stationPaneOf } from "../surface-marks/on-scene";
import type { Pane, PaneSeen } from "../surface-marks/panes";
import {
  doorsNearPeople,
  warmStationBeamSteps,
} from "@sidereal/sim/station-walk";
import {
  attachStationArmoury,
  type RackSlotLook,
} from "../station-armoury/goods";
import {
  attachStationCameras,
  type CameraFault,
  type StationWatchState,
} from "../station-cameras";
import type { DronePose } from "../station-drones/motion";
import type { InstalledPlacement } from "../installed-equipment";
import {
  attachStationShops,
  type ShopPurchase,
  type ShopStock,
} from "../station-shops/attach";
import type { StationKit } from "../station-kit/kit-file";
import { stationKitPieces } from "../station-kit/kit-pieces";
import { stationKitFaction } from "../station-kit/paints";
import { stationWaysKit } from "../station-ways-kit";
import {
  createStationWaysLink,
  STATION_WAY_KINDS,
  stationPiecesWithoutWays,
  type StationMoment,
  type StationWaysState,
} from "../station-ways-link";
import { createStationAlarmLight } from "../station-alarm-light";
import {
  attachStationBatteryLamps,
  stationPiecesWithBatteryLamps,
} from "../station-battery-lamps";
import { OPEN_TECHNOLOGY } from "@sidereal/content/technology-open";
import { createStationPlant } from "../station-furnish/plant";
import { attachStationCranes, cranesNow } from "../cranes";
import {
  attachStationMachines,
  stationPiecesWithoutMachineParts,
} from "../station-machines";
import { createStationFailingLights } from "../station-failing-lights";
import { createStationSmallLife } from "../station-small-life";
import { createStationPowerLights } from "../station-power-lights";
import {
  attachStationSigns,
  type AttachedStationSigns,
  type StationStateRow,
} from "../station-signs/attach";
import {
  createStationView,
  type StationInput,
  type StationPerson,
  type StationViewFrame,
} from "./station-view";
import { stationDamage } from "./damaged-equipment";
import { attachStationLockers } from "./lockers";
import { createStationOverview } from "./overview";
import type { StationPoint } from "@sidereal/content/station-plan";
import type { StationInside } from "./surround";
import { createStationPieces, STATION_CUT_M } from "./pieces";
import { stationFloorSteps } from "@sidereal/sim/station-floor-signs";
import { scheduleFloorLayout } from "./floor-layout";
import { stepUntil } from "../steps";
import {
  attachStationScreens,
  type ScreenPerson,
  type StationScreensState,
} from "../world-screens/station-screens";
import type { WorldScreen } from "@sidereal/content/world-screens";
import { stationPageScreens } from "@sidereal/sim/page-screens";
import type { ScreenDrawing } from "../world-screens/drawing";
import {
  attachPageScreens,
  pageScreen,
  type PageScreensState,
} from "../world-screens/page-screens";

interface StationSceneState {
  combat?: { active: boolean; aiming?: boolean };
  crouched?: boolean;
  load?: { kind: string };
  constructionDeckId?: string;
  /** Live doors, lifts and gates. Without them people open doors. */
  stationWays?: StationWaysState;
  /** Machines and belts that stand here. */
  factoryLines?: readonly FactoryLineRow[];
  stationAudio?: (moment: StationMoment) => void;
  localX?: number;
  localY?: number;
  selfCharacterId?: string;
  crewmates?: readonly { id: string; localX: number; localY: number }[];
  /** Station staff: no words at all, or not while a window is open. */
  stationTalk?: { quiet?: boolean; busy?: boolean };
  /** Where something happened on the station a moment ago. */
  stationAlarm?: { deck: number; x: number; y: number; sinceMs: number };
  /** What goes on at the station: its panels, lines and doors follow. */
  stationState?: StationStateRow;
  captains?: readonly import("../station-people/captains").CaptainSpot[];
  shopStock?: readonly ShopStock[];
  shopPurchase?: ShopPurchase;
  rackSlots?: readonly RackSlotLook[];
  stationGuide?: StationGuide;
  /** Ships at the berths, for the boards. */
  stationBerths?: readonly BerthNow[];
  /** The next supply ships, for their board. */
  stationSupplies?: readonly SupplyNow[];
  reducedMotion?: boolean;
  reducedFlash?: boolean;
  /** Nobody stands here: every room of the deck this near is shown (#876). */
  overview?: { readonly reachM: number };
  /** Who watches the player, and the cameras that do not work. */
  watch?: StationWatchState;
  /** Camera pictures on the screens around the player. */
  stationScreens?: StationScreensState;
  /** Who is on them. */
  screenPeople?: readonly ScreenPerson[];
  /** Screens with a page of the interface (#1775). */
  pageScreens?: PageScreensState;
}
interface Displayed {
  localX: number;
  localY: number;
  heading: number;
}

/** Of a picture in play, for the signs of rooms that came into view. */
const SIGNS_MS = 3;
/** Of a picture in play, for the seats of a new station. */
const SEATS_MS = 6;
/** Where people sit and what stops a shot on a station that is new here, worked out before it is
 * built and with pictures in between: seats + shot/glass model (~0.15 s total on Keystone). */
export async function seatStationAhead(input: StationInput) {
  const station = hostedStation({ ...input, stationId: input.id });
  if (!station) return;
  const work = seatSteps(station);
  while (!stepUntil(work, performance.now() + SEATS_MS))
    await new Promise<void>((next) => setTimeout(next));
  const beam = warmStationBeamSteps(station);
  while (!stepUntil(beam, performance.now() + SEATS_MS))
    await new Promise<void>((next) => setTimeout(next));
}
export function createStationVessel(
  scene: Scene,
  parent: TransformNode,
  input: StationInput,
  options: Parameters<typeof createStationView>[3] & {
    /** The station kit, in place of plain boxes. */
    kit?: StationKit;
    /** A camera breaks, or its wires spark. */
    onCameraFault?: (fault: CameraFault) => void;
    /** Is a ship, or a shuttle, fast at this gate? */
    docked?: (berthId: string) => boolean;
    /** The computer's clock, for review pages that step time themselves. */
    localMs?: () => number;
    /** Shows the people that security cameras see while `draw` runs. */
    withPeople?: (draw: (meshes: readonly AbstractMesh[]) => void) => void;
    /** Draws the pages on the terminals and boards. Without it there are none. */
    pageDrawing?: (screen: WorldScreen) => ScreenDrawing;
    signKit?: import("../station-signs/print").SignKit;
  } = {},
) {
  let live = false;
  const standing = factoryStanding();
  const cover = factoryCover();
  let covered: ReturnType<typeof cover>;
  const given = {
    ...(options.kit &&
      stationKitPieces(options.kit, {
        faction: stationKitFaction(input.factionId),
      })),
    ...options.pieces,
  };
  const structure =
    OPEN_TECHNOLOGY > 1 && given.fixture?.["equipment:battery"] && given.dress
      ? hostedStation({ ...input, stationId: input.id })
      : undefined;
  const plant =
    structure && given.dress
      ? createStationPlant(scene, structure, given.dress)
      : undefined;
  const view = createStationView(scene, parent, input, {
    ...options,
    ready: plant
      ? (station, id) =>
          (options.ready?.(station, id) ?? true) && plant.ready(id)
      : options.ready,
    pieces: stationPiecesWithoutWays(
      stationPiecesWithoutMachineParts(
        stationPiecesWithBatteryLamps(
          plant ? { ...given, dress: plant.dress } : given,
        ),
      ),
      options.kit,
    ),
    allPieces: createStationPieces(given),
    foreignLeaves: STATION_WAY_KINDS,
    standing: (deck) => covered?.get(stationDeckId(input.id, deck)),
    passages: (at) =>
      live
        ? ways.passages()
        : (options.passages?.(at) ?? {
            doors: doorsNearPeople(view.station, at),
          }),
  });
  const forgetPassage = preparePassageWhenQuiet(view, parent);
  // While inside a covered station with no visible un-covered shadow receiver
  // (e.g. sunlit bay or docked ship in view) and no active external watcher
  // (camera-feed, target-view, monitor, mirror), skip the exterior sun's shadow
  // RTT pass without toggling light.shadowEnabled (zero shader recompiles),
  // preserving refreshRate and keeping shadowDirty until actually drawn.
  type SunShadowControl = { setPaused(paused: boolean): void };
  let shadowSkipped = false;
  let savedFallbackRefreshRate: number | undefined;
  const setSunShadowPaused = (
    sun: ReturnType<Scene["getLightByName"]>,
    paused: boolean,
  ) => {
    const ctrl = (
      sun?.metadata as { sunShadowControl?: SunShadowControl } | undefined
    )?.sunShadowControl;
    if (ctrl) {
      ctrl.setPaused(paused);
      shadowSkipped = paused;
      return;
    }
    const map = sun?.getShadowGenerator()?.getShadowMap();
    if (!map) {
      shadowSkipped = false;
      savedFallbackRefreshRate = undefined;
      return;
    }
    if (paused) {
      if (!shadowSkipped) {
        savedFallbackRefreshRate = map.refreshRate;
        shadowSkipped = true;
      }
      if (map.refreshRate !== RenderTargetTexture.REFRESHRATE_RENDER_ONCE)
        map.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
      const objRenderer = (
        map as unknown as {
          _objectRenderer?: { _currentRefreshId: number };
        }
      )._objectRenderer;
      if (objRenderer) objRenderer._currentRefreshId = 1;
      return;
    }
    if (!shadowSkipped) return;
    shadowSkipped = false;
    if (savedFallbackRefreshRate !== undefined) {
      map.refreshRate = savedFallbackRefreshRate;
      savedFallbackRefreshRate = undefined;
    }
    map.resetRefreshCounter();
  };
  const stationSunShadowGuard = scene.onBeforeRenderObservable.add(() => {
    const sun = scene.getLightByName("construction-star");
    if (!parent.isEnabled() || !scene.shadowsEnabled || !scene.lightsEnabled) {
      if (shadowSkipped) setSunShadowPaused(sun, false);
      return;
    }
    if (!sun) {
      shadowSkipped = false;
      savedFallbackRefreshRate = undefined;
      return;
    }
    if (!sun.isEnabled() || !sun.shadowEnabled) {
      if (shadowSkipped) setSunShadowPaused(sun, false);
      return;
    }
    const map = sun.getShadowGenerator()?.getShadowMap();
    if (!map) {
      shadowSkipped = false;
      savedFallbackRefreshRate = undefined;
      return;
    }
    const excludeMask = sun.excludeWithLayerMask;
    if (excludeMask === 0) {
      if (shadowSkipped) setSunShadowPaused(sun, false);
      return;
    }
    if (!scene.activeCamera || sceneHasExternalWatchers(scene, map)) {
      if (shadowSkipped) setSunShadowPaused(sun, false);
      return;
    }
    const includeMask = sun.includeOnlyWithLayerMask;
    const excluded = sun.excludedMeshes;
    const included = sun.includedOnlyMeshes;
    const sceneMeshes = scene.meshes;
    let hasReceiver = false;
    for (let i = 0; i < sceneMeshes.length; i++) {
      const m = sceneMeshes[i]!;
      const mask = m.layerMask;
      if (
        mask === 0 ||
        (mask & excludeMask) !== 0 ||
        !m.receiveShadows ||
        !m.isVisible ||
        m.visibility <= 0 ||
        (includeMask !== 0 && (mask & includeMask) === 0) ||
        !m.isEnabled() ||
        m.isDisposed()
      )
        continue;
      if (included.length > 0 && included.indexOf(m) === -1) continue;
      if (excluded.length > 0 && excluded.indexOf(m) !== -1) continue;
      if (!m.alwaysSelectAsActiveMesh) {
        const sphere = m.getBoundingInfo().boundingSphere;
        const c = sphere.centerWorld;
        if (
          !sceneSphereInAnyFrustum(scene, c.x, c.y, c.z, sphere.radiusWorld + 5)
        )
          continue;
      }
      hasReceiver = true;
      break;
    }
    setSunShadowPaused(sun, !hasReceiver);
  });
  const ways = createStationWaysLink(
    scene,
    parent,
    view.station,
    input.id,
    options.localMs,
    options.kit &&
      stationWaysKit(scene, view.station, options.kit, view.materials),
  );
  const overview = createStationOverview(view.station);
  const lights = createStationPowerLights(view.station.plan, view.materials);
  let damage: ReturnType<typeof stationDamage> | undefined;
  const drawBattery = given.fixture?.["equipment:battery"],
    batteries = drawBattery
      ? attachStationBatteryLamps(scene, view, drawBattery)
      : undefined,
    machines = drawBattery ? attachStationMachines(scene, view) : undefined,
    cranes = drawBattery
      ? attachStationCranes(scene, view, undefined, plant)
      : undefined;
  const none: readonly Float32Array[] = [];
  let soft = {
    of: [none, none],
    all: none,
  };
  const shops = attachStationShops(scene, view, options.docked);
  const armoury = attachStationArmoury(scene, view),
    lockers = attachStationLockers(scene, view);
  const smallLife = options.pieces?.dress
    ? createStationSmallLife(scene, parent, view)
    : undefined;
  const failing = createStationFailingLights(view.station.plan, view.materials);
  const alarm = createStationAlarmLight(view.station, view.materials, view);
  let faults: CameraFault[] = [];
  let gestures: { id: string; x: number; y: number }[] | undefined;
  const gesture = (id: string, x: number, y: number) => {
    (gestures ??= []).push({ id, x, y });
  };
  const cameras = attachStationCameras(
    scene,
    parent,
    view,
    undefined,
    (fault) => {
      faults.push(fault);
      options.onCameraFault?.(fault);
    },
  );
  const screens = attachStationScreens(scene, parent, view, {
    withPeople: options.withPeople,
    withSigns: (room, draw) => (signs ? signs.withSigns(room, draw) : draw([])),
    showKeepers: shops.forCamera,
  });
  const pages =
    options.pageDrawing &&
    attachPageScreens(scene, parent, {
      elevationM: (deck) => view.station.decks.get(deck)!.elevationM,
      drawing: options.pageDrawing,
    });
  const allPageScreens = stationPageScreens(view.station);
  const pageScreensByDeck = new Map<
    number,
    ReturnType<typeof stationPageScreens>[number][]
  >();
  for (const place of allPageScreens) {
    let list = pageScreensByDeck.get(place.deck);
    if (!list) pageScreensByDeck.set(place.deck, (list = []));
    list.push(place);
  }
  const visiblePageScreens: ReturnType<typeof stationPageScreens>[number][] =
    [];
  const stationOwner = { kind: "station", id: input.id } as const;
  let signs: AttachedStationSigns | undefined,
    guide: StationGuide | undefined,
    signsLeft = !globalThis.document?.fonts,
    dark: ReadonlySet<string> = new Set();
  // Placement uses fixed metrics, so it can run while the typefaces load.
  // Only attach the lettering at a scene update, after both are ready.
  let placed = false,
    fontsReady = false;
  const unavailable = (error: unknown) => {
    signsLeft = true;
    console.warn("station signs unavailable", error);
  };
  const cancelLayout =
    globalThis.document?.fonts &&
    scheduleFloorLayout(
      stationFloorSteps(view.station.plan, view.station.furnish),
      () => {
        placed = true;
      },
      unavailable,
    );
  void globalThis.document?.fonts?.ready.then(() => {
    fontsReady = true;
  });
  function makeSigns() {
    if (!placed || !fontsReady || signsLeft) return;
    try {
      signs = attachStationSigns(scene, parent, view, {
        signKit: options.signKit,
        factionId: input.factionId,
        furnished: !!options.pieces?.dress,
      });
    } catch (error) {
      unavailable(error);
    }
  }
  const people = (
    state: StationSceneState,
    displayed: Displayed,
    deck: number,
  ): StationPerson[] => [
    ...(state.overview
      ? []
      : [{ deck, x: displayed.localX, y: displayed.localY }]),
    ...(state.crewmates ?? []).map((mate) => ({
      deck,
      x: mate.localX,
      y: mate.localY,
    })),
  ];
  const deckOf = (state: StationSceneState) => {
    const read =
      state.constructionDeckId && readStationDeckId(state.constructionDeckId);
    return read && read.stationId === input.id ? read.deck : undefined;
  };
  return {
    station: view,
    /** Its security cameras, for the cursor, the laser and a look at one. */
    cameras,
    /** Who stands behind the counters, for a look at them. */
    staff: shops.staff,
    staffBody: shops.person,
    /** Visible shop and armoury goods for click-to-inspect (#742). */
    pickGood(ray: Ray, maxAt: number) {
      const shopHit = shops.pickGood(ray, maxAt),
        armouryHit = armoury.pickGood(ray, shopHit?.at ?? maxAt);
      return armouryHit ?? shopHit;
    },
    goodModel(id: string, into: Matrix) {
      return id.startsWith("armoury:")
        ? armoury.goodModel(id, into)
        : shops.goodModel(id, into);
    },
    /** What people behind the counters say now. */
    speech: shops.speech,
    doorBoard: (room: string, x: number, y: number) =>
      signs?.doorBoard(room, [x, y]),
    heads: shops.heads,
    faces: shops.faces,
    holdPerson: shops.hold,
    tellPerson: shops.tell,
    meshes: [] as AbstractMesh[],
    placements: [] as InstalledPlacement[],
    walkingElevation: 0,
    /** Only its size is used: on a station the camera follows the player. */
    cameraFrame: { centerX: 0, centerY: 0, halfExtent: 8 },
    setView() {},
    setDoors() {},
    /** Start of a frame: the live doors and lifts, and where the body stands. */
    begin(
      state: StationSceneState,
      displayed: Displayed,
      dt: number,
      step?: UpdateMark,
    ) {
      live = !!state.stationWays && deckOf(state) !== undefined;
      covered = cover(state.factoryLines);
      if (!live) return;
      const at = { x: displayed.localX, y: displayed.localY };
      ways.begin(
        state.stationWays!,
        at,
        { x: state.localX ?? at.x, y: state.localY ?? at.y },
        dt,
      );
      step?.("updatePassagesMs");
      state.stationAudio?.({ ...ways.moment(at), faults, gestures });
      gestures = undefined;
      faults = [];
    },
    /** What the prediction must not mistake for a relocation: the deck changes
     * in the middle of a stair. */
    walkPlace: (state: StationSceneState) =>
      live ? state.stationWays!.visit : undefined,
    /** What the player sees from inside; undefined when they are not in it. */
    inside: (state: StationSceneState): StationInside | undefined =>
      deckOf(state) === undefined || state.overview
        ? undefined
        : {
            station: view.station,
            visible: view.rooms.visible,
            open: view.open,
          },
    /** The floor under the body where it is drawn now. */
    standing(displayed: Displayed) {
      return live
        ? ways.settle({ x: displayed.localX, y: displayed.localY }).z
        : undefined;
    },
    /** The steps at somebody's feet on or beside the ends of a stair, for foot
     * placement; undefined on a level floor. */
    groundAt: (x: number, y: number, z: number) =>
      live ? ways.groundAt({ x, y }, z) : undefined,
    ladderAt: (x: number, y: number, z: number) =>
      live ? ways.ladderAt({ x, y }, z) : undefined,
    heightOf: (x: number, y: number, z: number) =>
      live ? ways.heightOf({ x, y }, z) : z,
    /** Is the room at this place drawn, on whatever deck this height is? */
    shows(x: number, y: number, z: number) {
      const { decks } = view.station,
        off = (deck: number) => Math.abs(decks.get(deck)!.elevationM - z),
        deck = [...decks.keys()].sort((a, b) => off(a) - off(b))[0]!,
        room = view.station.roomAt(deck, x, y);
      return (
        !room ||
        view.rooms.visible.has(room.id) ||
        (live && ways.visibleFlight(x, y, z))
      );
    },
    /** Glass of a deck by its id, for its pieces when it breaks. */
    paneOf(deckId: string, id: string) {
      const deck = deckOf({ constructionDeckId: deckId });
      return deck === undefined
        ? undefined
        : (stationPaneOf(view.station, deck, input.id, id) ??
            stationGlassOf(view.station, input.id, id));
    },
    floorOf(deckId: string) {
      const deck = deckOf({ constructionDeckId: deckId });
      return deck === undefined
        ? undefined
        : view.station.decks.get(deck)?.elevationM;
    },
    /** How a pane is seen now: at all, how high the wall round it still stands, and by how much light. */
    pane({ id, middle, way, dropM, use, onWall, opensM }: Pane): PaneSeen {
      const [x, z, y] = [middle[0], middle[1], -middle[2]],
        normal: [number, number] = [way[1], way[0]],
        { decks } = view.station,
        roomAt = (height: number, off: number) => {
          for (const [deck, d] of decks)
            if (Math.abs(d.elevationM - height) < 0.5)
              return view.station.roomAt(
                deck,
                x + normal[0] * off,
                y + normal[1] * off,
              )?.id;
          return undefined;
        },
        beside = [roomAt(z, -0.4), roomAt(z, 0.4)].filter(
          (room) => room !== undefined,
        ),
        light = beside.length && beside.every((id) => dark.has(id)) ? 0.3 : 1,
        inSight = (room: string | undefined) =>
          room !== undefined && view.rooms.visible.has(room),
        shown = beside.some(inSight);
      if (!shown && dropM) {
        // From the hall below one sees what comes down out of the ceiling.
        const { deckPitchM, clearHeightM } = view.station.plan,
          back = dropM[1] > 0;
        return {
          shown: inSight(roomAt(z - Math.max(...dropM), back ? 0.6 : -0.6)),
          ...{ light, ceilingM: clearHeightM - deckPitchM },
        };
      }
      if (opensM) {
        const leaf = live ? ways.leaf(id.split(":")[1]!) : undefined;
        // Cut low for the camera a leaf has no glass, and open it is inside of the wall.
        return {
          ...{ shown, light },
          cutM: leaf && (leaf.low || leaf.open >= 1) ? 0 : 99,
          slideM: (leaf?.open ?? 0) * opensM,
        };
      }
      // Glass that one looks through stays whole from every side; a window ends with its wall, and what hangs on a
      // wall goes with it.
      const low =
        (!use || use === "window" || !!onWall) &&
        view.wallIsLow([x, y], normal);
      return {
        shown: shown && !(low && onWall),
        ...{ light, cutM: low ? STATION_CUT_M : 99 },
      };
    },
    /** Room batches and nearby station meshes around a hit point (renderer coords `[x, up, -y]`), avoiding full-scene scans. */
    meshesNear(
      at: readonly [number, number, number],
      reachM: number,
    ): AbstractMesh[] {
      const x = at[0],
        z = at[1],
        y = -at[2],
        pad = Math.max(0.5, reachM + 0.5),
        { decks } = view.station;
      let bestDeck: number | undefined,
        bestOff = Infinity;
      for (const [d, info] of decks) {
        const off = Math.abs(info.elevationM - z);
        if (off < bestOff) {
          bestOff = off;
          bestDeck = d;
        }
      }
      const roomIds = new Set<string>();
      if (bestDeck !== undefined) {
        const probes: readonly [number, number][] = [
          [0, 0],
          [pad, 0],
          [-pad, 0],
          [0, pad],
          [0, -pad],
        ];
        for (const [dx, dy] of probes) {
          const room = view.station.roomAt(bestDeck, x + dx, y + dy);
          if (room) roomIds.add(room.id);
        }
      }
      const out: AbstractMesh[] = [];
      for (const id of roomIds) {
        const node = view.rooms.node(id);
        if (!node || node.isDisposed() || !node.isEnabled()) continue;
        for (const mesh of node.getChildMeshes(false)) out.push(mesh);
      }
      // Include direct non-room children of parent (e.g. station passage frames) that have geometry.
      for (const child of parent.getChildren(undefined, true)) {
        if (
          "getTotalIndices" in child &&
          (child as AbstractMesh).getTotalIndices() > 2
        )
          out.push(child as AbstractMesh);
        // The glass of doors, stairs and lifts hangs deeper, one node for each wing and deck.
        else if (child.name.startsWith("station ways "))
          for (const mesh of child.getChildMeshes(false))
            if (mesh.material?.needAlphaBlendingForMesh(mesh)) out.push(mesh);
      }
      return out;
    },
    carry: <T extends { localX: number; localY: number; elevationM?: number }>(
      items: readonly T[],
    ) => (live ? ways.carry(items) : items),
    walkFrame(state: StationSceneState, displayed: Displayed, dt: number) {
      if (live)
        return ways.walkFrame(
          dt,
          options.berths?.(),
          standing(input.id, state.factoryLines),
          stairLoadOf({
            carryingCrate: state.load?.kind === "crate",
            crouched: state.crouched,
            aiming: state.combat?.aiming ?? state.combat?.active,
          }),
        );
      const deck = deckOf(state);
      return deck === undefined
        ? undefined
        : view.walkFrame(
            state.constructionDeckId,
            people(state, displayed, deck),
          );
    },
    deckElevation(deckId: string | undefined) {
      const deck = deckOf({ constructionDeckId: deckId });
      return deck === undefined
        ? undefined
        : view.station.decks.get(deck)?.elevationM;
    },
    beamClip(
      shipRoot: TransformNode,
      deckId: string | undefined,
      origin: Vector3,
      direction: Vector3,
      range: number,
      brokenGlass?: ReadonlySet<string>,
    ) {
      const deck = deckOf({ constructionDeckId: deckId });
      return deck === undefined
        ? undefined
        : view.beamClip(shipRoot, deck, origin, direction, range, brokenGlass);
    },
    /** Distance along the cursor's ray to what is drawn there and stops a shot. */
    cursor(
      shipRoot: TransformNode,
      deckId: string | undefined,
      origin: Vector3,
      direction: Vector3,
      broken?: ReadonlySet<string>,
      clear = false,
    ) {
      const deck = deckOf({ constructionDeckId: deckId });
      return deck === undefined
        ? undefined
        : view[clear ? "cursorClear" : "cursor"](
            shipRoot,
            deck,
            origin,
            direction,
            broken,
          );
    },
    /** What stands under the cursor, for a look at it. */
    thingAt(
      shipRoot: TransformNode,
      deckId: string | undefined,
      origin: Vector3,
      direction: Vector3,
    ) {
      const deck = deckOf({ constructionDeckId: deckId });
      return deck === undefined
        ? undefined
        : view.thingAt(shipRoot, deck, origin, direction);
    },
    wall(deckId: string | undefined, ...way: Parameters<WallQuery>) {
      const deck = deckOf({ constructionDeckId: deckId });
      return deck === undefined ? undefined : view.wall(deck, ...way);
    },
    surface(deckId: string | undefined, ...hit: Parameters<HitSurfaceQuery>) {
      const deck = deckOf({ constructionDeckId: deckId });
      return deck === undefined ? undefined : view.surface(deck, ...hit);
    },
    /** Rooms that have no more than emergency lamps at this moment. */
    dark: () => dark,
    /** Whether the room at a place is one of them. */
    darkAt(deckId: string | undefined, x: number, y: number) {
      const deck = deckOf({ constructionDeckId: deckId });
      return (
        deck !== undefined &&
        dark.has(view.station.roomAt(deck, x, y)?.id ?? "")
      );
    },
    /** The first look at the rooms and signs is complete. */
    settled: () =>
      view.settled() && ways.settled() && (signs?.settled() ?? signsLeft),
    /** `dt` Infinity: the first look, with doors already where they belong.
     * With `sliceMs` it stops after that time and goes on in the next frame. */
    update(
      state: StationSceneState,
      displayed: Displayed,
      camera: Camera & { alpha: number },
      dt: number,
      sliceMs?: number,
      /** Rooms come and go at once. */
      sudden?: boolean,
      step?: UpdateMark,
    ) {
      const deck = deckOf(state);
      if (deck === undefined) return false;
      if (state.shopStock) shops.stock(state.shopStock);
      if (state.shopPurchase) shops.bought(state.shopPurchase);
      if (state.rackSlots) armoury.racks(state.rackSlots);
      // Renderer (cos a, -sin a) is station (cos, sin) turned back by heading.
      const angle = -camera.alpha - displayed.heading;
      const at = { x: displayed.localX, y: displayed.localY },
        toCamera: [number, number] = [Math.cos(angle), Math.sin(angle)],
        look = live ? ways.look(at) : undefined;
      const frame: StationViewFrame = {
        deck: look?.deck ?? deck,
        player: [at.x, at.y],
        toCamera,
        people: people(state, displayed, deck),
        dt,
        sliceMs,
        rooms: state.overview
          ? overview(deck, [at.x, at.y], state.overview.reachM)
          : look?.rooms,
        overview: !!state.overview,
        sudden,
        deferGlow: true,
      };
      step?.("updateStationSightMs");
      let changed = view.update(frame);
      step?.("updateRoomsMs");
      const broken = state.stationWays?.brokenEquipment;
      if (given.fixture && (damage || broken?.length)) {
        damage ??= stationDamage(view, given.fixture);
        changed = damage(broken) || changed;
        if (!broken?.length) damage = undefined;
      }
      const lit = lights.update(
        state.stationWays?.sections ?? [],
        dt,
        state.reducedMotion,
      );
      if (lit) view.setDark((dark = lights.dark()));
      const sharedMs = live ? ways.nowMs() : Date.now();
      step?.("updateStationLightsMs");
      const sagged = failing?.update(
        sharedMs,
        state.reducedMotion || state.reducedFlash,
      );
      step?.("updateStationFlickerMs");
      const charged = batteries?.update(state.stationWays?.batteries, {
        dt,
        nowMs: sharedMs,
        dark,
        still: state.reducedMotion,
      });
      step?.("updateStationLightsMs");
      const moved = machines?.update(state.stationWays?.machines, {
        dt,
        dark,
        still: state.reducedMotion,
      });
      const warned = alarm.update(state.stationAlarm, {
        dt,
        nowMs: sharedMs,
        still: state.reducedMotion || state.reducedFlash,
      });
      const { shown, crates } = cranesNow(
        view.station.plan,
        state.stationWays?.cranes ?? [],
        BigInt(Math.round(sharedMs * 1000)),
        broken,
      );
      const carried = cranes?.update(
        shown,
        crates,
        Number.isFinite(dt) ? dt : 0,
      );
      const cooled = plant?.update(
        view,
        state.stationWays?.machines,
        dark,
        dt,
        state.reducedMotion,
      );
      const lives = smallLife?.update({
        dt,
        people: frame.people.map(({ x, y }) => [x, y]),
        still: state.reducedMotion,
      });
      changed =
        lockers?.update() ||
        lives ||
        cooled ||
        lit ||
        sagged ||
        charged ||
        moved ||
        carried ||
        warned ||
        changed;
      step?.("updateStationEquipmentMs");
      shops.captains(
        state.captains?.filter((r) => r.stationId === input.id) ?? [],
      );
      shops.look(frame.deck, [at.x, at.y]);
      changed =
        shops.live({
          step,
          gesture: live && state.stationAudio ? gesture : undefined,
          deck: frame.deck,
          people: [
            { id: "self", at: [at.x, at.y] },
            ...(state.crewmates ?? []).map(({ id, localX, localY }) => ({
              id,
              at: [localX, localY] as StationPoint,
            })),
          ],
          // In developer mode the first of them is the camera: nobody greets it.
          onlyCamera: !!state.overview,
          // The first look has no length.
          dt: Number.isFinite(dt) ? Math.min(dt, 0.1) : 0,
          sharedMs,
          alarm: state.stationAlarm,
          escape: signs?.escape(),
          quiet: state.stationTalk?.quiet,
          busy: state.stationTalk?.busy,
          reducedMotion: state.reducedMotion,
        }) || changed;
      step?.("updateStationPeopleMs");
      if (live) {
        const drawn = ways.draw(
          at,
          toCamera,
          view.rooms.visible,
          dt === Infinity ? (sliceMs ?? Infinity) : undefined,
        );
        const of = [ways.glows(), batteries?.glows() ?? none];
        if (of.some((cards, i) => cards !== soft.of[i]))
          soft = { of, all: of.flat() };
        changed = view.addGlow(soft.all) || drawn || changed;
      } else if (sliceMs !== undefined && !parent.isEnabled())
        ways.ahead(deck, at, toCamera, view.rooms.visible, sliceMs);
      changed = view.flushGlow() || changed;
      step?.("updateStationDoorsMs");
      const signsMs = dt === Infinity ? (sliceMs ?? Infinity) : SIGNS_MS;
      if (!signs) makeSigns();
      if (!signs) return changed;
      if (guide !== state.stationGuide)
        signs.setGuide((guide = state.stationGuide));
      signs.setNews({
        doors: state.stationWays?.doors,
        gates: state.stationWays?.gates,
        berths: state.stationBerths,
        supplies: state.stationSupplies,
        light: lights.rooms(),
        state: state.stationState,
        alarm: state.stationAlarm,
        from: { deck: frame.deck, at: [at.x, at.y] },
      });
      return (
        signs.update(
          frame,
          performance.now() / 1000,
          state.reducedMotion ?? false,
          signsMs,
        ) || changed
      );
    },
    /** After the drones moved: the cameras, and the areas that are watched. */
    watch(
      state: StationSceneState,
      displayed: Displayed,
      drones: readonly DronePose[],
      dt: number,
      far: boolean,
    ) {
      const deck = deckOf(state);
      return cameras.update({
        deck,
        floorM:
          deck === undefined
            ? 0
            : (view.station.decks.get(deck)?.elevationM ?? 0),
        at: { x: displayed.localX, y: displayed.localY },
        rooms: view.rooms.visible,
        drones,
        sections: state.stationWays?.sections,
        watch: state.watch,
        lines:
          deck === undefined
            ? undefined
            : covered?.get(stationDeckId(input.id, deck)),
        passages: () =>
          live
            ? ways.passages()
            : {
                doors: doorsNearPeople(
                  view.station,
                  people(state, displayed, deck!),
                ),
              },
        person(id) {
          if (id === state.selfCharacterId)
            return { x: displayed.localX, y: displayed.localY };
          const mate = state.crewmates?.find((c) => c.id === id);
          return mate && { x: mate.localX, y: mate.localY };
        },
        reducedMotion: state.reducedMotion,
        nowMs: live ? ways.nowMs() : (options.localMs ?? Date.now)(),
        dt,
        far,
      });
    },
    noticed: () => cameras.noticed(),
    screens,
    /** An inspected page still warns when its wall is cut low. */
    screenWarning(id: string) {
      const place = stationPageScreens(view.station).find((p) => p.id === id);
      return place && signs?.panels().warning(place);
    },
    /** Last of all, with the camera where it stays: the pictures on screens. */
    drawScreens(state: StationSceneState, camera: ArcRotateCamera, dt: number) {
      const deck = state.overview ? undefined : deckOf(state);
      let drawn = false;
      if (pages) {
        visiblePageScreens.length = 0;
        if (deck !== undefined) {
          const visible = view.rooms.visible;
          const fixed = pageScreensByDeck.get(deck);
          if (fixed) {
            for (let i = 0; i < fixed.length; i++) {
              const place = fixed[i]!;
              if (visible.has(place.room)) visiblePageScreens.push(place);
            }
          }
          const machines = state.pageScreens?.machines;
          if (machines) {
            for (let i = 0; i < machines.length; i++) {
              const place = machines[i]!;
              if (place.deck === deck && visible.has(place.room))
                visiblePageScreens.push(place);
            }
          }
        }
        const panels = signs?.panels();
        const usedId = state.pageScreens?.used;
        drawn = pages.frame({
          list: visiblePageScreens,
          screen: (place) =>
            pageScreen(
              place,
              stationOwner,
              state.pageScreens,
              panels?.warning(place),
              panels?.why(place.room) ??
                (view.station.rooms.get(place.room)?.access === "staff"
                  ? "staff"
                  : undefined),
            ),
          used: usedId,
          camera,
          nowMs: performance.now(),
          inView: ({ id, room, mount, facingDeg }) =>
            (mount !== "wall" && mount !== "panel") ||
            id === usedId ||
            !screens.onLowWall({ room, facingDeg }),
        });
      }
      const pictures = screens.frame({
        deck,
        camera,
        feeds: state.stationScreens?.feeds,
        inUse: state.pageScreens?.used,
        broken: state.pageScreens?.broken,
        people: state.screenPeople,
        nowMs: live ? ways.nowMs() : (options.localMs ?? Date.now)(),
        dt: Number.isFinite(dt) ? Math.min(dt, 0.1) : 0,
        reducedMotion: state.reducedMotion,
        reducedFlash: state.reducedFlash,
      });
      return pictures || drawn;
    },
    pages,
    dispose() {
      scene.onBeforeRenderObservable.remove(stationSunShadowGuard);
      if (shadowSkipped) {
        setSunShadowPaused(scene.getLightByName("construction-star"), false);
      }
      cancelLayout?.();
      forgetPassage();
      pages?.dispose();
      screens.dispose();
      cameras.dispose();
      armoury.dispose();
      lockers?.dispose();
      signs?.dispose();
      shops.dispose();
      ways.dispose();
      view.dispose();
      machines?.dispose();
      smallLife?.dispose();
      cranes?.dispose();
      plant?.dispose();
    },
  };
}
export type StationVessel = ReturnType<typeof createStationVessel>;
