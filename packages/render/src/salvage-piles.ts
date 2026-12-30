import type { SalvageDroneSceneState } from "./salvage-drones";
import { sameLoad, wasSetDown } from "./tractor/way";
import { answersPing } from "./sensor-ping/answers";
import { appearFades, canAppear } from "./appear-fade";
import { lateFiles } from "./late-files";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { readDebris } from "@sidereal/content/salvage-debris";
import type { ShipKitSlot } from "@sidereal/content/ship-kit";
import type { ShipThemeId } from "@sidereal/content/ship-prefab";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import "./gltf2-loader";
import { setMeshRole } from "./mesh-roles";
import type { LooseCrate } from "./mining/loose-crates";
import { buildWhenQuiet } from "./shader-keeping";
import { roleSlotMaterial, slotOfMaterialName } from "./prefab-ship/materials";
import { composeDebris } from "./salvage-debris";
import { outline, rectangle } from "./ship-lamps/shadow-outlines";
import type { LampBlocker, LampOutline } from "./ship-lamps/types";

/** What a lost ship or fallen body leaves behind in the world. */
export interface SalvagePileSceneState {
  id: string;
  x: number;
  y: number;
  /** Colours of the ship it came from. */
  theme: string;
  /** What was destroyed (`@sidereal/content/salvage-debris`). */
  debris: string;
  /** On its way to a ship: where to, and how long this takes in all. */
  pull?: {
    x: number;
    y: number;
    seconds: number;
    /** By a line thrown from a door, not by a beam. */
    line?: true;
  };
  /** Ore that a mining laser cut off, or a crate that was in a rock: `./mining/finds` draws these. */
  find?: "ore" | "crate";
  /** Public original rock id when the observer may weigh loose ore. */
  oreRock?: string;
  /** The crate has been opened. */
  open?: boolean;
  /** A crate of a hold that floats here, let go by hand. */
  crate?: LooseCrate;
  /** True when lying on a ship or station deck (ship-local metres); false/omitted in space. */
  local?: boolean;
}
/** With the id of a pile: where the ship's beam that has it comes from. */
const BEAM = "ship-beam:";
const MODEL = "/assets/ship-objects/salvage-r002/debris.glb";
/** At the height of a body in a suit. */
const HEIGHT_M = 0.9;
const DECK_SCALE = 0.55;
const MAX_PILES = 16;
const MAX_FINDS = 64;
/** So long after a ship went to pieces its wreck is new (ms). */
const NEW_MS = 1000;
/** Its wreck lies this near to its hull (m). */
const WRECK_M = 5;

const themeOf = (id: string): ShipThemeId =>
  Object.hasOwn(SHIP_THEMES, id) ? (id as ShipThemeId) : "federation";

interface Shape {
  slot: ShipKitSlot;
  positions: number[];
  normals: number[];
  indices: number[];
}
interface Shown {
  id: string;
  x: number;
  y: number;
  theme: ShipThemeId;
  debris: string;
  find?: "ore" | "crate";
  /** Public original rock id when the observer may weigh loose ore. */
  oreRock?: string;
  /** The theme as it was sent: for ore the look of its vein. */
  look: string;
  open: boolean;
  crate?: LooseCrate;
  local: boolean;
  /** Not where the server has it yet. */
  moving: boolean;
  /** When it came into sight, by the clock of the page (ms). */
  born: number;
  /** It fades in or out (`./appear-fade`), and is drawn by itself for so long. */
  fading?: boolean;
  /** Out of sight: nobody can find it any more. */
  leaving?: boolean;
  shadow?: LampOutline;
  /** A beam or a drone has it. */
  taken?: boolean;
  /** In a beam that leads it round the hull: its height in the scene, and how it is turned. */
  h?: number;
  turn?: number;
  /** Less than 1 while its crate takes it in. */
  size?: number;
  /** Seconds in the beam of a ship, and where that comes from. */
  pulled: number;
  from?: { x: number; y: number };
}
/** Piles that are one mesh for each colour: all that lie still in one livery, or one in a beam. */
interface Heap {
  key: string;
  root: TransformNode;
  x: number;
  y: number;
  meshes: Mesh[];
}

/** At most nine draws for all piles of one livery that lie still, and as many for each that moves.
 * Nothing is loaded before there is one. */
export function createSalvagePiles(scene: Scene, changed: () => void) {
  const shown = new Map<string, Shown>(),
    heaps = new Map<string, Heap>(),
    placed = new Map<
      string,
      { id: string; x: number; y: number; z: number; radius: number }
    >(),
    at = { x: 0, y: 0 },
    deckPos = new Vector3(),
    deckRot = new Quaternion();
  let asset: AssetContainer | undefined,
    pieces: Map<string, Shape[]> | undefined,
    disposed = false;
  async function load() {
    const loaded = await LoadAssetContainerAsync(MODEL, scene);
    if (disposed) return loaded.dispose();
    asset = loaded;
    pieces = new Map();
    for (const mesh of loaded.meshes) {
      const slot = slotOfMaterialName(mesh.material?.name),
        found = mesh.getVerticesData(VertexBuffer.PositionKind);
      if (!slot || !found) continue;
      const world = mesh.computeWorldMatrix(true),
        name = mesh.name.split("_primitive")[0]!,
        indices = [...mesh.getIndices()!];
      // The loader mirrors the right-handed file, which turns its triangles to
      // the side that the scene shows. Without that they are turned here.
      if (world.determinant() > 0)
        for (let i = 0; i < indices.length; i += 3)
          [indices[i], indices[i + 1]] = [indices[i + 1]!, indices[i]!];
      const shape = { slot, positions: [], normals: [], indices };
      append(
        shape,
        found,
        mesh.getVerticesData(VertexBuffer.NormalKind)!,
        world,
      );
      pieces.set(name, [...(pieces.get(name) ?? []), shape]);
    }
  }
  function build(piles: readonly Shown[], x: number, y: number): Mesh[] {
    const slots = new Map<ShipKitSlot, Shape>();
    for (const pile of piles) {
      const k = pile.local ? DECK_SCALE : 1;
      const edges: number[] = [];
      const place = pile.local
        ? Matrix.Identity()
        : Matrix.Translation(pile.x - x, 0, y - pile.y);
      for (const { piece, at, turn, scale } of composeDebris(
        readDebris(pile.debris),
        sameLoad(pile.id),
        (id) => pieces!.get(id)!.reduce((n, s) => n + s.indices.length / 3, 0),
      )) {
        const world = Matrix.Compose(
          new Vector3(scale * k, scale * k, scale * k),
          Quaternion.FromEulerAngles(...turn),
          new Vector3(at[0] * k, at[1] * k, at[2] * k),
        ).multiply(place);
        let x0 = Infinity,
          z0 = Infinity,
          x1 = -Infinity,
          z1 = -Infinity;
        for (const { slot, positions, normals, indices } of pieces!.get(
          piece,
        )!) {
          let to = slots.get(slot);
          if (!to)
            slots.set(
              slot,
              (to = { slot, positions: [], normals: [], indices: [] }),
            );
          const first = to.positions.length / 3;
          append(to, positions, normals, world);
          for (const i of indices) to.indices.push(first + i);
          // Keep a footprint per broken part in the pile's own frame.
          if (!pile.local)
            for (let j = first * 3; j < to.positions.length; j += 3) {
              const px = to.positions[j]! - (pile.x - x),
                pz = to.positions[j + 2]! - (y - pile.y);
              x0 = Math.min(x0, px);
              x1 = Math.max(x1, px);
              z0 = Math.min(z0, pz);
              z1 = Math.max(z1, pz);
            }
        }
        if (x1 > x0) rectangle(edges, x0, z0, x1, z1);
      }
      if (edges.length) pile.shadow = outline(edges);
    }
    return [...slots.values()].map((shape) => solid(shape, piles[0]!.theme));
  }
  function solid({ slot, ...shape }: Shape, theme: ShipThemeId) {
    const mesh = canAppear(
        setMeshRole(new Mesh(`salvage-${slot}`, scene), "cargo"),
      ),
      data = new VertexData();
    data.positions = shape.positions;
    data.normals = shape.normals;
    data.indices = shape.indices;
    data.applyToMesh(mesh);
    mesh.material = roleSlotMaterial(scene, theme, slot, "hull");
    mesh.receiveShadows = true;
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    return mesh;
  }
  /** One triangle: the first wreck needs its shader in the middle of a fight. */
  let first: Mesh | undefined;
  const forget = buildWhenQuiet(scene, () => {
    first ??= solid(
      {
        slot: "primary",
        positions: [0, 0, 0, 1, 0, 0, 0, 0, 1],
        normals: [0, 1, 0, 0, 1, 0, 0, 1, 0],
        indices: [0, 1, 2],
      },
      "federation",
    );
    first.setEnabled(false);
    return [first];
  });
  const fades = appearFades(scene),
    /** Wrecks of ships that were there until now. */
    atOnce = new Set<string>();
  const drop = (heap: Heap) => heap.root.dispose();
  function leave(pile: Shown) {
    const lone = heaps.get(`pile:${pile.id}`);
    if (
      !fades ||
      fades.still ||
      pile.local ||
      pile.taken ||
      (!pile.find && !pieces)
    )
      return shown.delete(pile.id);
    pile.leaving = pile.fading = true;
    if (lone) fades.leave(lone.root, () => gone(pile));
  }
  function gone(pile: Shown) {
    if (shown.get(pile.id) === pile) shown.delete(pile.id);
    heaps.get(`pile:${pile.id}`)?.root.setEnabled(false);
  }
  function draw(deck?: { matrix: Matrix; floorY: number }) {
    const wanted = new Map<string, Shown[]>();
    for (const pile of shown.values()) {
      if (pile.find || (pile.local && !deck)) continue;
      const id = pile.local
        ? `deck:${pile.id}`
        : pile.moving || pile.fading
          ? `pile:${pile.id}`
          : `livery:${pile.theme}`;
      wanted.set(id, [...(wanted.get(id) ?? []), pile]);
    }
    let other = false;
    for (const [id, heap] of heaps)
      if (!wanted.has(id)) {
        drop(heap);
        heaps.delete(id);
        other = true;
      }
    for (const [id, piles] of wanted) {
      const key = piles
          .map((p) =>
            [
              p.id,
              p.debris,
              p.local ? "d" : "s",
              ...(p.moving || p.fading || p.local ? [] : [p.x, p.y]),
            ].join("|"),
          )
          .join(";"),
        first = piles[0]!;
      let heap = heaps.get(id);
      if (heap?.key !== key) {
        if (heap) drop(heap);
        const { x, y } = first;
        const root = answersPing(
          new TransformNode(`salvage:${id}`, scene),
          "wreck",
        );
        heap = { key, root, x, y, meshes: build(piles, x, y) };
        for (const mesh of heap.meshes) mesh.parent = root;
        heaps.set(id, heap);
        if (first.leaving) fades?.leave(root, () => gone(first));
        else if (first.fading) fades?.arrive(root);
        other = true;
      }
      if (first.local && deck) {
        const mat = Matrix.Translation(
          first.x,
          deck.floorY + 0.18,
          -first.y,
        ).multiply(deck.matrix);
        mat.decompose(undefined, deckRot, deckPos);
        heap.root.position.copyFrom(deckPos);
        heap.root.rotationQuaternion = (
          heap.root.rotationQuaternion ?? new Quaternion()
        ).copyFrom(deckRot);
      } else {
        const { x, y } = first.moving || first.fading ? first : heap;
        heap.root.rotationQuaternion = null;
        heap.root.position.set(x - at.x, first.h ?? HEIGHT_M, at.y - y);
        heap.root.scaling.setAll(first.size ?? 1);
        if (first.turn !== undefined)
          heap.root.rotationQuaternion = Quaternion.RotationAxis(
            Vector3.UpReadOnly,
            first.turn,
          );
        // All of it is there: from the next picture on it lies with the others.
        if (first.fading && !fades?.fades(heap.root)) first.fading = false;
      }
    }
    if (other) changed();
  }
  let loading = false;
  return {
    /** The piles as they are drawn now. */
    *ids() {
      for (const { id, leaving } of shown.values()) if (!leaving) yield id;
    },
    /** A ship is gone from this place in the world. Did it leave a wreck there just now? That one does not
     * fade in: the ship went to pieces and did not fly out of sight. */
    wreckAt(
      piles: readonly SalvagePileSceneState[],
      { x, y }: { x: number; y: number },
      radius: number,
    ) {
      const now = performance.now();
      for (const pile of piles) {
        if (pile.find || pile.local) continue;
        if (Math.hypot(pile.x - x, pile.y - y) > radius + WRECK_M) continue;
        const known = shown.get(pile.id);
        if (known && now - known.born > NEW_MS) continue;
        if (!known) atOnce.add(pile.id);
        return true;
      }
      return false;
    },
    *finds() {
      for (const pile of shown.values())
        if (pile.find && !pile.leaving)
          yield pile as Shown & { find: "ore" | "crate" };
    },
    /** The middle of a pile as it is drawn now, which is a little behind the server. */
    place(id: string, out: Vector3) {
      const beam = id.startsWith(BEAM),
        pile = shown.get(beam ? id.slice(BEAM.length) : id);
      if (!pile || pile.leaving) return false;
      if (beam) {
        if (!pile.from) return false;
        out.set(pile.from.x - at.x, 1.4, at.y - pile.from.y);
        return true;
      }
      if (pile.local) {
        const hit = placed.get(pile.id);
        if (!hit) return false;
        out.set(hit.x, hit.y, hit.z);
        return true;
      }
      out.set(pile.x - at.x, pile.h ?? HEIGHT_M, at.y - pile.y);
      return true;
    },
    update(
      piles: readonly SalvagePileSceneState[],
      origin: { x: number; y: number },
      dt: number,
      deck?: { matrix: Matrix; floorY: number },
      /** Those that a drone is out for. */
      fetched?: ReadonlyMap<string, SalvageDroneSceneState>,
      /** Those that a tractor beam leads on a way of their own (`./tractor`). */
      lifted?: (id: string) =>
        | {
            x: number;
            y: number;
            h: number;
            turn: number;
            size: number;
            /** From the foot of a heap to its middle. */
            foot: number;
          }
        | undefined,
    ) {
      placed.clear();
      if (!piles.length && !shown.size && !heaps.size) return;
      at.x = origin.x;
      at.y = origin.y;
      if (!loading && piles.some(({ find }) => !find)) {
        loading = true;
        void load().catch((error) => {
          console.warn("salvage unavailable", error);
          lateFiles.ask(MODEL, () => (loading = false));
        });
      }
      const far = (p: SalvagePileSceneState) =>
          p.local ? 0 : Math.hypot(p.x - origin.x, p.y - origin.y),
        nearest = (all: readonly SalvagePileSceneState[], most: number) =>
          all.length > most
            ? [...all].sort((a, b) => far(a) - far(b)).slice(0, most)
            : all,
        near = [
          ...nearest(
            piles.filter(({ find }) => !find),
            MAX_PILES,
          ),
          ...nearest(
            piles.filter(({ find }) => find),
            MAX_FINDS,
          ),
        ];
      for (const [id, pile] of shown)
        if (!pile.leaving && !near.some((other) => other.id === id))
          // The views of ore and of crates fade theirs.
          if (pile.find) shown.delete(id);
          else leave(pile);
      // The server moves a pile in the beam a few times a second.
      const follow = 1 - Math.exp(-dt * 6);
      for (const {
        id,
        x: restX,
        y: restY,
        theme,
        debris,
        pull,
        local: lies = false,
        find,
        oreRock,
        open = false,
        crate,
      } of near) {
        // What a beam takes from the deck is drawn as what it brings from outside.
        const led = lifted?.(id),
          local = lies && !led;
        let x = restX,
          y = restY;
        let pile = shown.get(id);
        if (pile?.leaving) {
          pile.leaving = false;
          const lone = heaps.get(`pile:${id}`);
          if (lone) fades?.arrive(lone.root);
        }
        if (!pile || pile.local !== local)
          shown.set(
            id,
            (pile = {
              id,
              x,
              y,
              theme: "federation",
              look: theme,
              open,
              debris,
              local,
              moving: false,
              born: performance.now(),
              fading:
                !!fades &&
                !fades.still &&
                !local &&
                !find &&
                !wasSetDown(id) &&
                !atOnce.has(id),
              pulled: 0,
            }),
          );
        pile.theme = themeOf(theme);
        pile.debris = debris;
        pile.find = local ? undefined : find;
        pile.oreRock = oreRock;
        pile.look = theme;
        pile.open = open;
        pile.crate = crate;
        pile.from = local ? undefined : pull;
        pile.taken = !!pile.from || !!fetched?.has(id);
        pile.pulled = !local && pull ? pile.pulled + dt : 0;
        if (!local && pull) {
          // Slowly at first. The server says when it is in.
          const way = Math.min(1, pile.pulled / pull.seconds) ** 1.5;
          x += (pull.x - x) * way;
          y += (pull.y - y) * way;
        }
        // A crate stands on its foot, a heap hangs at its middle.
        pile.h = led && led.h + (find ? 0 : led.foot);
        // Settle the floating pile under the claws during gather. The first
        // timed carry point is at deck height, including on reduced motion.
        const pickup = fetched?.get(id);
        if (!led && pickup && !pickup.route && pickup.shipId) {
          const span = Number(pickup.departMicros - pickup.arriveMicros);
          const elapsed = Date.now() * 1000 - Number(pickup.arriveMicros);
          if (span > 0 && elapsed >= 0) {
            const t = Math.min(1, elapsed / span);
            pile.h =
              HEIGHT_M + ((find ? 0 : 0.45) - HEIGHT_M) * t * t * (3 - 2 * t);
          }
        }
        pile.turn = led?.turn;
        pile.size = led?.size;
        if (led) {
          pile.taken = pile.moving = true;
          pile.x = led.x;
          pile.y = led.y;
          placed.set(id, {
            ...{ id, x: led.x - at.x, y: led.h, z: at.y - led.y },
            radius: 1.15,
          });
          continue;
        }
        pile.moving =
          (!local && !!pull) || Math.hypot(x - pile.x, y - pile.y) > 0.01;
        pile.x = pile.moving ? pile.x + (x - pile.x) * follow : x;
        pile.y = pile.moving ? pile.y + (y - pile.y) * follow : y;
        if (pile.local && deck) {
          Vector3.TransformCoordinatesFromFloatsToRef(
            pile.x,
            deck.floorY + 0.35,
            -pile.y,
            deck.matrix,
            deckPos,
          );
          placed.set(id, {
            id,
            x: deckPos.x,
            y: deckPos.y,
            z: deckPos.z,
            radius: 0.65,
          });
        } else if (!pile.local) {
          placed.set(id, {
            id,
            x: pile.x - at.x,
            y: pile.h ?? HEIGHT_M,
            z: at.y - pile.y,
            radius: 1.15,
          });
        }
      }
      atOnce.clear();
      if (pieces) draw(deck);
    },
    *shadows(): Generator<LampBlocker> {
      for (const pile of shown.values()) {
        if (!pile.shadow || pile.local || pile.find) continue;
        const root = heaps.get("pile:" + pile.id)?.root,
          scale = root && fades ? fades.share(root) : 1;
        if (scale > 0)
          yield {
            outline: pile.shadow,
            x: pile.x - at.x,
            z: at.y - pile.y,
            cos: 1,
            sin: 0,
            scale,
          };
      }
    },
    worldPositions() {
      return [...placed.values()];
    },
    dispose() {
      disposed = true;
      forget();
      first?.dispose();
      heaps.forEach(drop);
      heaps.clear();
      asset?.dispose();
    },
  };
}
const point = new Vector3();
function append(
  to: Shape,
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  world: Matrix,
) {
  for (let i = 0; i < positions.length; i += 3) {
    Vector3.TransformCoordinatesFromFloatsToRef(
      positions[i]!,
      positions[i + 1]!,
      positions[i + 2]!,
      world,
      point,
    );
    to.positions.push(point.x, point.y, point.z);
    Vector3.TransformNormalFromFloatsToRef(
      normals[i]!,
      normals[i + 1]!,
      normals[i + 2]!,
      world,
      point,
    );
    point.normalize();
    to.normals.push(point.x, point.y, point.z);
  }
}
