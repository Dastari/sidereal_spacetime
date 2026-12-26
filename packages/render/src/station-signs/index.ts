import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Color3 } from "@babylonjs/core/Maths/math.color";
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
  stationDoorSigns,
  stationEscapes,
  stationSigns,
  stationWays,
  type StationDoorSign,
  type StationFacing,
  type StationGuide,
} from "@sidereal/content/station-wayfinding";
import { FACING_DIR, stationFloor } from "@sidereal/sim/station-floor-signs";
import { ARMOURY_ROOM, uniquesRacks } from "@sidereal/sim/station-armoury";
import { stationFurnishTags } from "@sidereal/sim/station-furnish-signs";
import { stationFixtureSize } from "@sidereal/sim/station-structure";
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
import { floorBand, floorPrint, floorRuns } from "./floor";
import {
  createNeonGlow,
  createNeonMaterials,
  createNeonRoom,
  type NeonSign,
} from "./neon";
import { padAbove } from "@sidereal/sim/station-pad";
import { createGuideLine } from "./guide";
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
  gateSign,
  neonBoardPlace,
  overheadSign,
  type SignDoorState,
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

export type { SignDoorState } from "./overhead";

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

/** Neon hangs before its board and is seen from above: a little higher. */
const NEON_RAISE_M = 0.13;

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
    return panel;
  };
  // Only panels dim. The floor lines lead to the exits, so they stay readable.
  const panels = {
    mains: panelIn("mains"),
    low: panelIn("low"),
    emergency: panelIn("emergency"),
  };
  let light: ReadonlyMap<string, StationRoomLight> = new Map();
  const shownIn = (room: string) => light.get(room)?.shown ?? "mains";

  const floor = stationFloor(plan, furnish);
  const wallPrints = wallPrintsOf(plan, furnish);
  const tags = furnish && furnished ? stationFurnishTags(plan, furnish) : [];
  const overhead = stationSigns(plan);
  const boards = plan.fixtures.some((f) => f.kind === "berth-board")
    ? stationBerthBoards(plan, stationWays(plan))
    : [];
  const gates = plan.fixtures.filter((f) => f.kind === "scanner-gate");
  let shutGates: ReadonlySet<string> = new Set();
  let berths: ReadonlyMap<string, BerthNow> = new Map();
  let supplies: readonly SupplyNow[] = [];
  const allDoors = stationDoorSigns(plan);
  const neonDoors = stationNeons(plan, allDoors);
  /** An open arch has no sign of its own, unless a shop's neon hangs over it. */
  const doors = allDoors.filter(
    (d) => d.kind !== "arch" || neonDoors.some(({ door }) => door === d),
  );
  const districts = new Map(plan.districts.map((d) => [d.id, d]));
  const locked = new Set<StationDoorSign>();
  const shopIn = shopRooms(plan);
  /** Why a shop does not trade. With little power there is light, but no shop. */
  const noTrade = (room: string) =>
    !shopIn.has(room)
      ? undefined
      : (light.get(room)?.level ?? "mains") !== "mains"
        ? "no-power"
        : shutShops.has(room)
          ? "closed"
          : undefined;
  const doorState = (sign: StationDoorSign): SignDoorState =>
    sign.access === "staff"
      ? "staff"
      : locked.has(sign)
        ? "locked"
        : (noTrade(sign.to) ??
          (noTrade(sign.from) && !shopIn.has(sign.to) ? "way-out" : "open"));
  /** What each door says now, to see which signs must be made again. */
  const doorStates = new Map(doors.map((sign) => [sign, doorState(sign)]));
  function restate() {
    for (const sign of doors) {
      const state = doorState(sign);
      if (doorStates.get(sign) === state) continue;
      doorStates.set(sign, state);
      repaint(sign.from);
    }
  }
  const pitch = plan.deckPitchM;
  const rooms = new Map(plan.rooms.map((room) => [room.id, room]));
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
  /** A shop that does not trade has its neon off; it stutters with the lamps. */
  const neonLit = (room: string) => shownIn(room) === "mains" && !noTrade(room);
  const neonPlaces = neonDoors.map(({ fixture, door }) => ({
    fixture,
    door,
    color:
      fixture.color ?? districts.get(rooms.get(fixture.room)!.district)!.color,
  }));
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
        (["whole", "cut"] as const).map((when): NeonSign => {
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
        }),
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
  /** Keeps the vertices of a sign on a wall together. */
  function wallRanges(out: SignQuads) {
    const ranges: WallRange[] = [];
    return {
      ranges,
      add(part: WallPart, draw: () => void) {
        const from = out.positions.length / 3;
        draw();
        ranges.push({ ...part, from, to: out.positions.length / 3 });
      },
    };
  }
  /** One mesh for all the paint of a room, on its floor and its walls. */
  function buildPaint(id: string) {
    const out = new SignQuads(atlas);
    const room = rooms.get(id)!,
      ground = (room.deck - 2) * pitch,
      z = ground + PAINT_HEIGHT_M;
    for (const band of floor.bands)
      if (band.room === id) floorBand(out, band, z);
    floorRuns(
      out,
      floor.runs.filter((run) => run.room === id),
      z,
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
      `station-paint-${id}`,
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
    const out = new SignQuads(atlas);
    const room = rooms.get(id)!;
    const z = (room.deck - 2) * pitch;
    const color = districts.get(room.district)!.color;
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
          );
    for (const gate of gates)
      if (gate.room === id)
        gateSign(
          out,
          gate,
          z + (stationFixtureSize(gate)?.[2] ?? 2.4) + 0.05,
          !shutGates.has(gate.id),
        );
    if (id === ARMOURY_ROOM && furnish)
      for (const rack of uniquesRacks(furnish, id)) uniquesSign(out, rack, z);
    for (const spec of boards)
      if (spec.room === id)
        for (const side of boardFacings(spec.rotationDeg))
          berthBoard(out, spec, side, z, color, plan.name, berths);
    for (const spec of plan.fixtures)
      if (spec.kind === "supply-board" && spec.room === id)
        for (const side of boardFacings(spec.rotationDeg))
          supplyBoard(out, spec, side, z, color, plan.name, supplies);
    for (const spec of plan.fixtures)
      if (spec.kind === "route-map" && spec.room === id)
        for (const side of boardFacings(spec.rotationDeg))
          routeMap(out, plan, floor.lines, spec, side, z, color);
    const { ranges, add } = wallRanges(out);
    for (const door of doors)
      if (door.from === id)
        for (const when of ["whole", "cut"] as const)
          add({ wall: door.facing, when }, () =>
            doorSign(out, door, z, when === "cut", {
              neon: neonWidths.get(door) ?? 0,
              icon: iconOf(door.to),
              state: doorStates.get(door)!,
              room: room.rect,
              cutHeight: cutWallHeight,
            }),
          );
    const mesh = meshOf(
      out,
      `station-signs-${id}`,
      panels[shownIn(id)],
      nodeOf(id),
      0,
      ranges.length > 0,
    );
    if (mesh) alwaysOpens(mesh);
    if (mesh && ranges.length)
      hung.set(mesh, createWallParts(mesh, out.positions, ranges));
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
    data.uvs2 = out.uvs2;
    data.colors = out.colors;
    data.indices = out.indices;
    const mesh = new Mesh(name, scene);
    data.applyToMesh(mesh, updatable);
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
  // In an own hangar it runs over the plate of the landing pad, which lies on the floor.
  const lineZ = (deck: number, room: string) =>
    (deck - 2) * pitch +
    PAINT_HEIGHT_M +
    (padAbove(plan, room) ? PLATE_M : 0.006);
  let guideLine: ReturnType<typeof createGuideLine> | undefined,
    escape: ReturnType<typeof createGuideLine> | undefined;
  function refresh(only: Iterable<string>) {
    let changed = false;
    for (const room of only) {
      const on = shown.has(room),
        state = wallState(room);
      for (const [key, make] of [
        [`${room}/paint`, buildPaint],
        [`${room}/panel`, buildPanels],
      ] as const) {
        if (on && !meshes.has(key)) meshes.set(key, make(room));
        const mesh = meshes.get(key);
        if (!mesh) continue;
        if (mesh.isEnabled() !== on) mesh.setEnabled(on);
        if (on && hung.get(mesh)?.show(state)) changed = true;
      }
      if (on && !neons.has(room)) {
        const made = buildNeon(room);
        neons.set(room, made);
        for (const mesh of made?.meshes ?? []) alwaysOpens(mesh);
      }
      const neon = neons.get(room);
      for (const mesh of neon?.meshes ?? []) mesh.setEnabled(on);
      if (on && neon?.setWalls(state)) changed = true;
    }
    guideLine?.show(shown);
    escape?.show(shown);
    return changed;
  }
  /** What a panel says has changed: make it again when it is next seen. */
  function repaint(room: string) {
    const name = `${room}/panel`,
      mesh = meshes.get(name);
    if (mesh) hung.delete(mesh);
    mesh?.dispose();
    if (meshes.delete(name)) swapped = true;
    stale.add(room);
  }
  /** Rooms to look at again; done once a frame, after all the news is in. */
  const stale = new Set<string>();
  /** Meshes came or went since the last `update`. */
  let swapped = false;
  function flush() {
    if (!stale.size) return;
    if (refresh(stale)) swapped = true;
    stale.clear();
  }
  return {
    floor,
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
      gateShut,
    }: {
      doorShut: (door: string, from: string) => boolean;
      gateShut: (gate: string) => boolean;
    }) {
      for (const sign of doors)
        if (doorShut(sign.door, sign.from)) locked.add(sign);
        else locked.delete(sign);
      restate();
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
      guideLine?.show(shown);
      swapped = true;
    },
    /** An alarm: red ways on the floor from each unsafe room to a safe one. */
    setAlarm(unsafe: ReadonlySet<string> | undefined) {
      escape?.dispose();
      escape = unsafe?.size
        ? createGuideLine(
            scene,
            "station-escape",
            stationEscapes(plan, (room) => unsafe.has(room)),
            "#ff3b30",
            atlas,
            lamp,
            lineZ,
            nodeOf,
          )
        : undefined;
      escape?.show(shown);
      swapped = true;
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
      for (const [name, mesh] of meshes) {
        const [room, kind] = name.split("/");
        if (mesh && kind === "panel") mesh.material = panels[shownIn(room)];
      }
      for (const { fixture } of neonPlaces)
        for (const neon of neons.values())
          neon?.setLit(fixture.id, neonLit(fixture.room));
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
    update(seconds: number, still: boolean) {
      flush();
      for (const [room, neon] of neons)
        if (shown.has(room)) neon?.update(seconds, still);
      guideLine?.update(seconds, still);
      escape?.update(seconds, still);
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
      neonMaterials.tube.dispose();
      neonMaterials.halo.dispose();
      glow.texture.dispose();
      paint.dispose();
      for (const material of Object.values(panels)) material.dispose();
      texture.dispose();
      wear.dispose();
    },
  };
}
