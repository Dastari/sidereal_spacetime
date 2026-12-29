import type { SignKit } from "./print";
import { placeTheme } from "@sidereal/content/world-screens";
import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { StationFurnish } from "@sidereal/content/station-furnish";
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import {
  stationBerthBoards,
  type BerthNow,
} from "@sidereal/content/station-berth-board";
import type { SupplyNow } from "@sidereal/content/station-supply-board";
import { roomIcon } from "@sidereal/content/station-sign-icons";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import {
  doorSignReader,
  stationEscapes,
  stationWays,
  type StationDoorSign,
  type StationFacing,
  type StationGuide,
} from "@sidereal/content/station-wayfinding";
import {
  FACING_DIR,
  stationFloor,
  stationPanelLayout,
} from "@sidereal/sim/station-floor-signs";
import { ARMOURY_ROOM, uniquesRacks } from "@sidereal/sim/station-armoury";
import { stationFurnishTags } from "@sidereal/sim/station-furnish-signs";
import {
  stationFixtureSize,
  wingToStation,
} from "@sidereal/sim/station-structure";
import {
  stationRoofPrints,
  wallPrintsOf,
} from "@sidereal/sim/station-wall-signs";
import { setMeshRole } from "../mesh-roles";
import { alwaysOpens } from "../see-player";
import type { StationRoomLight } from "../station-power-lights";
import type { StationLighting } from "../station/materials";
import { stationHasBand } from "../station-kit/paints";
import { createSignAtlas, createWearTexture } from "./atlas";
import { furnishTag } from "./furniture";
import { floorBand, floorPrint, floorRuns, ribbon } from "./floor";
import {
  enqueueWebGPUPipelinePrewarm,
  prepareDrawsAhead,
} from "../webgpu-pipeline-prewarm";
import {
  createNeonGlow,
  createNeonMaterials,
  createNeonRoom,
  type NeonSign,
} from "./neon";
import {
  PLACE_LOOKS,
  STATION_AT_REST,
  worstPlace,
  type PlaceState,
  type StationNow,
} from "@sidereal/content/station-panels";
import { padAbove } from "@sidereal/sim/station-pad";
import { DISPLAY_ATTRIBUTE, SignDisplay } from "./display";
import { createGuideLine, LINE_ROUND_S } from "./guide";
import { panelsNow } from "./now";
import {
  NEON_BOARD,
  NEON_CODE_M,
  NEON_MOST_M,
  neonSize as sizeOfNeon,
  STATION_CUT_WALL_M,
  stationNeons,
  WALL_FACE_M,
} from "@sidereal/sim/station-sign-shadow";
import {
  berthBoard,
  supplyBoard,
  boardFacings,
  doorSign,
  drillPanel,
  gateSign,
  neonBoardPlace,
  noNeon,
  overheadSign,
} from "./overhead";
import { frontOnly, SignQuads } from "./quads";
import { routeMap } from "./route-map";
import { uniquesSign } from "./uniques";
import {
  createWallParts,
  type WallPart,
  type WallRange,
  type WallState,
} from "./wall-parts";
import { roofPrint, wallPrint } from "./walls";

/** Same bit as the station rooms: lit by the light of the deck, not the sun. */
const COVERED = 0x10000000;
const ROOF = "station-roof-signs";
/** Lit signs go down with the lamps of their room. On emergency light they are
 * out but for a warm glimmer, so a name can still be read close by. */
const SIGN_LIGHT: Record<StationLighting, readonly [number, number, number]> = {
  mains: [1, 1, 1],
  low: [0.36, 0.36, 0.36],
  emergency: [0.26, 0.2, 0.15],
};
/** Paint sits this far above the floor plates and grates. */
const PAINT_HEIGHT_M = 0.014;
/** The plate of a landing pad with its marks and rivets, and a little more. */
const PLATE_M = 0.05;

export interface StationSignsOptions {
  signKit?: SignKit;
  /** Station frame of one wing; +Y north is the renderer's -Z. */
  parent?: TransformNode;
  /** Height left of a wall that is cut away in front of the camera. */
  cutWallHeight?: number;
  /** From the middle of a wall to the face of its upper panels. */
  wallFace?: number;
  /** From a room's floor to the top of its roof plates, for each storey. */
  roofHeight?: number;
  /** Whose station it is. */
  factionId?: string;
  /** Loose furniture; the words on the floor keep off it. */
  furnish?: StationFurnish;
  /** The furniture is drawn as well: it gets its numbers. */
  furnished?: boolean;
  /** Rooms of shops that are shut. */
  shutShops?: ReadonlySet<string>;
}
/** Rooms that are a shop, and those of them that the plan itself keeps shut. */
const shopRooms = (plan: StationPlan, shut = false) =>
  new Set(
    STATION_SHOPS.flatMap((shop) =>
      shop.planId === plan.id && "room" in shop.place && (!shut || shop.closed)
        ? [shop.place.room]
        : [],
    ),
  );

/** From one room to the next, seconds. */
const TURN_EVERY_S = 0.06,
  /** And when it is over: softly, part by part. */
  CALM_EVERY_S = 0.16;
/** Neon hangs before its board and is seen from above: a little higher. */
const NEON_RAISE_M = 0.13;

/** So near to the place asked for, a door is the one meant: metres. */
const DOOR_NEAR_M = 2.5;
/** The corners of the box round all points from this one on. */
const corners = (points: readonly number[], from: number) => {
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity];
  for (let i = from * 3; i < points.length; i++) {
    low[i % 3] = Math.min(low[i % 3]!, points[i]!);
    high[i % 3] = Math.max(high[i % 3]!, points[i]!);
  }
  return Array.from(
    { length: 8 },
    (_, i) =>
      new Vector3(
        (i & 1 ? high : low)[0],
        (i & 2 ? high : low)[1],
        (i & 4 ? high : low)[2],
      ),
  );
};

/**
 * All signs of a station. Make it once the canvas fonts have loaded.
 *
 * Signs belong to the station, like its walls: none turns with the camera, and
 * nothing is built again when it moves. Only the board of a wall that is cut
 * away gives its place to the small one on top of that wall.
 */
export function createStationSigns(
  scene: Scene,
  plan: StationPlan,
  {
    parent,
    signKit,
    cutWallHeight = STATION_CUT_WALL_M,
    wallFace = WALL_FACE_M,
    roofHeight = plan.deckPitchM + 0.28,
    factionId,
    furnish,
    furnished = false,
    shutShops = shopRooms(plan, true),
  }: StationSignsOptions = {},
) {
  // Signs are made in the frame of their wing, and turned with it.
  const wings = new Map(
    plan.wings.map((wing) => {
      const node = new TransformNode(`station-signs:${wing.id}`, scene),
        turn = (wing.angleDeg * Math.PI) / 180;
      if (parent) node.parent = parent;
      node.position.set(wing.origin[0], 0, -wing.origin[1]);
      node.rotation.y = turn;
      const [c, s] = [Math.cos(turn), Math.sin(turn)];
      /** A direction on the station, as the wing sees it. */
      const within = ([x, y]: StationPoint): StationPoint => [
        x * c + y * s,
        y * c - x * s,
      ];
      return [wing.id, { node, within }];
    }),
  );
  const rooms = new Map(plan.rooms.map((room) => [room.id, room]));
  const wingOf = (room: string) => wings.get(rooms.get(room)!.wing)!,
    nodeOf = (room: string) => wingOf(room).node;
  const { texture, atlas } = createSignAtlas(scene);
  const wear = createWearTexture(scene);
  wear.coordinatesIndex = 1;
  const paint = new StandardMaterial("station-floor-paint", scene);
  paint.diffuseTexture = texture;
  paint.useAlphaFromDiffuseTexture = true;
  paint.opacityTexture = wear;
  paint.specularColor = new Color3(0.06, 0.06, 0.06);
  // Reads in a dark hall too, without looking like a lamp.
  paint.emissiveColor = new Color3(0.42, 0.42, 0.42);
  frontOnly(paint, scene);
  // Pieces lie in one plane and are drawn in order; none writes depth.
  paint.disableDepthWrite = true;
  paint.metadata = { ...paint.metadata, rests: true };

  /** Pages that wipe in and arrows that run: worked out by the shader. */
  const displays: SignDisplay[] = [];
  // Lit panels: solid, so they hide what is behind them.
  const panelIn = (how: StationLighting) => {
    const light = new Color3(...SIGN_LIGHT[how]);
    const panel = new StandardMaterial(`station-sign-panel-${how}`, scene);
    panel.diffuseTexture = texture;
    panel.useAlphaFromDiffuseTexture = true;
    panel.diffuseColor = light;
    panel.specularColor = light.scale(0.04);
    panel.emissiveColor = light.scale(0.8);
    frontOnly(panel, scene);
    panel.forceDepthWrite = true;
    // A room that first dims during a page change shares its current clock.
    const display = new SignDisplay(panel);
    display.seconds = displays[0]?.seconds ?? 0;
    display.still = displays[0]?.still ?? false;
    displays.push(display);
    return panel;
  };
  // Only panels dim. The floor lines lead to the exits, so they stay readable.
  const panels: Partial<Record<StationLighting, StandardMaterial>> = {};
  let light: ReadonlyMap<string, StationRoomLight> = new Map();
  const shownIn = (room: string) => light.get(room)?.shown ?? "mains";
  /** The way out is shown with a battery of the panel's own. */
  const panelsOf = (room: string) => {
    const how = station.now.level === "evacuation" ? "mains" : shownIn(room);
    return (panels[how] ??= panelIn(how));
  };

  // Nobody paints large print in a room that nobody looks after; the lines to the ships are worn, but there.
  const cared = ({ room }: { room: string }) => !rooms.get(room)?.mood;
  const wholeFloor = stationFloor(plan, furnish),
    floor = { ...wholeFloor, prints: wholeFloor.prints.filter(cared) };
  const wallPrints = wallPrintsOf(plan, furnish).filter(cared);
  const tags = furnish && furnished ? stationFurnishTags(plan, furnish) : [];
  const { signs: overhead, doors: allDoors } = stationPanelLayout(plan);
  const boards = plan.fixtures.some((f) => f.kind === "berth-board")
    ? stationBerthBoards(plan, stationWays(plan))
    : [];
  const gates = plan.fixtures.filter((f) => f.kind === "scanner-gate");
  let shutGates: ReadonlySet<string> = new Set();
  let berths: ReadonlyMap<string, BerthNow> = new Map();
  let supplies: readonly SupplyNow[] = [];
  const neonDoors = stationNeons(plan, allDoors);
  /** An open arch has no sign of its own, unless a shop's neon hangs over it. */
  const hangars = new Set(plan.berths.map(({ hangar }) => hangar));
  const doors = allDoors.filter(
    (d) =>
      (d.kind !== "arch" || neonDoors.some(({ door }) => door === d)) &&
      // Where nobody looks after the rooms, people hang up signs of their own. The way out of a hangar
      // is still lit: who has just landed knows nothing of the place.
      (hangars.has(d.from) ||
        !(rooms.get(d.from)?.mood && rooms.get(d.to)?.mood)),
  );
  const districts = new Map(plan.districts.map((d) => [d.id, d]));
  const locked = new Set<StationDoorSign>();
  const shopIn = shopRooms(plan);
  /** Why a shop does not trade. With little power there is light, but no shop. */
  const noTrade = (room: string): PlaceState | undefined =>
    !shopIn.has(room)
      ? undefined
      : (light.get(room)?.level ?? "mains") !== "mains"
        ? "no-power"
        : shutShops.has(room) || station.now.level === "evacuation"
          ? "closed"
          : undefined;
  /** Shut on one side at least: what the ways of the panels go round. */
  const shutDoors = () => new Set([...locked].map(({ door }) => door));
  let station = panelsNow(plan, STATION_AT_REST, new Set());
  /** Sides of an air lock that wait until the other one is shut. */
  let waiting: ReadonlySet<StationDoorSign> = new Set();
  /** The one worst thing that is true behind a door. */
  const doorState = (sign: StationDoorSign): PlaceState => {
    const { access, from, to } = sign,
      states: PlaceState[] = [];
    const area = rooms.get(to)?.area;
    if (area === "restricted") states.push("restricted");
    else if (area === "private") states.push("private");
    else if (!area && access === "staff") states.push("staff");
    if (locked.has(sign)) states.push("locked");
    if (waiting.has(sign)) states.push("cycling");
    for (const why of [noTrade(to), station.why(to)]) if (why) states.push(why);
    if (!states.length && noTrade(from) && !shopIn.has(to)) return "way-out";
    return worstPlace(states);
  };
  /** What each door says now, to see which signs must be made again. */
  const doorStates = new Map(doors.map((sign) => [sign, doorState(sign)]));
  function restate() {
    // The wave turns each room once. A shop closing as the evacuation begins
    // must not rebuild its sign ahead of that wave.
    if (station.now.level === "evacuation") return;
    for (const sign of doors) {
      const state = doorState(sign);
      if (doorStates.get(sign) === state) continue;
      doorStates.set(sign, state);
      doorCameOn.set(sign, seconds);
      repaint(sign.from);
    }
    for (const { door } of neonPlaces) {
      const dead = noEntry(door);
      if (dead === dark.has(door)) continue;
      if (dead) dark.add(door);
      else dark.delete(door);
      neons.get(door.from)?.dispose();
      neons.delete(door.from);
      stale.add(door.from);
      swapped = true;
    }
  }
  /** Seconds of the last `update`, and when the pages of a room and of a door came on. */
  let seconds = -1;
  const cameOn = new Map<string, number>(),
    doorCameOn = new Map<StationDoorSign, number>();
  /** Rooms whose panels still have to follow the state, nearest first. */
  let turning: string[] = [],
    lastTurn = 0;
  const pitch = plan.deckPitchM;

  const shown = new Set<string>();
  /** Over the floor, from what the camera looks at to the camera. */
  let toCamera: StationPoint = [0, -1];
  const meshes = new Map<string, Mesh | undefined>();

  /* Neon hangs over a shop's opening and is seen from the room in front. */
  const glow = createNeonGlow(scene),
    neonMaterials = createNeonMaterials(scene, glow);
  const neons = new Map<
    string,
    ReturnType<typeof createNeonRoom> | undefined
  >();
  /** Without power the neon of a shop is off; it stutters with the lamps. A closed shop keeps its unlit tubes. */
  const neonLit = (room: string) =>
    shownIn(room) === "mains" &&
    !noTrade(room) &&
    station.why(room) !== "closed";
  const neonPlaces = neonDoors.map(({ fixture, door }) => ({
    fixture,
    door,
    color:
      fixture.color ?? districts.get(rooms.get(fixture.room)!.district)!.color,
  }));
  /** Doors whose board says why nobody can go in, in place of the neon. */
  const noEntry = (door: StationDoorSign) => noNeon(doorStates.get(door)!),
    dark = new Set(neonPlaces.map(({ door }) => door).filter(noEntry));
  /** Walls the station view has cut low: `room/facing`. */
  const cuts = new Set<string>();
  /** Does the camera stand behind this wall of a room? */
  const behind = (room: string, wall: StationFacing) => {
    const [x, y] = wingOf(room).within(toCamera);
    return FACING_DIR[wall][0] * x + FACING_DIR[wall][1] * y > 0;
  };
  const wallState =
    (room: string) =>
    (wall: StationFacing): WallState =>
      !cuts.has(`${room}/${wall}`)
        ? "whole"
        : behind(room, wall)
          ? "cut"
          : "far";
  const neonSize = ({ fixture, door }: (typeof neonPlaces)[number]) =>
    sizeOfNeon(fixture, door.name);
  /** By the sign, not the door: seen from inside the shop there is no neon. */
  const neonWidths = new Map(
    neonPlaces.map((place) => [place.door, neonSize(place).width]),
  );
  function buildNeon(room: string) {
    const signs = neonPlaces
      .filter(({ door }) => door.from === room)
      .flatMap((place, i) =>
        (dark.has(place.door) ? [] : (["whole", "cut"] as const)).map(
          (when): NeonSign => {
            const { fixture, door, color } = place;
            const { cap, width } = neonSize(place);
            const { at, bottom, facing, lean } = neonBoardPlace(
              door,
              width,
              rooms.get(room)!.rect,
              when === "cut",
              cutWallHeight,
            );
            const [fx, fy] = FACING_DIR[facing];
            // Just before the dark board, beside the code.
            const [off, left] = [0.09, NEON_CODE_M / 2];
            return {
              id: fixture.id,
              text: fixture.text ?? door.name,
              icon: fixture.icon,
              color,
              at: [at[0] - fx * off - fy * left, at[1] - fy * off + fx * left],
              z:
                (door.deck - 2) * pitch +
                bottom +
                (NEON_BOARD.height - cap) / 2 +
                NEON_RAISE_M,
              facing,
              lean,
              cap,
              maxWidth: NEON_MOST_M,
              lit: neonLit(fixture.room),
              // One or two in a street, never all.
              flicker: i % 3 === 1,
              on: { wall: door.facing, when },
            };
          },
        ),
      );
    return signs.length
      ? createNeonRoom(
          scene,
          `station-neon-${room}`,
          signs,
          glow,
          neonMaterials,
          nodeOf(room),
        )
      : undefined;
  }

  /** What hangs on walls, by mesh: it goes with its wall. */
  const hung = new Map<Mesh, ReturnType<typeof createWallParts>>();
  /** The boards of the doors, by mesh, each with the corners of its box. */
  type DoorBoard = { door: StationDoorSign; part: WallPart; box: Vector3[] };
  const doorBoards = new Map<Mesh, DoorBoard[]>();
  /** Keeps the vertices of a sign on a wall together. */
  function wallRanges(out: SignQuads) {
    const ranges: WallRange[] = [];
    return {
      ranges,
      add(part: WallPart, draw: () => void) {
        const from = out.positions.length / 3;
        draw();
        ranges.push({ ...part, from, to: out.positions.length / 3 });
        return from;
      },
    };
  }
  /** One mesh for all the paint of a room, on its floor and its walls, with the coloured lines or without. */
  function buildPaint(id: string, lines: boolean) {
    const out = new SignQuads(atlas);
    const room = rooms.get(id)!,
      ground = (room.deck - 2) * pitch,
      z = ground + PAINT_HEIGHT_M;
    if (!room.secret) {
      for (const door of plan.doors) {
        if (
          door.kind === "window" ||
          (door.a !== id && door.b !== id) ||
          rooms.get(door.a)?.secret ||
          rooms.get(door.b)?.secret
        )
          continue;
        const other = rooms.get(door.a === id ? door.b : door.a);
        const approach = other?.area === "restricted";
        if (!approach && room.area !== "restricted" && room.area !== "private")
          continue;
        const along = door.axis === "x" ? 0 : 1,
          across = 1 - along;
        const a: [number, number] = [...door.at],
          b: [number, number] = [...door.at];
        a[along] -= door.width / 2;
        b[along] += door.width / 2;
        a[across] = b[across] =
          door.at[across] +
          (room.rect[across] >= door.at[across] ? 1 : -1) *
            (approach ? 0.6 : (room.lineM ?? 2));
        ribbon(
          out,
          [a, b],
          0.24,
          approach || room.area === "restricted"
            ? [1, 0.04, 0.02, 1]
            : [1, 0.55, 0.03, 1],
          z,
        );
      }
    }
    for (const band of floor.bands)
      if (band.room === id) floorBand(out, band, z);
    floorRuns(
      out,
      // No paint holds on bars.
      lines && room.mood?.floor !== "grate"
        ? floor.runs.filter((run) => run.room === id)
        : [],
      z,
      !!room.mood,
    );
    for (const print of floor.prints)
      if (print.room === id) floorPrint(out, print, z);
    // The numbers on lockers and desks are paint too: no mesh of their own.
    for (const tag of tags) if (tag.room === id) furnishTag(out, tag, ground);
    const { ranges, add } = wallRanges(out);
    const band = stationHasBand(room.factionId ?? factionId);
    for (const print of wallPrints)
      if (print.room === id)
        add({ wall: print.facing, when: "whole" }, () =>
          wallPrint(out, print, ground, wallFace, band),
        );
    const mesh = meshOf(
      out,
      `station-paint-${id}${lines ? "" : "-out"}`,
      paint,
      nodeOf(id),
      -1000,
      ranges.length > 0,
    );
    if (mesh && ranges.length)
      hung.set(mesh, createWallParts(mesh, out.positions, ranges));
    return mesh;
  }
  let roof: Mesh | undefined;
  /** One mesh for every hanging sign, header and door plate of a room. */
  const iconOf = (room: string) => roomIcon(rooms.get(room)!);
  function buildPanels(id: string) {
    const room = rooms.get(id)!;
    const out = new SignQuads(
        atlas,
        signKit?.(
          placeTheme(plan, { ...room, factionId: room.factionId ?? factionId }),
        ),
      ),
      since = cameOn.get(id) ?? out.cameOn;
    out.cameOn = since;
    const z = (room.deck - 2) * pitch;
    const color = districts.get(room.district)!.color;
    const wayFrom = (at: StationPoint) => station.way(id, at);
    for (const sign of overhead)
      if (sign.room === id)
        for (const one of sign.second ? [sign, sign.second] : [sign])
          overheadSign(
            out,
            one,
            room.rect,
            z,
            color,
            iconOf,
            floor.frames.get(one.id),
            station.guide(one),
          );
    for (const gate of gates)
      if (gate.room === id)
        gateSign(
          out,
          gate,
          z + (stationFixtureSize(gate)?.[2] ?? 2.4) + 0.05,
          station.now.level === "evacuation" || !shutGates.has(gate.id),
        );
    if (id === ARMOURY_ROOM && furnish)
      for (const rack of uniquesRacks(furnish, id)) uniquesSign(out, rack, z);
    for (const spec of boards)
      if (spec.room === id)
        for (const side of boardFacings(spec.rotationDeg))
          berthBoard(
            out,
            spec,
            side,
            z,
            color,
            plan.name,
            berths,
            wayFrom(spec.at),
          );
    for (const spec of plan.fixtures)
      if (spec.kind === "supply-board" && spec.room === id)
        for (const side of boardFacings(spec.rotationDeg))
          supplyBoard(
            out,
            spec,
            side,
            z,
            color,
            plan.name,
            supplies,
            wayFrom(spec.at),
          );
    for (const spec of plan.fixtures)
      if (spec.kind === "drill-panel" && spec.room === id)
        for (const side of boardFacings(spec.rotationDeg))
          drillPanel(out, spec, side, z, color, wayFrom(spec.at));
    for (const spec of plan.fixtures)
      if (spec.kind === "route-map" && spec.room === id)
        for (const side of boardFacings(spec.rotationDeg))
          routeMap(
            out,
            plan,
            floor.lines,
            spec,
            side,
            z,
            color,
            wayFrom(spec.at),
          );
    const { ranges, add } = wallRanges(out),
      doorsHere: DoorBoard[] = [];
    for (const door of doors)
      if (door.from === id) {
        const way = wayFrom(doorSignReader(door));
        out.cameOn = Math.max(since, doorCameOn.get(door) ?? since);
        for (const when of ["whole", "cut"] as const) {
          const part = { wall: door.facing, when };
          const from = add(part, () =>
            doorSign(out, door, z, when === "cut", {
              neon: neonWidths.get(door) ?? 0,
              icon: iconOf(door.to),
              state: doorStates.get(door)!,
              way,
              room: room.rect,
              hall: plan.berths.some(({ hangar }) => hangar === id),
              cutHeight: cutWallHeight,
            }),
          );
          doorsHere.push({ door, part, box: corners(out.positions, from) });
        }
      }
    const mesh = meshOf(
      out,
      `station-signs-${id}`,
      panelsOf(id),
      nodeOf(id),
      0,
      ranges.length > 0,
    );
    if (mesh) alwaysOpens(mesh);
    if (mesh && ranges.length) {
      hung.set(mesh, createWallParts(mesh, out.positions, ranges));
      doorBoards.set(mesh, doorsHere);
    }
    return mesh;
  }
  function meshOf(
    out: SignQuads,
    name: string,
    material: StandardMaterial,
    wing: TransformNode | undefined,
    alphaIndex: number,
    updatable = false,
  ) {
    if (out.empty) return undefined;
    const data = new VertexData();
    data.positions = out.positions;
    data.normals = out.normals;
    data.uvs = out.uvs;
    if (out.uvs2.length) data.uvs2 = out.uvs2;
    data.colors = out.colors;
    data.indices = out.indices;
    const mesh = new Mesh(name, scene);
    data.applyToMesh(mesh, updatable);
    if (material !== paint)
      mesh.setVerticesData(DISPLAY_ATTRIBUTE, out.display, false, 3);
    mesh.material = material;
    mesh.isPickable = false;
    mesh.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_STANDARD;
    mesh.hasVertexAlpha = true;
    mesh.receiveShadows = true;
    // Floor paint goes before every other see-through thing: it is the lowest.
    mesh.alphaIndex = alphaIndex;
    if (wing) mesh.parent = wing;
    // Lit by the light of the deck; the roof print by the sun.
    if (name !== ROOF) mesh.layerMask |= COVERED;
    setMeshRole(mesh, "effect");
    mesh.freezeWorldMatrix();
    return mesh;
  }
  // The lit way is brighter than paint and has no wear.
  const lamp = new StandardMaterial("station-guide-line", scene);
  lamp.diffuseTexture = texture;
  lamp.useAlphaFromDiffuseTexture = true;
  lamp.disableLighting = true;
  lamp.emissiveColor = Color3.White();
  lamp.backFaceCulling = false;
  lamp.disableDepthWrite = true;
  displays.push(new SignDisplay(lamp, LINE_ROUND_S, 0.45));
  // The route arrives with the player. Prepare its unlit, animated strip
  // before the first draw (even when the station interior parent is enabled
  // under the loading cover) and while a staged station exterior is hidden.
  const wing = wings.values().next().value?.node;
  if (wing && (!parent || !parent.isEnabled() || scene.getFrameId() === 0)) {
    const out = new SignQuads(atlas);
    ribbon(
      out,
      [
        [0, 0],
        [1, 0],
      ],
      0.52,
      [1, 1, 1, 1],
      0,
    );
    const strip = meshOf(out, "guide-preparation", lamp, wing, -900)!;
    strip.receiveShadows = false;
    strip.layerMask &= ~COVERED;
    strip.setEnabled(false);
    strip.isVisible = false;
    strip._resyncLightSources();
    const current = () => !strip.isDisposed() && !scene.isDisposed;
    if (scene.getFrameId() === 0) {
      enqueueWebGPUPipelinePrewarm(scene, [strip], "first-view");
    }
    void prepareDrawsAhead(scene, [strip], current, "first-view");
    if (parent && !parent.isEnabled()) {
      // Floors use the second UV set for wear. The painted panels omit
      // it and, unlike the floor, open around the player.
      const floor = meshOf(out, "floor-preparation", paint, wing, -900)!;
      const panel = meshOf(
        out,
        "panel-preparation",
        (panels.mains ??= panelIn("mains")),
        wing,
        0,
      )!;
      if (signKit) panel.removeVerticesData("uv2");
      alwaysOpens(panel);
      for (const sample of [floor, panel]) {
        sample.setEnabled(false);
        sample.isVisible = false;
        sample._resyncLightSources();
      }
      // The route is needed on arrival. Leave the other paints for a
      // quiet stretch of the approach, even if the door opens first.
      void prepareDrawsAhead(
        scene,
        [floor, panel],
        current,
        "scene",
        "background",
      );
    }
  }
  // In an own hangar it runs over the plate of the landing pad, which lies on the floor.
  const lineZ = (deck: number, room: string) =>
    (deck - 2) * pitch +
    PAINT_HEIGHT_M +
    (padAbove(plan, room) ? PLATE_M : 0.006);
  let guideLine: ReturnType<typeof createGuideLine> | undefined,
    escape: ReturnType<typeof createGuideLine> | undefined;
  function refresh(only: Iterable<string>, camera = false) {
    let changed = false;
    for (const room of only) {
      const on = camera || shown.has(room),
        out = meshes.has(`${room}/panel`)
          ? exitsShown.has(room)
          : station.now.level === "evacuation",
        state = wallState(room);
      if (on) {
        if (out) exitsShown.add(room);
        else exitsShown.delete(room);
      }
      // The coloured lines to the districts go dark, and only the way out is lit. Both floors are
      // kept, so that nothing is made again when it is over.
      for (const [key, seen, make] of [
        [`${room}/paint`, on && !out, () => buildPaint(room, true)],
        [`${room}/paint-out`, on && out, () => buildPaint(room, false)],
        [`${room}/panel`, on, () => buildPanels(room)],
      ] as const) {
        if (seen && !meshes.has(key)) meshes.set(key, make());
        const mesh = meshes.get(key);
        if (!mesh) continue;
        if (mesh.isEnabled() !== seen) {
          mesh.setEnabled(seen);
          changed = true;
        }
        if (seen && hung.get(mesh)?.show(state)) changed = true;
      }
      if (on && !neons.has(room)) {
        const made = buildNeon(room);
        neons.set(room, made);
        for (const mesh of made?.meshes ?? []) alwaysOpens(mesh);
      }
      const neon = neons.get(room);
      // While everybody leaves, no name of a shop stands in the way out.
      for (const mesh of neon?.meshes ?? []) mesh.setEnabled(on && !out);
      if (on && neon?.setWalls(state)) changed = true;
    }
    if (!camera) {
      showGuide();
      escape?.show(shown);
    }
    return changed;
  }
  /** Whoever has an errand forgets it while everybody leaves: the floor shows one way. */
  const showGuide = () =>
    guideLine?.show(
      station.now.level === "evacuation" ? new Set<string>() : shown,
    );
  // A new room or a live update can build the latest page before the wave
  // reaches it. The neon and floor must follow the actual page in both directions.
  const exitsShown = new Set<string>();
  /** What a panel says has changed: make it again when it is next seen. */
  function repaint(room: string) {
    const name = `${room}/panel`,
      mesh = meshes.get(name);
    if (mesh) {
      hung.delete(mesh);
      doorBoards.delete(mesh);
    }
    mesh?.dispose();
    if (meshes.delete(name)) swapped = true;
    stale.add(room);
  }
  /** Rooms to look at again; done once a frame, after all the news is in. */
  const stale = new Set<string>();
  /** Meshes came or went since the last `update`. */
  let swapped = false;
  /** The next room turns its page: a wave runs out from the player, and no frame makes them all. */
  function turn() {
    const { level } = station.now,
      every = level === "normal" ? CALM_EVERY_S : TURN_EVERY_S;
    if (!turning.length || seconds - lastTurn < every) return;
    const room = turning.shift()!,
      page = pageOf(room);
    if (
      (pages.get(room) ?? "") === page &&
      exitsShown.has(room) === (level === "evacuation")
    )
      return;
    pages.set(room, page);
    lastTurn = seconds;
    cameOn.set(room, seconds);
    repaint(room);
  }
  /** What the state makes of the panels of a room, to leave those alone that stay as they are. */
  const pages = new Map<string, string>();
  function pageOf(room: string) {
    if (station.now.level === "evacuation") {
      const { drill, danger, closed } = station.now;
      return JSON.stringify([drill, danger, closed, [...shutDoors()]]);
    }
    // Only what differs from the plan: nothing at all while the station is at rest.
    const page: unknown[] = [];
    for (const sign of overhead)
      if (sign.room === room)
        for (const one of sign.second ? [sign, sign.second] : [sign]) {
          const { look, row, strip } = station.guide(one);
          if (strip) page.push([one.id, strip]);
          if (look) page.push(one.id);
          if (row)
            for (const { rows, facing } of one.faces)
              rows.forEach((r, i) => {
                const now = row(r, facing),
                  rooms = [...(now.closedRooms ?? [])];
                if (now.closed || now.detour || rooms.length)
                  page.push([one.id, facing, i, now.arrow, now.closed, rooms]);
              });
        }
    return page.length ? JSON.stringify(page) : "";
  }
  function setEscape(guides: readonly StationGuide[]) {
    escape?.dispose();
    escape = guides.length
      ? createGuideLine(
          scene,
          "station-escape",
          guides,
          "#ff3b30",
          atlas,
          lamp,
          lineZ,
          nodeOf,
        )
      : undefined;
    escape?.show(shown);
    swapped = true;
  }
  let unsafeRooms: ReadonlySet<string> | undefined;
  /** Out of the station, or, in an alarm, out of the rooms where it is. */
  function showEscape() {
    const unsafe = unsafeRooms;
    if (station.now.level === "evacuation")
      setEscape(station.routes.lines(furnish));
    else if (unsafe?.size)
      setEscape(stationEscapes(plan, (room) => unsafe.has(room)));
    else if (escape) setEscape([]);
  }
  let reach: ReadonlySet<string> | undefined;
  function setNow(now: StationNow, from?: { deck: number; at: StationPoint }) {
    const before = station.now.level;
    station = panelsNow(plan, now, shutDoors(), reach);
    relight();
    restate();
    if (before === "evacuation" || now.level === "evacuation") showEscape();
    const far = ({
      deck,
      rect: [x0, y0, x1, y1],
    }: StationPlan["rooms"][number]) =>
      from
        ? Math.hypot((x0 + x1) / 2 - from.at[0], (y0 + y1) / 2 - from.at[1]) +
          Math.abs(deck - from.deck) * 100
        : 0;
    turning = [];
    for (const room of [...rooms.values()].sort((a, b) => far(a) - far(b)))
      if (shown.has(room.id)) turning.push(room.id);
      else {
        // Nobody sees it turn. It must still be known what it says, or it never turns back.
        pages.set(room.id, pageOf(room.id));
        repaint(room.id);
      }
  }
  /** Panels and neon burn as the light of their room and the state of the station let them. */
  function relight() {
    for (const [name, mesh] of meshes) {
      const [room, kind] = name.split("/");
      if (mesh && kind === "panel") mesh.material = panelsOf(room);
    }
    for (const { fixture } of neonPlaces)
      for (const neon of neons.values())
        neon?.setLit(fixture.id, neonLit(fixture.room));
  }
  function flush(until = Infinity) {
    // Rooms that are gone at once, those that came as time allows.
    for (const room of [...stale].sort(
      (a, b) => Number(shown.has(a)) - Number(shown.has(b)),
    )) {
      if (shown.has(room) && performance.now() > until) return;
      stale.delete(room);
      if (refresh([room])) swapped = true;
    }
  }
  return {
    floor,
    /** Lend only this room's boards and floor markings to a camera. Never
     * change the set of rooms used by the player's personal route. */
    withSigns(room: string, draw: (meshes: readonly AbstractMesh[]) => void) {
      const loan = !shown.has(room);
      if (loan) refresh([room], true);
      const parts = [
        meshes.get(`${room}/paint`),
        meshes.get(`${room}/paint-out`),
        meshes.get(`${room}/panel`),
        ...(neons.get(room)?.meshes ?? []),
      ].filter((m): m is Mesh => !!m && m.isEnabled() && m.isVisible);
      try {
        draw(parts);
      } finally {
        if (loan) for (const mesh of parts) mesh.setEnabled(false);
      }
    },
    setRoomVisible(room: string, on: boolean) {
      // A joint between two wings has no signs of its own.
      if (on === shown.has(room) || !rooms.has(room)) return;
      if (on) shown.add(room);
      else shown.delete(room);
      stale.add(room);
      swapped = true;
    },
    /**
     * The station view cut a wall low or put it back: the small boards on its
     * edge take the place of what hangs on it. `normal` points into the room.
     */
    setWallLow(room: string, normal: StationPoint, low: boolean) {
      if (!rooms.has(room)) return;
      const [nx, ny] = wingOf(room).within(normal),
        wall = FACING_DIR.findIndex(([x, y]) => x * nx + y * ny < -0.9);
      const key = `${room}/${wall}`;
      if (wall < 0 || cuts.has(key) === low) return;
      if (low) cuts.add(key);
      else cuts.delete(key);
      stale.add(room);
    },
    /**
     * What the doors and scanner gates do now. `doorShut` is asked for each side
     * of a door: from inside a locked room people may still leave.
     */
    setWays({
      doorShut,
      doorWaits,
      gateShut,
    }: {
      doorShut: (door: string, from: string) => boolean;
      /** This side of an air lock while the other one is open. */
      doorWaits?: (door: string, from: string) => boolean;
      gateShut: (gate: string) => boolean;
    }) {
      const before = shutDoors();
      for (const sign of doors)
        if (doorShut(sign.door, sign.from)) locked.add(sign);
        else locked.delete(sign);
      waiting = new Set(
        doors.filter(({ door, from }) => doorWaits?.(door, from)),
      );
      restate();
      const after = shutDoors();
      // A lock changes the ways of every panel.
      if (
        after.size !== before.size ||
        [...after].some((id) => !before.has(id))
      )
        setNow(station.now);
      const shut = new Set(
        gates.filter(({ id }) => gateShut(id)).map((g) => g.id),
      );
      for (const { id, room } of gates)
        if (shut.has(id) !== shutGates.has(id)) repaint(room);
      shutGates = shut;
    },
    /** The berths now, from the docking lane; the boards show them. */
    setBerths(list: readonly BerthNow[]) {
      const same = (b: BerthNow) =>
        JSON.stringify(berths.get(b.berthId)) === JSON.stringify(b);
      if (list.length === berths.size && list.every(same)) return;
      berths = new Map(list.map((b) => [b.berthId, b]));
      for (const { room } of boards) repaint(room);
    },
    /** The next supply ships, for the board of them (#1438). */
    setSupplies(list: readonly SupplyNow[]) {
      if (JSON.stringify(list) === JSON.stringify(supplies)) return;
      supplies = list;
      for (const { kind, room } of plan.fixtures)
        if (kind === "supply-board") repaint(room);
    },
    /** Lights the way one player asked the map for; only their client calls it. */
    setGuide(guide: StationGuide | undefined) {
      guideLine?.dispose();
      guideLine =
        guide &&
        createGuideLine(
          scene,
          "station-guide",
          [guide],
          "#ffc93c",
          atlas,
          lamp,
          lineZ,
          nodeOf,
        );
      showGuide();
      swapped = true;
    },
    /** An alarm: red ways on the floor from each unsafe room to a safe one. */
    setAlarm(unsafe: ReadonlySet<string> | undefined) {
      unsafeRooms = unsafe;
      if (station.now.level !== "evacuation") showEscape();
    },
    panels: () => station,
    /** The ways out that the panels show while everybody has to leave. */
    escape: () =>
      station.now.level === "evacuation" ? station.routes : undefined,
    /**
     * The state of the station. Every panel follows, nearest first; `from` is where the player
     * stands, and `near` the rooms whose panels warn of an alarm.
     */
    setStation(
      now: StationNow,
      from?: { deck: number; at: StationPoint },
      near?: ReadonlySet<string>,
    ) {
      reach = near;
      setNow(now, from);
    },
    /** The print on the roof: on while the station is seen from outside. */
    setRoofVisible(on: boolean) {
      if (on && !roof) {
        const out = new SignQuads(atlas);
        for (const print of stationRoofPrints(plan))
          roofPrint(
            out,
            print,
            (print.deck + print.storeys - 3) * pitch + roofHeight,
          );
        roof = meshOf(out, ROOF, paint, parent, -1000);
      }
      roof?.setEnabled(on);
    },
    /**
     * The light of each room. Signs dim with the room they hang in, neon goes
     * out with its shop, and a door says when the shop behind it has no power.
     */
    setLight(next: ReadonlyMap<string, StationRoomLight>) {
      const before = light;
      light = next;
      relight();
      if (
        [...shopIn].some(
          (room) => before.get(room)?.level !== next.get(room)?.level,
        )
      )
        restate();
    },
    /**
     * Once a frame. `still` holds every tube steady: pass it for reduced
     * motion or reduced flashing. True when meshes came or went.
     */
    /** `ms`: about so long it makes the signs of rooms that came into view. */
    update(at: number, still: boolean, ms = Infinity) {
      seconds = at;
      for (const display of displays) {
        display.seconds = at;
        display.still = still;
      }
      turn();
      flush(performance.now() + ms);
      for (const [room, neon] of neons)
        if (shown.has(room)) neon?.update(seconds, still);
      const changed = swapped;
      swapped = false;
      return changed;
    },
    /**
     * Compass bearing the camera looks along, clockwise from +Y, in radians. No
     * sign turns with it; it only tells which cut walls the camera is behind.
     */
    setView(bearing: number) {
      const sides = [0, 1, 2, 3] as const,
        look = (room: string) => sides.map((wall) => behind(room, wall)),
        before = [...shown].map((room) => [room, look(room)] as const);
      toCamera = [-Math.sin(bearing), -Math.cos(bearing)];
      for (const [room, was] of before)
        if (look(room).some((now, wall) => now !== was[wall])) stale.add(room);
    },
    /** The corners in the world of the board that shows now over the door of `room` at this
     * place, or on its cut wall. */
    doorBoard(room: string, [x, y]: StationPoint): Vector3[] | undefined {
      const mesh = meshes.get(`${room}/panel`),
        frame = plan.wings.find(({ id }) => id === rooms.get(room)?.wing);
      if (!mesh?.isEnabled() || !frame) return;
      const state = wallState(room),
        far = ({ at }: StationDoorSign) => {
          const [dx, dy] = wingToStation(frame, at);
          return Math.hypot(dx - x, dy - y);
        },
        [near] = (doorBoards.get(mesh) ?? [])
          .filter(
            ({ door, part }) =>
              part.when === state(part.wall) && far(door) < DOOR_NEAR_M,
          )
          .sort((a, b) => far(a.door) - far(b.door)),
        world = mesh.getWorldMatrix();
      return near?.box.map((at) => Vector3.TransformCoordinates(at, world));
    },
    /** False while rooms in view wait for their signs. */
    settled: () => !stale.size,
    stats: () => (
      flush(),
      {
        ...[
          ...meshes.values(),
          ...[...neons.values()].flatMap((n) => n?.meshes ?? []),
        ].reduce(
          (sum, m) =>
            m?.isEnabled()
              ? {
                  meshes: sum.meshes + 1,
                  triangles: sum.triangles + m.getTotalIndices() / 3,
                }
              : sum,
          { meshes: 0, triangles: 0 },
        ),
      }
    ),
    dispose() {
      for (const mesh of meshes.values()) mesh?.dispose();
      for (const neon of neons.values()) neon?.dispose();
      roof?.dispose();
      guideLine?.dispose();
      escape?.dispose();
      for (const { node } of wings.values()) node.dispose();
      lamp.dispose();
      neonMaterials.dispose();
      glow.texture.dispose();
      paint.dispose();
      for (const material of Object.values(panels)) material.dispose();
      texture.dispose();
      wear.dispose();
    },
  };
}
