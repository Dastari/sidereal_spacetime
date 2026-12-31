import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import { setMeshRole } from "./mesh-roles";
import { stationWallIsLow } from "./station/layout";
import {
  stationDoorGlazed,
  type StationPoint,
  type StationSide,
} from "@sidereal/content/station-plan";
import { gantryTread } from "@sidereal/sim/gantry";
import type { StationGateState } from "@sidereal/sim/station-checkpoint";
import { stationDoorFraction } from "@sidereal/sim/station-door";
import { stationLiftDoor, stationLiftHeight } from "@sidereal/sim/station-lift";
import { stationToWing, wingToStation } from "@sidereal/sim/station-structure";
import {
  liftOf,
  stationStairTread,
  type StationDoorway,
  type StationGate,
  type StationLive,
  type StationShaft,
  type StationStair,
  type StationWays,
} from "@sidereal/sim/station-ways";
import {
  airlockSides,
  doorLeaves,
  doorPortal,
  faces,
  liftCabin,
  liftLanding,
  liftLandingDoors,
  pitWalls,
  scannerGate,
  sidesOf,
  stairSteps,
  stairWell,
  type DoorLamp,
  type StationPits,
  type TowardsCamera,
  type WayBox,
  type WayTone,
} from "./station-ways-pieces";

/** The highest deck to draw for eyes at this height above the dock deck. A deck
 * appears when the head of a climber comes through its floor and goes when it
 * drops below, a little later, so standing on one step never makes it blink. */
export function stationShownDeck(
  ways: Pick<StationWays, "plan" | "zeroDeck">,
  heightM: number,
  shown?: number,
): number {
  const decks = heightM / ways.plan.deckPitchM + ways.zeroDeck;
  const above = (metres: number) =>
    Math.floor(decks + metres / ways.plan.deckPitchM + 1e-6);
  const up = above(1.3),
    down = above(1.6);
  return shown !== undefined && shown >= up && shown <= down ? shown : up;
}

const grounds = new WeakMap<
  StationWays,
  Map<string, (x: number, z: number) => number>
>();
/** The step under a point of a stair, for feet: metres above the dock deck, asked in
 * the frame of the station's node (x, and z = minus the plan's y). The same function
 * comes back each time. Undefined when the link is no stair. */
export function stationStairGround(ways: StationWays, linkId: string) {
  const stair = ways.stairs.get(linkId);
  if (!stair) return undefined;
  let known = grounds.get(ways);
  if (!known) grounds.set(ways, (known = new Map()));
  let ground = known.get(linkId);
  if (!ground) {
    const wing = ways.plan.wings.find((w) => w.id === stair.link.wing)!,
      foot = (stair.lower - ways.zeroDeck) * ways.plan.deckPitchM;
    ground = (x, z) => {
      const at = stationToWing(wing, [x, -z]);
      return foot + stationStairTread(stair, at[0], at[1]).heightM;
    };
    known.set(linkId, ground);
  }
  return ground;
}

/** How far from its ends a stair already counts for feet: a long running step. */
const STAIR_NEAR_M = 1.5;
/** Milliseconds of one picture for a new look of what stands still. */
const STEP_MS = 0.35;
const camMask = (camera: TowardsCamera) =>
  (faces([1, 0], camera) ? 1 : 0) |
  (faces([-1, 0], camera) ? 2 : 0) |
  (faces([0, 1], camera) ? 4 : 0) |
  (faces([0, -1], camera) ? 8 : 0);
/** `stationStairGround` of the stair that somebody at this point (station frame,
 * metres above the dock deck) stands on or is about to step on, in line with it.
 * Beside a stair, or on the other deck at its end, the floor is level. */
export function stationGroundNear(
  ways: StationWays,
  x: number,
  y: number,
  z: number,
) {
  for (const [id, stair] of ways.stairs) {
    const [x0, y0, x1, y1] = stair.link.rect,
      wing = ways.plan.wings.find((w) => w.id === stair.link.wing)!,
      [px, py] = stationToWing(wing, [x, y]),
      along = stair.link.up === "n" || stair.link.up === "s",
      nearX = along ? 0 : STAIR_NEAR_M,
      nearY = along ? STAIR_NEAR_M : 0;
    if (
      px < x0 - nearX ||
      px > x1 + nearX ||
      py < y0 - nearY ||
      py > y1 + nearY
    )
      continue;
    const ground = stationStairGround(ways, id)!;
    // The body is on the slope, up to one step above the tread.
    if (Math.abs(ground(x, -y) - z) < 0.4) return ground;
  }
  return gantryGroundNear(ways, x, y, z);
}
/** The same for the stairs of gantries. */
function gantryGroundNear(ways: StationWays, x: number, y: number, z: number) {
  for (const { gantry } of ways.gantries.values()) {
    const wing = ways.plan.wings.find((w) => w.id === gantry.wing)!,
      [px, py] = stationToWing(wing, [x, y]);
    for (const [i, { kind, rect, up }] of gantry.stairs.entries()) {
      if (kind === "ladder") continue;
      const [x0, y0, x1, y1] = rect,
        along = up === "n" || up === "s",
        nearX = along ? 0 : STAIR_NEAR_M,
        nearY = along ? STAIR_NEAR_M : 0;
      if (
        px < x0 - nearX ||
        px > x1 + nearX ||
        py < y0 - nearY ||
        py > y1 + nearY
      )
        continue;
      let known = grounds.get(ways);
      if (!known) grounds.set(ways, (known = new Map()));
      const key = `${gantry.id}:${i}`;
      let ground = known.get(key);
      if (!ground) {
        const floor = (gantry.deck - ways.zeroDeck) * ways.plan.deckPitchM;
        ground = (sx, sz) =>
          floor + gantryTread(gantry, i, ...stationToWing(wing, [sx, -sz]));
        known.set(key, ground);
      }
      if (Math.abs(ground(x, -y) - z) < 0.4) return ground;
    }
  }
  return undefined;
}

export interface StationWaysFocus {
  /** Who the camera follows. */
  wing: string;
  x: number;
  y: number;
  /** Metres above the floor of the dock deck. */
  height: number;
  /** From the player to the camera, in the station frame. Sides and portals in its
   * way stay low. */
  camera?: readonly [number, number];
  /** Rooms that may be seen now. Without it every room is. */
  rooms?: ReadonlySet<string>;
}

type Layer = "solid" | "glass" | "glow";
const TONES: Record<WayTone, { layer: Layer; color: string }> = {
  frame: { layer: "solid", color: "#3b4654" },
  panel: { layer: "solid", color: "#76828f" },
  tread: { layer: "solid", color: "#5a6673" },
  rail: { layer: "solid", color: "#a9b3bd" },
  stripe: { layer: "solid", color: "#e0a02c" },
  glass: { layer: "glass", color: "#8fc4d8" },
  lamp: { layer: "glow", color: "#ffb45a" },
  go: { layer: "glow", color: "#4fe08a" },
  stop: { layer: "glow", color: "#ff4a3d" },
  scan: { layer: "glow", color: "#66d9ff" },
};
const LAYERS: Layer[] = ["solid", "glass", "glow"];
/** Lit by the deck's own light, not by the sun (cabin-lighting). */
const COVERED = 0x10000000;

/** All boxes of one deck, or of the cabins, in three draws. */
class Boxes {
  private meshes = new Map<Layer, { mesh: Mesh; room: number }>();
  readonly node: TransformNode;
  constructor(
    name: string,
    private scene: Scene,
    parent: TransformNode,
    private materials: Record<Layer, Material>,
  ) {
    this.node = new TransformNode(name, scene);
    this.node.parent = parent;
  }
  set(boxes: readonly WayBox[]) {
    for (const layer of LAYERS) {
      const mine = boxes.filter(
        (b) => TONES[b.tone].layer === layer && Math.min(...b.size) > 1e-4,
      );
      let entry = this.meshes.get(layer);
      if (!mine.length) {
        entry?.mesh.setEnabled(false);
        continue;
      }
      if (!entry) {
        const mesh = CreateBox(`${this.node.name} ${layer}`, {}, this.scene);
        mesh.parent = this.node;
        mesh.material = this.materials[layer];
        mesh.isPickable = false;
        mesh.receiveShadows = layer === "solid";
        mesh.layerMask |= COVERED;
        setMeshRole(mesh, layer === "solid" ? "wall" : "effect");
        this.meshes.set(layer, (entry = { mesh, room: 0 }));
      }
      const { mesh } = entry;
      // Buffers grow in steps: a moving leaf must not make a new one each frame.
      if (mine.length > entry.room)
        entry.room = Math.ceil(mine.length / 32) * 32;
      const matrices = new Float32Array(entry.room * 16),
        colors = new Float32Array(entry.room * 4);
      mine.forEach((box, i) => {
        poseOf(box).copyToArray(matrices, i * 16);
        colors.set(colorOf(box.tone), i * 4);
      });
      mesh.thinInstanceSetBuffer("matrix", matrices, 16, false);
      mesh.thinInstanceSetBuffer("color", colors, 4, false);
      mesh.thinInstanceCount = mine.length;
      mesh.thinInstanceRefreshBoundingInfo(true);
      mesh.setEnabled(true);
    }
  }
}
const colors = new Map<WayTone, [number, number, number, number]>();
function colorOf(tone: WayTone) {
  let color = colors.get(tone);
  if (!color) {
    const c = Color3.FromHexString(TONES[tone].color).toLinearSpace();
    colors.set(tone, (color = [c.r, c.g, c.b, 1]));
  }
  return color;
}
/** What a painter is told of one deck. Only what may be seen is in it. */
export interface StationDeckLook {
  doors: { way: StationDoorway; lamp: DoorLamp; low: boolean }[];
  /** `cut`: the sides whose place is cut low where a wall of a room stands. */
  landings: {
    shaft: StationShaft;
    called: boolean;
    cut: readonly StationSide[];
  }[];
  flights: StationStair[];
  wells: StationStair[];
  pits: StationPits;
  gates: { gate: StationGate; state: StationGateState | undefined }[];
  camera: TowardsCamera;
  /** Rooms in view; without it all are. */
  rooms?: ReadonlySet<string>;
}
export interface StationDeckMotion {
  /** How far each is open, 0 to 1. */
  doors: { way: StationDoorway; open: number; low: boolean }[];
  landings: { shaft: StationShaft; open: number }[];
  camera: TowardsCamera;
}
export interface StationCabinLook {
  shaft: StationShaft;
  /** The deck it stands at or goes to. */
  deck: number;
  moving: boolean;
  /** Metres above the floor of the dock deck. */
  z: number;
}
/** Two ways to draw the same thing: plain boxes, or the pieces of the station kit.
 * Each call says all there is to draw; the frame before is forgotten. */
export interface StationWaysPainters {
  deck(
    node: TransformNode,
    deck: number,
  ): {
    still(look: StationDeckLook): void;
    moving(motion: StationDeckMotion): void;
    /** Goes on with what `still` asked for, at least one step. True when something new shows. */
    step?(until: number): boolean;
    /** True while incremental `still` work is queued or in progress. */
    busy?(): boolean;
    /** Every door, stair and lift that was asked for is there, if not yet as it looks from here. */
    settled?(): boolean;
    dispose?(): void;
    /** Glow cards for the lamps that stand still; `place` puts the deck in the
     * station frame. */
    glow?(place: Matrix): Float32Array[];
  };
  cabins(
    node: TransformNode,
  ): (cabins: readonly StationCabinLook[], camera: TowardsCamera) => void;
  dispose?(): void;
}

/** Wing x, y and up become Babylon x, -z and y. */
function poseOf({ at, size, climb }: WayBox): Matrix {
  const turn = !climb
    ? Quaternion.Identity()
    : climb.axis === "x"
      ? Quaternion.RotationAxis(Vector3.Backward(), climb.angle)
      : Quaternion.RotationAxis(Vector3.Right(), climb.angle);
  return Matrix.Compose(
    new Vector3(size[0], size[2], size[1]),
    turn,
    new Vector3(at[0], at[2], -at[1]),
  );
}
const raised = (boxes: WayBox[], by: number): WayBox[] =>
  boxes.map((b) => ({ ...b, at: [b.at[0], b.at[1], b.at[2] + by] }));

/** Everything as plain boxes of the right size. */
export function stationWayBoxes(
  scene: Scene,
  pitchM: number,
): StationWaysPainters {
  const solid = new PBRMaterial("station ways solid", scene);
  solid.metallic = 0.15;
  solid.roughness = 0.62;
  const glass = new PBRMaterial("station ways glass", scene);
  glass.metallic = 0;
  glass.roughness = 0.12;
  glass.alpha = 0.22;
  const glow = new PBRMaterial("station ways lamps", scene);
  glow.unlit = true;
  const materials = { solid, glass, glow };
  return {
    deck(node, deck) {
      const still = new Boxes("still", scene, node, materials),
        moving = new Boxes("moving", scene, node, materials);
      return {
        still: ({ doors, landings, flights, wells, pits, gates, camera }) =>
          still.set([
            ...doors.flatMap(({ way, lamp, low }) => [
              ...doorPortal(way, lamp, low),
              ...(way.id === way.door.id ? airlockSides(way) : []),
            ]),
            ...landings.flatMap(({ shaft, called }) =>
              liftLanding(shaft, deck, pitchM, called),
            ),
            ...flights.flatMap(stairSteps),
            ...wells.flatMap(stairWell),
            ...pits.stairs.flatMap((stair) => [
              ...stairSteps(stair),
              ...pitWalls(stair.link, pitchM, camera, stair),
            ]),
            ...pits.shafts.flatMap(({ link }) =>
              pitWalls(link, pitchM, camera),
            ),
            ...gates.flatMap(({ gate, state }) => scannerGate(gate, state)),
          ]),
        moving: ({ doors, landings }) =>
          moving.set([
            ...doors.flatMap(({ way, open, low }) =>
              doorLeaves(way, open, stationDoorGlazed(way.door), low),
            ),
            ...landings.flatMap(({ shaft, open }) =>
              liftLandingDoors(shaft, deck, open),
            ),
          ]),
      };
    },
    cabins(node) {
      const boxes = new Boxes("station cabins", scene, node, materials);
      return (cabins, camera) =>
        boxes.set(
          cabins.flatMap(({ shaft, deck, moving, z }) =>
            raised(liftCabin(shaft, deck, moving, camera), z),
          ),
        );
    },
    dispose() {
      for (const material of Object.values(materials)) material.dispose();
    },
  };
}

/** Draws the doors, stairs, lifts and scanner gates of one wing. Give it the live
 * rows and the server time of this frame; it writes to the GPU only when
 * something it shows has changed or moves, and then answers true. Its node is in the station frame. */
export function createStationWaysView(
  scene: Scene,
  ways: StationWays,
  wingId: string,
  parent: TransformNode,
  /** Draws with the station kit instead of plain boxes. */
  kit?: StationWaysPainters,
) {
  const { plan } = ways,
    wing = plan.wings.find((w) => w.id === wingId)!;
  const root = new TransformNode(`station ways ${wingId}`, scene);
  root.parent = parent;
  root.position.set(wing.origin[0], 0, -wing.origin[1]);
  root.rotation.y = (wing.angleDeg * Math.PI) / 180;

  const paint = kit ?? stationWayBoxes(scene, plan.deckPitchM),
    roomsById = new Map(plan.rooms.map((room) => [room.id, room])),
    fixturesById = new Map(plan.fixtures.map((f) => [f.id, f])),
    wingsById = new Map(plan.wings.map((w) => [w.id, w]));

  const doorways = [...ways.doorways.values()].filter(
      (w) => w.door.wing === wingId,
    ),
    stairs = [...ways.stairs.values()].filter((s) => s.link.wing === wingId),
    shafts = [...ways.shafts.values()].filter((s) => s.link.wing === wingId),
    gates = [...ways.gates.values()].filter((g) => g.wing === wingId);
  const stopOf = (
    link: { stops: { deck: number; room: string }[] },
    deck: number,
  ) => link.stops.find((s) => s.deck === deck)?.room;
  const rootLocal = Matrix.RotationY(root.rotation.y).multiply(
    Matrix.Translation(root.position.x, 0, root.position.z),
  );
  const shaftMeta = shafts.map((shaft) => ({
    shaft,
    stopRooms: shaft.link.stops.map((s) => s.room),
    roomByDeck: new Map(shaft.link.stops.map((s) => [s.deck, s.room])),
  }));
  const decks = wing.decks.map((deck) => {
    const node = new TransformNode(`station ways deck ${deck}`, scene);
    node.parent = root;
    node.position.y = (deck - ways.zeroDeck) * plan.deckPitchM;
    const place = Matrix.Translation(0, node.position.y, 0).multiply(rootLocal);
    return {
      deck,
      node,
      place,
      doorways: doorways.filter((w) => w.door.deck === deck),
      landings: shafts
        .filter((s) => s.doors.has(deck))
        .map((shaft) => {
          const room = stopOf(shaft.link, deck),
            rect = room ? roomsById.get(room)?.rect : undefined,
            door = shaft.doors.get(deck),
            doorNormal =
              door &&
              sidesOf(shaft.link.rect).find(
                ([side]) => side === door.side,
              )?.[5];
          const wallSides = rect
            ? sidesOf(shaft.link.rect)
                .filter(
                  ([, axis, line]) =>
                    rect[1 - axis] === line || rect[3 - axis] === line,
                )
                .map(([side, axis, line, from, , normal]) => ({
                  side,
                  at: (axis === 0
                    ? [from, line]
                    : [line, from]) as StationPoint,
                  normal,
                }))
            : [];
          return {
            shaft,
            room,
            wallSides,
            goodsLift: shaft.link.kind === "goods-lift",
            doorNormal,
          };
        }),
      flights: stairs
        .filter((s) => s.lower === deck)
        .map((stair) => ({ stair, room: stopOf(stair.link, deck) })),
      wells: stairs
        .filter((s) => s.upper === deck)
        .map((stair) => ({ stair, room: stopOf(stair.link, deck) })),
      stairPits: stairs
        .filter((s) => s.lower === deck)
        .map((stair) => ({
          stair,
          lowerRoom: stopOf(stair.link, deck),
          upperRoom: stopOf(stair.link, deck + 1),
        })),
      shaftPits: shafts
        .filter((s) => s.spec.decks.includes(deck))
        .map((shaft) => ({
          shaft,
          room: stopOf(shaft.link, deck),
          aboveRoom: stopOf(shaft.link, deck + 1),
        })),
      gates: gates
        .filter((g) => g.deck === deck)
        .map((gate) => ({ gate, room: fixturesById.get(gate.id)?.room })),
      ...paint.deck(node, deck),
      stillKey: "",
      movingKey: "",
      cards: [] as Float32Array[],
    };
  });
  const cabins = paint.cabins(root),
    /** How the leaves of every door were drawn last. */
    leaves = new Map<string, { open: number; low: boolean }>();
  let glows: readonly Float32Array[] = [],
    camera: TowardsCamera = [0, -1],
    cabinsKey = "",
    shown: number | undefined,
    steadyLive: StationLive | undefined,
    steadyLiveRevision: number | undefined,
    steadyRooms: ReadonlySet<string> | undefined,
    steadyShown: number | undefined,
    steadyHeight = NaN,
    steadyFrom = "",
    steadyPx = NaN,
    steadyPy = NaN,
    steadyEx = NaN,
    steadyEy = NaN,
    steadyActiveMotion = true;

  const lampOf = (way: StationDoorway, live: StationLive): DoorLamp => {
    const state = live.door(way.id);
    if (state?.refused) return "refused";
    if (state?.open) return "open";
    return state?.locked ? "locked" : "ready";
  };
  /** Player and camera in this wing's own frame. */
  let player: StationPoint = [0, 0],
    exact: StationPoint = [0, -1];
  /** Does this doorway stand between the camera and the player? Its wall answers
   * the same, or a portal would stand in a wall that is cut. */
  const inFront = (way: StationDoorway) =>
    stationWallIsLow(
      { at: way.a, normal: way.axis === 0 ? [0, 1] : [1, 0] },
      player,
      exact,
    );
  const EMPTY_SIDES: readonly StationSide[] = [];

  return {
    root,
    /** The deck on top now, for the floors, walls and people of the other lanes. */
    get shownDeck() {
      return shown;
    },
    /** Glow cards of the lamps in view; the same array while nothing changes. */
    glows: () => glows,
    /** How far a door is open in the picture, 0 to 1, and whether it is cut low for the camera. */
    leaf: (id: string) => leaves.get(id),
    settled: () =>
      decks.every(
        (level) => !level.node.isEnabled(false) || (level.settled?.() ?? true),
      ),
    update(
      live: StationLive,
      now: bigint,
      focus: StationWaysFocus,
      /** For what a new look has to build, of all decks together. */
      ms = STEP_MS,
    ) {
      const until = performance.now() + ms;
      shown = stationShownDeck(ways, focus.height, shown);
      // Sixteen directions are enough, and a slow turn rebuilds only between them.
      const [cx, cy] = focus.camera ?? [0, -1],
        turn = (wing.angleDeg * Math.PI) / 180,
        direction = Math.atan2(cy, cx) - turn;
      exact = [Math.cos(direction), Math.sin(direction)];
      const other = wingsById.get(focus.wing) ?? wing;
      player = stationToWing(wing, wingToStation(other, [focus.x, focus.y]));
      let changed = false,
        relit = false;
      const way = (Math.round((direction * 8) / Math.PI) * Math.PI) / 8;
      camera = [Math.cos(way), Math.sin(way)];
      const from = way.toFixed(2);
      const mask = camMask(camera);
      const roomsSet = focus.rooms;
      const sameRooms =
        roomsSet === steadyRooms ||
        (!!roomsSet &&
          !!steadyRooms &&
          roomsSet.size === steadyRooms.size &&
          (() => {
            for (const id of roomsSet) if (!steadyRooms!.has(id)) return false;
            return true;
          })());
      const liveRevision = live.revision;
      if (
        !steadyActiveMotion &&
        liveRevision !== undefined &&
        live === steadyLive &&
        liveRevision === steadyLiveRevision &&
        sameRooms &&
        shown === steadyShown &&
        focus.height === steadyHeight &&
        from === steadyFrom &&
        player[0] === steadyPx &&
        player[1] === steadyPy &&
        exact[0] === steadyEx &&
        exact[1] === steadyEy
      )
        return false;
      let activeMotion = false,
        stepped = false;
      const finiteBudget = Number.isFinite(ms);
      const hasRoom = (room: string | undefined) =>
        !roomsSet || (room !== undefined && roomsSet.has(room));
      const seenTwo = (a: string | undefined, b: string | undefined) =>
        !roomsSet ||
        (a !== undefined && roomsSet.has(a)) ||
        (b !== undefined && roomsSet.has(b));
      // Process the active top deck first so lower pit decks cannot starve the
      // stairs, lifts and airlocks on the deck the player is currently walking on.
      for (let di = decks.length - 1; di >= 0; di--) {
        const level = decks[di]!;
        const { deck } = level;
        if (level.node.isEnabled(false) !== deck <= shown) {
          level.node.setEnabled(deck <= shown);
          changed = relit = true;
        }
        if (deck > shown) continue;
        const doors: StationDoorway[] = [];
        const doorLow: boolean[] = [];
        for (const w of level.doorways) {
          if (seenTwo(w.door.a, w.door.b)) {
            doors.push(w);
            doorLow.push(inFront(w));
          }
        }
        const landings: typeof level.landings = [];
        const landingCuts: (readonly StationSide[])[] = [];
        for (const entry of level.landings) {
          if (!hasRoom(entry.room)) continue;
          landings.push(entry);
          let cut: StationSide[] | undefined;
          for (const ws of entry.wallSides) {
            if (stationWallIsLow(ws, player, exact)) {
              if (!cut) cut = [];
              cut.push(ws.side);
            }
          }
          landingCuts.push(cut ?? EMPTY_SIDES);
        }
        const flights: StationStair[] = [];
        for (const f of level.flights)
          if (hasRoom(f.room)) flights.push(f.stair);
        const wells: StationStair[] = [];
        for (const w of level.wells) if (hasRoom(w.room)) wells.push(w.stair);
        const pitStairs: StationStair[] = [];
        const pitShafts: StationShaft[] = [];
        if (deck < shown) {
          for (const p of level.stairPits)
            if (!hasRoom(p.lowerRoom) && hasRoom(p.upperRoom))
              pitStairs.push(p.stair);
          for (const p of level.shaftPits)
            if (!hasRoom(p.room) && hasRoom(p.aboveRoom))
              pitShafts.push(p.shaft);
        }
        const pits: StationPits = { stairs: pitStairs, shafts: pitShafts };
        const scanners: StationGate[] = [];
        for (const g of level.gates) if (hasRoom(g.room)) scanners.push(g.gate);

        const lit = (id: string) => {
          const lift = live.lift(id);
          return !!lift && (lift.calls & (1 << deck)) !== 0;
        };
        const stillParts: string[] = [String(mask)];
        for (let i = 0; i < doors.length; i++) {
          const w = doors[i]!;
          stillParts.push(
            `${w.id}${lampOf(w, live)}${doorLow[i]}${hasRoom(w.door.a)}${hasRoom(w.door.b)}`,
          );
        }
        for (let i = 0; i < landings.length; i++) {
          const s = landings[i]!.shaft;
          stillParts.push(
            `${s.link.id}${lit(s.link.id)}${landingCuts[i]!.join("")}`,
          );
        }
        for (const s of flights) stillParts.push(s.link.id);
        stillParts.push("^");
        for (const s of wells) stillParts.push(s.link.id);
        stillParts.push("v");
        for (const s of pitStairs) stillParts.push(s.link.id);
        for (const s of pitShafts) stillParts.push(s.link.id);
        for (const g of scanners) {
          const state = live.gate(g.id);
          stillParts.push(`${g.id}${state?.shows}${state?.closed}`);
        }
        const stillKey = stillParts.join();
        let stale = false;
        if (stillKey !== level.stillKey) {
          level.stillKey = stillKey;
          changed = true;
          level.still({
            doors: doors.map((way, i) => ({
              way,
              lamp: lampOf(way, live),
              low: doorLow[i]!,
            })),
            landings: landings.map(({ shaft }, i) => ({
              shaft,
              called: lit(shaft.link.id),
              cut: landingCuts[i]!,
            })),
            flights,
            wells,
            pits,
            gates: scanners.map((gate) => ({
              gate,
              state: live.gate(gate.id),
            })),
            camera,
            rooms: roomsSet,
          });
          stale = true;
        }
        if (
          level.step &&
          (!finiteBudget || !stepped || performance.now() < until)
        ) {
          const wasBusy = level.busy?.() ?? false;
          if (
            level.step(
              (level.settled?.() ?? true)
                ? until
                : Math.max(until, performance.now() + 3),
            )
          )
            changed = stale = true;
          if (wasBusy) stepped = true;
        }
        if (!(level.settled?.() ?? true) || level.busy?.()) activeMotion = true;
        if (stale) {
          level.cards = level.glow?.(level.place) ?? [];
          relit = true;
        }
        const open = new Array<number>(doors.length);
        for (let i = 0; i < doors.length; i++) {
          const w = doors[i]!;
          const d = live.door(w.id);
          const frac = stationDoorFraction(d, w.timing, now);
          if (d && (d.open ? frac < 1 : frac > 0)) activeMotion = true;
          open[i] = frac;
        }
        const landed = new Array<number>(landings.length);
        let goodsCamBits = 0;
        for (let i = 0; i < landings.length; i++) {
          const entry = landings[i]!;
          const l = liftOf(entry.shaft, live);
          const frac = stationLiftDoor(entry.shaft.spec, l, deck, now);
          if (
            l.phase === "opening" ||
            l.phase === "closing" ||
            l.phase === "moving"
          )
            activeMotion = true;
          landed[i] = frac;
          if (
            entry.goodsLift &&
            entry.doorNormal &&
            faces(entry.doorNormal, camera)
          )
            goodsCamBits |= 1 << (i & 31);
        }
        const movingParts: string[] = [String(goodsCamBits)];
        for (let i = 0; i < doors.length; i++)
          movingParts.push(`${doors[i]!.id}${open[i]}${doorLow[i]}`);
        for (let i = 0; i < landings.length; i++)
          movingParts.push(`${landings[i]!.shaft.link.id}${landed[i]}`);
        const movingKey = movingParts.join();
        if (movingKey !== level.movingKey) {
          level.movingKey = movingKey;
          changed = true;
          for (let i = 0; i < doors.length; i++)
            leaves.set(doors[i]!.id, { open: open[i]!, low: doorLow[i]! });
          level.moving({
            doors: doors.map((way, i) => ({
              way,
              open: open[i]!,
              low: doorLow[i]!,
            })),
            landings: landings.map(({ shaft }, i) => ({
              shaft,
              open: landed[i]!,
            })),
            camera,
          });
        }
      }
      if (relit)
        glows = decks.flatMap(({ node, cards }) =>
          node.isEnabled(false) ? cards : [],
        );
      const rides = ({ rect: [x0, y0, x1, y1] }: StationShaft["link"]) =>
        player[0] >= x0 &&
        player[0] <= x1 &&
        player[1] >= y0 &&
        player[1] <= y1;
      // The cabin the person rides in always passes, by the same rule as the decks.
      const drawn: {
        s: StationShaft;
        lift: ReturnType<typeof liftOf>;
        z: number;
      }[] = [];
      for (const meta of shaftMeta) {
        const s = meta.shaft;
        const lift = liftOf(s, live);
        if (
          lift.phase === "moving" ||
          lift.phase === "opening" ||
          lift.phase === "closing"
        )
          activeMotion = true;
        const z = stationLiftHeight(s.spec, lift, now);
        const visible =
          (stationShownDeck(ways, z) <= shown! &&
            (lift.phase === "moving"
              ? !roomsSet || meta.stopRooms.some((r) => roomsSet.has(r))
              : hasRoom(meta.roomByDeck.get(lift.to)) ||
                (lift.to < shown! &&
                  !hasRoom(meta.roomByDeck.get(lift.to)) &&
                  hasRoom(meta.roomByDeck.get(lift.to + 1))))) ||
          (rides(s.link) && Math.abs(z - focus.height) < 0.5);
        if (visible) drawn.push({ s, lift, z });
      }
      const key = drawn
        .map(({ s, z, lift }) => `${s.link.id}${z}${lift.phase === "moving"}`)
        .concat(String(mask))
        .join();
      if (key !== cabinsKey) {
        cabinsKey = key;
        changed = true;
        cabins(
          drawn.map(({ s, z, lift }) => ({
            shaft: s,
            deck: lift.to,
            moving: lift.phase === "moving",
            z,
          })),
          camera,
        );
      }
      steadyLive = live;
      steadyLiveRevision = liveRevision;
      steadyRooms = roomsSet ? new Set(roomsSet) : undefined;
      steadyShown = shown;
      steadyHeight = focus.height;
      steadyFrom = from;
      steadyPx = player[0];
      steadyPy = player[1];
      steadyEx = exact[0];
      steadyEy = exact[1];
      steadyActiveMotion = activeMotion;
      return changed;
    },
    dispose() {
      for (const level of decks) level.dispose?.();
      root.dispose();
      if (!kit) paint.dispose?.();
    },
  };
}
export type StationWaysView = ReturnType<typeof createStationWaysView>;
