import { outline, rectangle } from "../ship-lamps/shadow-outlines";
import type { LampBlocker } from "../ship-lamps/types";
import type { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { answersPing } from "../sensor-ping/answers";
import {
  appearFades,
  canAppear,
  createCopyFades,
  shareOf,
} from "../appear-fade";
import { setMeshRole } from "../mesh-roles";
import { applySurfaceFinish } from "../molded-plastic";
import { slotMaterial } from "../prefab-ship/materials";
import { Shape, type FeelBatch } from "../weapon-feel/batch";
import { sameLoad, wasSetDown } from "../tractor/way";
import { chance, oreLook } from "./looks";
import { createLooseCrates, type LooseCrate } from "./loose-crates";
import { loadPieces, type Piece } from "./model";

const LUMPS = ["lump-a", "lump-b", "lump-c"] as const;
/** Fewer than this many pieces of one ore and shape fit in one draw. */
const ROOM = 64;
const HEIGHT_M = 0.9;
/** Seconds: from the cut to its place, and to open the lid. */
const OUT_S = 1.9;
const LID_S = 1.1;
const LID_OPEN = -1.92;
/** The footprint and the hinge of both chests in metres (`scripts/art_library/chests.py`). */
const footprint: number[] = [];
rectangle(footprint, -1.05, -0.7, 1.05, 0.7);
const CRATE = outline(footprint);
const HINGE = { y: 0.8, z: -0.75 };
/** From end to end of a chest, metres. */
const CHEST_SPAN_M = 2.26;
/** What a rock hides or a lost ship leaves lies in a strongbox, and a better find in a crystal chest. */
const CHESTS = {
  strongbox: {
    file: "/assets/mining/r002/strongbox.glb",
    /** Where it blinks. */
    lamp: new Vector3(0, 1.16, 0.05),
    light: [1.5, 0.62, 0.1],
  },
  crystal: {
    file: "/assets/mining/r002/crystal-chest.glb",
    lamp: new Vector3(0, 1.45, 0),
    light: [0.14, 1.5, 0.52],
  },
} as const;
type Chest = keyof typeof CHESTS;

export interface Find {
  id: string;
  /** World metres. */
  x: number;
  y: number;
  find: "ore" | "crate";
  oreRock?: string;
  /** Of ore its vein, of a crate the chest. */
  look: string;
  open: boolean;
  /** A crate of a hold, not a find. */
  crate?: LooseCrate;
  /** A beam or a drone has it. */
  taken?: boolean;
  /** In a beam that leads it round the hull: its height in the scene, and how it is turned. */
  h?: number;
  turn?: number;
  /** Less than 1 while its crate takes it in. */
  size?: number;
}
/** World metres, and how far over the ships. */
interface Cut {
  x: number;
  y: number;
  height: number;
}
interface Shown {
  find: Find;
  /** Out of sight, and drawn until it has faded. */
  leaving?: boolean;
  born: number;
  from?: Cut;
  lid: number;
}
interface Crate {
  root: TransformNode;
  meshes: {
    mesh: Mesh;
    lid?: { at: number; positions: number[]; normals: number[] };
  }[];
  lid: number;
  inside: Mesh[];
}
const smooth = (t: number) => t * t * (3 - 2 * t);

/** Pieces of ore: one draw for each ore and shape that is in view, however many there are.
 * A crate: two draws, its paint and its light. Nothing is loaded before the first is seen. */
export function createFinds(
  scene: Scene,
  material: () => StandardMaterial,
  changed: () => void,
) {
  const shown = new Map<string, Shown>(),
    stacks = new Map<string, { mesh: Mesh; at: Float32Array; count: number }>(),
    crates = new Map<string, Crate>(),
    turn = new Quaternion(),
    place = new Vector3(),
    size = new Vector3(1, 1, 1),
    matrix = new Matrix(),
    fades = appearFades(scene),
    /** For the pieces of ore. */
    copies = createCopyFades(scene),
    loose = createLooseCrates(scene, changed);
  let ore: Map<string, Piece[]> | undefined,
    disposed = false;
  const models = new Map<Chest, Map<string, Piece[]>>(),
    paints = new Map<string, PBRMaterial>();
  const asked = new Set<string>();
  function ask(file: string, take: (pieces: Map<string, Piece[]>) => void) {
    if (asked.has(file)) return;
    asked.add(file);
    void loadPieces(scene, file).then(
      (pieces) => !disposed && take(pieces),
      (error) => console.warn("mining model unavailable", error),
    );
  }
  const mesh = (name: string, data: Partial<VertexData>, updatable = false) => {
    const out = canAppear(setMeshRole(new Mesh(name, scene), "cargo"));
    Object.assign(new VertexData(), data).applyToMesh(out, updatable);
    out.isPickable = false;
    out.alwaysSelectAsActiveMesh = true;
    return out;
  };
  function stack(look: string, lump: number) {
    const { mineral, rock, vein } = oreLook(look),
      key = `${mineral}:${lump}`;
    let found = stacks.get(key);
    if (found) return found;
    const positions: number[] = [],
      normals: number[] = [],
      colors: number[] = [],
      indices: number[] = [];
    for (const name of [LUMPS[lump]!, `crust-${mineral}`])
      for (const piece of ore!.get(name) ?? []) {
        const first = positions.length / 3,
          colour = piece.paint === "vein" ? vein : rock;
        for (const v of piece.positions) positions.push(v);
        for (const v of piece.normals) normals.push(v);
        for (const s of piece.shades)
          colors.push(colour[0] * s, colour[1] * s, colour[2] * s, 1);
        for (const i of piece.indices) indices.push(first + i);
      }
    const at = new Float32Array(ROOM * 16);
    found = {
      mesh: mesh(`ore-${key}`, { positions, normals, colors, indices }),
      at,
      count: 0,
    };
    found.mesh.material = material();
    found.mesh.thinInstanceSetBuffer("matrix", at, 16, false);
    found.mesh.setEnabled(false);
    stacks.set(key, found);
    return found;
  }
  /** The colours are in the corners; what glows has one of its own. */
  function paint(chest: Chest, glow: boolean) {
    const key = glow ? chest : "chest";
    let own = paints.get(key);
    if (!own) {
      own = slotMaterial(
        scene,
        "industrial",
        glow ? "emit_a" : "primary",
      ).clone(`loot-${key}`) as PBRMaterial;
      own.albedoColor = Color3.White();
      if (glow)
        own.emissiveColor = Color3.FromArray(
          CHESTS[chest].light.map((v) => Math.min(1, v)),
        );
      applySurfaceFinish(own, glow ? "emissive" : "plastic-light", {
        recaptureBase: true,
      });
      paints.set(key, own);
    }
    return own;
  }
  function build(
    find: Find,
    chest: Chest,
    model: Map<string, Piece[]>,
    open: boolean,
  ): Crate {
    const root = answersPing(
        new TransformNode(`loot-crate:${find.id}`, scene),
        "goods",
      ),
      inside: Mesh[] = [],
      meshes: Crate["meshes"] = [];
    // A pack released by hand spans at most one metre.
    if (find.id.startsWith("load:")) root.scaling.setAll(1 / CHEST_SPAN_M);
    const draw = (glow: boolean, names: readonly string[]) => {
      const to: Corners = {
        positions: [],
        normals: [],
        colors: [],
        indices: [],
      };
      let lid = 0;
      for (const name of names) {
        if (name === "crate-lid") lid = to.positions.length;
        for (const piece of model.get(name) ?? [])
          if ((piece.paint === "glow") === glow) add(to, piece);
      }
      if (!to.indices.length) return;
      const own = mesh(`loot-${chest}`, to, names.length > 1);
      own.material = paint(chest, glow);
      own.parent = root;
      return { mesh: own, data: to, lid };
    };
    for (const glow of [false, true]) {
      // The lid comes last, so that it can turn by itself.
      const outside = draw(glow, ["crate-body", "crate-lid"]);
      if (outside) {
        const { mesh, data, lid } = outside;
        mesh.receiveShadows = !glow;
        meshes.push({
          mesh,
          ...(lid < data.positions.length
            ? {
                lid: {
                  at: lid,
                  positions: data.positions,
                  normals: data.normals,
                },
              }
            : {}),
        });
      }
      const goods = draw(glow, ["crate-inside"]);
      if (goods) {
        goods.mesh.setEnabled(open);
        inside.push(goods.mesh);
      }
    }
    return { root, meshes, inside, lid: 0 };
  }
  /** Turns the lid about its hinge. */
  function swing(crate: Crate, angle: number) {
    if (Math.abs(crate.lid - angle) < 0.001) return;
    crate.lid = angle;
    const c = Math.cos(angle),
      s = Math.sin(angle);
    for (const { mesh, lid } of crate.meshes) {
      if (!lid) continue;
      const positions = lid.positions.slice(),
        normals = lid.normals.slice();
      for (let i = lid.at; i < positions.length; i += 3) {
        const y = positions[i + 1]! - HINGE.y,
          z = positions[i + 2]! - HINGE.z,
          ny = normals[i + 1]!,
          nz = normals[i + 2]!;
        positions[i + 1] = HINGE.y + y * c - z * s;
        positions[i + 2] = HINGE.z + y * s + z * c;
        normals[i + 1] = ny * c - nz * s;
        normals[i + 2] = ny * s + nz * c;
      }
      mesh.updateVerticesData("position", positions);
      mesh.updateVerticesData("normal", normals);
    }
    for (const mesh of crate.inside) mesh.setEnabled(angle !== 0);
  }
  /** How many pieces of ore the last picture had. */
  const pieces = () => {
    let n = 0;
    for (const { count } of stacks.values()) n += count;
    return n;
  };
  const oreReady = () =>
    !!ore &&
    [...stacks.values()].every(
      ({ mesh, count }) => !count || mesh.isReady(true),
    );
  const drop = ({ root }: Crate) => root.dispose();
  /** Out of sight. What a beam or a drone takes along has not faded away. */
  function leave(id: string, state: Shown) {
    const own = crates.get(id),
      gone = () => {
        if (shown.get(id) === state) shown.delete(id);
        own?.root.setEnabled(false);
      };
    if (id.startsWith("load:") || state.find.taken || !fades || fades.still)
      return void shown.delete(id);
    if (state.find.find === "ore") copies.leave(id, gone);
    else if (own) fades.leave(own.root, gone);
    else return void shown.delete(id);
    state.leaving = true;
  }
  return {
    *shadows(): Generator<LampBlocker> {
      yield* loose.shadows();
      for (const { root } of crates.values()) {
        const m = root.computeWorldMatrix().m,
          scale = shareOf(root);
        if (scale > 0 && root.isEnabled())
          yield {
            outline: CRATE,
            x: m[12],
            z: m[14],
            cos: m[0],
            sin: m[2],
            scale,
          };
      }
    },
    /** `cutAt`: where a beam has just cut near a place, so that the piece comes out of the rock,
     * from over or under the ships too, to the height at which they gather it.
     * `time` is in seconds and stands still in the plain version. */
    update(
      finds: readonly Find[],
      origin: { x: number; y: number },
      time: number,
      still: boolean,
      batch: () => FeelBatch,
      cutAt: (x: number, y: number, oreRock?: string) => Cut | undefined,
    ) {
      if (
        !finds.length &&
        !shown.size &&
        !crates.size &&
        !loose.size &&
        !pieces()
      )
        return;
      let other = false;
      for (const each of stacks.values()) each.count = 0;
      const now = new Set(finds.map(({ id }) => id));
      for (const [id, state] of shown)
        if (!state.leaving && !now.has(id)) leave(id, state);
      const going = [...shown.values()]
        .filter(({ leaving, find }) => leaving && !now.has(find.id))
        .map(({ find }) => find);
      for (const find of [...finds, ...going]) {
        let state = shown.get(find.id);
        if (state?.leaving && now.has(find.id)) {
          state.leaving = false;
          const own = crates.get(find.id);
          if (own) fades?.arrive(own.root);
          else copies.arrive(find.id, oreReady);
        }
        if (state) state.find = find;
        else {
          const known = wasSetDown(find.id),
            from =
              find.find === "ore" && !find.taken && !known
                ? cutAt(find.x, find.y, find.oreRock)
                : undefined;
          // One that was already open when it came into view does not open again.
          shown.set(
            find.id,
            (state = { find, born: time, from, lid: find.open ? 1 : 0 }),
          );
          // One that was cut off just now comes out of the rock.
          if (find.find === "ore" && !from && !known)
            copies.arrive(find.id, oreReady);
        }
        const seed = chance(sameLoad(find.id)),
          other2 = chance(sameLoad(find.id), 7),
          way =
            state.from && find.h === undefined
              ? smooth(Math.min(1, (time - state.born) / OUT_S))
              : 1,
          phase = seed * 6.28 + (still ? 0 : time * (0.16 + 0.12 * other2));
        let { x, y } = find,
          height = HEIGHT_M;
        if (state.from && way < 1 && !still) {
          x = state.from.x + (x - state.from.x) * way;
          y = state.from.y + (y - state.from.y) * way;
          height += state.from.height * (1 - way);
        } else state.from = undefined;
        place.set(
          x - origin.x,
          find.h ??
            height + (still ? 0 : 0.16 * Math.sin(time * 0.7 + seed * 9)),
          origin.y - y,
        );
        if (find.find === "ore") {
          ask("/assets/mining/r001/ore-chunks.glb", (pieces) => (ore = pieces));
          if (!ore) continue;
          const to = stack(find.look, Math.floor(other2 * LUMPS.length));
          if (to.count >= ROOM) continue;
          // The crust, which shows the ore, stays on the side of the camera.
          Quaternion.RotationYawPitchRollToRef(
            phase,
            0.42 * Math.sin(phase * 0.8 + seed * 5),
            0.42 * Math.cos(phase * 0.6 + other2 * 5),
            turn,
          );
          // The cut releases a solid lump. Its trip changes position, not size.
          size.setAll((find.size ?? 1) * (0.9 + 0.35 * seed));
          Matrix.ComposeToRef(size, turn, place, matrix);
          const share = copies.share(find.id);
          copies.mark(find.id, matrix);
          matrix.copyToArray(to.at, to.count++ * 16);
          if (find.h !== undefined) continue;
          const { vein } = oreLook(find.look),
            glint = still
              ? 0.3
              : 0.2 + 0.8 * Math.max(0, Math.sin(time * 1.3 + seed * 40)) ** 12;
          batch().soft(
            Shape.Flare,
            0.7,
            place.x,
            place.y + 1,
            place.z,
            0,
            0,
            0,
            0.5,
            vein[0] * 0.6,
            vein[1] * 0.6,
            vein[2] * 0.6,
            glint * share,
            1.5,
            1.5,
            0,
            seed,
          );
          continue;
        }
        if (find.crate) {
          Quaternion.RotationYawPitchRollToRef(
            seed * 6.28 + (still ? 0 : time * 0.05),
            0.16 + (still ? 0 : 0.05 * Math.sin(time * 0.5)),
            0.12 * (other2 - 0.5),
            turn,
          );
          loose.show(find.id, find.crate, place, turn);
          continue;
        }
        const chest: Chest = find.look === "crystal" ? "crystal" : "strongbox",
          { file, lamp, light } = CHESTS[chest],
          [r, g, b] = light;
        ask(file, (pieces) => models.set(chest, pieces));
        const model = models.get(chest);
        if (!model) continue;
        const step = scene.getEngine().getDeltaTime() / 1000 / LID_S;
        state.lid = still
          ? Number(find.open)
          : Math.max(0, Math.min(1, state.lid + (find.open ? step : -step)));
        let own = crates.get(find.id);
        if (!own) {
          crates.set(find.id, (own = build(find, chest, model, state.lid > 0)));
          if (!wasSetDown(find.id)) fades?.arrive(own.root);
          other = true;
        }
        const wasOpen = own.lid !== 0;
        swing(own, state.lid ? LID_OPEN * smooth(state.lid) : 0);
        other ||= wasOpen !== (own.lid !== 0);
        if (find.turn !== undefined)
          Quaternion.RotationYawPitchRollToRef(find.turn, 0, 0, turn);
        else
          Quaternion.RotationYawPitchRollToRef(
            seed * 6.28 + (still ? 0 : time * 0.05),
            0.16 + (still ? 0 : 0.05 * Math.sin(time * 0.5)),
            0.12 * (other2 - 0.5),
            turn,
          );
        own.root.position.copyFrom(place);
        own.root.rotationQuaternion = (
          own.root.rotationQuaternion ?? new Quaternion()
        ).copyFrom(turn);
        own.root.scaling.setAll(
          (find.size ?? 1) / (find.id.startsWith("load:") ? 2.1 : 1),
        );
        // No mining beacon in front of the hands of the person catching it.
        if (find.id.startsWith("load:")) continue;
        const share = shareOf(own.root);
        // Two short blinks, then dark for a while; an empty crate does not call any more.
        const beat = (time + seed) % 1.8,
          // Found: in the beam of a ship it only glows.
          on =
            find.h !== undefined
              ? 0.1
              : still
                ? 0.75
                : beat < 0.16 || (beat > 0.3 && beat < 0.46)
                  ? 1
                  : 0.16;
        if (state.lid < 0.5) {
          lamp
            .rotateByQuaternionToRef(turn, place)
            .addInPlace(own.root.position);
          const fx = batch();
          fx.soft(
            Shape.Flare,
            1,
            place.x,
            place.y,
            place.z,
            0,
            0,
            0,
            0,
            r,
            g,
            b,
            on * share,
            2.1,
            2.1,
            0,
            seed,
          );
          fx.soft(
            Shape.Glow,
            0.5,
            place.x,
            place.y,
            place.z,
            0,
            0,
            0,
            0,
            r,
            g,
            b,
            on * 0.7 * share,
            1.5,
            1.5,
            0,
            seed,
          );
        } else {
          place
            .set(0, 1, 0)
            .rotateByQuaternionToRef(turn, place)
            .addInPlace(own.root.position);
          batch().soft(
            Shape.Glow,
            0,
            place.x,
            place.y,
            place.z,
            0,
            0,
            0,
            0,
            1.1,
            0.62,
            0.2,
            0.22 * state.lid * share,
            1.7,
            1.7,
            0,
            seed,
          );
        }
      }
      loose.sweep();
      for (const [id, own] of crates)
        if (!shown.has(id)) {
          drop(own);
          crates.delete(id);
          other = true;
        }
      for (const { mesh, count } of stacks.values()) {
        if (count) mesh.thinInstanceBufferUpdated("matrix");
        if (
          mesh.thinInstanceCount !== count ||
          mesh.isEnabled(false) !== count > 0
        ) {
          mesh.thinInstanceCount = count;
          mesh.setEnabled(count > 0);
          other = true;
        }
      }
      if (other) changed();
    },
    dispose() {
      disposed = true;
      for (const { mesh } of stacks.values()) mesh.dispose();
      crates.forEach(drop);
      loose.dispose();
      paints.forEach((own) => own.dispose());
      stacks.clear();
      crates.clear();
      copies.dispose();
      shown.clear();
    },
  };
}
interface Corners {
  positions: number[];
  normals: number[];
  colors: number[];
  indices: number[];
}
function add(to: Corners, piece: Piece) {
  const first = to.positions.length / 3;
  for (const v of piece.positions) to.positions.push(v);
  for (const v of piece.normals) to.normals.push(v);
  for (const c of piece.colors) to.colors.push(c);
  for (const i of piece.indices) to.indices.push(first + i);
}
