import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { StationFurnish } from "@sidereal/content/station-furnish";
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import {
  stationBerthBoards,
  type BerthNow,
} from "@sidereal/content/station-berth-board";
import { roomIcon } from "@sidereal/content/station-sign-icons";
import {
  stationDoorSigns,
  stationEscapes,
  stationSigns,
  stationWays,
  type StationDoorSign,
  type StationFacing,
  type StationGuide,
} from "@sidereal/content/station-wayfinding";
import {
  FACING_DIR,
  stationFloor,
  type FloorPrint,
  type StationFloor,
} from "@sidereal/sim/station-floor-signs";
import { ARMOURY_ROOM, uniquesRacks } from "@sidereal/sim/station-armoury";
import { stationFurnishTags } from "@sidereal/sim/station-furnish-signs";
import { stationFixtureSize } from "@sidereal/sim/station-structure";
import {
  stationRoofPrints,
  wallPrintsOf,
} from "@sidereal/sim/station-wall-signs";
import { setMeshRole } from "../mesh-roles";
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
import { createGuideLine } from "./guide";
import {
  DOOR_BOARD_OUT_M,
  LOW_BOARD_M,
  NEON_BOARD,
  NEON_CODE_M,
  NEON_MOST_M,
  neonSize as sizeOfNeon,
  STATION_CUT_WALL_M,
  stationNeons,
} from "@sidereal/sim/station-sign-shadow";
import {
  berthBoard,
  boardFacings,
  doorSign,
  gateSign,
  overheadSign,
  signHides,
  type SignCover,
  type SignDoorState,
} from "./overhead";
import { SignQuads } from "./quads";
import { routeMap } from "./route-map";
import { uniquesSign } from "./uniques";
import { roofPrint, wallPrint } from "./walls";

export type { SignDoorState } from "./overhead";

/** Same bit as the station rooms: lit by the light of the deck, not the sun. */
const COVERED = 0x10000000;
const ROOF = "station-roof-signs";
/** Paint sits this far above the floor plates and grates. */
const PAINT_HEIGHT_M = 0.014;

export interface StationSignsOptions {
  /** Station frame of one wing; +Y north is the renderer's -Z. */
  parent?: TransformNode;
  /**
   * "walker": each floor print faces the person who walks up to it.
   * "view": all prints turn, in quarters, to the side the camera is on.
   */
  floorFaces?: "walker" | "view";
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
}

/** Turned to the camera, prints for two ways of walking say the same twice. */
export function onceEach(
  prints: readonly FloorPrint[],
  view: StationFacing,
): FloorPrint[] {
  const kept: FloorPrint[] = [];
  // The one that lies as it will be read has the better place.
  for (const print of [...prints].sort(
    (a, b) => Number(b.facing === view) - Number(a.facing === view),
  )) {
    const way = (p: FloorPrint) =>
      p.arrow === undefined ? -1 : (p.arrow + p.facing * 2) % 8;
    const near = print.kind === "way" ? 6.5 : 9;
    if (
      !["way", "room"].includes(print.kind) ||
      !kept.some(
        (p) =>
          p.kind === print.kind &&
          p.name === print.name &&
          p.code === print.code &&
          p.line === print.line &&
          // Two ways round a corner, half a quarter apart, are one way.
          [0, 1, 7].includes((way(p) - way(print) + 8) % 8) &&
          Math.hypot(p.at[0] - print.at[0], p.at[1] - print.at[1]) < near,
      )
    )
      kept.push(print);
  }
  return kept;
}

/** Neon hangs before its board and is seen from above: a little higher. */
const NEON_RAISE_M = 0.13;

/** All signs of a station. Make it once the canvas fonts have loaded. */
export function createStationSigns(
  scene: Scene,
  plan: StationPlan,
  {
    parent,
    floorFaces = "walker",
    cutWallHeight = STATION_CUT_WALL_M,
    wallFace = 0.17,
    roofHeight = plan.deckPitchM + 0.28,
    factionId,
    furnish,
    furnished = false,
  }: StationSignsOptions = {},
) {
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
  paint.backFaceCulling = false;
  // Pieces lie in one plane and are drawn in order; none writes depth.
  paint.disableDepthWrite = true;

  // Lit panels: solid, so they hide what is behind them.
  const panel = new StandardMaterial("station-sign-panel", scene);
  panel.diffuseTexture = texture;
  panel.useAlphaFromDiffuseTexture = true;
  panel.specularColor = new Color3(0.04, 0.04, 0.04);
  panel.emissiveColor = new Color3(0.8, 0.8, 0.8);
  panel.backFaceCulling = false;
  panel.forceDepthWrite = true;

  const layouts = new Map<0 | 1 | undefined, StationFloor>();
  /** Words lie along the picture, so a camera from the side has its own places. */
  const layoutFor = (view: StationFacing | undefined) => {
    const lay = view === undefined ? undefined : ((view % 2) as 0 | 1);
    let layout = layouts.get(lay);
    if (!layout) layouts.set(lay, (layout = stationFloor(plan, furnish, lay)));
    return layout;
  };
  const floor = layoutFor(floorFaces === "view" ? 0 : undefined);
  const wallPrints = wallPrintsOf(plan, furnish);
  const tags = furnish && furnished ? stationFurnishTags(plan, furnish) : [];
  const overhead = stationSigns(plan);
  const boards = plan.fixtures.some((f) => f.kind === "berth-board")
    ? stationBerthBoards(plan, stationWays(plan))
    : [];
  const gates = plan.fixtures.filter((f) => f.kind === "scanner-gate");
  let shutGates: ReadonlySet<string> = new Set();
  let berths: ReadonlyMap<string, BerthNow> = new Map();
  const allDoors = stationDoorSigns(plan);
  const neonDoors = stationNeons(plan, allDoors);
  /** An open arch has no sign of its own, unless a shop's neon hangs over it. */
  const doors = allDoors.filter(
    (d) => d.kind !== "arch" || neonDoors.some(({ door }) => door === d),
  );
  const districts = new Map(plan.districts.map((d) => [d.id, d]));
  const doorStates = new Map<StationDoorSign, SignDoorState>();
  const pitch = plan.deckPitchM;
  const rooms = new Map(plan.rooms.map((room) => [room.id, room]));
  const shown = new Set<string>();
  let facing: StationFacing = 0;
  const meshes = new Map<string, Mesh | undefined>();

  /* Neon hangs over a shop's opening and is seen from the room in front. */
  const glow = createNeonGlow(scene),
    neonMaterials = createNeonMaterials(scene, glow);
  const neons = new Map<string, ReturnType<typeof createNeonRoom>>();
  const dark = new Set<string>();
  const neonPlaces = neonDoors.map(({ fixture, door }) => ({
    fixture,
    door,
    color:
      fixture.color ?? districts.get(rooms.get(fixture.room)!.district)!.color,
  }));
  /** Walls the station view has cut low, or not: `room/facing`. */
  const cuts = new Map<string, boolean>();
  /** The wall of a room in a compass direction. Told nothing, the one in front
   * of the camera is low. */
  const wallLow = (room: string, wall: StationFacing) =>
    cuts.get(`${room}/${wall}`) ?? (wall - facing + 4) % 4 === 2;
  const wallKey = (room: string) =>
    ([0, 1, 2, 3] as const).map((f) => (wallLow(room, f) ? 1 : 0)).join("");
  const neonSize = ({ fixture, door }: (typeof neonPlaces)[number]) =>
    sizeOfNeon(fixture, door.name);
  /** By the sign, not the door: seen from inside the shop there is no neon. */
  const neonWidths = new Map(
    neonPlaces.map((place) => [place.door, neonSize(place).width]),
  );
  function buildNeon(room: string, view: StationFacing) {
    const signs = neonPlaces
      .filter(({ door }) => {
        const turn = (door.facing - view + 4) % 4;
        // As the door signs: not on the back of a wall.
        return (
          door.from === room &&
          (turn % 2 === 1 || wallLow(room, door.facing) === (turn === 2))
        );
      })
      .map((place, i): NeonSign => {
        const { fixture, door, color } = place;
        const side = (door.facing - view) % 2 !== 0,
          low = !side && wallLow(room, door.facing);
        const [fx, fy] = FACING_DIR[door.facing],
          [vx, vy] = FACING_DIR[view];
        const { cap, width } = neonSize(place);
        const size = side ? Math.min(cap, (cap * 2.6) / width) : cap;
        // Out from a side wall, or on the dark board beside the code.
        const off = side
            ? (width * size) / cap / 2 + 0.3
            : low
              ? -0.09
              : DOOR_BOARD_OUT_M + 0.09,
          left = side ? 0 : NEON_CODE_M / 2;
        const z = (door.deck - 2) * pitch;
        return {
          id: fixture.id,
          text: fixture.text ?? door.name,
          icon: fixture.icon,
          color,
          at: [
            door.at[0] - fx * off - vy * left,
            door.at[1] - fy * off + vx * left,
          ],
          z:
            z +
            // Seen from the side its top stays under the door's own plate.
            (side
              ? 3.4 - size
              : (low ? cutWallHeight + LOW_BOARD_M : NEON_BOARD.bottom) +
                (NEON_BOARD.height - size) / 2 +
                NEON_RAISE_M),
          facing: view,
          lean: side ? 0.2 : NEON_BOARD.lean,
          cap: size,
          maxWidth: NEON_MOST_M,
          lit: !dark.has(fixture.id),
          // One or two in a street, never all.
          flicker: i % 3 === 1,
        };
      });
    return signs.length
      ? createNeonRoom(
          scene,
          `station-neon-${room}`,
          signs,
          glow,
          neonMaterials,
          parent,
        )
      : undefined;
  }

  /** One mesh for everything painted on a room's floor. */
  function build(room: string, view: StationFacing | undefined) {
    const out = new SignQuads(atlas);
    const z = (rooms.get(room)!.deck - 2) * pitch + PAINT_HEIGHT_M;
    for (const band of floor.bands)
      if (band.room === room) floorBand(out, band, z);
    floorRuns(
      out,
      floor.runs.filter((run) => run.room === room),
      z,
    );
    const prints = layoutFor(view).prints.filter((p) => p.room === room);
    for (const print of view === undefined ? prints : onceEach(prints, view))
      floorPrint(out, print, z, view);
    // The numbers on lockers and desks are paint too: no mesh of their own.
    for (const tag of tags)
      if (tag.room === room)
        furnishTag(out, tag, z - PAINT_HEIGHT_M, view ?? facing);
    return meshOf(out, `station-floor-signs-${room}`, paint, -1000);
  }
  /** Print on the far wall, the one the camera looks at. */
  function buildWall(id: string, view: StationFacing) {
    const out = new SignQuads(atlas);
    const z = (rooms.get(id)!.deck - 2) * pitch;
    for (const print of wallPrints)
      if (print.room === id && print.facing === view)
        wallPrint(
          out,
          print,
          z,
          wallFace,
          stationHasBand(rooms.get(id)!.factionId ?? factionId),
        );
    return meshOf(out, `station-wall-signs-${id}`, paint, -950);
  }
  let roof: Mesh | undefined;
  /** One mesh for every hanging sign, header and door plate of a room. */
  type Fade = {
    cover: SignCover;
    from: number;
    to: number;
    level: number;
    want: number;
  };
  /** Signs that turn see-through while they hide somebody. */
  const fades = new Map<Mesh, { covers: Fade[]; colors: Float32Array }>();
  let lastFade = 0;
  function fade(seconds: number, still: boolean) {
    const step = still ? 1 : Math.min(1, (seconds - lastFade) * 6);
    lastFade = seconds;
    for (const [mesh, { covers, colors }] of fades) {
      if (mesh.isDisposed()) {
        fades.delete(mesh);
        continue;
      }
      if (!mesh.isEnabled()) continue;
      let changed = false;
      for (const part of covers) {
        const move = part.want - part.level;
        if (Math.abs(move) < 0.004) continue;
        part.level =
          Math.abs(move) < 0.02 ? part.want : part.level + move * step;
        for (let v = part.from; v < part.to; v++)
          colors[v * 4 + 3] = part.level;
        changed = true;
      }
      if (changed) mesh.updateVerticesData(VertexBuffer.ColorKind, colors);
    }
  }
  const iconOf = (room: string) => roomIcon(rooms.get(room)!);
  /** How far the signs of a mesh had faded when it was made again. */
  const faded = new Map<string, number[]>();
  function buildPanels(id: string, view: StationFacing, key: string) {
    const out = new SignQuads(atlas);
    const room = rooms.get(id)!;
    const z = (room.deck - 2) * pitch;
    const color = districts.get(room.district)!.color;
    const covers: Fade[] = [];
    for (const sign of overhead) {
      if (sign.room !== id) continue;
      const from = out.colors.length / 4;
      const cover = overheadSign(
        out,
        sign,
        view,
        room.rect,
        z,
        color,
        iconOf,
        floor.frames.get(sign.id),
      );
      covers.push({
        cover,
        from,
        to: out.colors.length / 4,
        level: 1,
        want: 1,
      });
    }
    for (const gate of gates)
      if (gate.room === id)
        gateSign(
          out,
          gate.at,
          z + (stationFixtureSize(gate)?.[2] ?? 2.4) + 0.05,
          view,
          !shutGates.has(gate.id),
        );
    if (id === ARMOURY_ROOM && furnish)
      for (const rack of uniquesRacks(furnish, id))
        uniquesSign(out, rack, z, view);
    const standing = [
      ...boards
        .filter((spec) => spec.room === id)
        .flatMap((spec) =>
          boardFacings(spec.rotationDeg, view).map(
            (side) => () =>
              berthBoard(out, spec, side, z, color, plan.name, berths),
          ),
        ),
      ...plan.fixtures
        .filter((f) => f.kind === "route-map" && f.room === id)
        .flatMap((spec) =>
          boardFacings(spec.rotationDeg, view).map(
            (side) => () =>
              routeMap(out, plan, floor.lines, spec, side, z, color),
          ),
        ),
    ];
    for (const draw of standing) {
      const from = out.colors.length / 4;
      const cover = draw();
      covers.push({
        cover,
        from,
        to: out.colors.length / 4,
        level: 1,
        want: 1,
      });
    }
    for (const door of doors)
      if (door.from === id)
        doorSign(
          out,
          door,
          view,
          z,
          cutWallHeight,
          neonWidths.get(door) ?? 0,
          iconOf(door.to),
          door.access === "staff" ? "staff" : (doorStates.get(door) ?? "open"),
          wallLow(id, door.facing),
        );
    // A sign that hides somebody stays see-through while its news changes.
    for (const [i, level] of (faded.get(key) ?? []).entries()) {
      const part = covers[i];
      if (!part) break;
      part.level = level;
      for (let v = part.from; v < part.to; v++) out.colors[v * 4 + 3] = level;
    }
    faded.delete(key);
    const mesh = meshOf(out, `station-signs-${id}`, panel, 0, true);
    if (mesh && covers.length)
      fades.set(mesh, { covers, colors: new Float32Array(out.colors) });
    return mesh;
  }
  function meshOf(
    out: SignQuads,
    name: string,
    material: StandardMaterial,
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
    mesh.hasVertexAlpha = true;
    mesh.receiveShadows = true;
    // Floor paint goes before every other see-through thing: it is the lowest.
    mesh.alphaIndex = alphaIndex;
    if (parent) mesh.parent = parent;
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
  const lineZ = (deck: number) => (deck - 2) * pitch + PAINT_HEIGHT_M + 0.006;
  let guideLine: ReturnType<typeof createGuideLine> | undefined,
    escape: ReturnType<typeof createGuideLine> | undefined;
  function refresh(only: Iterable<string> = rooms.keys()) {
    const view = floorFaces === "view" ? facing : undefined;
    for (const room of only) {
      const on = shown.has(room);
      const walls = wallKey(room);
      const wanted = [
        [`${room}/floor/${view ?? "walker"}`, () => build(room, view)],
        [
          `${room}/panel/${facing}/${walls}`,
          (key: string) => buildPanels(room, facing, key),
        ],
        // Print goes with the wall it is on.
        ...(wallLow(room, facing)
          ? []
          : [
              [
                `${room}/wall/${facing}`,
                () => buildWall(room, facing),
              ] as const,
            ]),
      ] as const;
      if (on)
        for (const [key, make] of wanted)
          if (!meshes.has(key)) meshes.set(key, make(key));
      for (const [name, mesh] of meshes)
        if (name.startsWith(`${room}/`))
          mesh?.setEnabled(on && wanted.some(([key]) => key === name));
      const lit = `${room}/${facing}/${walls}`;
      if (on && !neons.has(lit)) {
        const made = buildNeon(room, facing);
        if (made) neons.set(lit, made);
      }
      for (const [name, { meshes: pair }] of neons)
        if (name.startsWith(`${room}/`))
          for (const mesh of pair) mesh.setEnabled(on && name === lit);
    }
    guideLine?.show(shown);
    escape?.show(shown);
  }
  /** What a panel says has changed: make it again when it is next seen. */
  function repaint(room: string) {
    for (const [name, mesh] of meshes)
      if (name.startsWith(`${room}/panel/`)) {
        const parts = mesh && fades.get(mesh);
        if (parts?.covers.some(({ level }) => level < 1))
          faded.set(
            name,
            parts.covers.map(({ level }) => level),
          );
        mesh?.dispose();
        meshes.delete(name);
      }
    stale.add(room);
  }
  /** Rooms to look at again; done once a frame, after all the news is in. */
  const stale = new Set<string>();
  /** Meshes came or went since the last `update`. */
  let swapped = false;
  function flush() {
    if (!stale.size) return;
    refresh(stale);
    stale.clear();
    swapped = true;
  }
  return {
    floor,
    setRoomVisible(room: string, on: boolean) {
      // A joint between two wings has no signs of its own.
      if (on === shown.has(room) || !rooms.has(room)) return;
      if (on) shown.add(room);
      else shown.delete(room);
      stale.add(room);
    },
    /**
     * The station view cut a wall low or put it back: signs on it move to its
     * edge, and print on it goes. `normal` points into the room.
     */
    setWallLow(room: string, normal: StationPoint, low: boolean) {
      const wall = FACING_DIR.findIndex(
        ([x, y]) => x * normal[0] + y * normal[1] < -0.9,
      );
      const key = `${room}/${wall}`;
      if (wall < 0 || cuts.get(key) === low) return;
      cuts.set(key, low);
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
      for (const sign of doors) {
        const state = doorShut(sign.door, sign.from) ? "locked" : "open";
        if ((doorStates.get(sign) ?? "open") === state) continue;
        doorStates.set(sign, state);
        repaint(sign.from);
      }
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
          parent,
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
            parent,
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
        roof = meshOf(out, ROOF, paint, -1000);
      }
      roof?.setEnabled(on);
    },
    /** A shop that is shut has its neon off. */
    setNeonLit(id: string, lit: boolean) {
      if (lit) dark.delete(id);
      else dark.add(id);
      for (const neon of neons.values()) neon.setLit(id, lit);
    },
    /** Where people stand in the rooms in view, so no sign hides them. */
    setPeople(people: readonly StationPoint[]) {
      for (const { covers } of fades.values())
        for (const part of covers)
          part.want = people.some((p) => signHides(part.cover, p)) ? 0.1 : 1;
    },
    /**
     * Once a frame. `still` holds every tube steady: pass it for reduced
     * motion or reduced flashing. True when meshes came or went.
     */
    update(seconds: number, still: boolean) {
      flush();
      for (const [name, neon] of neons)
        if (shown.has(name.split("/")[0])) neon.update(seconds, still);
      fade(seconds, still);
      guideLine?.update(seconds, still);
      escape?.update(seconds, still);
      const changed = swapped;
      swapped = false;
      return changed;
    },
    /** Compass bearing the camera looks along, clockwise from +Y, in radians. */
    setView(bearing: number) {
      const next = (((Math.round(bearing / (Math.PI / 2)) % 4) + 4) %
        4) as StationFacing;
      if (next === facing) return;
      facing = next;
      refresh();
      swapped = true;
    },
    stats: () => (
      flush(),
      {
        ...[
          ...meshes.values(),
          ...[...neons.values()].flatMap((n) => n.meshes),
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
      for (const neon of neons.values()) neon.dispose();
      roof?.dispose();
      guideLine?.dispose();
      escape?.dispose();
      lamp.dispose();
      neonMaterials.tube.dispose();
      neonMaterials.halo.dispose();
      glow.texture.dispose();
      paint.dispose();
      panel.dispose();
      texture.dispose();
      wear.dispose();
    },
  };
}
