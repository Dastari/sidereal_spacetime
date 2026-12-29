/**
 * Review page of the one material system (#2969): the open Wayfarer in the real game renderer, once with the
 * materials of today and once with ONE material for all its solid surfaces.
 *
 *   materials.html?prefab=fed.m.wayfarer&interior=1      then `await __materials.show("new", "worn")`
 */
import "./game";
import type { Scene } from "@babylonjs/core/scene";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import {
  SURFACE_MATERIALS,
  surfaceRow,
  type SurfaceMaterialId,
} from "@sidereal/content/surface-materials";
import { wearMap, type PlaceWear } from "@sidereal/content/surface-wear";
import { loadRelief } from "../../packages/render/src/surface/relief-file";
import {
  joinSurfaces,
  type Joined,
  type Shape,
} from "../../packages/render/src/surface/join-surfaces";
import {
  SURFACE_TEXT,
  surfaceMaterial,
  SurfaceStore,
  type SurfaceState,
  type SurfaceTier,
} from "../../packages/render/src/surface/surface-plugin";
import { setHiddenByRoom } from "../../packages/render/src/ship-glow-occluders";
import {
  applySurfaceFinish,
  MOLDED_FINISH_KEY,
  moldedLightRig,
  type SurfaceFamily,
} from "../../packages/render/src/molded-plastic";

interface Placement {
  object: string;
  piece: string;
  role: string;
  material: string;
  indexStart: number;
  indexCount: number;
}
type View = [
  alpha: number,
  beta: number,
  radius: number,
  x: number,
  z: number,
  height: number,
];
const page = window as unknown as {
  __prefabReady?: boolean;
  __prefabScene: Scene;
  __prefabError?: string;
  __materials?: unknown;
};

/** What the parts of today's ship are made of: by the kind of piece, then by the name of its paint. */
export function madeOf(
  piece: string,
  paint: string,
  family: SurfaceFamily,
): SurfaceMaterialId {
  const name = paint.replace(/[.~@].*$/, "");
  if (/^(leaf|leaf_light|x_wr_kale|x_wr_stem|x_lounge_leaf)/.test(name))
    return "leaf";
  if (name === "soil") return "leaf";
  if (/sofa|chair|console\.navigation/.test(piece)) {
    if (/accent|335fa7|305a9d/.test(name)) return "hide";
    if (/^cab_dark|^dark/.test(name)) return "rubber";
  }
  if (
    /bed/.test(piece) &&
    /^(fabric|x_quarters_(blue|matt)|med_(f7|15|0f|e9))/.test(name)
  )
    return "cloth";
  if (family === "metal") return "steel";
  if (name === "rubber") return "rubber";
  if (piece.startsWith("floor.")) {
    if (name === "deck") return "deckplate";
    if (name === "trim" && piece.startsWith("floor.grate")) return "steel";
    return "enamel";
  }
  if (piece.startsWith("int.")) return "enamel";
  if (
    piece.startsWith("hull.") ||
    piece.startsWith("native") ||
    piece.startsWith("unique")
  )
    return "enamel";
  if (/machine|fabricator|life-support|reactor|drive\./.test(piece)) {
    if (/^(dark|secondary|trim)$/.test(name)) return "casting";
    if (family === "plastic-colour") return "enamel";
  }
  if (family === "plastic-colour") return "gloss";
  if (family === "plastic-dark") return "polymer";
  return "shell";
}

/** Wear as whoever lays out a station would draw it: a way that everybody walks, a leak, a corner that nobody
 * looks after. Ships have none; this one only stands in for a station. */
const DRAWN: PlaceWear = {
  look: { worn: 0.1 },
  areas: [
    {
      look: { worn: 0.75, dirt: 0.25 },
      shape: {
        way: [
          [1.9, -9],
          [1.9, 3],
        ],
        wideM: 1.1,
      },
      softM: 0.8,
    },
    {
      look: { worn: 0.6, rust: 0.9, dirt: 0.8 },
      shape: {
        corners: [
          [2.6, -9],
          [6, -9],
          [6, -3.6],
          [2.6, -3.6],
        ],
      },
      softM: 1.6,
    },
    {
      look: { wet: 0.95 },
      shape: {
        corners: [
          [-0.4, -2.6],
          [1.6, -3.2],
          [1.8, -1.2],
          [0.2, -0.8],
        ],
      },
      softM: 1.4,
    },
  ],
};

/** Objects that the sample puts into the corner, so that one picture holds every kind of surface. */
const GUESTS: Record<string, readonly [number, number, number, number]> = {
  Workshop_fabricator: [1, 0, -6.2, 1],
  Workshop_machine_yellow: [1.35, 0, -6.96, 1],
  Workshop_jerry_can: [1.35, 0, -6.96, 1],
};

/** A block with rounded edges like the parts of the game, its middle at `at`. */
function block(at: readonly number[], size: readonly number[], round: number) {
  const positions: number[] = [],
    normals: number[] = [],
    indices: number[] = [],
    face = (points: number[][], directions: number[][]) => {
      const start = positions.length / 3,
        [a, b, c] = points as [number[], number[], number[]],
        u = b.map((x, i) => x - a[i]!),
        v = c.map((x, i) => x - a[i]!),
        n = [
          u[1]! * v[2]! - u[2]! * v[1]!,
          u[2]! * v[0]! - u[0]! * v[2]!,
          u[0]! * v[1]! - u[1]! * v[0]!,
        ],
        out =
          n[0]! * directions[0]![0]! +
            n[1]! * directions[0]![1]! +
            n[2]! * directions[0]![2]! >
          0;
      for (const p of points) positions.push(...p.map((x, i) => x + at[i]!));
      for (const d of directions) normals.push(...d);
      for (let i = 1; i < points.length - 1; i++) {
        if (out) indices.push(start, start + i, start + i + 1);
        else indices.push(start, start + i + 1, start + i);
      }
    },
    half = size.map((x) => x / 2),
    corner = (signs: number[], out: number) =>
      signs.map((q, i) => q * (half[i]! - (i === out ? 0 : round))),
    unit = (axis: number, sign: number) =>
      [0, 1, 2].map((i) => (i === axis ? sign : 0));
  for (let axis = 0; axis < 3; axis++)
    for (const sign of [-1, 1]) {
      const u = (axis + 1) % 3,
        v = (axis + 2) % 3,
        ring = [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ].map(([p, q]) => {
          const signs = [0, 0, 0];
          signs[axis] = sign;
          signs[u] = p!;
          signs[v] = q!;
          return corner(signs, axis);
        });
      face(
        ring,
        Array.from({ length: 4 }, () => unit(axis, sign)),
      );
    }
  for (let along = 0; along < 3; along++) {
    const u = (along + 1) % 3,
      v = (along + 2) % 3;
    for (const p of [-1, 1])
      for (const q of [-1, 1]) {
        const signs = (w: number) => {
            const out = [0, 0, 0];
            out[along] = w;
            out[u] = p;
            out[v] = q;
            return out;
          },
          a = unit(u, p),
          b = unit(v, q);
        face(
          [
            corner(signs(-1), u),
            corner(signs(1), u),
            corner(signs(1), v),
            corner(signs(-1), v),
          ],
          [a, a, b, b],
        );
      }
  }
  for (const x of [-1, 1])
    for (const y of [-1, 1])
      for (const z of [-1, 1])
        face(
          [0, 1, 2].map((i) => corner([x, y, z], i)),
          [unit(0, x), unit(1, y), unit(2, z)],
        );
  return { positions, normals, indices };
}

const frames = (scene: Scene, n = 2) =>
  new Promise<void>((done) => {
    let left = n;
    const seen = scene.onAfterRenderObservable.add(() => {
      if (--left > 0) return;
      seen.remove();
      done();
    });
  });

function put(name: string, scene: Scene, data: Joined) {
  const mesh = new Mesh(name, scene),
    v = new VertexData();
  v.positions = data.positions;
  v.normals = data.normals;
  v.indices = data.indices;
  v.applyToMesh(mesh);
  const engine = scene.getEngine(),
    own = (
      values: Uint8Array | Uint16Array | Float32Array,
      kind: string,
      size: number,
      type: number,
    ) =>
      mesh.setVerticesBuffer(
        new VertexBuffer(engine, values, kind, {
          ...{ size, type, normalized: type !== VertexBuffer.FLOAT },
          ...{ updatable: false, takeBufferOwnership: true },
        }),
      );
  own(data.keys, "surfaceKey", 4, VertexBuffer.UNSIGNED_BYTE);
  own(data.parts, "surfacePart", 2, VertexBuffer.UNSIGNED_SHORT);
  own(data.plates, "surfacePlate", 4, VertexBuffer.FLOAT);
  return mesh;
}

async function start() {
  SURFACE_TEXT.revision = Date.now() % 1e6;
  while (!page.__prefabReady) {
    if (page.__prefabError) throw Error(page.__prefabError);
    await new Promise((r) => setTimeout(r, 250));
  }
  const scene = page.__prefabScene,
    { layers, size } = await loadRelief(
      new URLSearchParams(location.search).get("relief") === "256" ? 256 : 512,
    ),
    store = new SurfaceStore(scene, layers, size);
  const plain = scene.meshes.filter((m): m is Mesh => {
      const material = m.material,
        family = material?.metadata?.[MOLDED_FINISH_KEY] as
          SurfaceFamily | undefined;
      return (
        !!m.metadata?.authoredStudy &&
        !m.metadata.orbitalJoint &&
        m.isEnabled() &&
        m.isVisible &&
        material instanceof PBRMaterial &&
        !material.albedoTexture &&
        !!family &&
        family !== "emissive" &&
        family !== "glass"
      );
    }),
    placed = (m: AbstractMesh) =>
      m.metadata.authoredStudy.placementRanges as Placement[],
    colourAt = (rgb: readonly number[]) => store.colour(rgb) ?? 0,
    template = plain.find((m) => m.material!.name === "trim")!,
    old = template.material as PBRMaterial,
    parts = new Map<string, number>(),
    /** Middle of each part on the deck, for marks that lie around one place. */
    places = new Map<string, [number, number]>(),
    partOf = (object: string) => {
      if (!parts.has(object)) parts.set(object, parts.size + 1);
      return parts.get(object)!;
    };

  const make = (tier: SurfaceTier) => {
    const m = surfaceMaterial(store, tier);
    m.backFaceCulling = old.backFaceCulling;
    m.twoSidedLighting = old.twoSidedLighting;
    m.directIntensity = old.directIntensity;
    m.maxSimultaneousLights = old.maxSimultaneousLights;
    return m;
  };
  let material = make("high");
  const regions = new Map<string, Mesh[]>(),
    fresh: Mesh[] = [],
    guests: Mesh[] = [],
    lamps: Mesh[] = [],
    shapes = new Map<string, Shape[]>(),
    /** Everything the converter needs to know about one placement. */
    shape = (
      mesh: Mesh,
      r: Placement,
      data: {
        p: Float32Array;
        n: Float32Array;
        i: ArrayLike<number>;
        c: ArrayLike<number> | null;
      },
    ): Shape => {
      const paint = mesh.material as PBRMaterial,
        at = data.i[r.indexStart]! * 4,
        // Paints that were joined carry their colour in the corners of the mesh.
        c = paint.albedoColor
          .asArray()
          .map((x, k) => x * (data.c ? data.c[at + k]! : 1)),
        made = madeOf(r.piece, r.material, paint.metadata[MOLDED_FINISH_KEY]),
        // Grips only where people work: in the lounge the deck is smooth.
        id =
          made === "deckplate" &&
          /lounge/.test(mesh.metadata.authoredStudy.receiverRegion)
            ? "polymer"
            : made,
        second = SURFACE_MATERIALS[surfaceRow(id)]!.second,
        // Grips a little paler than the plate: tone in tone.
        lift = second === "raised" ? c.map((x) => x * 1.14 + 0.006) : c;
      return {
        ...{ positions: data.p, normals: data.n, indices: data.i },
        ...{
          from: r.indexStart,
          count: r.indexCount,
          material: surfaceRow(id),
        },
        ...{
          first: colourAt(c),
          second: colourAt(lift),
          part: partOf(r.object),
        },
      };
    };
  const begin = performance.now();
  for (const mesh of plain) {
    const region = mesh.metadata.authoredStudy.receiverRegion ?? "all",
      data = {
        p: Float32Array.from(mesh.getVerticesData("position")!),
        n: Float32Array.from(mesh.getVerticesData("normal")!),
        i: mesh.getIndices()!,
        c: mesh.getVerticesData("color"),
      };
    regions.set(region, [...(regions.get(region) ?? []), mesh]);
    const list = shapes.get(region) ?? [];
    shapes.set(region, list);
    for (const r of placed(mesh)) {
      const s = shape(mesh, r, data);
      list.push(s);
      let [a, b, c, d] = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = r.indexStart; i < r.indexStart + r.indexCount; i++) {
        const at = data.i[i]! * 3;
        a = Math.min(a, data.p[at]!);
        b = Math.min(b, data.p[at + 2]!);
        c = Math.max(c, data.p[at]!);
        d = Math.max(d, data.p[at + 2]!);
      }
      places.set(r.object, [(a + c) / 2, (b + d) / 2]);
      const move = GUESTS[r.object];
      if (!move) continue;
      list.push({ ...s, move });
      places.set(r.object, [move[0], move[2] + 2]);
    }
  }
  const lent: [AbstractMesh, AbstractMesh][] = [];
  // The same visitors with the old materials, and with their lamps in both pictures.
  for (const mesh of scene.meshes.slice() as Mesh[]) {
    if (!mesh.metadata?.authoredStudy || !mesh.isEnabled() || !mesh.isVisible)
      continue;
    for (const r of placed(mesh)) {
      const move = GUESTS[r.object];
      if (!move) continue;
      const guest = visitor(mesh, r, move);
      (plain.includes(mesh) ? guests : lamps).push(guest);
      lent.push([mesh, guest]);
    }
  }
  function visitor(
    mesh: Mesh,
    r: Placement,
    [x, y, z, quarters]: readonly [number, number, number, number],
  ) {
    const guest = new Mesh("guest:" + r.object, scene),
      v = new VertexData(),
      cos = [1, 0, -1, 0][quarters & 3]!,
      sin = [0, 1, 0, -1][quarters & 3]!,
      turned = (kind: string, d: readonly [number, number, number]) => {
        const out = Float32Array.from(mesh.getVerticesData(kind)!);
        for (let i = 0; i < out.length; i += 3) {
          const a = out[i]!,
            c = out[i + 2]!;
          out[i] = cos * a + sin * c + d[0];
          out[i + 1]! += d[1];
          out[i + 2] = cos * c - sin * a + d[2];
        }
        return out;
      };
    v.positions = turned("position", [x, y, z]);
    v.normals = turned("normal", [0, 0, 0]);
    v.uvs = mesh.getVerticesData("uv");
    v.colors = mesh.getVerticesData("color");
    v.indices = Uint32Array.from(mesh.getIndices()!).slice(
      r.indexStart,
      r.indexStart + r.indexCount,
    );
    v.applyToMesh(guest);
    guest.material = mesh.material;
    guest.parent = mesh.parent;
    guest.sideOrientation = mesh.sideOrientation;
    guest.receiveShadows = true;
    guest.metadata = { role: mesh.metadata.role };
    return guest;
  }
  /** The new meshes stand in the same light: lamps that name their meshes, and lamps that leave some out.
   * All at once, for each change of such a list makes the whole scene look for its lamps again. */
  function lend(pairs: (readonly [from: AbstractMesh, to: AbstractMesh])[]) {
    for (const light of scene.lights)
      for (const name of ["includedOnlyMeshes", "excludedMeshes"] as const) {
        const list = new Set(light[name]),
          before = list.size;
        for (const [from, to] of pairs) if (list.has(from)) list.add(to);
        if (list.size > before) light[name] = [...list];
      }
    // The studio lights keep a list of their own and would forget what is only written into theirs.
    moldedLightRig(scene).include(pairs.map(([, to]) => to));
  }
  for (const [region, list] of shapes) {
    const mesh = put("surface:" + region, scene, joinSurfaces(list)),
      sources = regions.get(region)!;
    mesh.material = material;
    mesh.parent = sources[0]!.parent;
    mesh.sideOrientation = sources[0]!.sideOrientation;
    mesh.receiveShadows = true;
    mesh.metadata = { role: sources[0]!.metadata.role };
    for (const s of sources) lent.push([s, mesh]);
    fresh.push(mesh);
  }
  lend(lent);
  store.send();
  const took = performance.now() - begin;

  // The page draws on the processor: between two pictures it rests.
  const engine = scene.getEngine(),
    loops = engine.activeRenderLoops.slice(),
    draw = (on: boolean) => {
      engine.stopRenderLoop();
      if (on) for (const loop of loops) engine.runRenderLoop(loop);
    };
  let wanted: View | undefined;
  scene.onBeforeRenderObservable.add(() => {
    const camera = scene.activeCamera as unknown as {
      target: { clone(): { set(x: number, y: number, z: number): void } };
    } & Record<string, unknown>;
    if (!wanted || !camera.target) return;
    const [alpha, beta, radius, x, z, height] = wanted,
      target = camera.target.clone();
    target.set(x, height, z);
    Object.assign(camera, {
      target,
      lowerRadiusLimit: 0.3,
      alpha,
      beta,
      radius,
      minZ: 0.1,
    });
  });

  const looks: Record<string, Partial<SurfaceState>> = {
      ...{ clean: {}, worn: { worn: 0.6, rust: 0.3 }, wet: { wet: 0.85 } },
      ...{ damaged: { worn: 0.3, rust: 0.15, hit: 1, burnt: 0.9 } },
      ...{ rusty: { worn: 0.8, rust: 0.95 }, frozen: { frost: 0.7 } },
    },
    extra: Mesh[] = [],
    api = {
      ...{
        scene,
        store,
        plain,
        fresh,
        guests,
        parts,
        looks,
        extra,
        text: SURFACE_TEXT,
        joinSurfaces,
        put,
        took,
      },
      ...{
        surfaceRow,
        list: SURFACE_MATERIALS,
        applySurfaceFinish,
        Mesh,
        VertexData,
        PBRMaterial,
        lend,
      },
      hitAt: [1.3, -2.6],
      places,
      get material() {
        return material;
      },
      look(view: View) {
        wanted = view;
      },
      /** Puts a state on every part, or on those whose name fits. */
      state(state: Partial<SurfaceState>, only?: RegExp) {
        for (const [object, part] of parts) {
          if (object.startsWith("board:") || (only && !only.test(object)))
            continue;
          // Hits lie around one place; what is far from it keeps its paint.
          const [x, z] = places.get(object)!,
            near = Math.min(
              1,
              Math.max(
                0,
                1.7 - Math.hypot(x - api.hitAt[0]!, z - api.hitAt[1]!) / 1.3,
              ),
            ),
            { hit = 0, burnt = 0 } = state;
          store.set(part, { ...state, hit: hit * near, burnt: burnt * near });
        }
        store.send();
      },
      /** All materials beside each other, clean, worn and wet, and six colours: one mesh, one material. */
      board(place: readonly [number, number, number], tilt = 0.6) {
        const [x0, y0, z0] = [-1.85, 1.07, 0];
        const colours: Partial<
            Record<SurfaceMaterialId, [number, number, number]>
          > = {
            ...{
              shell: [0.6, 0.6, 0.63],
              gloss: [0.62, 0.03, 0.05],
              polymer: [0.03, 0.03, 0.1],
            },
            ...{
              enamel: [0.03, 0.14, 0.5],
              steel: [0.4, 0.41, 0.45],
              casting: [0.1, 0.1, 0.12],
            },
            ...{
              alloy: [0.55, 0.56, 0.6],
              copper: [0.75, 0.33, 0.16],
              deckplate: [0.05, 0.06, 0.1],
            },
            ...{
              grating: [0.12, 0.12, 0.14],
              rubber: [0.03, 0.03, 0.035],
              cloth: [0.03, 0.14, 0.5],
            },
            ...{
              carpet: [0.3, 0.05, 0.06],
              hide: [0.3, 0.02, 0.04],
              glass: [0.03, 0.09, 0.11],
            },
            ...{
              lens: [0.7, 0.85, 0.9],
              ceramic: [0.75, 0.75, 0.72],
              composite: [0.05, 0.055, 0.06],
            },
            ...{
              board: [0.4, 0.22, 0.1],
              skin: [0.62, 0.32, 0.2],
              stone: [0.2, 0.17, 0.15],
            },
            ...{
              crystal: [0.1, 0.45, 0.4],
              ice: [0.55, 0.72, 0.82],
              leaf: [0.06, 0.36, 0.03],
            },
          },
          six = [
            [0.6, 0.6, 0.63],
            [0.62, 0.03, 0.05],
            [0.92, 0.42, 0.02],
            [0.05, 0.36, 0.1],
            [0.02, 0.12, 0.55],
            [0.03, 0.03, 0.1],
          ],
          list: Shape[] = [],
          tile = (
            at: number[],
            size: number[],
            id: SurfaceMaterialId,
            c: readonly number[],
            c2: readonly number[],
            part: string,
          ) =>
            list.push({
              ...block(at, size, 0.014),
              ...{
                material: surfaceRow(id),
                first: colourAt(c),
                second: colourAt(c2),
                part: partOf(part),
              },
            });
        SURFACE_MATERIALS.forEach(({ id }, i) => {
          const c =
              SURFACE_MATERIALS[i]!.natural ??
              colours[id as SurfaceMaterialId]!,
            c2 =
              id === "carpet"
                ? c.map((x) => x * 0.35)
                : c.map((x) => x * 1.14 + 0.006);
          ["clean", "worn", "wet"].forEach((state, k) =>
            tile(
              [
                x0 + (i % 6) * 0.66 + k * 0.2,
                y0 - Math.floor(i / 6) * 0.52,
                z0,
              ],
              [0.19, 0.42, 0.06],
              ...([id as SurfaceMaterialId, c, c2, "board:" + state] as const),
            ),
          );
        });
        six.forEach((c, i) =>
          tile(
            [x0 + i * 0.66 + 0.2, y0 - 2.14, z0],
            [0.59, 0.42, 0.06],
            "shell",
            c,
            c,
            "board:clean",
          ),
        );
        // A dark back, so that nothing of the ship shows between them.
        tile(
          [0, 0, z0 - 0.12],
          [6, 5, 0.1],
          "polymer",
          [0.02, 0.02, 0.03],
          [0.02, 0.02, 0.03],
          "board:clean",
        );
        for (const layer of scene.effectLayers) layer.isEnabled = false;
        const mesh = put("surface:board", scene, joinSurfaces(list)),
          like = fresh[0]!;
        mesh.material = material;
        mesh.parent = like.parent;
        mesh.sideOrientation = like.sideOrientation;
        mesh.receiveShadows = false;
        mesh.position.set(...place);
        mesh.rotation.x = -tilt;
        lend([[template, mesh]]);
        extra.push(mesh);
        for (const state of ["clean", "worn", "wet"])
          store.set(
            partOf("board:" + state),
            state === "worn" ? { worn: 1, rust: 0.7 } : looks[state]!,
          );
        store.send();
      },
      /** Takes everything back, so that a changed page can start again in the same world. */
      leave() {
        draw(true);
        // Not the material: visitors borrow theirs.
        for (const m of [...fresh, ...guests, ...lamps, ...extra])
          m.dispose(false, false);
        for (const m of plain) m.isVisible = true;
        material.dispose();
        store.dispose();
      },
      /** Another shader text or another step of graphics: a new material for the same meshes. */
      remake(tier: SurfaceTier = "high") {
        const next = make(tier);
        for (const m of [...fresh, ...extra]) m.material = next;
        material.dispose();
        material = next;
      },
      async show(which: "old" | "new", state = "clean") {
        draw(true);
        // The stand-in of the crew would hide the corner.
        for (const m of scene.meshes)
          if (/crew|selection|marker/i.test(m.name)) m.setEnabled(false);
        for (const m of [...plain, ...guests]) m.isVisible = which === "old";
        for (const m of lamps) m.isVisible = true;
        // Their black copies go on hiding the glow of lamps behind them.
        for (const m of plain) setHiddenByRoom(m, which === "new");
        for (const m of [...fresh, ...extra]) m.isVisible = which === "new";
        api.state(looks[state] ?? {});
        store.place(
          0,
          0,
          state === "drawn" ? wearMap(DRAWN, [-12, -14, 12, 14]) : undefined,
        );
        store.send();
        // The new meshes throw shadows too, and the shadow picture is only drawn when somebody asks.
        for (const light of scene.lights) {
          const map = light.getShadowGenerator()?.getShadowMap();
          if (!map?.renderList?.length) continue;
          for (const m of [...fresh, ...guests, ...extra])
            if (!map.renderList.includes(m)) map.renderList.push(m);
          map.resetRefreshCounter();
        }
        await scene.whenReadyAsync();
        await frames(scene, 3);
        draw(false);
        return api.count();
      },
      /** Materials and meshes of the surfaces that this page replaces. */
      count: () => {
        const seen = scene.meshes.filter(
            (m) => m.isEnabled() && m.isVisible && m.material,
          ),
          of = (list: AbstractMesh[]) => ({
            meshes: list.filter((m) => m.isVisible).length,
            materials: new Set(
              list.filter((m) => m.isVisible).map((m) => m.material),
            ).size,
          });
        return {
          ship: of([...plain, ...fresh]),
          all: of(seen),
          colours: store.colourCount,
          took: Math.round(took),
        };
      },
    };
  page.__materials = api;
}
start().catch((error) => {
  page.__prefabError = String((error as Error).stack ?? error);
});
