/** Which station pieces the released station draws: builds every room and the
 * outside without a GPU and writes down each piece that is stamped. */
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { readFileSync, readdirSync } from "node:fs";
import { stationFolders } from "./folders";
import { createStationExteriors } from "../../packages/render/src/station/exterior";
import { createStationView } from "../../packages/render/src/station/station-view";
import {
  createStationKit,
  readStationKitFile,
  type StationKit,
} from "../../packages/render/src/station-kit/kit-file";
import { stationKitPieces } from "../../packages/render/src/station-kit/kit-pieces";
import {
  stationFurnishDress,
  stationFurnishFixtures,
  stationFurnishRow,
} from "../../packages/render/src/station-furnish/furnish";
import { stationKitLinks } from "../../packages/render/src/station-ways-kit";

export type Uses = Map<string, Set<string>>;

export function readKit(folder: string) {
  const groups = new Map<string, string>();
  const pieces = readdirSync(folder)
    .filter((name) => name.endsWith(".glb"))
    .flatMap((name) => {
      const file = readFileSync(`${folder}/${name}`);
      const found = readStationKitFile(
        file.buffer.slice(
          file.byteOffset,
          file.byteOffset + file.byteLength,
        ) as ArrayBuffer,
      );
      for (const { id } of found) groups.set(id, name.replace(".glb", ""));
      return found;
    });
  return { pieces, groups };
}

/** Triangles of the near and the far version. */
export const kitTriangles = (kit: StationKit, id: string) => {
  const piece = kit.piece(id)!;
  const count = (lod: number) =>
    [
      ...Object.values(piece.lods[lod] ?? {}).flat(),
      ...(lod
        ? []
        : Object.values(piece.moving).flatMap((m) => m?.parts ?? [])),
    ].reduce((n, part) => n + part.indices.length / 3, 0);
  return [count(0), count(1)] as [number, number];
};

function installDom() {
  const context = new Proxy({} as Record<PropertyKey, unknown>, {
    get: (target, key) =>
      Reflect.get(target, key) ??
      (/^create.*Gradient$/.test(String(key))
        ? () => ({ addColorStop() {} })
        : () => {}),
  });
  class Canvas {
    constructor(
      public width: number,
      public height: number,
    ) {}
    getContext = () => context;
  }
  Object.assign(globalThis, {
    OffscreenCanvas: Canvas,
    document: {
      fonts: { ready: Promise.resolve(), load: () => new Promise(() => {}) },
      removeEventListener() {},
    },
  });
  return Canvas;
}

export function stationUsage(root: string) {
  const folders = stationFolders(root);
  const structure = readKit(`${root}/assets/runtime/${folders.structure}`),
    furnish = readKit(`${root}/assets/runtime/${folders.furnish}`),
    machines = readKit(`${root}/assets/runtime/${folders.machines}`);
  const inside: Uses = new Map(),
    outside: Uses = new Map();
  let into = inside,
    place = "";
  const note = (id: string) => {
    if (!into.has(id)) into.set(id, new Set());
    into.get(id)!.add(place);
  };
  /** Different places of each piece: a room that is drawn twice counts once. */
  const spots = new Map<string, Set<string>>();
  const recorded = (kit: StationKit): StationKit => ({
    ...kit,
    stamp(sink, id, ...rest) {
      note(id);
      const [x = 0, y = 0, z = 0, turn = 0] = rest;
      if (!spots.has(id)) spots.set(id, new Set());
      spots.get(id)!.add([x, y, z, turn].map((v) => v.toFixed(2)).join());
      kit.stamp(sink, id, ...rest);
    },
  });
  const plainKit = createStationKit(structure.pieces),
    plainFurnish = createStationKit(
      [...furnish.pieces, ...machines.pieces],
      stationFurnishRow,
    ),
    kit = recorded(plainKit),
    goods = recorded(plainFurnish);
  // Direct reads: every loose piece of the plan, with its room.
  for (const [room, rows] of Object.entries(KEYSTONE_FURNISH.rooms))
    for (const [piece] of rows) {
      place = room;
      note(piece);
    }

  const Canvas = installDom();
  const engine = new NullEngine();
  engine.createCanvas = (w, h) => new Canvas(w, h) as never;
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const camera = new ArcRotateCamera("c", 0, 1, 20, Vector3.Zero(), scene);
  const node = new TransformNode("station", scene);
  const input = {
    id: "keystone",
    planId: KEYSTONE_PLAN.id,
    planRevision: KEYSTONE_PLAN.revision,
    factionId: "federation",
  };
  const sets = (far: boolean) => ({
    ...stationKitPieces(kit, { hullLod: far ? 1 : 0, faction: "federation" }),
    link: stationKitLinks(kit),
    dress: stationFurnishDress(goods),
    fixture: stationFurnishFixtures(goods),
  });
  place = "rooms";
  const view = createStationView(scene, node, input, {
    pieces: sets(false),
    glow: () => false,
  });
  for (const deck of new Set(KEYSTONE_PLAN.rooms.map((room) => room.deck))) {
    // Somebody in every room of the deck, so that all of them are drawn.
    const people = KEYSTONE_PLAN.rooms
      .filter((room) => room.deck === deck)
      .flatMap((room) => {
        const wing = KEYSTONE_PLAN.wings.find(({ id }) => id === room.wing)!;
        const [x0, y0, x1, y1] = room.rect;
        const a = (wing.angleDeg * Math.PI) / 180,
          x = (x0 + x1) / 2,
          y = (y0 + y1) / 2;
        return [
          {
            deck,
            x: wing.origin[0] + x * Math.cos(a) - y * Math.sin(a),
            y: wing.origin[1] + x * Math.sin(a) + y * Math.cos(a),
          },
        ];
      });
    for (const player of people)
      for (const toCamera of [
        [0, -1],
        [0, 1],
      ] as [number, number][])
        view.update({
          deck,
          player: [player.x, player.y],
          toCamera,
          people,
          dt: Infinity,
        });
  }
  into = outside;
  place = "outside";
  for (const far of [false, true]) {
    const exteriors = createStationExteriors(scene, {
      glow: () => false,
      pieces: async () => sets(far) as never,
    });
    exteriorSets.push({ exteriors, camera, input });
  }
  return {
    structure,
    furnish,
    machines,
    plainKit,
    plainFurnish,
    inside,
    outside,
    spots,
    scene,
  };
}
const exteriorSets: {
  exteriors: ReturnType<typeof createStationExteriors>;
  camera: ArcRotateCamera;
  input: {
    id: string;
    planId: string;
    planRevision: number;
    factionId: string;
  };
}[] = [];
/** The outside is built in steps; keep asking until it stands. */
export async function finishOutside() {
  for (const { exteriors, camera, input } of exteriorSets) {
    for (let i = 0; i < 400 && !exteriors.root("keystone"); i++) {
      exteriors.update(
        [{ ...input, x: 0, y: 0, heading: 0 }],
        { x: 0, y: 0 },
        undefined,
        camera,
        720,
        { x: 0, y: 0 },
      );
      await new Promise((done) => setTimeout(done, 5));
    }
    if (!exteriors.root("keystone")) throw Error("The outside did not stand");
  }
}
