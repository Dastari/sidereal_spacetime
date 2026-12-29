/**
 * Looking at things on a station (#727): the outline of what is selected, and the
 * picture for the details window. Furniture, drones, cameras, machines and people share
 * one pick, and only what the picture shows at that point is found (#916). The
 * cursor itself outlines only what has an action in its tooltip. Nothing is drawn
 * for it while nothing is outlined.
 */
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { Ray } from "@babylonjs/core/Culling/ray";
import { POINTER_M } from "@sidereal/sim/object-actions";
import {
  readStationThingId,
  stationThingId,
} from "@sidereal/content/station-things";
import {
  createComponentPreview,
  prepareComponentPreview,
} from "../component-preview";
import { createSight } from "../in-sight";
import { createDistanceTest } from "../combat-pick";
import { createSeenOutline } from "../seen-outline";
import {
  followingProxy,
  markPointed,
  hiddenProxy,
  proxyPortrait,
} from "../prefab-ship-interaction";
import type { CameraPart } from "../station-cameras/models";
import type { DronePart } from "../station-drones/view";
import { still } from "../station-shops/bake";
import type { StationRayPoint } from "./cursor";
import type { ObjectBounds } from "../object-on-screen";
import { outlinedIndices, type StationThingShape } from "./things";
import type { StationInspectModel } from "./inspect-model";
import type { StationVessel } from "./vessel";

type Portrait = ReturnType<typeof createComponentPreview>;
interface Sources {
  vessel(): StationVessel | undefined;
  /** The player walks aboard a ship that is drawn. The ship finds its own parts;
   * the production lines built there are found here, as on a station (#1536). */
  aboard?(): boolean;
  /** Deck row the player stands on. */
  deckId(): string | undefined;
  drones: {
    cursor(
      from: Vector3,
      along: Vector3,
    ): { id: string; at: number } | undefined;
    parts(id: string): readonly DronePart[] | undefined;
  };
  crew():
    | {
        standing(): { id: string; x: number; y: number; z: number }[];
        body(id: string): { crew: { root: TransformNode } } | undefined;
      }
    | undefined;
  machines(): { id: string; meshes: readonly Mesh[] }[];
  /** Loose floor items visible on the current station deck (#742). */
  groundItems?(): {
    id: string;
    root: TransformNode;
    meshes: readonly Mesh[];
  }[];
  /** Single belts and crates on drawn production lines (#742). */
  beltOrCrate?: {
    pick(
      ray: Ray,
      maxAt: number,
    ): { sort: "belt" | "crate"; id: string; at: number } | undefined;
    /** The large crates at the ends of the lines (#1732). */
    stores(): readonly string[];
    pickStore(ray: Ray, maxAt: number): { id: string; at: number } | undefined;
    model(
      sort: "belt" | "crate" | "store",
      id: string,
      into: Matrix,
    ): StationInspectModel | undefined;
  };
  /** A window is under the cursor, or the weapon is up. */
  blocked(): boolean;
  /** The weapon is up and no window is in the way: the cursor aims. */
  aiming?(): boolean;
  /** The tooltip would show an action of this thing if the cursor were on it. */
  offers(id: string): boolean;
  /** What was selected is out of sight. */
  onLost(): void;
  /** Another outline is drawn, or none. */
  onChange(): void;
}
/** A person as the cursor meets them, metres. */
const BODY = { radiusM: 0.32, heightM: 1.8 };
/** The world moves under a cursor at rest, so it is asked again this often. */
const AGAIN_MS = 150;
/** Between two lockers there is a gap: the hover stays this long after a thing. */
const HOLD_MS = 140;
/** Something selected may be hidden this long, while somebody passes by. */
const LOST_MS = 700;
/** Only what is this near the player has something to offer to the cursor. */
const HOVER_M = POINTER_M + 0.6;
/** People, drones and cameras are met by a plain shape: what is drawn may lie
 * this much before the middle of it. The arm of a camera reaches over its head. */
const BODY_SLACK_M = { person: 0.4, drone: 0.9, camera: 0.7 };
/** The lid of a large crate is not flat: its box may begin this much before it. */
const STORE_SLACK_M = 0.15;
/** Spent in a frame on the first look at what stands in new rooms. */
const FIRST_LOOK_MS = 3;

interface Outlined {
  id: string;
  meshes: readonly Mesh[];
  /** What it was made from: another one is drawn when that changes. */
  from: unknown;
  portrait?: () => Portrait | undefined;
  dispose(): void;
}

/** Three corners of each triangle and a colour for it, as pictures want them.
 * `turned`: furniture faces away from where pictures are taken, so it turns. */
function flatPose(
  parts: {
    positions: ArrayLike<number>;
    indices: ArrayLike<number>;
    color(corner: number): readonly number[];
  }[],
  turned = false,
) {
  const size = parts.reduce((sum, { indices }) => sum + indices.length, 0),
    positions = new Float32Array(size * 3),
    colors = new Float32Array(size);
  let at = 0;
  for (const { positions: p, indices, color } of parts)
    for (let i = 0; i < indices.length; i++, at++) {
      for (let k = 0; k < 3; k++)
        positions[at * 3 + k] =
          p[indices[i]! * 3 + k]! * (turned && k !== 1 ? -1 : 1);
      if (at % 3 === 0) colors.set(color(indices[i]!).slice(0, 3), at);
    }
  return { positions, colors, update: () => false, revision: 1 };
}

/** World to the frame of a node. */
const within = (node: TransformNode) =>
  Matrix.Invert(node.computeWorldMatrix(true));
/** Cells along each edge of a triangle that carries a small picture. */
const CELLS = 32;
/** A face is a few pixels on two triangles: cut them up and colour each bit. */
function pictured(data: VertexData, texture?: BaseTexture | null) {
  const { positions: p, indices, uvs } = data,
    // Kept beside the texture: reading one back would stop the frame.
    picture = (
      texture?.metadata as
        { pixels?: { size: number; rgba: Uint8Array } } | undefined
    )?.pixels;
  if (!p || !indices || !uvs || !picture || indices.length > 60)
    return undefined;
  const positions: number[] = [],
    colors: number[][] = [];
  const { size, rgba } = picture;
  const pixel = (u: number, v: number) => {
    const cell = (value: number) =>
        Math.min(size - 1, Math.max(0, Math.floor(value * size))),
      i = (cell(v) * size + cell(u)) * 4;
    return [0, 1, 2].map((k) => (rgba[i + k]! / 255) ** 2.2);
  };
  for (let t = 0; t < indices.length; t += 3) {
    const corners = [indices[t]!, indices[t + 1]!, indices[t + 2]!];
    const mix = (from: ArrayLike<number>, n: number, a: number, b: number) =>
      Array.from({ length: n }, (_, k) =>
        [CELLS - a - b, a, b].reduce(
          (sum, share, c) => sum + (from[corners[c]! * n + k]! * share) / CELLS,
          0,
        ),
      );
    for (let a = 0; a < CELLS; a++)
      for (let b = 0; a + b < CELLS; b++)
        for (const bit of [
          [a, b, a + 1, b, a, b + 1],
          [a + 1, b, a + 1, b + 1, a, b + 1],
        ]) {
          if (bit[2]! + bit[3]! > CELLS) continue;
          for (let c = 0; c < 6; c += 2)
            positions.push(...mix(p, 3, bit[c]!, bit[c + 1]!));
          const [u, v] = mix(
            uvs,
            2,
            (bit[0]! + bit[2]! + bit[4]!) / 3,
            (bit[1]! + bit[3]! + bit[5]!) / 3,
          );
          colors.push(pixel(u!, v!));
        }
  }
  return {
    positions,
    indices: positions.slice(0, positions.length / 3).map((_, i) => i),
    color: (corner: number) => colors[Math.floor(corner / 3)]!,
  };
}

export function createStationInspector(
  scene: Scene,
  canvas: HTMLCanvasElement,
  shipRoot: TransformNode,
  sources: Sources,
) {
  prepareComponentPreview(scene);
  const outline = createSeenOutline(scene),
    sight = createSight(scene),
    reach = createDistanceTest(),
    ray = Ray.Zero(),
    identity = Matrix.Identity();
  let hovered: Outlined | undefined,
    selected: Outlined | undefined,
    hoverId: string | undefined,
    selectedId: string | undefined,
    /** The camera under the cursor. It has no action, so it is outlined only
     * while the player aims (#949). */
    camera: { id: string; broken: boolean } | undefined,
    aimedId: string | undefined,
    pointer: { x: number; y: number } | undefined,
    moved = false,
    asked = -Infinity,
    /** When the cursor was last on what is hovered, and when the selected thing
     * was last to be seen. */
    met = 0,
    seenAt: number | undefined;

  function bodyAt(
    [x, y, z]: StationRayPoint,
    [dx, dy, dz]: StationRayPoint,
    at: { x: number; y: number; z: number },
  ) {
    const flat = dx * dx + dy * dy,
      way = flat && ((at.x - x) * dx + (at.y - y) * dy) / flat,
      high = z + dz * way - at.z;
    return way > 0 &&
      Math.hypot(x + dx * way - at.x, y + dy * way - at.y) < BODY.radiusM &&
      high > 0 &&
      high < BODY.heightM
      ? way
      : undefined;
  }
  /** The line under a point of the page. */
  function rayAt(clientX: number, clientY: number) {
    const camera = scene.activeCamera;
    if (!camera) return undefined;
    const rect = canvas.getBoundingClientRect(),
      engine = scene.getEngine(),
      scaling = engine.getHardwareScalingLevel();
    scene.createPickingRayToRef(
      ((clientX - rect.left) / (rect.width || 1)) *
        engine.getRenderWidth() *
        scaling,
      ((clientY - rect.top) / (rect.height || 1)) *
        engine.getRenderHeight() *
        scaling,
      identity,
      ray,
      camera,
    );
    ray.direction.normalize();
    return ray;
  }
  /** A camera on the wall that the picture shows at a point. */
  function cameraAt(clientX: number, clientY: number) {
    const cameras = sources.vessel()?.cameras,
      line = cameras && rayAt(clientX, clientY),
      hit = line && cameras.cursor(line.origin, line.direction);
    return hit &&
      hit.at < sight(line!.origin, line!.direction).at + BODY_SLACK_M.camera
      ? hit
      : undefined;
  }
  /** Babylon's own test takes the centre in the space of the mesh. */
  const near = (mesh: Mesh) => {
    if (!mesh.isEnabled()) return false;
    // No camera draws it, so nobody else keeps its place up to date.
    mesh.computeWorldMatrix();
    const { centerWorld, radiusWorld } = mesh.getBoundingInfo().boundingSphere,
      to = centerWorld.subtract(ray.origin),
      along = Math.max(0, Vector3.Dot(to, ray.direction));
    return to.lengthSquared() - along * along < radiusWorld * radiusWorld;
  };
  const machinesUnder = () =>
    sources
      .machines()
      .flatMap(({ id, meshes }) =>
        meshes.some(near) ? [stationThingId("machine", id)] : [],
      );
  /** The machines of a line are drawn as one (#1402), and as light for the aim:
   * each is found by its own surface, which nothing draws but which moves with it. */
  function offerMachines(
    surfaceAt: number,
    best: () => number,
    offer: (id: string, at: number | undefined, slackM: number) => void,
  ) {
    for (const { id, meshes } of sources.machines())
      for (const mesh of meshes)
        if (mesh.isEnabled())
          offer(
            stationThingId("machine", id),
            reach(
              mesh,
              ray.origin,
              ray.direction,
              Math.min(best(), surfaceAt + 0.01),
            ),
            0.01,
          );
  }
  const offeredStore = () =>
    !!sources.beltOrCrate
      ?.stores()
      .some((id) => sources.offers(stationThingId("store", id)));
  /** The part of a production line that the picture shows aboard a ship. */
  function lineAt(hovering: boolean) {
    if (hovering && !machinesUnder().some(sources.offers) && !offeredStore())
      return undefined;
    const surface = sight(ray.origin, ray.direction);
    if (!surface.mesh) return undefined;
    let id: string | undefined,
      best = Infinity;
    offerMachines(
      surface.at,
      () => best,
      (candidate, at, slackM) => {
        if (at !== undefined && at < best && at < surface.at + slackM)
          [id, best] = [candidate, at];
      },
    );
    const store = sources.beltOrCrate?.pickStore(
      ray,
      Math.min(best, surface.at + STORE_SLACK_M),
    );
    if (store) [id, best] = [stationThingId("store", store.id), store.at];
    if (hovering) return id && sources.offers(id) ? id : undefined;
    const part = sources.beltOrCrate?.pick(
      ray,
      Math.min(best, surface.at + 0.15),
    );
    return part && part.at < best ? stationThingId(part.sort, part.id) : id;
  }
  /** What the picture shows at a point. `hovering`: only what has an action in
   * its tooltip, and the rest is not even looked at. */
  function pickAt(
    clientX: number,
    clientY: number,
    hovering = false,
  ): string | undefined {
    const vessel = sources.vessel();
    if (!(vessel || sources.aboard?.()) || !rayAt(clientX, clientY))
      return undefined;
    if (!vessel) return lineAt(hovering);
    const { origin, direction } = ray,
      look = vessel.thingAt(shipRoot, sources.deckId(), origin, direction);
    if (!look) return undefined;
    const { station } = vessel,
      { decks } = station.station,
      // Rooms in view of the decks below too: one looks down into them.
      staff = vessel.staff.flatMap((person) => {
        const id = stationThingId("staff", person.id);
        // Nobody is met before their body is there.
        const floor = decks.get(person.deck);
        if (!floor || !station.rooms.visible.has(person.room) || !sourceOf(id))
          return [];
        const z = floor.elevationM - look.elevationM,
          at = bodyAt(look.from, look.along, { ...person, z });
        return at === undefined ? [] : [{ id, at }];
      }),
      groundList = sources.groundItems?.() ?? [],
      groundUnder = () =>
        groundList.flatMap(({ id, meshes }) =>
          meshes.some(near) ? [`ground:${id}`] : [],
        );
    if (
      hovering &&
      !staff.some(({ id }) => sources.offers(id)) &&
      !look.passes(HOVER_M, sources.offers) &&
      !machinesUnder().some(sources.offers) &&
      !offeredStore() &&
      !groundUnder().some(sources.offers)
    )
      return undefined;
    const surface = sight(origin, direction),
      hit = look.pick(surface.at);
    let id = hit?.thing.id,
      best = hit?.at ?? Infinity;
    const offer = (
      candidate: string,
      at: number | undefined,
      slackM: number,
    ) => {
      if (at !== undefined && at < best && at < surface.at + slackM)
        [id, best] = [candidate, at];
    };
    const groundHit =
      surface.mesh &&
      groundList.find(({ meshes }) =>
        (meshes as readonly unknown[]).includes(surface.mesh),
      );
    if (groundHit) offer(`ground:${groundHit.id}`, surface.at, 0.01);
    offerMachines(surface.at, () => best, offer);
    const store = sources.beltOrCrate?.pickStore(
      ray,
      Math.min(best, surface.at + STORE_SLACK_M),
    );
    if (store)
      offer(stationThingId("store", store.id), store.at, STORE_SLACK_M);
    if (!hovering) {
      // Inspect-only sources (never outlined on hover, no tooltip actions):
      // shop/armoury goods and single production-line belts/crates (#742).
      const good = vessel.pickGood?.(ray, Math.min(best, surface.at + 0.12));
      if (good) offer(stationThingId("good", good.id), good.at, 0.12);
      const beltCrate = sources.beltOrCrate?.pick(
        ray,
        Math.min(best, surface.at + 0.15),
      );
      if (beltCrate)
        offer(stationThingId(beltCrate.sort, beltCrate.id), beltCrate.at, 0.15);
    }
    const drone = sources.drones.cursor(origin, direction);
    if (drone)
      offer(stationThingId("drone", drone.id), drone.at, BODY_SLACK_M.drone);
    const eye = vessel.cameras.cursor(origin, direction);
    if (eye)
      offer(stationThingId("camera", eye.id), eye.at, BODY_SLACK_M.camera);
    for (const person of sources.crew()?.standing() ?? [])
      offer(
        stationThingId("person", person.id),
        sources.crew()?.body(person.id) &&
          bodyAt(look.from, look.along, {
            ...person,
            z: person.z - look.elevationM,
          }),
        BODY_SLACK_M.person,
      );
    for (const { id, at } of staff) offer(id, at, BODY_SLACK_M.person);
    const meant = servedAt(id);
    return hovering && meant && !sources.offers(meant) ? undefined : meant;
  }

  /** Person, counter and kiosk are one thing: who serves is meant, not the
   * whole kiosk with its roof (#915). */
  function servedAt(id: string | undefined) {
    const vessel = sources.vessel(),
      person = id && vessel?.staff.find(({ kiosk }) => kiosk === id);
    if (!person) return id;
    const staff = stationThingId("staff", person.id);
    return sourceOf(staff) ? staff : id;
  }

  /** What a station thing is made of now; the same object while it stays. */
  function sourceOf(id: string): unknown {
    const vessel = sources.vessel();
    if (!vessel && !sources.aboard?.()) return undefined;
    if (vessel && id.startsWith("ground:")) {
      const gid = id.slice("ground:".length);
      return sources.groundItems?.().find((g) => g.id === gid)?.meshes[0];
    }
    const read = readStationThingId(id);
    if (!read) return undefined;
    switch (read.sort) {
      case "machine":
        return sources.machines().find((m) => m.id === read.id)?.meshes[0];
      case "belt":
      case "crate":
      case "store":
        return sources.beltOrCrate?.model(read.sort, read.id, within(shipRoot))
          ? read.id
          : undefined;
    }
    if (!vessel) return undefined;
    switch (read.sort) {
      case "drone":
        return sources.drones.parts(read.id);
      case "camera":
        return vessel.cameras.parts(read.id);
      case "person":
        return sources.crew()?.body(read.id)?.crew;
      case "staff":
        return vessel.staff.some(
          (p) => p.id === read.id && vessel.station.rooms.visible.has(p.room),
        )
          ? vessel.staffBody(read.id)?.meshes[0]
          : undefined;
      case "good":
        return vessel.goodModel?.(read.id, within(shipRoot))
          ? read.id
          : undefined;
      default:
        return vessel.station.thing(id)?.shape;
    }
  }
  function proxyModel(
    id: string,
    from: unknown,
    model: StationInspectModel,
  ): Outlined {
    const mesh = new Mesh("station-inspect-outlined", scene),
      positions: number[] = [],
      indices: number[] = [];
    let base = 0;
    for (const part of model.parts) {
      for (let i = 0; i < part.positions.length; i++)
        positions.push(part.positions[i]!);
      for (let i = 0; i < part.indices.length; i++)
        indices.push(part.indices[i]! + base);
      base += part.positions.length / 3;
    }
    const data = new VertexData();
    data.positions = Float32Array.from(positions);
    data.indices = Uint32Array.from(indices);
    data.applyToMesh(mesh);
    hiddenProxy(mesh, shipRoot);
    let portrait: Portrait | undefined;
    return {
      id,
      from,
      meshes: [mesh],
      portrait: () =>
        (portrait ??= createComponentPreview(
          scene,
          flatPose(
            model.parts.map((part) => ({
              positions: part.positions,
              indices: part.indices,
              color: (corner: number) =>
                part.colors
                  ? [
                      part.colors[corner * 4]!,
                      part.colors[corner * 4 + 1]!,
                      part.colors[corner * 4 + 2]!,
                    ]
                  : (part.tint ?? [0.5, 0.52, 0.56]),
            })),
          ),
        )),
      dispose: () => {
        portrait?.dispose();
        mesh.dispose();
      },
    };
  }
  /** People and machines: their own meshes, and a picture of this moment. */
  function live(
    id: string,
    from: unknown,
    all: readonly Mesh[],
    front: () => Matrix,
  ): Outlined {
    const meshes = all.filter(
      (mesh) =>
        mesh.isEnabled() &&
        mesh.isVisible &&
        mesh.getTotalVertices() > 0 &&
        !mesh.name.startsWith("remote-crew-label"),
    );
    let portrait: Portrait | undefined;
    return {
      id,
      from,
      meshes,
      portrait: () =>
        (portrait ??= createComponentPreview(scene, picture(meshes, front()))),
      dispose() {
        portrait?.dispose();
      },
    };
  }
  /** `front`: turns what is looked at towards the one who looks. */
  function picture(meshes: readonly Mesh[], front: Matrix) {
    return flatPose(
      meshes.flatMap((mesh) => {
        if (mesh.isDisposed()) return [];
        const data = still(mesh);
        if (!data.positions || !data.indices) return [];
        data.normals = null;
        data.transform(mesh.computeWorldMatrix(true).multiply(front));
        const material = mesh.material as {
          albedoColor?: Color3;
          emissiveColor?: Color3;
          albedoTexture?: BaseTexture | null;
        } | null;
        const drawn = pictured(data, material?.albedoTexture);
        if (drawn) return [drawn];
        const tint = material?.albedoColor,
          shine = material?.emissiveColor,
          own = data.colors;
        const base = [tint?.r ?? 0.4, tint?.g ?? 0.4, tint?.b ?? 0.4],
          light = [shine?.r ?? 0, shine?.g ?? 0, shine?.b ?? 0];
        return [
          {
            positions: data.positions,
            indices: data.indices,
            color: (corner: number) =>
              base.map((v, k) => v * (own?.[corner * 4 + k] ?? 1) + light[k]!),
          },
        ];
      }),
    );
  }
  function make(id: string): Outlined | undefined {
    const vessel = sources.vessel(),
      from = sourceOf(id);
    if (!from) return undefined;
    if (id.startsWith("ground:")) {
      const entry = sources
        .groundItems?.()
        .find((g) => g.id === id.slice("ground:".length));
      if (!entry) return undefined;
      return live(id, from, entry.meshes, () => within(entry.root));
    }
    const read = readStationThingId(id);
    if (!read) return undefined;
    if (
      read.sort === "belt" ||
      read.sort === "crate" ||
      read.sort === "store"
    ) {
      const model = sources.beltOrCrate?.model(
        read.sort,
        read.id,
        within(shipRoot),
      );
      return model && proxyModel(id, from, model);
    }
    if (read.sort === "machine")
      return live(
        id,
        from,
        sources.machines().find((m) => m.id === read.id)!.meshes,
        () => within(shipRoot),
      );
    // Aboard a ship nothing else is found here.
    if (!vessel) return undefined;
    if (read.sort === "good") {
      const model = vessel.goodModel?.(read.id, within(shipRoot));
      return model && proxyModel(id, from, model);
    }
    if (read.sort === "person")
      return live(
        id,
        from,
        (from as { root: TransformNode }).root
          .getChildMeshes(false)
          .filter((mesh): mesh is Mesh => mesh instanceof Mesh),
        () => within((from as { root: TransformNode }).root),
      );
    if (read.sort === "staff") {
      const { meshes, front, turned } = vessel.staffBody(read.id)!;
      // The still ones look the other way from their own frame.
      return live(id, from, meshes, () =>
        turned
          ? within(front).multiply(Matrix.RotationY(Math.PI))
          : within(front),
      );
    }
    if (read.sort === "drone" || read.sort === "camera") {
      const parts = from as readonly (DronePart & Partial<CameraPart>)[],
        // Of a camera the outline marks its head, which is what a shot hits.
        heads = parts.filter(({ arm }) => !arm),
        proxy = (of: typeof parts) =>
          followingProxy(
            scene,
            shipRoot,
            of.map((part) => ({
              ...part,
              vertices: Array.from(part.mesh.getIndices() ?? []),
            })),
            `station-${read.sort}-outlined`,
          ),
        mesh = proxy(heads);
      let whole = heads.length === parts.length ? mesh : undefined;
      return {
        id,
        from,
        meshes: [mesh],
        portrait: () => proxyPortrait((whole ??= proxy(parts))),
        dispose() {
          mesh.dispose();
          whole?.dispose();
        },
      };
    }
    const { thing, elevationM } = vessel.station.thing(id)!,
      shape = from as StationThingShape,
      // The picture shows all of a door, also while its wall is cut.
      whole = thing.shape(false),
      { materials } = vessel.station;
    const mesh = new Mesh("station-thing-outlined", scene),
      data = new VertexData();
    data.positions = shape.positions;
    data.indices = outlinedIndices(thing, shape);
    data.applyToMesh(mesh);
    hiddenProxy(mesh, shipRoot);
    mesh.position.set(thing.at[0], elevationM + thing.at[2], -thing.at[1]);
    mesh.rotation.y = thing.turn;
    let portrait: Portrait | undefined;
    return {
      id,
      from,
      meshes: [mesh],
      portrait: () =>
        (portrait ??= createComponentPreview(
          scene,
          flatPose(
            [
              {
                ...whole,
                color(corner) {
                  const [slot, row] = [
                    whole.paints[corner * 2]!,
                    whole.paints[corner * 2 + 1]!,
                  ];
                  return materials.paint(slot, row < 0 ? thing.row : row);
                },
              },
            ],
            true,
          ),
        )),
      dispose: () => {
        portrait?.dispose();
        mesh.dispose();
      },
    };
  }
  /** The outline of this moment for an id, kept while nothing about it changed. */
  function renew(now: Outlined | undefined, id: string | undefined) {
    const from = id && sourceOf(id);
    if (now && now.id === id && now.from === from) return now;
    now?.dispose();
    return id && from ? make(id) : undefined;
  }
  let awaited: (() => void) | undefined;
  const drawn = () => {
    const before = [selected, hovered];
    selected = renew(selected, selectedId);
    if (selected && awaited) {
      const repaint = awaited;
      awaited = undefined;
      repaint();
    }
    // One outline is enough for a thing that is both.
    const meant = hoverId ?? aimedId;
    hovered = renew(hovered, meant === selectedId ? undefined : meant);
    if (before[0] === selected && before[1] === hovered) return;
    outline.select([selected?.meshes ?? [], hovered?.meshes ?? []]);
    sources.onChange();
  };
  const hover = (id: string | undefined) => {
    if (id === hoverId) return;
    const before = hoverId;
    hoverId = id;
    // The HUD shows its "interact" pointer while this is set, as on a ship.
    markPointed(canvas, before, id);
  };
  const move = (event: PointerEvent) => {
    // A finger has no place to rest: it only selects.
    if (event.pointerType === "touch") return;
    pointer = { x: event.clientX, y: event.clientY };
    moved = true;
  };
  const leave = () => {
    pointer = undefined;
    camera = aimedId = undefined;
    hover(undefined);
  };
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerleave", leave);
  canvas.addEventListener("pointercancel", leave);
  return {
    pick: (event: { clientX: number; clientY: number }) =>
      pickAt(event.clientX, event.clientY),
    select(id: string | undefined) {
      const next =
        id && (readStationThingId(id) || id.startsWith("ground:"))
          ? id
          : undefined;
      if (next !== selectedId) seenAt = undefined;
      selectedId = next;
    },
    /** The box of a thing that can be seen now. People and machines move or
     * are many meshes: the caller knows where they are. */
    bounds(id: string): ObjectBounds | undefined {
      const vessel = sources.vessel();
      if (!vessel && !sources.aboard?.()) return undefined;
      const read = readStationThingId(id);
      if (vessel && read?.sort === "good") {
        const model = vessel.goodModel?.(read.id, within(shipRoot));
        if (model)
          return {
            min: [...model.min],
            max: [...model.max],
            at: [0, 0, 0],
            turn: 0,
          };
      }
      if (
        read?.sort === "belt" ||
        read?.sort === "crate" ||
        read?.sort === "store"
      ) {
        const model = sources.beltOrCrate?.model(
          read.sort,
          read.id,
          within(shipRoot),
        );
        if (model)
          return {
            min: [...model.min],
            max: [...model.max],
            at: [0, 0, 0],
            turn: 0,
          };
      }
      const seen = vessel?.station.thing(id);
      if (!seen) return undefined;
      const { thing, shape, elevationM } = seen;
      return {
        min: shape.min,
        max: shape.max,
        at: [thing.at[0], elevationM + thing.at[2], -thing.at[1]],
        turn: thing.turn,
      };
    },
    preview(id: string, refresh: () => void) {
      const picture =
        selected?.id === id ? selected.portrait?.()?.read(refresh) : undefined;
      // Asked for before it was drawn once: a drone's parts come with the next picture.
      awaited = picture || id !== selectedId ? undefined : refresh;
      return picture;
    },
    /** Once a frame, after the station moved. At most one pick a frame. */
    update(now: number) {
      const vessel = sources.vessel();
      if (!vessel && !sources.aboard?.()) {
        camera = aimedId = undefined;
        if (hoverId || hovered || selected) {
          hover(undefined);
          selectedId = undefined;
          drawn();
        }
        return;
      }
      if (
        pointer &&
        (!vessel || vessel.station.thingsReady(FIRST_LOOK_MS)) &&
        (moved || now - asked > AGAIN_MS)
      ) {
        moved = false;
        asked = now;
        const blocked = sources.blocked(),
          id = blocked ? undefined : pickAt(pointer.x, pointer.y, true);
        if (id) met = now;
        if (
          id ||
          blocked ||
          now - met > HOLD_MS ||
          (hoverId && !sources.offers(hoverId))
        )
          hover(id);
        const aims = !!sources.aiming?.();
        camera =
          id || (blocked && !aims) ? undefined : cameraAt(pointer.x, pointer.y);
        aimedId =
          aims && camera && !camera.broken
            ? stationThingId("camera", camera.id)
            : undefined;
      }
      if (hoverId || aimedId || selectedId || hovered || selected) {
        drawn();
        outline.update();
      }
      if (!selectedId) return;
      if (selected && !outline.hidden(selected.meshes)) seenAt = now;
      else if (now - (seenAt ??= now) > LOST_MS) {
        // Its room is closed, or something stands in front of all of it.
        selectedId = seenAt = undefined;
        drawn();
        sources.onLost();
      }
    },
    /** The camera on the wall under the cursor, for its name. */
    camera: () => camera?.id,
    /** For tests and review pages. */
    state: () => ({ hover: hoverId, aimed: aimedId, selected: selected?.id }),
    dispose() {
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerleave", leave);
      canvas.removeEventListener("pointercancel", leave);
      hoverId = aimedId = selectedId = undefined;
      drawn();
      outline.dispose();
    },
  };
}
export type StationInspector = ReturnType<typeof createStationInspector>;
